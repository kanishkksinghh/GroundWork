
import pytest

from app.schemas import (
    Assumption,
    AssumptionCategory,
    AssumptionStrength,
    Idea,
    PainPoint,
    PainPointRaw,
)


def test_valid_idea() -> None:
    idea = Idea(text="Test idea", target_customer="Developers", context="Some context")
    assert idea.text == "Test idea"
    assert idea.target_customer == "Developers"


def test_severity_bounds_valid() -> None:
    pp = PainPoint(
        id="pp1",
        quote="Test quote",
        paraphrase="Test paraphrase",
        source_id="src1",
        chunk_id="chk1",
        char_start=0,
        char_end=10,
        severity=3,
        verified=True,
    )
    assert pp.severity == 3


def test_severity_bounds_too_low() -> None:
    with pytest.raises(ValueError):
        PainPointRaw(
            quote="Test",
            paraphrase="Test",
            source_chunk_id="chk1",
            severity=0,
        )


def test_severity_bounds_too_high() -> None:
    with pytest.raises(ValueError):
        PainPointRaw(
            quote="Test",
            paraphrase="Test",
            source_chunk_id="chk1",
            severity=6,
        )


def test_empty_quote_rejected() -> None:
    with pytest.raises(ValueError):
        PainPointRaw(
            quote="   ",
            paraphrase="Test",
            source_chunk_id="chk1",
            severity=3,
        )


def test_statement_length_limit() -> None:
    with pytest.raises(ValueError):
        Assumption(
            id="a1",
            statement="x" * 501,
            category=AssumptionCategory.customer,
            evidence_ids=[],
            strength=AssumptionStrength.untested,
            strength_reason="test",
            cheapest_test="test",
        )
