#!/usr/bin/env node
// =============================================================================
// Generates the importable n8n workflow files in ./workflows from:
//   - the node/connection definitions below
//   - the Code-node sources in ./src/code-nodes/*.js
//
// Why a generator? Code nodes are stored inside workflow JSON as one escaped
// string, which is painful to edit and review. Keeping them as real .js files
// lets us lint, diff and unit-test them; this script stitches them back in.
//
// Usage:  node scripts/build-workflows.mjs
//
// If you prefer editing in the n8n UI: edit, export (Download), and overwrite
// the file in ./workflows. Just remember to copy Code-node changes back into
// ./src/code-nodes so tests keep matching.
// =============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const code = (name) => readFileSync(join(ROOT, 'src', 'code-nodes', `${name}.js`), 'utf8');

// ---------------------------------------------------------------------------
// Fixed IDs so workflows can reference each other right after import.
// ---------------------------------------------------------------------------
export const WF = {
  intake: 'lfIntake00000001',
  processing: 'lfProcessing0002',
  notify: 'lfNotifyDraft003',
  report: 'lfDailyReport004',
  error: 'lfErrorHandler05',
  recovery: 'lfRecovery000006',
};

// Credential *references* only (id + display name). No secrets live here.
// scripts/setup-credentials.mjs creates credentials with these exact IDs.
const CRED = {
  webhook: { httpHeaderAuth: { id: 'lfWebhookKey0001', name: 'LeadFlow Webhook API Key' } },
  sheets: { googleSheetsOAuth2Api: { id: 'lfGoogleSheets01', name: 'LeadFlow Google Sheets' } },
  telegram: { telegramApi: { id: 'lfTelegramBot001', name: 'LeadFlow Telegram Bot' } },
  gmail: { gmailOAuth2: { id: 'lfGmailOAuth0001', name: 'LeadFlow Gmail' } },
};

export const COLUMNS = {
  Leads: [
    'lead_id', 'submission_id', 'received_at', 'full_name', 'email', 'phone', 'company',
    'service_interest', 'budget_range', 'source', 'message', 'ai_category', 'ai_summary',
    'urgency', 'business_fit', 'lead_score', 'priority', 'recommended_action', 'lead_status',
    'assigned_to', 'follow_up_status', 'updated_at',
    // extra operational columns
    'client_submitted_at', 'is_returning_customer', 'processing_status', 'ai_source', 'ai_intent',
    'scoring_reasons', 'notification_status', 'draft_status', 'attempts', 'next_retry_at',
  ],
  Processing_Log: [
    'event_id', 'submission_id', 'workflow_name', 'event_type', 'event_status', 'timestamp',
    'error_code', 'error_summary', 'execution_id',
  ],
  Daily_Reports: [
    'report_date', 'total_leads', 'high_priority', 'medium_priority', 'low_priority',
    'duplicates', 'failed_processing', 'follow_ups_pending', 'generated_at',
  ],
};

// ---------------------------------------------------------------------------
// Small helpers so each workflow reads like a list of steps.
// ---------------------------------------------------------------------------
let uid = 0;
const id = (prefix) => `${prefix}-${String(++uid).padStart(4, '0')}-0000-4000-8000-${String(uid).padStart(12, '0')}`;

function node(name, type, typeVersion, position, parameters = {}, extra = {}) {
  return { parameters, id: id('a1b2c3d4'), name, type, typeVersion, position, ...extra };
}

const RETRY = (tries = 3, wait = 3000) => ({ retryOnFail: true, maxTries: tries, waitBetweenTries: wait });
// Processing_Log writes are best-effort (a missing log row must never fail a lead), but a
// Google per-minute quota hit (429) clears within seconds, so retry before giving up.
const LOG_RETRY = RETRY(4, 5000);

function sticky(content, position, width = 360, height = 220, color = 7) {
  return node(`Note ${++uid}`, 'n8n-nodes-base.stickyNote', 1, position, { content, width, height, color });
}

function codeNode(name, file, position, extra = {}) {
  return node(name, 'n8n-nodes-base.code', 2, position, { jsCode: code(file) }, extra);
}

// IF / Switch condition builders (IF v2.2 format)
const cond = (leftValue, operator, rightValue = '') => ({ id: id('c0ffee00'), leftValue, rightValue, operator });
const OP = {
  isTrue: { type: 'boolean', operation: 'true', singleValue: true },
  equals: { type: 'string', operation: 'equals' },
  notEquals: { type: 'string', operation: 'notEquals' },
  notEmpty: { type: 'string', operation: 'notEmpty', singleValue: true },
};
const conditions = (list, combinator = 'and') => ({
  options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
  conditions: list,
  combinator,
});
function ifNode(name, position, list, combinator = 'and') {
  return node(name, 'n8n-nodes-base.if', 2.2, position, { conditions: conditions(list, combinator), looseTypeValidation: true, options: {} });
}

