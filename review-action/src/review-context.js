'use strict';

const SEPARATOR = '\n\n---\n\n';
const ISSUE_BUDGET = 20000;
const ISSUE_EXCERPT_CHARS = 6000;
const isTestFile = (name) => /(^|\/)(tests?|__tests__|__mocks__)\//.test(name)
  || /\.(test|spec)\.[cm]?[jt]sx?$/.test(name) || /(^|\/)test_[^/]+\.py$/.test(name) || /_test\.(go|py|rs)$/.test(name);

function riskOrder(name) {
  if (/(^|\/)(dist|build|generated|coverage)\/|\.min\.js$|\.map$/.test(name)) return 5;
  if (isTestFile(name)) return 3;
  if (/^review-action\/src\//.test(name)) return 0;
  if (/(^|\/)(auth|permissions?|migrations?|security|licenses?)(\/|\.)|\.github\/workflows\//i.test(name)) return 0;
  if (/schema|protocol|manifest|package\.json|Cargo\.toml|Dockerfile/i.test(name)) return 1;
  if (/\.(md|txt)$/.test(name)) return 4;
  return 2;
}

function hunks(file) {
  if (typeof file.after_image === 'string') {
    const code = file.after_image.split('\n');
    return [{ text: '[Complete head-side workflow source; removed/base diff is not supplied.]\n'
      + code.map((line, index) => `${index + 1} | ${line}`).join('\n'),
    complete: true, ranges: [[1, code.length]], old_ranges: [], code, new_code: code, old_code: [] }];
  }
  const patch = file.patch;
  if (!patch) return [{ text: '[binary or patch unavailable]', ranges: [], old_ranges: [], code: [], new_code: [], old_code: [] }];
  const lines = patch.split('\n');
  const headers = lines.flatMap((line, index) => /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line) ? [index] : []);
  // An unlocated patch can still be shown, but cannot substantiate line-number findings.
  if (!headers.length) return [{ text: patch, ranges: [], old_ranges: [], code: lines.map((line) => line.slice(1)), new_code: [], old_code: [] }];
  return headers.map((start, index) => {
    const chunk = lines.slice(start, headers[index + 1] ?? lines.length);
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(chunk[0]);
    const first = Number(match[3]);
    const count = match[4] === undefined ? 1 : Number(match[4]);
    const oldFirst = Number(match[1]);
    const oldCount = match[2] === undefined ? 1 : Number(match[2]);
    const observedNew = chunk.slice(1).filter((line) => /^[ +]/.test(line)).length;
    const observedOld = chunk.slice(1).filter((line) => /^[ \-]/.test(line)).length;
    return { text: chunk.join('\n'), complete: observedNew === count && observedOld === oldCount,
      ranges: observedNew ? [[first, first + observedNew - 1]] : [],
      old_ranges: observedOld ? [[oldFirst, oldFirst + observedOld - 1]] : [],
      new_code: chunk.slice(1).filter(line => /^[ +]/.test(line)).map(line => line.slice(1)),
      old_code: chunk.slice(1).filter(line => /^[ \-]/.test(line)).map(line => line.slice(1)),
      code: chunk.slice(1).filter((line) => /^[ +\-]/.test(line)).map((line) => line.slice(1)) };
  });
}

function packDiff(files, budget, { extra = false } = {}) {
  const blocks = [];
  const coverage = [];
  let used = 0;
  const ordered = [...files].sort((a, b) => riskOrder(a.filename) - riskOrder(b.filename));
  for (const file of ordered) {
    const prefix = `File: ${file.filename}\nStatus: ${file.status}; +${file.additions} -${file.deletions}`
      + (extra ? ' (its complete PR change only; unchanged since the reviewed commit and supplied because this lane has not reviewed it before)\n' : '\n');
    const candidates = hunks(extra ? { patch: file.patch } : file);
    const selected = [];
    for (const hunk of candidates) {
      if (hunk.complete === false) continue;
      const cost = (selected.length ? 1 : prefix.length + (blocks.length ? SEPARATOR.length : 0)) + hunk.text.length;
      if (used + cost > budget) continue;
      selected.push(hunk);
      used += cost;
    }
    if (selected.length) blocks.push(prefix + selected.map((hunk) => hunk.text).join('\n'));
    coverage.push({ file: file.filename, status: file.status, supplied_hunks: selected.length,
      total_hunks: candidates.length, patch_available: Boolean(file.patch),
      mode: !extra && typeof file.after_image === 'string' ? 'head_source' : 'patch',
      ranges: selected.flatMap((hunk) => hunk.ranges), old_ranges: selected.flatMap((hunk) => hunk.old_ranges),
      hunks: selected.map(({ text, ...evidence }) => evidence),
      code: selected.flatMap((hunk) => hunk.code) });
  }
  const text = blocks.join(SEPARATOR);
  const omittedFiles = coverage.filter((file) => !file.supplied_hunks);
  const omittedHunks = coverage.reduce((sum, file) => sum + file.total_hunks - file.supplied_hunks, 0);
  return { text, kept: blocks.length, packedChars: text.length, omitted: omittedFiles.length,
    omittedHunks, coverage, manifest: coverage.map(({ code, ranges, old_ranges, hunks, ...metadata }) => metadata) };
}

// Sharding (R1, 2026-12-06): a full review whose single request would be larger than a model's
// request limit is split into parts the same lane reviews separately, each a pack of packDiff's shape,
// so evidence is checked against exactly the part that was supplied. Files are grouped by directory,
// by an import or include line naming another changed file, and a test with the file it tests; groups
// are packed first-fit into parts, a group too large for one part goes file by file, and a file too
// large for one part goes hunk by hunk. What does not fit `maxShards` parts is left out in risk order
// and counted, never dropped silently. The same input always gives the same parts.
const MANIFEST_ALLOWANCE = 220;
const GENERIC_STEMS = new Set(['index', 'main', 'utils', 'util', 'types', 'type', 'mod', 'lib', 'init', '__init__', 'common',
  'helpers', 'helper', 'config', 'constants', 'test', 'tests', 'spec', 'setup', 'app', 'core', 'base', 'default']);
const IMPORT_LINE = /^[+ -]?\s*(import\b|from\s+\S+\s+import\b|export\s+.*\bfrom\b|(const|let|var)\s+.*=\s*require\(|require\(|#include\b|use\s+|mod\s+|@import\b|source\s|include\s)/;
const stemOf = (name) => {
  const base = name.split('/').pop().replace(/\.[^.]+$/, '').replace(/\.(test|spec)$/, '');
  return base.replace(/^test_/, '').replace(/_test$/, '');
};
const shardGroupDir = (name) => name.split('/').slice(0, -1).slice(0, 2).join('/') || '.';

function shardGroups(units) {
  const parent = units.map((_, index) => index);
  const find = (index) => { while (parent[index] !== index) index = parent[index] = parent[parent[index]]; return index; };
  const join = (left, right) => { const a = find(left); const b = find(right); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
  const byDir = new Map();
  const byStem = new Map();
  units.forEach((unit, index) => {
    const dir = shardGroupDir(unit.file.filename);
    if (byDir.has(dir)) join(byDir.get(dir), index); else byDir.set(dir, index);
    const stem = stemOf(unit.file.filename).toLowerCase();
    if (stem.length >= 4 && !GENERIC_STEMS.has(stem)) byStem.set(stem, [...(byStem.get(stem) ?? []), index]);
  });
  // A stem shared by many files says nothing about which one is meant.
  for (const [stem, indexes] of byStem) if (indexes.length > 3) byStem.delete(stem);
  for (const [, indexes] of byStem) for (const index of indexes.slice(1)) join(indexes[0], index);
  units.forEach((unit, index) => {
    for (const hunk of unit.selected) {
      for (const line of hunk.text.split('\n')) {
        if (!IMPORT_LINE.test(line)) continue;
        for (const token of line.toLowerCase().match(/[a-z0-9_-]{4,}/g) ?? []) {
          for (const other of byStem.get(token) ?? []) if (other !== index) join(index, other);
        }
      }
    }
  });
  const groups = new Map();
  units.forEach((unit, index) => {
    if (!unit.selected.length) return;
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(unit);
  });
  const byPath = (a, b) => a.file.filename < b.file.filename ? -1 : a.file.filename > b.file.filename ? 1 : 0;
  return [...groups.values()].map((members) => members.sort(byPath))
    .sort((a, b) => Math.min(...a.map((unit) => unit.risk)) - Math.min(...b.map((unit) => unit.risk)) || byPath(a[0], b[0]));
}

function shardPack(entries) {
  const blocks = entries.map(({ unit, hunks: selected }) => unit.prefix + selected.map((hunk) => hunk.text).join('\n'));
  const coverage = entries.map(({ unit, hunks: selected }) => ({ file: unit.file.filename, status: unit.file.status,
    supplied_hunks: selected.length, total_hunks: unit.all.length, patch_available: Boolean(unit.file.patch) || typeof unit.file.after_image === 'string',
    mode: typeof unit.file.after_image === 'string' ? 'head_source' : 'patch',
    ranges: selected.flatMap((hunk) => hunk.ranges), old_ranges: selected.flatMap((hunk) => hunk.old_ranges),
    hunks: selected.map(({ text, ...evidence }) => evidence), code: selected.flatMap((hunk) => hunk.code) }));
  const text = blocks.join(SEPARATOR);
  return { text, kept: blocks.length, packedChars: text.length, omitted: 0,
    omittedHunks: coverage.reduce((sum, file) => sum + file.total_hunks - file.supplied_hunks, 0), coverage,
    manifest: coverage.map(({ code, ranges, old_ranges, hunks: _, ...metadata }) => metadata) };
}

// One pack for the whole review from the parts that were reviewed: a file split across parts is one
// entry again, and every file of the pull request that no part supplied is listed with no hunks.
function mergeShardPacks(files, packs) {
  const supplied = new Map();
  for (const pack of packs) {
    for (const file of pack.coverage) {
      const earlier = supplied.get(file.file);
      supplied.set(file.file, earlier ? { ...earlier, supplied_hunks: earlier.supplied_hunks + file.supplied_hunks,
        ranges: [...earlier.ranges, ...file.ranges], old_ranges: [...earlier.old_ranges, ...file.old_ranges],
        hunks: [...earlier.hunks, ...file.hunks], code: [...earlier.code, ...file.code] } : file);
    }
  }
  const ordered = [...files].sort((a, b) => riskOrder(a.filename) - riskOrder(b.filename));
  const coverage = ordered.map((file) => supplied.get(file.filename) ?? { file: file.filename, status: file.status, supplied_hunks: 0,
    total_hunks: hunks(file).length, patch_available: Boolean(file.patch) || typeof file.after_image === 'string',
    mode: typeof file.after_image === 'string' ? 'head_source' : 'patch', ranges: [], old_ranges: [], hunks: [], code: [] });
  const kept = coverage.filter((file) => file.supplied_hunks).length;
  return { text: '', kept, packedChars: packs.reduce((sum, pack) => sum + pack.packedChars, 0), omitted: coverage.length - kept,
    omittedHunks: coverage.reduce((sum, file) => sum + file.total_hunks - file.supplied_hunks, 0), coverage,
    manifest: coverage.map(({ code, ranges, old_ranges, hunks: _, ...metadata }) => metadata) };
}

function packShards(files, { perShard, maxShards, totalBudget = Infinity }) {
  const units = files.map((file) => {
    const all = hunks(file);
    return { file, all, risk: riskOrder(file.filename), selected: [],
      prefix: `File: ${file.filename}\nStatus: ${file.status}; +${file.additions} -${file.deletions}\n` };
  });
  const ordered = [...units].sort((a, b) => a.risk - b.risk);
  const sizeOf = (unit, hunk, first) => (first ? unit.prefix.length + SEPARATOR.length + MANIFEST_ALLOWANCE : 1) + hunk.text.length;
  let total = Math.floor(Math.min(totalBudget, perShard * maxShards * 0.9));
  let parts = [];
  for (let attempt = 0; attempt < 6; attempt++, total = Math.floor(total * 0.9)) {
    // The same choice packDiff makes: complete hunks in risk order while the total lasts. A hunk that
    // could never fit one part on its own is left out.
    let used = 0;
    for (const unit of ordered) {
      unit.selected = [];
      for (const hunk of unit.all) {
        if (hunk.complete === false || !unit.file.patch && typeof unit.file.after_image !== 'string') continue;
        const cost = sizeOf(unit, hunk, !unit.selected.length);
        if (sizeOf(unit, hunk, true) > perShard || used + cost > total) continue;
        unit.selected.push(hunk);
        used += cost;
      }
    }
    parts = [];
    const open = (size = 0) => { const part = { size, entries: [] }; parts.push(part); return part; };
    const place = (part, unit, selected) => {
      part.entries.push({ unit, hunks: selected });
      part.size += selected.reduce((sum, hunk, index) => sum + sizeOf(unit, hunk, index === 0), 0);
    };
    const unitSize = (unit, selected = unit.selected) => selected.reduce((sum, hunk, index) => sum + sizeOf(unit, hunk, index === 0), 0);
    for (const group of shardGroups(units)) {
      const groupSize = group.reduce((sum, unit) => sum + unitSize(unit), 0);
      const fit = groupSize <= perShard && parts.find((part) => part.size + groupSize <= perShard);
      if (fit || groupSize <= perShard) {
        const part = fit || open();
        for (const unit of group) place(part, unit, unit.selected);
        continue;
      }
      // Too large for one part: file by file into new parts, and a file too large for one part hunk by hunk.
      let part = open();
      for (const unit of group) {
        if (unitSize(unit) <= perShard) {
          if (part.size + unitSize(unit) > perShard) part = open();
          place(part, unit, unit.selected);
          continue;
        }
        let chunk = [];
        for (const hunk of unit.selected) {
          if (chunk.length && part.size + unitSize(unit, [...chunk, hunk]) > perShard) {
            place(part, unit, chunk);
            part = open();
            chunk = [];
          } else if (!chunk.length && part.size + sizeOf(unit, hunk, true) > perShard) {
            part = open();
          }
          chunk.push(hunk);
        }
        if (chunk.length) place(part, unit, chunk);
      }
    }
    parts = parts.filter((part) => part.entries.length);
    if (parts.length <= maxShards) break;
  }
  // Six tries at a smaller total still need more parts: the parts beyond the limit are left out whole.
  const overflow = parts.slice(maxShards);
  const kept = parts.slice(0, maxShards);
  const shards = kept.map((part) => shardPack(part.entries));
  return { shards, union: mergeShardPacks(files, shards),
    overflow: { files: [...new Set(overflow.flatMap((part) => part.entries.map(({ unit }) => unit.file.filename)))],
      hunks: overflow.reduce((sum, part) => sum + part.entries.reduce((count, entry) => count + entry.hunks.length, 0), 0) } };
}

// Every changed file, the part that reviews it and up to five of its hunk headers (git puts the
// enclosing function after the second @@, which doubles as an interface summary). Within `limit`
// characters: headers go first, then the tail of the list, which is then counted instead.
function shardManifest(files, shards, limit = 20000) {
  const partsOf = new Map();
  shards.forEach((pack, index) => {
    for (const file of pack.coverage) partsOf.set(file.file, [...(partsOf.get(file.file) ?? []), index + 1]);
  });
  const headers = (file) => (file.patch || '').split('\n').filter((line) => line.startsWith('@@')).map((line) => line.slice(0, 160));
  const line = (file, count) => {
    const parts = partsOf.get(file.filename);
    const where = parts ? `part ${parts.join('+')}` : 'not supplied (over the review budget)';
    const shown = headers(file).slice(0, count);
    return `- ${file.filename} (${file.status}, +${file.additions} -${file.deletions}) · ${where}${shown.length ? ` · ${shown.join(' ; ')}` : ''}`;
  };
  const ordered = [...files].sort((a, b) => a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0);
  for (const count of [5, 2, 0]) {
    const text = ordered.map((file) => line(file, count)).join('\n');
    if (text.length <= limit) return text;
  }
  const lines = [];
  let used = 0;
  for (const file of ordered) {
    const next = line(file, 0);
    if (used + next.length + 1 > limit - 80) break;
    lines.push(next);
    used += next.length + 1;
  }
  return `${lines.join('\n')}\n- … and ${ordered.length - lines.length} more files (list cut at ${limit} characters)`;
}

// A file's whole current text as one numbered hunk, so findings may quote code around the change.
function fullTextHunk(file) {
  const code = file.full_text.split('\n');
  return { text: `[Complete current text of ${file.filename} at the head commit; line numbers are head-side.]\n`
    + code.map((line, index) => `${index + 1} | ${line}`).join('\n'),
  complete: true, ranges: [[1, code.length]], old_ranges: [], code, new_code: code, old_code: [], full_text: true };
}

// Incremental material: every file's since-review patch hunks first, in risk order, then the
// complete current text of each changed file while the budget lasts. The runner reviews in full
// whenever any of it is left out (quality first: an incremental review never sees less of a changed
// file than its whole text). The result has packDiff's shape, so evidence is validated the same
// way against exactly what was supplied.
function packIncremental(files, budget) {
  const ordered = [...files].sort((a, b) => riskOrder(a.filename) - riskOrder(b.filename));
  const prefix = (file) => `File: ${file.filename}\nStatus: ${file.status}; +${file.additions} -${file.deletions}`
    + ` (its complete PR change${file.scope === 'pr' ? ': the commits since the reviewed one could not be compared on their own'
      : file.since ? `; since the reviewed commit: ${file.since}` : ''})\n`;
  const plans = ordered.map((file) => ({ file, patch: hunks({ filename: file.filename, patch: file.patch }),
    text: typeof file.full_text === 'string' ? fullTextHunk(file) : null, context: [], selected: [] }));
  let used = 0;
  const cost = (plan, hunk) => (plan.selected.length ? 1 : prefix(plan.file).length + (used ? SEPARATOR.length : 0)) + hunk.text.length;
  for (const plan of plans) {
    for (const hunk of plan.patch) {
      if (hunk.complete === false || used + cost(plan, hunk) > budget) continue;
      used += cost(plan, hunk);
      plan.selected.push(hunk);
    }
  }
  for (const plan of plans.filter(({ text }) => text).sort((a, b) => a.file.full_text.length - b.file.full_text.length)) {
    if (used + cost(plan, plan.text) > budget) continue;
    used += cost(plan, plan.text);
    plan.selected.push(plan.text);
    plan.context = [plan.text];
  }
  const blocks = plans.filter((plan) => plan.selected.length).map((plan) => prefix(plan.file) + plan.selected.map((hunk) => hunk.text).join('\n'));
  const coverage = plans.map(({ file, patch, text, context, selected }) => ({ file: file.filename, status: file.status, supplied_hunks: selected.length,
    total_hunks: patch.length + (text ? 1 : 0), patch_available: Boolean(file.patch) || context.length > 0,
    mode: context.length ? 'patch+head_text' : 'patch',
    ranges: selected.flatMap((hunk) => hunk.ranges), old_ranges: selected.flatMap((hunk) => hunk.old_ranges),
    hunks: selected.map(({ text: hunkText, ...evidence }) => evidence), code: selected.flatMap((hunk) => hunk.code) }));
  const text = blocks.join(SEPARATOR);
  return { text, kept: blocks.length, packedChars: text.length, omitted: coverage.filter((file) => !file.supplied_hunks).length,
    omittedHunks: coverage.reduce((sum, file) => sum + file.total_hunks - file.supplied_hunks, 0), coverage,
    manifest: coverage.map(({ code, ranges, old_ranges, hunks: _, ...metadata }) => metadata) };
}

function packIncrementalExtras(core, files, budget, fullMaterialChars) {
  const remaining = Math.min(budget, fullMaterialChars) - core.packedChars - SEPARATOR.length;
  if (!files.length || remaining <= 0 || core.omittedHunks || !core.kept) return core;
  const extras = packDiff(files, remaining, { extra: true });
  if (!extras.kept) return core;
  const text = core.text + SEPARATOR + extras.text;
  const supplied = extras.coverage.filter((file) => file.supplied_hunks);
  return { ...core, text, kept: core.kept + extras.kept, packedChars: text.length,
    omittedHunks: core.omittedHunks + supplied.reduce((sum, file) => sum + file.total_hunks - file.supplied_hunks, 0),
    coverage: [...core.coverage, ...supplied], manifest: [...core.manifest, ...extras.manifest.filter((file) => file.supplied_hunks)],
    extraFiles: new Set(supplied.map((file) => file.file)) };
}

async function enrichWorkflows({ github, owner, repo, head, files, logger }) {
  const enriched = [];
  for (const file of files) {
    // This replaces a large removal-only context with the exact current workflow,
    // not arbitrary repository/document retrieval and not another model call.
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file.filename) && file.status !== 'removed'
        && (file.patch?.length || 0) > 20000 && file.deletions > 3 * Math.max(1, file.additions)) {
      try {
        const { data } = await github.rest.repos.getContent({ owner, repo, path: file.filename, ref: head });
        if (data.type === 'file' && data.encoding === 'base64' && data.size <= 30000) {
          const source = Buffer.from(data.content, 'base64').toString('utf8').replace(/\r\n/g, '\n');
          const formattedSize = source.split('\n').reduce((sum, line, index) => sum + line.length + String(index + 1).length + 4, 90);
          if (source.trim() && !source.includes('\0') && source.length <= 20000 && formattedSize < file.patch.length) {
            enriched.push({ ...file, after_image: source }); continue;
          }
        }
      } catch {
        logger.log('Workflow head-source enrichment unavailable; retaining the bounded original patch.');
      }
    }
    enriched.push(file);
  }
  return enriched;
}

function excerpt(text, limit, note = '\n[Middle omitted by the issue-context budget; this is not the complete issue.]\n') {
  if (text.length <= limit) return { text, truncated: false };
  if (limit < note.length) return { text: note.slice(0, Math.max(0, limit)), truncated: true };
  const available = Math.max(0, limit - note.length);
  const head = Math.ceil(available / 2);
  return { text: text.slice(0, head) + note + text.slice(text.length - (available - head)), truncated: true };
}

async function collectIssues({ github, owner, repo, pull, commits, logger, budget = ISSUE_BUDGET, excerptChars = ISSUE_EXCERPT_CHARS }) {
  const sources = [pull.title || '', pull.body || '', ...commits.map((commit) => commit.commit?.message || '')];
  const escapedRepo = `${owner}/${repo}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ownLink = new RegExp(`https://github\\.com/${escapedRepo}/issues/(\\d+)`, 'g');
  const all = [...new Set(sources.flatMap((text) => [
    ...[...text.matchAll(/(?:^|[^A-Za-z0-9_/])#(\d+)\b/g)].map((match) => Number(match[1])),
    ...[...text.matchAll(ownLink)].map((match) => Number(match[1])),
  ]))];
  const numbers = all.slice(0, 10);
  const manifest = [];
  const blocks = [];
  let remaining = budget;
  for (const number of numbers) {
    if (remaining < 300) { manifest.push({ number, state: 'budget_omitted' }); continue; }
    try {
      const { data: issue } = await github.rest.issues.get({ owner, repo, issue_number: number });
      if (issue.pull_request) { manifest.push({ number, state: 'pull_request_reference' }); continue; }
      const header = `\n### Issue #${number}: ${issue.title}\n`;
      const result = excerpt(issue.body || '', Math.min(excerptChars, Math.max(0, remaining - header.length)));
      const block = header + result.text + '\n';
      remaining -= block.length;
      blocks.push(block);
      manifest.push({ number, state: result.truncated ? 'excerpt' : 'complete' });
    } catch {
      // URLs, API bodies and credentials do not belong in diagnostic messages.
      logger.log(`Referenced issue #${number} is unavailable; review coverage records the gap.`);
      manifest.push({ number, state: 'unavailable' });
    }
  }
  return { text: blocks.join(''), manifest, omitted_references: Math.max(0, all.length - numbers.length) };
}

// Haiku's input tokens for a request's text (system prompt and user message), estimated without a tokenizer
// (R1 replay, 2026-12-06): a least-squares fit over 39 real Go Haiku requests, 7 whole PRs and 32 parts of
// resume-form-assistant-plugin #676, #677 and #656. A CJK character costs about 1.2 tokens and any other
// character about 0.4; the requests ran 1.25-2.65 characters per token, so characters alone cannot tell a
// 90,000-token request from a 150,000-token one. The fit was 22% high to 8.5% low on those requests.
// Hangul is counted with CJK (no Korean request was in the fit; a syllable is about one token or more).
const CJK = /[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯　-〿]/g;
function estimateTokens(text) {
  const value = String(text ?? '');
  const cjk = value.match(CJK)?.length ?? 0;
  return Math.ceil(1.2 * cjk + 0.4 * (value.length - cjk)) + 3000;
}

module.exports = { packDiff, packIncremental, packIncrementalExtras, packShards, mergeShardPacks, shardManifest, riskOrder,
  collectIssues, excerpt, hunks, enrichWorkflows, estimateTokens };
