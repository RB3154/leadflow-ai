# Troubleshooting

Start with:

```bash
docker compose ps                         # both containers "healthy"?
docker compose logs --tail 50 n8n         # recent n8n messages
node scripts/inspect-executions.mjs       # recent executions and their status
```

## Symptoms and fixes

| Symptom | Likely cause | Fix |
|---|---|---|
| `curl` gets **404** "webhook … is not registered" | workflow 01 isn't published | publish it (sub-workflows first, see [installation § 8](installation.md#8-publish-activate-the-workflows)) |
| **403** "Authorization data is wrong!" | missing or wrong `X-API-Key` header | send the header; re-run `setup-credentials.mjs` after changing `WEBHOOK_API_KEY` |
| **503** SERVICE_UNAVAILABLE on every lead | Google credential not connected, wrong `GOOGLE_SHEET_ID`, tab or column names differ | connect the credential; check the ID; tab names must be exactly `Leads`, `Processing_Log`, `Daily_Reports`; header row as in `sample-data/sheet-templates/` |
| 503 started after about a week | Google OAuth app in *Testing* mode → refresh token expired after 7 days | open both Google credentials and **Sign in with Google** again; or publish the consent screen |
| "Cannot publish workflow: … references workflow … which is not published" | n8n 2.x publish order | publish 03 and 05 first, then 02, then 01, 04, 06 |
| "Cannot publish workflow: Credential … no longer exists" | that credential hasn't been created | create it (`setup-credentials.mjs` or UI) with the exact name and ID |
| Workflows stopped working after re-import | importing **unpublishes** workflows | publish them again |
| `ai_source` always `fallback:OLLAMA_UNAVAILABLE` | model not pulled; wrong `OLLAMA_MODEL`; `OLLAMA_BASE_URL` set to localhost | `docker exec leadflow-ollama ollama list`; match `.env`; use `http://ollama:11434`; run `node tests/scripts/ollama-check.mjs` |
| First lead after a break takes ~1 minute | the model loads into memory on first use | expected. `OLLAMA_KEEP_ALIVE=30m` keeps it loaded afterwards; raise it if you like |
| Ollama very slow (> 30 s per lead) | CPU-only on a small machine | use the GPU override, a smaller model (`qwen2.5:1.5b`), or `AI_MODE=rules` |
| `ai_source = fallback:INVALID_AI_OUTPUT:…` often | the model struggles with JSON | try another model (`qwen2.5:3b` is strong at JSON); check with `ollama-check.mjs` |
| Telegram: "chat not found" | wrong chat ID, or the bot was never messaged or added to the group | message the bot, re-read `getUpdates`, update `.env`, `docker compose up -d` |
| Telegram: "Unauthorized" | wrong or revoked bot token | new token → `setup-credentials.mjs` |
| No Gmail draft, `draft_status = failed` | Gmail credential not connected or expired | sign in again on *LeadFlow Gmail* |
| "Access to the file is not allowed" in *Load Scoring Rules* | `./config` not mounted, or `N8N_RESTRICT_FILE_ACCESS_TO` changed | keep the compose file's `./config:/data/config:ro` and `N8N_RESTRICT_FILE_ACCESS_TO=/data/config` |
| Lead row exists but `processing_status = received` for a long time | workflow 02 failed (see Executions) and workflow 06 isn't published | publish 06, or run it with **Execute workflow** |
| Daily report didn't arrive | workflow 04 not published; cron/timezone not what you expected | publish it; check `DAILY_REPORT_CRON` and `GENERIC_TIMEZONE`; republish after changing the cron |
| Sending a body > 1 MB returns HTTP 500 instead of 413 | n8n's body parser rejects it before the workflow runs and reports 500 | expected (see [limitations](limitations.md)). The request is refused and never stored |
| n8n says "port 5678 already in use" | another program uses the port | set `N8N_PORT=5679` in `.env` |
| Lost `N8N_ENCRYPTION_KEY` | credentials can't be decrypted | restore the key from backup; otherwise delete and re-create all four credentials |

## Manual recovery

Use this when a lead reaches `processing_status = needs_manual_review` (you get an ops alert), or after a long outage.

1. **Find the cause.** In *Processing_Log*, filter on the `submission_id`. The `error_code` and `execution_id` tell you what failed and where. Open that execution in n8n (**Executions** → search by ID) or run `node scripts/inspect-executions.mjs <execution_id>`.
2. **Fix the cause.** Reconnect the credential, pull the model, correct the chat ID, and so on.
3. **Re-queue the lead.** In the *Leads* sheet, edit the row:
   - `processing_status` → `received` (to redo AI and scoring) or `qualified` (to redo only Telegram and Gmail)
   - `attempts` → `0`
   - `next_retry_at` → *(empty)*
   - `updated_at` → any time more than 3 minutes ago (e.g. yesterday)
   - if you **don't** want another Telegram message, leave `notification_status = sent`; to get one, set it to `pending`
   - if a Gmail draft already exists, leave `draft_status = created`
4. **Run the sweep.** Open *LeadFlow 06 · Recovery Sweep* and click **Execute workflow**, or wait up to 15 minutes.
5. **Check.** The row should show `completed`, and *Processing_Log* should contain the new events.

**Lead never stored (client got a 503):** nothing to recover inside LeadFlow. The sender must resend the same payload. Resending is safe: the same `submission_id` is never stored twice. If the sender can't resend, enter the lead by hand (copy the payload from the failed execution's *Lead Webhook* node) using a `curl` request with the same `submission_id`.

**Duplicate Telegram message or Gmail draft** (rare, see [limitations](limitations.md)): delete the extra draft in Gmail. No data clean-up is needed.

## Resetting the demo

Clear all rows except the header row in the three tabs. n8n's execution history also contains lead data: delete it under **Executions → Select all → Delete**. It's pruned automatically after 14 days (`EXECUTIONS_DATA_MAX_AGE=336` hours). Telegram messages and Gmail drafts must be deleted in those apps.
