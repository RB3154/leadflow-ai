// =============================================================================
// Code node: "Rule-Based Fallback Classifier"  (workflow 02 - Lead Processing)
//
// Used when: Ollama is unreachable/times out, its answer fails validation, or
// AI_MODE=rules. It produces the SAME shape as the AI classification so the
// rest of the workflow does not care which path was taken.
//
// WHY A CODE NODE: keyword matching against configurable lists is a few lines
// of code but would be a large tangle of IF nodes.
//
// It never invents facts: the summary is taken from the customer's own words.
// Keyword lists live in config/scoring-rules.json -> "fallback_classifier".
// =============================================================================

const lead = $('Lead Input').first().json;
const config = ($('Parse Scoring Rules').first().json.data || {}).fallback_classifier || {};

const input = $input.first().json || {};
let reason;
if (input.ai_error) reason = 'INVALID_AI_OUTPUT:' + input.ai_error;
else if (input.error) reason = 'OLLAMA_UNAVAILABLE';
else reason = 'RULES_MODE';

const text = `${lead.service_interest || ''} ${lead.message || ''}`.toLowerCase();
// Whole-word match, so "ai" does not match "email" or "said".
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const has = (words) => (words || []).some((w) =>
  new RegExp(`(^|[^a-z0-9])${escapeRe(String(w).toLowerCase())}($|[^a-z0-9])`).test(text));

const urgency = has(config.high_urgency_keywords) ? 'high'
  : has(config.medium_urgency_keywords) ? 'medium'
  : 'low';

const serviceMatch = has(config.service_keywords);
const business_fit = serviceMatch && String(lead.budget_range || '').trim() ? 'strong'
  : serviceMatch ? 'moderate'
  : 'weak';

const intent = has(config.spam_keywords) ? 'spam'
  : has(config.support_keywords) ? 'support_request'
  : has(config.purchase_keywords) || String(lead.budget_range || '').trim() ? 'purchase_enquiry'
  : 'information_request';

const actions = config.recommended_actions || {};
const recommended_action = actions[business_fit] || 'Review the enquiry and reply';

// Summary = the customer's own message, shortened. No invented details.
let msg = String(lead.message || '').replace(/^'/, '').replace(/\s+/g, ' ').trim();
if (msg.length > 200) msg = msg.slice(0, 199).trimEnd() + '…';
const summary = msg ? `Customer wrote: "${msg}"` : 'No message provided.';

let category = String(lead.service_interest || 'Unspecified').replace(/^'/, '').slice(0, 60);
if (/^[=+\-@]/.test(category)) category = "'" + category;

return [{
  json: {
    ai_valid: true,
    ai_source: 'fallback',
    fallback_reason: reason,
    classification: { category, intent, urgency, business_fit, summary, recommended_action },
  },
}];
