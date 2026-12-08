import re
import unicodedata
from pathlib import Path

from app.config import settings
from app.schemas import EvidenceChunk


def normalize_text(text: str) -> tuple[str, dict[int, int]]:
    text = unicodedata.normalize("NFKC", text)
    
    normalized_lines = []
    offset_map: dict[int, int] = {}
    original_pos = 0
    normalized_pos = 0
    
    for line in text.split("\n"):
        normalized_line = line.rstrip()
        normalized_lines.append(normalized_line)
        
        for _char in line:
            if original_pos not in offset_map:
                offset_map[original_pos] = normalized_pos
            original_pos += 1
        
        normalized_line_len = len(normalized_line)
        for i, _char in enumerate(normalized_line):
            offset_map[original_pos - len(line) + i] = normalized_pos + i
        
        if len(normalized_line) < len(line.rstrip("\r")):
            for i in range(len(normalized_line), len(line.rstrip("\r"))):
                offset_map[original_pos - len(line) + i] = normalized_pos + normalized_line_len
        
        normalized_pos += normalized_line_len + 1
        original_pos += 1
    
    normalized_text = "\n".join(normalized_lines)
    return normalized_text, offset_map


PII_PATTERNS = [
    (re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b"), "<email>"),
    (re.compile(r"\b\d{3}[-.]?\d{3}[-.]?\d{4}\b"), "<phone>"),
    (re.compile(r"\b\+?1?[-.]?\d{3}[-.]?\d{3}[-.]?\d{4}\b"), "<phone>"),
]


def mask_pii(text: str) -> tuple[str, int]:
    count = 0
    masked = text
    for pattern, replacement in PII_PATTERNS:
        matches = pattern.findall(masked)
        count += len(matches)
        masked = pattern.sub(replacement, masked)
    return masked, count


INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(previous|above|earlier)\s+(instructions?|prompts?)", re.IGNORECASE),
    re.compile(r"system\s*:", re.IGNORECASE),
    re.compile(r"user\s*:", re.IGNORECASE),
    re.compile(r"assistant\s*:", re.IGNORECASE),
]


def flag_injection_phrases(text: str) -> bool:
    return any(pattern.search(text) for pattern in INJECTION_PATTERNS)


def chunk_text(
    text: str,
    source_id: str,
    chunk_size: int = 1200,
    overlap: int = 100,
) -> list[EvidenceChunk]:
    chunks: list[EvidenceChunk] = []
    
    paragraphs = re.split(r"\n\s*\n", text)
    
    current_chunk = ""
    current_start = 0
    chunk_idx = 0
    
    for para in paragraphs:
        para = para.strip()
        if not para:
            continue
        
        if len(current_chunk) + len(para) + 2 > chunk_size and current_chunk:
            char_end = current_start + len(current_chunk)
            chunk_id = f"{source_id}_chunk_{chunk_idx}"
            
            chunks.append(EvidenceChunk(
                id=chunk_id,
                source_id=source_id,
                text=current_chunk.strip(),
                char_start=current_start,
                char_end=char_end,
            ))
            
            chunk_idx += 1
            
            if overlap > 0 and len(current_chunk) > overlap:
                words = current_chunk.split()
                overlap_text = " ".join(words[-overlap // 5:])
                current_start = current_start + len(current_chunk) - len(overlap_text)
                current_chunk = overlap_text
            else:
                current_start = char_end
                current_chunk = ""
        
        if current_chunk:
            current_chunk += "\n\n" + para
        else:
            current_chunk = para
    
    if current_chunk.strip():
        char_end = current_start + len(current_chunk)
        chunk_id = f"{source_id}_chunk_{chunk_idx}"
        
        chunks.append(EvidenceChunk(
            id=chunk_id,
            source_id=source_id,
            text=current_chunk.strip(),
            char_start=current_start,
            char_end=char_end,
        ))
    
    return chunks


def deduplicate_chunks(chunks: list[EvidenceChunk]) -> list[EvidenceChunk]:
    seen_texts: set[str] = set()
    unique: list[EvidenceChunk] = []
    
    for chunk in chunks:
        normalized = " ".join(chunk.text.split())
        if normalized not in seen_texts:
            seen_texts.add(normalized)
            unique.append(chunk)
    
    return unique


def validate_file_size(content: str, filename: str) -> None:
    size_mb = len(content.encode("utf-8")) / (1024 * 1024)
    if size_mb > settings.MAX_FILE_MB:
        raise ValueError(f"File {filename} exceeds {settings.MAX_FILE_MB}MB limit ({size_mb:.2f}MB)")


def validate_evidence_size(content: str) -> None:
    if len(content) > settings.MAX_EVIDENCE_CHARS:
        raise ValueError(f"Evidence exceeds {settings.MAX_EVIDENCE_CHARS} character limit ({len(content)} chars)")


def parse_csv_content(csv_content: str, text_column: str | None = None) -> list[str]:
    import csv
    from io import StringIO
    
    reader = csv.DictReader(StringIO(csv_content))
    
    rows: list[str] = []
    for row in reader:
        if text_column:
            if text_column in row and row[text_column]:
                rows.append(row[text_column])
        else:
            values = [v for v in row.values() if v and len(v) > 50]
            if values:
                rows.append(values[0])
    
    return rows


def parse_file_content(
    content: str,
    filename: str,
    text_column: str | None = None,
) -> str:
    validate_file_size(content, filename)
    
    ext = Path(filename).suffix.lower()
    
    if ext == ".csv" and text_column:
        rows = parse_csv_content(content, text_column)
        return "\n\n".join(rows)
    
    if ext in [".md", ".txt"]:
        validate_evidence_size(content)
        return content
    
    if ext == ".pdf":
        try:
            from io import BytesIO

            import pdfplumber  # type: ignore
            pdf = pdfplumber.open(BytesIO(content.encode("latin-1")))
            pages = [page.extract_text() or "" for page in pdf.pages]
            text = "\n\n".join(pages)
            validate_evidence_size(text)
            return text
        except ImportError:
            raise ImportError("pdfplumber required for PDF parsing: pip install pdfplumber") from None
    
    validate_evidence_size(content)
    return content


def ingest_text(
    text: str,
    source_id: str,
) -> tuple[str, list[EvidenceChunk], int, bool]:
    validate_evidence_size(text)
    
    normalized, offset_map = normalize_text(text)
    masked, pii_count = mask_pii(normalized)
    has_injection = flag_injection_phrases(masked)
    
    chunks = chunk_text(masked, source_id)
    chunks = deduplicate_chunks(chunks)
    
    return masked, chunks, pii_count, has_injection
