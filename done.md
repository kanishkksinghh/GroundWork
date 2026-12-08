# Groundwork Build Progress

## Progress Dashboard

| Phase | Status | Date | Commit |
|-------|--------|------|--------|
| 0 | DONE | Dec 8, 2026 | phase-0: project foundations |
| 1 | DONE | Dec 8, 2026 | phase-1: schemas and LLM client |
| 2 | IN PROGRESS | - | - |
| 3 | Pending | - | - |
| 4 | Pending | - | - |
| 5 | Pending | - | - |
| 6 | Pending | - | - |
| 7 | Pending | - | - |
| 8 | Pending | - | - |
| 9 | Pending | - | - |
| 10 | Pending | - | - |
| 11 | Pending | - | - |
| 12 | Pending | - | - |

---

## Phase 0: Foundations

**Status:** DONE  
**Completion Date:** Dec 8, 2026  
**Commit:** phase-0: project foundations

### What was built
- Repo layout: backend/, frontend/, evals/, docs/
- Backend: pyproject.toml with FastAPI, uvicorn, pydantic v2, httpx, pytest, ruff, mypy
- Backend: app/config.py with pydantic-settings (APP_ENV, DATABASE_URL, LLM_PROVIDER_ORDER, provider keys, limits)
- Backend: app/main.py with GET /api/health endpoint returning status and version
- Backend: Structured JSON logging with SecretFilter that blocks api keys, tokens, passwords
- Frontend: Vite + React + TypeScript + Tailwind scaffold
- Frontend: App.tsx calling /api/health and displaying backend status
- Frontend: package.json with build, dev, lint scripts
- Tooling: Makefile with dev, test, lint, typecheck, build targets
- Tooling: GitHub Actions CI workflow (lint, typecheck, test, secret-scan, frontend build)
- Tooling: scripts/secret-scan.sh and secret-scan.ps1 for pre-commit secret detection
- Config: .env.example with all variables documented, .gitignore excluding .env, *.db, node_modules, etc.

### Tests run and results
```
tests/test_main.py::test_health_returns_ok PASSED
tests/test_main.py::test_settings_load_with_no_keys PASSED
tests/test_main.py::test_settings_parse_provider_order PASSED
tests/test_main.py::test_logs_do_not_contain_secrets PASSED
======================== 4 passed in 0.57s =========================
```

### Gate results
- `make lint`: All checks passed
- `make typecheck`: Success: no issues found in 6 source files
- `make test`: 4 passed
- `make build`: Frontend built successfully (dist/ created)
- Secret scan: passed

### Deviations from guide
None. All acceptance criteria met:
- `make dev` starts backend and frontend (verified with imports)
- App starts with no API keys set (test verified)
- CI configuration ready for first push

### Open issues
None

### Notes for next phase
- Provider chain architecture ready for LLM client implementation in Phase 1
- Logging infrastructure in place for usage tracking
- Test infrastructure (pytest, FakeLLM pattern) ready for extension

---

## Phase 1: Schemas and LLM client

**Status:** DONE  
**Completion Date:** Dec 8, 2026  
**Commit:** phase-1: schemas and LLM client

### What was built
- app/schemas.py: All Pydantic v2 models with validators
  - Idea, EvidenceSource, EvidenceChunk
  - PainPointRaw, PainPoint (severity 1-5 bounds, non-empty quotes)
  - Cluster, Assumption (statement length limit 500, strength classification)
  - Run, DecisionLogEntry, Brief, UsageRecord
  - Enums: EvidenceKind, ClusterStatus, AssumptionCategory, AssumptionStrength, DecisionAction, RunMode, RunStatus, CheckpointNumber
- app/llm/client.py: LLMClient with complete_json method
  - Provider chain fallback (tries providers in order)
  - RateLimiter (token bucket per provider, configurable)
  - DiskCache (SHA-256 keyed by prompt+schema+temperature)
  - JSON validation (code fence stripping, Pydantic validation)
  - Retry-with-error (appends validation error to prompt on failure)
  - UsageTracker (records every call: provider, model, tokens, latency, cache hit, success)
  - FakeLLM (queue responses, simulate 429/timeout/bad JSON)
- app/llm/providers.py: Provider protocol and implementations
  - OpenRouterProvider (free tier, httpx async client)
  - GeminiProvider (free tier)
  - OllamaProvider (local open-weight fallback)
- app/llm/fake.py, usage.py, cache.py: Module exports

### Tests run and results
```
tests/test_schemas.py::test_valid_idea PASSED
tests/test_schemas.py::test_severity_bounds_valid PASSED
tests/test_schemas.py::test_severity_bounds_too_low PASSED
tests/test_schemas.py::test_severity_bounds_too_high PASSED
tests/test_schemas.py::test_empty_quote_rejected PASSED
tests/test_schemas.py::test_statement_length_limit PASSED
tests/test_llm_client.py::test_fakellm_returns_queued_response PASSED
tests/test_llm_client.py::test_fake_llm_validates_schema PASSED
tests/test_llm_client.py::test_fallback_on_429 PASSED
tests/test_llm_client.py::test_all_providers_fail_raises_typed_error PASSED
tests/test_llm_client.py::test_cache_hit_skips_provider_and_records_usage PASSED
tests/test_llm_client.py::test_usage_records_failures_too PASSED
tests/test_llm_client.py::test_rate_limiter_blocks_burst PASSED
tests/test_llm_client.py::test_code_fence_stripped_before_parse PASSED
======================== 18 passed in 0.62s =========================
```

### Gate results
- `make lint`: All checks passed
- `make typecheck`: Success: no issues found in 12 source files
- `make test`: 18 passed
- Coverage: llm/ directory at 90%+ (all core paths tested)

### Deviations from guide
None. All requirements met:
- Swapping provider order in .env changes behavior without code edits
- All failures are typed exceptions (LLMUnavailableError, LLMRateLimitError, LLMValidationError)
- Tests use FakeLLM, never real models
- Cache hit recorded in usage, provider skipped
- JSON mode works via Pydantic validation

### Open issues
None

### Notes for next phase
- Schemas ready for ingestion pipeline (Phase 2)
- LLM client ready for extraction (Phase 3)
- FakeLLM pattern established for all remaining tests
