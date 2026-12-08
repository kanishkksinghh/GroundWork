import json
import logging
import sys
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from app.config import settings
from app.pipeline.ingest import ingest_text, parse_file_content
from app.schemas import (
    ClusterStatus, DecisionAction, EvidenceChunk, EvidenceKind, EvidenceSource,
    Idea, Run, RunMode, RunStatus,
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

import os
from pathlib import Path


app = FastAPI(
    title="Groundwork",
    description="AI agent for early-stage founder validation",
    version="0.1.0",
)

static_dir = Path(__file__).parent.parent.parent / "static"
if static_dir.exists():
    app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")


@app.get("/")
async def root():
    index_file = static_dir / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return {"message": "Groundwork API", "docs": "/docs"}

runs_db: dict[str, Run] = {}
evidence_db: dict[str, list[tuple[EvidenceSource, list[EvidenceChunk]]]] = {}


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "version": app.version}


@app.post("/api/runs")
async def create_run(
    text: str = Form(...),
    target_customer: str = Form(...),
    context: str | None = Form(None),
    mode: str = Form("sample"),
) -> Run:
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
    
    if run_mode == RunMode.sample and settings.SAMPLE_MODE_ENABLED:
        await load_sample_evidence(run_id)
    
    return run


async def load_sample_evidence(run_id: str) -> None:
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
        _, chunks, _, _ = ingest_text(sample_text, source.id)
        evidence_db[run_id].append((source, chunks))
    except ValueError:
        pass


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
        _, chunks, pii_count, has_injection = ingest_text(text, source_id)
        evidence_db[run_id].append((source, chunks))
        
        return {
            "source_id": source_id,
            "chunks": len(chunks),
            "pii_masked": pii_count,
            "injection_warning": has_injection,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/runs/{run_id}/evidence/file")
async def add_evidence_file(
    run_id: str,
    file: UploadFile = File(...),
    text_column: str | None = Form(None),
) -> dict[str, Any]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    content = await file.read()
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        try:
            text = content.decode("latin-1")
        except UnicodeDecodeError:
            raise HTTPException(status_code=400, detail="Could not decode file")
    
    source_id = f"{run_id}_file_{uuid4().hex[:8]}"
    source = EvidenceSource(
        id=source_id,
        kind=EvidenceKind.file,
        title=file.filename or "Uploaded file",
        url=None,
        created_at=datetime.now(UTC),
    )
    
    try:
        parsed = parse_file_content(text, file.filename or "", text_column)
        _, chunks, pii_count, has_injection = ingest_text(parsed, source_id)
        evidence_db[run_id].append((source, chunks))
        
        return {
            "source_id": source_id,
            "chunks": len(chunks),
            "pii_masked": pii_count,
            "injection_warning": has_injection,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/runs/{run_id}/evidence")
async def get_evidence(run_id: str) -> list[dict[str, Any]]:
    if run_id not in runs_db:
        raise HTTPException(status_code=404, detail="Run not found")
    
    result = []
    for source, chunks in evidence_db.get(run_id, []):
        result.append({
            "source": source.model_dump(),
            "chunks": [c.model_dump() for c in chunks],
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
    for source, chunks in evidence_db.get(run_id, []):
        all_chunks.extend(chunks)
    
    if not all_chunks:
        raise HTTPException(status_code=400, detail="No evidence to mine")
    
    client = get_client()
    
    raw = await extract_pain_points(client, run.idea, all_chunks, run_id)
    
    verified, dropped = [], []
    for source, chunks in evidence_db.get(run_id, []):
        v, d = verify_and_convert_pain_points(raw, chunks, source.id)
        verified.extend(v)
        dropped.extend(d)
    
    verified = deduplicate_pain_points(verified)
    
    grouped = simple_cluster_by_keywords(verified)
    clusters = await label_clusters(client, grouped, run_id)
    
    pain_points_by_id = {p.id: p for p in verified}
    
    pipeline_state[run_id] = {
        "pain_points": verified,
        "dropped": dropped,
        "clusters": clusters,
        "pain_points_by_id": pain_points_by_id,
    }
    
    runs_db[run_id].status = RunStatus.checkpoint_1
    
    return {
        "pain_points": len(verified),
        "dropped": len(dropped),
        "clusters": len(clusters),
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
    action: str,
    note: str | None = None,
    merge_target: str | None = None,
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
    
    kept_clusters = [c for c in state["clusters"] if c.status == ClusterStatus.kept]
    
    if not kept_clusters:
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
    action: str,
    reason: str,
    edited_statement: str | None = None,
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
    for source, chunks in evidence_db.get(run_id, []):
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
