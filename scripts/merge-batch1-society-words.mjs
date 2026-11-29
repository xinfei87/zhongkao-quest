// 第一批内容合并：社会补齐 A+B（39 考点 / 195 题）+ 英语词级闪卡（858 条）。
// 用法：node scripts/merge-batch1-society-words.mjs
// 校验后写回 data/，并更新 data/index.json、tests、sw.js 缓存版本。
// 注意：不要跑 scripts/build-data.mjs，它会从 _source 重建并抹掉社会/生物两科。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const write = (rel, data) => fs.writeFileSync(path.join(ROOT, rel), JSON.stringify(data));
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };

const A = JSON.parse(fs.readFileSync('/home/hatch/workspace/user/files/society-buqi-a.json', 'utf8'));
const B = JSON.parse(fs.readFileSync('/home/hatch/workspace/user/files/society-buqi-b.json', 'utf8'));
const WORDS = JSON.parse(fs.readFileSync('/home/hatch/workspace/user/files/english-words.json', 'utf8'));

const topics = read('data/topics/society.json');
const questions = read('data/questions/society.json');
const deps = read('data/deps/society.json');
const index = read('data/index.json');

const TOPICS = [...A.topics, ...B.topics];
const QUESTIONS = [...A.questions, ...B.questions];

// ---- 校验 ----
if (A.topics.length !== 22 || A.questions.length !== 110) fail('A 批数量不对');
if (B.topics.length !== 17 || B.questions.length !== 85) fail('B 批数量不对');
if (WORDS.length !== 858) fail('词级闪卡数量不对: ' + WORDS.length);
const seenT = new Set();
for (const t of TOPICS) {
  if (seenT.has(t.id)) fail('重复考点 id: ' + t.id);
  seenT.add(t.id);
  if (topics.some((x) => x.id === t.id)) fail('考点 id 已存在: ' + t.id);
  if (!t.description || !Array.isArray(t.mastery) || t.mastery.length < 2) fail(`考点 ${t.id} 缺 description/mastery`);
}
const seenQ = new Set();
const prompts = new Set();
const oldPrompts = new Set(questions.map((q) => q.prompt.trim()));
const dist = { A: { A: 0, B: 0, C: 0, D: 0 }, B: { A: 0, B: 0, C: 0, D: 0 } };
for (const q of QUESTIONS) {
  if (seenQ.has(q.id)) fail('重复题目 id: ' + q.id);
  seenQ.add(q.id);
  if (questions.some((x) => x.id === q.id)) fail('题目 id 已存在: ' + q.id);
  if (!seenT.has(q.topicId)) fail(`题目 ${q.id} 的考点不存在: ${q.topicId}`);
  if (!['A', 'B', 'C', 'D'].includes(q.answer)) fail(`题目 ${q.id} 答案非法`);
  if (!['basic', 'standard'].includes(q.difficulty)) fail(`题目 ${q.id} 难度非法`);
  if (!Array.isArray(q.choices) || q.choices.length !== 4) fail(`题目 ${q.id} 选项不是 4 个`);
  const keys = q.choices.map((c) => c.key);
  if (new Set(keys).size !== 4 || !keys.every((k) => ['A', 'B', 'C', 'D'].includes(k))) fail(`题目 ${q.id} 选项 key 异常`);
  if (!q.choices.some((c) => c.key === q.answer)) fail(`题目 ${q.id} 答案不在选项里`);
  if (!q.explanation || q.explanation.length < 30) fail(`题目 ${q.id} 解析太短或缺失`);
  if (!q.hint1) fail(`题目 ${q.id} 缺 hint1`);
  const p = q.prompt.trim();
  if (prompts.has(p)) fail('重复题干: ' + p);
  if (oldPrompts.has(p)) fail('题干与现有题库重复: ' + p);
  prompts.add(p);
  const batch = q.id.startsWith('cns_0') && Number(q.topicId.slice(4)) <= 73 ? 'A' : 'B';
  dist[batch][q.answer]++;
}
for (const t of TOPICS) {
  const qs = QUESTIONS.filter((q) => q.topicId === t.id);
  if (qs.length !== 5) fail(`考点 ${t.id} 应为 5 题，实为 ${qs.length}`);
  if (qs.filter((q) => q.difficulty === 'basic').length !== 3) fail(`考点 ${t.id} 基础题应为 3 道`);
  if (qs.filter((q) => q.difficulty === 'standard').length !== 2) fail(`考点 ${t.id} 常规题应为 2 道`);
}
console.log('A 批答案分布:', dist.A, '| B 批答案分布:', dist.B);
for (const [b, d] of Object.entries(dist)) {
  const lo = b === 'A' ? 22 : 17, hi = b === 'A' ? 33 : 26;
  if (Math.min(...Object.values(d)) < lo || Math.max(...Object.values(d)) > hi) fail(b + ' 批答案分布不均: ' + JSON.stringify(d));
}
// 词级闪卡校验
const srcWords = JSON.parse(fs.readFileSync('/home/hatch/workspace/english-words-858.json', 'utf8'));
if (WORDS.map((w) => w.word).join('\n') !== srcWords.map((w) => w.word).join('\n')) fail('词表顺序/拼写与清单不一致');
for (const w of WORDS) {
  for (const f of ['word', 'gloss', 'pos', 'kind', 'batch', 'category', 'example', 'example_cn', 'confusable', 'irregular']) {
    if (!(f in w)) fail(`词条 ${w.word} 缺字段 ${f}`);
  }
  if (w.gloss.length > 8) fail(`词条 ${w.word} 释义超 8 字`);
  if (w.example.split(/\s+/).length > 12) fail(`词条 ${w.word} 例句超 12 词`);
}
const irr = WORDS.filter((w) => w.irregular);
if (irr.length !== 48) fail('不规则动词应为 48 个，实为 ' + irr.length);

