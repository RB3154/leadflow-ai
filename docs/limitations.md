# Known limitations

LeadFlow is a beginner-level project built on free tools. This page states plainly what it does **not** guarantee and how each limitation could be lifted later.

## 1. Google Sheets is not a database

Google Sheets has **no transactions, no unique constraints and no row locking**. Consequences:

- **Duplicate prevention depends on serial processing.** The "look up `submission_id`, then append" sequence in workflow 01 is safe only because `N8N_CONCURRENCY_PRODUCTION_LIMIT=1` makes n8n run one production execution at a time. If you raise that limit, or run several n8n instances, two identical requests arriving together *can* both be stored.
- **No exactly-once processing.** LeadFlow is *at-least-once with idempotency checks*. The rare crash windows are:
  - A Sheets append succeeds but the response is lost, so n8n retries the node. This **could add a second identical row**. It has a very low probability because retries happen only on errors.
  - Telegram is sent but saving `notification_status` fails → a later retry **may send a second Telegram message**.
  - A Gmail draft is created but saving `draft_status` fails → a retry **may create a second draft**.
  - All of these leave the lead stored correctly. The worst outcome is a duplicate ping or draft.
- **Throughput:** each intake reads the sheet twice and appends once, and Google's free quota is ~300 requests/minute per project. Realistically, a few leads per minute. Fine for a small business, not for a high-traffic campaign.
- **Scale:** filtered reads fetch the sheet and filter it. Beyond roughly 5 000–10 000 rows, lookups get slower. Archive old rows to another tab.
- **Schema drift:** renaming a column header in the sheet breaks the mappings.

**Upgrade path:** move storage to **PostgreSQL** (n8n has a native node), with a `UNIQUE(submission_id)` constraint and `INSERT … ON CONFLICT DO NOTHING`. Keep Sheets as a read-only reporting view. For higher volume, add a queue (n8n queue mode with Redis).

## 2. Durable acknowledgement is "stored in Sheets", not "stored in a queue"

The webhook replies `202 accepted` only after the Leads row is written. If Sheets is down, the client gets **503** and must resend. LeadFlow does **not** buffer leads while Sheets is down. A database or queue in front of Sheets would remove this dependency.

## 3. AI quality depends on a small local model

- `llama3.2:3b` is good at this task but not perfect. In local testing it occasionally:
  - embellished a one-word message ("Hi" with service "Website" was summarised as "interest in website development")
  - rated very vague messages as `purchase_enquiry`
  - **let a prompt-injection message push urgency to "high"** while still flagging it as spam. The deterministic score caps keep such leads at a score of 20 (low priority).
- The first request after the model has been idle takes ~50 s (model load). Later requests took ~1 s on an RTX 5050 laptop GPU. CPU-only machines are slower, typically 5–30 s.
- Leads classified by the fallback (Ollama down) are **not** re-classified by the AI later.
- **Mitigations:** scores come from deterministic rules; caps for spam and injection; drafts are safety-checked; humans review before contacting anyone.

## 4. Notifications

- Telegram has no "priority" concept. *Immediate* vs *normal* differ only in the message heading. Medium leads are not batched.
- Low-priority leads appear only in the daily report.
- Reports and notifications go to fixed chats (`TELEGRAM_SALES_CHAT_ID`, `TELEGRAM_OPS_CHAT_ID`). There is no per-salesperson routing.

## 5. Gmail and Google OAuth

- Drafts are created in **one** Gmail account (the one connected to the credential).
- With the OAuth app in Google's *Testing* mode, **refresh tokens expire after 7 days**, so you must sign in again weekly, or publish the app.
- LeadFlow never sends email. Sending stays a manual step by design.

## 6. Webhook and n8n platform limits

- Bodies over `N8N_PAYLOAD_SIZE_MAX` are rejected by n8n's parser with **HTTP 500** (n8n 2.47.7 behaviour), not 413. The request is still refused. A reverse proxy can return a proper 413.
- Rate limiting needs a reverse proxy or Cloudflare (see [security.md](security.md#rate-limiting)).
- Authentication is a shared API key. There's no HMAC signing or replay protection.
- The n8n 2.x *publish* model: sub-workflows must be published before callers, and re-importing a workflow unpublishes it.

## 7. Recovery

- The sweep runs every 15 minutes, so recovery is not instant.
- After `MAX_PROCESSING_ATTEMPTS` the lead needs a human ([manual recovery](troubleshooting.md#manual-recovery)).
- Intake failures (503) can't be recovered by LeadFlow. The sender must resend.

## 8. Testing coverage

- Code-node logic, static structure, live webhook auth and validation, and real-model behaviour are tested.
- End-to-end behaviour with **real Google Sheets, Gmail and Telegram accounts** must be verified by you after connecting credentials. [tests/test-cases.md](../tests/test-cases.md) marks exactly which tests are still *pending integration verification*.
- No load or performance testing has been done.

## 9. Not production-certified

LeadFlow is production-*oriented* (validation, retries, idempotency, logging, alerts, least exposure), but it has **not** completed integration, recovery, security and operational testing in a real business environment. Treat it as a strong starting point, not a turnkey production system.
