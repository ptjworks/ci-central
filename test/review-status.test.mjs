import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createStatusPublisher, MARKER } = require('../review-action/src/review-status.js');
const head = 'a'.repeat(40);
function fixture({ stale = false, fail = false, comments = [], files, initial } = {}) {
  const writes = [], logs = [], deleted = [];
  let comment;
  const github = { rest: {
    pulls: { get: async () => ({ data: { state: 'open', head: { sha: stale ? 'b'.repeat(40) : head } } }) },
    issues: { createComment: async ({ body }) => {
      if (fail) throw new Error('PRIVATE');
      comment = { id: 1, body }; writes.push(body); return { data: comment };
    }, updateComment: async ({ body, comment_id }) => { writes.push(body); return { data: { id: comment_id, body } }; },
      deleteComment: async ({ comment_id }) => { deleted.push(comment_id); } },
  } };
  const publisher = createStatusPublisher({ github, owner: 'TshyGO', repo: 'sample', pullNumber: 1,
    head, workflow: 'c'.repeat(40), runUrl: 'https://github.com/TshyGO/sample/actions/runs/1', runId: 1,
    lanes: ['A', 'B', 'C'].map((id) => ({ id, model: { id: 'primary-' + id } })),
    comments, files, initial, quorum: 2, logger: { log: (text) => logs.push(text) } });
  return { publisher, writes, logs, deleted };
}
test('one current-head summary distinguishes running, cross-provider and completed lanes', async () => {
  const { publisher, writes } = fixture();
  await publisher.publish();
  assert.ok(writes[0].startsWith(MARKER));
  assert.ok(writes[0].includes(head));
  assert.ok(writes[0].includes('主模型运行中'));
  await publisher.update('A', 'complete', 'primary-A');
  await publisher.update('B', 'cross', 'fallback-B');
  assert.ok(writes.at(-1).includes('| A | primary-A | 已生成，证据格式已校验 | primary-A |'));
  assert.ok(writes.at(-1).includes('| B | primary-B | 本供应商未产生可用审核，同模型经另一供应商运行中 | fallback-B |'));
  await publisher.update('B', 'complete', 'fallback-B');
  await publisher.update('C', 'failed');
  assert.ok(writes.at(-1).includes('有效发布：2/3；至少需要 2 路'));
  assert.ok(writes.at(-1).includes('不表示模型结论正确或人工批准'));
});
test('status updates never write against an obsolete head', async () => {
  const { publisher, writes } = fixture({ stale: true });
  await publisher.publish();
  await publisher.update('A', 'complete', 'primary-A');
  assert.equal(writes.length, 0);
});
test('coverage unions valid lanes, counts carried files and excludes patchless changes', async () => {
  const files = [{ name: 'a', patchAvailable: true, risk: 0 }, { name: 'b', patchAvailable: true, risk: 2 },
    { name: 'binary', patchAvailable: false, risk: 2 }];
  const { publisher, writes } = fixture({ files });
  await publisher.publish();
  assert.ok(!writes.at(-1).includes('覆盖：'));
  assert.ok(writes.at(-1).includes('| Lane | 主模型 | 当前状态 | 实际服务模型 | 声明审过 |\n|---|---|---|---|---|'));
  await publisher.update('A', 'complete', null, null, { reviewed: new Set(['a', 'binary']), carried: 1 });
  await publisher.update('B', 'failed', null, null, { reviewed: new Set(['b']), carried: 0 });
  assert.match(writes.at(-1), /\| A .* \| 1\/2（含此前轮次 1） \|/);
  assert.match(writes.at(-1), /\| B .* \| — \|/);
  assert.ok(writes.at(-1).includes('覆盖：有文本改动的 2 个文件中，1 个没有任何一路声明审过：`b`。'));
  await publisher.update('B', 'unchanged', null, null, { reviewed: new Set(['b']), carried: 0 });
  await publisher.update('C', 'reused');
  assert.match(writes.at(-1), /\| B .* \| 1\/2 \|/);
  assert.match(writes.at(-1), /\| C .* \| 未记录 \|/);
  assert.ok(writes.at(-1).includes('覆盖：有文本改动的 2 个文件都至少有一路声明审过（Lane C 的覆盖没有记录，未计入）。\n声明审过是模型自报：文件提供给了模型，且模型说审过或有通过校验的发现落在其中；不代表逐行看过。'));
  await publisher.skip();
  assert.ok(!writes.at(-1).includes('覆盖：'));
});

