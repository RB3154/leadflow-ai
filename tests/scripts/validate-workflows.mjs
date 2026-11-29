#!/usr/bin/env node
// Static checks on the repository — no Docker or credentials needed.
//   node tests/scripts/validate-workflows.mjs
// Exit code 0 = all checks passed.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './harness.mjs';

const problems = [];
const ok = [];
const check = (cond, msg) => (cond ? ok.push(msg) : problems.push(msg));

const TRIGGERS = new Set([
  'n8n-nodes-base.webhook', 'n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.scheduleTrigger',
  'n8n-nodes-base.errorTrigger', 'n8n-nodes-base.manualTrigger',
]);
const KNOWN_CREDENTIAL_IDS = new Set(['lfWebhookKey0001', 'lfGoogleSheets01', 'lfTelegramBot001', 'lfGmailOAuth0001']);
const SECRET_PATTERNS = [
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, 'Telegram bot token'],
  [/AIza[0-9A-Za-z_-]{35}/, 'Google API key'],
  [/GOCSPX-[A-Za-z0-9_-]{20,}/, 'Google OAuth client secret'],
  [/"(accessToken|clientSecret|password|apiKey|privateKey)"\s*:\s*"[^"]+"/i, 'credential field'],
  [/ya29\.[0-9A-Za-z_-]+/, 'Google access token'],
];

const dir = join(ROOT, 'workflows');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const workflows = files.map((f) => ({ file: f, raw: readFileSync(join(dir, f), 'utf8') }));
const ids = new Set();

for (const w of workflows) {
  let wf;
  try { wf = JSON.parse(w.raw); } catch (e) { problems.push(`${w.file}: invalid JSON (${e.message})`); continue; }
  w.wf = wf;
  ids.add(wf.id);
  check(wf.id && wf.name && Array.isArray(wf.nodes) && wf.connections, `${w.file}: has id, name, nodes, connections`);

  const names = wf.nodes.map((n) => n.name);
  check(new Set(names).size === names.length, `${w.file}: node names are unique`);
  const nodeIds = wf.nodes.map((n) => n.id);
  check(new Set(nodeIds).size === nodeIds.length, `${w.file}: node ids are unique`);

  const incoming = new Set();
  let badLinks = 0;
  for (const [from, { main }] of Object.entries(wf.connections)) {
    if (!names.includes(from)) badLinks++;
    for (const out of main) for (const link of out) { if (!names.includes(link.node)) badLinks++; incoming.add(link.node); }
  }
  check(badLinks === 0, `${w.file}: every connection points to an existing node`);

  const orphans = wf.nodes.filter((n) => n.type !== 'n8n-nodes-base.stickyNote' && !TRIGGERS.has(n.type) && !incoming.has(n.name));
  check(orphans.length === 0, `${w.file}: no disconnected nodes${orphans.length ? ' (' + orphans.map((n) => n.name).join(', ') + ')' : ''}`);
  const autoTriggers = wf.nodes.filter((n) => TRIGGERS.has(n.type) && n.type !== 'n8n-nodes-base.manualTrigger');
  check(autoTriggers.length === 1, `${w.file}: exactly one automatic trigger (plus optional manual "Run Now")`);

  const badCreds = wf.nodes.flatMap((n) => Object.values(n.credentials || {})).filter((c) => !KNOWN_CREDENTIAL_IDS.has(c.id));
  check(badCreds.length === 0, `${w.file}: credentials are references to the documented LeadFlow credential IDs only`);

  const leaks = SECRET_PATTERNS.filter(([re]) => re.test(w.raw)).map(([, label]) => label);
  check(leaks.length === 0, `${w.file}: no embedded secrets${leaks.length ? ' (found: ' + leaks.join(', ') + ')' : ''}`);

  check(!/localhost:11434|127\.0\.0\.1:11434/.test(w.raw), `${w.file}: Ollama URL is not hard-coded to localhost`);
  check(!/"model"\s*:\s*"[a-z0-9.:-]+"/i.test(w.raw), `${w.file}: model name is not hard-coded (uses $env.OLLAMA_MODEL)`);

  const sendsEmail = wf.nodes.some((n) => n.type === 'n8n-nodes-base.gmail' && n.parameters.resource !== 'draft');
  check(!sendsEmail, `${w.file}: Gmail is only used to create drafts (never sends)`);

  // n8n's default Markdown mode rejects messages with an odd number of "_" or "*".
  const unsafeTelegram = wf.nodes.filter((n) => n.type === 'n8n-nodes-base.telegram'
    && (n.parameters.additionalFields?.parse_mode !== 'HTML' || /\{\{(?![^}]*&amp;)[^}]*\}\}/.test(n.parameters.text)));
  check(unsafeTelegram.length === 0, `${w.file}: Telegram messages use HTML mode with escaped values${unsafeTelegram.length ? ' (' + unsafeTelegram.map((n) => n.name).join(', ') + ')' : ''}`);

  if (wf.id !== 'lfErrorHandler05') check(wf.settings?.errorWorkflow === 'lfErrorHandler05', `${w.file}: error workflow is set to 05 Error Handler`);

  for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
    try { new Function(`return (async () => {\n${n.parameters.jsCode}\n})`); ok.push(`${w.file}: Code node "${n.name}" parses`); }
    catch (e) { problems.push(`${w.file}: Code node "${n.name}" has a syntax error: ${e.message}`); }
  }
}

for (const w of workflows.filter((x) => x.wf)) {
  for (const n of w.wf.nodes.filter((x) => x.type === 'n8n-nodes-base.executeWorkflow')) {
    check(ids.has(n.parameters.workflowId.value), `${w.file}: "${n.name}" calls an existing workflow (${n.parameters.workflowId.value})`);
  }
}

// Repository hygiene
const compose = readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8');
const images = [...compose.matchAll(/image:\s*(\S+)/g)].map((m) => m[1]);
check(images.length >= 2 && images.every((i) => /:\d+\.\d+\.\d+$/.test(i)), `docker-compose.yml: images pinned to exact versions (${images.join(', ')})`);
check(/127\.0\.0\.1:\$\{N8N_PORT/.test(compose), 'docker-compose.yml: n8n is bound to 127.0.0.1 only');
check(!/^\s*-\s*"?\d+:11434/m.test(compose), 'docker-compose.yml: Ollama port is not published');
const gitignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
check(/^\.env$/m.test(gitignore), '.gitignore: .env is ignored');
check(existsSync(join(ROOT, '.env.example')), '.env.example exists');
const scoring = JSON.parse(readFileSync(join(ROOT, 'config', 'scoring-rules.json'), 'utf8'));
check(scoring.rules.every((r) => r.id && r.field && typeof r.points === 'number'), 'config/scoring-rules.json: every rule has id, field and numeric points');

for (const m of ok) console.log(`  ok   ${m}`);
for (const m of problems) console.log(`  FAIL ${m}`);
console.log(`\n${ok.length} passed, ${problems.length} failed`);
process.exit(problems.length ? 1 : 0);
