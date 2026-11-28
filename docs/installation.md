# Installation guide

This takes you from a fresh computer to a working LeadFlow AI on `localhost`. Expect about 45 minutes, most of it waiting for downloads and clicking through the Google Cloud console.

Commands are shown for **bash** (Git Bash on Windows, macOS Terminal, Linux). Where PowerShell differs, it's noted.

---

## 1. Prerequisites

| Need | Why | Check |
|---|---|---|
| Docker Desktop (Windows/macOS) or Docker Engine + Compose v2 (Linux) | runs n8n and Ollama | `docker --version` and `docker compose version` |
| ~8 GB free disk | n8n image ≈ 2 GB, Ollama image ≈ 3 GB, model ≈ 2 GB | |
| 8 GB+ RAM (16 GB comfortable) | the 3B model needs ~3 GB while running | |
| Node.js 18+ (20+ recommended) | runs the setup and test scripts; no `npm install` needed | `node --version` |
| A Google account | Sheets (CRM) and Gmail (drafts) | |
| A Telegram account | notifications | |
| *Optional:* NVIDIA GPU + recent driver | much faster AI responses | `nvidia-smi` |

On Windows, Docker Desktop must use the **WSL 2** backend (the default).

## 2. Get the project

```bash
git clone <your-repo-url> leadflow-ai
cd leadflow-ai
```

## 3. Configure the environment

```bash
cp .env.example .env
```

Open `.env` and set at least:

