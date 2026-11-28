# Architecture

## Components

```mermaid
flowchart LR
    subgraph Host["Your computer (Docker Compose, network: leadflow)"]
        N8N["n8n 2.47.7<br/>127.0.0.1:5678"]
        OLL["Ollama 0.40.16<br/>ollama:11434 (internal only)"]
        CFG[/"./config (read-only)<br/>scoring-rules.json"/]
        N8N -- "HTTP /api/chat" --> OLL
        N8N -- reads --> CFG
    end
    Client["Lead source<br/>(website, Google Form, curl)"] -- "POST + X-API-Key" --> N8N
    N8N -- OAuth2 --> GS[("Google Sheets<br/>Leads · Processing_Log · Daily_Reports")]
    N8N -- OAuth2 --> GM["Gmail (drafts only)"]
    N8N -- Bot token --> TG["Telegram<br/>sales chat · ops chat"]
```

- **n8n** orchestrates everything. Workflows, credentials (encrypted with `N8N_ENCRYPTION_KEY`) and execution history live in the `n8n_data` volume.
- **Ollama** serves the local model. It is reachable only from inside the Docker network, as `http://ollama:11434`. Inside the n8n container, `localhost` would be n8n itself.
- **Google Sheets** is the CRM. Three tabs hold the data. No secrets are ever written to it.
- **Telegram** and **Gmail** are output channels only.

