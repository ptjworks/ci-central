'use strict';

const { CI_WAIT_MAX_MINUTES } = require('./index.js');

// An automatic review waits for the head's CI before it asks any model (the owner's option C, 2026-12-06).
// On 2026-11-29..12-06, 19 of 295 automatic rounds were reviewed in full on a commit whose CI had already
// failed, and 15 of those failures were known within 8 minutes of the push, while a review takes 3 to 5
// minutes and resume-form-assistant-plugin's slowest check takes 20 to 30. So the review waits at most a
// few minutes: it starts as soon as every check passed, does not run when one failed, and starts anyway
// once the limit is reached with slow checks still running.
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
// A run that waits for someone's approval never finishes on its own; the limit ends that wait.
const UNFINISHED = new Set(['action_required']);

// One check per workflow and event: its newest run decides, so a failure that a later run of the same
// workflow replaced (a second push event, a manual re-run of a fresh run) no longer counts. A run is
// judged as a whole: a job that failed inside a run still in progress is not a failure yet. Jobs with
// continue-on-error report failure while their run passes (NebulaLab's network fuzz on pull_request), so
// reading jobs would stop reviews of heads whose CI passes; and the four CI failures of 11-29..12-06 that
// came later than 10 minutes all came from a job that itself ran past 10 minutes.
function summarizeCi(runs, { workflowId, runId } = {}) {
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
  let finished = 0;
  for (const run of newest.values()) {
    const name = String(run.name || `workflow ${run.workflow_id}`);
    if (run.status !== 'completed' || !run.conclusion || UNFINISHED.has(run.conclusion)) {
      if (!pending.includes(name)) pending.push(name);
    } else {
      finished++;
      if (FAILED.has(run.conclusion) && !failed.includes(name)) failed.push(name);
    }
  }
  return { total: newest.size, finished, failed, pending };
}

// Returns how the wait ended: 'passed' (every check finished, none failed), 'failed' (a check failed;
// checks still running do not matter), 'timeout' (the limit was reached with checks running), 'none' (no
// CI ran for this head), 'disabled' (a limit of 0) or 'unavailable' (the CI state could not be read; the
// wait is an optimisation and never blocks a review). The limit runs from the start of this run, so a
// job that queued for a runner waits only for what is left of it.
async function waitForCi({ github, owner, repo, head, runId, maxMinutes = CI_WAIT_DEFAULT_MINUTES, sleep,
  now = Date.now, logger = console, onWaiting, pollMs = CI_POLL_MS, graceMs = CI_GRACE_MS }) {
  if (maxMinutes === 0) {
    logger.log('CI wait: disabled for this repository (ci_wait_minutes 0).');
    return { outcome: 'disabled', failed: [], pending: [], total: 0, finished: 0, deadline: null };
  }
  const waitStarted = now();
  let deadline, settled, workflowId;
  try {
    const { data: current } = await github.rest.actions.getWorkflowRun({ owner, repo, run_id: runId });
    workflowId = current.workflow_id;
    const started = Date.parse(current.run_started_at || current.created_at);
    deadline = (Number.isFinite(started) ? started : waitStarted) + maxMinutes * 60000;
    // created_at is the event's time, also on a re-run, whose run_started_at is the re-run's.
    const created = Date.parse(current.created_at || current.run_started_at);
    settled = (Number.isFinite(created) ? created : waitStarted) + graceMs;
  } catch (error) {
    logger.log(`::warning::CI wait skipped: the CI state of this run could not be read (${error.message}); reviewing without waiting.`);
    return { outcome: 'unavailable', failed: [], pending: [], total: 0, finished: 0, deadline: null };
  }
  let announced = false;
  for (;;) {
    let summary;
    try {
      const runs = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, head_sha: head, per_page: 100 });
      summary = summarizeCi(runs, { workflowId, runId });
    } catch (error) {
      logger.log(`::warning::CI wait skipped: the CI state of head ${head.slice(0, 7)} could not be read (${error.message}); reviewing without waiting.`);
      return { outcome: 'unavailable', failed: [], pending: [], total: 0, finished: 0, deadline };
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
