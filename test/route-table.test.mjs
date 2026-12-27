// Route-order regression: every repository config, run through the same provider failures, must try
// the same providers, models and keys in the same order and publish the same lane comment text.
// `node test/route-table.test.mjs --write` records the fixture; the default run compares against it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { runReview } = require('../review-action/src/review-runner.js');
const configDir = path.join(here, '..', 'review-action', 'config', 'repositories');
const fixture = path.join(here, 'fixtures', 'route-table.json');

// Every provider has its own base host, so a request names its provider.
// Command Code stays in the table of hosts so a stray request to it would show up as its own provider.
const base = { 'opencode-go': 'https://go.example.test/v1', 'command-code': 'https://cc.example.test/v1',
  anthropic: 'https://anthropic.example.test/v1', openai: 'https://openai.example.test/v1', google: 'https://google.example.test/v1beta' };
const providerOf = (url) => Object.keys(base).find((provider) => url.startsWith(base[provider])) ?? '?';
function slotsFor(repository) {
  const goKeys = ['go-key-1', 'go-key-2'].join('\n');
  const slotC = repository === 'TshyGO/NebulaLab'
    ? { LANE_C_KEY: ['oai-key-1', 'oai-key-2'].join('\n'), LANE_C_API_BASE: base.openai }
    : { LANE_C_KEY: goKeys, LANE_C_API_BASE: base['opencode-go'] };
  return {
    LANE_A_KEY: goKeys, LANE_A_API_BASE: base['opencode-go'],
    LANE_B_KEY: repository === 'TshyGO/NebulaLab' ? 'gemini-key\ngemini-key-2' : 'gemini-key', LANE_B_API_BASE: base.google,
    ...slotC,
  };
}

const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
const report = { summary: 'ok', reviewed_files: ['src/a.ts'], findings: [], limitations: [] };
const outcomes = {
  ok: (model) => reply(200, { model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(report), reasoning_content: 'thinking' } }], usage: { prompt_tokens: 1 } }),
  quota: (model, provider) => ({
    'opencode-go': reply(429, { error: { type: 'GoUsageLimitError', message: 'weekly usage limit reached' } }),
    'command-code': reply(400, { error: { type: 'invalid_request_error', message: 'You have insufficient credits to make this request.' } }),
    anthropic: reply(402, { error: { type: 'billing_error', message: 'credit balance is too low' } }),
    openai: reply(429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }),
    google: reply(402, { error: { code: 402, status: 'FAILED_PRECONDITION', message: 'prepay balance is empty' } }),
  })[provider],
  down: () => reply(503, { error: { message: 'upstream overloaded' } }),
  auth: () => reply(401, { error: { type: 'authentication_error', message: 'invalid api key' } }),
};
// Each scenario names the outcome per provider; `keys` and `models` override it for one key or model.
const scenarios = {
  'all-ok': {},
  'go-key1-quota': { keys: { 'go-key-1': 'quota' } },
  'go-quota': { 'opencode-go': 'quota' },
  'go-down': { 'opencode-go': 'down' },
  'go-auth': { 'opencode-go': 'auth' },
  'anthropic-credit': { anthropic: 'quota' },
  'openai-key1-quota': { keys: { 'oai-key-1': 'quota' } },
  'openai-quota': { openai: 'quota' },
  'go-quota+openai-key1-quota': { 'opencode-go': 'quota', keys: { 'oai-key-1': 'quota' } },
  'all-down': { 'opencode-go': 'down', anthropic: 'down', openai: 'down', google: 'down' },
  'all-spent': { 'opencode-go': 'quota', anthropic: 'quota', openai: 'quota', google: 'quota' },
  // Lane B's last route, Gemini Helium on Google.
  'go-quota+google-down': { 'opencode-go': 'quota', google: 'down' },
  'go-anthropic-quota+google-quota': { 'opencode-go': 'quota', anthropic: 'quota', google: 'quota' },
  'first-pass-down': { models: { 'gemini-helium': 'down', 'claude-sonnet-5-5': 'down', 'gpt-6.2-sol': 'down' } },
};
const focus = { A: 'Additional focus: state changes', B: 'Additional focus: authorization', C: 'Additional focus: cross-file contracts' };
function systemOf(payload) {
  const content = payload.system ?? payload.systemInstruction?.parts ?? payload.input?.[0]?.content ?? payload.messages?.[0]?.content;
  return Array.isArray(content) ? content.map((block) => block.text).join('\n') : content ?? '';
}

