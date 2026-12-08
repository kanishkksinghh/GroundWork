from app.pipeline.verify import verify_quote
from app.schemas import EvidenceChunk, PainPoint, PainPointRaw


class QuoteVerificationError(Exception):
    pass


def verify_and_convert_pain_points(
    raw_points: list[PainPointRaw],
    chunks: list[EvidenceChunk],
    source_id: str,
    max_quote_length: int = 300,
) -> tuple[list[PainPoint], list[tuple[PainPointRaw, str]]]:
    verified: list[PainPoint] = []
    dropped: list[tuple[PainPointRaw, str]] = []
    
    chunk_map = {c.id: c for c in chunks}
    
    for raw in raw_points:
        if not raw.quote or not raw.quote.strip():
            dropped.append((raw, "empty quote"))
            continue
        
        if len(raw.quote) > max_quote_length:
            dropped.append((raw, f"quote too long ({len(raw.quote)} > {max_quote_length})"))
            continue
        
        chunk = chunk_map.get(raw.source_chunk_id)
        if not chunk:
            dropped.append((raw, f"chunk not found: {raw.source_chunk_id}"))
            continue
        
        result = verify_quote(raw.quote, chunk.text)
        
        if not result.verified:
            dropped.append((raw, "quote not found in chunk"))
            continue
        
        pain_id = f"{raw.source_chunk_id}_pain_{len(verified)}"
        
        verified.append(PainPoint(
            id=pain_id,
            quote=raw.quote,
            paraphrase=raw.paraphrase,
            source_id=source_id,
            chunk_id=raw.source_chunk_id,
            char_start=result.start,
            char_end=result.end,
            severity=raw.severity,
            verified=True,
        ))
    
    return verified, dropped


def deduplicate_pain_points(points: list[PainPoint]) -> list[PainPoint]:
    seen_quotes = set()
    unique = []
    
    for point in points:
        normalized = " ".join(point.quote.split())
        if normalized not in seen_quotes:
            seen_quotes.add(normalized)
            unique.append(point)
    
    return unique
