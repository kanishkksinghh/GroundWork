from app.pipeline.verification import deduplicate_pain_points, verify_and_convert_pain_points
from app.pipeline.verify import verify_quote
from app.schemas import EvidenceChunk, PainPoint, PainPointRaw


def test_exact_quote_verified_with_offsets():
    chunk_text = "This is a test quote in a chunk of text"
    quote = "test quote"
    
    result = verify_quote(quote, chunk_text)
    
    assert result.verified
    assert result.method == "exact"
    assert result.start >= 0
    assert result.end > result.start


def test_quote_with_extra_whitespace_verified():
    chunk_text = "This  is   a    test"
    quote = "This is a test"
    
    result = verify_quote(quote, chunk_text)
    
    assert result.verified


def test_paraphrased_quote_rejected():
    chunk_text = "This is the original text"
    quote = "This is different text"
    
    result = verify_quote(quote, chunk_text)
    
    assert not result.verified


def test_quote_longer_than_limit_rejected():
    raw = PainPointRaw(
        quote="x" * 400,
        paraphrase="Test",
        source_chunk_id="chunk1",
        severity=3,
    )
    chunk = EvidenceChunk(
        id="chunk1",
        source_id="src1",
        text="x" * 500,
        char_start=0,
        char_end=500,
    )
    
    verified, dropped = verify_and_convert_pain_points([raw], [chunk], "src1", max_quote_length=300)
    
    assert len(verified) == 0
    assert len(dropped) == 1
    assert "too long" in dropped[0][1]


def test_quote_from_wrong_chunk_rejected():
    raw = PainPointRaw(
        quote="test quote",
        paraphrase="Test",
        source_chunk_id="wrong_chunk",
        severity=3,
    )
    chunk = EvidenceChunk(
        id="chunk1",
        source_id="src1",
        text="test quote in chunk",
        char_start=0,
        char_end=20,
    )
    
    verified, dropped = verify_and_convert_pain_points([raw], [chunk], "src1")
    
    assert len(verified) == 0
    assert len(dropped) == 1


def test_fabricated_quote_rejected():
    chunk_text = "This is real content"
    quote = "This is fabricated"
    
    result = verify_quote(quote, chunk_text)
    
    assert not result.verified


def test_unicode_quotes_handled():
    chunk_text = "We've tested—it works"
    quote = "We've tested—it works"
    
    result = verify_quote(quote, chunk_text)
    
    assert result.verified


def test_verified_pain_point_has_correct_fields():
    raw = PainPointRaw(
        quote="test quote",
        paraphrase="A test",
        source_chunk_id="chunk1",
        severity=4,
    )
    chunk = EvidenceChunk(
        id="chunk1",
        source_id="src1",
        text="This is a test quote here",
        char_start=0,
        char_end=25,
    )
    
    verified, _ = verify_and_convert_pain_points([raw], [chunk], "src1")
    
    assert len(verified) == 1
    pain = verified[0]
    assert pain.quote == "test quote"
    assert pain.verified
    assert pain.severity == 4


def test_deduplicate_pain_points():
    points = [
        PainPoint(
            id="p1",
            quote="Same quote",
            paraphrase="First",
            source_id="s1",
            chunk_id="c1",
            char_start=0,
            char_end=10,
            severity=3,
            verified=True,
        ),
        PainPoint(
            id="p2",
            quote="Same quote",
            paraphrase="Second",
            source_id="s1",
            chunk_id="c1",
            char_start=0,
            char_end=10,
            severity=3,
            verified=True,
        ),
        PainPoint(
            id="p3",
            quote="Different",
            paraphrase="Third",
            source_id="s1",
            chunk_id="c1",
            char_start=0,
            char_end=9,
            severity=3,
            verified=True,
        ),
    ]
    
    unique = deduplicate_pain_points(points)
    
    assert len(unique) == 2
