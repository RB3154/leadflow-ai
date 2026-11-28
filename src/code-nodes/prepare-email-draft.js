// =============================================================================
// Code node: "Prepare Email Draft"     (workflow 03 - Notifications & Drafts)
//
// Takes the Ollama-written draft (if any) and checks it against safety rules:
//   - no prices / currency amounts
//   - no promised availability, dates or guarantees
//   - must mention the customer's real service interest
//   - reasonable length
// If the AI draft is missing or breaks a rule, a safe fixed template is used.
// The result is only ever saved as a Gmail DRAFT — a human sends it.
//
// WHY A CODE NODE: several regex safety checks plus a template fallback.
// =============================================================================

const lead = $('Lead Input').first().json;
const input = $input.first().json || {};

const strip = (s) => String(s || '').replace(/^'/, '').trim();
const firstName = strip(lead.full_name).split(/\s+/)[0] || 'there';
const service = strip(lead.service_interest) || 'your enquiry';
const sender = String($env.EMAIL_SENDER_NAME || 'Sales Team');
const companyName = String($env.EMAIL_COMPANY_NAME || '');

function template() {
  return {
    subject: `Following up on your ${service} enquiry`,
    body: [
      `Hi ${firstName},`,
      '',
      `Thank you for your enquiry about ${service}.`,
      '',
      "I'd be happy to learn more about your current process and the challenges you're facing.",
      '',
      'Would you be available for a short discovery call? Let me know a time that suits you.',
      '',
      'Best regards,',
      sender + (companyName ? `\n${companyName}` : ''),
    ].join('\n'),
  };
}

const UNSAFE = [
  { code: 'PRICE', re: /(₹|\$|€|£|\brs\.?\s*\d|\binr\b|\busd\b|\d+\s*(rupees|dollars|lakh|k\b)|\bper (hour|month)\b|\bdiscount\b|\bfree of charge\b)/i },
  { code: 'AVAILABILITY', re: /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|\d{1,2}(:\d{2})?\s*(am|pm)|i am available|we are available)\b/i },
  { code: 'PROMISE', re: /\b(guarantee|guaranteed|promise|100%|within \d+ (days|hours|weeks))\b/i },
  { code: 'PLACEHOLDER', re: /\[[^\]]{2,40}\]|\{\{|<your/i },
];

let draft = null;
let draftSource = 'template';
let rejectReason = '';

const raw = input.message && typeof input.message.content === 'string' ? input.message.content : null;
if (raw) {
  try {
    const p = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    const subject = String(p.subject || '').replace(/[\r\n]+/g, ' ').trim();
    let body = String(p.body || '').replace(/\r\n?/g, '\n').trim();
    // Small models sometimes drop the sign-off; add the configured one.
    if (body && !/best regards/i.test(body)) body += `\n\nBest regards,\n${sender}`;
    // The draft must refer to what the customer actually asked about: at least
    // one meaningful word of service_interest in the subject or body.
    // Long words are matched by their first 5 letters so word forms count:
    // "automation" accepts "automated", "management" accepts "managing".
    const serviceWords = service.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)
      .map((w) => (w.length > 6 ? w.slice(0, 5) : w));
    const text = (subject + ' ' + body).toLowerCase();
    if (!subject || !body) rejectReason = 'MISSING_FIELDS';
    else if (subject.length > 120 || body.length > 1500 || body.length < 60) rejectReason = 'BAD_LENGTH';
    else if (serviceWords.length && !serviceWords.some((w) => text.includes(w))) rejectReason = 'NO_SERVICE_MENTION';
    else {
      const hit = UNSAFE.find((u) => u.re.test(subject + '\n' + body));
      if (hit) rejectReason = 'UNSAFE_' + hit.code;
      else { draft = { subject, body }; draftSource = 'ollama'; }
    }
  } catch (e) {
    rejectReason = 'NOT_JSON';
  }
} else {
  rejectReason = input.error ? 'OLLAMA_UNAVAILABLE' : 'NO_AI_DRAFT';
}

if (!draft) draft = template();

return [{
  json: {
    email_to: lead.email,
    email_subject: draft.subject,
    email_body: draft.body,
    draft_source: draftSource,
    draft_reject_reason: draftSource === 'ollama' ? '' : rejectReason,
  },
}];