function setNode(name, position, fields, extra = {}) {
  return node(name, 'n8n-nodes-base.set', 3.4, position, {
    assignments: {
      assignments: Object.entries(fields).map(([k, v]) => ({
        id: id('5e7f1e1d'), name: k, value: v, type: typeof v === 'number' ? 'number' : 'string',
      })),
    },
    options: {},
  }, extra);
}
function setRaw(name, position, expression, extra = {}) {
  return node(name, 'n8n-nodes-base.set', 3.4, position, { mode: 'raw', jsonOutput: expression, options: {} }, extra);
}

// Google Sheets helpers (node v4.6)
const doc = () => ({ __rl: true, mode: 'id', value: '={{ $env.GOOGLE_SHEET_ID }}' });
const tab = (name) => ({ __rl: true, mode: 'name', value: name });
const schemaFor = (tabName, matching = []) => COLUMNS[tabName].map((c) => ({
  id: c, displayName: c, required: false, defaultMatch: false, display: true,
  type: 'string', canBeUsedToMatch: true, removed: false, ...(matching.includes(c) ? {} : {}),
}));

function sheetsRead(name, position, tabName, filters = null, extra = {}) {
  const parameters = { documentId: doc(), sheetName: tab(tabName), options: {} };
  if (filters) {
    parameters.filtersUI = { values: filters.map(([lookupColumn, lookupValue]) => ({ lookupColumn, lookupValue })) };
    if (filters.length > 1) parameters.combineFilters = 'OR';
    parameters.options = { returnFirstMatch: true };
  }
  return node(name, 'n8n-nodes-base.googleSheets', 4.6, position, parameters, {
    alwaysOutputData: true, credentials: CRED.sheets, ...extra,
  });
}
function sheetsWrite(name, position, operation, tabName, mapping, matching = [], extra = {}) {
  const columns = {
    mappingMode: 'defineBelow',
    value: mapping,
    matchingColumns: matching,
    schema: schemaFor(tabName).filter((s) => s.id in mapping),
    attemptToConvertTypes: false,
    convertFieldsToString: false,
  };
  // useAppend ("Minimise API Calls"): Google appends the row server-side. Without it n8n counts
  // rows and then writes to row N+1, so two leads arriving at the same moment both pick the same
  // row and one silently overwrites the other (seen live: a Processing_Log row was lost in TC16).
  const options = { cellFormat: 'RAW', ...(operation === 'append' ? { useAppend: true } : {}) };
  const parameters = { operation, documentId: doc(), sheetName: tab(tabName), columns, options };
  return node(name, 'n8n-nodes-base.googleSheets', 4.6, position, parameters, { credentials: CRED.sheets, ...extra });
}

// Processing_Log row
const logRow = (submissionExpr, workflowName, eventType, statusExpr, errorCodeExpr = '', summaryExpr = '') => ({
  event_id: `={{ 'EV-' + $execution.id + '-${eventType}' }}`,
  submission_id: submissionExpr,
  workflow_name: workflowName,
  event_type: eventType,
  event_status: statusExpr,
  timestamp: '={{ $now.toISO() }}',
  error_code: errorCodeExpr,
  error_summary: summaryExpr,
  execution_id: '={{ $execution.id }}',
});

function respond(name, position, codeExpr, bodyExpr) {
  return node(name, 'n8n-nodes-base.respondToWebhook', 1.1, position, {
    respondWith: 'json', responseBody: bodyExpr, options: { responseCode: codeExpr },
  });
}
function stopError(name, position, messageExpr) {
  return node(name, 'n8n-nodes-base.stopAndError', 1, position, { errorMessage: messageExpr });
}
function execWorkflow(name, position, workflowId, wait, extra = {}, mode = 'once') {
  return node(name, 'n8n-nodes-base.executeWorkflow', 1.2, position, {
    workflowId: { __rl: true, mode: 'id', value: workflowId },
    workflowInputs: { mappingMode: 'defineBelow', value: {}, matchingColumns: [], schema: [], attemptToConvertTypes: false, convertFieldsToString: true },
    mode,
    options: { waitForSubWorkflow: wait },
  }, extra);
}
function subTrigger(name, position) {
  return node(name, 'n8n-nodes-base.executeWorkflowTrigger', 1.1, position, { inputSource: 'passthrough' });
}
// Without a parse mode, n8n's Telegram node sends Markdown, where "_" and "*" are
// formatting marks: an odd number of them (e.g. SHEETS_UNAVAILABLE, or a lead
// summary containing "my_shop") makes Telegram reject the whole message. HTML mode
// only treats <, > and & as special, so every {{ … }} value is escaped for those.
const htmlEscapeExpr = (textExpr) => textExpr.replace(/\{\{([\s\S]*?)\}\}/g, (_, inner) =>
  `{{ String((${inner.trim()}) ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }}`);
function telegram(name, position, chatExpr, textExpr, extra = {}) {
  return node(name, 'n8n-nodes-base.telegram', 1.2, position, {
    chatId: chatExpr, text: htmlEscapeExpr(textExpr), additionalFields: { appendAttribution: false, parse_mode: 'HTML' },
  }, { credentials: CRED.telegram, ...extra });
}
function ollamaCall(name, position, extra = {}) {
  return node(name, 'n8n-nodes-base.httpRequest', 4.2, position, {
    method: 'POST',
    url: '={{ $env.OLLAMA_BASE_URL }}/api/chat',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify($json.ollama_request) }}',
    options: { timeout: '={{ Number($env.OLLAMA_TIMEOUT_SECONDS || 90) * 1000 }}' },
  }, extra);
}