test('coverage gaps are ordered by risk and name and list at most 15 paths', async () => {
  const names = Array.from({ length: 16 }, (_, index) => `f${String(index).padStart(2, '0')}`);
  const files = [...names.toReversed().map((name) => ({ name, patchAvailable: true, risk: 2 })),
    { name: 'z', patchAvailable: true, risk: 0 }];
  const initial = new Map([['A', { state: 'reused' }], ['C', { state: 'complete', coverage: { reviewed: new Set(), carried: 0 } }]]);
  const { publisher, writes } = fixture({ files, initial });
  await publisher.publish();
  assert.ok(writes[0].includes(`覆盖：有文本改动的 17 个文件中，17 个没有任何一路声明审过：${['z', ...names.slice(0, 14)].map((name) => '\`' + name + '\`').join('、')} 等（Lane A 的覆盖没有记录，未计入）。`));
});
test('all valid lanes with unknown coverage produce one coverage line', async () => {
  const files = [{ name: 'a', patchAvailable: true, risk: 0 }];
  const initial = new Map([['A', { state: 'reused' }], ['B', { state: 'complete' }],
    ['C', { state: 'failed', coverage: { reviewed: new Set(['a']), carried: 0 } }]]);
  const { publisher, writes } = fixture({ files, initial });
  await publisher.publish();
  const lines = writes[0].split('\n');
  assert.deepEqual(lines.filter((line) => line.startsWith('覆盖：') || line.startsWith('声明审过是模型自报')),
    ['覆盖：本轮有效的各路都还没有覆盖记录，暂不统计。']);
  assert.match(writes[0], /\| A .* \| 未记录 \|/);
  assert.match(writes[0], /\| B .* \| 未记录 \|/);
});
test('duplicate summaries are reconciled without deleting human comments or quoted markers', async () => {
  const comments = [
    { id: 1, user: { login: 'github-actions[bot]' }, body: MARKER + '\nold' },
    { id: 2, user: { login: 'github-actions[bot]' }, body: MARKER + '\nnewer' },
    { id: 3, user: { login: 'human' }, body: MARKER + '\nhuman' },
    { id: 4, user: { login: 'github-actions[bot]' }, body: 'Quoted: ' + MARKER },
  ];
  const { publisher, deleted } = fixture({ comments });
  await publisher.publish();
  await publisher.update('A', 'complete', 'primary-A');
  assert.deepEqual(deleted, [1]);
});
test('a summary publication failure does not become a lane/model retry', async () => {
  const { publisher, writes, logs } = fixture({ fail: true });
  await assert.doesNotReject(publisher.publish());
  assert.equal(writes.length, 0);
  assert.ok(logs.length);
  assert.ok(!logs.join('').includes('PRIVATE'));
});
// The quota-degrade gate (the owner's decision, 2026-12-05): one valid lane passes the round when every
// other lane failed only because a quota or balance ran out.
const { quorumOutcome } = require('../review-action/src/review-status.js');
test('quorumOutcome passes one valid lane only when every other lane ran out of quota', () => {
  assert.deepEqual(quorumOutcome({ valid: 1, quotaOnly: 2, total: 3, min: 2 }), { met: true, degraded: true });
  assert.deepEqual(quorumOutcome({ valid: 1, quotaOnly: 1, total: 3, min: 2 }), { met: false, degraded: false });
  assert.deepEqual(quorumOutcome({ valid: 0, quotaOnly: 3, total: 3, min: 2 }), { met: false, degraded: false });
  assert.deepEqual(quorumOutcome({ valid: 2, quotaOnly: 1, total: 3, min: 2 }), { met: true, degraded: false });
  assert.deepEqual(quorumOutcome({ valid: 3, quotaOnly: 0, total: 3, min: 2 }), { met: true, degraded: false });
});
test('the status table names a quota-degraded pass', async () => {
  const { publisher, writes } = fixture();
  await publisher.update('A', 'quota');
  await publisher.update('B', 'complete', 'gemini-4-hydrogen via google');
  await publisher.update('C', 'quota');
  assert.ok(writes.at(-1).includes('有效发布：1/3；至少需要 2 路。\n额度降级放行：其余 Lane 均因额度或余额用完未生成，本轮 1 路有效即可（门槛 2）。'));
  await publisher.update('C', 'failed');
  assert.ok(!writes.at(-1).includes('额度降级放行'));
});
// After resume #676 took 15 full rounds in 3 h (2026-12-06): the summary says what each valid lane found
// new on this head, what stays open without being reported again, and which files keep producing new
// findings on several commits.
const { tallyFindings } = require('../review-action/src/review-status.js');
const finding = (id, priority, file, head, extra = {}) => ({ id, priority, file, head, status: 'open', ...extra });
const h = (n) => String(n).repeat(40);
const record = { next: 7, findings: [
  finding('A1', 'P2', 'src/x.js', h(1)),
  finding('A2', 'P1', 'src/x.js', h(2), { note: '完整审核没有再次报告' }),
  finding('A3', 'P2', 'src/y.js', h(2), { status: 'answered' }),
  finding('A4', 'P1', 'src/x.js', h(3)),
  finding('A5', 'P2', 'src/y.js', h(3)),
  finding('A6', 'P2', 'src/x.js', h(3)),
] };
test('tallyFindings counts new ids by priority, open findings not reported again and hot files', () => {
  assert.deepEqual(tallyFindings(record, 4), { fresh: { P1: 1, P2: 2 }, freshCount: 3, notReported: 1,
    hot: [{ file: 'src/x.js', heads: 3 }] });
  assert.deepEqual(tallyFindings(record, 7), { fresh: {}, freshCount: 0, notReported: 1, hot: [] });
  // An incremental round carries the earlier full review's mark, so it counts none.
  assert.equal(tallyFindings(record, 4, { full: false }).notReported, 0);
  assert.equal(tallyFindings(null, 1), null);
  assert.equal(tallyFindings({ findings: 'broken' }, 1), null);
});
test('the summary lists new findings per complete lane and a root-cause hint for hot files', async () => {
  const { publisher, writes } = fixture();
  await publisher.update('A', 'complete', 'primary-A', null, null, tallyFindings(record, 4));
  await publisher.update('B', 'complete', 'primary-B', null, null, tallyFindings(record, 7));
  await publisher.update('C', 'reused');
  const text = writes.at(-1);
  assert.ok(text.includes('本轮发现：Lane A 新增 3 条（P1 1、P2 2），此前报告、本轮没有再报告 1 条；Lane B 新增 0 条，此前报告、本轮没有再报告 1 条。'));
  assert.ok(!text.includes('Lane C 新增'));
  assert.ok(text.includes('`src/x.js`（3 个提交） 在多个提交上都出现了新发现。'));
  assert.ok(text.includes('先整体复核这部分设计，一次改掉同一类问题，再推送。'));
  assert.ok(!/可以合并/.test(text));
  await publisher.update('A', 'failed');
  await publisher.update('B', 'complete', 'primary-B', null, null, tallyFindings(record, 7));
  assert.ok(!writes.at(-1).includes('在多个提交上都出现了新发现'));
});
const laneRecord = (...findings) => ({ findings: findings.map(([id, priority, line, title, status = 'open', at = head]) =>
  ({ id, priority, file: 'src/a.ts', side: 'new', line, title, status, head: at })) });
