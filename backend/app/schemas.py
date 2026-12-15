from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, Field, field_validator

from app.config import settings


class EvidenceKind(StrEnum):
    paste = "paste"
    file = "file"
    hn = "hn"
    stackexchange = "stackexchange"
    sample = "sample"


class ClusterStatus(StrEnum):
    pending = "pending"
    kept = "kept"
    rejected = "rejected"
    merged = "merged"


class AssumptionCategory(StrEnum):
    customer = "customer"
    problem = "problem"
    willingness_to_pay = "willingness_to_pay"
    channel = "channel"
    solution = "solution"
    other = "other"


class AssumptionStrength(StrEnum):
    supported = "supported"
    weak = "weak"
    untested = "untested"


class DecisionAction(StrEnum):
    pending = "pending"
    accepted = "accepted"
    edited = "edited"
    rejected = "rejected"


class Idea(BaseModel):
    text: str
    target_customer: str
    context: str | None = None

    @field_validator("text")
    @classmethod
    def idea_text_limit(cls, value: str) -> str:
        limit = settings.IDEA_MAX_CHARS
        if len(value) > limit:
            raise ValueError(
                f"Idea must be at most {limit:,} characters ({len(value):,} provided)."
            )
        return value


class EvidenceSource(BaseModel):
    id: str
    kind: EvidenceKind
    title: str
    url: str | None = None
    created_at: datetime


class EvidenceChunk(BaseModel):
    id: str
    source_id: str
    text: str
    char_start: int
    char_end: int


class PainPointRaw(BaseModel):
    quote: str = Field(..., min_length=1)
    paraphrase: str
    source_chunk_id: str
    severity: int = Field(..., ge=1, le=5)
    who: str | None = None

    @field_validator("quote")
    @classmethod
    def quote_not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("quote cannot be empty")
        return v


class PainPoint(BaseModel):
    id: str
    quote: str = Field(..., min_length=1)
    paraphrase: str
    source_id: str
    chunk_id: str
    char_start: int
    char_end: int
    severity: int = Field(..., ge=1, le=5)
    verified: bool

    @field_validator("quote")
    @classmethod
    def quote_not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("quote cannot be empty")
        return v


class Cluster(BaseModel):
    id: str
    label: str
    summary: str
    pain_point_ids: list[str]
    size: int
    avg_severity: float
    source_count: int
    status: ClusterStatus = ClusterStatus.pending
    merged_into: str | None = None
    human_note: str | None = None


class Assumption(BaseModel):
    id: str
    statement: str = Field(..., max_length=500)
    category: AssumptionCategory
    evidence_ids: list[str]
    strength: AssumptionStrength
    strength_reason: str
    cheapest_test: str
    counter_argument: str | None = None
    decision: DecisionAction = DecisionAction.pending
    edited_statement: str | None = None
    decision_reason: str | None = None

    @field_validator("statement")
    @classmethod
    def statement_length(cls, v: str) -> str:
        if len(v) > 500:
            raise ValueError("statement must be 500 characters or less")
        return v


class RunMode(StrEnum):
    live = "live"
    sample = "sample"


class RunStatus(StrEnum):
    created = "created"
    mining = "mining"
    checkpoint_1 = "checkpoint_1"
    assumptions = "assumptions"
    checkpoint_2 = "checkpoint_2"
    brief = "brief"
    completed = "completed"
    failed = "failed"


class Run(BaseModel):
    id: str
    idea: Idea
    status: RunStatus
    created_at: datetime
    mode: RunMode


class CheckpointNumber(StrEnum):
    one = "1"
    two = "2"


class DecisionLogEntry(BaseModel):
    id: str
    run_id: str
    checkpoint: CheckpointNumber
    target_id: str
    action: str
    reason: str
    timestamp: datetime


class Brief(BaseModel):
    run_id: str
    markdown: str
    generated_at: datetime


class UsageRecord(BaseModel):
    run_id: str
    step: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int
    cache_hit: bool
    success: bool