// Connections
function wire(pairs) {
  const connections = {};
  for (const [from, to, output = 0] of pairs) {
    connections[from] ??= { main: [] };
    while (connections[from].main.length <= output) connections[from].main.push([]);
    connections[from].main[output].push({ node: to, type: 'main', index: 0 });
  }
  return connections;
}

function workflow(wfId, name, nodes, pairs, { errorWorkflow = true, tags = [] } = {}) {
  return {
    id: wfId,
    name,
    nodes,
    connections: wire(pairs),
    active: false,
    settings: {
      executionOrder: 'v1',
      saveManualExecutions: true,
      callerPolicy: 'workflowsFromSameOwner',
      ...(errorWorkflow ? { errorWorkflow: WF.error } : {}),
    },
    pinData: {},
    meta: { templateCredsSetupCompleted: false },
    tags: [],
  };
}

const LEAD = "$('Validate & Normalize Lead').first().json.lead";

// =============================================================================
// 01 — Lead Intake & Validation
// =============================================================================
function wf01() {
  uid = 100;
  const nodes = [
    sticky('## 01 · Lead Intake\nReceives a lead, authenticates it (X-API-Key header), validates & normalises it, checks for duplicates, **saves it to Google Sheets first**, and only then replies `202 accepted`.\n\nAI scoring and notifications run afterwards in workflow 02, so the caller gets a fast answer.', [-80, -360], 520, 220, 4),
    sticky('### Why reply only after saving?\nA `success` reply means "we have your lead". If Google Sheets is down we answer **503** instead, so the sender can retry. Retrying is safe: the same `submission_id` is never stored twice.', [1280, -360], 420, 200, 6),
    node('Lead Webhook', 'n8n-nodes-base.webhook', 2.1, [0, 0], {
      httpMethod: 'POST', path: 'leadflow/lead', authentication: 'headerAuth', responseMode: 'responseNode', options: {},
    }, { webhookId: '6f1c2b7e-4d0a-4b8e-9a51-1e0c5d3f7a01', credentials: CRED.webhook }),
    codeNode('Validate & Normalize Lead', 'validate-normalize', [220, 0]),
    ifNode('Is Valid?', [440, 0], [cond('={{ $json.valid }}', OP.isTrue)]),
    respond('Respond: Validation Error', [660, 220], '={{ $json.http_status }}',
      '={{ { success: false, error: $json.error, message: $json.message } }}'),
    sheetsRead('Find Existing Submission', [660, -20], 'Leads', [['submission_id', `={{ ${LEAD}.submission_id }}`]],
      { ...RETRY(3, 2000), onError: 'continueErrorOutput' }),
    ifNode('Already Received?', [880, -40], [cond('={{ $json.submission_id }}', OP.notEmpty)]),
    sheetsWrite('Log Duplicate', [1100, -200], 'append', 'Processing_Log',
      logRow(`={{ ${LEAD}.submission_id }}`, '01 Lead Intake', 'duplicate_submission', 'ignored'),
      [], { ...LOG_RETRY, onError: 'continueRegularOutput' }),
    respond('Respond: Already Received', [1320, -200], 200,
      `={{ { success: true, submission_id: ${LEAD}.submission_id, status: 'already_received' } }}`),
    sheetsRead('Find Returning Customer', [1100, 20], 'Leads', [
      ['email', `={{ ${LEAD}.email }}`],
      ['phone', `={{ ${LEAD}.phone || '__no_phone__' }}`],
    ], { ...RETRY(3, 2000), onError: 'continueErrorOutput' }),
    sheetsWrite('Save New Lead', [1320, 20], 'append', 'Leads', {
      lead_id: `={{ ${LEAD}.lead_id }}`,
      submission_id: `={{ ${LEAD}.submission_id }}`,
      received_at: `={{ ${LEAD}.received_at }}`,
      client_submitted_at: `={{ ${LEAD}.client_submitted_at }}`,
      full_name: `={{ ${LEAD}.full_name }}`,
      email: `={{ ${LEAD}.email }}`,
      phone: `={{ ${LEAD}.phone }}`,
      company: `={{ ${LEAD}.company }}`,
      service_interest: `={{ ${LEAD}.service_interest }}`,
      budget_range: `={{ ${LEAD}.budget_range }}`,
      source: `={{ ${LEAD}.source }}`,
      message: `={{ ${LEAD}.message }}`,
      is_returning_customer: "={{ $('Find Returning Customer').first().json.submission_id ? 'yes' : 'no' }}",
      lead_status: 'new',
      assigned_to: "={{ $env.DEFAULT_ASSIGNEE || 'sales-team' }}",
      follow_up_status: 'pending',
      processing_status: 'received',
      notification_status: 'pending',
      draft_status: 'pending',
      attempts: '0',
      updated_at: `={{ ${LEAD}.received_at }}`,
    }, [], { ...RETRY(3, 2000), onError: 'continueErrorOutput' }),
    respond('Respond: Accepted', [1540, 0], 202,
      `={{ { success: true, submission_id: ${LEAD}.submission_id, status: 'accepted' } }}`),
    sheetsWrite('Log Lead Accepted', [1760, 0], 'append', 'Processing_Log',
      logRow(`={{ ${LEAD}.submission_id }}`, '01 Lead Intake', 'lead_accepted', 'success', '',
        "={{ $('Find Returning Customer').first().json.submission_id ? 'returning customer' : 'new contact' }}"),
      [], { ...LOG_RETRY, onError: 'continueRegularOutput' }),
    setRaw('Lead for Processing', [1980, 0],
      `={{ JSON.stringify(Object.assign({}, ${LEAD}, { is_returning_customer: $('Find Returning Customer').first().json.submission_id ? 'yes' : 'no', lead_status: 'new', notification_status: 'pending', draft_status: 'pending', attempts: 0 })) }}`),
    execWorkflow('Start Lead Processing', [2200, 0], WF.processing, false),
    respond('Respond: Service Unavailable', [1540, 300], 503,
      "={{ { success: false, error: 'SERVICE_UNAVAILABLE', message: 'The lead could not be saved right now. Please retry later.' } }}"),
    stopError('Stop: Sheets Unavailable', [1760, 300],
      `={{ 'SHEETS_UNAVAILABLE submission_id=' + ${LEAD}.submission_id + ' — lead was NOT stored; client received 503' }}`),
  ];
  const pairs = [
    ['Lead Webhook', 'Validate & Normalize Lead'],
    ['Validate & Normalize Lead', 'Is Valid?'],
    ['Is Valid?', 'Find Existing Submission', 0],
    ['Is Valid?', 'Respond: Validation Error', 1],
    ['Find Existing Submission', 'Already Received?', 0],
    ['Find Existing Submission', 'Respond: Service Unavailable', 1],
    ['Already Received?', 'Log Duplicate', 0],
    ['Already Received?', 'Find Returning Customer', 1],
    ['Log Duplicate', 'Respond: Already Received'],
    ['Find Returning Customer', 'Save New Lead', 0],
    ['Find Returning Customer', 'Respond: Service Unavailable', 1],
    ['Save New Lead', 'Respond: Accepted', 0],
    ['Save New Lead', 'Respond: Service Unavailable', 1],
    ['Respond: Accepted', 'Log Lead Accepted'],
    ['Log Lead Accepted', 'Lead for Processing'],
    ['Lead for Processing', 'Start Lead Processing'],
    ['Respond: Service Unavailable', 'Stop: Sheets Unavailable'],
  ];
  return workflow(WF.intake, 'LeadFlow 01 · Lead Intake', nodes, pairs);
}

