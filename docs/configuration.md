# Configuration

LeadFlow has three kinds of settings:

| Kind | Where | Contains secrets? | Applied |
|---|---|---|---|
| Environment settings | `.env` → `docker-compose.yml` → n8n `$env` | no | after `docker compose up -d` |
| Scoring and fallback rules | `config/scoring-rules.json` | no | immediately; read on every run |
| Credentials | n8n's encrypted store | **yes** | when created or updated |

`config/example-config.json` lists every setting with its default and the node that uses it.

## Environment settings (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `N8N_ENCRYPTION_KEY` | *(required)* | encrypts n8n credentials. **Back it up**; changing it makes existing credentials unreadable |
| `GENERIC_TIMEZONE` | `Asia/Kolkata` | schedules and the daily report date |
| `N8N_PORT` | `5678` | host port, bound to `127.0.0.1` |
| `N8N_WEBHOOK_URL` | `http://localhost:5678/` | base URL n8n uses when showing webhook URLs |
| `N8N_PAYLOAD_SIZE_MAX` | `1` | max request body in MB |
| `OLLAMA_MODEL` | `llama3.2:3b` | exact model name from `ollama list` |
| `OLLAMA_BASE_URL` | `http://ollama:11434` | use `http://host.docker.internal:11434` for native Ollama on the host |
| `AI_MODE` | `ollama` | `rules` = skip the LLM, use the keyword classifier |
| `OLLAMA_TIMEOUT_SECONDS` | `90` | per request. The first call after idle loads the model (≈ 50 s on a laptop) |
| `GOOGLE_SHEET_ID` | — | spreadsheet ID |
| `TELEGRAM_SALES_CHAT_ID` | — | new-lead messages and daily report |
| `TELEGRAM_OPS_CHAT_ID` | — | error and recovery alerts |
| `EMAIL_SENDER_NAME` | `Sales Team` | sign-off in drafts |
| `EMAIL_COMPANY_NAME` | `LeadFlow Demo Co.` | added under the sign-off in template drafts |
| `DEFAULT_ASSIGNEE` | `sales-team` | written to `assigned_to` |
| `ALLOWED_SOURCES` | `website,google_form,referral,social,email,phone,event,other` | accepted `source` values |
| `DEFAULT_PHONE_COUNTRY_CODE` | `+91` | prefix for 10-digit local numbers |
| `DAILY_REPORT_CRON` | `0 19 * * *` | daily report time (cron, in `GENERIC_TIMEZONE`). **Republish workflow 04 after changing** |
| `MAX_PROCESSING_ATTEMPTS` | `4` | automatic retries before `needs_manual_review` |
| `RETRY_BASE_MINUTES` | `5` | backoff base: 5, 10, 20, 40 … minutes |
| `WEBHOOK_API_KEY`, `TELEGRAM_BOT_TOKEN`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | empty | used **only** by `scripts/setup-credentials.mjs`; never passed into a container |

After editing `.env`, run `docker compose up -d`. Compose recreates n8n with the new values.

Fixed limits (field lengths, 10 000-character body limit, 3-minute recovery grace period) are constants at the top of the relevant Code nodes in `src/code-nodes/`.

## Scoring rules (`config/scoring-rules.json`)

```json
{
  "max_score": 100,
  "rules": [
    { "id": "fit_strong", "label": "Strong business fit", "field": "business_fit", "equals": "strong", "points": 30 },
    { "id": "budget_supplied", "label": "Budget provided", "field": "budget_range", "present": true, "points": 15 },
    { "id": "clear_requirement", "label": "Clear service requirement", "field": "message", "min_words": 6, "points": 20 }
  ],
  "caps": [
    { "id": "spam_cap", "label": "Possible spam (score capped for human review)", "field": "intent", "equals": "spam", "max_score": 20 }
  ],
  "priority_thresholds": { "high": 70, "medium": 40 }
}
```

**Rule types**:

- `equals`: the field equals a value (case-insensitive)
- `present`: the field is not empty
- `min_words`: the field has at least N words
- `matches`: the field matches a regular expression (case-insensitive)

**Fields a rule can use:** any lead field (`company`, `budget_range`, `message`, `source`, `service_interest`, …) plus the AI labels `urgency`, `business_fit` and `intent`.

**Caps** run after points are added. If a cap matches and the score is above its `max_score`, the score is lowered and the cap's label is added to `scoring_reasons`.

**Examples:**

- *Referrals matter more:* `{ "id": "referral", "label": "Referral", "field": "source", "equals": "referral", "points": 10 }`
- *Stricter high priority:* `"priority_thresholds": { "high": 80, "medium": 45 }`
- *Penalise free-mail addresses:* not supported. Rules only add points. Use a cap instead, e.g. `{ "field": "email", "matches": "@(gmail|yahoo)\\.", "max_score": 60 }`.

Save the file and the next lead uses the new rules. If the JSON is invalid, workflow 02 fails at *Parse Scoring Rules*, the error workflow alerts you, and the sweep retries once the file is fixed. Check your edits with `node tests/scripts/validate-workflows.mjs`.

## Fallback classifier (same file, `fallback_classifier`)

Used when the AI is unavailable or disabled. All matching is **whole-word** and case-insensitive on `service_interest + message`.

| Key | Effect |
|---|---|
| `service_keywords` | any match → fit is `moderate`; match **and** budget given → `strong`; none → `weak` |
| `high_urgency_keywords` / `medium_urgency_keywords` | urgency `high` / `medium`, else `low` |
| `purchase_keywords`, `support_keywords`, `spam_keywords` | intent |
| `recommended_actions` | next-step text per fit level |

Tailor `service_keywords` to the services the business actually sells.

## Changing the AI model

```bash
docker exec leadflow-ollama ollama pull qwen2.5:3b
# edit .env: OLLAMA_MODEL=qwen2.5:3b
docker compose up -d
node tests/scripts/ollama-check.mjs     # verify quality on the sample leads
```

Pick an instruction-tuned model that supports structured (JSON) output. Models in the 1.5B–8B range are realistic on a laptop. Larger ones are slower without a GPU.

## Editing workflows

The JSON files in `workflows/` are generated by `node scripts/build-workflows.mjs` from that script plus the Code-node sources in `src/code-nodes/`. Two ways to make changes:

1. **In code:** edit `scripts/build-workflows.mjs` or `src/code-nodes/*.js`, then run the build script, run the tests, and re-import. Re-importing **unpublishes** the workflow, so publish again in dependency order (see [installation § 8](installation.md#8-publish-activate-the-workflows)).
2. **In the n8n UI:** edit, then **⋯ → Download**, and replace the file in `workflows/`. If you changed a Code node, copy its code back into `src/code-nodes/` so the unit tests keep testing what you ship.
