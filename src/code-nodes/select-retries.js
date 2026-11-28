// =============================================================================
// Code node: "Select Leads to Retry"           (workflow 06 - Recovery Sweep)
//
// Finds accepted leads that did not finish processing and decides what to do:
//   processing_status = received | qualified-but-stale  -> re-run qualification
//   processing_status = partial (Telegram/Gmail failed) -> re-run notifications
//   attempts >= MAX_PROCESSING_ATTEMPTS                  -> needs_manual_review
//
// Bounded exponential backoff: wait RETRY_BASE_MINUTES * 2^attempts before
// the next try (5, 10, 20, 40 min with defaults). A 3-minute grace period
// avoids touching leads that are still being processed right now.
//
// WHY A CODE NODE: date arithmetic + backoff calculation over many rows.
// =============================================================================

const maxAttempts = Number($env.MAX_PROCESSING_ATTEMPTS) || 4;
const baseMinutes = Number($env.RETRY_BASE_MINUTES) || 5;
const GRACE_MS = 3 * 60 * 1000;
const now = Date.now();

const rows = $input.all().map((i) => i.json).filter((r) => r && r.submission_id);
const out = [];

for (const row of rows) {
  const status = String(row.processing_status || '');
  let action = null;
  if (status === 'received' || status === 'qualified') action = status === 'received' ? 'qualify' : 'notify';
  else if (status === 'partial') action = 'notify';
  if (!action) continue;

  const lastChange = Date.parse(row.updated_at || row.received_at || '') || 0;
  if (now - lastChange < GRACE_MS) continue; // still in flight

  const nextRetry = Date.parse(row.next_retry_at || '') || 0;
  if (nextRetry && nextRetry > now) continue; // backoff not elapsed

  const attempts = Number(row.attempts) || 0;
  if (attempts >= maxAttempts) {
    out.push({ json: { ...row, sweep_action: 'escalate', processing_status: 'needs_manual_review', updated_at: new Date(now).toISOString() } });
    continue;
  }

  const delayMin = baseMinutes * Math.pow(2, attempts);
  out.push({
    json: {
      ...row,
      sweep_action: action,
      attempts: attempts + 1,
      next_retry_at: new Date(now + delayMin * 60 * 1000).toISOString(),
      updated_at: new Date(now).toISOString(),
    },
  });
}

return out;
