# Test cases and results

**Last run:** 2026-11-13 on Windows 11, Docker Desktop 29.9.3, n8n 2.47.7, Ollama 0.40.16, `llama3.2:3b` on an NVIDIA RTX 5050 laptop GPU.

**Status legend**

- **PASS**: executed, and the actual result matched the expected result.
- **PASS (unit)**: executed against the real Code-node code taken from the workflow JSON, in the test harness, not inside running n8n.
- **PASS (n8n)**: executed inside the running n8n instance.
- **PENDING**: needs live Google Sheets, Gmail or Telegram accounts, which were not connected in the development environment. *Pending integration verification.* Not claimed as passed.

During development the stack ran with **placeholder** Google and Telegram credentials, so every Google Sheets, Gmail or Telegram call failed for real. That made the failure paths testable live, but it also means the success paths that need those services are still pending.

## Summary

| Layer | Result |
|---|---|
| Static checks (`validate-workflows.mjs`) | **91 / 91 passed** |
| Unit tests (`node --test tests/scripts/*.test.mjs`) | **34 / 34 passed** |
| Live webhook, offline set (`webhook-tests.mjs --offline`) | **11 / 11 passed** |
| Real model (`ollama-check.mjs`) | **8 / 8 checks passed** |
| Workflow 02/03/04/05/06 run inside n8n | runs as designed up to the first Google/Telegram call (see notes) |
| Full live run with Google + Telegram | **PENDING**, needs your credentials |

## The 20 required test cases

