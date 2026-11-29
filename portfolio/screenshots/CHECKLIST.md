# Screenshot checklist

Capture these from **your own running system**, using the fictional sample data only. Save them in this folder with the suggested file names. Never use mock-ups or edited images presented as real output.

Before capturing: hide or blur the spreadsheet ID in URLs, the Telegram bot token, chat IDs, your email address and any API key.

| # | File name | What to capture | Where |
|---|---|---|---|
| 1 | `01-intake-workflow.png` | full canvas of *LeadFlow 01 · Lead Intake* with sticky notes | n8n editor (zoom to fit) |
| 2 | `02-processing-workflow.png` | full canvas of *LeadFlow 02* | n8n editor |
| 3 | `03-notifications-workflow.png` | full canvas of *LeadFlow 03* | n8n editor |
| 4a | `04a-daily-report-workflow.png` | full canvas of *LeadFlow 04 · Daily Report* | n8n editor |
| 4b | `04b-error-handler-workflow.png` | full canvas of *LeadFlow 05 · Error Handler* | n8n editor |
| 4c | `04c-recovery-sweep-workflow.png` | full canvas of *LeadFlow 06 · Recovery Sweep* | n8n editor |
| 5 | `05-successful-execution.png` | a green execution of workflow 01 (whole canvas, success path) | n8n → Executions |
| 5b | `05b-validate-node-output.png` | the same execution with the node output panel open on *Validate & Normalize Lead* | n8n → Executions |
| 6a | `06a-lead-processing-workflow.png` | a green execution of workflow 02 (whole canvas, AI path) | n8n → Executions (workflow 02) |
| 6b | `06b-ai-classification.png` | output of *Calculate Lead Score* (urgency, fit, score, priority, reasons) | n8n → Executions (workflow 02) |
| 7 | `07-curl-responses.png` | terminal showing `202 accepted`, `200 already_received`, `400 VALIDATION_ERROR` | terminal |
| 8 | `08-leads-sheet.png` | *Leads* tab with 4–6 sample leads of different priorities | Google Sheets |
| 9 | `09-processing-log.png` | *Processing_Log* with accepted, qualified, duplicate and error events | Google Sheets |
| 10 | `10-telegram-lead.png` | a "NEW HIGH-PRIORITY LEAD" message | Telegram |
| 11 | `11-gmail-draft.png` | the generated follow-up draft (recipient visible as a fictional example.com address) | Gmail → Drafts |
| 12a | `12a-daily-report-telegram.png` | the Telegram daily summary | Telegram |
| 12b | `12b-daily-report-sheet.png` | the *Daily_Reports* rows | Google Sheets |
| 12c | `12c-successful-workflow.png` | a green run of workflow 04 with item counts | n8n editor |
| 13 | `13-error-alert.png` | an ops alert (e.g. after stopping Ollama or misconfiguring the sheet) | Telegram ops chat |
| 13b | `13b-error-log-row.png` | the matching PII-free `workflow_error` row in *Processing_Log* | Google Sheets |
| 14 | `14-fallback-row.png` | a lead row with `ai_source = fallback:OLLAMA_UNAVAILABLE` | Google Sheets |
| 15 | `15-tests-passing.png` | `node --test tests/scripts/*.test.mjs` and `validate-workflows.mjs` summaries | terminal |
| 16 | `16-docker-healthy.png` | `docker compose ps` with both containers healthy | terminal |

Optional: a 3–5 minute screen recording following [demo-script.md](../demo-script.md).
