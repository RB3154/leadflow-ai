#!/usr/bin/env node
// =============================================================================
// Live end-to-end tests against the running Lead Intake webhook.
//
//   node tests/scripts/webhook-tests.mjs            # all cases (needs Google Sheets connected)
//   node tests/scripts/webhook-tests.mjs --offline  # only cases that never reach Google Sheets
//                                                   # (auth + validation), works without Google creds
//
// Env overrides: WEBHOOK_URL_FULL (default http://localhost:5678/webhook/leadflow/lead)
//                WEBHOOK_API_KEY  (default: read from .env)
// Every run uses fresh submission IDs, so it can be repeated safely.
// Results are printed and saved to tests/output/ (git-ignored: may contain live data).
// =============================================================================
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './harness.mjs';

const offline = process.argv.includes('--offline');
const envFile = join(ROOT, '.env');
const dotenv = existsSync(envFile)
  ? Object.fromEntries(readFileSync(envFile, 'utf8').split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]))
  : {};
const URL_ = process.env.WEBHOOK_URL_FULL || 'http://localhost:5678/webhook/leadflow/lead';
const KEY = process.env.WEBHOOK_API_KEY || dotenv.WEBHOOK_API_KEY;
if (!KEY) { console.error('No WEBHOOK_API_KEY found (env or .env).'); process.exit(2); }

const run = Date.now().toString(36);
const sid = (n) => `t-${run}-${n}`;
const base = JSON.parse(readFileSync(join(ROOT, 'sample-data', 'valid-lead.json'), 'utf8'));
const lead = (n, over = {}) => ({ ...base, submission_id: sid(n), email: `test.${run}@example.com`, ...over });

