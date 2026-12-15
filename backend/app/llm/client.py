import contextlib
import hashlib
import json
import random
import tempfile
import time
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel

from app.config import settings
from app.llm.providers import (
    PROVIDERS,
    LLMRateLimitError,
    LLMUnavailableError,
    LLMValidationError,
    Provider,
)

ModelT = TypeVar("ModelT", bound=BaseModel)


class FakeLLM:
    def __init__(self) -> None:
        self.responses: list[str] = []
        self.call_count = 0
        self.should_fail_429 = False
        self.should_fail_bad_json = False
        self.should_timeout = False

    def queue_response(self, response: str) -> None:
        self.responses.append(response)

    def set_rule_based_response(self, rule: object) -> None:
        pass

    async def complete(
        self,
        system: str,
        user: str,
        temperature: float,  # noqa: ARG002
    ) -> str:
        self.call_count += 1
        
        if self.should_fail_429:
            raise LLMRateLimitError(60)
        
        if self.should_timeout:
            raise TimeoutError("LLM timeout")
        
        if self.responses:
            return self.responses.pop(0)

        chunk_id = "sample_1_chunk_0"
        if "CHUNK_ID: " in user:
            chunk_id = user.split("CHUNK_ID: ")[1].split("]")[0]
        
        if "devil" in system.lower() or "counter_argument" in system.lower():
            return json.dumps({
                "counter_arguments": {
                    "sample": "The evidence comes from a single respondent, so the willingness-to-pay signal may not generalize."
                },
                "risks": [
                    "Evidence is limited to one source",
                    "Price sensitivity may be overstated by a single quote",
                    "Dependency visualization may be hard to differentiate"
                ]
            })

        if "cluster" in system.lower():
            labels: dict[str, str] = {}
            try:
                payload = json.loads(user[user.index("{"):user.rindex("}") + 1])
                friendly = {
                    "cost": "Pricing & Cost",
                    "usability": "Usability",
                    "performance": "Performance",
                    "support": "Support",
                    "features": "Feature Gaps",
                    "ungrouped": "Dependency & Coordination",
                }
                labels = {key: friendly.get(key, key.title()) for key in payload}
            except (ValueError, json.JSONDecodeError):
                labels = {}
            return json.dumps({"labels": labels})
        
        if "assumption" in user.lower() or "assumption" in system.lower():
            evidence_ids: list[str] = []
            start = 0
            while True:
                open_idx = user.find("[", start)
                if open_idx == -1:
                    break
                close_idx = user.find("]", open_idx)
                if close_idx == -1:
                    break
                candidate = user[open_idx + 1:close_idx].strip()
                if candidate.endswith("_pain_0") or "_pain_" in candidate:
                    evidence_ids.append(candidate)
                start = close_idx + 1
            if not evidence_ids:
                evidence_ids = ["sample_1_chunk_0_pain_0"]
            return json.dumps({
                "assumptions": [
                    {
                        "statement": "At least 60% of small startup engineering managers will adopt a tool that visualizes cross-project dependency chains.",
                        "category": "problem",
                        "evidence_ids": evidence_ids[:1],
                        "strength": "weak",
                        "strength_reason": "Direct customer quote about dependency issues",
                        "cheapest_test": "Interview 5 project managers about dependency tracking needs"
                    },
                    {
                        "statement": "At least 50% of teams will accept a per-user price under $5/month.",
                        "category": "willingness_to_pay",
                        "evidence_ids": evidence_ids[:1],
                        "strength": "weak",
                        "strength_reason": "Direct customer quote about pricing",
                        "cheapest_test": "Run a landing page pricing test with three price points"
                    }
                ]
            })
        
        if "extract" in user.lower() or "pain" in system.lower():
            return json.dumps({
                "pains": [
                    {
                        "quote": "The biggest pain point is that none of them handle dependencies well.",
                        "paraphrase": "Current tools don't handle project dependencies properly.",
                        "source_chunk_id": chunk_id,
                        "severity": 5,
                        "who": "Project manager"
                    },
                    {
                        "quote": "My developers never update their status in time, so I'm constantly chasing them for updates.",
                        "paraphrase": "Team members don't provide timely status updates.",
                        "source_chunk_id": chunk_id,
                        "severity": 4,
                        "who": "Manager"
                    },
                    {
                        "quote": "Cost is also a factor. We're a small startup and paying $15/user/month for 50+ projects adds up quickly.",
                        "paraphrase": "Per-user pricing is too expensive for small teams.",
                        "source_chunk_id": chunk_id,
                        "severity": 3,
                        "who": "Startup founder"
                    }
                ]
            })

        if "brief" in user.lower():
            return json.dumps({
                "markdown": "# Validation Brief\n\n## Executive Summary\nBased on customer evidence analysis, there is strong demand for a project management tool that handles dependencies better.\n\n## Key Pain Points\n1. **Dependency Management**: Current tools don't handle complex project dependencies\n2. **Team Visibility**: Manual status updates are time-consuming\n3. **Pricing**: Per-user costs are prohibitive for small teams\n\n## Recommendations\n- Focus on dependency visualization features\n- Implement automated status tracking from GitHub/Jira\n- Offer competitive pricing under $5/user/month"
            })
        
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
        preferred = Path(cache_dir or settings.CACHE_DIR)
        try:
            preferred.mkdir(parents=True, exist_ok=True)
            self.cache_dir = preferred
        except OSError:
            fallback = Path(tempfile.gettempdir()) / "groundwork-cache"
            fallback.mkdir(parents=True, exist_ok=True)
            self.cache_dir = fallback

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
        with contextlib.suppress(OSError):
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

        if not test_mode and settings.USE_FAKE_LLM:
            self.fake_llm = FakeLLM()
        elif not test_mode:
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
        self, text: str, schema: type[ModelT]
    ) -> ModelT:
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
        schema: type[ModelT],
        temperature: float = 0.7,
        max_retries: int = 2,
    ) -> ModelT:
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
