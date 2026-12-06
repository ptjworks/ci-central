'use strict';

const { formatFileList, safeText, idTag } = require('./review-report.js');
const { mergeFindings } = require('./review-merge.js');

const MARKER = '<!-- ai-pr-review-status:v1 -->';
const labels = { running: '主模型运行中', complete: '已生成，证据格式已校验',
  reused: '复用当前提交的有效证据', failed: '审核未生成', partial: '输出不完整，不计入 quorum',
  publication_failed: '结果发布失败，不计入 quorum',
  cross: '本供应商未产生可用审核，同模型经另一供应商运行中',
  cross_model: '本供应商未产生可用审核，另一供应商的兜底模型运行中',
  account: 'key 未能服务，同模型换同一 Secret 槽位的下一把 key 运行中',
  slow_resend: '首次请求输出过慢已中止，同模型在同一供应商重发中',
  last_resort: '两家套餐额度都已用完，最后兜底运行中',
  quota: '供应商额度用尽，审核未生成',
  unchanged: '复用此前提交的有效证据，未请求模型', incremental: '增量审核运行中',
  skipped: '无可审查的文本补丁，未请求模型',
  waiting_ci: '等待 CI 结果，未请求模型', ci_failed: 'CI 未通过，未请求模型' };
const VALID_STATES = new Set(['complete', 'reused', 'unchanged']);
const cell = (text) => String(text ?? '').replace(/[|`<>\r\n]/g, ' ');

// The quota-degrade gate (the owner's decision, 2026-12-05): when fewer than `min` lanes are valid but at
// least one is, and every other lane failed only because a quota or balance ran out, the round passes,
// labelled as degraded. A lane that failed for any other reason keeps the gate closed.
function quorumOutcome({ valid, quotaOnly, total, min }) {
  const degraded = valid < min && valid >= 1 && valid + quotaOnly === total;
  return { met: valid >= min || degraded, degraded };
}

// What a valid lane's record says about this round (2026-12-06, after resume #676 took 15 rounds in 3 h):
// how many findings are new on this head and how many earlier ones stay open without being reported
// again, and which files keep producing new findings round after round. New findings are the ids the
// round handed out (from the lane's previous `next`); a finding first reported on an earlier head keeps
// that head, one reported again on this head carries it.
const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
const HOT_FILE_HEADS = 3;
function tallyFindings(record, previousNext = 1, { full = true } = {}) {
  if (!record || !Array.isArray(record.findings)) return null;
  const number = (id) => Number(/^[A-Z](\d+)$/.exec(id ?? '')?.[1] ?? 0);
  const fresh = record.findings.filter((finding) => finding.status === 'open' && number(finding.id) >= previousNext);
  const byFile = new Map();
  for (const finding of record.findings) {
    if (!finding.file || !finding.head) continue;
    if (!byFile.has(finding.file)) byFile.set(finding.file, new Set());
    byFile.get(finding.file).add(finding.head);
  }
  const hot = [...new Set(fresh.map((finding) => finding.file))]
    .map((file) => ({ file, heads: byFile.get(file)?.size ?? 0 }))
    .filter((entry) => entry.heads >= HOT_FILE_HEADS);
  return {
    fresh: Object.fromEntries(PRIORITIES.map((priority) => [priority, fresh.filter((finding) => finding.priority === priority).length])
      .filter(([, count]) => count)),
    freshCount: fresh.length,
    // Only a full review decides what it did not report again; an incremental round carries the earlier
    // mark on findings it re-checked and left open, so its count would be stale.
    notReported: full ? record.findings.filter((finding) => finding.status === 'open' && finding.note === '完整审核没有再次报告').length : 0,
    hot,
  };
}

// The cross-lane merge of the valid lanes' open findings (review-merge.js): the groups two or three lanes
// reported come first, in a table; the ones a single lane reported follow, folded. At most MERGED_ROWS
// rows of each kind keep the summary well inside GitHub's comment limit; the rest stay in the lane comments.
const MERGED_ROWS = 30;
const SUMMARY_LIMIT = 60000;
const openFindings = (record) => Array.isArray(record?.findings) ? record.findings.filter((finding) => finding.status === 'open') : null;
// A group's place is its most severe finding's; a finding carried from an earlier commit keeps that
// commit's line, and the row says which commit.
function mergedRows(groups, lanes, head) {
  const earlier = (group) => typeof group.head === 'string' && group.head !== head
    ? `（提交 ${group.head.slice(0, 7).replace(/[^0-9a-f]/g, '')} 的行号）` : '';
  return groups.map((group) => `| ${group.members.length}/${lanes} | ${cell(group.priority)} | \`${cell(group.file)}:${Number(group.line) || ''}\``
    + `${group.side === 'old' ? '（删除侧）' : ''}${earlier(group)} | ${safeText(String(group.title ?? ''))} | `
    + `${group.members.map((member) => `${idTag(member.id)}${member.priority === group.priority ? '' : `（${cell(member.priority)}）`}`).join(' · ')} |`);
}
function mergedParagraph(valid, head, { singles = true } = {}) {
  const reviewed = valid.filter(([, row]) => Array.isArray(row.open));
  if (reviewed.length < 2) return [];
  const groups = mergeFindings(reviewed.map(([id, row]) => ({ id, findings: row.open })));
  if (!groups.length) return [];
  const agreed = groups.filter((group) => group.members.length > 1);
  const alone = groups.filter((group) => group.members.length === 1);
  const count = groups.reduce((sum, group) => sum + group.members.length, 0);
  const header = ['| 几路报告 | 优先级 | 位置 | 问题 | 各路编号 |', '|---|---|---|---|---|'];
  const more = (shown, all) => all.length > shown ? [`另有 ${all.length - shown} 组未列出，见各 Lane 评论。`] : [];
  return ['', `三路合并：本轮有效的 ${reviewed.length} 路共有 ${count} 条未关闭的发现，合并为 ${groups.length} 组，`
    + (agreed.length ? `其中 ${agreed.length} 组是两路以上各自报告的同一个问题，更可能是真问题，建议先看。` : '没有两路以上报告的同一个问题。')
    + '同一文件里行号相近且标题相近，或标题高度相近，算作同一个问题。这里只合并展示，各 Lane 评论里的发现不变；一组的优先级取各路中最高的，括号里是报得较低的那一路。',
  ...(agreed.length ? ['', ...header, ...mergedRows(agreed.slice(0, MERGED_ROWS), reviewed.length, head), ...more(MERGED_ROWS, agreed)] : []),
  ...(alone.length && singles ? ['', `<details><summary>只有一路报告的 ${alone.length} 组</summary>`, '', ...header,
    ...mergedRows(alone.slice(0, MERGED_ROWS), reviewed.length, head), '', ...more(MERGED_ROWS, alone), '</details>'] : []),
  ...(alone.length && !singles ? ['', `只有一路报告的 ${alone.length} 组未列出，见各 Lane 评论。`] : []), ''];
}

