# LeadFlow AI

**AI-powered lead management & CRM automation built with n8n and a local LLM. Runs entirely on your own computer, with ₹0 in software or AI API fees.**

LeadFlow AI captures enquiries from a webhook (or Google Forms) and:

- validates and cleans each lead
- blocks duplicates
- classifies the lead with a locally running Ollama model
- scores it with transparent, configurable rules
- stores it in Google Sheets
- pings the sales team on Telegram
- prepares a personalised Gmail **draft** reply (never sent automatically)
- sends a daily summary report

Failures are logged, alerted on and retried automatically, so an accepted lead is never silently lost.

<table>
  <tr>
    <td width="50%"><img src="portfolio/screenshots/10-telegram-lead.png" alt="Telegram alert for a new high-priority lead, scored 100/100"></td>
    <td width="50%"><img src="portfolio/screenshots/08-leads-sheet.png" alt="Leads sheet with high, medium and low priority leads scored by the system"></td>
  </tr>
  <tr>
    <td align="center"><sub>A high-priority lead reaches the sales team on Telegram</sub></td>
    <td align="center"><sub>Every lead lands in Google Sheets, classified and scored</sub></td>
  </tr>
</table>

> Beginner-level n8n portfolio project with production-minded reliability and security. Every screenshot in this README comes from the real running system with fictional sample data ([see them all](#see-it-running)). See [docs/limitations.md](docs/limitations.md) for what it deliberately does **not** claim.

---

## The business problem

Small businesses get enquiries through website forms, Google Forms, referrals and social media, and handle them by hand. As a result:

- leads get lost or forgotten
- duplicate records pile up
- nobody knows which enquiry is most urgent
- customer data is inconsistent
- follow-ups are slow
- staff waste time copying data between apps
- the owner has no overview of lead activity

## The solution

| Step | What happens | How |
|---|---|---|
| 1. Capture | Lead posted to a secured webhook | n8n Webhook + `X-API-Key` header auth |
| 2. Validate | 15+ rules: required fields, email/phone format, lengths, allowed sources, body size, content type | Code node (unit-tested) |
| 3. Normalise | lower-case email, E.164 phone, tidy names, server timestamps, formula-injection guard | same node |
| 4. Deduplicate | same `submission_id` → `already_received`; same email/phone → flagged *returning customer*, new enquiry kept | Google Sheets lookups |
| 5. Store first | lead row saved **before** replying `202 accepted` | Google Sheets |
| 6. Classify | category, intent, urgency, business fit, summary, next action | **Ollama** local LLM, JSON-schema-enforced |
| 7. Validate AI | malformed/out-of-range output rejected → rule-based fallback | Code node |
| 8. Score | deterministic points from `config/scoring-rules.json`, capped at 100 | Code node |
| 9. Notify | High/Medium → Telegram now; Low → daily report | Telegram Bot API |
| 10. Draft reply | personalised follow-up, safety-checked, saved as Gmail **draft** | Ollama + Gmail API |
| 11. Report | daily counts by priority, duplicates, failures, pending follow-ups | Schedule + Sheets + Telegram |
| 12. Recover | central error handler + retry sweep with exponential backoff | Error Trigger + Schedule |

## Architecture

```mermaid
flowchart TD
    A[Website form / Google Form / any client] -->|POST JSON + X-API-Key| B(01 Lead Intake webhook)
    B --> C{Valid?}
    C -- no --> R1[400/413/415 VALIDATION_ERROR]
    C -- yes --> D{submission_id seen before?}
    D -- yes --> R2[200 already_received + log duplicate]
    D -- no --> E[Check email/phone → returning customer?]
    E --> F[(Google Sheets: Leads row<br/>processing_status=received)]
    F -- Sheets down --> R4[503 SERVICE_UNAVAILABLE]
    F --> R3[202 accepted]
    R3 --> G(02 Lead Processing)
    G --> H[Ollama classify<br/>JSON schema]
    H -- invalid / down --> I[Rule-based fallback]
    H -- valid --> J[Deterministic score]
    I --> J
    J --> K[(Update Leads row<br/>processing_status=qualified)]
    K --> L(03 Notifications & Draft)
    L --> M[Telegram: High/Medium]
    L --> N[Gmail DRAFT]
    M & N --> O[(processing_status=completed / partial)]
    P(04 Daily Report - cron) --> Q[(Daily_Reports)] & T[Telegram summary]
    X(05 Error Handler) --> Y[(Processing_Log)] & Z[Ops Telegram alert]
    S(06 Recovery Sweep - every 15 min) -->|retry received / qualified / partial| G & L
```

More detail, including sequence diagrams and the duplicate-detection logic, is in [docs/architecture.md](docs/architecture.md).

### Workflows

| File | Purpose | Trigger |
|---|---|---|
| `workflows/01-lead-intake.json` | auth, validation, normalisation, dedupe, durable save, HTTP reply | Webhook `POST /webhook/leadflow/lead` |
| `workflows/02-lead-processing.json` | Ollama classification, AI-output validation, fallback, scoring, CRM update | called by 01 / 06 |
| `workflows/03-notifications-drafts.json` | Telegram alert, Gmail draft, status tracking | called by 02 / 06 |
| `workflows/04-daily-report.json` | daily metrics, report history, Telegram summary | Schedule (cron) |
| `workflows/05-error-handler.json` | categorise errors, PII-free log, ops alert | Error Trigger |
| `workflows/06-recovery-sweep.json` | bounded retries with exponential backoff, escalation | Schedule (15 min) |

The spec suggested 8 workflows. Scoring and CRM storage are merged into 02 and the Telegram and Gmail steps into 03, because each is only 1–3 nodes and splitting them would add hand-off points without making anything clearer. Workflow 06 was added for retries.

## Technology stack

| Component | Technology | Cost |
|---|---|---|
| Automation | n8n Community Edition **2.47.7** (self-hosted, Docker) | free |
| AI inference | Ollama **0.40.16** (Docker, optional NVIDIA GPU) | free |
| AI model | `llama3.2:3b` by default (configurable; `qwen2.5:1.5b` for small machines) | free, open-weight |
| CRM storage | Google Sheets | free Google account |
| Notifications | Telegram Bot API | free |
| Email drafts | Gmail API | free Google account |
| Deployment | Docker Compose | free |
| Tests | Node.js built-in test runner (no npm dependencies) | free |

## Quick start

Full step-by-step guide: **[docs/installation.md](docs/installation.md)**. Short version:

```bash
cp .env.example .env              # then set N8N_ENCRYPTION_KEY and WEBHOOK_API_KEY
docker compose up -d              # add -f docker-compose.gpu.yml for NVIDIA GPU
docker exec leadflow-ollama ollama pull llama3.2:3b
docker exec leadflow-n8n n8n import:workflow --separate --input=/data/workflows
node scripts/setup-credentials.mjs   # creates the n8n credentials from .env
# publish sub-workflows before their callers (n8n 2.x requirement):
for id in lfNotifyDraft003 lfErrorHandler05 lfProcessing0002 lfIntake00000001 lfDailyReport004 lfRecovery000006; do
  docker exec leadflow-n8n n8n publish:workflow --id=$id; done
docker compose restart n8n
```

Then connect Google (Sheets + Gmail) and Telegram as described in [docs/credentials.md](docs/credentials.md).

## Example

**Request**

```bash
curl -X POST http://localhost:5678/webhook/leadflow/lead \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $WEBHOOK_API_KEY" \
  --data @sample-data/valid-lead.json
```

**Responses**

| Situation | HTTP | Body |
|---|---|---|
| New lead stored | `202` | `{"success":true,"submission_id":"demo-0001","status":"accepted"}` |
| Same `submission_id` again | `200` | `{"success":true,"submission_id":"demo-0001","status":"already_received"}` |
| Bad input | `400` | `{"success":false,"error":"VALIDATION_ERROR","message":"A valid email address is required."}` |
| Body > 10 000 chars | `413` | `{"success":false,"error":"PAYLOAD_TOO_LARGE",...}` |
| Not JSON | `415` | `{"success":false,"error":"UNSUPPORTED_MEDIA_TYPE",...}` |
| Missing/wrong API key | `403` | `Authorization data is wrong!` (n8n) |
| Google Sheets down | `503` | `{"success":false,"error":"SERVICE_UNAVAILABLE",...}`, lead **not** acknowledged, safe to resend |

**What ends up in the `Leads` sheet** (format example, abridged; the real sheet is shown at the top of this README):

| lead_id | submission_id | full_name | priority | lead_score | ai_summary | scoring_reasons | processing_status |
|---|---|---|---|---|---|---|---|
| LF-20261113-57 | demo-0001 | Aarav Sharma | high | 100 | The prospect needs automated lead tracking… | Strong business fit; High urgency; Budget provided; Company provided; Clear service requirement | completed |

**Telegram message format (sales chat)**

```
NEW HIGH-PRIORITY LEAD

Name: Aarav Sharma
Company: Example Realty
Service: CRM automation
Priority: High
Lead Score: 100/100
Summary:
Example Realty needs automated lead tracking and follow-ups urgently.

Recommended Action:
Schedule a CRM demo with sales team

Lead ID: LF-20261128-72
```

Messages are sent in Telegram's HTML mode with every value escaped, so customer text containing `_`, `*`, `<` or `&` can never break an alert.

## Lead scoring (configurable)

Points live in [`config/scoring-rules.json`](config/scoring-rules.json). The file is read on every run, so you can change scoring without editing a workflow.

| Factor | Points |
|---|---|
| Strong business fit | +30 |
| Moderate business fit | +15 |
| High urgency | +25 |
| Medium urgency | +10 |
| Budget supplied | +15 |
| Company supplied | +10 |
| Clear service requirement (message ≥ 6 words) | +20 |

The score is capped at 100. **High** is 70–100, **Medium** 40–69, **Low** 0–39. The LLM only supplies the *labels* (urgency, fit). It never chooses the number.

## Testing

```bash
node --test tests/scripts/*.test.mjs           # 37 unit tests on the real Code-node code
node tests/scripts/validate-workflows.mjs      # 97 static checks (structure, secrets, pinning, safe Telegram output)
node tests/scripts/webhook-tests.mjs --offline # live HTTP tests that need no Google account
node tests/scripts/ollama-check.mjs            # real model, real prompts, from inside n8n's network
node tests/scripts/webhook-tests.mjs           # full live run once Google Sheets is connected
```

The 20 required test cases, with input, expected result, actual result and pass/fail, are in **[tests/test-cases.md](tests/test-cases.md)**. Nothing is marked passed unless it was actually run.

The full system has also been run live end-to-end with Google Sheets, Gmail and Telegram connected: valid, duplicate and invalid leads, the Ollama-off fallback, a Google Sheets outage, the recovery sweep and the daily report. The screenshots in [See it running](#see-it-running) are from those runs.

## Security highlights

- Webhook protected by a header API key stored in n8n's **encrypted** credential store
- No secrets in workflow JSON; credentials are referenced by ID only. `.env` is git-ignored and the CI-style validator scans for leaked tokens
- n8n is bound to `127.0.0.1` and Ollama is not published at all
- Spreadsheet formula-injection guard, and cells written in `RAW` mode
- Customer text is treated as untrusted: prompt-injection defences, schema-locked LLM output, and AI output validated before use
- The AI can only classify, summarise and draft. It cannot pick nodes, URLs or actions
- Emails are **drafts only**; a human sends them
- Logs and alerts are scrubbed of emails and phone numbers
- Telegram messages use HTML mode with escaped values, so customer text cannot break or reformat an alert

Full details: [docs/security.md](docs/security.md).

## Known limitations

Google Sheets is not a database: it has no transactions, unique constraints or locks. LeadFlow processes intake one request at a time (`N8N_CONCURRENCY_PRODUCTION_LIMIT=1`) to keep duplicate checks consistent, but it does **not** claim exactly-once processing. A few rare crash windows can cause a duplicate Telegram ping or Gmail draft. All of these are documented with upgrade paths (Postgres, a queue) in **[docs/limitations.md](docs/limitations.md)**.

## Documentation map

| Doc | What's inside |
|---|---|
| [docs/installation.md](docs/installation.md) | prerequisites → running system, backup, stop/restart |
| [docs/credentials.md](docs/credentials.md) | Google Cloud OAuth, Google Sheet, Telegram bot, webhook key |
| [docs/configuration.md](docs/configuration.md) | every setting and the scoring rules |
| [docs/architecture.md](docs/architecture.md) | data flow, dedupe, AI, scoring, storage, errors (Mermaid) |
| [docs/workflow-guide.md](docs/workflow-guide.md) | beginner walkthrough of every node in every workflow |
| [docs/testing.md](docs/testing.md) | how to run each test layer |
| [docs/troubleshooting.md](docs/troubleshooting.md) | common errors and the **manual recovery** procedure |
| [docs/security.md](docs/security.md) | threat model, controls, data retention and deletion |
| [docs/limitations.md](docs/limitations.md) | honest constraints and future upgrades |
| [docs/client-handover.md](docs/client-handover.md) | checklist for handing the system to a client |
| [portfolio/case-study.md](portfolio/case-study.md) | portfolio case study |
| [portfolio/demo-script.md](portfolio/demo-script.md) | 3–5 minute demo script |
| [portfolio/screenshots/CHECKLIST.md](portfolio/screenshots/CHECKLIST.md) | what each screenshot shows and how it was captured |

## See it running

All screenshots below were captured from the real running system using fictional sample data (`example.com` addresses). Nothing is mocked up or edited, apart from cropping.

### The six workflows in n8n

| | |
|---|---|
| **01 · Lead Intake**: authenticate, validate, deduplicate, save first, then reply | <img src="portfolio/screenshots/01-intake-workflow.png" alt="n8n canvas of workflow 01 Lead Intake"> |
| **02 · Lead Processing**: Ollama classification, AI-output validation, rule-based fallback, scoring | <img src="portfolio/screenshots/02-processing-workflow.png" alt="n8n canvas of workflow 02 Lead Processing"> |
| **03 · Notifications & Gmail Draft**: Telegram alert and a safety-checked Gmail draft, with no duplicate pings | <img src="portfolio/screenshots/03-notifications-workflow.png" alt="n8n canvas of workflow 03 Notifications and Gmail Draft"> |

<table>
  <tr>
    <td width="33%"><img src="portfolio/screenshots/04a-daily-report-workflow.png" alt="n8n canvas of workflow 04 Daily Report"></td>
    <td width="33%"><img src="portfolio/screenshots/04b-error-handler-workflow.png" alt="n8n canvas of workflow 05 Error Handler"></td>
    <td width="33%"><img src="portfolio/screenshots/04c-recovery-sweep-workflow.png" alt="n8n canvas of workflow 06 Recovery Sweep"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>04 · Daily Report</b></sub></td>
    <td align="center"><sub><b>05 · Error Handler</b></sub></td>
    <td align="center"><sub><b>06 · Recovery Sweep</b></sub></td>
  </tr>
</table>

### A lead's journey

**1. The webhook replies.** A new lead gets `202 accepted`, the same lead sent again gets `200 already_received`, and a bad email gets `400 VALIDATION_ERROR`.

<img src="portfolio/screenshots/07-curl-responses.png" alt="Terminal showing HTTP 202, 200 and 400 responses from the webhook">

**2. Intake runs green, and the lead comes out cleaned.** The phone number is normalised to E.164 and the lead gets an ID.

<table>
  <tr>
    <td width="65%"><img src="portfolio/screenshots/05-successful-execution.png" alt="Successful execution of workflow 01 with the success path highlighted"></td>
    <td width="35%"><img src="portfolio/screenshots/05b-validate-node-output.png" alt="Output of the Validate and Normalize Lead node"></td>
  </tr>
</table>

**3. The AI classifies, and fixed rules score.** Ollama supplies the labels (urgency, fit, summary). The 0–100 score comes from `config/scoring-rules.json`, never from the model.

<table>
  <tr>
    <td width="60%"><img src="portfolio/screenshots/06a-lead-processing-workflow.png" alt="Successful execution of workflow 02 through the Ollama path"></td>
    <td width="40%"><img src="portfolio/screenshots/06b-ai-classification.png" alt="Calculate Lead Score output: urgency high, business fit strong, score 100, priority high"></td>
  </tr>
</table>

**4. The sales team is notified, and a reply is drafted.** The Telegram alert is shown at the top of this README. The Gmail reply is saved as a **draft** for a human to review and send.

<img src="portfolio/screenshots/11-gmail-draft.png" alt="Gmail draft follow-up to a fictional example.com lead">

### Daily report

| Telegram summary | Saved in `Daily_Reports` |
|---|---|
| <img src="portfolio/screenshots/12a-daily-report-telegram.png" alt="Telegram daily report with counts by priority"> | <img src="portfolio/screenshots/12b-daily-report-sheet.png" alt="Daily_Reports sheet with one row per day"> |

<img src="portfolio/screenshots/12c-successful-workflow.png" alt="Successful run of workflow 04 with item counts on each step">

### Reliability: what happens when things fail

**Ollama switched off.** The rule-based fallback classifies the lead instead. It still scores 100 and goes out as high priority, and `ai_source` records which path was used.

<img src="portfolio/screenshots/14-fallback-row.png" alt="Leads sheet showing ai_source fallback:OLLAMA_UNAVAILABLE next to normal ollama rows">

**Every step is logged,** including duplicates (ignored) and the fallback (with its error code).

<img src="portfolio/screenshots/09-processing-log.png" alt="Processing_Log with accepted, qualified, duplicate and fallback events">

**Google Sheets unavailable.** The sender gets `503` so it can retry, the error handler logs it without personal data, and ops get a Telegram alert.

| Ops alert | PII-free log row |
|---|---|
| <img src="portfolio/screenshots/13-error-alert.png" alt="Telegram ops alert: LEADFLOW ERROR SHEETS_UNAVAILABLE"> | <img src="portfolio/screenshots/13b-error-log-row.png" alt="Processing_Log rows with workflow_error SHEETS_UNAVAILABLE"> |

### Quality checks

| Unit tests and workflow checks passing | Both containers healthy |
|---|---|
| <img src="portfolio/screenshots/15-tests-passing.png" alt="Unit tests and workflow validation passing"> | <img src="portfolio/screenshots/16-docker-healthy.png" alt="docker compose ps showing n8n and Ollama healthy"> |

<sub>The test screenshot was taken before the last fixes. The suite has since grown to 37 unit tests and 97 checks.</sub>

## License

MIT. All sample data is fictional.
