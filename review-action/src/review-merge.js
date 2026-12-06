'use strict';

// Cross-lane merge (plan v3, 2026-12-06): the lanes review independently, and a problem two or three of
// them report on their own is more often real. In NebulaLab's 11-06..12-05 history a later commit changed
// the lines of 81% of the P0/P1 findings several lanes reported, against 50% of those one lane reported.
// The status summary groups the open findings of the valid lanes and orders the groups by how many lanes
// agree. Nothing is dropped: every lane's finding is in exactly one group, the group takes its most severe
// priority, and each lane's own comment stays as it is.

const PRIORITY_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };
const rank = (priority) => PRIORITY_ORDER[priority] ?? 4;
// Two findings of different lanes report the same problem when they are in the same file and either sit
// near each other on the same side with titles alike enough for that distance (the further apart, the
// more alike: on the same line any shared word is enough, however long the titles), or have titles at
// least `titleAlone` alike wherever they sit, on either side (one lane may quote the removed line and
// another the new one; carried findings keep the line of their own head). Tuned on 11-06..12-05 history.
const MERGE_RULE = { near: [{ lines: 0, likeness: Number.MIN_VALUE }, { lines: 2, likeness: 0.05 }, { lines: 5, likeness: 0.15 }],
  titleAlone: 0.5 };

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
// Words of three or more characters, with a dotted identifier also split into its parts, and every pair
// of adjacent CJK characters: Chinese titles have no spaces, so single characters would match almost anything.
function titleTokens(title) {
  const tokens = new Set();
  for (const [word] of String(title ?? '').toLowerCase().matchAll(/[a-z_][a-z0-9_.]+|[\u3400-\u9fff\uf900-\ufaff]+/g)) {
    if (CJK.test(word[0])) {
      for (let i = 0; i + 1 < word.length; i++) tokens.add(word.slice(i, i + 2));
      continue;
    }
    for (const part of new Set([word, ...word.split('.')])) if (part.length > 2) tokens.add(part);
  }
  return tokens;
}
function likeness(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  return shared / (a.size + b.size - shared);
}

function sameProblem(a, b, rule = MERGE_RULE) {
  if (a.finding.file !== b.finding.file) return null;
  const score = likeness(a.tokens, b.tokens);
  const { line: lineA, side: sideA } = a.finding;
  const { line: lineB, side: sideB } = b.finding;
  const distance = Number.isSafeInteger(lineA) && Number.isSafeInteger(lineB) && sideA === sideB ? Math.abs(lineA - lineB) : null;
  if (distance !== null && rule.near.some(({ lines, likeness: least }) => distance <= lines && score >= least)) return { score, distance };
  if (score >= rule.titleAlone) return { score, distance: distance ?? Infinity };
  return null;
}

// `lanes` is [{ id, findings }] for each valid lane, in lane order; `findings` are the lane's open
// findings. A group holds at most one finding per lane, and a finding joins a group only when it
// reports the same problem as every finding already in it, so near places do not chain into one.
// Findings are taken most severe first, so each group's first finding carries its priority and title.
function mergeFindings(lanes, rule = MERGE_RULE) {
  const laneOrder = new Map(lanes.map(({ id }, index) => [id, index]));
  const items = lanes.flatMap(({ id, findings }) => (findings ?? []).map((finding) => ({ lane: id, finding,
    tokens: titleTokens(finding.title) })));
  items.sort((a, b) => rank(a.finding.priority) - rank(b.finding.priority)
    || laneOrder.get(a.lane) - laneOrder.get(b.lane)
    || String(a.finding.file).localeCompare(String(b.finding.file))
    || (a.finding.line ?? 0) - (b.finding.line ?? 0)
    || String(a.finding.id).localeCompare(String(b.finding.id)));
  const groups = [];
  for (const item of items) {
    let best = null;
    for (const group of groups) {
      if (group.members.some((member) => member.lane === item.lane)) continue;
      const matches = group.members.map((member) => sameProblem(member, item, rule));
      if (matches.some((match) => !match)) continue;
      const score = Math.min(...matches.map((match) => match.score));
      const distance = Math.max(...matches.map((match) => match.distance));
      if (!best || score > best.score || (score === best.score && distance < best.distance)) best = { group, score, distance };
    }
    if (best) best.group.members.push(item);
    else groups.push({ members: [item] });
  }
  return groups.map(({ members }) => ({
    priority: members[0].finding.priority,
    file: members[0].finding.file,
    line: members[0].finding.line,
    side: members[0].finding.side,
    head: members[0].finding.head,
    title: members[0].finding.title,
    members: members.toSorted((a, b) => laneOrder.get(a.lane) - laneOrder.get(b.lane))
      .map(({ lane, finding }) => ({ lane, id: finding.id, priority: finding.priority })),
  })).sort((a, b) => b.members.length - a.members.length || rank(a.priority) - rank(b.priority)
    || String(a.file).localeCompare(String(b.file)) || (a.line ?? 0) - (b.line ?? 0));
}

module.exports = { mergeFindings, titleTokens, MERGE_RULE };