// =============================================================================
// 02 — AI Qualification + Deterministic Scoring + CRM update
// =============================================================================
function wf02() {
  uid = 200;
  const nodes = [
    sticky('## 02 · Lead Processing\n1. Load scoring rules from `config/scoring-rules.json`\n2. Ask the local Ollama model to **classify** the lead (JSON schema enforced)\n3. **Validate** the answer — anything malformed goes to the rule-based fallback\n4. **Score** with fixed rules (the AI never invents the score)\n5. Update the lead row and hand over to notifications', [-80, -380], 520, 240, 4),
    sticky('### Fallback path\nOllama down, timed out, wrong JSON, or `AI_MODE=rules` → keyword classifier. The lead is **never rejected** because of the AI; `ai_source` records which path was used.', [700, 300], 420, 160, 6),
    subTrigger('Lead Input', [0, 0]),
    node('Load Scoring Rules', 'n8n-nodes-base.readWriteFile', 1, [220, 0], {
      operation: 'read', fileSelector: '/data/config/scoring-rules.json', options: {},
    }),
    node('Parse Scoring Rules', 'n8n-nodes-base.extractFromFile', 1, [440, 0], {
      operation: 'fromJson', destinationKey: 'data', options: {},
    }),
    ifNode('Use Ollama?', [660, 0], [cond("={{ $env.AI_MODE || 'ollama' }}", OP.notEquals, 'rules')]),
    codeNode('Build AI Prompt', 'build-ai-prompt', [880, -100]),
    ollamaCall('Ask Ollama to Classify', [1100, -100], { ...RETRY(3, 5000), onError: 'continueErrorOutput' }),
    codeNode('Validate AI Output', 'validate-ai-output', [1320, -160]),
    ifNode('AI Output Valid?', [1540, -160], [cond('={{ $json.ai_valid }}', OP.isTrue)]),
    codeNode('Rule-Based Fallback Classifier', 'fallback-classifier', [1540, 120]),
    codeNode('Calculate Lead Score', 'score-lead', [1760, 0]),
    node('Save Qualification', 'n8n-nodes-base.googleSheets', 4.6, [1980, 0], {
      operation: 'update', documentId: doc(), sheetName: tab('Leads'),
      columns: {
        mappingMode: 'autoMapInputData', value: {}, matchingColumns: ['submission_id'],
        schema: schemaFor('Leads'), attemptToConvertTypes: false, convertFieldsToString: false,
      },
      options: { cellFormat: 'RAW' },
    }, { credentials: CRED.sheets, ...RETRY(3, 3000), onError: 'continueErrorOutput' }),
    sheetsWrite('Log Qualification', [2200, -100], 'append', 'Processing_Log',
      logRow("={{ $('Calculate Lead Score').first().json.submission_id }}", '02 Lead Processing', 'lead_qualified',
        "={{ $('Calculate Lead Score').first().json.ai_source === 'ollama' ? 'success' : 'success_fallback' }}",
        "={{ $('Calculate Lead Score').first().json.ai_source.startsWith('fallback:OLLAMA') ? 'OLLAMA_UNAVAILABLE' : $('Calculate Lead Score').first().json.ai_source.startsWith('fallback:INVALID') ? 'AI_OUTPUT_INVALID' : '' }}",
        "={{ 'score ' + $('Calculate Lead Score').first().json.lead_score + ' (' + $('Calculate Lead Score').first().json.priority + '), via ' + $('Calculate Lead Score').first().json.ai_source }}"),
      [], { ...LOG_RETRY, onError: 'continueRegularOutput' }),
    setRaw('Lead for Notifications', [2420, -100],
      "={{ JSON.stringify(Object.assign({}, $('Lead Input').first().json, $('Calculate Lead Score').first().json)) }}"),
    execWorkflow('Start Notifications & Draft', [2640, -100], WF.notify, true),
    stopError('Stop: Could Not Save Qualification', [2200, 160],
      "={{ 'SHEETS_UNAVAILABLE submission_id=' + $('Lead Input').first().json.submission_id + ' — qualification not saved; recovery sweep will retry' }}"),
  ];
  const pairs = [
    ['Lead Input', 'Load Scoring Rules'],
    ['Load Scoring Rules', 'Parse Scoring Rules'],
    ['Parse Scoring Rules', 'Use Ollama?'],
    ['Use Ollama?', 'Build AI Prompt', 0],
    ['Use Ollama?', 'Rule-Based Fallback Classifier', 1],
    ['Build AI Prompt', 'Ask Ollama to Classify'],
    ['Ask Ollama to Classify', 'Validate AI Output', 0],
    ['Ask Ollama to Classify', 'Rule-Based Fallback Classifier', 1],
    ['Validate AI Output', 'AI Output Valid?'],
    ['AI Output Valid?', 'Calculate Lead Score', 0],
    ['AI Output Valid?', 'Rule-Based Fallback Classifier', 1],
    ['Rule-Based Fallback Classifier', 'Calculate Lead Score'],
    ['Calculate Lead Score', 'Save Qualification'],
    ['Save Qualification', 'Log Qualification', 0],
    ['Save Qualification', 'Stop: Could Not Save Qualification', 1],
    ['Log Qualification', 'Lead for Notifications'],
    ['Lead for Notifications', 'Start Notifications & Draft'],
  ];
  return workflow(WF.processing, 'LeadFlow 02 · Lead Processing (AI + Scoring)', nodes, pairs);
}