async function run(config, scenarioName, runnerEnv = { RUNNER_ENVIRONMENT: 'github-hosted' }) {
  const scenario = scenarios[scenarioName];
  const [owner, repo] = config.repository.split('/');
  const attempts = { A: [], B: [], C: [] };
  const requests = [];
  const comments = [];
  const headSha = 'deadbeef'.repeat(5);
  const pull = { number: 42, title: 'Test', state: 'open', user: { login: 'octocat' }, base: { ref: 'main', sha: 'a'.repeat(40) },
    head: { ref: 'feature', sha: headSha }, body: '' };
  const files = [{ filename: 'src/a.ts', status: 'modified', additions: 2, deletions: 1, patch: '@@ -1,1 +1,2 @@\n-a\n+b\n+c' }];
  const github = {
    rest: {
      actions: {
        getWorkflowRun: async () => ({ data: { workflow_id: 1, created_at: '2026-01-01T00:00:00Z' } }),
        listWorkflowRunsForRepo: 'workflow-runs',
      },
      pulls: { get: async () => ({ data: pull }), listFiles: 'files', listCommits: 'commits' },
      repos: { getContent: async () => { throw new Error('not found'); }, compareCommitsWithBasehead: async () => { throw new Error('none'); } },
      issues: {
        get: async () => { throw new Error('not found'); }, listComments: 'comments',
        createComment: async ({ body }) => { const comment = { id: comments.length + 1, user: { login: 'github-actions[bot]' }, body }; comments.push(comment); return { data: comment }; },
        updateComment: async ({ comment_id, body }) => { const comment = comments.find(({ id }) => id === comment_id); comment.body = body; return { data: comment }; },
        deleteComment: async () => {},
      },
    },
    paginate: async (which) => which === 'workflow-runs'
      ? [{ id: 2, workflow_id: 2, event: 'pull_request', head_sha: headSha, status: 'completed', conclusion: 'success' }]
      : which === 'files' ? files : which === 'comments' ? comments : which === 'commits' ? [{ sha: headSha, commit: { message: 'test' } }] : [],
  };
  const requestChatCompletion = async ({ apiKey, baseURL, payload, protocol, proxyUrl, sessionId, slowStream, timeoutMs }) => {
    const provider = providerOf(baseURL);
    const lane = Object.keys(focus).find((id) => systemOf(payload).includes(focus[id])) ?? '?';
    requests.push({ lane, provider, protocol, proxyUrl, sessionId, slowStream, timeoutMs, payload });
    attempts[lane].push(`${provider} ${payload.model} ${apiKey}`);
    const outcome = scenario.models?.[payload.model] ?? scenario.keys?.[apiKey] ?? scenario[provider] ?? 'ok';
    return outcomes[outcome](payload.model, provider);
  };
  const env = { ...slotsFor(config.repository), ...runnerEnv, PR_REVIEW_CONFIG: JSON.stringify(config),
    PR_REVIEW_WORKFLOW_SHA: 'feedface'.repeat(5) };
  let error = null;
  try {
    await runReview({ github, env, context: { eventName: 'pull_request', payload: { pull_request: { number: 42, head: { sha: headSha } } },
      repo: { owner, repo }, serverUrl: 'https://github.com', runId: 1 },
    fetch: async () => { throw new Error('no network'); }, logger: { log: () => {} }, sdk: { requestChatCompletion }, maskSecret: () => {} });
  } catch (caught) {
    error = String(caught.message).replace(/deadbeef+/g, '<head>');
  }
  const lanes = {};
  for (const id of ['A', 'B', 'C']) {
    const body = comments.find((comment) => comment.body.startsWith(`<!-- ai-pr-review-bot:lane-${id} -->\n`))?.body;
    if (!body && !attempts[id].length) continue;
    const lines = (body || '').split('\n');
    lanes[id] = {
      attempts: attempts[id],
      status: /status=(\w+) -->/.exec(body || '')?.[1] ?? null,
      title: lines.find((line) => line.startsWith('## ')) ?? null,
      banners: lines.filter((line) => line.startsWith('> ℹ️') || line.startsWith('> ⛔')),
      footer: /<sub>(.*?) · Thinking/.exec(body || '')?.[1] ?? null,
      tried: /Tried: (.*)\.$/m.exec(body || '')?.[1] ?? null,
      action: lines.find((line) => line.startsWith('Action needed:')) ?? null,
    };
  }
  return { error, lanes, requests };
}

