// =============================================================================
// Code node: "Validate & Normalize Lead"            (workflow 01 - Lead Intake)
//
// WHY A CODE NODE: validation needs ~15 rules (types, lengths, email/phone
// formats, allowed sources, timestamp parsing, formula-injection escaping).
// Built from IF/Set nodes this would be 30+ nodes and much harder to read and
// test. Keeping it in one well-commented node lets us unit-test it directly.
//
// INPUT : the Webhook item  { headers, params, query, body }
// OUTPUT: one item. Either
//   { valid: true,  lead: { ...normalised fields } }
//   { valid: false, http_status, error, message, submission_id }
// =============================================================================

const LIMITS = {
  submission_id: 64,
  full_name: 100,
  email: 254,
  phone: 25,
  company: 120,
  service_interest: 100,
  budget_range: 50,
  message: 2000,
  source: 30,
  submitted_at: 40,
};
const MAX_BODY_CHARS = 10000; // whole JSON body, after n8n's own N8N_PAYLOAD_SIZE_MAX
const REQUIRED = ['submission_id', 'full_name', 'email', 'service_interest', 'message'];
const OPTIONAL = ['phone', 'company', 'budget_range', 'source', 'submitted_at'];

const allowedSources = String($env.ALLOWED_SOURCES || 'website,google_form,referral,social,email,phone,event,other')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const defaultCountryCode = String($env.DEFAULT_PHONE_COUNTRY_CODE || '+91').replace(/[^\d+]/g, '');

function fail(http_status, error, message, submission_id) {
  return [{ json: { valid: false, http_status, error, message, submission_id: submission_id || null } }];
}

// Remove control characters (keep \n and \t inside the message), trim, collapse spaces.
function cleanText(value, keepNewlines) {
  let s = String(value);
  s = keepNewlines
    ? s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ');
  s = keepNewlines ? s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  return s.trim();
}

// Spreadsheet formula-injection guard (OWASP "CSV injection"):
// a cell starting with = + - @ (or tab / CR) could be run as a formula when the
// sheet is exported and opened in Excel. Prefix such values with an apostrophe.
function sheetSafe(s) {
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

// "aarav SHARMA" -> "Aarav Sharma", but leave mixed-case names (e.g. "McDonald") alone.
function normaliseName(s) {
  const isAllLower = s === s.toLowerCase();
  const isAllUpper = s === s.toUpperCase();
  if (!isAllLower && !isAllUpper) return s;
  return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}

// Returns E.164 (+919876543210) or null when invalid.
function normalisePhone(raw) {
  const compact = raw.replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(compact)) return null;
  let e164;
  if (compact.startsWith('+')) e164 = compact;
  else if (compact.startsWith('00')) e164 = '+' + compact.slice(2);
  else if (/^0\d{10}$/.test(compact)) e164 = defaultCountryCode + compact.slice(1);
  else if (/^\d{10}$/.test(compact)) e164 = defaultCountryCode + compact;
  else e164 = '+' + compact;
  return /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : null;
}

// ---------------------------------------------------------------------------
const req = $input.first().json;
const headers = req.headers || {};
const contentType = String(headers['content-type'] || '').toLowerCase();

if (!contentType.includes('application/json')) {
  return fail(415, 'UNSUPPORTED_MEDIA_TYPE', 'Requests must be sent as application/json.');
}

const body = req.body;
if (body === null || typeof body !== 'object' || Array.isArray(body)) {
  return fail(400, 'VALIDATION_ERROR', 'The request body must be a single JSON object.');
}

let bodySize = 0;
try { bodySize = JSON.stringify(body).length; } catch (e) { bodySize = Infinity; }
const rawSubmissionId = typeof body.submission_id === 'string' ? body.submission_id.trim().slice(0, 64) : null;
if (bodySize > MAX_BODY_CHARS) {
  return fail(413, 'PAYLOAD_TOO_LARGE', `The request body is too large (max ${MAX_BODY_CHARS} characters).`, rawSubmissionId);
}

// Type check: every known field must be a string (or a number for phone/budget).
for (const field of [...REQUIRED, ...OPTIONAL]) {
  const v = body[field];
  if (v === undefined || v === null) continue;
  const numberAllowed = field === 'phone' || field === 'budget_range';
  if (typeof v !== 'string' && !(numberAllowed && typeof v === 'number')) {
    return fail(400, 'VALIDATION_ERROR', `Field "${field}" must be text.`, rawSubmissionId);
  }
}

// Clean every field we know about; unknown fields are ignored (never stored).
const v = {};
for (const field of [...REQUIRED, ...OPTIONAL]) {
  const raw = body[field];
  v[field] = raw === undefined || raw === null ? '' : cleanText(raw, field === 'message');
}

for (const field of REQUIRED) {
  if (!v[field]) return fail(400, 'VALIDATION_ERROR', `The field "${field}" is required.`, rawSubmissionId);
}
for (const [field, max] of Object.entries(LIMITS)) {
  if (v[field].length > max) {
    return fail(400, 'VALIDATION_ERROR', `The field "${field}" must be at most ${max} characters.`, rawSubmissionId);
  }
}

if (!/^[A-Za-z0-9._:-]{1,64}$/.test(v.submission_id)) {
  return fail(400, 'VALIDATION_ERROR', 'submission_id may only contain letters, numbers, ".", "_", ":" and "-".', null);
}

const email = v.email.toLowerCase();
if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/.test(email)
  || email.includes('..')) {
  return fail(400, 'VALIDATION_ERROR', 'A valid email address is required.', v.submission_id);
}

let phone = '';
if (v.phone) {
  phone = normalisePhone(v.phone);
  if (!phone) return fail(400, 'VALIDATION_ERROR', 'The phone number is not valid. Use international format, e.g. +919876543210.', v.submission_id);
}

let source = v.source ? v.source.toLowerCase() : 'other';
if (!allowedSources.includes(source)) {
  return fail(400, 'VALIDATION_ERROR', `"source" must be one of: ${allowedSources.join(', ')}.`, v.submission_id);
}

// Server time is the source of truth. A client timestamp is stored for
// reference only and never used for security-relevant decisions.
const receivedAt = new Date().toISOString();
let clientSubmittedAt = '';
if (v.submitted_at) {
  const t = Date.parse(v.submitted_at);
  if (Number.isNaN(t)) return fail(400, 'VALIDATION_ERROR', 'submitted_at must be an ISO 8601 date-time.', v.submission_id);
  clientSubmittedAt = new Date(t).toISOString();
}

const executionId = String($execution.id || Date.now());
const datePart = receivedAt.slice(0, 10).replace(/-/g, '');

const lead = {
  lead_id: `LF-${datePart}-${executionId}`,
  submission_id: v.submission_id,
  received_at: receivedAt,
  client_submitted_at: clientSubmittedAt,
  full_name: sheetSafe(normaliseName(v.full_name)),
  email,
  phone,
  company: sheetSafe(v.company),
  service_interest: sheetSafe(v.service_interest),
  budget_range: sheetSafe(String(v.budget_range)),
  source,
  message: sheetSafe(v.message),
};

return [{ json: { valid: true, lead } }];
