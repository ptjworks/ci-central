'use strict';

const { CI_WAIT_MAX_MINUTES } = require('./index.js');

// An automatic review waits for the head's CI before it asks any model (the owner's option C, 2026-12-06).
// On 2026-11-29..12-06, 19 of 295 automatic rounds were reviewed in full on a commit whose CI had already
// failed, and 15 of those failures were known within 8 minutes of the push, while a review takes 3 to 5
// minutes and resume-form-assistant-plugin's slowest check takes 20 to 30. So the review waits at most a
// few minutes by default. Only best effort may proceed without a verified pass.
const CI_WAIT_DEFAULT_MINUTES = 10;
const CI_POLL_MS = 30000;
// Workflow runs of one push are created together, but a listing a moment after the push may not show
// them all yet. With none in sight the wait looks again for this long before deciding there is no CI,
// and checks that all finished count as passed only once the event that started this run is this old:
// a fast check that already passed must not hide a slower workflow whose run is not listed yet.
const CI_GRACE_MS = 60000;

// Only runs the pushed code itself triggered are CI. A dispatched or scheduled run, a comment command and
// checks of other apps (CodeRabbit) are not. pull_request_target is not either: its runs carry the base
// commit as their head SHA, so a listing by this head never finds this PR's runs, and a run it does find
// belongs to another PR stacked on this branch. No caller runs CI on it (checked 2026-12-06).
const CI_EVENTS = new Set(['pull_request', 'push']);
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
// Best effort waits for approval until the limit. Strict treats action_required as a blocker.
const UNFINISHED = new Set(['action_required']);

// One check per workflow and event: its newest run decides, so a failure that a later run of the same
// workflow replaced (a second push event, a manual re-run of a fresh run) no longer counts. A run is
// judged as a whole: a job that failed inside a run still in progress is not a failure yet. Jobs with
// continue-on-error report failure while their run passes (NebulaLab's network fuzz on pull_request), so
// reading jobs would stop reviews of heads whose CI passes; and the four CI failures of 11-29..12-06 that
// came later than 10 minutes all came from a job that itself ran past 10 minutes.
function summarizeCi(runs, { workflowId, runId, strict = false } = {}) {
  const newest = new Map();
  for (const run of runs ?? []) {
    if (!run || !CI_EVENTS.has(run.event) || run.workflow_id === workflowId || run.id === runId) continue;
    const key = `${run.workflow_id}:${run.event}`;
    const current = newest.get(key);
    const at = Date.parse(run.created_at) || 0;
    const currentAt = current ? Date.parse(current.created_at) || 0 : -1;
    if (!current || at > currentAt || (at === currentAt && run.id > current.id)) newest.set(key, run);
  }
  const failed = [], pending = [];
  let finished = 0, total = 0;
  for (const run of newest.values()) {
    // Paths that don't match create no run. An if-gated workflow may be skipped entirely,
    // or succeed with skipped jobs. Ignore a skipped run only after selecting the newest.
    // NebulaLab expects Runner placement even on docs PRs, so an empty or skipped-only
    // listing after the grace period is 'none', never proof of a strict pass.
    if (strict && run.status === 'completed' && run.conclusion === 'skipped') continue;
    total++;
    const name = String(run.name || `workflow ${run.workflow_id}`);
    if (run.status !== 'completed' || !run.conclusion || (!strict && UNFINISHED.has(run.conclusion))) {
      if (!pending.includes(name)) pending.push(name);
    } else {
      finished++;
      const blocked = strict ? run.conclusion !== 'success' : FAILED.has(run.conclusion);
      if (blocked && !failed.includes(name)) failed.push(name);
    }
  }
  return { total, finished, failed, pending };
}