// =============================================================================
// 03 — Telegram notification + Gmail draft
// =============================================================================
const TELEGRAM_LEAD_TEXT = [
  "={{ 'NEW ' + $json.priority.toUpperCase() + '-PRIORITY LEAD' }}",
  '',
  "Name: {{ String($json.full_name).replace(/^'/, '') }}",
  "Company: {{ String($json.company || '—').replace(/^'/, '') }}",
  "Service: {{ String($json.service_interest).replace(/^'/, '') }}",
  "Priority: {{ $json.priority.charAt(0).toUpperCase() + $json.priority.slice(1) }}",
  'Lead Score: {{ $json.lead_score }}/100',
  "{{ $json.is_returning_customer === 'yes' ? 'Returning customer: yes' : '' }}",
  'Summary:',
  "{{ String($json.ai_summary).replace(/^'/, '') }}",
  '',
  'Recommended Action:',
  '{{ $json.recommended_action }}',
  '',
  'Lead ID: {{ $json.lead_id }}',
].join('\n');

function wf03() {
  uid = 300;
  const L = "$('Lead Input').first().json";
  const nodes = [
    sticky('## 03 · Notifications & Draft\n- **High / Medium** priority → Telegram message to the sales chat\n- **Low** priority → no ping; listed in the daily report\n- Every lead → a Gmail **draft** follow-up (never sent automatically)\n\nA failure here never deletes or changes the stored lead. Failed steps are marked `failed` and the recovery sweep retries them.', [-80, -400], 540, 240, 4),
    sticky('### No duplicate pings\nThe Telegram step is skipped when `notification_status` is already `sent`, and the draft step is skipped when `draft_status` is already `created`. Status is saved right after each step.', [1300, -400], 420, 170, 6),
    subTrigger('Lead Input', [0, 0]),
    ifNode('Should Notify?', [220, 0], [
      cond("={{ ['high', 'medium'].includes($json.priority) }}", OP.isTrue),
      cond('={{ $json.notification_status }}', OP.notEquals, 'sent'),
    ]),
    telegram('Send Telegram Alert', [440, -120], '={{ $env.TELEGRAM_SALES_CHAT_ID }}', TELEGRAM_LEAD_TEXT,
      { ...RETRY(3, 3000), onError: 'continueErrorOutput' }),
    setNode('Mark Notification Sent', [660, -220], { notification_status: 'sent' }),
    setNode('Mark Notification Failed', [660, -60], { notification_status: 'failed', error_message: '={{ $json.error ? ($json.error.message || String($json.error)) : "unknown" }}' }),
    setNode('Mark Notification Skipped', [660, 120], { notification_status: `={{ ${L}.notification_status === 'sent' ? 'sent' : 'skipped_low_priority' }}` }),
    sheetsWrite('Save Notification Status', [880, 0], 'update', 'Leads', {
      submission_id: `={{ ${L}.submission_id }}`,
      notification_status: '={{ $json.notification_status }}',
      updated_at: '={{ $now.toISO() }}',
    }, ['submission_id'], { ...RETRY(3, 3000), onError: 'continueRegularOutput' }),
    ifNode('Needs Draft?', [1100, 0], [cond(`={{ ${L}.draft_status }}`, OP.notEquals, 'created')]),
    codeNode('Build Draft Prompt', 'build-draft-prompt', [1320, -120]),
    ifNode('Use Ollama for Draft?', [1540, -120], [cond("={{ $env.AI_MODE || 'ollama' }}", OP.notEquals, 'rules')]),
    ollamaCall('Ask Ollama for Draft', [1760, -200], { ...RETRY(2, 5000), onError: 'continueRegularOutput' }),
    codeNode('Prepare Email Draft', 'prepare-email-draft', [1980, -120]),
    node('Create Gmail Draft', 'n8n-nodes-base.gmail', 2.1, [2200, -120], {
      resource: 'draft', operation: 'create',
      subject: '={{ $json.email_subject }}', emailType: 'text', message: '={{ $json.email_body }}',
      options: { sendTo: '={{ $json.email_to }}' },
    }, { credentials: CRED.gmail, ...RETRY(3, 3000), onError: 'continueErrorOutput' }),
    setNode('Mark Draft Created', [2420, -220], { draft_status: 'created', follow_up_status: 'draft_ready' }),
    setNode('Mark Draft Failed', [2420, -60], { draft_status: 'failed', follow_up_status: 'pending', error_message: '={{ $json.error ? ($json.error.message || String($json.error)) : "unknown" }}' }),
    setNode('Draft Already Exists', [2420, 120], { draft_status: 'created', follow_up_status: `={{ ${L}.follow_up_status || 'draft_ready' }}` }),
    sheetsWrite('Save Final Status', [2640, 0], 'update', 'Leads', {
      submission_id: `={{ ${L}.submission_id }}`,
      draft_status: '={{ $json.draft_status }}',
      follow_up_status: '={{ $json.follow_up_status }}',
      processing_status: "={{ ($('Save Notification Status').first().json.notification_status === 'failed' || $json.draft_status === 'failed') ? 'partial' : 'completed' }}",
      // A finished lead has nothing left to retry, so clear the sweep's backoff timestamp.
      next_retry_at: `={{ ($('Save Notification Status').first().json.notification_status === 'failed' || $json.draft_status === 'failed') ? (${L}.next_retry_at || '') : '' }}`,
      updated_at: '={{ $now.toISO() }}',
    }, ['submission_id'], { ...RETRY(3, 3000), onError: 'continueErrorOutput' }),
    sheetsWrite('Log Notification Result', [2860, -100], 'append', 'Processing_Log',
      logRow(`={{ ${L}.submission_id }}`, '03 Notifications & Draft', 'notifications',
        "={{ $('Save Final Status').first().json.processing_status === 'partial' ? 'failed' : 'success' }}",
        "={{ [$('Save Notification Status').first().json.notification_status === 'failed' ? 'TELEGRAM_UNAVAILABLE' : '', $('Save Final Status').first().json.draft_status === 'failed' ? 'GMAIL_UNAVAILABLE' : ''].filter(Boolean).join(',') }}",
        "={{ 'telegram=' + $('Save Notification Status').first().json.notification_status + ', draft=' + $('Save Final Status').first().json.draft_status }}"),
      [], { ...LOG_RETRY, onError: 'continueRegularOutput' }),
    ifNode('Anything Failed?', [3080, -100], [cond("={{ $('Save Final Status').first().json.processing_status }}", OP.equals, 'partial')]),
    telegram('Alert Ops: Partial Failure', [3300, -180], '={{ $env.TELEGRAM_OPS_CHAT_ID }}',
      `={{ '⚠️ LEADFLOW: lead ' + ${L}.lead_id + ' saved, but ' + ($('Save Final Status').first().json.draft_status === 'failed' ? 'Gmail draft' : 'Telegram notification') + ' failed. The recovery sweep will retry automatically.' }}`,
      { onError: 'continueRegularOutput' }),
    stopError('Stop: Could Not Save Status', [2860, 160],
      `={{ 'SHEETS_UNAVAILABLE submission_id=' + ${L}.submission_id + ' — final status not saved; recovery sweep will retry' }}`),
  ];
  const pairs = [
    ['Lead Input', 'Should Notify?'],
    ['Should Notify?', 'Send Telegram Alert', 0],
    ['Should Notify?', 'Mark Notification Skipped', 1],
    ['Send Telegram Alert', 'Mark Notification Sent', 0],
    ['Send Telegram Alert', 'Mark Notification Failed', 1],
    ['Mark Notification Sent', 'Save Notification Status'],
    ['Mark Notification Failed', 'Save Notification Status'],
    ['Mark Notification Skipped', 'Save Notification Status'],
    ['Save Notification Status', 'Needs Draft?'],
    ['Needs Draft?', 'Build Draft Prompt', 0],
    ['Needs Draft?', 'Draft Already Exists', 1],
    ['Build Draft Prompt', 'Use Ollama for Draft?'],
    ['Use Ollama for Draft?', 'Ask Ollama for Draft', 0],
    ['Use Ollama for Draft?', 'Prepare Email Draft', 1],
    ['Ask Ollama for Draft', 'Prepare Email Draft'],
    ['Prepare Email Draft', 'Create Gmail Draft'],
    ['Create Gmail Draft', 'Mark Draft Created', 0],
    ['Create Gmail Draft', 'Mark Draft Failed', 1],
    ['Mark Draft Created', 'Save Final Status'],
    ['Mark Draft Failed', 'Save Final Status'],
    ['Draft Already Exists', 'Save Final Status'],
    ['Save Final Status', 'Log Notification Result', 0],
    ['Save Final Status', 'Stop: Could Not Save Status', 1],
    ['Log Notification Result', 'Anything Failed?'],
    ['Anything Failed?', 'Alert Ops: Partial Failure', 0],
  ];
  return workflow(WF.notify, 'LeadFlow 03 · Notifications & Gmail Draft', nodes, pairs);
}