// ---- 写回 ----
write('data/topics/society.json', [...topics, ...TOPICS]);
write('data/questions/society.json', [...questions, ...QUESTIONS]);

const chains = [
  ['cns_052', 'cns_053', 'cns_054', 'cns_055', 'cns_056', 'cns_057', 'cns_058'],
  ['cns_059', 'cns_060'],
  ['cns_062', 'cns_063', 'cns_064', 'cns_065', 'cns_066', 'cns_067'],
  ['cns_068', 'cns_069', 'cns_070', 'cns_071', 'cns_072', 'cns_073'],
  ['cns_074', 'cns_075', 'cns_083', 'cns_076', 'cns_077', 'cns_079', 'cns_078', 'cns_080', 'cns_084', 'cns_081', 'cns_082'],
  ['cns_085', 'cns_086', 'cns_087', 'cns_088'],
];
const newDeps = [];
for (const chain of chains) {
  for (let i = 0; i < chain.length - 1; i++) newDeps.push({ from: chain[i], to: chain[i + 1], strength: 'hard' });
}
write('data/deps/society.json', [...deps, ...newDeps]);

// index.json：社会科计数 + 39 个新章节（按年级插到对应组末尾，order 用小数）
const soc = index.subjects.find((s) => s.id === 'society');
if (!soc) fail('index.json 里没有 society');
const basicNew = QUESTIONS.filter((q) => q.difficulty === 'basic').length;
soc.topicCount += TOPICS.length;
soc.questionCount += QUESTIONS.length;
soc.basicCount += basicNew;
// 从后往前插，避免下标移位：每组 [锚章节 key, base order, 考点 id 列表]
const groups = [
  ['九年级下册 · 浙江乡土与台州', 29, ['cns_061', 'cns_076', 'cns_077', 'cns_078', 'cns_079', 'cns_080', 'cns_081', 'cns_082', 'cns_083', 'cns_084']],
  ['九年级上册 · 9.2 实现祖国完全统一', 28.21, ['cns_059', 'cns_060', 'cns_074', 'cns_075']],
  ['八年级下册 · 自然资源与农业', 26, ['cns_068', 'cns_069', 'cns_070', 'cns_071', 'cns_072', 'cns_073', 'cns_090']],
  ['八年级上册 · 近代化的开端', 19, ['cns_062', 'cns_063', 'cns_064', 'cns_065', 'cns_066', 'cns_067', 'cns_089']],
  ['七年级下册 · 隋唐时期', 11, ['cns_085', 'cns_086', 'cns_087', 'cns_088']],
  ['七年级上册 · 集体与规则', 5, ['cns_052', 'cns_053', 'cns_054', 'cns_055', 'cns_056', 'cns_057', 'cns_058']],
];
const byId = new Map(TOPICS.map((t) => [t.id, t]));
for (const [anchor, base, ids] of groups) {
  const at = soc.chapters.findIndex((c) => c.key === anchor);
  if (at === -1) fail('找不到锚章节: ' + anchor);
  const news = ids.map((id, i) => {
    const t = byId.get(id);
    if (!t) fail('找不到考点: ' + id);
    return { key: t.chapter, order: base + (i + 1) / 100, topicCount: 1, questionCount: 5 };
  });
  soc.chapters.splice(at + 1, 0, ...news);
}
index.totalTopics += TOPICS.length;
index.totalQuestions += QUESTIONS.length;
index.generatedAt = new Date().toISOString();
// 版本与 sw.js 的 CACHE_VERSION 同步：首页版本行显示的就是这个值，家长靠它确认 iPad 已更新。
const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const m = swText.match(/CACHE_VERSION\s*=\s*'([^']+)'/);
if (!m) fail('sw.js 里找不到 CACHE_VERSION');
index.version = m[1];
write('data/index.json', index);

// 词级闪卡：新数据目录 data/words/（闪卡 UI 后续再接）
fs.mkdirSync(path.join(ROOT, 'data/words'), { recursive: true });
write('data/words/english-words.json', WORDS);

console.log('OK: 社会新增 39 考点 / 195 题（基础 ' + basicNew + '，常规 ' + (QUESTIONS.length - basicNew) + '）');
console.log('社会合计：' + soc.topicCount + ' 考点 / ' + soc.questionCount + ' 题（基础 ' + soc.basicCount + '）');
console.log('全站合计：' + index.totalTopics + ' 考点 / ' + index.totalQuestions + ' 题');
console.log('新增先修边：' + newDeps.length + ' 条；词级闪卡：' + WORDS.length + ' 条');
