# Case study: LeadFlow AI

**AI-powered lead management & CRM automation with n8n and a local LLM**

*Portfolio project. Built and tested locally with fictional data; no client deployment yet.*

---

## Project

**LeadFlow AI** is a self-hosted automation system that captures sales enquiries, qualifies them with a locally running AI model, scores them with transparent rules, and gets them in front of the sales team with a ready-to-send follow-up draft. It runs on a single computer with Docker and has **no software subscription or AI API costs**.

**Role:** solo. Solution design, n8n workflow development, AI integration, testing, documentation.
**Stack:** n8n 2.47 (Community Edition) · Ollama 0.40 + Llama 3.2 3B · Google Sheets · Gmail API · Telegram Bot API · Docker Compose · Node.js test runner

## Problem

Small businesses struggle to capture, qualify and follow up with incoming leads consistently. Enquiries arrive through web forms, Google Forms and referrals, then get copied by hand into spreadsheets. Leads are forgotten, duplicates pile up, urgent enquiries look the same as idle questions, and follow-ups depend on someone remembering.

## Solution

An event-driven pipeline of six n8n workflows:

1. **Secure intake:** a webhook with API-key auth, 15+ validation rules, data normalisation (E.164 phones, lower-case emails, server timestamps) and spreadsheet formula-injection protection.
2. **Duplicate handling:** a repeated delivery of the same submission is acknowledged but never stored twice. A *returning customer* with a new enquiry is kept and flagged.
3. **Store first, then acknowledge:** the client gets `202 accepted` only after the lead is saved. If storage is down it gets an honest `503` and can safely retry.
4. **Local AI qualification:** Llama 3.2 classifies category, intent, urgency and business fit, and writes a one-line summary. Output is locked to a JSON schema and validated. Any failure falls back to a deterministic keyword classifier, so a lead is never rejected because of the AI.
5. **Transparent scoring:** points come from an editable rules file, not from the AI. Every score lists the reasons behind it. Deterministic caps stop spam or prompt-injection text from producing a high-priority alert.
6. **Sales hand-off:** Telegram alerts for high and medium leads, and a personalised Gmail **draft** for every lead. Drafts are safety-checked for prices, dates and promises, and a human always clicks Send.
7. **Visibility:** a daily Telegram report and report history, plus a processing log.
8. **Reliability:** a central error workflow categorises failures and alerts ops without logging personal data. A recovery sweep retries unfinished leads with exponential backoff and escalates after four attempts.

## Features

- Automated lead capture (webhook; Google Forms via Apps Script)
- Input validation and normalisation
- Duplicate prevention (submission-level and contact-level)
- AI lead qualification with a local, private model
- Configurable, explainable lead scoring
- CRM storage in Google Sheets
- Telegram notifications by priority
- Gmail follow-up draft generation (human-approved sending)
- Daily reporting
- Error monitoring, alerting and automatic recovery

## Engineering highlights

- **Privacy by design:** customer data never leaves the machine for AI processing. Logs and alerts are scrubbed of emails and phone numbers.
- **AI with guardrails:** schema-constrained generation, output validation, a deterministic fallback, prompt-injection defences tested against a real model, and score caps as a deterministic backstop.
- **Honest reliability:** documents that Google Sheets has no transactions. Intake is serialised to keep duplicate checks correct, and the remaining crash windows are listed instead of claiming exactly-once processing.
- **Testable no-code:** the Code-node logic is unit-tested *as stored in the workflow JSON* (34 tests). 91 static checks catch broken connections, embedded secrets and unpinned images.
- **Reproducible:** pinned container versions, one-command start, scripted credential setup, documented publish order for n8n 2.x.

## Verified results (local testing)

These are measured facts from development testing, not business outcomes:

- 34/34 unit tests and 91/91 static checks pass.
- 11/11 live webhook security and validation tests pass against the running n8n instance.
- On an RTX 5050 laptop GPU, Llama 3.2 3B classified sample leads in about **1 second** each after a ~50-second first load.
- The real model returned schema-valid output for every sample lead, including a prompt-injection attempt. The injected lead was scored 20/100 (low) by the deterministic caps.
- With Ollama stopped, leads were still scored through the fallback (`ai_source = fallback:OLLAMA_UNAVAILABLE`).
- With Google Sheets unavailable, the webhook returned `503` and the error workflow produced a categorised, PII-free alert record.

End-to-end runs against live Google Sheets, Gmail and Telegram accounts are listed as **pending integration verification** in `tests/test-cases.md`.

## Business value

LeadFlow is designed to:

- **Reduce repetitive admin:** no copying form submissions into spreadsheets, no writing first-reply emails from scratch.
- **Make sure no enquiry is lost:** every accepted lead is stored before it's acknowledged, failures are retried, and anything stuck is escalated to a person.
- **Help the team respond to the right lead first:** urgent, well-matched enquiries reach the team's phones within seconds, with a summary and a suggested next step.
- **Give the owner visibility:** a daily summary of new leads by priority, duplicates, failures and pending follow-ups.
- **Keep costs and data under control:** no per-lead AI fees, no third-party AI processing customer messages.

*No time-savings or revenue figures are claimed. The system hasn't yet been measured in a live business. A pilot would track time-to-first-response and the share of leads followed up within 24 hours, before and after.*

## What I'd do next

- Move storage to PostgreSQL for unique constraints and true idempotency.
- Add a queue so leads are buffered even when storage is down.
- Route leads to individual salespeople and batch medium-priority notifications.
- Add a simple approval button (Telegram inline keyboard) to send a reviewed draft.

---

**Short version (Upwork, Fiverr or LinkedIn blurb):**

> Built **LeadFlow AI**, a self-hosted lead management system on **n8n** with a **local Llama 3.2 model** (no AI API costs; customer data stays private). It validates and de-duplicates incoming leads, qualifies them with schema-locked AI plus a deterministic fallback, scores them with transparent configurable rules, stores them in Google Sheets, alerts sales on Telegram, and prepares safety-checked Gmail drafts for human approval. It includes daily reports, centralised error handling with automatic retries, 34 unit tests, and full documentation.