| # | Test | Input | Expected result | Actual result | Status |
|---|---|---|---|---|---|
| 1 | Valid new lead | `sample-data/valid-lead.json` | validated and normalised; stored; `202 {"success":true,"status":"accepted"}` | Unit: valid, email lower-cased, phone E.164, `lead_id` `LF-YYYYMMDD-<exec>`, client time stored separately. Live: reached *Save New Lead*; with placeholder Google credentials it correctly returned 503 instead of a false 202 | PASS (unit) · storage + 202 **PENDING** |
| 2 | Missing required field | valid lead without `message` | `400 VALIDATION_ERROR`, "The field "message" is required." | `HTTP 400 {"success":false,"error":"VALIDATION_ERROR","message":"The field \"message\" is required."}` | **PASS (n8n)** |
| 3 | Invalid email | `email: "aarav-at-example"` (+4 more variants in unit test) | `400`, "A valid email address is required." | `HTTP 400 … "A valid email address is required."` | **PASS (n8n)** |
| 4 | Invalid phone number | `phone: "12345"` (+3 more); valid formats normalised | `400` phone message; `98765 43210` → `+919876543210` | `HTTP 400 … "The phone number is not valid…"`; 4 normalisation cases correct | **PASS (n8n)** |
| 5 | Duplicate submission ID | same payload as #1 again | `200 {"status":"already_received"}`, no new row, `duplicate_submission` logged | Logic built (Sheets lookup → IF → log → 200). Live run returned 503 (Sheets unavailable) | **PENDING** |
| 6 | Returning customer, new enquiry | same email, new `submission_id` (`sample-data/returning-customer.json`) | `202 accepted`, new row with `is_returning_customer = yes` | Logic built (email OR phone lookup). Live run returned 503 | **PENDING** |
| 7 | High-priority lead | strong fit + high urgency + budget + company + clear message | score 100, priority high | Unit: 100 / high, 5 reasons listed. Real model on the sample lead: urgency high, fit strong → 100 (high). Inside n8n (workflow 02): 100 / high | **PASS (n8n)** |
| 8 | Medium-priority lead | moderate fit, medium urgency, no budget | score 55, medium | 55 / medium | **PASS (unit)** |
| 9 | Low-priority lead | weak fit, low urgency, message "Hi" | score 10, low; no Telegram ping | 10 / low. Real model on "Hi": 0 / low. Telegram skip branch exists (*Should Notify?*) | PASS (unit) · Telegram skip **PENDING** |
| 10 | Missing optional fields | only the 5 required fields | accepted; phone and company empty; source `other` | Unit: valid with defaults. Live storage pending | PASS (unit) · storage **PENDING** |
| 11 | Malformed AI response | 6 variants: prose, bad enum ×2, empty summary, array, empty | rejected → fallback classifier | all 6 rejected with the right reason; fallback produced valid output (`fallback:INVALID_AI_OUTPUT:NOT_JSON`) | **PASS (unit)** |
| 12 | Ollama unavailable | `docker stop leadflow-ollama`, run workflow 02 | 3 attempts, then fallback; lead scored, not rejected | inside n8n: *Ask Ollama* error output after ~28 s → *Rule-Based Fallback Classifier* → scored, `ai_source = fallback:OLLAMA_UNAVAILABLE` | **PASS (n8n)** |
| 13 | Google Sheets API failure | valid lead with placeholder Google credential | `503 SERVICE_UNAVAILABLE`, not acknowledged; error workflow logs `SHEETS_UNAVAILABLE` with submission id | `HTTP 503 {"success":false,"error":"SERVICE_UNAVAILABLE",…}`; workflow 05 ran: `error_code SHEETS_UNAVAILABLE`, `submission_id demo-0001`, `transient true`; its own Sheets/Telegram steps failed gracefully | **PASS (n8n)** |
| 14 | Telegram API failure | workflow 03 with placeholder bot token | `notification_status = failed`; draft step still runs; lead not affected | inside n8n: Telegram error output → *Mark Notification Failed* (`Unauthorized: invalid token specified`) → draft branch continued (AI draft generated) | **PASS (n8n)** (failure path) |
| 15 | Gmail API failure | workflow 03 with placeholder Gmail credential | `draft_status = failed`, `follow_up_status = pending`, ops alert | inside n8n: *Create Gmail Draft* error output → *Mark Draft Failed* → *Save Final Status* (then Sheets failure → categorised stop) | **PASS (n8n)** (failure path) |
| 16 | Duplicate webhook delivery | same payload ×3 in parallel | exactly one `202`, two `200 already_received` (serialised intake) | live run returned `503,503,503` (Sheets unavailable). Serialisation is configured (`N8N_CONCURRENCY_PRODUCTION_LIMIT=1`) | **PENDING** |
| 17 | Special characters | `Zoë O'Brien-Smith`, HTML, quotes, Devanagari, emoji, control char | preserved safely; control chars removed | unit: preserved, `\u0007` removed. Live storage pending | PASS (unit) · storage **PENDING** |
| 18 | Formula injection attempt | `=HYPERLINK(…)`, `+SUM(…)`, `@cmd`, `-1+1` | stored as text (`'` prefix, RAW mode) | unit: all four prefixed with `'`. Sheets writes configured `cellFormat: RAW` (static check) | PASS (unit) · in-sheet view **PENDING** |
| 19 | Excessively long input | message 2001 chars; body 12 000 chars; body 1.2 MB | 400; 413 `PAYLOAD_TOO_LARGE`; refused by n8n | `HTTP 400 "…at most 2000 characters."`; `HTTP 413 PAYLOAD_TOO_LARGE`; 1.2 MB → n8n `PayloadTooLargeError`, **HTTP 500** (n8n's status code, see limitations), never processed | **PASS (n8n)** |
| 20 | Daily report with no leads | empty Leads and Processing_Log | all counters 0, "No new leads today." | unit: all zeros, message present. Inside n8n, workflow 04 ran via *Run Report Now* and stopped at *Read Leads* (placeholder Google credential) | PASS (unit) · live report **PENDING** |

## Additional tests

| Test | Result | Status |
|---|---|---|
| Missing API key → 403 | `HTTP 403 Authorization data is wrong!` | **PASS (n8n)** |
| Wrong API key → 403 | `HTTP 403 Authorization data is wrong!` | **PASS (n8n)** |
| Non-JSON content type → 415 | `HTTP 415 UNSUPPORTED_MEDIA_TYPE` | **PASS (n8n)** |
| JSON array body → 400 | `HTTP 400 "…single JSON object."` | **PASS (n8n)** |
| Source not allowed → 400 | `HTTP 400 "source" must be one of …` | **PASS (n8n)** |
| Prompt injection vs. real model | schema-valid output; model set urgency=high but intent=spam; deterministic cap → **20 / low** | **PASS** (real model) |
| Injection tags stripped from prompt | only one `</lead_data>` remains | PASS (unit) |
| Score boundaries 39/40/69/70 and cap at 100 | correct | PASS (unit) |
| AI-flagged spam and instruction-like text capped at 20 | correct | PASS (unit) |
| Email draft safety: price, availability, promise, placeholder → template | all four rejected | PASS (unit) |
| Real model email draft | accepted after safety checks (`draft_source = ollama`) | **PASS** (real model) |
| Error categorisation (5 node types) + PII redaction | correct codes; email and phone removed | PASS (unit) |
| Recovery sweep: grace period, backoff 5/10/20/40, escalation | correct | PASS (unit) |
| n8n container → Ollama over Docker network | `HTTP 200` from `http://ollama:11434/api/tags` | **PASS (n8n)** |
| Scoring-rules file read inside n8n (read-only mount) | *Load Scoring Rules* → *Parse Scoring Rules* OK | **PASS (n8n)** |
| Daily-report cron from `$env` accepted on publish | workflow 04 published without error | **PASS (n8n)** |
| All 6 workflows import into n8n 2.47.7 | "Successfully imported 6 workflows." | **PASS (n8n)** |
| Workflows publish in dependency order | 01, 02, 03, 05 (and 04, 06) published | **PASS (n8n)** |

## How to complete the pending tests

1. Connect Google and Telegram ([docs/credentials.md](../docs/credentials.md)) and publish all workflows.
2. Run `node tests/scripts/webhook-tests.mjs`. Cases TC01, 05, 06, 07, 09, 10, 16, 17 and 18 should pass.
3. Check by hand:
   - the sheet rows (TC01, 06, 10, 17, 18: does the injected formula show as text?)
   - Telegram messages (TC07 yes, TC09 no)
   - Gmail drafts
   - `Run Report Now` on an empty sheet, then with data (TC20)
4. Failure paths with real services: wrong chat ID (TC14), revoked Gmail access (TC15). Confirm the sweep completes them after you fix the cause.
5. Replace each **PENDING** above with the actual result you observed.

Raw output of each live run is saved in `tests/output/` (git-ignored).