// `initial` sets a lane's first row: a skipped lane shows the earlier review it reuses and why,
// and a lane reviewing incrementally or in full for a reason says so from the start.
function createStatusPublisher({ github, owner, repo, pullNumber, head, workflow, runUrl, runId,
  lanes, files = [], initial = new Map(), comments, quorum, logger }) {
  const textFiles = (files ?? []).filter((file) => file.patchAvailable).sort((a, b) => a.risk - b.risk
    || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((file) => file.name);
  const rows = new Map(lanes.map((lane) => {
    const first = initial.get(lane.id) ?? {};
    if (first.state && !Object.hasOwn(labels, first.state)) throw new Error('Unknown lane/status transition.');
    return [lane.id, { primary: lane.model.id, state: first.state ?? 'running', served: first.served ?? null,
      detail: first.detail ?? null, coverage: first.coverage ?? null, findings: null, open: openFindings(first.record) }];
  }));
  const summaries = comments.filter((item) => item.user?.login === 'github-actions[bot]' && item.body?.split(/\r?\n/, 1)[0] === MARKER);
  let comment = summaries.at(-1);
  let queue = Promise.resolve();
  let skipped = false;
  // While an automatic review waits for CI (review-ci-wait.js) the lanes about to review show the wait,
  // and a failed CI leaves them showing why no model was asked; `ciNote` says what CI is doing.
  const heldForCi = new Map();
  let ciNote = null;
  function coverageCell(row) {
    if (!VALID_STATES.has(row.state)) return '—';
    if (files === null || !row.coverage) return '未记录';
    const { reviewed, carried } = row.coverage;
    const count = textFiles.filter((file) => reviewed.has(file)).length;
    return `${count}/${textFiles.length}${carried ? `（含此前轮次 ${carried}）` : ''}`;
  }
  function coverageParagraph(valid) {
    if (files === null || !valid.length) return [];
    const unknown = valid.filter(([, row]) => !row.coverage).map(([id]) => id);
    if (unknown.length === valid.length) return ['', '覆盖：本轮有效的各路都还没有覆盖记录，暂不统计。', ''];
    const missing = textFiles.filter((file) => !valid.some(([, row]) => row.coverage?.reviewed.has(file)));
    const summary = missing.length
      ? `覆盖：有文本改动的 ${textFiles.length} 个文件中，${missing.length} 个没有任何一路声明审过：${formatFileList(missing)}`
      : `覆盖：有文本改动的 ${textFiles.length} 个文件都至少有一路声明审过`;
    return ['', `${summary}${unknown.length ? `（Lane ${unknown.join('、')} 的覆盖没有记录，未计入）` : ''}。`,
      '声明审过是模型自报：文件提供给了模型，且模型说审过或有通过校验的发现落在其中；不代表逐行看过。', ''];
  }
  function findingsParagraph(valid) {
    const tallied = valid.filter(([, row]) => row.state === 'complete' && row.findings);
    if (!tallied.length) return [];
    const lane = ([id, { findings }]) => `Lane ${id} 新增 ${findings.freshCount} 条`
      + (findings.freshCount ? `（${Object.entries(findings.fresh).map(([priority, count]) => `${priority} ${count}`).join('、')}）` : '')
      + (findings.notReported ? `，此前报告、本轮没有再报告 ${findings.notReported} 条` : '');
    const hot = new Map();
    for (const [, { findings }] of tallied) {
      for (const { file, heads } of findings.hot) hot.set(file, Math.max(hot.get(file) ?? 0, heads));
    }
    const hotFiles = [...hot].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3);
    return ['', `本轮发现：${tallied.map(lane).join('；')}。各条详见对应 Lane 的评论。`,
      ...(hotFiles.length ? [`${hotFiles.map(([file, heads]) => `\`${cell(file)}\`（${heads} 个提交）`).join('、')} 在多个提交上都出现了新发现。`
        + '如果是修一处又带出一处，先整体复核这部分设计，一次改掉同一类问题，再推送。'] : []), ''];
  }
  function body({ singles = true } = {}) {
    const valid = [...rows].filter(([, row]) => VALID_STATES.has(row.state));
    const quotaOnly = [...rows].filter(([, row]) => row.state === 'quota').length;
    const degraded = Boolean(quorum) && quorumOutcome({ valid: valid.length, quotaOnly, total: lanes.length, min: quorum }).degraded;
    return [MARKER, `<!-- ai-pr-review-status-head:${head} workflow:${workflow} run:${runId} -->`,
      '## AI 审核 · 当前提交状态', '', `提交：\`${head}\` · [本轮运行](${runUrl})`,
      `中央版本：\`${workflow}\``, '', '| Lane | 主模型 | 当前状态 | 实际服务模型 | 声明审过 |', '|---|---|---|---|---|',
      ...lanes.map((lane) => { const row = rows.get(lane.id); return `| ${lane.id} | ${cell(row.primary)} | ${labels[row.state]}${row.detail ? `（${cell(row.detail)}）` : ''} | ${cell(row.served || (row.state === 'reused' ? '见该 Lane 评论' : '—'))} | ${coverageCell(row)} |`; }),
      '', ...(ciNote ? [ciNote, ''] : []), ...(skipped ? ['本提交没有可审查的文本补丁（二进制、纯重命名或补丁不可用），未请求模型；这不是审核失败，也不代表已审核或已批准。']
        : [`有效发布：${valid.length}/${lanes.length}${quorum ? `；至少需要 ${quorum} 路` : ''}。`,
          ...(degraded ? [`额度降级放行：其余 Lane 均因额度或余额用完未生成，本轮 ${valid.length} 路有效即可（门槛 ${quorum}）。`] : []),
          ...coverageParagraph(valid),
          ...findingsParagraph(valid),
          ...mergedParagraph(valid, head, { singles }),
          'quorum 表示本次审核证据已生成，不表示模型结论正确或人工批准。']),
      '尚未完成的 Lane 可能仍显示历史提交的评论；以本表的完整提交 SHA 和本轮运行链接为准。',
      '本表记录最后一次观测状态；若运行被取消，最终运行状态以链接为准。',
    ].join('\n');
  }
  function publish() {
    queue = queue.then(async () => {
      // Every asynchronous update checks freshness; the same-PR latest-wins job
      // concurrency additionally cancels old executions before new ones begin.
      const { data: pull } = await github.rest.pulls.get({ owner, repo, pull_number: pullNumber });
      if (pull.head.sha !== head || pull.state !== 'open') return;
      let text = body();
      if (text.length > SUMMARY_LIMIT) text = body({ singles: false });
      if (comment) {
        ({ data: comment } = await github.rest.issues.updateComment({ owner, repo, comment_id: comment.id, body: text }));
      } else {
        ({ data: comment } = await github.rest.issues.createComment({ owner, repo, issue_number: pullNumber, body: text }));
      }
      for (const old of summaries) {
        if (old.id === comment.id || old.removed) continue;
        try {
          await github.rest.issues.deleteComment({ owner, repo, comment_id: old.id });
          old.removed = true;
        } catch { logger.log('Duplicate bot status summary could not be removed.'); }
      }
    }).catch(() => logger.log('Current-head status summary could not be published; lane evidence remains independent.'));
    return queue;
  }
  // `record` is the lane's record when its review is valid; its open findings feed the cross-lane merge.
  return { publish, update(lane, state, served = null, detail = null, coverage = null, findings = null, record = null) {
    if (!rows.has(lane) || !Object.hasOwn(labels, state)) throw new Error('Unknown lane/status transition.');
    rows.set(lane, { ...rows.get(lane), state, served, detail, coverage, findings, open: openFindings(record) });
    return publish();
  }, holdForCi(laneIds, state, note) {
    if (!['waiting_ci', 'ci_failed'].includes(state)) throw new Error('Unknown CI hold state.');
    for (const lane of laneIds) {
      if (!rows.has(lane)) throw new Error('Unknown lane/status transition.');
      if (!heldForCi.has(lane)) heldForCi.set(lane, rows.get(lane));
      rows.set(lane, { ...rows.get(lane), state, served: null, detail: null });
    }
    ciNote = note ?? null;
    return publish();
  }, releaseCi(note = null) {
    for (const [lane, row] of heldForCi) rows.set(lane, row);
    heldForCi.clear();
    ciNote = note;
  }, skip() {
    skipped = true;
    for (const [lane, row] of rows) rows.set(lane, { ...row, state: 'skipped', served: null });
    return publish();
  } };
}

module.exports = { createStatusPublisher, quorumOutcome, tallyFindings, MARKER };
