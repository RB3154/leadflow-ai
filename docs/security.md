# Security

LeadFlow handles personal data: names, emails, phone numbers and free-text messages. This page lists the threats considered and the controls in place, and is explicit about what is **not** covered.

## Threat model (summary)

| Threat | Control |
|---|---|
| Anyone on the internet or LAN posting fake leads | Header API key (`X-API-Key`) checked by n8n before any logic runs; n8n bound to `127.0.0.1` |
| Someone reaching the n8n editor | Port bound to `127.0.0.1`, so it's never exposed to the LAN or internet by default; owner account required |
| Huge or malformed payloads | `N8N_PAYLOAD_SIZE_MAX=1` MB at the parser; 10 000-character body limit, per-field limits, type checks and content-type check in the workflow |
| Spreadsheet formula injection (`=HYPERLINK(…)`, `+cmd`, `@SUM`) | Values starting with `= + - @` get a `'` prefix; every Sheets write uses **RAW** mode, so formulas are never evaluated |
| Prompt injection via the message ("ignore your instructions…") | Untrusted text wrapped in `<lead_data>` with tag stripping; system prompt marks it as data; **JSON Schema** constrains output; output validated against enums; deterministic **score caps** for spam or instruction-like text; the model has no tools and can't trigger actions |
| AI fabricating facts | Summary instructions forbid invented details; fallback summary quotes the customer verbatim; drafts are checked for prices, dates, promises and placeholders, and replaced by a template if they fail |
| Emails sent without a human | Gmail node uses **drafts only**; the validator fails the build if any Gmail node does anything else |
| Secrets leaking via Git | Workflows reference credentials by ID only; `.env` is git-ignored; validator scans workflows for Telegram, Google and OAuth token patterns |
| Secrets leaking via logs and alerts | Error records and alerts are scrubbed of emails and phone numbers; Telegram lead messages omit email and phone |
| Credential theft from disk | n8n encrypts credentials with `N8N_ENCRYPTION_KEY`; the setup script pipes secrets via stdin and deletes its temp file |
| Lateral access to Ollama | Ollama has no published port; only containers on the `leadflow` network can reach it |

## Webhook security

- **Authentication:** n8n *Header Auth* credential, header `X-API-Key`, minimum 24 random characters. Rotate it by changing `.env` and re-running `node scripts/setup-credentials.mjs`.
- **Validation:** see [architecture § 2](architecture.md#2-how-data-is-validated-and-normalised). Unknown fields are ignored and never stored.
- **Error messages** say what is wrong with the input ("A valid email address is required.") and never include stack traces, credential names or internal URLs.
- **Endpoints exposed:** only `/webhook/leadflow/lead`. Workflows 02, 03 and 06 have no HTTP trigger.

### Rate limiting

n8n Community Edition has no built-in per-client rate limiting. Options, from simplest to most robust:

1. **Keep it local.** The default bind address of `127.0.0.1` already prevents outside traffic.
2. **Serial processing.** `N8N_CONCURRENCY_PRODUCTION_LIMIT=1` queues executions, so a flood slows LeadFlow down but can't overload Google Sheets.
3. **Reverse proxy** in front of n8n when exposed (Caddy, nginx or Traefik). For example, nginx `limit_req_zone $binary_remote_addr zone=leads:10m rate=10r/m;` plus `client_max_body_size 64k;`, which also returns a proper 413 for huge bodies.
4. **Cloudflare Tunnel** (free) with Cloudflare's WAF and rate-limiting rules.

### Exposing the webhook publicly (optional)

Only do this if an external service (e.g. Google Forms) must reach LeadFlow:

- Use **Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:5678`) or a reverse proxy with HTTPS. Never change the compose port binding to `0.0.0.0`.
- Expose **only** the `/webhook/` path. Block `/`, `/rest/`, `/home/` and the editor. Example Caddy rule:

  ```
  leads.example.com {
    @webhook path /webhook/leadflow/lead
    handle @webhook { reverse_proxy localhost:5678 }
    respond 404
  }
  ```

- Set `N8N_WEBHOOK_URL` to the public base URL.
- Add rate limiting (above).

## Credential security

- All secrets are stored in n8n's **encrypted** credential store. Workflow JSON contains only `{ "id": "lfGoogleSheets01", "name": "LeadFlow Google Sheets" }` style references.
- `.env` holds `N8N_ENCRYPTION_KEY` and, optionally, one-time secrets for the setup script. It is **git-ignored**. After running the setup script you can blank those secrets.
- `.env.example` contains placeholders only.
- **Never commit:** `.env`, `backups/`, `tests/output/`, any `client_secret*.json`. All of these are in `.gitignore`.
- **Least privilege:**
  - Google: n8n requests Sheets and Gmail scopes. Keep the OAuth app restricted to your own account (Testing mode, listed test users).
  - Telegram: the bot only needs to post. Don't make it a group admin.
- **Backups of credentials** (`n8n export:credentials`) remain encrypted, but treat them as secrets anyway.

## Data privacy

- **Fictional data only** in this repository (`example.com/.net/.org/.in` addresses and invented names). Never commit real customer data.
- **Access:** the Google Sheet should be shared only with named people, never "Anyone with the link". n8n is local-only.
- **Logs:** *Processing_Log* stores `submission_id`, event types, error codes and redacted error summaries. No names, emails, phones or messages. Alerts are redacted the same way.
- **Data minimisation:** unknown request fields are dropped. Telegram messages leave out email and phone.

### Data retention

| Where | What | Retention |
|---|---|---|
| Google Sheet `Leads` | full lead record | until deleted. Suggested policy: review yearly; delete leads closed for more than 24 months |
| `Processing_Log` | events, no PII | suggested 90 days |
| `Daily_Reports` | aggregate counts only | indefinitely |
| n8n execution history | full input and output of each run (contains PII) | **14 days** (`EXECUTIONS_DATA_MAX_AGE=336`), then pruned automatically |
| Gmail drafts | email text | until sent or deleted |
| Telegram chats | name, company, summary | until deleted in Telegram |
| Ollama | nothing persisted. Prompts are processed in memory | — |

Adjust these to your local law (e.g. India's DPDP Act 2023, GDPR) and your client's policy.

### Deletion procedure (right to erasure)

To delete everything about one person (e.g. `aarav@example.com`):

1. **Leads tab:** filter `email` (and `phone`) → delete the matching rows. Note their `submission_id`s.
2. **Processing_Log:** delete rows with those `submission_id`s. They contain no PII, but this removes the trail.
3. **n8n executions:** **Executions** → open runs from the relevant dates → delete, or wait for the 14-day prune.
4. **Gmail:** search drafts for the address → delete.
5. **Telegram:** find messages with the lead ID in the sales chat → delete.
6. Record that the deletion was done (date, who), without storing the deleted data itself.

## AI security

- The model's only jobs are **classify, summarise and draft**. It has no tools, no network access beyond being called, and no say over workflow routing, recipients or scores.
- Output is schema-constrained **and** validated. Invalid output is discarded and the deterministic fallback is used.
- Business decisions (score, priority, who gets notified) are deterministic rules.
- The model runs locally: lead data is **never sent to a third-party AI provider**.

## What is not covered

- No Web Application Firewall, DDoS protection or per-IP rate limiting out of the box (see above).
- No HMAC request signing or replay protection. The shared API key is suitable for trusted senders. A replayed request is harmless (idempotent by `submission_id`) but would be accepted if it carries a new `submission_id`.
- No encryption at rest beyond n8n's credential encryption and Google's own storage encryption. Docker volumes are plain on disk.
- No formal security audit or penetration test has been done.
