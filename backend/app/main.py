import json
import logging
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.pipeline.files import ALLOWED_FILE_EXTENSIONS, extract_file_content
from app.pipeline.ingest import ingest_text
from app.schemas import (
    ClusterStatus,
    DecisionAction,
    EvidenceChunk,
    EvidenceKind,
    EvidenceSource,
    Idea,
    Run,
    RunMode,
    RunStatus,
)


class SecretFilter(logging.Filter):
    SECRET_PATTERNS = [
        "sk-",
        "api_key",
        "apikey",
        "token",
        "secret",
        "password",
        "Bearer ",
    ]

    def filter(self, record: logging.LogRecord) -> bool:
        msg = record.getMessage()
        return all(pattern.lower() not in msg.lower() for pattern in self.SECRET_PATTERNS)


class JSONFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        log_obj: dict[str, Any] = {
            "timestamp": self.formatTime(record),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            log_obj["exception"] = self.formatException(record.exc_info)
        return json.dumps(log_obj)


def setup_logging() -> None:
    level = getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JSONFormatter())
    handler.addFilter(SecretFilter())
    
    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    root_logger.addHandler(handler)
    root_logger.setLevel(level)
    
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)


setup_logging()

logger = logging.getLogger(__name__)


app = FastAPI(
    title="Groundwork",
    description="AI agent for early-stage founder validation",
    version="0.1.0",
)

static_dir = Path(__file__).resolve().parent.parent / "static"
logger.info(f"Static dir: {static_dir.absolute()}")
logger.info(f"Static exists: {static_dir.exists()}")

if static_dir.exists():
    assets_dir = static_dir / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")
        logger.info("Mounted static assets")
    bg_dir = static_dir / "bg"
    if bg_dir.exists():
        app.mount("/bg", StaticFiles(directory=str(bg_dir)), name="bg")
        logger.info("Mounted background media")


@app.get("/", response_model=None)
async def root() -> FileResponse | dict[str, str]:
    index_file = static_dir / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return {"message": "Groundwork API", "docs": "/docs"}

runs_db: dict[str, Run] = {}
evidence_db: dict[str, list[tuple[EvidenceSource, list[EvidenceChunk]]]] = {}
evidence_meta_db: dict[str, dict[str, dict[str, Any]]] = {}
progress_db: dict[str, list[dict[str, Any]]] = {}
decision_log_db: dict[str, list[dict[str, Any]]] = {}


def _record_evidence_meta(
    run_id: str,
    source_id: str,
    char_count: int,
    chunk_count: int,
    pii_count: int,
    injection_warning: bool,
    extra: dict[str, Any] | None = None,
) -> None:
    meta: dict[str, Any] = {
        "char_count": char_count,
        "chunks": chunk_count,
        "pii_masked": pii_count,
        "injection_warning": injection_warning,
    }
    if extra:
        meta.update(extra)
        meta["char_count"] = char_count
        meta["chunks"] = chunk_count
        meta["pii_masked"] = pii_count
        meta["injection_warning"] = injection_warning
    evidence_meta_db.setdefault(run_id, {})[source_id] = meta


def _validate_idea_text(text: str) -> None:
    limit = settings.IDEA_MAX_CHARS
    if len(text) > limit:
        raise HTTPException(
            status_code=422,
            detail=(
                f"Idea must be at most {limit:,} characters "
                f"({len(text):,} provided)."
            ),
        )


def _existing_evidence_chars(run_id: str, exclude_source_id: str | None = None) -> int:
    total = 0
    for source, chunks in evidence_db.get(run_id, []):
        if exclude_source_id and source.id == exclude_source_id:
            continue
        meta = evidence_meta_db.get(run_id, {}).get(source.id, {})
        if isinstance(meta.get("char_count"), int):
            total += int(meta["char_count"])
        else:
            total += sum(len(chunk.text) for chunk in chunks)
    return total


def _check_total_evidence_chars(
    run_id: str,
    new_chars: int,
    exclude_source_id: str | None = None,
) -> None:
    existing = _existing_evidence_chars(run_id, exclude_source_id)
    if existing + new_chars > settings.MAX_EVIDENCE_CHARS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Adding this evidence would exceed the {settings.MAX_EVIDENCE_CHARS:,} "
                f"character limit ({existing + new_chars:,} chars)."
            ),
        )


