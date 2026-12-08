from datetime import UTC, datetime

import httpx

from app.pipeline.ingest import ingest_text
from app.schemas import EvidenceChunk, EvidenceKind, EvidenceSource


async def search_stackexchange(
    keywords: list[str],
    site: str = "stackoverflow",
    max_results: int = 10,
) -> tuple[list[EvidenceSource], list[EvidenceChunk], str | None]:
    sources: list[EvidenceSource] = []
    all_chunks: list[EvidenceChunk] = []
    warning: str | None = None
    
    base_url = "https://api.stackexchange.com/2.3/search/advanced"
    
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            for keyword in keywords[:3]:
                try:
                    params = {
                        "order": "desc",
                        "sort": "relevance",
                        "q": keyword,
                        "site": site,
                        "pagesize": str(max_results),
                        "filter": "withbody",
                    }
                    
                    response = await client.get(base_url, params=params)
                    
                    if response.status_code == 429:
                        warning = "StackExchange rate limit reached"
                        continue
                    
                    if response.status_code != 200:
                        warning = f"StackExchange error: {response.status_code}"
                        continue
                    
                    data = response.json()
                    
                    for item in data.get("items", [])[:max_results]:
                        source_id = f"se_{item['question_id']}"
                        title = item.get("title", "Untitled")
                        url = item.get("link") or f"https://{site}.com/questions/{item['question_id']}"
                        
                        body = item.get("body", "")
                        text_content = f"{title}\n\n{body}"
                        
                        if not text_content.strip():
                            continue
                        
                        source = EvidenceSource(
                            id=source_id,
                            kind=EvidenceKind.stackexchange,
                            title=title,
                            url=url,
                            created_at=datetime.now(UTC),
                        )
                        sources.append(source)
                        
                        try:
                            _, chunks, _, _ = ingest_text(text_content, source_id)
                            all_chunks.extend(chunks)
                        except ValueError:
                            pass
                
                except (httpx.TimeoutException, httpx.RequestError) as e:
                    warning = f"StackExchange request failed: {e}"
                    continue
    
    except Exception as e:
        warning = f"StackExchange search error: {e}"
    
    return sources, all_chunks, warning