async function post(body, { key = KEY, contentType = 'application/json', raw } = {}) {
  const headers = { 'content-type': contentType };
  if (key !== null) headers['x-api-key'] = key;
  const started = Date.now();
  const res = await fetch(URL_, { method: 'POST', headers, body: raw ?? JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text: text.slice(0, 200), ms: Date.now() - started };
}

const cases = [
  // ---- never touch Google Sheets ----
  { id: 'SEC1', name: 'Missing API key is rejected', sheets: false,
    run: () => post(lead('sec1'), { key: null }), expect: (r) => r.status === 403 || r.status === 401 },
  { id: 'SEC2', name: 'Wrong API key is rejected', sheets: false,
    run: () => post(lead('sec2'), { key: 'wrong-key-wrong-key-wrong' }), expect: (r) => r.status === 403 || r.status === 401 },
  { id: 'TC02', name: 'Missing required field', sheets: false,
    run: () => { const { message, ...b } = lead('tc02'); return post(b); },
    expect: (r) => r.status === 400 && r.json?.success === false && r.json?.error === 'VALIDATION_ERROR' && /message/.test(r.json?.message) },
  { id: 'TC03', name: 'Invalid email', sheets: false,
    run: () => post(lead('tc03', { email: 'aarav-at-example' })),
    expect: (r) => r.status === 400 && r.json?.message === 'A valid email address is required.' },
  { id: 'TC04', name: 'Invalid phone number', sheets: false,
    run: () => post(lead('tc04', { phone: '12345' })), expect: (r) => r.status === 400 && /phone/.test(r.json?.message) },
  { id: 'TC19a', name: 'Field longer than allowed', sheets: false,
    run: () => post(lead('tc19a', { message: 'x'.repeat(2001) })), expect: (r) => r.status === 400 && /2000/.test(r.json?.message) },
  { id: 'TC19b', name: 'Body over 10,000 chars', sheets: false,
    run: () => post(lead('tc19b', { notes: 'y'.repeat(12000) })), expect: (r) => r.status === 413 && r.json?.error === 'PAYLOAD_TOO_LARGE' },
  // n8n's body parser rejects this before the workflow runs. n8n 2.47 answers 500
  // (logs "PayloadTooLargeError"), not 413 — see docs/limitations.md. We assert
  // the important part: the request is refused and never accepted.
  { id: 'TC19c', name: 'Body over N8N_PAYLOAD_SIZE_MAX (1 MB) is refused before the workflow', sheets: false,
    run: () => post(lead('tc19c', { notes: 'z'.repeat(1_200_000) })), expect: (r) => [400, 413, 500].includes(r.status) && r.json?.success !== true },
  { id: 'TYPE1', name: 'Non-JSON content type', sheets: false,
    run: () => post(null, { contentType: 'text/plain', raw: 'hello' }), expect: (r) => r.status === 415 || r.status === 400 },
  { id: 'TYPE2', name: 'JSON array instead of object', sheets: false,
    run: () => post([lead('type2')]), expect: (r) => r.status === 400 },
  { id: 'TYPE3', name: 'Source not in allowed list', sheets: false,
    run: () => post(lead('type3', { source: 'darkweb' })), expect: (r) => r.status === 400 && /source/.test(r.json?.message) },

  // ---- need Google Sheets connected ----
  { id: 'TC01', name: 'Valid new lead', sheets: true,
    run: () => post(lead('tc01')), expect: (r) => r.status === 202 && r.json?.success === true && r.json?.status === 'accepted' && r.json?.submission_id === sid('tc01') },
  { id: 'TC05', name: 'Duplicate submission ID', sheets: true,
    run: () => post(lead('tc01')), expect: (r) => r.status === 200 && r.json?.status === 'already_received' },
  { id: 'TC06', name: 'Returning customer, new enquiry (same email, new submission_id)', sheets: true,
    run: () => post(lead('tc06', { service_interest: 'WhatsApp chatbot', message: 'We also want a WhatsApp chatbot for customer FAQs next month.' })),
    expect: (r) => r.status === 202 && r.json?.status === 'accepted' },
  { id: 'TC10', name: 'Missing optional fields', sheets: true,
    run: () => post({ submission_id: sid('tc10'), full_name: 'Rohan Mehta', email: `rohan.${run}@example.net`, service_interest: 'AI chatbot', message: 'Can you tell me what an AI chatbot could do for us?' }),
    expect: (r) => r.status === 202 },
  { id: 'TC16', name: 'Duplicate webhook delivery (same payload x3 in parallel)', sheets: true,
    run: async () => { const b = lead('tc16'); const rs = await Promise.all([post(b), post(b), post(b)]); return { status: rs.map((r) => r.status).sort().join(','), all: rs }; },
    expect: (r) => r.status === '200,200,202' },
  { id: 'TC17', name: 'Special characters / unicode', sheets: true,
    run: () => post(lead('tc17', { full_name: "Zoë O'Brien-Smith", message: 'Need CRM <b>now</b> & "quotes" — नमस्ते 😀 for our team' })), expect: (r) => r.status === 202 },
  { id: 'TC18', name: 'Formula injection attempt is stored as text', sheets: true,
    run: () => post(lead('tc18', { full_name: '=HYPERLINK("http://evil.example","x")', company: '+SUM(A1:A9)' })), expect: (r) => r.status === 202 },
  { id: 'TC07', name: 'High-priority lead (for Telegram check)', sheets: true,
    run: () => post(lead('tc07', { email: `high.${run}@example.com`, message: 'We urgently need CRM automation for lead tracking and follow-ups this week, our deadline is Friday.' })), expect: (r) => r.status === 202 },
  { id: 'TC09', name: 'Low-priority lead', sheets: true,
    run: () => post({ submission_id: sid('tc09'), full_name: 'Vikram Singh', email: `low.${run}@example.in`, service_interest: 'Website redesign', message: 'Hi' }), expect: (r) => r.status === 202 },
];

const selected = cases.filter((c) => !offline || !c.sheets);
console.log(`Target: ${URL_}\nMode: ${offline ? 'offline (no Google Sheets)' : 'full'}  ·  run id ${run}\n`);
const results = [];
for (const c of selected) {
  let r; let pass = false; let note = '';
  try { r = await c.run(); pass = !!c.expect(r); } catch (e) { note = e.message; }
  const actual = r ? `HTTP ${r.status}${r.json ? ' ' + JSON.stringify(r.json).slice(0, 110) : r.text ? ' ' + r.text.slice(0, 60) : ''}` : `error: ${note}`;
  results.push({ ...c, pass, actual });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${c.id.padEnd(6)} ${c.name}\n        ${actual}`);
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} passed`);

mkdirSync(join(ROOT, 'tests', 'output'), { recursive: true });
const md = [`# Webhook test run ${new Date().toISOString()} (${offline ? 'offline' : 'full'})`, '', '| ID | Test | Actual | Result |', '|---|---|---|---|',
  ...results.map((r) => `| ${r.id} | ${r.name} | \`${r.actual.replace(/\|/g, '\\|')}\` | ${r.pass ? 'PASS' : 'FAIL'} |`), '', `${passed}/${results.length} passed`].join('\n');
writeFileSync(join(ROOT, 'tests', 'output', `webhook-${run}.md`), md + '\n');
process.exit(passed === results.length ? 0 : 1);