const results = {};
for (const file of fs.readdirSync(configDir).filter((name) => name.endsWith('.json')).sort()) {
  const config = JSON.parse(fs.readFileSync(path.join(configDir, file), 'utf8'));
  for (const name of Object.keys(scenarios)) {
    const { error, lanes } = await run(config, name);
    if (name === 'all-ok' || name === 'go-key1-quota') {
      const expectedKeys = name === 'all-ok' ? ['go-key-1'] : ['go-key-1', 'go-key-2'];
      for (const id of config.repository === 'TshyGO/NebulaLab' ? ['A'] : ['A', 'B', 'C']) {
        assert.deepEqual(lanes[id].attempts.map((attempt) => attempt.split(' ').at(-1)), expectedKeys,
          `${config.repository} Lane ${id} ${name}`);
        assert.equal(lanes[id].status, 'valid');
      }
    }
    results[`${file.replace('.json', '')} :: ${name}`] = { error, lanes };
  }
}
if (process.argv.includes('--write')) {
  fs.mkdirSync(path.dirname(fixture), { recursive: true });
  fs.writeFileSync(fixture, JSON.stringify(results, null, 1) + '\n');
  console.log(`wrote ${Object.keys(results).length} route-table cases to ${path.relative(process.cwd(), fixture)}`);
} else {
  const expected = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  let failures = 0;
  for (const key of new Set([...Object.keys(expected), ...Object.keys(results)])) {
    const want = JSON.stringify(expected[key]);
    const got = JSON.stringify(results[key]);
    if (want !== got) {
      failures++;
      if (failures <= 5) console.log(`FAIL ${key}\n  expected ${want}\n  actual   ${got}`);
    }
  }
  console.log(`${failures ? 'FAIL' : 'ok  '} route table: ${Object.keys(results).length - failures}/${Object.keys(results).length} cases unchanged`);
  if (failures) process.exitCode = 1;

  // Lane C outside NebulaLab on a self-hosted runner (License-Service): Step 5 goes to Go
  // directly (it is in the direct Go list, verified from szlab: 26 requests on 2026-12-02), as Chat Completions with
  // its 65,536-token ceiling, `reasoning_effort: "xhigh"` and the lane's Go session, with no slow-stream
  // check. Since 2026-12-02 Go is Lane C's only route: when it is down, Lane C asks no other provider.
  // Only Lane B goes on to Gemini Helium on Google through the szlab egress, without a Go session.
  const license = JSON.parse(fs.readFileSync(path.join(configDir, 'TshyGO__NebulaGraph-License-Service.json'), 'utf8'));
  const selfHosted = { RUNNER_ENVIRONMENT: 'self-hosted', NEBULA_REVIEW_PROXY_URL: 'http://192.168.122.1:17890' };
  const licenseFallback = await run(license, 'go-down', selfHosted);
  const { requests } = licenseFallback;
  const laneC = requests.filter((request) => request.lane === 'C');
  const ok = laneC.length === 1
    && laneC[0].provider === 'opencode-go' && laneC[0].protocol === 'openai-chat-completions' && laneC[0].proxyUrl === undefined
    && laneC[0].payload.model === 'step-5' && laneC[0].payload.max_tokens === 65536
    && laneC[0].payload.reasoning_effort === 'xhigh' && !('reasoning' in laneC[0].payload) && laneC[0].slowStream === undefined
    && laneC[0].payload.response_format?.json_schema?.strict === true
    && laneC[0].sessionId === 'TshyGO-NebulaGraph-License-Service-pr-42-lane-C'
    && requests.filter((request) => request.lane !== 'B').every((request) => request.provider === 'opencode-go');
  console.log(`${ok ? 'ok  ' : 'FAIL'} self-hosted Lane C sends Step 5 at xhigh effort to Go directly and to no other provider`);
  if (!ok) { console.log(JSON.stringify(laneC.map(({ payload, ...rest }) => ({ ...rest, model: payload.model, max_tokens: payload.max_tokens })))); process.exitCode = 1; }

  // Go rejects direct requests for Muse Ember 1.1 from szlab with RegionError.
  const laneA = requests.filter((request) => request.lane === 'A');
  const okA = laneA.length === 1
    && laneA[0].provider === 'opencode-go' && laneA[0].protocol === 'openai-responses' && laneA[0].proxyUrl === 'http://192.168.122.1:17890'
    && laneA[0].payload.model === 'muse-ember-1.1' && laneA[0].payload.max_output_tokens === 65536
    && laneA[0].payload.reasoning?.effort === 'xhigh' && laneA[0].payload.store === false
    && laneA[0].payload.text?.format?.type === 'json_schema' && laneA[0].payload.text.format.strict === true
    && laneA[0].payload.text.format.schema?.type === 'object' && !('prompt_cache_options' in laneA[0].payload)
    && laneA[0].sessionId === 'TshyGO-NebulaGraph-License-Service-pr-42-lane-A';
  console.log(`${okA ? 'ok  ' : 'FAIL'} self-hosted Lane A sends Muse Ember 1.1 at xhigh effort to Go through the approved proxy with a strict Responses schema`);
  if (!okA) { console.log(JSON.stringify(laneA.map(({ payload, ...rest }) => ({ ...rest, model: payload.model, max_output_tokens: payload.max_output_tokens })))); process.exitCode = 1; }

  const nebula = JSON.parse(fs.readFileSync(path.join(configDir, 'TshyGO__NebulaLab.json'), 'utf8'));
  const nebulaFirst = await run(nebula, 'go-down', selfHosted);
  const nebulaRegular = await run(nebula, 'first-pass-down', selfHosted);
  for (const [repository, fallback] of [[license.repository, licenseFallback], [nebula.repository, nebulaRegular]]) {
    const laneB = fallback.requests.filter((request) => request.lane === 'B');
    const isNebula = repository === nebula.repository;
    assert.deepEqual(laneB.map((request) => request.provider), isNebula ? ['google', 'opencode-go'] : ['opencode-go', 'google']);
    if (isNebula) {
      assert.deepEqual(nebulaFirst.requests.filter((request) => request.lane === 'B').map((request) => request.provider), ['google']);
      assert.equal(nebulaFirst.lanes.B.status, 'valid');
    }
    const go = laneB.find((request) => request.provider === 'opencode-go');
    const google = laneB.find((request) => request.provider === 'google');
    assert.equal(go.protocol, 'openai-chat-completions');
    assert.equal(go.payload.model, 'deepseek-v4.1-flash');
    assert.equal(go.payload.reasoning_effort, 'high');
    assert.equal(go.payload.max_tokens, 196608);
    assert.equal(go.payload.response_format?.type, 'json_schema');
    assert.equal(go.payload.response_format?.json_schema?.strict, true);
    assert.equal(go.timeoutMs, 1800000);
    assert.equal(go.proxyUrl, undefined);
    assert.equal(go.sessionId, `${repository.replace('/', '-')}-pr-42-lane-B`);
    assert.equal(google.protocol, 'google-generate-content');
    assert.equal(google.payload.model, 'gemini-helium');
    assert.equal(google.payload.generationConfig.thinkingConfig.thinkingLevel, 'HIGH');
    assert.equal(google.timeoutMs, 900000);
    assert.equal(google.proxyUrl, selfHosted.NEBULA_REVIEW_PROXY_URL);
    assert.equal(google.sessionId, undefined);
    assert.equal(fallback.lanes.B.status, 'valid');
    console.log(`ok   self-hosted ${repository} Lane B sends DeepSeek directly to Go and Gemini through szlab`);
  }
}
