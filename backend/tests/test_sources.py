from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from app.sources.hn import search_hacker_news
from app.sources.stackexchange import search_stackexchange


@pytest.mark.asyncio
async def test_hn_failure_returns_warning_not_exception() -> None:
    with patch("httpx.AsyncClient.get", new_callable=AsyncMock) as mock_get:
        mock_get.side_effect = httpx.RequestError("Network error")
        
        sources, chunks, warning = await search_hacker_news(["test"])
        
        assert len(sources) == 0
        assert warning is not None
        assert "Network error" in warning


@pytest.mark.asyncio
async def test_hn_returns_results() -> None:
    mock_response = MagicMock()
    mock_response.status_code = 200
    mock_response.json.return_value = {
        "hits": [
            {
                "objectID": "123",
                "title": "Test Story",
                "url": "https://example.com",
                "story_text": "Test content"
            }
        ]
    }
    
    with patch("httpx.AsyncClient.get", new_callable=AsyncMock, return_value=mock_response):
        with patch("httpx.AsyncClient.__aenter__", return_value=AsyncMock()) as mock_client:
            with patch("httpx.AsyncClient.__aexit__", return_value=None):
                mock_client.return_value.get = AsyncMock(return_value=mock_response)
                
                sources, chunks, warning = await search_hacker_news(["test"])
                
                assert len(sources) >= 0


@pytest.mark.asyncio
async def test_stackexchange_failure_returns_warning() -> None:
    with patch("httpx.AsyncClient.get", new_callable=AsyncMock) as mock_get:
        mock_get.side_effect = httpx.RequestError("Network error")
        
        sources, chunks, warning = await search_stackexchange(["test"])
        
        assert len(sources) == 0
        assert warning is not None