## How a lead flows through the system

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant W1 as 01 Intake
    participant GS as Google Sheets
    participant W2 as 02 Processing
    participant AI as Ollama
    participant W3 as 03 Notify & Draft
    participant TG as Telegram
    participant GM as Gmail

    C->>W1: POST /webhook/leadflow/lead (X-API-Key)
    W1->>W1: authenticate · validate · normalise
    alt invalid
        W1-->>C: 400 / 413 / 415 VALIDATION_ERROR
    end
    W1->>GS: find row where submission_id = ?
    alt already stored
        W1->>GS: append Processing_Log "duplicate_submission"
        W1-->>C: 200 already_received
    end
    W1->>GS: find row where email = ? OR phone = ?  (returning customer?)
    W1->>GS: append Leads row (processing_status = received)
    W1-->>C: 202 accepted
    W1->>W2: start (don't wait)
    W2->>AI: classify (JSON schema, temperature 0)
    alt Ollama down / timeout / invalid JSON
        W2->>W2: rule-based fallback classifier
    end
    W2->>W2: deterministic score + caps
    W2->>GS: update row (scores, processing_status = qualified)
    W2->>W3: start (wait)
    opt priority high or medium, not yet sent
        W3->>TG: sales message
    end
    W3->>GS: notification_status
    W3->>AI: write draft (optional)
    W3->>W3: safety check draft → template if unsafe
    W3->>GM: create DRAFT
    W3->>GS: draft_status, processing_status = completed | partial
```

The webhook connection is **not** held open for the AI and notification steps. The client gets its answer as soon as the lead is durably stored, which is the `Respond: Accepted` node in workflow 01. Everything after that runs asynchronously.

## 1. How leads enter the system

- **Webhook:** `POST http://localhost:5678/webhook/leadflow/lead` with a JSON body ([schema](../README.md#example)) and the `X-API-Key` header. n8n's Webhook node checks the key against the encrypted *Header Auth* credential and answers `403` on a mismatch, before any workflow logic runs.
- **Google Forms (optional):** an Apps Script trigger posts each form response to the same webhook, using `gform-<responseId>` as a stable `submission_id` ([setup](credentials.md#6-optional-google-forms-as-a-lead-source)). There's one entry point, so one set of rules applies everywhere.

## 2. How data is validated and normalised

All rules live in one Code node, **Validate & Normalize Lead**, which is unit-tested in `tests/scripts/code-nodes.test.mjs`.

| Check | Rule | Failure |
|---|---|---|
| Content type | must be `application/json` | 415 |
| Body shape | single JSON object (no arrays or primitives) | 400 |
| Body size | ≤ 10 000 characters (n8n also enforces `N8N_PAYLOAD_SIZE_MAX` = 1 MB) | 413 |
| Field types | text (numbers allowed for phone and budget) | 400 |
| Required | `submission_id, full_name, email, service_interest, message` must be non-empty after trimming | 400 |
| Lengths | per field (e.g. message ≤ 2000, name ≤ 100) | 400 |
| `submission_id` | `A–Z a–z 0–9 . _ : -`, max 64 | 400 |
| Email | RFC-style pattern, no `..`, lower-cased | 400 |
| Phone (optional) | digits with optional `+`, normalised to E.164; 10-digit local numbers get `DEFAULT_PHONE_COUNTRY_CODE` | 400 |
| Source (optional) | in `ALLOWED_SOURCES`, default `other` | 400 |
| `submitted_at` (optional) | valid ISO date. Stored as `client_submitted_at` **for reference only** | 400 |

Normalisation also:

- trims and collapses whitespace
- strips control characters
- title-cases names that were typed all upper- or lower-case (mixed-case names like "McDonald" are left alone)
- escapes spreadsheet formula starters (`= + - @`) with a leading `'`

**Timestamps:** `received_at` is always the **server** time, in ISO 8601 UTC. Client timestamps are never trusted for ordering or security decisions.

## 3. How duplicates are detected

Two different situations need two different behaviours:

| | Repeated delivery | Returning customer |
|---|---|---|
| Example | The form retried after a timeout; a webhook was delivered twice | Aarav writes again next month about a chatbot |
| Key | same `submission_id` | different `submission_id`, same email **or** phone |
| Result | **no new row.** `200 already_received`; a `duplicate_submission` event is logged | **new row kept**, `is_returning_customer = yes` |
| Why | idempotency: retries must be harmless | the new enquiry is real business and must not be discarded |

```mermaid
flowchart TD
    A[valid lead] --> B{row with same<br/>submission_id?}
    B -- yes --> C[log duplicate<br/>200 already_received]
    B -- no --> D{row with same email<br/>or phone?}
    D -- yes --> E[save new row<br/>is_returning_customer = yes]
    D -- no --> F[save new row<br/>is_returning_customer = no]
```

Phone matching uses the normalised E.164 value. When a lead has no phone, the lookup uses the placeholder `__no_phone__`, so leads without a phone don't all "match" each other.

**Concurrency:** Google Sheets has no unique constraints or locks, so two simultaneous requests could both see "not found" and both insert. LeadFlow prevents this by running production executions one at a time (`N8N_CONCURRENCY_PRODUCTION_LIMIT=1`): the lookup-then-append sequence in workflow 01 never overlaps with another intake. This is a deliberate trade-off: correct but serial. See [limitations.md](limitations.md).

## 4. How AI classification works

1. **Build AI Prompt** puts the lead fields inside `<lead_data>…</lead_data>`. The system prompt says that block is untrusted *data*. Any `lead_data` tags typed by the customer are removed.
2. **Ask Ollama to Classify** sends a `POST /api/chat` request with:
   - `format` set to a **JSON Schema**, so Ollama constrains generation to valid JSON with the allowed enum values
   - `temperature: 0` for repeatable answers
   - `stream: false`
   - a timeout of `OLLAMA_TIMEOUT_SECONDS` (default 90 s, enough for a cold model load)
   - 3 attempts, 5 s apart
3. **Validate AI Output** parses the reply and checks every field. `intent`, `urgency` and `business_fit` must be in their allowed lists, and the text fields must be non-empty and length-limited. Anything else counts as **invalid**.
4. **Fallback:** if Ollama is unreachable, times out, returns invalid output, or `AI_MODE=rules`, the **Rule-Based Fallback Classifier** produces the same fields from keyword lists in `scoring-rules.json`. Its summary quotes the customer's own words, so nothing is invented. `ai_source` records `ollama` or `fallback:<reason>`.
5. A lead is **never rejected** because of the AI. The worst case is a lower-quality classification.

What the AI is **not** allowed to do: choose nodes, URLs, recipients or actions; set the score; send anything. It returns six labelled fields and the workflow decides the rest.

## 5. How scores are calculated

**Calculate Lead Score** applies [`config/scoring-rules.json`](../config/scoring-rules.json):

1. Add the points for each matching rule (fit, urgency, budget present, company present, message ≥ 6 words).
2. Clamp the total to 0–`max_score` (100).
3. Apply **caps**: if the AI flagged `intent = spam`, or the message contains instruction-like text ("ignore previous instructions", `</lead_data>`, …), cap the score at 20. This is a deterministic guard against prompt injection inflating a lead's priority.
4. Assign priority from the thresholds: ≥ 70 high, ≥ 40 medium, else low.
5. Record the matched rule labels in `scoring_reasons`, so every score is explainable.

Same input + same rules gives the same score. The rules file is read on every run, so changes apply immediately.

## 6. How leads are stored

| Tab | Written by | Key | Notes |
|---|---|---|---|
| `Leads` | 01 (append), 02/03/06 (update) | `submission_id` | one row per enquiry; status columns track progress |
| `Processing_Log` | 01, 02, 03, 05 (append) | `event_id` | events and errors, **no personal data** except the submission id |
| `Daily_Reports` | 04 (append-or-update) | `report_date` | one row per day; re-running updates it |

All writes use `cellFormat: RAW`, so values are stored literally and never evaluated as formulas. Updates are matched on `submission_id` and touch only the listed columns, so unrelated records and columns are never overwritten.

**Lead lifecycle (`processing_status`):**

```mermaid
stateDiagram-v2
    [*] --> received: 01 saved row
    received --> qualified: 02 scored
    qualified --> completed: 03 all OK
    qualified --> partial: 03 Telegram or Gmail failed
    partial --> completed: 06 retry OK
    received --> received: 06 retry (attempts+1)
    qualified --> qualified: 06 retry
    received --> needs_manual_review: attempts ≥ max
    qualified --> needs_manual_review
    partial --> needs_manual_review
```

`lead_status` (`new → contacted → won/lost/closed`) and `follow_up_status` (`pending → draft_ready → sent/done`) are **business** columns that the sales team edits by hand.

## 7. How notifications are triggered

| Priority | Telegram | Daily report |
|---|---|---|
| High | immediately: "NEW HIGH-PRIORITY LEAD" | counted |
| Medium | immediately: "NEW MEDIUM-PRIORITY LEAD" (normal tone) | counted |
| Low | **no message** | counted and listed by name |

Telegram has no native urgency levels, so "immediate" and "normal" differ only in the heading. A future upgrade could batch medium leads hourly.

- **No duplicates:** the Telegram step only runs if `notification_status ≠ sent`, and the status is saved straight after sending.
- **Minimal data:** messages contain name, company, service, score, AI summary and lead ID. Email and phone are left out, so a forwarded or leaked chat message exposes as little as possible.
- **Recipients** are configurable via `TELEGRAM_SALES_CHAT_ID` and `TELEGRAM_OPS_CHAT_ID`.
- **Gmail drafts** are created for every lead (`draft_status ≠ created`). They are never sent automatically.

## 8. How errors are handled

| Failure | Detected by | What happens | Lead safe? |
|---|---|---|---|
| Validation | Validate node | 4xx response, no retry (permanent) | n/a, never accepted |
| Duplicate | Sheets lookup | 200, logged | yes, already stored |
| Ollama unavailable | HTTP node (3 tries) | fallback classifier, `ai_source=fallback:OLLAMA_UNAVAILABLE`, logged | yes |
| Invalid AI output | Validate AI Output | fallback, logged as `AI_OUTPUT_INVALID` | yes |
| Sheets down **at intake** | lookup/append (3 tries) | **503** to client, error workflow alert | not accepted; client must resend (idempotent) |
| Sheets down **after intake** | update nodes (3 tries) | Stop → error workflow → sweep retries | yes, row exists with an earlier status |
| Telegram down | Telegram node (3 tries) | `notification_status=failed`, `partial`, sweep retries | yes |
| Gmail down | Gmail node (3 tries) | `draft_status=failed`, ops alert, sweep retries | yes |
| Any other node crash | n8n | Error Trigger → workflow 05 → categorised log + ops alert | yes, if past intake |

Retries happen at two levels:

1. **In-node retries.** n8n's *Retry On Fail*: 2–3 tries, 2–5 s apart, for short blips.
2. **Recovery sweep (workflow 06).** Every 15 minutes, leads stuck in `received`, `qualified` or `partial` are retried with **exponential backoff**: 5 → 10 → 20 → 40 min (`RETRY_BASE_MINUTES · 2^attempts`). The attempt is recorded *before* retrying. After `MAX_PROCESSING_ATTEMPTS` (4), the lead becomes `needs_manual_review` and ops is alerted. A 3-minute grace period stops the sweep touching leads that are still being processed.

Validation errors are never retried. Retrying the same bad input can't succeed.

Retry behaviour per service:

| Service | In-node | Sweep | Notes |
|---|---|---|---|
| Google Sheets | 3 × 2–5 s | yes | quota errors (HTTP 429) usually clear within a minute |
| Ollama | 3 × 5 s, 90 s timeout | no | after 3 tries the fallback classifier is used straight away, so the lead is never blocked on AI. Fallback leads are **not** re-run through the AI later; filter on `ai_source` starting with `fallback` to review them |
| Telegram | 3 × 3 s | yes | a bad token or chat ID fails permanently. Fix the config, then the sweep succeeds |
| Gmail | 3 × 3 s | yes | an expired OAuth token (7-day testing mode) needs re-sign-in |

The [manual recovery procedure](troubleshooting.md#manual-recovery) covers leads in `needs_manual_review`.
