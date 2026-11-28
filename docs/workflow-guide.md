# Beginner-friendly workflow guide

This guide walks through every LeadFlow workflow node by node. Open the workflow in n8n alongside it: each workflow also has yellow sticky notes on its canvas.

**A few n8n basics first:**

- A workflow is a chain of **nodes**. Data moves between nodes as **items**. Each item is a JSON object, which n8n shows as `$json`.
- `{{ … }}` inside a field is an **expression**, a small piece of JavaScript evaluated for each item. `$('Node Name').first().json` reads the output of an earlier node. `$env.X` reads an environment variable from `.env`.
- Some nodes have **two outputs**. An *IF* node has `true` (top) and `false` (bottom). A node with *On Error → Continue (using error output)* has `success` (top) and `error` (bottom).
- **Retry On Fail** (node Settings tab) re-runs a failed node a few times before giving up.
- To see what happened in a run, open **Executions**, pick a run, and click each node to see its input and output. From a terminal: `node scripts/inspect-executions.mjs <id>`.

---

## 01 · Lead Intake

**Trigger:** Webhook · `POST /webhook/leadflow/lead`
**Goal:** accept a lead only if it is valid and new, store it, and reply quickly.

```
Lead Webhook → Validate & Normalize Lead → Is Valid? ─false→ Respond: Validation Error
                                              │true
                                              ▼
                               Find Existing Submission ─error→ Respond: Service Unavailable → Stop: Sheets Unavailable
                                              ▼
                                     Already Received? ─true→ Log Duplicate → Respond: Already Received
                                              │false
                                              ▼
                               Find Returning Customer → Save New Lead → Respond: Accepted
                                                                          → Log Lead Accepted → Lead for Processing → Start Lead Processing
```

