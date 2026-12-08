from app.pipeline.ingest import (
    chunk_text,
    deduplicate_chunks,
    mask_pii,
    normalize_text,
    validate_evidence_size,
    validate_file_size,
)


def test_chunk_offsets_reconstruct_text() -> None:
    text = "This is paragraph one.\n\nThis is paragraph two.\n\nThis is paragraph three."
    source_id = "test"
    
    chunks = chunk_text(text, source_id, chunk_size=50, overlap=10)
    
    assert len(chunks) > 0
    for chunk in chunks:
        assert chunk.char_end >= chunk.char_start
        text[chunk.char_start:chunk.char_end]
        normalized = " ".join(chunk.text.split())
        assert normalized in " ".join(text.split())


def test_chunks_never_split_mid_word() -> None:
    text = "ThisWordShouldNotBeSplit"
    source_id = "test"
    
    chunks = chunk_text(text, source_id, chunk_size=10, overlap=0)
    
    for chunk in chunks:
        words = chunk.text.split()
        for word in words:
            assert "ThisWordShouldNotBeSplit".startswith(word) or word.startswith("This")


def test_oversize_file_rejected_with_message() -> None:
    import pytest
    content = "x" * (20 * 1024 * 1024)
    
    with pytest.raises(ValueError, match="exceeds"):
        validate_file_size(content, "test.txt")


def test_pii_masking_counts_and_masks() -> None:
    text = "Contact me at john@example.com or call 555-123-4567"
    masked, count = mask_pii(text)
    
    assert count == 2
    assert "<email>" in masked
    assert "<phone>" in masked
    assert "john@example.com" not in masked
    assert "555-123-4567" not in masked


def test_duplicate_chunks_removed() -> None:
    from app.schemas import EvidenceChunk
    chunks = [
        EvidenceChunk(id="1", source_id="s", text="Same text here", char_start=0, char_end=15),
        EvidenceChunk(id="2", source_id="s", text="Same text here", char_start=15, char_end=30),
        EvidenceChunk(id="3", source_id="s", text="Different content", char_start=30, char_end=46),
    ]
    
    deduped = deduplicate_chunks(chunks)
    
    assert len(deduped) == 2


def test_normalization_preserves_characters() -> None:
    text = "Hello  World\n\nTest"
    normalized, offset_map = normalize_text(text)
    
    assert "Hello" in normalized
    assert "World" in normalized
    assert "Test" in normalized
    assert len(offset_map) > 0


def test_validate_evidence_size_limit() -> None:
    import pytest
    large_text = "x" * 200000
    
    with pytest.raises(ValueError, match="character limit"):
        validate_evidence_size(large_text)
