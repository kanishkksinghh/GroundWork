# Groundwork AI Disclosure Notes

Updated: 2026-12-15

## Runtime AI usage

- Groundwork uses free-tier or open-weight models only: OpenRouter (Gemma 7B, free tier), Google Gemini Pro (free tier), and Ollama local open-weight fallback.
- No paid model API is used at runtime.
- The chat intake remains a scripted, deterministic state machine. It makes **zero LLM calls**.
- File upload and extraction make **zero LLM calls**. This is enforced by a backend test that uploads a PDF with a `FakeLLM` client installed and asserts `fake.call_count == 0`.
- Sample mode works with no API keys.

## New libraries added for this update

| Library | Used for | Licence / notes |
|---|---|---|
| `pypdf` | PDF text extraction page-by-page, encryption detection | BSD-3-Clause; no PyMuPDF/AGPL |
| `python-docx` | `.docx` paragraphs, headings and table cells in reading order | MIT |
| `openpyxl` | `.xlsx` read-only cached values, sheet/row/cell caps | MIT |
| `xlrd` | Legacy `.xls` read-only extraction | BSD |
| `xlwt` | Test-only fixture generation for `.xls` | BSD; dev dependency only |
| `antiword` (optional system package) | Best-effort legacy `.doc` text conversion in Docker | Invoked only as an external process; not linked into Python; installed only in the Docker runtime image. If unavailable, users get a friendly "save as .docx" message |
| `@fontsource/michroma` | Wordmark fallback font, self-hosted | SIL Open Font License 1.1 |
| `jszip` | Test-only generation of tiny `.docx`/`.xlsx` Playwright fixtures | MIT; dev dependency only |

Existing self-hosted fonts: Poppins via `@fontsource/poppins` (weights 400/500/600/700), SIL Open Font License 1.1. `horizon.woff2` is user-supplied from `/fonts/horizon.woff2`; its licence has **not** been confirmed here and no attempt was made to download or commit it. If absent, the app falls back to Michroma, then Poppins Bold.

No paid dependency was added. No external font or media requests are made from the browser; the video and fonts are served same-origin.

## 10,000-character idea: measured prompt and token impact

Measured with `scripts/measure_idea_impact.py` using the real pipeline prompt builders and a `RecordingFakeLLM` wrapper around the sample-mode pipeline. Token estimates use the project's existing `prompt_chars / 4` convention (FakeLLM itself does not tokenize, so these are character-derived estimates, not provider-reported usage).

| Scenario | LLM calls per run | Total prompt chars | Estimated prompt tokens / run | Per-call prompt chars |
|---|---:|---:|---:|---|
| Baseline 120-character idea | 4 | 5,954 | 1,488 | 2,743 / 279 / 1,206 / 1,726 |
| 10,000-character idea | 4 | 35,594 | 8,898 | 12,623 / 279 / 11,086 / 11,606 |
| **Added by maximum idea** | 0 | **+29,640** | **+7,410** | 3 calls include the full idea; cluster-label call does not |

- Call order measured: extraction, cluster labels, assumptions, devil's advocate (brief generation itself is template-only).
- The full 10,000-character idea is preserved and sent without silent truncation; it appears in extraction, assumptions and advocate prompts.
- No additional LLM call is added by the chat UI, attachments, Excel selection chips, or the UI update.

## Attachment processing and limits

- Accepted attachments are exactly `.pdf`, `.docx`, `.doc`, `.xlsx`, `.xls`; `.txt`, `.md`, `.csv`, `.png`, `.xlsm` and mismatched magic-byte files are rejected. Pasted text still works.
- Server checks extension, magic bytes, size (`MAX_FILE_MB`, default 10 MB before reading full content), and ZIP safety for `.docx`/`.xlsx` (1,000 entries, 25 MB uncompressed, compression-ratio cap).
- PDF: page-by-page extraction with a 100-page cap, encrypted/password-protected rejection, no-text/scanned rejection with a paste suggestion, no OCR.
- `.docx`: paragraphs, headings and table cell text in reading order; macros/images/embedded objects ignored.
- `.xlsx`/`.xls`: read-only, cached values only for formulas (never evaluated), macro-enabled formats rejected, numeric-only columns and empty rows skipped, caps of 20 sheets / 5,000 rows / 200,000 cells with skipped reports.
- Extracted text goes through the same normalization, PII masking, injection flagging, chunking and offset storage as pasted evidence. Quote verification is still code-enforced.
- Temporary files for legacy `.doc` conversion live only in a private `TemporaryDirectory` and are deleted after extraction; PDF/DOCX/XLSX/XLS are parsed from memory.
- Uploaded files are never written to a public path.

## Background video and credits

- Source: `frontend/public/bg/loop3.mp4`, 120,089 bytes (< 6 MB), referenced as `/bg/loop3.mp4?v=3` for cache busting. Old `loop.mp4` and `loop2.mp4` references were removed.
- Measured properties: video plays in Chromium; first and last sampled frames differ by <=20/255 average RGB, so no loop-jump warning was raised.
- **Audio warning:** the MP4 contains an audio track handler (`soun`); it should ideally be stripped/replaced with a silent clip. The element is muted, but the file itself is not silent.
- Poster gradient was adjusted to the first-frame average colour (approx. RGB 112, 92, 90 / `#705c5a`).
- Credit/licence: the clip was supplied in the project workspace; its external creator/licence attribution still needs to be confirmed by the project owner before public submission.