// Returns how the wait ended: 'passed' (every check finished, none failed), 'failed' (a check failed;
// checks still running do not matter), 'timeout' (the limit was reached with checks running), 'none' (no
// eligible CI ran for this head), 'disabled' (a limit of 0) or 'unavailable' (CI could not be read).
// The caller requires 'passed' for strict automatic reviews.
async function waitForCi({ github, owner, repo, head, runId, maxMinutes = CI_WAIT_DEFAULT_MINUTES, sleep,
  strict = false, now = Date.now, logger = console, onWaiting, pollMs = CI_POLL_MS, graceMs = CI_GRACE_MS,
  maxTransientErrors = 4 }) {
  if (maxMinutes === 0) {
    logger.log('CI wait: disabled for this repository (ci_wait_minutes 0).');
    return { outcome: 'disabled', failed: [], pending: [], total: 0, finished: 0, deadline: null };
  }
  const waitStarted = now();
  let deadline = null, settled, workflowId;
  const errorMessage = (error) => String(error?.message ?? error).replace(/[\r\n]+/g, ' ').slice(0, 240);
  // Each successful read ends an error streak. Keep response validation outside the retry loop.
  // Before the run timestamp is available the runner's own wait budget bounds lookup retries.
  const readActions = async (read) => {
    const limit = deadline ?? (waitStarted + maxMinutes * 60000);
    for (let retries = 0; ; retries++) {
      try {
        return await read();
      } catch (error) {
        const status = error?.status;
        const transient = !Number.isFinite(status) || status >= 500 || status === 429 || status === 408;
        const remaining = limit - now();
        if (!transient || retries >= maxTransientErrors || remaining <= 0) throw error;
        logger.log(`::warning::CI wait: transient API error (attempt ${retries + 1}/${maxTransientErrors}): ${errorMessage(error)}; retrying.`);
        await sleep(Math.min(pollMs, remaining));
        if (now() >= limit) throw error;
      }
    }
  };
  const unavailable = (subject, error) => {
    const action = strict ? 'automatic review blocked; comment /review to override' : 'reviewing without waiting';
    logger.log(`::warning::CI wait ${strict ? 'unavailable' : 'skipped'}: the CI state of ${subject} could not be read (${errorMessage(error)}); ${action}.`);
    return { outcome: 'unavailable', failed: [], pending: [], total: 0, finished: 0, deadline };
  };
  try {
    const { data: current } = await readActions(() => github.rest.actions.getWorkflowRun({ owner, repo, run_id: runId }));
    workflowId = current.workflow_id;
    if (strict && !workflowId) throw new Error('Missing review workflow ID');
    const started = Date.parse(current.run_started_at || current.created_at);
    // Only best effort counts time queued for a review runner against the wait budget.
    deadline = (!strict && Number.isFinite(started) ? started : waitStarted) + maxMinutes * 60000;
    // created_at is the event's time, also on a re-run, whose run_started_at is the re-run's.
    const created = Date.parse(current.created_at || current.run_started_at);
    settled = (Number.isFinite(created) ? created : waitStarted) + graceMs;
  } catch (error) {
    return unavailable('this run', error);
  }
  let announced = false;
  for (;;) {
    let summary;
    try {
      const runs = await readActions(() => github.paginate(github.rest.actions.listWorkflowRunsForRepo,
        { owner, repo, head_sha: head, per_page: 100 }));
      if (strict && !Array.isArray(runs)) throw new Error('Missing workflow run listing');
      summary = summarizeCi(runs, { workflowId, runId, strict });
    } catch (error) {
      return unavailable(`head ${head.slice(0, 7)}`, error);
    }
    const at = now();
    const waited = Math.round((at - waitStarted) / 1000);
    // Workflow names come from the head's own YAML: JSON-quoted, each stays on this one line and can
    // never start a workflow command.
    const quoted = (list) => list.map((name) => JSON.stringify(name)).join(', ');
    const end = (outcome) => {
      logger.log(`CI wait: ${outcome} after ${waited} s; ${summary.finished}/${summary.total} check(s) finished`
        + `${summary.failed.length ? `, failed: ${quoted(summary.failed)}` : ''}${summary.pending.length ? `, still running: ${quoted(summary.pending)}` : ''}.`);
      return { outcome, ...summary, deadline };
    };
    const allFinished = summary.total && !summary.pending.length;
    if (summary.failed.length) return end('failed');
    if (allFinished && at >= settled) return end('passed');
    if (at >= deadline) return end(summary.pending.length ? 'timeout' : summary.total ? 'passed' : 'none');
    if (!summary.total && at - waitStarted >= graceMs) return end('none');
    if (summary.pending.length && !announced) {
      announced = true;
      await onWaiting?.({ total: summary.total, finished: summary.finished, pending: summary.pending, deadline });
    }
    const wake = Math.min(at + pollMs, deadline,
      !summary.total ? waitStarted + graceMs : allFinished ? settled : Infinity);
    await sleep(Math.max(1, wake - at));
  }
}

module.exports = { waitForCi, summarizeCi, CI_WAIT_DEFAULT_MINUTES, CI_WAIT_MAX_MINUTES };
