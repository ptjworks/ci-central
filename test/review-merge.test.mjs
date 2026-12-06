import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { mergeFindings, titleTokens } = require('../review-action/src/review-merge.js');

const finding = (id, title, { file = 'src/a.ts', line = 10, side = 'new', priority = 'P2' } = {}) =>
  ({ id, priority, file, side, line, title, status: 'open' });
const shape = (groups) => groups.map((group) => group.members.map((member) => member.id).join('+'));

test('titles become words of three or more characters, dotted parts and adjacent CJK pairs', () => {
  assert.deepEqual([...titleTokens('确认框 selected.files_included 为 v1')],
    ['确认', '认框', 'selected.files_included', 'selected', 'files_included']);
  assert.equal(titleTokens('').size, 0);
});

test('on the same line one shared word is enough, and none is not', () => {
  assert.deepEqual(shape(mergeFindings([{ id: 'A', findings: [finding('A1', '重试拒绝会锁死写入')] },
    { id: 'B', findings: [finding('B1', '重放被拒绝后写入被永久锁定')] }])), ['A1+B1']);
  assert.deepEqual(shape(mergeFindings([{ id: 'A', findings: [finding('A1', '等待循环未容忍空结果')] },
    { id: 'B', findings: [finding('B1', '异步关机失败不告警')] }])).sort(), ['A1', 'B1']);
});

test('on the same line one shared word is enough however long the titles are', () => {
  const long = (word, filler) => `${word} ${Array.from({ length: 70 }, (_, i) => `${filler}${i}`).join(' ')}`;
  assert.deepEqual(shape(mergeFindings([{ id: 'A', findings: [finding('A1', long('tenant_id', 'alpha'))] },
    { id: 'B', findings: [finding('B1', long('tenant_id', 'beta'))] }])), ['A1+B1']);
});

test('the further apart two findings sit, the more alike their titles must be', () => {
  const near = (line, title) => mergeFindings([{ id: 'A', findings: [finding('A1', '列表就绪判断依赖共享类名')] },
    { id: 'B', findings: [finding('B1', title, { line })] }]);
  // Likeness 1/20: enough within two lines, not at four; 3/18 is enough up to five lines.
  assert.deepEqual(shape(near(12, '列表加载未绑定本次请求')), ['A1+B1']);
  assert.equal(near(14, '列表加载未绑定本次请求').length, 2);
  assert.deepEqual(shape(near(14, '列表就绪不绑定本次加载')), ['A1+B1']);
  assert.equal(near(16, '列表就绪不绑定本次加载').length, 2);
});

test('the same title far apart merges, another file or side never on lines alone', () => {
  const title = '复制与超限的业务码未声明为预期错误';
  assert.deepEqual(shape(mergeFindings([{ id: 'A', findings: [finding('A1', title)] },
    { id: 'B', findings: [finding('B1', title, { line: 400 })] }])), ['A1+B1']);
  assert.equal(mergeFindings([{ id: 'A', findings: [finding('A1', title)] },
    { id: 'B', findings: [finding('B1', title, { file: 'src/b.ts' })] }]).length, 2);
  assert.equal(mergeFindings([{ id: 'A', findings: [finding('A1', '旧值写回')] },
    { id: 'B', findings: [finding('B1', '旧值丢失', { side: 'old' })] }]).length, 2);
  // One lane may quote the removed line and another the new one: a title this alike merges across sides.
  assert.deepEqual(shape(mergeFindings([{ id: 'A', findings: [finding('A1', title)] },
    { id: 'B', findings: [finding('B1', title, { side: 'old', line: 8 })] }])), ['A1+B1']);
});

test('a group holds one finding per lane, and a finding must match every member', () => {
  // A1 and A2 sit at the same place; B1 joins the better match only.
  const twoOfA = mergeFindings([{ id: 'A', findings: [finding('A1', '租户未校验'), finding('A2', '缓存未失效')] },
    { id: 'B', findings: [finding('B1', '缓存不会失效')] }]);
  assert.deepEqual(shape(twoOfA), ['A2+B1', 'A1']);
  // B1 is near both A1 and C1, which are eight lines apart and unlike: no chain of three.
  const chain = mergeFindings([{ id: 'A', findings: [finding('A1', '导出失败未重试', { line: 10 })] },
    { id: 'B', findings: [finding('B1', '导出失败时清单未写回', { line: 14 })] },
    { id: 'C', findings: [finding('C1', '清单未写回磁盘', { line: 18 })] }]);
  assert.deepEqual(shape(chain), ['A1+B1', 'C1']);
});

test('a group takes its most severe priority and title, and groups sort by agreement, then priority', () => {
  const groups = mergeFindings([
    { id: 'A', findings: [finding('A1', '缓存键漏掉租户', { priority: 'P2' }), finding('A2', '时限只在分块间检查', { line: 80, priority: 'P2' })] },
    { id: 'B', findings: [finding('B1', '缓存键缺少租户', { priority: 'P1' }), finding('B2', '删除没有确认', { line: 300, priority: 'P0' })] },
    { id: 'C', findings: [finding('C1', '缓存键漏掉租户隔离', { priority: 'P3' })] },
  ]);
  assert.deepEqual(shape(groups), ['A1+B1+C1', 'B2', 'A2']);
  assert.equal(groups[0].priority, 'P1');
  assert.equal(groups[0].title, '缓存键缺少租户');
  assert.deepEqual(groups[0].members.map((member) => `${member.lane}:${member.priority}`), ['A:P2', 'B:P1', 'C:P3']);
  // Nothing is dropped.
  assert.equal(groups.reduce((sum, group) => sum + group.members.length, 0), 5);
});
