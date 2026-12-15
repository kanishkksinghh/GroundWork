# Groundwork

AI agent for early-stage founder validation. Extracts pain points from evidence, verifies quotes word-for-word, and helps you turn them into testable assumptions and a validation brief.

## Quick Start

1. **Try Sample Mode** (no API keys required):
   - Open the app and describe your idea and target customer in the chat intake
   - Choose **Try the sample** evidence
   - Review the evidence, confirm, and start mining
   - Rule on Checkpoint 1 clusters and Checkpoint 2 assumptions
   - Review, copy or download the validation brief

## Features

- **Chat-style intake**: scripted assistant conversation for idea, customer and evidence; no free-form LLM chat and no extra quota use
- **Long ideas supported**: idea limit is 10,000 characters, configured on the server via `IDEA_MAX_CHARS` and exposed at `GET /api/config`; composer counter, warning state, auto-grow and collapsed long messages
- **Evidence attachments**: `.pdf`, `.docx`, `.doc`, `.xlsx`, `.xls` only; pasted text still supported
- **Quote Verification**: every quote is verified word-for-word in code and shown with a Verified badge
- **Two server-enforced checkpoints**: human reviews pain points and assumptions before the brief can proceed
- **Evidence drawer**: open any verified quote to see the source text highlighted in context
- **Looping video background**: dark-only UI with a transparent fixed header, same-origin `/bg/loop3.mp4`, CSS poster fallback, reduced-motion support, small-screen/data-saver skip, and autoplay retry
- **Free Models Only**: works with free-tier/open-weight models and sample mode without keys
- **Sample Mode**: judges can test with no setup

## Dark-only design

The app is intentionally **dark only**. There is no theme toggle or light theme token set or `localStorage` theme logic. `color-scheme: dark` is set in CSS and in `<meta name="color-scheme" content="dark">`, with a dark `theme-color` meta tag. Form controls, scrollbars and autofill are styled dark; the page stays dark when the OS prefers light.

## Typography and fonts

- Everything except the wordmark uses self-hosted **Poppins** (400/500/600/700) via `@fontsource/poppins`. No Google Fonts requests are made.
- The `GROUNDWORK` wordmark uses a `@font-face` for `/fonts/horizon.woff2` (`font-display: swap`) and is applied only to the wordmark. Fallback chain: `Horizon`, `Michroma` (self-hosted via `@fontsource/michroma`, SIL Open Font License 1.1), then Poppins Bold.
- **Horizon font placement:** place the user-supplied file at `frontend/public/fonts/horizon.woff2`. If the file is missing, the app automatically renders the Michroma/Poppins fallback chain; the current workspace does not contain `horizon.woff2` and its licence is not confirmed in the repo.
- Licences: Poppins is by the Indian Type Foundry, SIL Open Font License 1.1; Michroma is SIL Open Font License 1.1.

## Supported attachment types and limits

Accepted file picker/upload extensions are exactly:

```
.pdf, .docx, .doc, .xlsx, .xls
```

`.txt`, `.md`, `.csv`, `.png`, `.xlsm` and other formats are **not** accepted as attachments; paste text into the composer for plain text. Uploaded files are validated by extension **and** magic bytes (PDF header, ZIP container for docx/xlsx, OLE header for doc/xls); mismatches such as an `.exe` renamed to `.pdf` are rejected.

### Limits and safety caps

- `IDEA_MAX_CHARS`: **10,000** characters (10,000 accepted; 10,001 rejected with HTTP 422 and a clear message)
- `MAX_FILE_MB`: **10 MB** per file (checked before reading the full upload into memory)
- `MAX_EVIDENCE_CHARS`: **100,000** characters total across pasted and file evidence
- PDF: page-by-page text extraction, **100 page cap** with skipped-page reporting; encrypted/password PDFs rejected; PDFs with no extractable text (scanned images) rejected with a paste-text suggestion; no OCR
- `.docx`: paragraphs, headings and table cell text in reading order; macros, embedded objects and images ignored
- `.xlsx` / `.xls`: read-only, **cached formula values only** (formulas are never evaluated); macro-enabled formats rejected; numeric-only columns and empty rows skipped; converted rows use `Header: value` text; caps of **20 sheets / 5,000 rows / 200,000 cells** with skipped reporting
- Multi-sheet or multi-text-column workbooks show sheet and column quick chips in the chat; default is all sheets with all text columns
- ZIP safety for `.docx`/`.xlsx`: maximum 1,000 entries, 25 MB total uncompressed size and compression-ratio cap (zip-bomb rejection)
- Legacy `.doc`: best-effort conversion through `antiword` or LibreOffice if available in the environment (Docker includes the small `antiword` package); otherwise returns a friendly message asking you to save as `.docx` and try again
- No PyMuPDF/AGPL; parsing libraries are free/permissive (`pypdf` BSD, `python-docx` MIT, `openpyxl` MIT, `xlrd` BSD)
- File parsing/uploading makes **zero LLM calls**

### Pipeline fit

Extracted file text goes through the exact same normalization, PII masking with counts, injection-phrase flagging, chunking with offsets and source records as pasted evidence. File-derived sources are stored with kind `file` plus filename, type, pages or sheets used, characters extracted, warnings, masked-PII count and chunk count, and work with the evidence drawer highlight and quote verification.

