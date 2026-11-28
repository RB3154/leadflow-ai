// =============================================================================
// Code node: "Calculate Daily Metrics"            (workflow 04 - Daily Report)
//
// All numbers are counted here, deterministically, from the sheet rows.
// No AI is involved in producing statistics.
//
// WHY A CODE NODE: one pass over all rows producing 7 counters + a short list.
// Doing this with Filter + Summarize nodes would need ~12 nodes and Merges.
//
// "Today" = the report date in GENERIC_TIMEZONE (default Asia/Kolkata).
// Works when the sheet is empty (all counters are 0).
// =============================================================================

const tz = String($env.GENERIC_TIMEZONE || 'Asia/Kolkata');
const localDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
};

// Rows from Google Sheets. An empty sheet gives one empty item (alwaysOutputData).
const rows = (name) => $(name).all().map((i) => i.json).filter((r) => r && Object.keys(r).length > 0 && (r.submission_id || r.event_id));
const leads = rows('Read Leads');
const logs = rows('Read Processing Log');

const reportDate = localDate(new Date().toISOString());

const todaysLeads = leads.filter((l) => localDate(l.received_at) === reportDate);
const todaysLogs = logs.filter((e) => localDate(e.timestamp) === reportDate);

const count = (arr, fn) => arr.filter(fn).length;
const PENDING_FOLLOW_UP = ['pending', 'draft_ready', 'draft_failed', ''];

const failedSubmissions = new Set(
  todaysLogs.filter((e) => e.event_status === 'failed').map((e) => e.submission_id || e.event_id),
);

const metrics = {
  report_date: reportDate,
  total_leads: todaysLeads.length,
  high_priority: count(todaysLeads, (l) => l.priority === 'high'),
  medium_priority: count(todaysLeads, (l) => l.priority === 'medium'),
  low_priority: count(todaysLeads, (l) => l.priority === 'low'),
  duplicates: count(todaysLogs, (e) => e.event_type === 'duplicate_submission'),
  failed_processing: failedSubmissions.size,
  // Across ALL leads, not just today: anything still waiting for a human reply.
  follow_ups_pending: count(leads, (l) => PENDING_FOLLOW_UP.includes(String(l.follow_up_status || '')) && l.lead_status !== 'closed'),
  generated_at: new Date().toISOString(),
};

// Low-priority leads are not pushed individually; they are listed here instead.
const lowList = todaysLeads
  .filter((l) => l.priority === 'low')
  .slice(0, 15)
  .map((l) => `• ${String(l.full_name || '').replace(/^'/, '')} — ${String(l.service_interest || '').replace(/^'/, '')} (${l.lead_score})`);
const stuck = count(leads, (l) => l.processing_status === 'needs_manual_review');

const lines = [
  `LEADFLOW DAILY REPORT — ${reportDate}`,
  '',
  `New leads: ${metrics.total_leads}`,
  `  High: ${metrics.high_priority} | Medium: ${metrics.medium_priority} | Low: ${metrics.low_priority}`,
  `Duplicate submissions: ${metrics.duplicates}`,
  `Processing failures: ${metrics.failed_processing}`,
  `Follow-ups pending (all time): ${metrics.follow_ups_pending}`,
];
if (stuck) lines.push(`Leads needing manual review: ${stuck}`);
if (metrics.total_leads === 0) lines.push('', 'No new leads today.');
if (lowList.length) lines.push('', 'Low-priority leads today:', ...lowList);
if (metrics.low_priority > lowList.length) lines.push(`…and ${metrics.low_priority - lowList.length} more in the sheet.`);

return [{ json: { ...metrics, telegram_text: lines.join('\n') } }];
