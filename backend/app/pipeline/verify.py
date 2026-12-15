import re
from dataclasses import dataclass


@dataclass
class VerifyResult:
    verified: bool
    start: int
    end: int
    method: str


class ExtractionError(Exception):
    pass


class VerifyError(Exception):
    pass


def _normalized_with_positions(text: str) -> tuple[str, list[int]]:
    words = list(re.finditer(r"\S+", text))
    chars: list[str] = []
    positions: list[int] = []
    for index, match in enumerate(words):
        if index > 0:
            chars.append(" ")
            positions.append(match.start())
        word = match.group()
        for offset, char in enumerate(word):
            chars.append(char)
            positions.append(match.start() + offset)
    return "".join(chars), positions


def _no_space_with_positions(text: str) -> tuple[str, list[int]]:
    chars: list[str] = []
    positions: list[int] = []
    for match in re.finditer(r"\S", text):
        chars.append(match.group())
        positions.append(match.start())
    return "".join(chars), positions


def verify_quote(quote: str, chunk_text: str) -> VerifyResult:
    quote_normalized = " ".join(quote.split())
    chunk_normalized, normalized_positions = _normalized_with_positions(chunk_text)

    if quote_normalized and quote_normalized in chunk_normalized:
        start = chunk_normalized.find(quote_normalized)
        end = start + len(quote_normalized)
        original_start = normalized_positions[start]
        original_end = normalized_positions[end - 1] + 1
        return VerifyResult(
            verified=True,
            start=original_start,
            end=original_end,
            method="exact",
        )

    quote_no_space = re.sub(r"\s+", "", quote)
    chunk_no_space, no_space_positions = _no_space_with_positions(chunk_text)

    if quote_no_space and quote_no_space in chunk_no_space:
        start = chunk_no_space.find(quote_no_space)
        end = start + len(quote_no_space)
        original_start = no_space_positions[start]
        original_end = no_space_positions[end - 1] + 1
        return VerifyResult(
            verified=True,
            start=original_start,
            end=original_end,
            method="whitespace_insensitive",
        )

    return VerifyResult(verified=False, start=0, end=0, method="failed")
