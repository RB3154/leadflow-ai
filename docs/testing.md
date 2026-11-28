# Testing

LeadFlow has four test layers. Each one needs more of the system running than the one before it.

| Layer | Command | Needs | What it proves |
|---|---|---|---|
| 1. Static checks | `node tests/scripts/validate-workflows.mjs` | Node.js | workflow JSON is well-formed; every connection is valid; no orphan nodes; no embedded secrets; credentials referenced by ID; error workflow set everywhere; Gmail drafts-only; images pinned; ports bound to localhost |
| 2. Unit tests | `node --test tests/scripts/*.test.mjs` | Node.js | every Code node's real code (taken **from the workflow JSON**) behaves correctly: validation, normalisation, injection guards, AI-output validation, fallback, scoring, caps, draft safety, report maths, error categorisation, retry selection |
| 3. Live, no Google | `node tests/scripts/webhook-tests.mjs --offline` and `node tests/scripts/ollama-check.mjs` | Docker stack running, workflow 01 published | real HTTP auth and validation responses from n8n; n8n reaches Ollama over the Docker network; the real model returns schema-valid output for sample leads, including a prompt-injection attempt; real email drafts pass the safety checks |
| 4. Full integration | `node tests/scripts/webhook-tests.mjs` + the manual checks below | Google Sheets, Gmail and Telegram connected | rows written, duplicates handled, returning customers flagged, Telegram delivered, drafts created, report generated |

## How the unit tests work

`tests/scripts/harness.mjs` loads `workflows/0X-….json`, finds the Code node by name, and runs its `jsCode` in a Node.js `vm` sandbox. The sandbox provides the n8n globals the code uses (`$input`, `$env`, `$('Node')`, `$execution`). The tests therefore exercise exactly the code you import into n8n, not a copy.

## Failure-scenario tests (layer 3/4)

| Scenario | How to run it | Expected |
|---|---|---|
| Ollama unavailable (TC12) | `docker stop leadflow-ollama`, send a lead, then `docker start leadflow-ollama` | lead still stored and scored; `ai_source = fallback:OLLAMA_UNAVAILABLE`; ~30 s delay (3 attempts) |
| Google Sheets unavailable (TC13) | set a wrong `GOOGLE_SHEET_ID` (or disconnect the credential), `docker compose up -d`, send a lead | `503 SERVICE_UNAVAILABLE`; workflow 05 runs; ops alert (if Telegram works) |
| Telegram unavailable (TC14) | put a wrong chat ID in `TELEGRAM_SALES_CHAT_ID`, send a high lead | lead `processing_status = partial`, `notification_status = failed`, Gmail draft still created; sweep retries after the fix |
| Gmail unavailable (TC15) | disconnect the Gmail credential (revoke in Google Account → Security → Third-party access), send a lead | `draft_status = failed`, `partial`, ops alert; Telegram still sent |
| Malformed AI response (TC11) | covered by unit tests (6 malformed variants) | fallback used, `ai_source = fallback:INVALID_AI_OUTPUT:<reason>` |

## Inspecting a run

```bash
node scripts/inspect-executions.mjs         # recent executions
node scripts/inspect-executions.mjs 42      # what every node in execution 42 output
```

The same information is in the n8n UI under **Executions**.

## Results

The per-test record (input, expected, actual, pass/fail) is in [tests/test-cases.md](../tests/test-cases.md). Raw output from each live run is saved in `tests/output/`, which is git-ignored because it may contain live data.
