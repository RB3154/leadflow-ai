// =============================================================================
// Code node: "Categorize Error"                  (workflow 05 - Error Handler)
//
// Turns n8n's raw error payload into a small, PII-free log record:
//   error_code  : OLLAMA_UNAVAILABLE | SHEETS_UNAVAILABLE | TELEGRAM_UNAVAILABLE |
//                 GMAIL_UNAVAILABLE | VALIDATION_ERROR | WORKFLOW_EXECUTION_FAILURE
//   transient   : true when a retry may succeed (network, 429, 5xx, timeouts)
//
// The submission_id is recovered from "Stop and Error" messages, which our
// workflows format as "<CODE> submission_id=<id> ...".
//
// WHY A CODE NODE: pattern matching on error text/node type with redaction.
// =============================================================================

const data = $input.first().json || {};
const exec = data.execution || {};
const err = exec.error || (data.trigger && data.trigger.error) || {};
const fullWorkflowName = (data.workflow && data.workflow.name) || 'unknown';
// Processing_Log uses short names ("01 Lead Intake"), not the n8n titles
// ("LeadFlow 01 · Lead Intake"). Map by workflow number; keep unknown names as they are.
const SHORT_NAMES = {
  '01': '01 Lead Intake', '02': '02 Lead Processing', '03': '03 Notifications & Draft',
  '04': '04 Daily Report', '05': '05 Error Handler', '06': '06 Recovery Sweep',
};
const wfNumber = (fullWorkflowName.match(/^LeadFlow (\d{2})\b/) || [])[1];
const workflowName = SHORT_NAMES[wfNumber] || fullWorkflowName;
const nodeName = String(exec.lastNodeExecuted || (err.node && err.node.name) || '');
const nodeType = String((err.node && err.node.type) || '');
const rawMessage = String(err.message || err.description || 'Unknown error');

// Remove emails / phone numbers so personal data never lands in the log or alert.
const redact = (s) => s
  .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
  .replace(/\+?\d[\d\s-]{8,}\d/g, '[number]');

const haystack = `${rawMessage} ${nodeName} ${nodeType}`.toLowerCase();
const explicit = rawMessage.match(/^([A-Z_]{5,40})\b/);

let code;
if (explicit && /(UNAVAILABLE|ERROR|FAILURE)$/.test(explicit[1])) code = explicit[1];
else if (/ollama|11434|\/api\/chat/.test(haystack)) code = 'OLLAMA_UNAVAILABLE';
else if (/sheet|googlesheets/.test(haystack)) code = 'SHEETS_UNAVAILABLE';
else if (/telegram/.test(haystack)) code = 'TELEGRAM_UNAVAILABLE';
else if (/gmail/.test(haystack)) code = 'GMAIL_UNAVAILABLE';
else if (/validation/.test(haystack)) code = 'VALIDATION_ERROR';
else code = 'WORKFLOW_EXECUTION_FAILURE';

// Judge retryability from the underlying error text only (not from our own code
// name, which always contains "UNAVAILABLE"). Our Stop-and-Error messages for
// Sheets outages are written after retries were already exhausted on a network
// problem, so they are treated as transient too.
const messageBody = explicit ? rawMessage.slice(explicit[0].length) : rawMessage;
const transient = code !== 'VALIDATION_ERROR' && (
  (explicit && code === 'SHEETS_UNAVAILABLE')
  || /(timeout|timed out|econnrefused|econnreset|enotfound|eai_again|socket hang up|\b429\b|rate limit|quota|\b5\d\d\b|service unavailable|temporarily|network|getaddrinfo)/i.test(messageBody)
);

const sub = rawMessage.match(/submission_id=([A-Za-z0-9._:-]{1,64})/);

// Same timestamp style as the other Processing_Log rows (n8n's $now.toISO()):
// local time in GENERIC_TIMEZONE with its offset, e.g. 2026-11-29T12:09:31.446+05:30.
const tz = String($env.GENERIC_TIMEZONE || 'Asia/Kolkata');
const localIso = (d) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const offsetMin = Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
    - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const abs = Math.abs(offsetMin);
  const offset = `${offsetMin < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.${String(d.getMilliseconds()).padStart(3, '0')}${offset}`;
};
const now = localIso(new Date());

const record = {
  event_id: `EV-${exec.id || 'na'}-error`,
  submission_id: sub ? sub[1] : '',
  workflow_name: workflowName,
  event_type: 'workflow_error',
  event_status: 'failed',
  timestamp: now,
  error_code: code,
  error_summary: redact(`${nodeName ? '[' + nodeName + '] ' : ''}${rawMessage}`).slice(0, 300),
  execution_id: String(exec.id || ''),
};

const alert = [
  `⚠️ LEADFLOW ERROR: ${code}`,
  `Workflow: ${workflowName}`,
  nodeName ? `Node: ${nodeName}` : null,
  record.submission_id ? `Submission: ${record.submission_id}` : null,
  `Execution: ${record.execution_id || 'n/a'}`,
  `Retryable: ${!transient ? 'no — needs a human'
    : /NOT stored/i.test(rawMessage) ? 'yes — nothing was saved; the sender received an error and should resend'
    : 'yes — the recovery sweep will retry automatically'}`,
  '',
  record.error_summary,
].filter((l) => l !== null).join('\n');

return [{ json: { ...record, transient, alert_text: alert } }];
