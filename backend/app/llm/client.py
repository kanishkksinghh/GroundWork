import hashlib
import json
import random
import time
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from app.config import settings
from app.llm.providers import (
    PROVIDERS,
    LLMRateLimitError,
    LLMUnavailableError,
    LLMValidationError,
    Provider,
)


class FakeLLM:
    def __init__(self) -> None:
        self.responses: list[str] = []
        self.call_count = 0
        self.should_fail_429 = False
        self.should_fail_bad_json = False
        self.should_timeout = False

    def queue_response(self, response: str) -> None:
        self.responses.append(response)

    def set_rule_based_response(self, rule: Any) -> None:
        pass

    async def complete(
        self,
        system: str,  # noqa: ARG002
        user: str,  # noqa: ARG002
        temperature: float,  # noqa: ARG002
    ) -> str:
        self.call_count += 1
        
        if self.should_fail_429:
            raise LLMRateLimitError(60)
        
        if self.should_timeout:
            raise TimeoutError("LLM timeout")
        
        if self.responses:
            return self.responses.pop(0)
        
        return json.dumps({"result": "fake_response"})


class UsageTracker:
    def __init__(self) -> None:
        self.records: list[dict[str, Any]] = []

    def record(
        self,
        run_id: str,
        step: str,
        provider: str,
        model: str,
        prompt_tokens: int,
        completion_tokens: int,
        latency_ms: int,
        cache_hit: bool,
        success: bool,
    ) -> None:
        self.records.append({
            "run_id": run_id,
            "step": step,
            "provider": provider,
            "model": model,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "latency_ms": latency_ms,
            "cache_hit": cache_hit,
            "success": success,
        })


class RateLimiter:
    def __init__(self, calls_per_minute: int = 10) -> None:
        self.calls_per_minute = calls_per_minute
        self.calls: list[float] = []

    def acquire(self) -> bool:
        now = time.time()
        self.calls = [c for c in self.calls if now - c < 60]
        
        if len(self.calls) >= self.calls_per_minute:
            return False
        
        self.calls.append(now)
        return True

    def wait_time(self) -> float:
        if not self.calls:
            return 0.0
        now = time.time()
        oldest = min(self.calls)
        return max(0, 60 - (now - oldest))


class DiskCache:
    def __init__(self, cache_dir: str | None = None) -> None:
        self.cache_dir = Path(cache_dir or settings.CACHE_DIR)
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    def _key(self, prompt: str, schema: type[BaseModel], temperature: float) -> str:
        data = f"{prompt}:{schema.model_json_schema()}:{temperature}"
        return hashlib.sha256(data.encode()).hexdigest()

    def get(
        self, prompt: str, schema: type[BaseModel], temperature: float
    ) -> str | None:
        key = self._key(prompt, schema, temperature)
        path = self.cache_dir / f"{key}.json"
        
        if path.exists():
            return path.read_text()
        
        return None

    def set(
        self,
        prompt: str,
        schema: type[BaseModel],
        temperature: float,
        response: str,
    ) -> None:
        key = self._key(prompt, schema, temperature)
        path = self.cache_dir / f"{key}.json"
        path.write_text(response)


class LLMClient:
    def __init__(
        self,
        usage_tracker: UsageTracker | None = None,
        cache: DiskCache | None = None,
        test_mode: bool = False,
    ) -> None:
        self.providers: dict[str, Provider] = {}
        self.usage = usage_tracker or UsageTracker()
        self.rate_limiters: dict[str, RateLimiter] = {}
        self.fake_llm: FakeLLM | None = None
        self._test_mode = test_mode

        if cache:
            self.cache = cache
        elif test_mode:
            import tempfile
            self.cache = DiskCache(tempfile.mkdtemp())
        else:
            self.cache = DiskCache()

        if not test_mode:
            for name in settings.get_provider_order():
                if name in PROVIDERS:
                    self.providers[name] = PROVIDERS[name]()
                    self.rate_limiters[name] = RateLimiter()

    def set_fake_llm(self, fake: FakeLLM) -> None:
        self.fake_llm = fake

    def _strip_code_fences(self, text: str) -> str:
        text = text.strip()
        if text.startswith("```"):
            lines = text.split("\n")
            if lines[0].startswith("```"):
                lines = lines[1:]
            if lines and lines[-1].strip() == "```":
                lines = lines[:-1]
            text = "\n".join(lines)
        return text.strip()

    def _validate_json(
        self, text: str, schema: type[BaseModel]
    ) -> BaseModel:
        try:
            data = json.loads(text)
            return schema.model_validate(data)
        except json.JSONDecodeError as e:
            raise LLMValidationError(f"Invalid JSON: {e}") from e

    async def complete_json(
        self,
        step: str,
        run_id: str,
        system: str,
        user: str,
        schema: type[BaseModel],
        temperature: float = 0.7,
        max_retries: int = 2,
    ) -> BaseModel:
        prompt = f"{system}\n{user}"
        
        cached = self.cache.get(prompt, schema, temperature)
        if cached:
            result = self._validate_json(cached, schema)
            self.usage.record(
                run_id=run_id,
                step=step,
                provider="cache",
                model="cached",
                prompt_tokens=0,
                completion_tokens=0,
                latency_ms=0,
                cache_hit=True,
                success=True,
            )
            return result

        if self.fake_llm:
            response = await self.fake_llm.complete(system, user, temperature)
            response = self._strip_code_fences(response)
            result = self._validate_json(response, schema)
            self.usage.record(
                run_id=run_id,
                step=step,
                provider="fake",
                model="fake",
                prompt_tokens=0,
                completion_tokens=0,
                latency_ms=0,
                cache_hit=False,
                success=True,
            )
            return result

        errors: list[str] = []
        
        for name, provider in self.providers.items():
            limiter = self.rate_limiters.get(name)
            if limiter and not limiter.acquire():
                wait = limiter.wait_time()
                time.sleep(wait + random.uniform(0.1, 1.0))

            for attempt in range(max_retries):
                try:
                    start = time.time()
                    response = await provider.complete(system, user, temperature)
                    latency_ms = int((time.time() - start) * 1000)
                    
                    response = self._strip_code_fences(response)
                    
                    try:
                        result = self._validate_json(response, schema)
                        self.cache.set(prompt, schema, temperature, response)
                        self.usage.record(
                            run_id=run_id,
                            step=step,
                            provider=name,
                            model=getattr(provider, "model", "unknown"),
                            prompt_tokens=len(prompt) // 4,
                            completion_tokens=len(response) // 4,
                            latency_ms=latency_ms,
                            cache_hit=False,
                            success=True,
                        )
                        return result
                    except LLMValidationError as e:
                        if attempt < max_retries - 1:
                            continue
                        errors.append(f"{name}: {e}")

                except LLMRateLimitError:
                    errors.append(f"{name}: rate limited")
                    break

                except (LLMUnavailableError, TimeoutError) as e:
                    errors.append(f"{name}: {e}")
                    break

        self.usage.record(
            run_id=run_id,
            step=step,
            provider="none",
            model="none",
            prompt_tokens=0,
            completion_tokens=0,
            latency_ms=0,
            cache_hit=False,
            success=False,
        )
        raise LLMUnavailableError(f"All providers failed: {'; '.join(errors)}")


_client: LLMClient | None = None


def get_client() -> LLMClient:
    global _client
    if _client is None:
        _client = LLMClient()
    return _client


def set_client(client: LLMClient) -> None:
    global _client
    _client = client
