# Client handover checklist

Use this when installing LeadFlow AI for a client. Tick each item **with** the client.

## Before the handover meeting

- [ ] Client's own **Google account** used for the Sheet, Gmail and OAuth app (not yours)
- [ ] Client's own **Telegram bot** (created from their account), plus sales and ops chats
- [ ] Fresh `N8N_ENCRYPTION_KEY` and `WEBHOOK_API_KEY` generated on the client's machine
- [ ] `config/scoring-rules.json` → `fallback_classifier.service_keywords` adjusted to the client's real services
- [ ] Scoring points and thresholds agreed with the client and written into `scoring-rules.json`
- [ ] `EMAIL_SENDER_NAME`, `EMAIL_COMPANY_NAME`, `DEFAULT_ASSIGNEE`, `ALLOWED_SOURCES`, `DAILY_REPORT_CRON`, `GENERIC_TIMEZONE` set
- [ ] OAuth consent screen published (or the client understands the 7-day re-sign-in in Testing mode)
- [ ] All tests run on the client's machine; results recorded in `tests/test-cases.md`
- [ ] Demo data removed from the sheet (header rows kept)

## Access and ownership

- [ ] Client owns the Google Cloud project, the spreadsheet, the Gmail account and the Telegram bot
- [ ] Your access removed or reduced to what was agreed (Sheet sharing, Google Cloud IAM, Telegram group membership)
- [ ] n8n owner account created **by the client**, with their own password
- [ ] Client has a secure copy of `.env` (especially `N8N_ENCRYPTION_KEY`) in a password manager

## Walkthrough with the client

- [ ] Send a test lead together and watch it reach the Sheet, Telegram and Gmail Drafts
- [ ] Show the `Leads` columns the sales team edits: `lead_status`, `assigned_to`, `follow_up_status`
- [ ] Show how to review and **send** a Gmail draft (it is never sent automatically)
- [ ] Show the daily report and the *Run Report Now* button
- [ ] Show an ops alert and the [manual recovery](troubleshooting.md#manual-recovery) steps
- [ ] Show how to change scoring rules
- [ ] Explain the [limitations](limitations.md), especially Google Sheets concurrency and the 503 behaviour

## Operations

- [ ] Backup routine agreed ([installation § 11](installation.md#11-back-up)): who, how often, where stored
- [ ] Data-retention and deletion procedure agreed ([security.md](security.md#data-retention))
- [ ] Machine stays on during business hours (LeadFlow is local); auto-start of Docker Desktop enabled
- [ ] If the webhook must be public: Cloudflare Tunnel or a reverse proxy with only `/webhook/` exposed and rate limiting
- [ ] Contact and support terms for after handover written down

## Documents handed over

- [ ] This repository (or a private fork), without `.env`
- [ ] `README.md`, `docs/installation.md`, `docs/troubleshooting.md`
- [ ] Filled-in `tests/test-cases.md` from the client's machine
- [ ] Signed-off scoring rules
