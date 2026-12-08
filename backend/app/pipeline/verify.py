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


def verify_quote(quote: str, chunk_text: str) -> VerifyResult:
    quote_normalized = " ".join(quote.split())
    chunk_normalized = " ".join(chunk_text.split())
    
    if quote_normalized in chunk_normalized:
        start = chunk_normalized.find(quote_normalized)
        end = start + len(quote_normalized)
        return VerifyResult(verified=True, start=start, end=end, method="exact")
    
    import re
    quote_no_space = re.sub(r"\s+", "", quote)
    chunk_no_space = re.sub(r"\s+", "", chunk_text)
    
    if quote_no_space in chunk_no_space:
        start = chunk_no_space.find(quote_no_space)
        end = start + len(quote_no_space)
        return VerifyResult(verified=True, start=start, end=end, method="whitespace_insensitive")
    
    return VerifyResult(verified=False, start=0, end=0, method="failed")