def _append_progress(run_id: str, stage: str, message: str, **extra: object) -> None:
    event: dict[str, Any] = {
        "id": f"evt_{len(progress_db.get(run_id, []))}",
        "stage": stage,
        "message": message,
        "timestamp": datetime.now(UTC).isoformat(),
    }
    if extra:
        event.update(extra)
    progress_db.setdefault(run_id, []).append(event)


def _log_decision(
    run_id: str,
    checkpoint: str,
    target_id: str,
    action: str,
    reason: str | None,
) -> None:
    decision_log_db.setdefault(run_id, []).append({
        "id": f"decision_{uuid4().hex[:8]}",
        "run_id": run_id,
        "checkpoint": checkpoint,
        "target_id": target_id,
        "action": action,
        "reason": reason or "",
        "timestamp": datetime.now(UTC).isoformat(),
    })


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "version": app.version}


@app.get("/api/config")
async def public_config() -> dict[str, Any]:
    return {
        "idea_max_chars": settings.IDEA_MAX_CHARS,
        "max_evidence_chars": settings.MAX_EVIDENCE_CHARS,
        "max_file_mb": settings.MAX_FILE_MB,
        "allowed_file_extensions": list(ALLOWED_FILE_EXTENSIONS),
    }


@app.post("/api/runs")
async def create_run(
    text: str = Form(...),
    target_customer: str = Form(...),
    context: str | None = Form(None),
    mode: str = Form("sample"),
    include_sample_evidence: bool = Form(True),
) -> Run:
    _validate_idea_text(text)
    run_id = str(uuid4())
    idea = Idea(text=text, target_customer=target_customer, context=context)
    
    run_mode = RunMode(mode) if mode in ["live", "sample"] else RunMode.sample
    
    run = Run(
        id=run_id,
        idea=idea,
        status=RunStatus.created,
        created_at=datetime.now(UTC),
        mode=run_mode,
    )
    
    runs_db[run_id] = run
    evidence_db[run_id] = []
    evidence_meta_db[run_id] = {}
    progress_db[run_id] = []
    decision_log_db[run_id] = []
    
    if (
        run_mode == RunMode.sample
        and include_sample_evidence
        and settings.SAMPLE_MODE_ENABLED
    ):
        await load_sample_evidence(run_id)
    
    return run


@app.patch("/api/runs/{run_id}")
async def update_run(
    run_id: str,
    text: str | None = Form(None),
    target_customer: str | None = Form(None),
) -> Run:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    run = runs_db[run_id]
    if text is not None and text.strip():
        _validate_idea_text(text.strip())
        run.idea.text = text.strip()
    if target_customer is not None and target_customer.strip():
        run.idea.target_customer = target_customer.strip()
    return run


async def load_sample_evidence(run_id: str) -> dict[str, Any] | None:
    if run_id not in runs_db:
        return None
    if any(s.id == f"{run_id}_sample_1" for s, _ in evidence_db.get(run_id, [])):
        return None
    sample_text = """
I've been struggling with project management for months. Every tool I try is either too simple or way too complicated. 

The biggest pain point is that none of them handle dependencies well. I have 20+ projects running and they all depend on each other in complex ways. When one slips, I need to know what else is affected.

Another issue is team visibility. My developers never update their status in time, so I'm constantly chasing them for updates. It's exhausting.

Cost is also a factor. We're a small startup and paying $15/user/month for 50+ projects adds up quickly. We need something affordable that actually solves our problem, not adds to our chaos.

The ideal solution would be something that:
- Shows dependency chains visually
- Integrates with GitHub/Jira so I don't have to ask for updates
- Costs less than $5/user/month
- Doesn't take weeks to set up
"""
    
    source = EvidenceSource(
        id=f"{run_id}_sample_1",
        kind=EvidenceKind.sample,
        title="Sample Customer Feedback",
        url=None,
        created_at=datetime.now(UTC),
    )
    
    try:
        _, chunks, pii_count, has_injection = ingest_text(sample_text, source.id)
        evidence_db[run_id].append((source, chunks))
        _record_evidence_meta(
            run_id,
            source.id,
            len(sample_text.strip()),
            len(chunks),
            pii_count,
            has_injection,
        )
        return {
            "source_id": source.id,
            "chunks": len(chunks),
            "pii_masked": pii_count,
            "injection_warning": has_injection,
        }
    except ValueError:
        return None


