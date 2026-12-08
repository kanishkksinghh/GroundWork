import json
import logging
import sys
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

from app.config import settings
from app.pipeline.ingest import ingest_text, parse_file_content
from app.schemas import EvidenceChunk, EvidenceKind, EvidenceSource, Idea, Run, RunMode, RunStatus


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
