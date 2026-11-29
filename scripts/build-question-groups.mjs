// 轮着显示：生成 data/question-groups.json。
// - hidden：真重复题（题干 + 选项 + 答案都一样），每组只留 id 最小的那一道，
//   其余的不再显示（题不删，只是不出）。
// - spacingPairs：同考点、题干长得像（SequenceMatcher ratio > 0.7、但不完全相同）
//   的题对，同一关里不同时出现、同一天也错开。题本身不删，只是错开。
// 用法：node scripts/build-question-groups.mjs
// 题库每次新增/改题后都要重跑一遍，再把 data/question-groups.json 一起提交。
// 注意：题干完全相同的题对不进 spacingPairs——要么是真重复（已进 hidden），
// 要么是通用题干（“下列说法正确的是”这类，题本身不同，错开它没有意义）。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const QUESTIONS_DIR = join(ROOT, 'data', 'questions');
const OUT = join(ROOT, 'data', 'question-groups.json');
const SIM_THRESHOLD = 0.7;

/* ---- SequenceMatcher ratio 的 JS 实现（与 Python difflib 同算法） ----
 * ratio = 2*M/T，M 是递归找出的最长连续匹配块总长，T 是两串长度之和。
 * autojunk 关（题干短，不用启发式去重）。 */

function longestMatch(a, b, aLo, aHi, bLo, bHi) {
  let bestI = aLo;
  let bestJ = bLo;
  let bestSize = 0;
  const bIndex = new Map();
  for (let j = bLo; j < bHi; j++) {
    const c = b[j];
    if (!bIndex.has(c)) bIndex.set(c, []);
    bIndex.get(c).push(j);
  }
  for (let i = aLo; i < aHi; i++) {
    const js = bIndex.get(a[i]);
    if (!js) continue;
    for (const j of js) {
      let k = 0;
      while (i + k < aHi && j + k < bHi && a[i + k] === b[j + k]) k++;
      if (k > bestSize) {
        bestI = i;
        bestJ = j;
        bestSize = k;
      }
    }
  }
  return { aStart: bestI, bStart: bestJ, size: bestSize };
}

function matchingBlocks(a, b) {
  const blocks = [];
  const queue = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [aLo, aHi, bLo, bHi] = queue.pop();
    const m = longestMatch(a, b, aLo, aHi, bLo, bHi);
    if (!m.size) continue;
    blocks.push(m);
    if (aLo < m.aStart && bLo < m.bStart) queue.push([aLo, m.aStart, bLo, m.bStart]);
    if (m.aStart + m.size < aHi && m.bStart + m.size < bHi) {
      queue.push([m.aStart + m.size, aHi, m.bStart + m.size, bHi]);
    }
  }
  blocks.sort((x, y) => x.aStart - y.aStart || x.bStart - y.bStart);
  return blocks;
}

export function sequenceRatio(a, b) {
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  const matches = matchingBlocks(a, b).reduce((s, blk) => s + blk.size, 0);
  return (2 * matches) / (a.length + b.length);
}

/* ---- 主逻辑（只在直接跑这个脚本时执行；测试 import sequenceRatio 时不跑） ---- */
export function main() {
const files = readdirSync(QUESTIONS_DIR).filter((f) => f.endsWith('.json')).sort();
const questions = [];
for (const f of files) {
  const arr = JSON.parse(readFileSync(join(QUESTIONS_DIR, f), 'utf8'));
  for (const q of arr) questions.push(q);
}
const byId = new Map(questions.map((q) => [q.id, q]));
console.log(`题库共 ${questions.length} 道`);

// 1）真重复：题干 + 选项集合 + 正确答案（文本）都一样。选项顺序不算——
//   同一道题选项洗过牌也还是同一道题；但答案文本不同就不算重复（比如
//   “本单元写作专题”在不同单元里答案本来就不同，那是四道不同的题）。
const answerText = (q) => (q.choices || []).find((c) => c.key === q.answer)?.text || q.answer || '';
const dupKey = (q) => [
  q.prompt || '',
  (q.choices || []).map((c) => c.text).sort().join('|'),
  answerText(q),
].join('\u0000');
const dupGroups = new Map();
for (const q of questions) {
  const k = dupKey(q);
  if (!dupGroups.has(k)) dupGroups.set(k, []);
  dupGroups.get(k).push(q.id);
}
const hidden = [];
for (const ids of dupGroups.values()) {
  if (ids.length < 2) continue;
  ids.sort();
  hidden.push(...ids.slice(1));
}
hidden.sort();
const hiddenSet = new Set(hidden);

// 2）长得像：同考点、0.7 < ratio < 1.0、不含 hidden 的题。
const byTopic = new Map();
for (const q of questions) {
  if (!byTopic.has(q.topicId)) byTopic.set(q.topicId, []);
  byTopic.get(q.topicId).push(q);
}
const pairs = [];
const pairSeen = new Set();
for (const list of byTopic.values()) {
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (hiddenSet.has(a.id) || hiddenSet.has(b.id)) continue;
      if ((a.prompt || '') === (b.prompt || '')) continue;
      const r = sequenceRatio(a.prompt || '', b.prompt || '');
      if (r <= SIM_THRESHOLD || r >= 1) continue;
      const [x, y] = [a.id, b.id].sort();
      const key = `${x}\u0000${y}`;
      if (pairSeen.has(key)) continue;
      pairSeen.add(key);
      pairs.push([x, y]);
    }
  }
}
pairs.sort((p, q) => (p[0] === q[0] ? (p[1] < q[1] ? -1 : 1) : (p[0] < q[0] ? -1 : 1)));

// 3）校验：每个 id 都在库里；每对都在同一考点；不含 hidden。
for (const id of hidden) {
  if (!byId.has(id)) throw new Error(`hidden 里有库里没有的题：${id}`);
}
for (const [a, b] of pairs) {
  if (!byId.has(a) || !byId.has(b)) throw new Error(`题对里有库里没有的题：${a} / ${b}`);
  if (byId.get(a).topicId !== byId.get(b).topicId) throw new Error(`题对不在同一考点：${a} / ${b}`);
  if (hiddenSet.has(a) || hiddenSet.has(b)) throw new Error(`题对里混进了 hidden 的题：${a} / ${b}`);
}

const out = {
  version: 1,
  generatedAt: new Date().toISOString(),
  hidden,
  spacingPairs: pairs,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n', 'utf8');

// 4）报告：按科目数一下，方便人肉核对。
const subjectOf = (id) => id.split('_')[0];
const perSubject = {};
for (const [a] of pairs) perSubject[subjectOf(a)] = (perSubject[subjectOf(a)] || 0) + 1;
console.log(`hidden（真重复，不显示）：${hidden.length} 道 -> ${hidden.join(', ') || '无'}`);
console.log(`spacingPairs（长得像，错开）：${pairs.length} 对`);
console.log('  按科目：', JSON.stringify(perSubject));
console.log(`已写 ${OUT}`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) main();
