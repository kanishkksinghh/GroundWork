from datetime import UTC, datetime

import httpx

from app.pipeline.ingest import ingest_text
from app.schemas import EvidenceChunk, EvidenceKind, EvidenceSource


async def search_hacker_news(
    keywords: list[str],
    max_results: int = 10,
) -> tuple[list[EvidenceSource], list[EvidenceChunk], str | None]:
    sources: list[EvidenceSource] = []
    all_chunks: list[EvidenceChunk] = []
    warning: str | None = None
    
    base_url = "https://hn.algolia.com/api/v1/search"
    
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            for keyword in keywords[:3]:
                try:
                    params = {
                        "query": keyword,
                        "tags": "story",
                        "hitsPerPage": str(max_results),
                    }
                    
                    response = await client.get(base_url, params=params)
                    
                    if response.status_code == 429:
                        warning = "Hacker News rate limit reached"
                        continue
                    
                    if response.status_code != 200:
                        warning = f"Hacker News error: {response.status_code}"
                        continue
                    
                    data = response.json()
                    
                    for hit in data.get("hits", [])[:max_results]:
                        source_id = f"hn_{hit['objectID']}"
                        title = hit.get("title", "Untitled")
                        url = hit.get("url") or f"https://news.ycombinator.com/item?id={hit['objectID']}"
                        
                        text_content = f"{title}\n\n" + (hit.get("story_text") or "")
                        
                        if not text_content.strip():
                            continue
                        
                        source = EvidenceSource(
                            id=source_id,
                            kind=EvidenceKind.hn,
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
                    warning = f"Hacker News request failed: {e}"
                    continue
    
    except Exception as e:
        warning = f"Hacker News search error: {e}"
    
    return sources, all_chunks, warning