@app.post("/api/runs/{run_id}/evidence/sample")
async def add_sample_evidence(run_id: str) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    if not settings.SAMPLE_MODE_ENABLED:
        raise HTTPException(status_code=400, detail="Sample mode disabled")
    loaded = await load_sample_evidence(run_id)
    if loaded is None:
        for source, chunks in evidence_db.get(run_id, []):
            if source.id == f"{run_id}_sample_1":
                meta = evidence_meta_db.get(run_id, {}).get(source.id, {})
                return {
                    "source_id": source.id,
                    "chunks": len(chunks),
                    "pii_masked": meta.get("pii_masked", 0),
                    "injection_warning": meta.get("injection_warning", False),
                }
        raise HTTPException(status_code=400, detail="Could not load sample evidence")
    return loaded


@app.post("/api/runs/{run_id}/evidence")
async def add_evidence_paste(
    run_id: str,
    text: str = Form(...),
    title: str = Form(...),
) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    source_id = f"{run_id}_paste_{uuid4().hex[:8]}"
    source = EvidenceSource(
        id=source_id,
        kind=EvidenceKind.paste,
        title=title,
        url=None,
        created_at=datetime.now(UTC),
    )
    
    try:
        _check_total_evidence_chars(run_id, len(text))
        _, chunks, pii_count, has_injection = ingest_text(text, source_id)
        evidence_db[run_id].append((source, chunks))
        _record_evidence_meta(run_id, source_id, len(text), len(chunks), pii_count, has_injection)
        
        return {
            "source_id": source_id,
            "chunks": len(chunks),
            "pii_masked": pii_count,
            "injection_warning": has_injection,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@app.post("/api/runs/{run_id}/evidence/file")
async def add_evidence_file(
    run_id: str,
    file: Annotated[UploadFile, File()],
    sheet_name: Annotated[str | None, Form()] = None,
    columns: Annotated[str | None, Form()] = None,
    replace_source_id: Annotated[str | None, Form()] = None,
) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")

    filename = file.filename or "upload"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_FILE_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unsupported file type '{ext or '(none)'}'. "
                "Attach only .pdf, .docx, .doc, .xlsx or .xls files."
            ),
        )

    max_bytes = settings.MAX_FILE_MB * 1024 * 1024
    declared_size = getattr(file, "size", None)
    if isinstance(declared_size, int) and declared_size > max_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"File {filename} exceeds the {settings.MAX_FILE_MB}MB limit.",
        )
    content = await file.read(max_bytes + 1)
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"File {filename} exceeds the {settings.MAX_FILE_MB}MB limit.",
        )

    source_id = f"{run_id}_file_{uuid4().hex[:8]}"
    source = EvidenceSource(
        id=source_id,
        kind=EvidenceKind.file,
        title=filename,
        url=None,
        created_at=datetime.now(UTC),
    )

    try:
        extraction = extract_file_content(
            content,
            filename,
            sheet_name=sheet_name,
            columns=columns,
        )
        _check_total_evidence_chars(
            run_id,
            len(extraction.text),
            exclude_source_id=replace_source_id,
        )
        _, chunks, pii_count, has_injection = ingest_text(extraction.text, source_id)
        if replace_source_id:
            evidence_db[run_id] = [
                (existing_source, existing_chunks)
                for existing_source, existing_chunks in evidence_db.get(run_id, [])
                if existing_source.id != replace_source_id
            ]
            evidence_meta_db.get(run_id, {}).pop(replace_source_id, None)
        evidence_db[run_id].append((source, chunks))
        extra_meta = dict(extraction.meta)
        extra_meta["chars_extracted"] = len(extraction.text)
        _record_evidence_meta(
            run_id,
            source_id,
            len(extraction.text),
            len(chunks),
            pii_count,
            has_injection,
            extra=extra_meta,
        )
        meta = evidence_meta_db[run_id][source_id]

        return {
            "source_id": source_id,
            "chunks": len(chunks),
            "pii_masked": pii_count,
            "injection_warning": has_injection,
            "meta": meta,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

@app.get("/api/runs/{run_id}/evidence")
async def get_evidence(run_id: str) -> list[dict[str, Any]]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    result = []
    for source, chunks in evidence_db.get(run_id, []):
        result.append({
            "source": source.model_dump(),
            "chunks": [c.model_dump() for c in chunks],
            "meta": evidence_meta_db.get(run_id, {}).get(source.id, {}),
        })
    
    return result


@app.delete("/api/runs/{run_id}/evidence/{source_id}")
async def delete_evidence(run_id: str, source_id: str) -> dict[str, str]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    evidence_list = evidence_db.get(run_id, [])
    evidence_db[run_id] = [
        (s, c) for s, c in evidence_list if s.id != source_id
    ]
    evidence_meta_db.get(run_id, {}).pop(source_id, None)
    
    return {"status": "deleted"}


# Phase 3-7: Pipeline execution state
pipeline_state: dict[str, dict[str, Any]] = {}


@app.post("/api/runs/{run_id}/mine")
async def mine_pain_points(run_id: str) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    from app.llm.client import get_client
    from app.pipeline.cluster import label_clusters, simple_cluster_by_keywords
    from app.pipeline.extract import extract_pain_points
    from app.pipeline.verification import deduplicate_pain_points, verify_and_convert_pain_points
    
    run = runs_db[run_id]
    all_chunks = []
    for _source, chunks in evidence_db.get(run_id, []):
        all_chunks.extend(chunks)
    
    if not all_chunks:
        raise HTTPException(status_code=400, detail="No evidence to mine")
    
    progress_db[run_id] = []
    runs_db[run_id].status = RunStatus.mining
    source_count = len(evidence_db.get(run_id, []))
    _append_progress(
        run_id,
        "read",
        f"Read {len(all_chunks)} evidence chunk(s) across {source_count} source(s).",
        chunks=len(all_chunks),
        sources=source_count,
    )
    
    client = get_client()
    
    raw = await extract_pain_points(client, run.idea, all_chunks, run_id)
    _append_progress(
        run_id,
        "extract",
        f"Extracted {len(raw)} candidate pain point(s) from the evidence.",
        candidates=len(raw),
    )
    
    known_chunk_ids = {c.id for c in all_chunks}
    verified, dropped = [], []
    for raw_point in raw:
        if raw_point.source_chunk_id not in known_chunk_ids:
            dropped.append((raw_point, f"chunk not found: {raw_point.source_chunk_id}"))
    
    for source, chunks in evidence_db.get(run_id, []):
        chunk_ids = {c.id for c in chunks}
        source_raw = [r for r in raw if r.source_chunk_id in chunk_ids]
        v, d = verify_and_convert_pain_points(source_raw, chunks, source.id)
        verified.extend(v)
        dropped.extend(d)
    
    _append_progress(
        run_id,
        "verify",
        f"Verified {len(verified)} quote(s) word-for-word; dropped {len(dropped)}.",
        verified=len(verified),
        dropped=[
            {"quote": p.quote, "reason": reason, "paraphrase": p.paraphrase}
            for p, reason in dropped
        ],
    )
    
    verified = deduplicate_pain_points(verified)
    
    grouped = simple_cluster_by_keywords(verified)
    clusters = await label_clusters(client, grouped, run_id)
    _append_progress(
        run_id,
        "cluster",
        f"Grouped verified pain points into {len(clusters)} cluster(s).",
        clusters=len(clusters),
    )
    
    pain_points_by_id = {p.id: p for p in verified}
    
    pipeline_state[run_id] = {
        "pain_points": verified,
        "dropped": dropped,
        "clusters": clusters,
        "pain_points_by_id": pain_points_by_id,
    }
    
    runs_db[run_id].status = RunStatus.checkpoint_1
    
    logger.info(f"Mining complete for run {run_id}: {len(verified)} pain points, {len(dropped)} dropped, {len(clusters)} clusters")
    
    return {
        "pain_points": len(verified),
        "dropped": len(dropped),
        "clusters": len(clusters),
    }


@app.get("/api/runs/{run_id}/state")
async def get_run_state(run_id: str) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    run = runs_db[run_id]
    state = pipeline_state.get(run_id, {})
    
    evidence_out = []
    for source, chunks in evidence_db.get(run_id, []):
        evidence_out.append({
            "source": source.model_dump(mode="json"),
            "chunks": [c.model_dump(mode="json") for c in chunks],
            "meta": evidence_meta_db.get(run_id, {}).get(source.id, {}),
        })
    
    dropped_out = []
    for raw_point, reason in state.get("dropped", []):
        dropped_out.append({
            "quote": raw_point.quote,
            "paraphrase": raw_point.paraphrase,
            "source_chunk_id": raw_point.source_chunk_id,
            "severity": raw_point.severity,
            "reason": reason,
        })
    
    brief = state.get("brief")
    brief_out = None
    if brief:
        brief_out = {
            "markdown": brief.markdown,
            "generated_at": brief.generated_at.isoformat(),
        }
    
    ai_usage: list[dict[str, Any]] = []
    try:
        from app.llm import client as llm_client_module
        active_client = getattr(llm_client_module, "_client", None)
        if active_client is not None:
            ai_usage = [
                record for record in active_client.usage.records
                if record.get("run_id") == run_id
            ]
    except Exception:
        ai_usage = []
    
    return {
        "run": run.model_dump(mode="json"),
        "evidence": evidence_out,
        "pipeline": {
            "pain_points": [p.model_dump(mode="json") for p in state.get("pain_points", [])],
            "dropped": dropped_out,
            "clusters": [c.model_dump(mode="json") for c in state.get("clusters", [])],
            "assumptions": [a.model_dump(mode="json") for a in state.get("assumptions", [])],
            "brief": brief_out,
            "counter_arguments": state.get("counter_arguments", {}),
            "risks": state.get("risks", []),
        },
        "progress": progress_db.get(run_id, []),
        "decisions": decision_log_db.get(run_id, []),
        "ai_usage": ai_usage,
    }


@app.get("/api/runs/{run_id}/clusters")
async def get_clusters(run_id: str) -> list[dict[str, Any]]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    state = pipeline_state.get(run_id, {})
    return [c.model_dump() for c in state.get("clusters", [])]


@app.post("/api/runs/{run_id}/clusters/{cluster_id}/decision")
async def decide_cluster(
    run_id: str,
    cluster_id: str,
    action: str = Form(...),
    note: str | None = Form(None),
    merge_target: str | None = Form(None),
    label: str | None = Form(None),
) -> dict[str, str]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    state = pipeline_state.get(run_id)
    if not state:
        raise HTTPException(status_code=400, detail="Run not mined yet")
    
    clusters = state["clusters"]
    cluster_idx = None
    for i, c in enumerate(clusters):
        if c.id == cluster_id:
            cluster_idx = i
            break
    
    if cluster_idx is None:
        raise HTTPException(status_code=404, detail="Cluster not found")
    
    if action == "keep":
        clusters[cluster_idx].status = ClusterStatus.kept
        if note:
            clusters[cluster_idx].human_note = note
    elif action == "reject":
        clusters[cluster_idx].status = ClusterStatus.rejected
        if note:
            clusters[cluster_idx].human_note = note
    elif action == "merge" and merge_target:
        from app.pipeline.cluster import merge_clusters
        state["clusters"] = merge_clusters(clusters, merge_target, [cluster_id])
    elif action == "rename" and label:
        clusters[cluster_idx].label = label[:100]
    
    _log_decision(run_id, "1", cluster_id, action, note)
    return {"status": "updated"}


@app.post("/api/runs/{run_id}/generate-assumptions")
async def generate_assumptions_endpoint(run_id: str) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    from app.llm.client import get_client
    from app.pipeline.assumptions import generate_assumptions
    
    state = pipeline_state.get(run_id)
    if not state:
        raise HTTPException(status_code=400, detail="Run not mined yet")
    
    pending_clusters = [c for c in state["clusters"] if c.status == ClusterStatus.pending]
    kept_clusters = [c for c in state["clusters"] if c.status == ClusterStatus.kept]

    if pending_clusters:
        raise HTTPException(status_code=400, detail="No kept clusters")
    
    client = get_client()
    run = runs_db[run_id]
    
    assumptions = await generate_assumptions(
        client, run.idea, kept_clusters, state["pain_points_by_id"], run_id
    )
    
    state["assumptions"] = assumptions
    runs_db[run_id].status = RunStatus.checkpoint_2
    
    return {"assumptions": len(assumptions)}


@app.get("/api/runs/{run_id}/assumptions")
async def get_assumptions(run_id: str) -> list[dict[str, Any]]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    state = pipeline_state.get(run_id, {})
    return [a.model_dump() for a in state.get("assumptions", [])]


@app.post("/api/runs/{run_id}/assumptions/{assumption_id}/decision")
async def decide_assumption(
    run_id: str,
    assumption_id: str,
    action: str = Form(...),
    reason: str = Form(...),
    edited_statement: str | None = Form(None),
) -> dict[str, str]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    state = pipeline_state.get(run_id)
    if not state:
        raise HTTPException(status_code=400, detail="Run not mined yet")
    
    assumptions = state.get("assumptions", [])
    assumption_idx = None
    for i, a in enumerate(assumptions):
        if a.id == assumption_id:
            assumption_idx = i
            break
    
    if assumption_idx is None:
        raise HTTPException(status_code=404, detail="Assumption not found")
    
    if len(reason) < 5:
        raise HTTPException(status_code=400, detail="Reason must be at least 5 characters")
    
    from app.schemas import DecisionAction
    if action == "accept":
        assumptions[assumption_idx].decision = DecisionAction.accepted
        assumptions[assumption_idx].decision_reason = reason
    elif action == "edit":
        assumptions[assumption_idx].decision = DecisionAction.edited
        assumptions[assumption_idx].decision_reason = reason
        if edited_statement:
            assumptions[assumption_idx].edited_statement = edited_statement
    elif action == "reject":
        assumptions[assumption_idx].decision = DecisionAction.rejected
        assumptions[assumption_idx].decision_reason = reason
    
    _log_decision(run_id, "2", assumption_id, action, reason)
    return {"status": "updated"}


@app.post("/api/runs/{run_id}/brief")
async def generate_brief_endpoint(run_id: str) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    from app.llm.client import get_client
    from app.pipeline.advocate import devils_advocate
    from app.pipeline.brief import generate_brief
    
    state = pipeline_state.get(run_id)
    if not state:
        raise HTTPException(status_code=400, detail="Run not mined yet")
    
    client = get_client()
    run = runs_db[run_id]
    
    assumptions = state.get("assumptions", [])
    if not all(a.decision != DecisionAction.pending for a in assumptions):
        raise HTTPException(status_code=400, detail="Not all assumptions decided")
    
    evidence_text = ""
    for _source, chunks in evidence_db.get(run_id, []):
        for chunk in chunks:
            evidence_text += chunk.text + "\n"
    
    counter_arguments, risks = await devils_advocate(
        client, run.idea, assumptions, evidence_text, run_id
    )
    
    dropped_count = len(state.get("dropped", []))
    brief = await generate_brief(
        client, run_id, run.idea, state["clusters"], assumptions,
        state["pain_points"], [], dropped_count, counter_arguments
    )
    
    state["brief"] = brief
    state["counter_arguments"] = counter_arguments
    state["risks"] = risks
    runs_db[run_id].status = RunStatus.completed
    
    return {"brief": brief.markdown[:500] + "...", "full_length": len(brief.markdown)}


@app.get("/api/runs/{run_id}/brief")
async def get_brief(run_id: str) -> dict[str, str]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    state = pipeline_state.get(run_id, {})
    brief = state.get("brief")
    
    if not brief:
        raise HTTPException(status_code=404, detail="Brief not generated")
    
    return {"markdown": brief.markdown, "generated_at": brief.generated_at.isoformat()}