// =============================================================================
// 04 — Daily report
// =============================================================================
function wf04() {
  uid = 400;
  const nodes = [
    sticky('## 04 · Daily Report\nRuns every day (cron in `DAILY_REPORT_CRON`, default 19:00 in `GENERIC_TIMEZONE`).\nCounts today\'s leads by priority, duplicates, failures and pending follow-ups — **all numbers are calculated, none come from AI** — saves them to `Daily_Reports` and sends a Telegram summary.\n\nRe-running on the same day updates that day\'s row instead of adding a new one.', [-80, -380], 540, 240, 4),
    node('Every Day', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 0], {
      rule: { interval: [{ field: 'cronExpression', expression: "={{ $env.DAILY_REPORT_CRON || '0 19 * * *' }}" }] },
    }),
    node('Run Report Now', 'n8n-nodes-base.manualTrigger', 1, [0, 200], {}),
    sheetsRead('Read Leads', [220, 0], 'Leads', null, { ...RETRY(3, 5000) }),
    sheetsRead('Read Processing Log', [440, 0], 'Processing_Log', null, { ...RETRY(3, 5000), executeOnce: true }),
    codeNode('Calculate Daily Metrics', 'daily-report', [660, 0]),
    sheetsWrite('Save Daily Report', [880, 0], 'appendOrUpdate', 'Daily_Reports',
      Object.fromEntries(COLUMNS.Daily_Reports.map((c) => [c, `={{ $json.${c} }}`])),
      ['report_date'], { ...RETRY(3, 5000), onError: 'continueRegularOutput' }),
    telegram('Send Daily Summary', [1100, 0], '={{ $env.TELEGRAM_SALES_CHAT_ID }}',
      "={{ $('Calculate Daily Metrics').first().json.telegram_text }}", { ...RETRY(3, 5000), onError: 'continueRegularOutput' }),
  ];
  const pairs = [
    ['Every Day', 'Read Leads'],
    ['Run Report Now', 'Read Leads'],
    ['Read Leads', 'Read Processing Log'],
    ['Read Processing Log', 'Calculate Daily Metrics'],
    ['Calculate Daily Metrics', 'Save Daily Report'],
    ['Save Daily Report', 'Send Daily Summary'],
  ];
  return workflow(WF.report, 'LeadFlow 04 · Daily Report', nodes, pairs);
}