test('the summary merges the valid lanes\' open findings, agreed problems first, singles folded', async () => {
  const { publisher, writes } = fixture({ initial: new Map([['C', { state: 'reused',
    record: laneRecord(['C1', 'P2', 41, '缓存键漏掉租户'], ['C2', 'P2', 300, '回复 @someone | 不在 `表格`', 'answered'],
      ['C3', 'P0', 500, '旧提交报告的问题', 'open', 'b'.repeat(40)]) }]]) });
  await publisher.update('A', 'complete', 'primary-A', null, null, null, laneRecord(['A1', 'P2', 40, '缓存键缺少租户'],
    ['A2', 'P1', 90, '删除前 @owner 没有确认 | <b>x</b>']));
  assert.ok(writes.at(-1).includes('三路合并：本轮有效的 2 路共有 4 条未关闭的发现，合并为 3 组，其中 1 组是两路以上各自报告的同一个问题'));
  await publisher.update('B', 'complete', 'primary-B', null, null, null, laneRecord(['B1', 'P1', 40, '缓存键缺少租户隔离']));
  const text = writes.at(-1);
  assert.ok(text.includes('三路合并：本轮有效的 3 路共有 5 条未关闭的发现，合并为 3 组'));
  assert.ok(text.includes('| 3/3 | P1 | `src/a.ts:40` | 缓存键缺少租户隔离 | `A1`（P2） · `B1` · `C1`（P2） |'));
  assert.ok(text.includes('<details><summary>只有一路报告的 2 组</summary>'));
  // A finding carried from an earlier commit keeps that commit's line, and the row says so.
  assert.ok(text.includes('| 1/3 | P0 | `src/a.ts:500`（提交 bbbbbbb 的行号） | 旧提交报告的问题 | `C3` |'));
  // Model titles cannot mention anyone, break the table or carry HTML; answered findings are left out.
  assert.ok(text.includes('| 1/3 | P1 | `src/a.ts:90` | 删除前 @\u200bowner 没有确认 \\| &lt;b&gt;x&lt;/b&gt; | `A2` |'));
  assert.ok(!text.includes('C2'));
  assert.ok(text.indexOf('本轮发现') < 0 || text.indexOf('三路合并') > text.indexOf('本轮发现'));
  // A lane that failed afterwards leaves the merge; one valid lane leaves nothing to merge.
  await publisher.update('B', 'failed');
  assert.ok(writes.at(-1).includes('本轮有效的 2 路'));
  await publisher.update('C', 'failed');
  assert.ok(!writes.at(-1).includes('三路合并'));
});
test('a valid lane without a record is left out of the merge, and an oversized summary drops the singles table', async () => {
  const { publisher, writes } = fixture();
  await publisher.update('A', 'complete', 'primary-A', null, null, null, laneRecord(['A1', 'P2', 1, '缓存键漏掉租户']));
  await publisher.update('B', 'reused');
  assert.ok(!writes.at(-1).includes('三路合并'));
  // Titles that nothing merges (lines 50 apart, no shared word), long enough after escaping that 30
  // single-lane rows pass the limit: the singles table gives way to a count.
  const many = (lane, offset) => laneRecord(...Array.from({ length: 60 }, (_, i) => [`${lane}${i + 1}`, 'P2', i * 100 + offset,
    `${lane}${i}${'*'.repeat(1100)}`]));
  await publisher.update('B', 'complete', 'primary-B', null, null, null, many('B', 1));
  await publisher.update('C', 'complete', 'primary-C', null, null, null, many('C', 51));
  const text = writes.at(-1);
  assert.ok(text.includes('三路合并：本轮有效的 3 路共有 121 条未关闭的发现，合并为 121 组，没有两路以上报告的同一个问题。'));
  assert.ok(text.includes('只有一路报告的 121 组未列出，见各 Lane 评论。'));
  assert.ok(!text.includes('<details>'));
  assert.ok(text.length <= 60000, String(text.length));
});
// Option C (2026-12-06): an automatic review waits for CI and does not run when CI failed.
test('a CI wait holds the lanes about to review and restores them after', async () => {
  const initial = new Map([['C', { state: 'unchanged', detail: '提交 1234567 的审核' }]]);
  const { publisher, writes } = fixture({ initial });
  await publisher.holdForCi(['A', 'B'], 'waiting_ci', 'CI 还在运行（已结束 1/3），审核最多等到北京时间 20:10。');
  assert.match(writes.at(-1), /\| A \| primary-A \| 等待 CI 结果，未请求模型 \|/);
  assert.match(writes.at(-1), /\| B \| primary-B \| 等待 CI 结果，未请求模型 \|/);
  assert.match(writes.at(-1), /\| C \| primary-C \| 复用此前提交的有效证据，未请求模型（提交 1234567 的审核） \|/);
  const table = writes.at(-1).indexOf('| C |'), note = writes.at(-1).indexOf('CI 还在运行'), tally = writes.at(-1).indexOf('有效发布：');
  assert.ok(table < note && note < tally, writes.at(-1));
  publisher.releaseCi('开审时这些 CI 仍在运行（已等满 10 分钟）：Desktop。');
  await publisher.publish();
  assert.match(writes.at(-1), /\| A \| primary-A \| 主模型运行中 \|/);
  assert.ok(writes.at(-1).includes('开审时这些 CI 仍在运行（已等满 10 分钟）：Desktop。'));
  assert.ok(!writes.at(-1).includes('CI 还在运行'));
  publisher.releaseCi();
  await publisher.publish();
  assert.ok(!writes.at(-1).includes('CI 仍在运行'));
});
test('a failed CI marks the held lanes and says why no model was asked', async () => {
  const { publisher, writes } = fixture();
  await publisher.holdForCi(['A', 'B', 'C'], 'waiting_ci', 'waiting');
  await publisher.holdForCi(['A', 'B', 'C'], 'ci_failed', 'CI 未通过：Test。本轮未审核，未请求模型。');
  assert.match(writes.at(-1), /\| A \| primary-A \| CI 未通过，未请求模型 \|/);
  assert.ok(writes.at(-1).includes('CI 未通过：Test。本轮未审核，未请求模型。'));
  assert.ok(!writes.at(-1).includes('waiting'));
  // A second hold keeps the original rows: releasing would bring back the running lanes, not the wait.
  publisher.releaseCi();
  await publisher.publish();
  assert.match(writes.at(-1), /\| A \| primary-A \| 主模型运行中 \|/);
});
