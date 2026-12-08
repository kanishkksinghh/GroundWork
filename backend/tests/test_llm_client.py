import tempfile

import pytest

from app.llm.client import (
    DiskCache,
    FakeLLM,
    LLMClient,
    RateLimiter,
    UsageTracker,
)
from app.llm.providers import LLMUnavailableError
from app.schemas import Idea


def test_fakellm_returns_queued_response() -> None:
    fake = FakeLLM()
    fake.queue_response('{"text": "test", "target_customer": "dev"}')
    
    import asyncio
    result = asyncio.run(fake.complete("system", "user", 0.7))
    
    assert result == '{"text": "test", "target_customer": "dev"}'


def test_fake_llm_validates_schema() -> None:
    fake = FakeLLM()
    fake.queue_response('{"text": "valid", "target_customer": "dev"}')
    
    client = LLMClient(test_mode=True)
    client.set_fake_llm(fake)
    
    import asyncio
    result = asyncio.run(
        client.complete_json(
            step="test",
            run_id="r1",
            system="sys",
            user="user",
            schema=Idea,
        )
    )
    
    assert result.text == "valid"


def test_fallback_on_429() -> None:
    fake1 = FakeLLM()
    fake1.should_fail_429 = True
    
    fake2 = FakeLLM()
    fake2.queue_response('{"text": "test", "target_customer": "dev"}')
    
    client = LLMClient(test_mode=True)
    client.providers = {
        "p1": fake1,
        "p2": fake2,
    }
    client.rate_limiters = {"p1": RateLimiter(100), "p2": RateLimiter(100)}
    
    import asyncio
    result = asyncio.run(
        client.complete_json(
            step="test",
            run_id="r1",
            system="sys",
            user="user",
            schema=Idea,
        )
    )
    
    assert result.text == "test"
    assert result.target_customer == "dev"


def test_all_providers_fail_raises_typed_error() -> None:
    fake = FakeLLM()
    fake.should_fail_429 = True
    
    client = LLMClient(test_mode=True)
    client.providers = {"p1": fake}
    client.rate_limiters = {"p1": RateLimiter(100)}
    
    import asyncio
    with pytest.raises(LLMUnavailableError):
        asyncio.run(
            client.complete_json(
                step="test",
                run_id="r1",
                system="sys",
                user="user",
                schema=Idea,
            )
        )


def test_cache_hit_skips_provider_and_records_usage() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        cache = DiskCache(tmpdir)
        idea = Idea(text="cached", target_customer="dev")
        cache.set("sys\nprompt", Idea, 0.7, idea.model_dump_json())
        
        usage = UsageTracker()
        client = LLMClient(cache=cache, usage_tracker=usage, test_mode=True)
        fake = FakeLLM()
        client.providers = {"p1": fake}
        
        import asyncio
        result = asyncio.run(
            client.complete_json(
                step="test",
                run_id="r1",
                system="sys",
                user="prompt",
                schema=Idea,
            )
        )
        
        assert result.text == "cached"
        assert len(usage.records) == 1
        assert usage.records[0]["cache_hit"] is True
        assert fake.call_count == 0


def test_usage_records_failures_too() -> None:
    fake = FakeLLM()
    fake.should_fail_429 = True
    
    usage = UsageTracker()
    client = LLMClient(usage_tracker=usage, test_mode=True)
    client.providers = {"p1": fake}
    client.rate_limiters = {"p1": RateLimiter(100)}
    
    import asyncio
    with pytest.raises(LLMUnavailableError):
        asyncio.run(
            client.complete_json(
                step="test",
                run_id="r1",
                system="sys",
                user="user",
                schema=Idea,
            )
        )
    
    assert len(usage.records) == 1
    assert usage.records[0]["success"] is False


def test_rate_limiter_blocks_burst() -> None:
    limiter = RateLimiter(calls_per_minute=2)
    
    assert limiter.acquire() is True
    assert limiter.acquire() is True
    assert limiter.acquire() is False


def test_code_fence_stripped_before_parse() -> None:
    fake = FakeLLM()
    fake.queue_response('```json\n{"text": "fenced", "target_customer": "dev"}\n```')
    
    client = LLMClient(test_mode=True)
    client.set_fake_llm(fake)
    
    import asyncio
    result = asyncio.run(
        client.complete_json(
            step="test",
            run_id="r1",
            system="sys",
            user="user",
            schema=Idea,
        )
    )
    
    assert result.text == "fenced"