// =============================================================================
// 05 — Central error handler
// =============================================================================
function wf05() {
  uid = 500;
  const nodes = [
    sticky('## 05 · Error Handler\nEvery LeadFlow workflow points here (Settings → Error workflow).\nWhen any of them fails: categorise the error, write a **PII-free** entry to `Processing_Log`, and alert the ops Telegram chat.\n\nTransient errors (timeouts, 5xx, rate limits) are retried by workflow 06; validation errors are not.', [-80, -360], 540, 220, 4),
    node('On Workflow Error', 'n8n-nodes-base.errorTrigger', 1, [0, 0], {}),
    codeNode('Categorize Error', 'categorize-error', [220, 0]),
    sheetsWrite('Write Error Log', [440, 0], 'append', 'Processing_Log',
      Object.fromEntries(COLUMNS.Processing_Log.map((c) => [c, `={{ $('Categorize Error').first().json.${c} }}`])),
      [], { ...RETRY(2, 3000), onError: 'continueRegularOutput' }),
    telegram('Send Ops Alert', [660, 0], '={{ $env.TELEGRAM_OPS_CHAT_ID }}',
      "={{ $('Categorize Error').first().json.alert_text }}", { ...RETRY(3, 3000), onError: 'continueRegularOutput' }),
  ];
  const pairs = [
    ['On Workflow Error', 'Categorize Error'],
    ['Categorize Error', 'Write Error Log'],
    ['Write Error Log', 'Send Ops Alert'],
  ];
  return workflow(WF.error, 'LeadFlow 05 · Error Handler', nodes, pairs, { errorWorkflow: false });
}

