# Screenshot checklist

Capture these from **your own running system**, using the fictional sample data only. Save them in this folder with the suggested file names. Never use mock-ups or edited images presented as real output.

Before capturing: hide or blur the spreadsheet ID in URLs, the Telegram bot token, chat IDs, your email address and any API key.

| # | File name | What to capture | Where |
|---|---|---|---|
| 1 | `01-intake-workflow.png` | full canvas of *LeadFlow 01 · Lead Intake* with sticky notes | n8n editor (zoom to fit) |
| 2 | `02-processing-workflow.png` | full canvas of *LeadFlow 02* | n8n editor |
| 3 | `03-notifications-workflow.png` | full canvas of *LeadFlow 03* | n8n editor |
| 4 | `04-06-supporting-workflows.png` | daily report, error handler, recovery sweep (3 tiles) | n8n editor |
| 5 | `05-successful-execution.png` | a green execution of workflow 01 with the node output panel open on *Validate & Normalize Lead* | n8n → Executions |
| 6 | `06-ai-classification.png` | output of *Ask Ollama to Classify* → *Calculate Lead Score* (urgency, fit, score, reasons) | n8n → Executions (workflow 02) |
| 7 | `07-curl-responses.png` | terminal showing `202 accepted`, `200 already_received`, `400 VALIDATION_ERROR` | terminal |
| 8 | `08-leads-sheet.png` | *Leads* tab with 4–6 sample leads of different priorities | Google Sheets |
| 9 | `09-processing-log.png` | *Processing_Log* with accepted, qualified, duplicate and error events | Google Sheets |
| 10 | `10-telegram-lead.png` | a "NEW HIGH-PRIORITY LEAD" message | Telegram |
| 11 | `11-gmail-draft.png` | the generated follow-up draft (recipient visible as a fictional example.com address) | Gmail → Drafts |
| 12 | `12-daily-report.png` | the Telegram daily summary and the *Daily_Reports* row | Telegram + Sheets |
| 13 | `13-error-alert.png` | an ops alert (e.g. after stopping Ollama or misconfiguring the sheet) | Telegram ops chat |
| 14 | `14-fallback-row.png` | a lead row with `ai_source = fallback:OLLAMA_UNAVAILABLE` | Google Sheets |
| 15 | `15-tests-passing.png` | `node --test tests/scripts/*.test.mjs` and `validate-workflows.mjs` summaries | terminal |
| 16 | `16-docker-healthy.png` | `docker compose ps` with both containers healthy | terminal |

Optional: a 3–5 minute screen recording following [demo-script.md](../demo-script.md).
