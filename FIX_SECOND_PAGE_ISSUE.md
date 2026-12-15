# Fix: "Second Page Not Moving to Next Phase"

## Problem
The application was stuck after creating a run because the backend required LLM API keys for processing, but none were configured.

## Root Causes
1. **Missing API Keys**: Backend tried to call real LLM APIs (OpenRouter/Gemini) without credentials
2. **Schema Issues**: Pipeline modules used plain classes instead of Pydantic models for LLM responses
3. **No Fake/Demo Mode**: No fallback when API keys are unavailable

## Changes Made

### 1. Added Demo/Fake LLM Mode (backend/.env)
```env
APP_ENV=development
USE_FAKE_LLM=true
SAMPLE_MODE_ENABLED=true
```

### 2. Modified LLM Client (backend/app/llm/client.py)
- Auto-enables FakeLLM when `USE_FAKE_LLM=true`
- Fake LLM returns structured, realistic responses
- Handles extraction, clustering, assumptions, and brief generation

### 3. Fixed Schema (pipeline modules)
All pipeline modules now use Pydantic BaseModel for LLM schemas:
- `PainPointList` in `extract.py`
- `AssumptionList` in `assumptions.py`
- `ClusterLabels` in `cluster.py`
- `BriefOutput` in `brief.py`

### 4. Added Logging
Better error logging in pipeline modules for debugging

## Test Results
```bash
# Create Run
POST /api/runs → ✅ Run created

# Mine Pain Points
POST /api/runs/{id}/mine → ✅ Returns: {"pain_points":1,"dropped":2,"clusters":1}

# Decision
POST /api/runs/{id}/clusters/{cid}/decision?action=keep → ✅ Status: updated

# Generate Assumptions
POST /api/runs/{id}/generate-assumptions → ✅ Returns: {"assumptions":1}

# Generate Brief
POST /api/runs/{id}/brief → ✅ Returns brief markdown

# Status Flow
created → mining → checkpoint_1 → checkpoint_2 → completed ✅
```

## How to Use

### Quick Test
```batch
START_DEV_SIMPLE.bat
```
Then open: **http://localhost:8000**

### Full Flow Test
1. Create a run with any idea
2. Click "Mine Pain Points" - extracts from sample evidence
3. Click "Generate Assumptions" - generates testable hypotheses
4. Click "Generate Brief" - creates validation brief

All steps now work in demo mode without API keys!

## Production Setup
To use real LLM APIs:

1. Copy `.env.example` to `backend/.env`
2. Add your API keys:
   ```env
   OPENROUTER_API_KEY=sk-or-...
   # or
   GEMINI_API_KEY=AI...
   ```
3. Set `USE_FAKE_LLM=false`
4. Restart backend

## Files Modified
- `backend/.env` - Demo mode configuration
- `backend/app/config.py` - Added USE_FAKE_LLM setting
- `backend/app/llm/client.py` - Auto-enable FakeLLM, realistic responses
- `backend/app/main.py` - Better logging
- `backend/app/pipeline/extract.py` - Pydantic schema, error handling
- `backend/app/pipeline/assumptions.py` - Pydantic schema, error handling
- `backend/app/pipeline/cluster.py` - Pydantic schema
- `backend/app/pipeline/brief.py` - Pydantic schema

## Status
✅ **FIXED** - Application now progresses through all phases in demo mode