| Variable | How to fill |
|---|---|
| `N8N_ENCRYPTION_KEY` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` **Keep a copy safe.** Losing it makes stored credentials unreadable. |
| `WEBHOOK_API_KEY` | `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"` |
| `GOOGLE_SHEET_ID` | filled in during [credentials step 2](credentials.md#2-create-the-crm-spreadsheet) |
| `TELEGRAM_SALES_CHAT_ID`, `TELEGRAM_OPS_CHAT_ID` | filled in during [credentials step 4](credentials.md#4-telegram-bot) |

Every other variable has a sensible default. They're all explained in [configuration.md](configuration.md).

## 4. Start the containers

CPU only:

```bash
docker compose up -d
```

With an NVIDIA GPU:

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
```

Check both are healthy (this can take up to a minute):

```bash
docker compose ps
# NAME              STATUS
# leadflow-n8n      Up (healthy)
# leadflow-ollama   Up (healthy)
```

n8n is now at **http://localhost:5678**. It's reachable only from this computer because the port is bound to `127.0.0.1`. On first visit, n8n asks you to create the owner account. This account lives only on your machine.

## 5. Pull an Ollama model

```bash
docker exec leadflow-ollama ollama pull llama3.2:3b     # ~2 GB, recommended
# smaller machines:  docker exec leadflow-ollama ollama pull qwen2.5:1.5b
docker exec leadflow-ollama ollama list                 # verify it's there
```

If you choose a different model, set `OLLAMA_MODEL` in `.env` to the exact name shown by `ollama list`, then run `docker compose up -d` again so n8n picks up the change.

**Test the model directly:**

```bash
docker exec leadflow-ollama ollama run llama3.2:3b "Reply with the word ready"
```

**Test that n8n can reach Ollama** (this uses the Docker network, *not* localhost):

```bash
docker exec leadflow-n8n wget -qO- http://ollama:11434/api/tags
```

Or run the full model check, which sends the real classification prompts and validates the answers:

```bash
node tests/scripts/ollama-check.mjs
```

> **Why not `localhost`?** Inside the n8n container, `localhost` means *the n8n container itself*. The two containers share a private Docker network where Ollama is reachable as `http://ollama:11434`. If you run Ollama natively on your host instead, set `OLLAMA_BASE_URL=http://host.docker.internal:11434`.

**Machine too slow for a local model?** Set `AI_MODE=rules` in `.env`. LeadFlow then uses its deterministic keyword classifier for everything. It's still free and still fully functional, just less nuanced.

## 6. Import the workflows

```bash
docker exec leadflow-n8n n8n import:workflow --separate --input=/data/workflows
# → Successfully imported 6 workflows.
```

(`./workflows` is mounted read-only into the container at `/data/workflows`.)

You can also import through the UI: **Workflows → ⋯ → Import from File** for each JSON file. Note that the CLI keeps the fixed workflow IDs the workflows use to call each other; importing through the UI may assign new IDs, and you'd then have to re-select the sub-workflows in the *Execute Workflow* nodes.

## 7. Configure credentials

Follow **[credentials.md](credentials.md)**. In short:

1. Create a Google Cloud OAuth client and enable the Sheets and Gmail APIs.
2. Create the spreadsheet from the templates in `sample-data/sheet-templates/`.
3. Create a Telegram bot and get your chat ID.
4. Put the secrets in `.env` and run:

   ```bash
   node scripts/setup-credentials.mjs
   ```

5. In n8n, open **Credentials → LeadFlow Google Sheets** and **LeadFlow Gmail** and click **Sign in with Google** on each.

## 8. Publish (activate) the workflows

n8n 2.x calls activation **publishing**. A workflow can only be published once every sub-workflow it calls is published, so the order matters:

```bash
for id in lfNotifyDraft003 lfErrorHandler05 lfProcessing0002 lfIntake00000001 lfDailyReport004 lfRecovery000006; do
  docker exec leadflow-n8n n8n publish:workflow --id=$id
done
docker compose restart n8n
```

PowerShell:

```powershell
foreach ($id in 'lfNotifyDraft003','lfErrorHandler05','lfProcessing0002','lfIntake00000001','lfDailyReport004','lfRecovery000006') {
  docker exec leadflow-n8n n8n publish:workflow --id=$id }
docker compose restart n8n
```

Or in the UI: open each workflow in the order above and click **Publish**.

If publishing fails with *"Credential … no longer exists"*, that credential hasn't been created yet (step 7).

## 9. Test the system

```bash
# 1. Static + unit tests (no Docker needed)
node tests/scripts/validate-workflows.mjs
node --test tests/scripts/*.test.mjs

# 2. Live tests that don't need Google
node tests/scripts/webhook-tests.mjs --offline

# 3. Full live run (after Google + Telegram are connected)
node tests/scripts/webhook-tests.mjs

# 4. Send the sample lead yourself
curl -X POST http://localhost:5678/webhook/leadflow/lead \
  -H "Content-Type: application/json" -H "X-API-Key: <your WEBHOOK_API_KEY>" \
  --data @sample-data/valid-lead.json
```

Within about 30 seconds you should see:

- a row in the **Leads** tab
- a Telegram message (for high- or medium-priority leads)
- a draft in Gmail → **Drafts**

To trigger the daily report straight away, open *LeadFlow 04 · Daily Report* in n8n and click **Execute workflow**.

## 10. Stop and restart

```bash
docker compose stop          # stop, keep everything
docker compose start         # start again
docker compose down          # remove containers (data volumes are kept)
docker compose up -d         # recreate
docker compose logs -f n8n   # follow n8n logs
```

Data lives in the Docker volumes `leadflow-ai_n8n_data` (workflows, credentials, executions) and `leadflow-ai_ollama_data` (models). **`docker compose down -v` deletes both.** Don't run it unless you mean to.

## 11. Back up

```bash
mkdir -p backups
# Workflows (as JSON, without secrets)
docker exec leadflow-n8n n8n export:workflow --all --separate --output=/tmp/wf-backup
docker cp leadflow-n8n:/tmp/wf-backup backups/workflows-$(date +%F)
# Credentials stay ENCRYPTED in this export. You need N8N_ENCRYPTION_KEY to restore them.
docker exec leadflow-n8n n8n export:credentials --all --output=/tmp/creds.json
docker cp leadflow-n8n:/tmp/creds.json backups/credentials-$(date +%F).json
docker exec leadflow-n8n rm -rf /tmp/wf-backup /tmp/creds.json
```

`backups/` is git-ignored. Store backups somewhere private. The CRM data itself is in Google Sheets: use **File → Download** or Google Takeout to back it up.

**Restore:** `n8n import:workflow --separate --input=…` and `n8n import:credentials --input=…`, run against an n8n that uses the **same** `N8N_ENCRYPTION_KEY`.

## 12. Upgrading

1. Back up (step 11).
2. Change the image tag in `docker-compose.yml`.
3. Run `docker compose pull && docker compose up -d`.
4. Re-run the tests in step 9.

Image tags are pinned on purpose, so an upgrade never happens by surprise.

---

**Optional: Google Forms as an input.** See [credentials.md § 6](credentials.md#6-optional-google-forms-as-a-lead-source).
**Optional: exposing the webhook to the internet.** See [security.md § Exposing the webhook](security.md#exposing-the-webhook-publicly-optional).
