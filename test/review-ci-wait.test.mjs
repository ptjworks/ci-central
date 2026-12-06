import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { waitForCi, summarizeCi, CI_WAIT_DEFAULT_MINUTES, CI_WAIT_MAX_MINUTES } = require('../review-action/src/review-ci-wait.js');

const head = 'a'.repeat(40);
const T0 = Date.parse('2026-12-06T12:00:00Z');
const OWN_WORKFLOW = 999;
let nextId = 100;
const run = (name, { event = 'pull_request', status = 'completed', conclusion = 'success', workflow = name.length, at = T0 } = {}) =>
  ({ id: nextId++, name, event, status, conclusion: status === 'completed' ? conclusion : null, workflow_id: workflow,
    head_sha: head, created_at: new Date(at).toISOString() });

// `listings` is what each successive listing returns (the last repeats); the clock only moves in sleep.
function fixture(listings, { startedAt = T0, clock = T0, listError, runError } = {}) {
  let now = clock, listed = 0;
  const calls = [], sleeps = [], logs = [], waiting = [];
  const github = {
    rest: { actions: {
      getWorkflowRun: async ({ run_id }) => {
        calls.push(`run ${run_id}`);
        if (runError) throw runError;
        return { data: { id: run_id, workflow_id: OWN_WORKFLOW, run_started_at: new Date(startedAt).toISOString(), created_at: new Date(startedAt).toISOString() } };
      },
      listWorkflowRunsForRepo: 'workflow-runs',
    } },
    paginate: async (which, parameters) => {
      calls.push(`list ${which} ${parameters.head_sha}`);
      if (listError) throw listError;
      return listings[Math.min(listed++, listings.length - 1)];
    },
  };
  const options = (extra = {}) => ({ github, owner: 'ptjworks', repo: 'sample', head, runId: 1, maxMinutes: 10,
    now: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms; },
    logger: { log: (...xs) => logs.push(xs.join(' ')) }, onWaiting: (state) => waiting.push(state), ...extra });
  return { options, calls, sleeps, logs, waiting, now: () => now };
}

test('defaults match the design', () => {
  assert.equal(CI_WAIT_DEFAULT_MINUTES, 10);
  assert.equal(CI_WAIT_MAX_MINUTES, 15);
});

test('CI that already passed starts the review at once', async () => {
  const f = fixture([[run('Test'), run('Desktop')]], { clock: T0 + 90000 });
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'passed');
  assert.deepEqual(f.sleeps, []);
  assert.deepEqual(f.waiting, []);
  assert.deepEqual(f.calls, ['run 1', `list workflow-runs ${head}`]);
});

test('one failed check ends the wait even while others still run', async () => {
  const f = fixture([[run('Test', { conclusion: 'failure' }), run('Desktop', { status: 'in_progress' }), run('Lint', { conclusion: 'timed_out', workflow: 40 })]]);
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'failed');
  assert.deepEqual(result.failed, ['Test', 'Lint']);
  assert.deepEqual(result.pending, ['Desktop']);
  assert.deepEqual(f.sleeps, []);
});

test('a startup failure counts as failed', async () => {
  const f = fixture([[run('Test', { conclusion: 'startup_failure' })]]);
  assert.equal((await waitForCi(f.options())).outcome, 'failed');
});

test('pending CI is polled every 30 seconds until it passes, announcing the wait once', async () => {
  const f = fixture([
    [run('Test', { status: 'queued' }), run('Desktop', { status: 'in_progress' })],
    [run('Test'), run('Desktop', { status: 'in_progress' })],
    [run('Test'), run('Desktop')],
  ]);
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'passed');
  assert.deepEqual(f.sleeps, [30000, 30000]);
  assert.equal(f.waiting.length, 1);
  assert.deepEqual(f.waiting[0], { total: 2, finished: 0, pending: ['Test', 'Desktop'], deadline: T0 + 10 * 60000 });
});

test('the wait ends at run start plus the limit with the checks still running', async () => {
  const f = fixture([[run('Test'), run('Desktop', { status: 'in_progress' })]], { startedAt: T0, clock: T0 + 60000 });
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'timeout');
  assert.deepEqual(result.pending, ['Desktop']);
  assert.equal(f.now(), T0 + 10 * 60000);
  // The last sleep is cut to the deadline, not a full poll interval past it.
  assert.ok(f.sleeps.every((ms) => ms <= 30000));
  assert.equal(f.sleeps.reduce((a, b) => a + b, 0), 9 * 60000);
});

test('a run that queued past its deadline starts the review without waiting', async () => {
  const f = fixture([[run('Desktop', { status: 'in_progress' })]], { startedAt: T0, clock: T0 + 11 * 60000 });
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'timeout');
  assert.deepEqual(f.sleeps, []);
  assert.deepEqual(f.waiting, []);
});

