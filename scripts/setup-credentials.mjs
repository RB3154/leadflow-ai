#!/usr/bin/env node
// =============================================================================
// Creates the four LeadFlow credentials inside n8n's ENCRYPTED credential store,
// using the IDs the workflow files already reference. Run after `docker compose up`.
//
//   node scripts/setup-credentials.mjs
//
// It reads these optional secrets from .env (git-ignored):
//   WEBHOOK_API_KEY             -> "LeadFlow Webhook API Key"  (header X-API-Key)
//   TELEGRAM_BOT_TOKEN          -> "LeadFlow Telegram Bot"
//   GOOGLE_OAUTH_CLIENT_ID      -> "LeadFlow Google Sheets" and "LeadFlow Gmail"
//   GOOGLE_OAUTH_CLIENT_SECRET     (you still click "Sign in with Google" in n8n)
//
// Any secret left empty is skipped — you can create that credential in the n8n
// UI instead (Credentials → Add). After running, you may delete the secrets from
// .env: n8n keeps its own encrypted copy.
//
// The temporary JSON file is written inside the container and deleted at once.
// =============================================================================
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTAINER = process.env.N8N_CONTAINER || 'leadflow-n8n';

function readEnv() {
  const file = join(ROOT, '.env');
  if (!existsSync(file)) throw new Error('.env not found. Copy .env.example to .env first.');
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

const env = readEnv();
const placeholder = (v) => !v || /^(change-me|paste-|your-|xxx)/i.test(v);
const creds = [];

if (!placeholder(env.WEBHOOK_API_KEY)) {
  if (env.WEBHOOK_API_KEY.length < 24) throw new Error('WEBHOOK_API_KEY must be at least 24 characters.');
  creds.push({ id: 'lfWebhookKey0001', name: 'LeadFlow Webhook API Key', type: 'httpHeaderAuth', data: { name: 'X-API-Key', value: env.WEBHOOK_API_KEY } });
}
if (!placeholder(env.TELEGRAM_BOT_TOKEN)) {
  creds.push({ id: 'lfTelegramBot001', name: 'LeadFlow Telegram Bot', type: 'telegramApi', data: { accessToken: env.TELEGRAM_BOT_TOKEN } });
}
if (!placeholder(env.GOOGLE_OAUTH_CLIENT_ID) && !placeholder(env.GOOGLE_OAUTH_CLIENT_SECRET)) {
  const google = { clientId: env.GOOGLE_OAUTH_CLIENT_ID, clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET };
  creds.push({ id: 'lfGoogleSheets01', name: 'LeadFlow Google Sheets', type: 'googleSheetsOAuth2Api', data: { ...google } });
  creds.push({ id: 'lfGmailOAuth0001', name: 'LeadFlow Gmail', type: 'gmailOAuth2', data: { ...google } });
}

if (!creds.length) {
  console.log('No secrets found in .env — nothing to import. Create the credentials in the n8n UI instead (see docs/credentials.md).');
  process.exit(0);
}

const payload = JSON.stringify(creds.map((c) => ({ ...c, isManaged: false })));
const tmp = `/tmp/leadflow-creds-${Date.now()}.json`;
const sh = (args, input) => execFileSync('docker', args, { input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] }).toString();

try {
  // Pipe through stdin so the secret never appears in a command line or on the host disk.
  sh(['exec', '-i', CONTAINER, 'sh', '-c', `umask 077 && cat > ${tmp}`], payload);
  const out = sh(['exec', CONTAINER, 'n8n', 'import:credentials', `--input=${tmp}`]);
  console.log(out.trim());
  console.log(`Imported: ${creds.map((c) => c.name).join(', ')}`);
  if (creds.some((c) => c.type.endsWith('OAuth2Api') || c.type === 'gmailOAuth2')) {
    console.log('\nNEXT: open http://localhost:5678 → Credentials → "LeadFlow Google Sheets" and "LeadFlow Gmail" → click "Sign in with Google".');
  }
} finally {
  try { sh(['exec', CONTAINER, 'rm', '-f', tmp]); } catch { /* container may be gone */ }
}