// =============================================================================
// 06 — Recovery sweep (bounded retries with exponential backoff)
// =============================================================================
function wf06() {
  uid = 600;
  const S = "$('Select Leads to Retry').item.json";
  const nodes = [
    sticky('## 06 · Recovery Sweep\nEvery 15 minutes, find leads that were **accepted but not finished** (Ollama/Sheets/Telegram/Gmail problems) and retry them.\n\n- backoff: 5 → 10 → 20 → 40 min (`RETRY_BASE_MINUTES`)\n- after `MAX_PROCESSING_ATTEMPTS` tries → `needs_manual_review` + ops alert\n- attempt counter is saved **before** retrying, so a crash still counts', [-80, -400], 540, 250, 4),
    node('Every 15 Minutes', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 0], {
      rule: { interval: [{ field: 'minutes', minutesInterval: 15 }] },
    }),
    node('Run Sweep Now', 'n8n-nodes-base.manualTrigger', 1, [0, 200], {}),
    sheetsRead('Read Leads', [220, 0], 'Leads', null, { ...RETRY(3, 5000) }),
    codeNode('Select Leads to Retry', 'select-retries', [440, 0]),
    sheetsWrite('Record Attempt', [660, 0], 'update', 'Leads', {
      submission_id: '={{ $json.submission_id }}',
      attempts: '={{ $json.attempts }}',
      next_retry_at: "={{ $json.next_retry_at || '' }}",
      processing_status: '={{ $json.processing_status }}',
      updated_at: '={{ $json.updated_at }}',
    }, ['submission_id'], { ...RETRY(3, 5000) }),
    setRaw('Restore Lead Data', [880, 0], `={{ JSON.stringify(${S}) }}`),
    node('Route by Action', 'n8n-nodes-base.switch', 3.2, [1100, 0], {
      rules: {
        values: ['qualify', 'notify', 'escalate'].map((key) => ({
          conditions: conditions([cond('={{ $json.sweep_action }}', OP.equals, key)]),
          renameOutput: true,
          outputKey: key,
        })),
      },
      looseTypeValidation: true,
      options: {},
    }),
    execWorkflow('Retry Qualification', [1320, -160], WF.processing, true, { onError: 'continueRegularOutput' }, 'each'),
    execWorkflow('Retry Notifications', [1320, 0], WF.notify, true, { onError: 'continueRegularOutput' }, 'each'),
    telegram('Alert: Needs Manual Review', [1320, 160], '={{ $env.TELEGRAM_OPS_CHAT_ID }}',
      "={{ '🛑 LEADFLOW: lead ' + $json.lead_id + ' (submission ' + $json.submission_id + ') failed ' + $json.attempts + ' automatic attempts and is now marked needs_manual_review. See docs/troubleshooting.md → Manual recovery.' }}",
      { onError: 'continueRegularOutput' }),
  ];
  const pairs = [
    ['Every 15 Minutes', 'Read Leads'],
    ['Run Sweep Now', 'Read Leads'],
    ['Read Leads', 'Select Leads to Retry'],
    ['Select Leads to Retry', 'Record Attempt'],
    ['Record Attempt', 'Restore Lead Data'],
    ['Restore Lead Data', 'Route by Action'],
    ['Route by Action', 'Retry Qualification', 0],
    ['Route by Action', 'Retry Notifications', 1],
    ['Route by Action', 'Alert: Needs Manual Review', 2],
  ];
  return workflow(WF.recovery, 'LeadFlow 06 · Recovery Sweep', nodes, pairs);
}

// =============================================================================
const outputs = {
  '01-lead-intake.json': wf01(),
  '02-lead-processing.json': wf02(),
  '03-notifications-drafts.json': wf03(),
  '04-daily-report.json': wf04(),
  '05-error-handler.json': wf05(),
  '06-recovery-sweep.json': wf06(),
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(join(ROOT, 'workflows'), { recursive: true });
  for (const [file, wf] of Object.entries(outputs)) {
    writeFileSync(join(ROOT, 'workflows', file), JSON.stringify(wf, null, 2) + '\n');
    console.log(`wrote workflows/${file}  (${wf.nodes.length} nodes)`);
  }
}
