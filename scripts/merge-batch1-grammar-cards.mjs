// 第一批内容（续）：任务4 语法学页 + 任务5 冠词/人称代词 + 任务6 社会概念卡。
// 用法：node scripts/merge-batch1-grammar-cards.mjs
// 校验后写回 data/，并更新 data/index.json、tests、sw.js 缓存版本。
// 注意：不要跑 scripts/build-data.mjs，它会从 _source 重建并抹掉社会/生物两科。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const write = (rel, data) => fs.writeFileSync(path.join(ROOT, rel), JSON.stringify(data));
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };

const GRAMMAR = JSON.parse(fs.readFileSync('/home/hatch/workspace/user/files/grammar-pages.json', 'utf8'));
const NEW_TOPICS = JSON.parse(fs.readFileSync('/home/hatch/workspace/user/files/english-new-topics.json', 'utf8'));
const CARDS = JSON.parse(fs.readFileSync('/home/hatch/workspace/user/files/society-concept-cards.json', 'utf8'));

const engTopics = read('data/topics/english.json');
const engQs = read('data/questions/english.json');
const index = read('data/index.json');

// ---- 任务4 校验：31 页，课时 1–31，标题与任务包一致 ----
const EXP_TITLES = { 1: '名词', 2: '冠词（一）', 3: '冠词（二）', 4: '代词（一）', 5: '代词（二）', 6: '数词', 7: '形容词', 8: '副词', 9: '介词', 10: '连词', 11: '动词（一）', 12: '动词（二）', 13: '动词（三）', 14: '动词（四）', 15: '动词的时态（一）', 16: '动词的时态（二）', 17: '动词的时态（三）', 18: '动词的时态（四）', 19: '动词的时态（五）', 20: '动词的时态（六）', 21: '动词时态的一致', 22: '被动语态（一）', 23: '被动语态（二）', 24: '非谓语动词（一）', 25: '非谓语动词（二）', 26: '句子的类型（一）', 27: '句子的类型（二）', 28: '句子的类型（三）', 29: '句子的分类（一）', 30: '句子的分类（二）', 31: '宾语从句' };
if (!Array.isArray(GRAMMAR) || GRAMMAR.length !== 31) fail('语法学页应为 31 页');
GRAMMAR.forEach((p, i) => {
  if (p.lesson !== i + 1) fail(`语法学页顺序不对：第 ${i + 1} 页 lesson=${p.lesson}`);
  if (p.title !== EXP_TITLES[p.lesson]) fail(`语法学页 L${p.lesson} 标题不对：${p.title}`);
  if (!(p.key_rules.length >= 3 && p.key_rules.length <= 5)) fail(`L${p.lesson} key_rules ${p.key_rules.length} 条`);
  if (!(p.examples.length >= 2 && p.examples.length <= 3)) fail(`L${p.lesson} examples ${p.examples.length} 个`);
  if (!(p.pitfalls.length >= 1 && p.pitfalls.length <= 2)) fail(`L${p.lesson} pitfalls ${p.pitfalls.length} 条`);
  for (const e of p.examples) if (!e.en || !e.cn) fail(`L${p.lesson} 例句缺 en/cn`);
});