## Background video and credits

- Current source: `frontend/public/bg/loop3.mp4` (120,089 bytes, under the 6 MB cap), served same-origin as `/bg/loop3.mp4?v=3` for cache busting.
- Old `loop.mp4` / `loop2.mp4` / `.webm` references were removed.
- Properties: autoplay/muted/loop/playsinline/no controls; first and last frames are close (no loop-jump warning).
- **Audio warning:** `loop3.mp4` contains an audio track handler (`soun`); the player is muted, but the source file should ideally be made silent. See `docs/ai_disclosure_notes.md`.
- **Credit/licence:** the clip was supplied in the project workspace as `loop3.mp4`; replace this line with the creator/licence attribution if it came from an external source.

## Architecture

```
Evidence -> Extract -> Verify -> Cluster -> Checkpoint 1 ->
Assumptions -> Devil's Advocate -> Checkpoint 2 -> Brief
```

## Tech Stack

- **Backend**: Python 3.11+, FastAPI, Pydantic v2
- **File parsers**: pypdf, python-docx, openpyxl, xlrd (optional antiword for `.doc`)
- **Frontend**: React, TypeScript, Tailwind, Vite
- **Fonts**: Poppins + Michroma via `@fontsource`, Horizon from `/fonts/horizon.woff2`
- **LLM**: Provider chain (OpenRouter, Gemini, Ollama)
- **Storage**: SQLite (in-memory demo state)

## API Endpoints

- `GET /api/config` - Public idea/evidence/file limits and allowed extensions
- `POST /api/runs` - Create new run (can defer sample evidence)
- `PATCH /api/runs/{id}` - Update idea/customer before mining
- `POST /api/runs/{id}/evidence` - Add pasted evidence
- `POST /api/runs/{id}/evidence/file` - Upload `.pdf`/`.docx`/`.doc`/`.xlsx`/`.xls` with optional `sheet_name`, `columns`, `replace_source_id`
- `POST /api/runs/{id}/evidence/sample` - Attach bundled sample evidence
- `GET /api/runs/{id}/state` - Restore the full chat thread from server state
- `POST /api/runs/{id}/mine` - Extract and verify pain points (records work-log progress)
- `GET /api/runs/{id}/clusters` - Get clusters
- `POST /api/runs/{id}/clusters/{cluster_id}/decision` - Keep/reject/merge/rename
- `POST /api/runs/{id}/generate-assumptions` - Generate assumptions from kept clusters
- `GET /api/runs/{id}/assumptions` - Get assumptions
- `POST /api/runs/{id}/assumptions/{assumption_id}/decision` - Accept/edit/reject with reason
- `POST /api/runs/{id}/brief` - Generate validation brief
- `GET /api/runs/{id}/brief` - Get brief markdown

## Development

```bash
# Backend
cd backend
pip install -e ".[dev]"
python -m uvicorn app.main:app --reload

# Frontend
cd frontend
npm install
npm run dev

# Tests
make lint
make typecheck
make test
make e2e

# Measure 10k idea prompt/token impact
python scripts/measure_idea_impact.py
```

## Deployment

Deployed to HuggingFace Spaces with Docker:

```bash
docker build -t groundwork .
docker run -p 7860:7860 groundwork
```

The Docker runtime installs the optional `antiword` apt package for best-effort legacy `.doc` support; everything else is pip/npm-installed without paid dependencies.

## AI Disclosure

This code was written with AI assistance (Claude Code). The runtime agent uses free-tier or open-weight models:
- OpenRouter (Gemma 7B, free tier)
- Google Gemini Pro (free tier)
- Ollama (local open-weight fallback)

**No paid models are used at runtime.** The chat intake is a deterministic scripted state machine and makes no LLM calls; assistant messages are templated text or verified API results. File upload and parsing make no LLM calls.

The 10,000-character idea adds a measured **+29,640 prompt characters (~+7,410 estimated tokens at chars/4)** across the three idea-bearing calls (extraction, assumptions, devil's advocate) versus a 120-character baseline; full per-call numbers and methodology are in [`docs/ai_disclosure_notes.md`](docs/ai_disclosure_notes.md).

### Font licence
Poppins is self-hosted with `@fontsource/poppins` (weights 400, 500, 600, 700), licensed under the **SIL Open Font License, Version 1.1** (`OFL-1.1`). Michroma is self-hosted with `@fontsource/michroma`, also **SIL Open Font License 1.1**. Horizon is expected at `/fonts/horizon.woff2` as a user-supplied asset; its licence is not confirmed in this repo.

## License

MIT (project code). Poppins and Michroma font files remain under the SIL Open Font License 1.1.

## Verification

- Quote fidelity: 100% (every quote verified in code)
- Backend tests: 64 passing, 1 skipped (`.doc` converter availability; friendly fallback tested)
- Frontend unit tests: 18 passing
- Playwright e2e/a11y/screenshot tests: 22 passing
- Video asset: `loop3.mp4` ~117 KB (< 6 MB); audio-track warning noted above
- Accessibility: axe zero serious violations across dark-mode screens at 1440px and 390px