| Node | Type | What it does | Important settings |
|---|---|---|---|
| **Lead Webhook** | Webhook | Receives the HTTP request | Method `POST`, path `leadflow/lead`, Authentication **Header Auth** (credential *LeadFlow Webhook API Key*), Respond **Using 'Respond to Webhook' node** |
| **Validate & Normalize Lead** | Code | Applies all validation rules and cleans the data ([details](architecture.md#2-how-data-is-validated-and-normalised)) | Outputs `{valid:true, lead:{…}}` or `{valid:false, http_status, error, message}` |
| **Is Valid?** | IF | Routes on `$json.valid` | |
| **Respond: Validation Error** | Respond to Webhook | Sends the error back | Response code `{{ $json.http_status }}` (400/413/415) |
| **Find Existing Submission** | Google Sheets → Get Row(s) | Looks up `submission_id` in *Leads* | Filter `submission_id = {{lead.submission_id}}`, *Return only first match*, **Always Output Data** (so "no match" still continues), Retry 3×, error output on |
| **Already Received?** | IF | A found row has a `submission_id` → duplicate | |
| **Log Duplicate** | Google Sheets → Append | Writes a `duplicate_submission` event to *Processing_Log* | Continues even if logging fails |
| **Respond: Already Received** | Respond to Webhook | `200 {"status":"already_received"}` | |
| **Find Returning Customer** | Google Sheets → Get Row(s) | Looks for the same email **or** phone | Two filters, combined with **OR** |
| **Save New Lead** | Google Sheets → Append | Writes the lead row with `processing_status = received` | Values written as **RAW** (formulas never evaluated), Retry 3×, error output on |
| **Respond: Accepted** | Respond to Webhook | `202 {"status":"accepted"}`, sent **only after** the row is saved | |
| **Log Lead Accepted** | Google Sheets → Append | `lead_accepted` event | |
| **Lead for Processing** | Edit Fields (Set), JSON mode | Packs the lead for the next workflow | |
| **Start Lead Processing** | Execute Workflow | Starts workflow 02 | *Wait for sub-workflow completion*: **off**, so the client isn't kept waiting |
| **Respond: Service Unavailable** / **Stop: Sheets Unavailable** | Respond + Stop and Error | If Sheets fails: reply 503, then raise an error so workflow 05 alerts ops | |

**Data passed on:** `{lead_id, submission_id, received_at, full_name, email, phone, company, service_interest, budget_range, source, message, is_returning_customer, …}`

**Common errors:**

- `403 Authorization data is wrong!`: missing or wrong `X-API-Key` header.
- `404 webhook not registered`: workflow 01 isn't published.
- `503 SERVICE_UNAVAILABLE`: the Google credential isn't connected, `GOOGLE_SHEET_ID` is wrong, or the tab names don't match.

**Test it:** `node tests/scripts/webhook-tests.mjs --offline` (no Google needed), then the full run.

---

## 02 · Lead Processing (AI + scoring)

**Trigger:** *When Executed by Another Workflow* (called by 01 and 06)
**Goal:** classify the lead, score it deterministically, and save the result.

```
Lead Input → Load Scoring Rules → Parse Scoring Rules → Use Ollama? ─false (AI_MODE=rules)─┐
                                                          │true                             ▼
                                                    Build AI Prompt → Ask Ollama ─error→ Rule-Based Fallback Classifier
                                                                         │success            ▲          │
                                                                Validate AI Output → AI Output Valid? ─false┘│
                                                                                       │true                ▼
                                                                                Calculate Lead Score ◄───────┘
                                                                                       ▼
                                Save Qualification ─error→ Stop: Could Not Save Qualification
                                       ▼
                                Log Qualification → Lead for Notifications → Start Notifications & Draft
```

| Node | Type | What it does | Important settings |
|---|---|---|---|
| **Lead Input** | Execute Workflow Trigger | Receives the lead | Input data mode **Accept all data** |
| **Load Scoring Rules** | Read/Write Files from Disk | Reads `/data/config/scoring-rules.json` (your `./config` folder, mounted read-only) | n8n may only read `/data/config` (`N8N_RESTRICT_FILE_ACCESS_TO`) |
| **Parse Scoring Rules** | Extract from File → JSON | Turns the file into `$json.data` | |
| **Use Ollama?** | IF | `AI_MODE` ≠ `rules` | |
| **Build AI Prompt** | Code | Builds the Ollama request: system rules, `<lead_data>` block, JSON Schema | Model from `$env.OLLAMA_MODEL` |
| **Ask Ollama to Classify** | HTTP Request | `POST {{$env.OLLAMA_BASE_URL}}/api/chat` | Timeout from `OLLAMA_TIMEOUT_SECONDS`, Retry 3× (5 s), error output → fallback |
| **Validate AI Output** | Code | Parses the JSON and checks enums and lengths | `ai_valid: true/false` |
| **AI Output Valid?** | IF | Invalid → fallback | |
| **Rule-Based Fallback Classifier** | Code | Keyword classification from the config file | Sets `fallback_reason` |
| **Calculate Lead Score** | Code | Points, cap at 100, caps, priority, reasons | Output = the columns to update |
| **Save Qualification** | Google Sheets → Update Row | Updates the row matched on `submission_id` | Mapping **Map Automatically** (output field names = column names), RAW |
| **Log Qualification** | Google Sheets → Append | `lead_qualified` event, noting whether the fallback was used | |
| **Lead for Notifications** | Set (JSON) | Merges the lead and its scores | |
| **Start Notifications & Draft** | Execute Workflow | Runs workflow 03 | Waits for completion |

**Example output of *Calculate Lead Score*:**

```json
{ "submission_id": "demo-0001", "ai_category": "CRM Automation", "urgency": "high", "business_fit": "strong",
  "ai_summary": "Example Realty needs automated lead tracking and follow-ups urgently.",
  "lead_score": 100, "priority": "high",
  "scoring_reasons": "Strong business fit; High urgency; Budget provided; Company provided; Clear service requirement",
  "ai_source": "ollama", "processing_status": "qualified" }
```

This is the actual output recorded during local testing with `llama3.2:3b`.

**Common errors:**

- *Ask Ollama* fails on every run: the model isn't pulled (`ollama list`), or `OLLAMA_BASE_URL` points at `localhost`.
- *Load Scoring Rules* "access to the file is not allowed": the `./config` mount or `N8N_RESTRICT_FILE_ACCESS_TO` was changed.
- *Parse Scoring Rules* error: invalid JSON in the rules file.

**Test it:** `node tests/scripts/ollama-check.mjs` (real model) and the unit tests.

---

## 03 · Notifications & Gmail Draft

**Trigger:** *When Executed by Another Workflow* (called by 02 and 06)
**Goal:** tell the sales team, prepare a reply, and record what happened, without letting one failure block the others.

```
Lead Input → Should Notify? ─true→ Send Telegram Alert ─ok→ Mark Notification Sent ─┐
                  │                                  └error→ Mark Notification Failed ┤
                  └false────────────────────────────→ Mark Notification Skipped ─────┤
                                                                                      ▼
                                                                    Save Notification Status
                                                                                      ▼
            Needs Draft? ─true→ Build Draft Prompt → Use Ollama for Draft? → Ask Ollama for Draft → Prepare Email Draft
                 │                                              └false────────────────────────────┘      ▼
                 │                                                       Create Gmail Draft ─ok→ Mark Draft Created ─┐
                 │                                                                         └error→ Mark Draft Failed ─┤
                 └false──────────────────────────────────────────────────→ Draft Already Exists ─────────────────────┤
                                                                                                                       ▼
                                Save Final Status ─error→ Stop  →  Log Notification Result → Anything Failed? → Alert Ops
```

| Node | What it does | Notes |
|---|---|---|
| **Should Notify?** | priority is high/medium **and** `notification_status ≠ sent` | Low-priority leads go in the daily report instead |
| **Send Telegram Alert** | Telegram → Send Message to `$env.TELEGRAM_SALES_CHAT_ID` | Plain text (no Markdown parsing, so customer text can't inject formatting), attribution off, Retry 3×, error output |
| **Mark Notification …** | Set nodes producing `notification_status` = `sent` / `failed` / `skipped_low_priority` | |
| **Save Notification Status** | Sheets → Update Row | Saved **immediately**, so a later crash won't cause a duplicate ping |
| **Needs Draft?** | `draft_status ≠ created` | Prevents a second draft on retry |
| **Build Draft Prompt** | Code: asks the model for `{subject, body}` with strict rules (no prices, dates or promises) | |
| **Ask Ollama for Draft** | HTTP Request | On error, continues with an error item, so the template is used |
| **Prepare Email Draft** | Code: safety checks on the AI draft; uses the fixed template if it's unsafe or missing | Records `draft_source` and the reject reason |
| **Create Gmail Draft** | Gmail → Draft → Create | **Draft only**, to the lead's email, plain text |
| **Mark Draft …** | `draft_status`, `follow_up_status` | |
| **Save Final Status** | Sheets → Update Row: `processing_status` = `completed`, or `partial` if Telegram/Gmail failed | |
| **Log Notification Result** | `notifications` event with `TELEGRAM_UNAVAILABLE` / `GMAIL_UNAVAILABLE` codes | |
| **Anything Failed? → Alert Ops** | Telegram to the ops chat when partial | |

**Common errors:**

- Telegram `chat not found`: wrong chat ID, or you haven't sent the bot a message yet.
- Telegram `Unauthorized`: wrong bot token.
- Gmail `invalid_grant`: the OAuth token expired (7-day *Testing* limit). Sign in again.

**Test it:** send a high-priority sample lead, then check Telegram and Gmail → Drafts.

---

## 04 · Daily Report

**Triggers:** *Every Day* (Schedule, cron `DAILY_REPORT_CRON`) **or** *Run Report Now* (manual button)

```
Every Day ─┐
Run Report Now ┴→ Read Leads → Read Processing Log → Calculate Daily Metrics → Save Daily Report → Send Daily Summary
```

| Node | What it does | Notes |
|---|---|---|
| **Read Leads** / **Read Processing Log** | read all rows | *Always Output Data* so an empty sheet still produces a report. *Execute Once* on the second read, so it runs a single time rather than once per lead |
| **Calculate Daily Metrics** | counts today's leads by priority, duplicates, failures, and all-time pending follow-ups; lists low-priority leads | Pure arithmetic, no AI |
| **Save Daily Report** | Sheets → **Append or Update**, matched on `report_date` | Re-running the same day updates that day's row |
| **Send Daily Summary** | Telegram to the sales chat | |

**Test it:** open the workflow and click **Execute workflow** (uses *Run Report Now*). With an empty sheet you get a report full of zeros saying "No new leads today."

---

## 05 · Error Handler

**Trigger:** *Error Trigger.* Runs automatically when any workflow whose *Settings → Error workflow* points here fails. All LeadFlow workflows are set up this way.

| Node | What it does |
|---|---|
| **On Workflow Error** | receives the failed execution's ID, workflow name, last node and error message |
| **Categorize Error** | maps it to `OLLAMA_UNAVAILABLE`, `SHEETS_UNAVAILABLE`, `TELEGRAM_UNAVAILABLE`, `GMAIL_UNAVAILABLE`, `VALIDATION_ERROR` or `WORKFLOW_EXECUTION_FAILURE`; decides whether it's *transient*; recovers the `submission_id` from our Stop-and-Error messages; **removes emails and phone numbers** |
| **Write Error Log** | appends to *Processing_Log* (continues if Sheets is the thing that's down) |
| **Send Ops Alert** | Telegram to the ops chat, with the execution ID so you can find the run in n8n |

**Test it:** temporarily set a wrong `GOOGLE_SHEET_ID` and send a lead. You get a 503, an ops alert, and a new execution of workflow 05.

---

## 06 · Recovery Sweep

**Triggers:** *Every 15 Minutes* **or** *Run Sweep Now*

```
Read Leads → Select Leads to Retry → Record Attempt → Restore Lead Data → Route by Action ─qualify→ Retry Qualification (02)
                                                                                         ├notify──→ Retry Notifications (03)
                                                                                         └escalate→ Alert: Needs Manual Review
```

| Node | What it does |
|---|---|
| **Select Leads to Retry** | picks leads in `received` / `qualified` / `partial` that are older than 3 minutes and past their `next_retry_at`; sets `attempts + 1` and the next backoff time; escalates when attempts reach the maximum |
| **Record Attempt** | saves `attempts`, `next_retry_at` and `processing_status` **before** retrying, so a crash still counts as an attempt |
| **Route by Action** | Switch node with three named outputs |
| **Retry Qualification / Notifications** | Execute Workflow, **once per item** and waiting for each, so one failure doesn't stop the others |
| **Alert: Needs Manual Review** | ops Telegram message |

**Test it:** with Telegram misconfigured, send a medium lead (it becomes `partial`). Fix the token, wait 3 minutes, and click **Execute workflow**. The lead becomes `completed`.
