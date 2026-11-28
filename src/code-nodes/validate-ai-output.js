// =============================================================================
// Code node: "Validate AI Output"              (workflow 02 - Lead Processing)
//
// WHY A CODE NODE: the model's reply is a JSON *string* that must be parsed and
// checked field-by-field against allowed values. A malformed or out-of-range
// answer must never reach the CRM. This is the single gate between the LLM and
// the business logic, so it lives in one testable place.
//
// INPUT : Ollama /api/chat response  { message: { content: "<json string>" }, ... }
// OUTPUT: { ai_valid: true,  classification: {...}, ai_source: "ollama" }
//      or { ai_valid: false, ai_error: "<reason>" }   -> routed to the fallback
// =============================================================================

const ALLOWED = {
  intent: ['purchase_enquiry', 'information_request', 'support_request', 'partnership', 'spam', 'other'],
  urgency: ['low', 'medium', 'high'],
  business_fit: ['weak', 'moderate', 'strong'],
};
const MAX_LEN = { category: 60, summary: 300, recommended_action: 120 };

function invalid(reason) {
  return [{ json: { ai_valid: false, ai_error: reason } }];
}

// Strip characters that could break Sheets/Telegram and escape formula starts.
function safeText(s, max) {
  let t = String(s).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > max) t = t.slice(0, max - 1).trimEnd() + '…';
  return /^[=+\-@]/.test(t) ? "'" + t : t;
}

const res = $input.first().json || {};
const content = res.message && typeof res.message.content === 'string' ? res.message.content : null;
if (!content) return invalid('EMPTY_RESPONSE');

let parsed;
try {
  // Some models wrap JSON in ```json fences even when asked not to.
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  parsed = JSON.parse(cleaned);
} catch (e) {
  return invalid('NOT_JSON');
}
if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalid('NOT_AN_OBJECT');

const out = {};
for (const field of ['intent', 'urgency', 'business_fit']) {
  const value = String(parsed[field] ?? '').trim().toLowerCase();
  if (!ALLOWED[field].includes(value)) return invalid(`BAD_${field.toUpperCase()}`);
  out[field] = value;
}
for (const field of ['category', 'summary', 'recommended_action']) {
  const value = parsed[field];
  if (typeof value !== 'string' || !value.trim()) return invalid(`MISSING_${field.toUpperCase()}`);
  out[field] = safeText(value, MAX_LEN[field]);
}

return [{ json: { ai_valid: true, ai_source: 'ollama', classification: out } }];
