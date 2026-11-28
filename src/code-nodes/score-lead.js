// =============================================================================
// Code node: "Calculate Lead Score"            (workflow 02 - Lead Processing)
//
// Deterministic, explainable scoring. The LLM only supplies labels
// (urgency, business_fit); the points come from config/scoring-rules.json.
// Same input + same rules = same score, every time.
//
// WHY A CODE NODE: the rules are data-driven (loaded from a file) so an owner
// can change points/thresholds without editing the workflow. Looping over a
// rules list is not something IF/Set nodes can express cleanly.
//
// Rule types supported in scoring-rules.json:
//   { field, equals: "strong" }   field value equals the text
//   { field, present: true }      field is non-empty
//   { field, min_words: 6 }       field has at least N words
// =============================================================================

const lead = $('Lead Input').first().json;
const rulesFile = $('Parse Scoring Rules').first().json.data || {};
const input = $input.first().json;
const c = input.classification;

const rules = Array.isArray(rulesFile.rules) ? rulesFile.rules : [];
const maxScore = Number(rulesFile.max_score) || 100;
const thresholds = rulesFile.priority_thresholds || { high: 70, medium: 40 };

// Values the rules can look at: AI labels + the lead's own fields.
const facts = {
  ...lead,
  urgency: c.urgency,
  business_fit: c.business_fit,
  intent: c.intent,
};

const valueOf = (field) => String(facts[field] ?? '').replace(/^'/, '').trim();

function matches(rule) {
  const value = valueOf(rule.field);
  if (rule.equals !== undefined) return value.toLowerCase() === String(rule.equals).toLowerCase();
  if (rule.present) return value.length > 0;
  if (rule.min_words) return value.split(/\s+/).filter(Boolean).length >= Number(rule.min_words);
  if (rule.matches) { try { return new RegExp(rule.matches, 'i').test(value); } catch (e) { return false; } }
  return false;
}

let score = 0;
const reasons = [];
for (const rule of rules) {
  if (matches(rule)) {
    score += Number(rule.points) || 0;
    reasons.push(rule.label || rule.id);
  }
}
score = Math.max(0, Math.min(maxScore, score));

// Caps: deterministic safety limits applied AFTER adding points, e.g. when the
// AI flags spam or the message looks like a prompt-injection attempt. The lead
// is still stored and visible — it just will not trigger a high-priority ping.
const caps = Array.isArray(rulesFile.caps) ? rulesFile.caps : [];
for (const cap of caps) {
  if (matches(cap) && score > Number(cap.max_score)) {
    score = Number(cap.max_score);
    reasons.push(cap.label || cap.id);
  }
}

const priority = score >= thresholds.high ? 'high' : score >= thresholds.medium ? 'medium' : 'low';
const now = new Date().toISOString();

return [{
  json: {
    // --- identifiers used to match the existing row ---
    submission_id: lead.submission_id,
    lead_id: lead.lead_id,
    // --- AI / fallback classification ---
    ai_category: c.category,
    ai_intent: c.intent,
    ai_summary: c.summary,
    urgency: c.urgency,
    business_fit: c.business_fit,
    recommended_action: c.recommended_action,
    ai_source: input.ai_source === 'ollama' ? 'ollama' : `fallback:${input.fallback_reason || 'UNKNOWN'}`,
    // --- deterministic score ---
    lead_score: score,
    priority,
    scoring_reasons: reasons.join('; '),
    // --- status ---
    processing_status: 'qualified',
    lead_status: lead.lead_status || 'new',
    updated_at: now,
  },
}];
