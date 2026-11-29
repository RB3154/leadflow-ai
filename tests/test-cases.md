# Test cases and results

**Development run:** 2026-11-13 on Windows 11, Docker Desktop 29.9.3, n8n 2.47.7, Ollama 0.40.16, `llama3.2:3b` on an NVIDIA RTX 5050 laptop GPU, with **placeholder** Google and Telegram credentials.

**Live run:** 2026-11-28 and 2026-11-29 on the same machine, with **real** Google Sheets, Gmail and Telegram accounts connected. Screenshots of these runs are in [portfolio/screenshots/](../portfolio/screenshots/) and in the [README](../README.md#see-it-running).

**Status legend**

- **PASS (live)**: executed end-to-end on the running system with real Google Sheets, Gmail and Telegram; result checked in the sheet, Telegram and Gmail.
- **PASS (n8n)**: executed inside the running n8n instance.
- **PASS (unit)**: executed against the real Code-node code taken from the workflow JSON, in the test harness, not inside running n8n.
- **PASS**: executed, and the actual result matched the expected result.
- **NOT VERIFIED LIVE**: tested only with placeholder credentials or in unit tests; the real-service version has not been run. Not claimed as passed.

## Summary

| Layer | Result |
|---|---|
| Static checks (`validate-workflows.mjs`) | **97 / 97 passed** |
| Unit tests (`node --test tests/scripts/*.test.mjs`) | **37 / 37 passed** |
| Live webhook, full set (`webhook-tests.mjs`) | **20 / 20 passed** (16 on the first run; the 4 failures were Google Sheets `429` rate limits caused by the test sending too fast, and all 4 passed when resent about 45 s apart) |
| Live webhook, offline set (`webhook-tests.mjs --offline`) | **11 / 11 passed** |
| Real model (`ollama-check.mjs`) | **8 / 8 checks passed** |
| Full live run with Google + Telegram | **PASS (live)**: lead stored, classified, scored, Telegram alert sent, Gmail draft created, 3 log rows written |

## The 20 required test cases

| # | Test | Input | Expected result | Actual result | Status |
|---|---|---|---|---|---|
| 1 | Valid new lead | `sample-data/valid-lead.json` | validated and normalised; stored; `202 {"success":true,"status":"accepted"}` | `HTTP 202 accepted`; row in *Leads* (email lower-cased, phone E.164, `lead_id` `LF-YYYYMMDD-<exec>`); `lead_accepted`, `lead_qualified` and `notifications` logged; Telegram alert and Gmail draft created | **PASS (live)** |
| 2 | Missing required field | valid lead without `message` | `400 VALIDATION_ERROR`, "The field "message" is required." | `HTTP 400 {"success":false,"error":"VALIDATION_ERROR","message":"The field \"message\" is required."}` | **PASS (n8n)** |
| 3 | Invalid email | `email: "aarav-at-example"` (+4 more variants in unit test) | `400`, "A valid email address is required." | `HTTP 400 … "A valid email address is required."` | **PASS (n8n)** |
| 4 | Invalid phone number | `phone: "12345"` (+3 more); valid formats normalised | `400` phone message; `98765 43210` → `+919876543210` | `HTTP 400 … "The phone number is not valid…"`; 4 normalisation cases correct | **PASS (n8n)** |
| 5 | Duplicate submission ID | same payload as #1 again | `200 {"status":"already_received"}`, no new row, `duplicate_submission` logged | `HTTP 200 already_received`; no second row; `duplicate_submission` / `ignored` row in *Processing_Log* | **PASS (live)** |
| 6 | Returning customer, new enquiry | same email, new `submission_id` | `202 accepted`, new row with `is_returning_customer = yes` | `HTTP 202`; new row with `is_returning_customer = yes`; Telegram alert shows "Returning customer: yes" | **PASS (live)** |
| 7 | High-priority lead | strong fit + high urgency + budget + company + clear message | score 100, priority high, Telegram alert | 100 / high, 5 reasons; `notification_status = sent`; alert received in Telegram | **PASS (live)** |
| 8 | Medium-priority lead | moderate fit, medium urgency, no budget | score 55, medium | unit: 55 / medium. Live (fictional lead *Karan Patel*): model chose moderate / medium → 55 / medium | **PASS (live)** |
| 9 | Low-priority lead | weak fit, low urgency, message "Hi" | low score; no Telegram ping; listed in the daily report | 0 / low; `notification_status = skipped_low_priority`; Gmail draft still created; low-priority leads listed in the daily report | **PASS (live)** |
| 10 | Missing optional fields | only the 5 required fields | accepted; phone and company empty; source `other` | `HTTP 202`; row stored with phone and company empty, source `other` | **PASS (live)** |
| 11 | Malformed AI response | 6 variants: prose, bad enum ×2, empty summary, array, empty | rejected → fallback classifier | all 6 rejected with the right reason; fallback produced valid output (`fallback:INVALID_AI_OUTPUT:NOT_JSON`) | **PASS (unit)** |
| 12 | Ollama unavailable | `docker stop leadflow-ollama`, send a lead | fallback classifies; lead scored, stored and notified, not rejected | row `fallback-test-001`: `ai_source = fallback:OLLAMA_UNAVAILABLE`, score 100 / high, Telegram alert and Gmail draft sent; *Processing_Log* `success_fallback` with error code `OLLAMA_UNAVAILABLE` | **PASS (live)** |
| 13 | Google Sheets API failure | *Leads* tab renamed for under a minute, valid lead sent | `503 SERVICE_UNAVAILABLE`, not acknowledged; error workflow logs `SHEETS_UNAVAILABLE` with submission id; ops alert | `HTTP 503 {"success":false,"error":"SERVICE_UNAVAILABLE",…}`; workflow 05 logged `workflow_error` / `SHEETS_UNAVAILABLE` with the submission id and **no** name or email; ops alert delivered to Telegram | **PASS (live)** |
| 14 | Telegram API failure | workflow 03 with placeholder bot token | `notification_status = failed`; draft step still runs; lead not affected | inside n8n: Telegram error output → *Mark Notification Failed* (`Unauthorized: invalid token specified`) → draft branch continued | **PASS (n8n)** (failure path). Real-service version (wrong chat ID) **NOT VERIFIED LIVE** |
| 15 | Gmail API failure | workflow 03 with placeholder Gmail credential | `draft_status = failed`, `follow_up_status = pending`, ops alert | inside n8n: *Create Gmail Draft* error output → *Mark Draft Failed* → *Save Final Status* | **PASS (n8n)** (failure path). Real-service version (revoked access) **NOT VERIFIED LIVE** |
| 16 | Duplicate webhook delivery | same payload ×3 in parallel | exactly one `202`, the others `200 already_received` (serialised intake) | `webhook-tests.mjs` case passed; *Leads* holds exactly one row for that submission | **PASS (live)** |
| 17 | Special characters | `Zoë O'Brien-Smith`, HTML, quotes, Devanagari, emoji, control char | preserved safely; control chars removed | row stored as `Zoë O'Brien-Smith` with `<b>now</b>`, quotes, `नमस्ते 😀` intact; unit: `\u0007` removed | **PASS (live)** |
| 18 | Formula injection attempt | `=HYPERLINK(…)`, `+SUM(…)`, `@cmd`, `-1+1` | stored as text (`'` prefix, RAW mode) | sheet shows `'=HYPERLINK("http://evil.example","x")` and `'+SUM(A1:A9)` as plain text, not formulas; unit: all four prefixed | **PASS (live)** |
| 19 | Excessively long input | message 2001 chars; body 12 000 chars; body 1.2 MB | 400; 413 `PAYLOAD_TOO_LARGE`; refused by n8n | `HTTP 400 "…at most 2000 characters."`; `HTTP 413 PAYLOAD_TOO_LARGE`; 1.2 MB → n8n `PayloadTooLargeError`, **HTTP 500** (n8n's status code, see limitations), never processed | **PASS (n8n)** |
| 20 | Daily report with no leads | empty Leads and Processing_Log | all counters 0, "No new leads today." | unit: all zeros, message present. Live report **with data** ran via *Run Report Now*: correct counts sent to Telegram and saved in *Daily_Reports* | PASS (unit) · live report with data **PASS (live)** · empty-sheet live run **NOT VERIFIED LIVE** |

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
| Real model email draft | accepted after safety checks (`draft_source = ollama`) and saved as a Gmail draft | **PASS (live)** |
| Error categorisation (5 node types) + PII redaction | correct codes; email and phone removed | PASS (unit) |
| Error log format | `workflow_error` rows use local time with offset and the short workflow name, like every other log row | PASS (unit) · **PASS (live)** |
| Recovery sweep: grace period, backoff 5/10/20/40, escalation | correct | PASS (unit) |
| Recovery sweep on the live system | stuck leads completed automatically; a retried lead ends `completed` with `next_retry_at` cleared | **PASS (live)** |
| Parallel leads (3 different leads at once) | all 3 rows stored, none overwritten | **PASS (live)** |
| Telegram text with `_`, `*`, `<`, `&` | lead and error alerts delivered, characters shown exactly as typed (HTML mode, escaped values) | **PASS (live)** |
| Daily report on schedule and on demand | Telegram summary sent; *Daily_Reports* row updated, not duplicated, on re-run the same day | **PASS (live)** |
| n8n container → Ollama over Docker network | `HTTP 200` from `http://ollama:11434/api/tags` | **PASS (n8n)** |
| Scoring-rules file read inside n8n (read-only mount) | *Load Scoring Rules* → *Parse Scoring Rules* OK | **PASS (n8n)** |
| Daily-report cron from `$env` accepted on publish | workflow 04 published without error | **PASS (n8n)** |
| All 6 workflows import into n8n 2.47.7 | "Successfully imported 6 workflows." | **PASS (n8n)** |
| Workflows publish in dependency order | all 6 published | **PASS (n8n)** |

## Not yet verified with real services

1. **TC14:** set a wrong Telegram chat ID, send a lead, and confirm `notification_status = failed`, the draft is still created, and the recovery sweep completes it after the chat ID is fixed.
2. **TC15:** revoke the Gmail credential, send a lead, and confirm `draft_status = failed` and an ops alert, then the sweep completes it after reconnecting.
3. **TC20:** run *Run Report Now* against an empty copy of the sheet and confirm all counters are 0 and the message says "No new leads today."

Raw output of each live run is saved in `tests/output/` (git-ignored).