test('only pull_request and push runs of other workflows count as CI', async () => {
  const runs = [
    run('AI PR Review', { workflow: OWN_WORKFLOW, status: 'in_progress' }),
    run('Focused tests', { event: 'workflow_dispatch', conclusion: 'failure' }),
    run('Nightly', { event: 'schedule', conclusion: 'failure' }),
    run('Comment bot', { event: 'issue_comment', status: 'in_progress' }),
    // A pull_request_target run carries the base commit: one listed under this head belongs to a PR
    // stacked on this branch.
    run('Stacked target', { event: 'pull_request_target', conclusion: 'failure' }),
    run('Branch push', { event: 'push' }),
    run('Tests', { event: 'pull_request' }),
  ];
  const summary = summarizeCi(runs, { workflowId: OWN_WORKFLOW, runId: 1 });
  assert.deepEqual(summary, { total: 2, finished: 2, failed: [], pending: [] });
  assert.equal((await waitForCi(fixture([runs]).options())).outcome, 'passed');
});

test('the newest run of a workflow and event decides, in either direction', () => {
  const older = T0, newer = T0 + 60000;
  assert.deepEqual(summarizeCi([run('Test', { conclusion: 'failure', at: older }), run('Test', { at: newer })], { workflowId: OWN_WORKFLOW }).failed, []);
  assert.deepEqual(summarizeCi([run('Test', { at: older }), run('Test', { conclusion: 'failure', at: newer })], { workflowId: OWN_WORKFLOW }).failed, ['Test']);
  // The same workflow on two events is two checks.
  const both = summarizeCi([run('Test', { event: 'push', conclusion: 'failure' }), run('Test')], { workflowId: OWN_WORKFLOW });
  assert.equal(both.total, 2);
  assert.deepEqual(both.failed, ['Test']);
});

test('cancelled, skipped, neutral and stale runs are finished; action_required is not', () => {
  const summary = summarizeCi([
    run('A', { conclusion: 'cancelled' }), run('Bb', { conclusion: 'skipped' }), run('Ccc', { conclusion: 'neutral' }),
    run('Dddd', { conclusion: 'stale' }), run('Eeeee', { conclusion: 'action_required' }),
  ], { workflowId: OWN_WORKFLOW });
  assert.deepEqual(summary, { total: 5, finished: 4, failed: [], pending: ['Eeeee'] });
});

test('with no CI in sight the wait gives runs 60 seconds to appear, then reviews', async () => {
  const f = fixture([[]]);
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'none');
  assert.equal(f.sleeps.reduce((a, b) => a + b, 0), 60000);
  assert.deepEqual(f.waiting, []);
});

test('CI that appears within the 60 seconds is waited for', async () => {
  const f = fixture([[], [run('Test', { status: 'queued' })], [run('Test', { conclusion: 'failure' })]]);
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'failed');
  assert.equal(f.waiting.length, 1);
});

test('a limit of 0 disables the wait without an API call', async () => {
  const f = fixture([[run('Test', { status: 'in_progress' })]]);
  const result = await waitForCi(f.options({ maxMinutes: 0 }));
  assert.equal(result.outcome, 'disabled');
  assert.deepEqual(f.calls, []);
});

test('an unreadable CI state never blocks the review', async () => {
  for (const failure of [{ listError: new Error('Resource not accessible by integration') }, { runError: new Error('Not Found') }]) {
    const f = fixture([[run('Test')]], failure);
    const result = await waitForCi(f.options());
    assert.equal(result.outcome, 'unavailable');
    assert.ok(f.logs.some((line) => line.startsWith('::warning::') && line.includes('CI state')), f.logs.join('\n'));
  }
});

test('the run start falls back to created_at', async () => {
  const f = fixture([[run('Desktop', { status: 'in_progress' })]], { clock: T0 + 11 * 60000 });
  const options = f.options();
  options.github.rest.actions.getWorkflowRun = async () => ({ data: { workflow_id: OWN_WORKFLOW, created_at: new Date(T0).toISOString() } });
  assert.equal((await waitForCi(options)).outcome, 'timeout');
});

test('checks that all finished within a minute of the push are trusted only once the minute is over', async () => {
  // The first listing shows only a fast check; the slower workflow's run is listed a moment later.
  const f = fixture([[run('Fast')], [run('Fast'), run('Slow', { conclusion: 'failure' })]], { clock: T0 + 20000 });
  const result = await waitForCi(f.options());
  assert.equal(result.outcome, 'failed');
  assert.deepEqual(result.failed, ['Slow']);
  assert.deepEqual(f.sleeps, [30000]);
  assert.deepEqual(f.waiting, []);
});

test('a re-run counts the minute from the event, not from the re-run', async () => {
  const rerunAt = T0 + 30 * 60000;
  const f = fixture([[run('Test')]], { clock: rerunAt + 10000 });
  const options = f.options();
  options.github.rest.actions.getWorkflowRun = async () => ({ data: { workflow_id: OWN_WORKFLOW,
    run_started_at: new Date(rerunAt).toISOString(), created_at: new Date(T0).toISOString() } });
  const result = await waitForCi(options);
  assert.equal(result.outcome, 'passed');
  assert.deepEqual(f.sleeps, []);
});

test('a run still in progress is pending as a whole, even with a failed job inside it', () => {
  // Jobs are not read: a continue-on-error job reports failure while its run passes.
  const summary = summarizeCi([run('Test', { status: 'in_progress' })], { workflowId: OWN_WORKFLOW });
  assert.deepEqual(summary, { total: 1, finished: 0, failed: [], pending: ['Test'] });
});