// ---- 任务5 校验：2 考点 10 题 ----
const TOPICS = NEW_TOPICS.topics, QUESTIONS = NEW_TOPICS.questions;
if (TOPICS.length !== 2 || QUESTIONS.length !== 10) fail('冠词/代词数量不对');
if (TOPICS.map((t) => t.id).join() !== 'cne_j258,cne_j259') fail('考点 id 不对');
for (const t of TOPICS) {
  if (engTopics.some((x) => x.id === t.id)) fail('考点 id 已存在: ' + t.id);
  if (!t.description || !Array.isArray(t.mastery) || t.mastery.length < 2) fail(`考点 ${t.id} 缺 description/mastery`);
}
const seenQ = new Set();
const oldPrompts = new Set(engQs.map((q) => q.prompt.trim()));
for (const q of QUESTIONS) {
  if (seenQ.has(q.id)) fail('重复题目 id: ' + q.id);
  seenQ.add(q.id);
  if (engQs.some((x) => x.id === q.id)) fail('题目 id 已存在: ' + q.id);
  if (!['cne_j258', 'cne_j259'].includes(q.topicId)) fail(`题目 ${q.id} 的考点不对`);
  if (!['A', 'B', 'C', 'D'].includes(q.answer)) fail(`题目 ${q.id} 答案非法`);
  if (!Array.isArray(q.choices) || q.choices.length !== 4) fail(`题目 ${q.id} 选项不是 4 个`);
  if (!q.choices.some((c) => c.key === q.answer)) fail(`题目 ${q.id} 答案不在选项里`);
  if (!q.explanation || q.explanation.length < 30) fail(`题目 ${q.id} 解析太短或缺失`);
  if (!q.hint1) fail(`题目 ${q.id} 缺 hint1`);
  if (['hint2', 'hint3', 'steps', 'whyWrong'].some((f) => f in q)) fail(`题目 ${q.id} 不应有 ${['hint2', 'hint3', 'steps', 'whyWrong'].find((f) => f in q)}`);
  const p = q.prompt.trim();
  if (oldPrompts.has(p)) fail('题干与现有题库重复: ' + p);
}
for (const t of TOPICS) {
  const qs = QUESTIONS.filter((q) => q.topicId === t.id);
  if (qs.length !== 5) fail(`考点 ${t.id} 应为 5 题`);
  if (qs.filter((q) => q.difficulty === 'basic').length !== 3) fail(`考点 ${t.id} 基础题应为 3 道`);
  if (qs.filter((q) => q.difficulty === 'standard').length !== 2) fail(`考点 ${t.id} 常规题应为 2 道`);
}

// ---- 任务6 校验：90 张，cns_001–090 按序，每句 ≤40 字 ----
if (!Array.isArray(CARDS) || CARDS.length !== 90) fail('概念卡应为 90 张');
CARDS.forEach((c, i) => {
  const want = `cns_${String(i + 1).padStart(3, '0')}`;
  if (c.topicId !== want) fail(`概念卡第 ${i + 1} 张应为 ${want}，实为 ${c.topicId}`);
  for (const f of ['what', 'why', 'pitfall']) {
    if (!c[f]) fail(`概念卡 ${c.topicId} 缺 ${f}`);
    if (c[f].length > 40) fail(`概念卡 ${c.topicId} ${f} 超 40 字（${c[f].length}）`);
  }
});

// ---- 写回 ----
write('data/topics/english.json', [...engTopics, ...TOPICS]);
write('data/questions/english.json', [...engQs, ...QUESTIONS]);

const eng = index.subjects.find((s) => s.id === 'english');
if (!eng) fail('index.json 里没有 english');
const basicNew = QUESTIONS.filter((q) => q.difficulty === 'basic').length;
eng.topicCount += TOPICS.length;
eng.questionCount += QUESTIONS.length;
eng.basicCount += basicNew;
// 新章节插到七年级上册组末尾（最后一个七上章节之后），order 沿用 71
const last7 = eng.chapters.reduce((acc, c, i) => (c.key.startsWith('七年级上册') ? i : acc), -1);
if (last7 === -1) fail('找不到七年级上册章节');
const newChapters = TOPICS.map((t) => ({ key: t.chapter, order: 71, topicCount: 1, questionCount: 5 }));
eng.chapters.splice(last7 + 1, 0, ...newChapters);
index.totalTopics += TOPICS.length;
index.totalQuestions += QUESTIONS.length;
index.generatedAt = new Date().toISOString();
// 版本与 sw.js 的 CACHE_VERSION 同步：首页版本行显示的就是这个值，家长靠它确认 iPad 已更新。
const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const m = swText.match(/CACHE_VERSION\s*=\s*'([^']+)'/);
if (!m) fail('sw.js 里找不到 CACHE_VERSION');
index.version = m[1];
write('data/index.json', index);

// 语法学页 + 概念卡：新数据目录（界面后续再接）
fs.mkdirSync(path.join(ROOT, 'data/grammar'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'data/concept-cards'), { recursive: true });
write('data/grammar/grammar-pages.json', GRAMMAR);
write('data/concept-cards/society-concept-cards.json', CARDS);

console.log('OK: 英语新增 2 考点 / 10 题（基础 ' + basicNew + '）');
console.log('英语合计：' + eng.topicCount + ' 考点 / ' + eng.questionCount + ' 题（基础 ' + eng.basicCount + '）');
console.log('全站合计：' + index.totalTopics + ' 考点 / ' + index.totalQuestions + ' 题');
console.log('语法学页：' + GRAMMAR.length + ' 页；概念卡：' + CARDS.length + ' 张');
