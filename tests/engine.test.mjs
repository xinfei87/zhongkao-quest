import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeNumeric, judgeChoice, judgeShort, judge, inputCount } from '../src/engine/judge.js';
import { diagnose, buildHardIndex, pickConfirmQuestion, pickVariantQuestion } from '../src/engine/backtrack.js';
import { buildGroupsIndex, isHidden, isPickable, EMPTY_GROUPS } from '../src/engine/groups.js';
import { sequenceRatio } from '../scripts/build-question-groups.mjs';
import { recordAnswer, buildSession, pickFocusTopic, groupByTopic, completeSession, markAnsweredOnce, weekStats, addDailyMinutes } from '../src/engine/scheduler.js';
import { dayKey, addDays, formatUpdateTime, versionLine } from '../src/util.js';
import { buildSpeakPlan, detectLang, splitUtterances } from '../src/engine/readaloud.js';
import { defaultState, migrateProfile } from '../src/store/local.js';
import { joinStarterWords, applyPlacement, todayWordPlan, recordWordCard, buildWordQuiz, wordStats, ensureWordDaily, countWordLearned, wordTeachSteps, WORDS_PER_DAY, WORD_STARTER_TOTAL } from '../src/engine/words.js';
import { todayConceptPlan, recordConceptCard, pickConceptCheckQuestion, conceptStats, ensureConceptDaily, countConceptLearned, conceptTeachSteps, CONCEPTS_PER_DAY, CONCEPT_TOTAL } from '../src/engine/concepts.js';
import { todaySciencePlan, recordScienceCard, buildFormulaOptions, scienceStats, ensureScienceDaily, countScienceLearned, scienceTeachSteps, SCIENCE_PER_DAY, SCIENCE_TOTAL } from '../src/engine/science.js';
import { todayRecitePlan, recordReciteCard, reciteStats, ensureReciteDaily, countReciteLearned, RECITE_PER_DAY, RECITE_TOTAL, compareReciteLines, applyBlanks } from '../src/engine/recite.js';

test('朗读按中文和英文切换语言', () => {
  assert.equal(detectLang('选出正确答案'), 'zh-CN');
  assert.equal(detectLang('Choose the correct answer.'), 'en-US');
  assert.deepEqual(buildSpeakPlan({ prompt: '请读这句：I like English.' }), [
    { lang: 'zh-CN', text: '请读这句：' },
    { lang: 'en-US', text: 'I like English.' },
  ]);
});

test('朗读按句分段，保留小数点和英文缩写', () => {
  assert.deepEqual(splitUtterances(' 先看题；再作答！ Is Dr. Lee in the U.S. today? It costs 3.14, e.g. at this shop.  '), [
    '先看题；', '再作答！', 'Is Dr. Lee in the U.S. today?', 'It costs 3.14, e.g. at this shop.',
  ]);
});

test('长句分段约为 200 字，英文单词完整保留', () => {
  const english = Array(47).fill('after-school').join(' ') + '.';
  const englishChunks = splitUtterances(english);
  assert.ok(englishChunks.length > 1);
  assert.ok(englishChunks.every((chunk) => chunk.length <= 200));
  assert.equal(englishChunks.join(' '), english);
  const chinese = '先看题干'.repeat(100) + '。';
  const chineseChunks = splitUtterances(chinese);
  assert.ok(chineseChunks.every((chunk) => chunk && chunk.length <= 200));
  assert.equal(chineseChunks.join(''), chinese);
});

const readAloudQuestion = {
  type: 'choice',
  prompt: 'Choose the correct word.',
  choices: [
    { key: 'D', text: 'done' }, { key: 'B', text: 'did' },
    { key: 'A', text: 'do' }, { key: 'C', text: 'doing' },
  ],
  answer: 'B',
  explanation: 'Single conclusion.',
  steps: ['First step.', 'Second step.'],
  whyWrong: { A: 'Reason one.', B: 'Correct choice.', C: 'Reason three.', D: 'Reason four.' },
  hint1: 'Open hint.',
  hint2: 'Closed hint.',
  hint3: 'Hidden hint.',
  variant: '换个问法再测一题',
  score: '得分',
  button: '下一题',
};

test('读题按选项顺序朗读，只介绍选项和已展开的提示', () => {
  const texts = (q, shownHints) => buildSpeakPlan(q, {}, shownHints).map(({ text }) => text);
  const expected = ['Choose the correct word.', 'A do', 'B did', 'C doing', 'D done'];
  assert.deepEqual(texts(readAloudQuestion, 0), expected);
  assert.deepEqual(texts(readAloudQuestion, 1), [...expected, 'Open hint.']);
  assert.deepEqual(texts({ ...readAloudQuestion, answer: '答案字段不能读取' }, 1), [...expected, 'Open hint.']);
  assert.deepEqual(texts({ ...readAloudQuestion, type: 'short' }, 0), [expected[0]]);
  const { answer, explanation, steps, whyWrong, ...promptFields } = readAloudQuestion;
  for (const field of ['answer', 'explanation', 'steps', 'whyWrong']) {
    Object.defineProperty(promptFields, field, { get() { assert.fail(`读题访问了 ${field}`); } });
  }
  assert.deepEqual(texts(promptFields, 0), expected);
});

test('读讲解按结论、分步、错因、干扰项顺序，答对略过错因', () => {
  const texts = (isCorrect, myAnswer) => buildSpeakPlan(readAloudQuestion, {}, 0, { isCorrect, myAnswer })
    .map(({ text }) => text);
  const beginning = ['Single conclusion.', 'First step.', 'Second step.'];
  const distractors = ['A：Reason one.', 'C：Reason three.', 'D：Reason four.'];
  assert.deepEqual(texts(false, 'D'), [
    ...beginning, '你错在哪：你选了', 'D「done」，', '正确答案是', 'B「did」。', ...distractors,
  ]);
  assert.deepEqual(texts(true, 'B'), [...beginning, ...distractors]);
});

test('空讲解以及缺少分步或干扰项时不生成空句', () => {
  const result = { isCorrect: true, myAnswer: 'B' };
  const q = { type: 'choice', choices: readAloudQuestion.choices, answer: 'B', explanation: '  ' };
  assert.deepEqual(buildSpeakPlan(q, {}, 0, result), []);
  assert.deepEqual(buildSpeakPlan({ ...q, steps: ['', null, '有效步骤。'] }, {}, 0, result),
    [{ lang: 'zh-CN', text: '有效步骤。' }]);
});

test('数值判分：分数、小数、百分数互通', () => {
  assert.equal(judgeNumeric('3/4', ['0.75']), true);
  assert.equal(judgeNumeric('50%', ['0.5']), true);
  assert.equal(judgeNumeric('-2.5', ['-2.5']), true);
  assert.equal(judgeNumeric('9', ['8']), false);
});

test('数值判分：多个解顺序无关，数量必须一致', () => {
  assert.equal(judgeNumeric('7，-3/4，5', ['-0.75', '5', '7']), true);
  assert.equal(judgeNumeric('3，-3', ['3']), false);
  assert.equal(inputCount({ type: 'numeric', answer: '7，-3/4，5' }), 3);
});

test('选择题同时接受选项字母和选项原文', () => {
  const q = { type: 'choice', answer: 'C', choices: [{ key: 'C', text: '分子、原子' }, { key: 'A', text: '天体' }] };
  assert.equal(judgeChoice(q, 'c'), true);
  assert.equal(judgeChoice(q, '分子、原子'), true);
  assert.equal(judgeChoice(q, 'A'), false);
  assert.equal(judge(q, 'C'), true);
});

test('简答：全角空格与上下标归一，判不出时返回 null', () => {
  assert.equal(judgeShort('2x²+x', ' 2x^2 + x '), true);
  assert.equal(judgeShort('a+b=b+a', 'ａ＋ｂ＝ｂ＋ａ'), true);
  assert.equal(judgeShort('如：水箱原有 100 L 水', '我不知道'), null);
});

// ---- 回溯 ----
const deps = [
  { from: 'A', to: 'B', strength: 'hard' },
  { from: 'B', to: 'C', strength: 'hard' },
  { from: 'X', to: 'C', strength: 'soft' },
  { from: 'D', to: 'A', strength: 'hard' },
];
const mkQ = (id, topicId, difficulty = 'basic') => ({ id, topicId, difficulty, type: 'choice', prompt: id, answer: 'A' });
const questions = [
  mkQ('c1', 'C'), mkQ('c2', 'C', 'standard'),
  mkQ('b1', 'B'), mkQ('b2', 'B'),
  mkQ('a1', 'A'), mkQ('a2', 'A'),
  mkQ('d1', 'D'),
];
const byTopic = groupByTopic(questions);
const topicById = Object.fromEntries(['A', 'B', 'C', 'D'].map((id) => [id, { id, name: id, description: 'x' }]));

test('回溯只走 hard 边、最多 2 层', () => {
  const hard = buildHardIndex(deps);
  assert.deepEqual(hard.get('C'), ['B']);
  assert.equal(hard.has('X'), false);

  const diag = diagnose({ topicId: 'C', deps, questionsByTopic: byTopic, topicById });
  assert.ok(diag);
  // D 在第 3 层，不能被摸到；最深能到 A（2 层）
  assert.equal(diag.path.includes('D'), false);
  assert.ok(diag.path.includes('A'));
  assert.ok(diag.questions.every((q) => q.origin === 'backtrack'));
  assert.ok(diag.questions.length <= 3);
  assert.equal(diag.root, 'A');
});

test('回溯追加题不超过 3 道，且优先基础题', () => {
  const diag = diagnose({ topicId: 'C', deps, questionsByTopic: byTopic, topicById });
  assert.ok(diag.questions.length <= 3);
  assert.ok(diag.questions.filter((q) => q.difficulty === 'basic').length >= 1);
  // 不会把当前考点的题塞回来
  assert.equal(diag.questions.some((q) => q.topicId === 'C'), false);
});

test('确认题挑同考点、非原题、优先 basic', () => {
  const q = pickConfirmQuestion({ topicId: 'C', questionsByTopic: byTopic, excludeIds: ['c1'] });
  assert.deepEqual(q, mkQ('c2', 'C', 'standard'));
  assert.equal(pickConfirmQuestion({ topicId: 'NONE', questionsByTopic: byTopic }), null);
});

// ---- 调度与记录 ----
test('错题连续答对两次后移出', () => {
  const state = { points: 0, wrongBook: [], recent: [], topicStats: {}, flashcards: {} };
  const q = questions[0];
  recordAnswer(state, { subject: 'math', question: q, correct: false });
  assert.equal(state.wrongBook[0].status, 'new');
  recordAnswer(state, { subject: 'math', question: q, correct: true });
  assert.equal(state.wrongBook[0].status, 'reviewing');
  recordAnswer(state, { subject: 'math', question: q, correct: true });
  assert.equal(state.wrongBook[0].status, 'cleared');
});

test('组关：第一题一定是基础题，且不超题量', () => {
  const topics = [...new Set(questions.map((q) => q.topicId))].map((id) => ({ id, chapter: 'ch1', name: id }));
  const state = { recent: [], topicStats: {}, wrongBook: [], flashcards: {} };
  const session = buildSession({ subject: 'math', topics, questions, state, size: 4 });
  assert.equal(session.questions.length, 4);
  assert.equal(session.questions[0].difficulty, 'basic');
  assert.equal(new Set(session.questions.map((q) => q.id)).size, 4);
});

test('薄弱考点优先被选中，已掌握考点排后', () => {
  const topics = [{ id: 'A', chapter: 'c' }, { id: 'B', chapter: 'c' }];
  const state = {
    topicStats: {
      A: { seen: 5, correct: 5, wrongStreak: 0, mastered: true },
      B: { seen: 2, correct: 0, wrongStreak: 2, mastered: false },
    },
  };
  assert.equal(pickFocusTopic({ topics, questionsByTopic: byTopic, state }).id, 'B');
});

test('V2 分层：没练过的考点先补七年级地基，不再默认优先九年级', () => {
  const topics = [
    { id: 'g7', chapter: '七上', grade: 7 },
    { id: 'g9', chapter: '九上', grade: 9 },
  ];
  const qbt = new Map([['g7', [mkQ('x1', 'g7')]], ['g9', [mkQ('x2', 'g9')]]]);
  const state = { topicStats: {} };
  // 基础差的学生先把七年级地基补牢，再往上走
  assert.equal(pickFocusTopic({ topics, questionsByTopic: qbt, state }).id, 'g7');
});

test('V2 分层：错得最多的考点优先，哪怕它是七年级的', () => {
  const topics = [
    { id: 'g7', chapter: '七上', grade: 7 },
    { id: 'g8', chapter: '八上', grade: 8 },
  ];
  const qbt = new Map([['g7', [mkQ('x1', 'g7')]], ['g8', [mkQ('x2', 'g8')]]]);
  const state = { topicStats: { g8: { seen: 4, correct: 0, wrongStreak: 4, mastered: false } } };
  assert.equal(pickFocusTopic({ topics, questionsByTopic: qbt, state }).id, 'g8');
});

test('收关：连击按天累加，同日不重复加', () => {
  const state = { points: 0, streak: { days: 0, lastDate: '', best: 0 }, sessions: [] };
  completeSession(state, { subject: 'math', minutes: 10, correct: 3, total: 4, date: '2026-11-26' });
  assert.equal(state.streak.days, 1);
  completeSession(state, { subject: 'math', minutes: 10, correct: 3, total: 4, date: '2026-11-26' });
  assert.equal(state.streak.days, 1);
  completeSession(state, { subject: 'math', minutes: 10, correct: 3, total: 4, date: '2026-11-27' });
  assert.equal(state.streak.days, 2);
  assert.equal(state.points, 30);
});

// ---- V2：实验室匹配（全量审计后的收紧规则） ----
import { labForTopic } from '../src/labs.js';
import { buildHintLevels } from '../src/engine/hints.js';
import { buildTeacherUserText, TEACHER_SYSTEM_PROMPT, TEACHER_DEFAULT_MODEL, TEACHER_FALLBACK_MODEL, TEACHER_MAX_STUDENT_TURNS, askTeacher, askTeacherFollowUp, buildTeacherFollowUpContents, buildTeacherFollowUpSystemPrompt, serializeTeacherThread, parseTeacherThread, readTeacherThread, writeTeacherThread, isValidTeacherKey, isValidGateKey, gateKeySlot, buildTeacherMessages, buildArkMessages, getTeacherProvider, saveTeacherProvider, getArkModel, saveArkKey, isValidArkKey, hasAnyTeacherKey, TEACHER_ARK_DEFAULT_MODEL, TEACHER_ARK_MODELS, TEACHER_ARK_CHAIN_MAX, buildArkModelChain, TEACHER_ARK_ENDPOINT, testTeacherConnection, classifyTeacherTestError, teacherTestMessage } from '../src/engine/teacher.js';
import { createTeacherShare, decodeTeacherShare } from '../src/store/teacherShare.js';
import { encodeState } from '../src/store/sync.js';
import { computeToday, computeTrend, computeTeacherUse, computeWeakTop, masteryHTML } from '../src/views/dashboard.js';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const loadJSON = (p) => JSON.parse(readFileSync(join(DATA, p), 'utf8'));

test('V2 实验室：解方程等 5 个必 null 考点一个都不许配实验', () => {
  // 注意：这里故意把 chapter/domain 写成“陷阱值”，证明它们不再参与匹配
  const mustNull = [
    { id: 'cnm_220', name: '直接开平方法', chapter: '九上 第二十五章 一元二次方程', domain: '数与代数', description: '形如 x²=p 或 (x+m)²=p 的方程，利用平方根的意义直接求解。', subject: 'math' },
    { id: 'cnm_211', name: '平均数', chapter: '八下 第二十四章 数据的分析', domain: '统计与概率', description: '理解平均数是反映一组数据集中趋势的统计量，会求算术平均数。', subject: 'math' },
    { id: 'cnm_276', name: '锐角三角函数的定义', chapter: '九下 第三十二章 锐角三角函数', domain: '图形与几何', description: '在直角三角形中，锐角的正弦、余弦、正切分别是对边比斜边、邻边比斜边、对边比邻边。', subject: 'math' },
    { id: 'cnm_116', name: '直角三角形的两个锐角互余', chapter: '八上 第十三章 三角形', domain: '图形与几何', description: '直角三角形的两个锐角互余；有两个角互余的三角形是直角三角形。', subject: 'math' },
    { id: 'cnp_004', name: '速度的测量', chapter: '八上 第一章 机械运动', domain: '运动和相互作用', description: '会用刻度尺和停表（或传感器）测量物体运动的平均速度，知道实验原理是 v = s/t，能分析斜面上小车前后半程的速度变化。', subject: 'physics' },
  ];
  for (const t of mustNull) {
    assert.equal(labForTopic(t, t.subject), null, `${t.id} ${t.name} 不应配到实验`);
  }
});

test('V2 实验室：对口考点必须配到对口实验', () => {
  const cases = [
    [{ name: '勾股定理', description: '直角三角形两直角边的平方和等于斜边的平方。' }, 'pythagoras', 'math'],
    [{ name: '一次函数图象的平移', description: '一次函数图象上下左右平移的规律。' }, 'func', 'math'],
    [{ name: '凸透镜成像的规律', description: '探究凸透镜成像时物距、像距与像的性质的关系。' }, 'optics', 'physics'],
    [{ name: '概率的意义与等可能事件的概率', description: '理解概率的意义，会求等可能事件的概率。' }, 'chance', 'math'],
    [{ name: '欧姆定律', description: '导体中的电流，跟导体两端的电压成正比，跟导体的电阻成反比。' }, 'volt', 'physics'],
  ];
  for (const [topic, id, subject] of cases) {
    assert.equal(labForTopic(topic, subject)?.id, id, `${topic.name} 应配到 ${id}`);
  }
});

test('V2 实验室：显式映射表——图形平移绝不进函数实验', () => {
  assert.equal(labForTopic({ id: 'cnm_072', name: '平移的概念与性质', description: '图形平移的概念与性质。' }, 'math'), null);
  assert.equal(labForTopic({ id: 'cnm_073', name: '平移作图', description: '按要求做平移作图。' }, 'math'), null);
});

test('V2 提示：手写三级提示原样返回；没写的题三级也永远不为空', () => {
  const q = { hint1: '考什么', hint2: '第一步', hint3: '半成品', explanation: '结论' };
  assert.deepEqual(buildHintLevels(q, { name: '考点' }), ['考什么', '第一步', '半成品']);
  const bare = buildHintLevels({ explanation: '结论句' }, { name: '某考点', description: '考点介绍' });
  assert.equal(bare.length, 3);
  assert.ok(bare.every((s) => typeof s === 'string' && s.length > 0));
});

test('V2 提示：全库每道题的三级提示都不为空', () => {
  const files = readdirSync(join(DATA, 'questions')).filter((f) => f.endsWith('.json'));
  let n = 0;
  for (const file of files) {
    const qs = loadJSON(`questions/${file}`);
    const topics = loadJSON(`topics/${file}`);
    const byId = Object.fromEntries(topics.map((t) => [t.id, t]));
    for (const q of qs) {
      const levels = buildHintLevels(q, byId[q.topicId] || {});
      assert.equal(levels.length, 3, q.id);
      assert.ok(levels.every((s) => s.length > 0), `${q.id} 有一级提示是空的`);
      n += 1;
    }
  }
  assert.ok(n > 4000, `全库应有 4000+ 道题，实际 ${n}`);
});

test('V2 错题变式：优先同考点另一道基础题，没有才返回 null', () => {
  const byTopic = groupByTopic([
    mkQ('orig', 'T'), mkQ('v1', 'T'), mkQ('v2', 'T', 'standard'),
  ]);
  const v = pickVariantQuestion({ topicId: 'T', questionsByTopic: byTopic, excludeIds: ['orig'] });
  assert.equal(v.id, 'v1');
  assert.equal(pickVariantQuestion({ topicId: 'T', questionsByTopic: byTopic, excludeIds: ['orig', 'v1', 'v2'] }), null);
});

test('V2 错题本：记下学生当时选的答案', () => {
  const state = { topicStats: {}, wrongBook: [], recent: [], points: 0 };
  recordAnswer(state, { subject: 'chinese', question: mkQ('q1', 'T'), correct: false, myAnswer: 'B' });
  assert.equal(state.wrongBook[0].myAnswer, 'B');
  assert.equal(state.wrongBook[0].questionId, 'q1');
});

test('V2 问老师：只传题目相关内容，不传个人信息；系统提示词锁死讲法', () => {
  const text = buildTeacherUserText({
    question: { prompt: '1+1=?', choices: [{ key: 'A', text: '2' }], answer: 'A', explanation: '略' },
    topicName: '有理数',
    myAnswer: 'B',
    hintsShown: 2,
  });
  assert.ok(text.includes('1+1=?') && text.includes('学生选的答案：B') && text.includes('学生已经看过的提示级数：2 级'));
  assert.ok(!text.includes('小飞') && !text.includes('学校'));
  assert.ok(TEACHER_SYSTEM_PROMPT.includes('一次只讲一步'));
  assert.ok(TEACHER_SYSTEM_PROMPT.includes('150'));
  assert.equal(TEACHER_DEFAULT_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(TEACHER_FALLBACK_MODEL, 'gemini-flash-lite-latest');
});

const memStore = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

test('V2 问老师：默认模型 404 时改调回落模型；第二次读缓存不再发请求', async () => {
  const storage = memStore();
  storage.setItem('zkq_teacher_key', 'test-key');
  let calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.includes(TEACHER_DEFAULT_MODEL)) return { ok: false, status: 404 };
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: '先想第一步是什么。' }] } }] }),
    };
  };
  const q = { id: 'q1', prompt: '题', answer: 'A', explanation: '略' };
  const r1 = await askTeacher({ question: q, topicName: '考点', myAnswer: 'B', storage, fetchImpl: fakeFetch });
  assert.equal(r1.text, '先想第一步是什么。');
  assert.equal(r1.cached, false);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes(TEACHER_DEFAULT_MODEL) && calls[1].includes('gemini-flash-lite-latest'));
  const r2 = await askTeacher({ question: q, topicName: '考点', myAnswer: 'B', storage, fetchImpl: fakeFetch });
  assert.equal(r2.cached, true);
  assert.equal(calls.length, 2);
});

test('V2 问老师：没填 Key、429 都抛错（调用方回落静态解析，不卡死）', async () => {
  const storage = memStore();
  await assert.rejects(
    askTeacher({ question: { id: 'q1', prompt: '题', answer: 'A' }, storage, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }),
    /NO_KEY/,
  );
  storage.setItem('zkq_teacher_key', 'k');
  await assert.rejects(
    askTeacher({ question: { id: 'q2', prompt: '题', answer: 'A' }, storage, fetchImpl: async () => ({ ok: false, status: 429 }) }),
    /RATE_LIMIT/,
  );
});

test('V2 老师分享码：往返不丢数据，快照里没有真 PIN；过期报错', async () => {
  const state = {
    profile: { name: '小飞', pin: '1234', dailyQuestions: 4 },
    points: 10, sessions: [], today: null, topicStats: {}, wrongBook: [],
  };
  const code = await createTeacherShare(state);
  assert.ok(code.startsWith('T7-'));
  const payload = await decodeTeacherShare(code);
  assert.equal(payload.state.profile.name, '小飞');
  // 快照里的 PIN 被换成随机数：不是真的 1234，老师拿着它也进不了家长入口
  assert.notEqual(payload.state.profile.pin, '1234');
  assert.match(payload.state.profile.pin, /^\d{8}$/);
  assert.ok(payload.exp > Date.now());
  // 过期的码：手工拼一个过期 payload
  const expired = 'T7-' + (await encodeState({ kind: 'teacher', generatedAt: 0, exp: 1, state }));
  await assert.rejects(decodeTeacherShare(expired), /过期/);
  await assert.rejects(decodeTeacherShare('ZKQ1-xxxx'), /T7-/);
});

test('V2 看板：今日/趋势/问老师统计都从 state 里算，不编数', () => {
  const state = {
    profile: { dailyGoalMinutes: 30 },
    sessions: [
      { date: '2026-11-26', subject: 'math', minutes: 20, correct: 3, total: 4 },
      { date: '2026-11-25', subject: 'chinese', minutes: 10, correct: 1, total: 4 },
    ],
    today: { date: '2026-11-26', subject: 'math', done: true },
    teacherAsks: ['2026-11-26', '2026-11-20'],
    hintLog: [{ d: '2026-11-26', level: 3 }, { d: '2026-11-26', level: 1 }],
    topicStats: {}, wrongBook: [],
  };
  // 注意：computeToday/computeTrend 用当天日期；只断言结构不断言具体日期
  const t = computeToday(state, [{ id: 'math', name: '数学' }]);
  assert.ok('done' in t && 'minutes' in t && 'goal' in t);
  const trend = computeTrend(state, 7);
  assert.equal(trend.length, 7);
  const u = computeTeacherUse(state);
  assert.ok(u.asks >= 0 && u.hints >= 0 && 'maxLevel' in u);
  const weak = computeWeakTop(
    { wrongBook: [{ questionId: 'q1', topicId: 'T', subject: 'math', count: 3, status: 'new', myAnswer: 'B' }] },
    { T: { name: '考点 T' } },
    new Map([['q1', { prompt: '题干？', answer: 'A', choices: [{ key: 'A', text: '对' }, { key: 'B', text: '错' }] }]]),
    5,
  );
  assert.equal(weak[0].name, '考点 T');
  assert.equal(weak[0].prompt, '题干？');
  assert.ok(weak[0].myAnswer.includes('B'));
});

test('V2 数据完整性：全部 7 科 id 不重复、topicId 存在、答案在选项里', () => {
  const index = loadJSON('index.json');
  assert.equal(index.totalTopics, 1020);
  assert.equal(index.totalQuestions, 4349);
  assert.equal(index.subjects.length, 7);
  for (const sub of index.subjects) {
    const topics = loadJSON(`topics/${sub.id}.json`);
    const qs = loadJSON(`questions/${sub.id}.json`);
    const deps = loadJSON(`deps/${sub.id}.json`);
    assert.equal(topics.length, sub.topicCount, sub.id);
    assert.equal(qs.length, sub.questionCount, sub.id);
    assert.equal(qs.filter((q) => q.difficulty === 'basic').length, sub.basicCount, sub.id);
    const tids = new Set(topics.map((t) => t.id));
    const qids = new Set();
    for (const q of qs) {
      assert.ok(!qids.has(q.id), `重复题目 id ${q.id}`);
      qids.add(q.id);
      assert.ok(tids.has(q.topicId), `${q.id} 的 topicId ${q.topicId} 不存在`);
      assert.ok(q.answer, `${q.id} 答案为空`);
      if (q.type === 'choice') {
        assert.ok(q.choices.some((c) => c.key === q.answer), `${q.id} 答案不在选项里`);
      }
    }
    for (const d of deps) {
      assert.ok(tids.has(d.from) && tids.has(d.to), `deps 两端不存在 ${d.from}→${d.to}`);
    }
  }
});

test('V2.1 上一题回看：同一道题第二次不再记分、不重复记错题、不重复刷 seen', () => {
  // 测的是做题页 showResult 里那道守卫用的同一机制：第一次作答记分，
  // 点“上一题”回来再看一次，守卫拦住，不应再调 recordAnswer。
  const state = { topicStats: {}, wrongBook: [], recent: [], points: 0 };
  const answeredIds = new Set();
  const q = mkQ('q1', 'T');
  assert.equal(markAnsweredOnce(answeredIds, q.id), true);
  recordAnswer(state, { subject: 'math', question: q, correct: false, firstTry: true, myAnswer: 'B' });
  assert.equal(state.points, 0);
  assert.equal(state.topicStats.T.seen, 1);
  assert.equal(state.wrongBook.length, 1);
  // 回看：守卫返回 false，调用方直接跳过记分，state 原样不动
  assert.equal(markAnsweredOnce(answeredIds, q.id), false);
  assert.equal(markAnsweredOnce(answeredIds, q.id), false);
  assert.equal(state.topicStats.T.seen, 1);
  assert.equal(state.wrongBook.length, 1);
  assert.equal(state.points, 0);
  // 另一道题不受影响，照常记分
  assert.equal(markAnsweredOnce(answeredIds, 'q2'), true);
  recordAnswer(state, { subject: 'math', question: mkQ('q2', 'T'), correct: true, firstTry: true });
  assert.equal(state.points, 2);
});

test('V2.1 看板：旧错题记录里答案已是正确答案时，不显示“他当时选了”', () => {
  const byId = new Map([
    ['q1', { prompt: '题1', answer: 'A', choices: [{ key: 'A', text: '对' }, { key: 'B', text: '错' }] }],
    ['q2', { prompt: '题2', answer: 'A', choices: [{ key: 'A', text: '对' }, { key: 'B', text: '错' }] }],
  ]);
  const topicById = { T: { name: '考点 T' } };
  // q1 是 V1 旧记录：当时选了 A，但现在的正确答案也是 A——自相矛盾，不显示
  const weak = computeWeakTop(
    { wrongBook: [
      { questionId: 'q1', topicId: 'T', subject: 'math', count: 3, status: 'new', myAnswer: 'A' },
      { questionId: 'q2', topicId: 'T', subject: 'math', count: 1, status: 'new', myAnswer: 'B' },
    ] },
    topicById, byId, 5,
  );
  assert.equal(weak[0].prompt, '题1');
  assert.equal(weak[0].count, 4);
  assert.equal(weak[0].myAnswer, '');
  // 真错的记录照常显示“他当时选了”
  const weak2 = computeWeakTop(
    { wrongBook: [{ questionId: 'q2', topicId: 'T', subject: 'math', count: 1, status: 'new', myAnswer: 'B' }] },
    topicById, byId, 5,
  );
  assert.ok(weak2[0].myAnswer.includes('B'));
});

test('V2.1 看板：掌握数旁边写清口径，正确率单独显示', () => {
  const html = masteryHTML([{ name: '数学', mastered: 0, total: 315, rate: 100 }]);
  assert.ok(html.includes('已掌握 0 / 315 个考点'));
  assert.ok(html.includes('做满 3 道') && html.includes('80%'));
  assert.ok(html.includes('100% 正确'));
  const empty = masteryHTML([{ name: '语文', mastered: 0, total: 189, rate: null }]);
  assert.ok(empty.includes('还没练'));
});

// ---- V2.2 中途退出也计入今日 ----
test('V2.2 今日：只答题不收关，中途退出也计入今日', () => {
  const state = { profile: { dailyGoalMinutes: 30 }, sessions: [], today: null, topicStats: {}, wrongBook: [] };
  const q1 = { id: 'q1', topicId: 'T1', type: 'choice', answer: 'A' };
  const q2 = { id: 'q2', topicId: 'T1', type: 'choice', answer: 'A' };
  recordAnswer(state, { subject: 'math', question: q1, correct: true, myAnswer: 'A' });
  recordAnswer(state, { subject: 'math', question: q2, correct: false, myAnswer: 'B' });
  const t = computeToday(state, [{ id: 'math', name: '数学' }]);
  assert.equal(t.total, 2);
  assert.equal(t.correct, 1);
  assert.equal(t.rate, 50);
  assert.equal(t.done, false); // 没收关，不算打卡
  assert.equal(t.subjectName, '数学');
  const trend = computeTrend(state, 7);
  assert.equal(trend[6].total, 2); // 今天是最后一栏
  const w = weekStats(state, 7);
  assert.equal(w.total, 2);
});

test('V2.2 不双倍：收关后 daily 与 sessions 不重复算', () => {
  const today = dayKey();
  const yesterday = addDays(today, -1);
  const state = {
    profile: { dailyGoalMinutes: 30 },
    sessions: [
      { date: today, subject: 'math', minutes: 20, correct: 4, total: 5 },
      { date: yesterday, subject: 'math', minutes: 10, correct: 2, total: 4 },
    ],
    today: { date: today, subject: 'math', done: true },
    daily: { date: today, total: 5, correct: 4, minutes: 20, subject: 'math' },
    topicStats: {}, wrongBook: [],
  };
  const t = computeToday(state, [{ id: 'math', name: '数学' }]);
  assert.equal(t.total, 5);
  assert.equal(t.correct, 4);
  assert.equal(t.done, true);
  const w = weekStats(state, 7);
  assert.equal(w.total, 9); // 今天 5 + 昨天 4，不是 5+5+4
  assert.equal(w.minutes, 30);
  assert.equal(w.days, 2); // 今天 + 昨天，两个有练习的日子
  const trend = computeTrend(state, 7);
  assert.equal(trend[6].total, 5);
  assert.equal(trend[5].total, 4);
});

test('V2.2 兼容旧数据：没有 daily 时回落到 sessions，不报错', () => {
  const today = dayKey();
  const state = {
    profile: { dailyGoalMinutes: 30 },
    sessions: [{ date: today, subject: 'math', minutes: 20, correct: 3, total: 4 }],
    today: { date: today, subject: 'math', done: true },
    topicStats: {}, wrongBook: [],
    // 注意：没有 daily 字段
  };
  const t = computeToday(state, [{ id: 'math', name: '数学' }]);
  assert.equal(t.total, 4);
  assert.equal(t.correct, 3);
  assert.equal(t.done, true);
  const w = weekStats(state, 7);
  assert.equal(w.total, 4);
  assert.equal(w.days, 1);
});

test('V2.2 分钟：addDailyMinutes 累加；跨天自动清零', () => {
  const state = { profile: {}, sessions: [], today: null, topicStats: {}, wrongBook: [] };
  addDailyMinutes(state, 3);
  addDailyMinutes(state, 2);
  assert.equal(state.daily.minutes, 5);
  // 跨天：第二天第一道题就清零重计
  const tomorrow = addDays(dayKey(), 1);
  recordAnswer(state, { subject: 'math', question: { id: 'q9', topicId: 'T1', type: 'choice', answer: 'A' }, correct: true, myAnswer: 'A', date: tomorrow });
  assert.equal(state.daily.date, tomorrow);
  assert.equal(state.daily.total, 1);
  assert.equal(state.daily.minutes, 0);
});

/* ================= V2.4 问老师多轮讨论 ================= */

test('V2.4 讨论 thread：序列化/反序列化 round-trip；脏数据回 []', () => {
  const storage = memStore();
  const thread = [
    { role: 'teacher', text: '先想第一步是什么。' },
    { role: 'user', text: '我觉得先看角A和角C。' },
    { role: 'teacher', text: '对，它们是对角。' },
  ];
  writeTeacherThread(storage, 'q1', thread);
  assert.deepEqual(readTeacherThread(storage, 'q1'), thread);
  // 序列化/反序列化本身 round-trip
  assert.deepEqual(parseTeacherThread(serializeTeacherThread(thread)), thread);
  // 脏数据：不是 JSON、不是数组、role 非法、缺 text，都回 [] 或被过滤
  assert.deepEqual(parseTeacherThread('不是 json'), []);
  assert.deepEqual(parseTeacherThread('{"role":"user"}'), []);
  assert.deepEqual(parseTeacherThread(JSON.stringify([{ role: 'other', text: 'x' }, { role: 'user', text: 'y' }])), [{ role: 'user', text: 'y' }]);
  // 没存过的题回 []
  assert.deepEqual(readTeacherThread(storage, '没问过的题'), []);
  // 别的题的 thread 互不干扰
  writeTeacherThread(storage, 'q2', [{ role: 'teacher', text: '另一题' }]);
  assert.equal(readTeacherThread(storage, 'q1').length, 3);
  assert.equal(readTeacherThread(storage, 'q2').length, 1);
});

test('V2.4 追问：contents 是 user/model 交替、包含老师原话和学生新回的话', () => {
  const q = { id: 'q1', prompt: '平行四边形ABCD中，∠A=115°，求∠C。', answer: '115°', explanation: '平行四边形对角相等。' };
  const thread = [
    { role: 'teacher', text: '先想第一步是什么。' },
    { role: 'user', text: '我觉得先看角A和角C。' },
    { role: 'teacher', text: '对，角A和角C是对角。' },
    { role: 'user', text: '那下一步是不是对角相等，角C也是115度？' },
  ];
  const contents = buildTeacherFollowUpContents({ question: q, topicName: '平行四边形性质', myAnswer: '9', thread });
  // 严格交替 user/model，且以 user 开头、user 结尾（学生刚回的话）
  const roles = contents.map((c) => c.role);
  assert.equal(roles[0], 'user');
  assert.equal(roles[roles.length - 1], 'user');
  for (let i = 1; i < roles.length; i++) assert.notEqual(roles[i], roles[i - 1]);
  const allText = contents.map((c) => c.parts[0].text).join('\n');
  // 含原题、含老师第一轮原话、含学生新回的话、含学生当初选错的答案
  assert.ok(allText.includes('平行四边形ABCD'));
  assert.ok(allText.includes('先想第一步是什么。'));
  assert.ok(allText.includes('那下一步是不是对角相等'));
  assert.ok(allText.includes('学生选的答案：9'));
  // 同 role 连续出现时合并，不发两条相邻同 role
  const merged = buildTeacherFollowUpContents({
    question: q, topicName: '平行四边形性质', myAnswer: '9',
    thread: [{ role: 'teacher', text: '第一句。' }, { role: 'teacher', text: '第二句。' }, { role: 'user', text: '懂了。' }],
  });
  assert.deepEqual(merged.map((c) => c.role), ['user', 'model', 'user']);
  assert.ok(merged[1].parts[0].text.includes('第一句。') && merged[1].parts[0].text.includes('第二句。'));
});

test('V2.4 追问：system prompt 还是原来的老师人设；回够 6 次改给完整做法', () => {
  const p2 = buildTeacherFollowUpSystemPrompt(2);
  // 原人设还在：一次只讲一步、不直接甩答案
  assert.ok(p2.includes('一次只讲一步'));
  assert.ok(p2.includes('不要一上来就把完整答案甩出来'));
  // 追问规则在：答对夸、答错给更小提示
  assert.ok(p2.includes('答对了先夸一句'));
  assert.ok(p2.includes('更小的提示'));
  // 没到 6 次不给完整做法
  assert.ok(!p2.includes('直接给完整做法'));
  const p6 = buildTeacherFollowUpSystemPrompt(TEACHER_MAX_STUDENT_TURNS);
  assert.ok(p6.includes('直接给完整做法'));
  assert.ok(p6.includes('不要再反问'));
  assert.equal(TEACHER_MAX_STUDENT_TURNS, 6);
});

test('V2.4 追问走接口：发出的 contents 交替、404 回落；空 thread 抛错；force 跳过缓存', async () => {
  const storage = memStore();
  storage.setItem('zkq_teacher_key', 'test-key');
  const q = { id: 'q1', prompt: '题', answer: 'A', explanation: '略' };
  let bodies = [];
  const fakeFetch = async (url, opts) => {
    bodies.push(JSON.parse(opts.body));
    if (url.includes(TEACHER_DEFAULT_MODEL)) return { ok: false, status: 404 };
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: '对，就是对角相等。' }] } }] }),
    };
  };
  const thread = [
    { role: 'teacher', text: '先想第一步是什么。' },
    { role: 'user', text: '先看角A和角C。' },
  ];
  const r = await askTeacherFollowUp({ question: q, topicName: '考点', myAnswer: 'B', thread, storage, fetchImpl: fakeFetch });
  assert.equal(r.text, '对，就是对角相等。');
  assert.equal(r.cached, false);
  // 404 回落调了两次；最后一次请求的 contents 严格交替
  assert.equal(bodies.length, 2);
  const roles = bodies[1].contents.map((c) => c.role);
  assert.deepEqual(roles, ['user', 'model', 'user']);
  assert.ok(bodies[1].systemInstruction.parts[0].text.includes('一次只讲一步'));
  // 空 thread、末尾不是学生回话，都抛错，不发请求
  await assert.rejects(askTeacherFollowUp({ question: q, topicName: '考点', thread: [], storage, fetchImpl: fakeFetch }), /讨论记录不完整/);
  await assert.rejects(askTeacherFollowUp({ question: q, topicName: '考点', thread: [{ role: 'teacher', text: 'x' }], storage, fetchImpl: fakeFetch }), /讨论记录不完整/);
  // force：有缓存也重新问（“换个问法再问一次”靠它）
  const storage2 = memStore();
  storage2.setItem('zkq_teacher_key', 'k');
  let calls = 0;
  const countingFetch = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '新讲法。' }] } }] }) };
  };
  const first = await askTeacher({ question: q, topicName: '考点', storage: storage2, fetchImpl: countingFetch });
  assert.equal(first.text, '新讲法。');
  assert.equal(calls, 1);
  const cached = await askTeacher({ question: q, topicName: '考点', storage: storage2, fetchImpl: countingFetch });
  assert.equal(cached.cached, true);
  assert.equal(calls, 1);
  const forced = await askTeacher({ question: q, topicName: '考点', storage: storage2, fetchImpl: countingFetch, force: true });
  assert.equal(forced.cached, false);
  assert.equal(calls, 2);
});

/* ---------- V2.5 全站口令 + 共享 Key ---------- */
import { SITE_ACCOUNT, isSiteAccount, isSiteAuthed, markSiteAuthed, encryptSharedKey, decryptSharedKey, loadSharedPack } from '../src/engine/siteauth.js';
import { stripStateForShare } from '../src/store/teacherShare.js';

const FAKE_KEY = 'AQ.test-teacher-key-1234567890abcdef';
const FAKE_STATE = {
  version: 1,
  profile: { name: '孩子', pin: '1234', dailyQuestions: 12, dailyGoalMinutes: 30 },
  points: 250,
  wrongBook: [{ questionId: 'q1', topicId: 't1', subject: 'math', count: 2, status: 'open' }],
  topicStats: { t1: { seen: 5, correct: 3 } },
  sessions: [{ date: '2026-11-27', subject: 'math', minutes: 30, correct: 9, total: 12, points: 90 }],
};

test('V2.5 共享 Key：加密→解密 round-trip（Key + 孩子进度快照）', async () => {
  const pack = await encryptSharedKey(FAKE_KEY, 'teacher-pw-123', FAKE_STATE);
  assert.equal(pack.v, 1);
  assert.ok(pack.salt && pack.iv && pack.data);
  // 包是纯 JSON，能直接存进 data/shared-key.json
  assert.equal(JSON.parse(JSON.stringify(pack)).data, pack.data);
  const back = await decryptSharedKey(pack, 'teacher-pw-123');
  assert.equal(back.key, FAKE_KEY);
  assert.equal(back.state.points, 250);
  assert.equal(back.state.wrongBook.length, 1);
  assert.equal(back.state.wrongBook[0].questionId, 'q1');
  // 两次加密 salt/iv 不同（随机），密文不一样但都能解
  const pack2 = await encryptSharedKey(FAKE_KEY, 'teacher-pw-123', FAKE_STATE);
  assert.notEqual(pack2.data, pack.data);
  const back2 = await decryptSharedKey(pack2, 'teacher-pw-123');
  assert.equal(back2.key, FAKE_KEY);
  assert.equal(back2.state.points, 250);
  // 不带快照的包：state 是 null
  const noState = await decryptSharedKey(await encryptSharedKey(FAKE_KEY, 'teacher-pw-123'), 'teacher-pw-123');
  assert.equal(noState.key, FAKE_KEY);
  assert.equal(noState.state, null);
  // 不压缩的包也能解（没 CompressionStream 的环境走这条路）
  const plain = await decryptSharedKey(await encryptSharedKey(FAKE_KEY, 'teacher-pw-123', FAKE_STATE, { compress: false }), 'teacher-pw-123');
  assert.equal(plain.key, FAKE_KEY);
  assert.equal(plain.state.points, 250);
});

test('V2.5 快照脱敏：PIN 被换掉、Key 不进快照，错题本留着', () => {
  const stripped = stripStateForShare({ ...FAKE_STATE, teacherKey: 'AQ.should-not-be-here-1234567890' });
  assert.notEqual(stripped.profile.pin, '1234');
  assert.match(stripped.profile.pin, /^\d{8}$/);
  assert.equal(stripped.teacherKey, undefined);
  assert.equal(stripped.wrongBook.length, 1);
  assert.equal(stripped.points, 250);
  // 两次脱敏 PIN 各不相同（随机）
  assert.notEqual(stripStateForShare(FAKE_STATE).profile.pin, stripped.profile.pin);
  // 共享包（keepPin:true）保留真 PIN：家长在手机/电脑登录后用这个 PIN 进家长入口
  const packed = stripStateForShare(FAKE_STATE, { keepPin: true });
  assert.equal(packed.profile.pin, '1234');
  assert.equal(packed.wrongBook.length, 1);
});

test('V2.5 共享 Key：错口令解密失败；篡改密文解密失败', async () => {
  const pack = await encryptSharedKey(FAKE_KEY, 'teacher-pw-123', FAKE_STATE);
  await assert.rejects(decryptSharedKey(pack, 'wrong-password'), /口令不对或包已损坏/);
  const tampered = { ...pack, data: pack.data.slice(0, -4) + 'AAAA' };
  await assert.rejects(decryptSharedKey(tampered, 'teacher-pw-123'), /口令不对或包已损坏/);
  // 解出的不是 AQ. 开头的 Key 也按口令不对处理（不是把原始错误往外抛）
  const bad = await encryptSharedKey('hello-not-a-key', 'teacher-pw-123');
  await assert.rejects(decryptSharedKey(bad, 'teacher-pw-123'), /口令不对或包已损坏/);
});

test('V2.5 共享 Key：包格式不对报“包还没生成/包已损坏”，不抛未处理异常', async () => {
  await assert.rejects(decryptSharedKey(null, 'x'), /包还没生成/);
  await assert.rejects(decryptSharedKey({ v: 1, salt: '', iv: '', data: '' }, 'x'), /包还没生成/);
  await assert.rejects(decryptSharedKey({ v: 1 }, 'x'), /包还没生成/);
  await assert.rejects(decryptSharedKey({ v: 1, salt: '!!!', iv: '!!!', data: '!!!' }, 'x'), /包已损坏/);
  // loadSharedPack：404 和取不到都按“包还没生成”报
  const notFound = async () => ({ ok: false, status: 404 });
  await assert.rejects(loadSharedPack(notFound), /包还没生成/);
  const throwing = async () => { throw new Error('network down'); };
  await assert.rejects(loadSharedPack(throwing), /包还没生成/);
  const good = async () => ({ ok: true, json: async () => ({ v: 1, salt: 'c2FsdA==', iv: 'aXY=', data: 'ZGF0YQ==' }) });
  const pack = await loadSharedPack(good);
  assert.equal(pack.v, 1);
});

test('V2.5 全站口令：账号必须是 test；登录标记读写', () => {
  assert.equal(SITE_ACCOUNT, 'test');
  assert.equal(isSiteAccount('test'), true);
  assert.equal(isSiteAccount(' test '), true);
  assert.equal(isSiteAccount('teacher'), false);
  assert.equal(isSiteAccount(''), false);
  assert.equal(isSiteAccount(null), false);
  const storage = memStore();
  assert.equal(isSiteAuthed(storage), false);
  markSiteAuthed(storage, '2026-11-27');
  assert.equal(isSiteAuthed(storage), true);
  assert.equal(storage.getItem('zkq_auth'), '2026-11-27');
});

test('V2.7 登录页重新贴 Key：只有 AQ. 开头、够长的串才算 Key', () => {
  assert.equal(isValidTeacherKey(`AQ.${'x'.repeat(30)}`), true);
  assert.equal(isValidTeacherKey(`  AQ.${'x'.repeat(30)}  `), true);
  assert.equal(isValidTeacherKey('AIzaSyAbcdefghijklmnopqrstuvwxyz123456'), false);
  assert.equal(isValidTeacherKey('AQ.太短'), false);
  assert.equal(isValidTeacherKey(''), false);
  assert.equal(isValidTeacherKey(null), false);
});

test('V2.8 口令门重新贴 Key：Gemini（AQ.）和火山（ark-/UUID）两种 Key 都能进', () => {
  const gemini = `AQ.${'x'.repeat(30)}`;
  // 注意：这里故意用拼接，不把完整的 ark- Key 字面量写进文件（仓库有密钥扫描，
  // 哪怕是假 Key，只要长得像真的就会拦推送；真 Key 的片段更不能写进来）。
  const arkNew = 'ark-' + '22222222-3333-4444-5555-666666666666' + '-99999';
  const arkOld = '11111111-2222-3333-4444-555555555555';
  assert.equal(isValidGateKey(gemini), true);
  assert.equal(isValidGateKey(`  ${arkNew}  `), true, '前后空格不影响');
  assert.equal(isValidGateKey(arkOld), true, '纯 UUID 的老格式火山 Key 也能进');
  assert.equal(isValidGateKey('AIzaSyAbcdefghijklmnopqrstuvwxyz123456'), false);
  assert.equal(isValidGateKey('ark-太短'), false);
  assert.equal(isValidGateKey(''), false);
  assert.equal(isValidGateKey(null), false);
  assert.equal(gateKeySlot(gemini), 'gemini', 'AQ. 存 Gemini 槽');
  assert.equal(gateKeySlot(arkNew), 'ark', 'ark- 存火山槽');
  assert.equal(gateKeySlot(arkOld), 'ark', 'UUID 存火山槽');
  // 按槽存进本机，进站口令门就认（hasAnyTeacherKey）
  const storage = memStore();
  assert.equal(hasAnyTeacherKey(storage), false);
  saveArkKey(storage, arkNew);
  assert.equal(hasAnyTeacherKey(storage), true);
});

test('每日题量改成 21 道：新档案默认 21 题/50 分钟', () => {
  const p = defaultState().profile;
  assert.equal(p.dailyQuestions, 21);
  assert.equal(p.dailyGoalMinutes, 50);
});

test('旧 12 题档自动升到 21 题，配套 30 分钟升到 50 分钟，其他自选值不动', () => {
  assert.deepEqual(migrateProfile({ dailyQuestions: 12, dailyGoalMinutes: 30 }), { dailyQuestions: 21, dailyGoalMinutes: 50 });
  assert.deepEqual(migrateProfile({ dailyQuestions: 12, dailyGoalMinutes: 45 }), { dailyQuestions: 21, dailyGoalMinutes: 45 });
  assert.deepEqual(migrateProfile({ dailyQuestions: 5, dailyGoalMinutes: 30 }), { dailyQuestions: 5, dailyGoalMinutes: 30 });
  assert.deepEqual(migrateProfile({ dailyQuestions: 21, dailyGoalMinutes: 50 }), { dailyQuestions: 21, dailyGoalMinutes: 50 });
});

test('首页版本行：UTC 时间转成北京时间显示，缺字段时不渲染', () => {
  assert.equal(formatUpdateTime('2026-11-29T10:39:03.065Z'), '2026-11-29 18:39');
  assert.equal(formatUpdateTime(''), '');
  assert.equal(formatUpdateTime('not-a-date'), '');
  assert.equal(versionLine({ version: 'zkq-v6', generatedAt: '2026-11-29T10:39:03.065Z' }), '版本 zkq-v6 · 内容更新于 2026-11-29 18:39');
  assert.equal(versionLine({ generatedAt: '2026-11-29T10:39:03.065Z' }), '内容更新于 2026-11-29 18:39');
  assert.equal(versionLine({}), '');
});

test('火山老师：提供商默认 gemini；切到 ark 后首问走 Ark 接口（Bearer 鉴权）', async () => {
  const storage = memStore();
  assert.equal(getTeacherProvider(storage), 'gemini');
  saveTeacherProvider(storage, 'ark');
  assert.equal(getTeacherProvider(storage), 'ark');
  saveTeacherProvider(storage, 'bogus');
  assert.equal(getTeacherProvider(storage), 'gemini');
  saveTeacherProvider(storage, 'ark');
  saveArkKey(storage, '11111111-2222-3333-4444-555555555555');
  assert.equal(getArkModel(storage), TEACHER_ARK_DEFAULT_MODEL);
  assert.equal(hasAnyTeacherKey(storage), true);
  assert.equal(isValidArkKey('11111111-2222-3333-4444-555555555555'), true);
  assert.equal(isValidArkKey('太短'), false);

  let seen = null;
  const fakeFetch = async (url, opts) => {
    seen = { url, opts };
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '先想第一步是什么。' } }] }),
    };
  };
  const q = { id: 'q-ark1', prompt: 'I ___ a student.', answer: 'B', explanation: '略' };
  const r = await askTeacher({ question: q, topicName: 'be 动词', myAnswer: 'D', storage, fetchImpl: fakeFetch });
  assert.equal(r.text, '先想第一步是什么。');
  assert.equal(r.cached, false);
  assert.equal(seen.url, TEACHER_ARK_ENDPOINT);
  assert.equal(seen.opts.headers.Authorization, 'Bearer 11111111-2222-3333-4444-555555555555');
  const body = JSON.parse(seen.opts.body);
  assert.equal(body.model, TEACHER_ARK_DEFAULT_MODEL);
  assert.equal(body.max_tokens, 600);
  assert.equal(body.messages[0].role, 'system');
  assert.ok(body.messages[0].content.includes('一次只讲一步'));
  assert.equal(body.messages[1].role, 'user');
  assert.ok(body.messages[1].content.includes('I ___ a student.'));
  // 第二次读缓存，不再发请求
  const r2 = await askTeacher({ question: q, topicName: 'be 动词', myAnswer: 'D', storage, fetchImpl: fakeFetch });
  assert.equal(r2.cached, true);
});

test('火山老师：没填 Ark Key 抛 NO_KEY；429 抛 RATE_LIMIT', async () => {
  const storage = memStore();
  saveTeacherProvider(storage, 'ark');
  await assert.rejects(
    askTeacher({ question: { id: 'q-ark2', prompt: '题', answer: 'A' }, storage, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }),
    /NO_KEY/,
  );
  saveArkKey(storage, '11111111-2222-3333-4444-555555555555');
  await assert.rejects(
    askTeacher({ question: { id: 'q-ark3', prompt: '题', answer: 'A' }, storage, fetchImpl: async () => ({ ok: false, status: 429 }) }),
    /RATE_LIMIT/,
  );
  // 没开通模型报 400（ModelNotOpen）时抛 HTTP_400，不重试
  await assert.rejects(
    askTeacher({ question: { id: 'q-ark4', prompt: '题', answer: 'A' }, storage, fetchImpl: async () => ({ ok: false, status: 400 }) }),
    /HTTP_400/,
  );
});

test('火山老师：追问把讨论记录转成 user/assistant 消息，system 在最前', () => {
  const q = { id: 'q-ark5', prompt: '题', answer: 'A' };
  const thread = [
    { role: 'teacher', text: '你觉得第一步该先看什么？' },
    { role: 'user', text: '先看主语。' },
    { role: 'teacher', text: '对，主语是 I。' },
    { role: 'user', text: '所以用 am？' },
  ];
  const msgs = buildArkMessages({ question: q, topicName: '考点', myAnswer: 'B', thread });
  assert.equal(msgs[0].role, 'system');
  assert.deepEqual(msgs.slice(1).map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  assert.ok(msgs[1].content.includes('题'));
  assert.equal(msgs[2].content, '你觉得第一步该先看什么？');
  assert.equal(msgs[5].content, '所以用 am？');
  // 同一份 thread 转 Gemini contents 仍是 user/model 交替（回归）
  const contents = buildTeacherFollowUpContents({ question: q, topicName: '考点', myAnswer: 'B', thread });
  assert.deepEqual(contents.map((c) => c.role), ['user', 'model', 'user', 'model', 'user']);
});

test('火山老师：追问走 Ark 接口，system 用追问版提示词', async () => {
  const storage = memStore();
  saveTeacherProvider(storage, 'ark');
  saveArkKey(storage, '11111111-2222-3333-4444-555555555555');
  let seen = null;
  const fakeFetch = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '对，就是 am。' } }] }) };
  };
  const q = { id: 'q-ark6', prompt: '题', answer: 'A' };
  const thread = [{ role: 'teacher', text: '先看主语。' }, { role: 'user', text: '主语是 I。' }];
  const r = await askTeacherFollowUp({ question: q, topicName: '考点', myAnswer: 'B', thread, storage, fetchImpl: fakeFetch });
  assert.equal(r.text, '对，就是 am。');
  const body = JSON.parse(seen.opts.body);
  assert.equal(body.messages[0].role, 'system');
  assert.ok(body.messages[0].content.includes('继续讨论'));
  assert.deepEqual(body.messages.slice(1).map((m) => m.role), ['user', 'assistant', 'user']);
});

test('火山模型选型：默认 2.1-pro；精选列表含 Evolving/DeepSeek/Kimi，无重复', () => {
  assert.equal(TEACHER_ARK_DEFAULT_MODEL, 'doubao-seed-2.1-pro');
  assert.ok(Array.isArray(TEACHER_ARK_MODELS) && TEACHER_ARK_MODELS.length >= 6);
  const ids = TEACHER_ARK_MODELS.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(TEACHER_ARK_DEFAULT_MODEL));
  assert.ok(ids.includes('doubao-seed-evolving'));
  assert.ok(ids.includes('deepseek-v4-pro'));
  assert.ok(ids.includes('kimi-k3.1-pro'));
  assert.ok(ids.includes('doubao-seed-2.1-lite'));
  for (const m of TEACHER_ARK_MODELS) {
    assert.equal(typeof m.id, 'string');
    assert.ok(m.id.length > 5);
    assert.equal(typeof m.label, 'string');
    assert.ok(m.label.length > 0);
  }
  const storage = memStore();
  assert.equal(getArkModel(storage), TEACHER_ARK_DEFAULT_MODEL);
});

test('火山轮换链：首选在最前、去重、最多 6 个', () => {
  const chain = buildArkModelChain('deepseek-v4-pro');
  assert.equal(chain[0], 'deepseek-v4-pro');
  assert.equal(chain.length, TEACHER_ARK_CHAIN_MAX);
  assert.equal(new Set(chain).size, chain.length);
  assert.ok(chain.includes('doubao-seed-2.1-pro'));
  const def = buildArkModelChain(TEACHER_ARK_DEFAULT_MODEL);
  assert.equal(def[0], TEACHER_ARK_DEFAULT_MODEL);
  assert.equal(def.length, TEACHER_ARK_CHAIN_MAX);
  // 首选不在精选列表里时也放最前、不丢
  const custom = buildArkModelChain('my-custom-model');
  assert.equal(custom[0], 'my-custom-model');
  assert.equal(custom.length, TEACHER_ARK_CHAIN_MAX);
});

test('火山轮换：主模型 429 后自动换下一个成功；网络异常不重试直接抛', async () => {
  const storage = memStore();
  saveTeacherProvider(storage, 'ark');
  saveArkKey(storage, '11111111-2222-3333-4444-555555555555');
  const seenModels = [];
  const fakeFetch = async (url, opts) => {
    const model = JSON.parse(opts.body).model;
    seenModels.push(model);
    if (model === TEACHER_ARK_DEFAULT_MODEL) return { ok: false, status: 429 };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '换了个老师来讲。' } }] }) };
  };
  const q = { id: 'q-chain1', prompt: '题', answer: 'A', explanation: '略' };
  const r = await askTeacher({ question: q, topicName: '考点', myAnswer: 'B', storage, fetchImpl: fakeFetch });
  assert.equal(r.text, '换了个老师来讲。');
  assert.deepEqual(seenModels.slice(0, 2), [TEACHER_ARK_DEFAULT_MODEL, 'doubao-seed-evolving']);

  // 网络异常：只试一次就抛，不轮换
  let netCalls = 0;
  const netFail = async () => { netCalls += 1; throw new TypeError('fetch failed'); };
  await assert.rejects(
    askTeacher({ question: { id: 'q-chain2', prompt: '题', answer: 'A' }, storage, fetchImpl: netFail }),
    /fetch failed/,
  );
  assert.equal(netCalls, 1);

  // 401（Key 错了）：只试一次就抛，换模型也没用
  let authCalls = 0;
  const authFail = async () => { authCalls += 1; return { ok: false, status: 401 }; };
  await assert.rejects(
    askTeacher({ question: { id: 'q-chain3', prompt: '题', answer: 'A' }, storage, fetchImpl: authFail }),
    /HTTP_401/,
  );
  assert.equal(authCalls, 1);

  // 链上全挂：抛最后一个错误
  const allFail = async () => ({ ok: false, status: 500 });
  await assert.rejects(
    askTeacher({ question: { id: 'q-chain4', prompt: '题', answer: 'A' }, storage, fetchImpl: allFail }),
    /HTTP_500/,
  );
});

// ---- 家长入口“测试一下” ----
test('测试按钮：火山通了报出用的模型；401 报 Key 不对；网络异常报连不上', async () => {
  const arkOk = async (url, opts) => ({
    ok: true, status: 200,
    json: async () => ({ choices: [{ message: { content: '你好' } }] }),
  });
  const storage = memStore();
  saveTeacherProvider(storage, 'ark');
  saveArkKey(storage, '11111111-2222-3333-4444-555555555555');
  const r1 = await testTeacherConnection({ storage, fetchImpl: arkOk });
  assert.equal(r1.ok, true);
  assert.equal(r1.provider, 'ark');
  assert.equal(r1.model, TEACHER_ARK_DEFAULT_MODEL);
  assert.equal(r1.reply, '你好');
  assert.ok(teacherTestMessage(r1).includes('通了'));
  assert.ok(teacherTestMessage(r1).includes(TEACHER_ARK_DEFAULT_MODEL));

  // Key 不对：401 不轮换，直接报 HTTP_401
  const r2 = await testTeacherConnection({ storage, fetchImpl: async () => ({ ok: false, status: 401 }) });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'HTTP_401');
  assert.ok(teacherTestMessage(r2).includes('Key 不对'));

  // 网络不通：fetch 抛 TypeError，报 NETWORK（不重试）
  const r3 = await testTeacherConnection({ storage, fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(r3.code, 'NETWORK');
  assert.ok(teacherTestMessage(r3).includes('连不上火山'));

  // 没填 Key：报 NO_KEY
  const empty = memStore();
  saveTeacherProvider(empty, 'ark');
  const r4 = await testTeacherConnection({ storage: empty, fetchImpl: arkOk });
  assert.equal(r4.code, 'NO_KEY');
  assert.ok(teacherTestMessage(r4).includes('还没填 Key'));

  // 主模型 429，自动换下一个成功，报出真正用的模型
  const seen = [];
  const rotate = async (url, opts) => {
    const m = JSON.parse(opts.body).model;
    seen.push(m);
    if (m === TEACHER_ARK_DEFAULT_MODEL) return { ok: false, status: 429 };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '你好' } }] }) };
  };
  const r5 = await testTeacherConnection({ storage, fetchImpl: rotate });
  assert.equal(r5.ok, true);
  assert.equal(r5.model, 'doubao-seed-evolving');
  assert.deepEqual(seen.slice(0, 2), [TEACHER_ARK_DEFAULT_MODEL, 'doubao-seed-evolving']);
});

test('测试按钮：错误分类——5xx、超时、Gemini 也能测', async () => {
  assert.equal(classifyTeacherTestError(new Error('HTTP_500')), 'HTTP_5xx');
  assert.equal(classifyTeacherTestError(new Error('HTTP_503')), 'HTTP_5xx');
  const abort = new Error('aborted');
  abort.name = 'AbortError';
  assert.equal(classifyTeacherTestError(abort), 'TIMEOUT');
  assert.ok(teacherTestMessage({ ok: false, provider: 'ark', code: 'TIMEOUT' }).includes('想得太久'));
  assert.equal(classifyTeacherTestError(new TypeError('fetch failed')), 'NETWORK');
  assert.equal(classifyTeacherTestError(new Error('???')), 'UNKNOWN');

  const storage = memStore();
  saveTeacherProvider(storage, 'gemini');
  storage.setItem('zkq_teacher_key', 'test-key');
  const gemOk = async () => ({
    ok: true, status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: '你好' }] } }] }),
  });
  const r = await testTeacherConnection({ storage, fetchImpl: gemOk });
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'gemini');
  assert.equal(r.model, TEACHER_DEFAULT_MODEL);
  assert.ok(teacherTestMessage(r).includes('通了'));
});

test('问老师：超过时限就停，不会一直转圈；时限内能回就正常讲', async () => {
  const storage = memStore();
  saveTeacherProvider(storage, 'ark');
  saveArkKey(storage, '11111111-2222-3333-4444-555555555555');
  // 模拟 300 毫秒才回：20 毫秒时限内一定超时，500 毫秒时限内能回
  const slowFetch = async (url, opts) => {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 300);
      opts.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        const e = new Error('aborted');
        e.name = 'AbortError';
        reject(e);
      });
    });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '先看第一步。' } }] }) };
  };
  const q = { id: 'q-timeout1', prompt: '题', answer: 'A', explanation: '略' };
  await assert.rejects(
    askTeacher({ question: q, topicName: '考点', myAnswer: 'B', storage, fetchImpl: slowFetch, timeoutMs: 20 }),
    (e) => e.name === 'AbortError',
  );
  const r = await askTeacher({ question: q, topicName: '考点', myAnswer: 'B', storage, fetchImpl: slowFetch, timeoutMs: 500 });
  assert.equal(r.text, '先看第一步。');
});

// ---- 轮着显示（题组） ----
test('轮着显示：相似度算法与 Python difflib 一致', () => {
  // 数值是 Python difflib.SequenceMatcher(None, a, b).ratio() 的实测值
  const cases = [
    ['哪个单词的意思是「幽默的」？', '哪个单词的意思是「背景」？', 0.8148],
    ['解方程 2(x-3)=4-(x+1)。（只填 x 的值）', '解方程 5(x+2)-3(2x-1)=4。（只填 x 的值）', 0.7241],
    ['铸牢中华民族共同体意识的地位是什么？', '铸牢中华民族共同体意识的含义是？', 0.8235],
    ['This is my desk. The pencil is mine.', 'This is my desk. The pencil is his.', 0.9296],
    ['完全不同', '毫不相干的东西', 0.1818],
    ['甲乙丙', '丁戊己庚', 0],
  ];
  for (const [a, b, expected] of cases) {
    assert.ok(Math.abs(sequenceRatio(a, b) - expected) < 0.001, `${a} / ${b}`);
  }
  assert.equal(sequenceRatio('', ''), 1);
  assert.equal(sequenceRatio('abc', ''), 0);
});

test('轮着显示：题组索引双向搭子、hidden 不进搭子', () => {
  const g = buildGroupsIndex({ hidden: ['h1'], spacingPairs: [['a1', 'a2'], ['a2', 'a3'], ['h1', 'x1']] });
  assert.ok(isHidden('h1', g));
  assert.ok(!isHidden('a1', g));
  assert.deepEqual([...g.mates.get('a2')].sort(), ['a1', 'a3']);
  assert.deepEqual([...g.mates.get('a1')], ['a2']);
  assert.equal(g.mates.has('h1'), false);
  assert.equal(g.mates.has('x1'), false);
  // 搭子在 blocked 里就不能选；hidden 永远不能选；其余都能选
  assert.equal(isPickable('a1', g, new Set(['a2'])), false);
  assert.equal(isPickable('a1', g, new Set(['a3'])), true);
  assert.equal(isPickable('h1', g, new Set()), false);
  assert.equal(isPickable('a1', EMPTY_GROUPS, new Set(['a2'])), true);
});

test('轮着显示：真数据文件——338 对、0 道真重复、9 道写作专题题干已写明单元', () => {
  const groups = loadJSON('question-groups.json');
  assert.equal(groups.version, 1);
  assert.deepEqual(groups.hidden, []);
  assert.equal(groups.spacingPairs.length, 338);
  const all = {};
  for (const file of readdirSync(join(DATA, 'questions')).filter((f) => f.endsWith('.json'))) {
    for (const q of loadJSON(`questions/${file}`)) all[q.id] = q;
  }
  const topics = {};
  for (const file of readdirSync(join(DATA, 'topics')).filter((f) => f.endsWith('.json'))) {
    for (const t of loadJSON(`topics/${file}`)) topics[t.id] = t;
  }
  const seen = new Set();
  for (const [a, b] of groups.spacingPairs) {
    assert.ok(all[a] && all[b], `${a} / ${b} 要在库里`);
    assert.equal(all[a].topicId, all[b].topicId, `${a} / ${b} 必须同考点`);
    assert.notEqual(all[a].prompt, all[b].prompt, `${a} / ${b} 题干不能完全相同`);
    const key = [a, b].sort().join('|');
    assert.ok(!seen.has(key), `${key} 不能重复`);
    seen.add(key);
  }
  // “本单元写作专题”一共 9 道题，分属不同单元、答案本来就不同，不是真重复；
  // 题干已写明单元，混在一起做也不会含糊
  const writing = {
    cnc_j005_q1: '七年级上册第1单元',
    cnc_j067_q1: '八年级上册第2单元',
    cnc_j073_q1: '八年级上册第3单元',
    cnc_j080_q1: '八年级上册第4单元',
    cnc_j085_q1: '八年级上册第5单元',
    cnc_j091_q1: '八年级上册第6单元',
    cnc_j108_q1: '八年级下册第3单元',
    cnc_j118_q1: '八年级下册第5单元',
    cnc_j135_q1: '九年级上册第2单元',
  };
  for (const [id, unit] of Object.entries(writing)) {
    assert.ok(all[id].prompt.includes(unit), `${id} 题干要写明${unit}`);
  }
  assert.notEqual(all.cnc_j080_q1.answer, all.cnc_j085_q1.answer);
});

test('轮着显示：组关时 hidden 不出、搭子不同关、搭子的搭子（最近做过）也不出', () => {
  const topics = [
    { id: 'T', chapter: 'c', grade: 7 },
    { id: 'U', chapter: 'c', grade: 7 },
  ];
  const qs = [
    mkQ('t1', 'T'), mkQ('t2', 'T'), mkQ('t3', 'T'),
    mkQ('t4', 'T', 'standard'),
    mkQ('u1', 'U'), mkQ('u2', 'U'),
  ];
  const groups = buildGroupsIndex({ hidden: ['t3'], spacingPairs: [['t1', 't2']] });
  const state = { recent: [], topicStats: {}, wrongBook: [], flashcards: {} };
  const s1 = buildSession({ subject: 'math', topics, questions: qs, state, size: 4, groups });
  const ids1 = s1.questions.map((q) => q.id);
  assert.equal(ids1.length, 4);
  assert.ok(!ids1.includes('t3'), 'hidden 的题不能出');
  assert.ok(!(ids1.includes('t1') && ids1.includes('t2')), '搭子不能同关');
  // t2 最近做过：开场不能是 t1（t1 的搭子 t2 在 recent 里），t1 整关都不能出
  const state2 = { recent: ['t2'], topicStats: {}, wrongBook: [], flashcards: {} };
  const s2 = buildSession({ subject: 'math', topics, questions: qs, state: state2, size: 4, groups });
  const ids2 = s2.questions.map((q) => q.id);
  assert.ok(!ids2.includes('t1'), '搭子最近做过，这道也不能出');
  assert.ok(!ids2.includes('t3'), 'hidden 的题不能出');
  assert.equal(ids2.length, 4);
});

test('轮着显示：变式/确认题跳过 hidden 与 blocked 的搭子，回溯题也一样', () => {
  const qbt = groupByTopic([
    mkQ('v1', 'V'), mkQ('v2', 'V'), mkQ('v3', 'V'),
    mkQ('w1', 'W'), mkQ('w2', 'W'),
  ]);
  const groups = buildGroupsIndex({ hidden: ['v3'], spacingPairs: [['v1', 'v2'], ['w1', 'w2']] });
  // 变式：v1 是原题的搭子？不——blocked 里有 v1 时，v2 不能当变式
  const variant = pickVariantQuestion({
    topicId: 'V', questionsByTopic: qbt, excludeIds: ['v1'], groups, blockedIds: ['v1'],
  });
  assert.equal(variant, null);
  // blocked 里没有 v1 时，v2 可以当变式；v3 是 hidden，永远跳过
  const variant2 = pickVariantQuestion({
    topicId: 'V', questionsByTopic: qbt, excludeIds: ['v1'], groups, blockedIds: [],
  });
  assert.equal(variant2.id, 'v2');
  // 确认题同理
  const confirm = pickConfirmQuestion({
    topicId: 'V', questionsByTopic: qbt, excludeIds: ['v1'], groups, blockedIds: ['v1'],
  });
  assert.equal(confirm, null);
  // 回溯：W 考点的题里 w1 在 blocked 里、w2 是 w1 的搭子，都不能出，只能出 w3
  const diag = diagnose({
    topicId: 'C', deps: [{ from: 'W', to: 'C', strength: 'hard' }],
    questionsByTopic: groupByTopic([
      mkQ('w1', 'W'), mkQ('w2', 'W'), mkQ('w3', 'W'),
    ]),
    topicById: { C: { id: 'C', name: 'C' }, W: { id: 'W', name: 'W', description: 'x' } },
    groups, blockedIds: ['w1'],
  });
  assert.ok(diag);
  assert.deepEqual(diag.questions.map((q) => q.id), ['w3']);
  assert.ok(diag.questions.every((q) => q.id !== 'v3'), '回溯题不能是 hidden');
});

/* ---------- 学单词（英语从零开始） ---------- */

const wordFakeEntries = [
  { word: 'cat', gloss: '猫', pos: 'n.', example: 'The cat is small.', example_cn: '这只猫很小。', hook: 'c-a-t' },
  { word: 'dog', gloss: '狗', pos: 'n.', example: 'The dog is big.', example_cn: '这只狗很大。', hook: 'o 读“奥”' },
  { word: 'bird', gloss: '鸟', pos: 'n.', example: 'A bird can fly.', example_cn: '一只鸟会飞。', hook: 'ir 读“”' },
  { word: 'apple', gloss: '苹果', pos: 'n.', example: 'The apple is red.', example_cn: '这个苹果是红色的。', hook: '阿婆吃苹果' },
  { word: 'book', gloss: '书', pos: 'n.', example: 'This is a book.', example_cn: '这是一本书。', hook: 'oo 读“”' },
  { word: 'pen', gloss: '钢笔', pos: 'n.', example: 'This is my pen.', example_cn: '这是我的钢笔。', hook: 'p 读“拍”' },
];

test('学单词：起步 100 词真实数据——100 个不重复、都有钩子、每个词都能拼出释义', () => {
  const starter = loadJSON('words/english-starter-100.json');
  const bank = loadJSON('words/english-words.json');
  assert.equal(starter.length, 100);
  assert.equal(new Set(starter.map((e) => e.word)).size, 100);
  assert.equal(WORD_STARTER_TOTAL, 100);
  const joined = joinStarterWords(starter, bank);
  assert.equal(joined.length, 100);
  for (const e of joined) {
    assert.ok(e.word, '词不能为空');
    assert.ok(e.hook && e.hook.length <= 40, `${e.word} 的钩子要有一句、不超过 40 字`);
    assert.ok(e.gloss, `${e.word} 拼不出中文释义`);
    assert.ok(e.example, `${e.word} 拼不出例句`);
  }
  // 起步表里词库没有的那 34 个基础词（人称、be 动词、冠词、打招呼）必须自带释义和例句
  const byWord = new Map(bank.map((e) => [e.word, e]));
  const inline = starter.filter((e) => !byWord.has(e.word));
  assert.equal(inline.length, 34);
  for (const e of inline) {
    assert.ok(e.gloss && e.example && e.example_cn, `${e.word} 不在词库里，必须自带释义和例句`);
  }
  // 顺序是教学顺序：人称代词在前，be 动词紧跟其后
  const words = joined.map((e) => e.word);
  assert.deepEqual(words.slice(0, 7), ['I', 'you', 'he', 'she', 'it', 'we', 'they']);
  assert.deepEqual(words.slice(7, 10), ['am', 'is', 'are']);
});

test('学单词：新档自带词卡状态字段', () => {
  const s = defaultState();
  assert.deepEqual(s.wordCards, {});
  assert.equal(s.wordPlacement, null);
  assert.equal(s.wordDaily, null);
});

test('学单词：摸底会的词进 1 盒、3 天后复查，不会的留在待学队列', () => {
  const s = defaultState();
  applyPlacement(s, ['cat', 'dog'], '2026-11-29');
  assert.equal(s.wordPlacement.done, true);
  assert.deepEqual(s.wordCards.cat, { box: 1, due: '2026-12-02', learnedAt: '2026-11-29' });
  assert.equal(s.wordCards.bird, undefined);
  const plan = todayWordPlan(s, wordFakeEntries, '2026-11-29');
  assert.deepEqual(plan.review, []);
  assert.deepEqual(plan.newWords.map((e) => e.word), ['bird', 'apple', 'book', 'pen']);
});

test('学单词：当天计划先复习到期的、再学 5 个新词', () => {
  const s = defaultState();
  applyPlacement(s, ['cat'], '2026-11-29');
  // cat 3 天后到期：12-02 当天它就是复习项，排在新词前面
  const plan = todayWordPlan(s, wordFakeEntries, '2026-12-02');
  assert.deepEqual(plan.review.map((e) => e.word), ['cat']);
  assert.deepEqual(plan.newWords.map((e) => e.word), ['dog', 'bird', 'apple', 'book', 'pen']);
  assert.equal(plan.newWords.length, WORDS_PER_DAY);
});

test('学单词：盒子间隔——全对升盒、错了回 0 盒、3 盒封顶', () => {
  const s = defaultState();
  // 按到期日一路答对：11-29 学会（1 盒，3 天后复查）→ 12-02（2 盒，7 天后）→ 12-09（3 盒，14 天后）
  recordWordCard(s, 'cat', true, '2026-11-29');
  assert.deepEqual(s.wordCards.cat, { box: 1, due: '2026-12-02', learnedAt: '2026-11-29' });
  assert.equal(s.points, 1);
  recordWordCard(s, 'cat', true, '2026-12-02');
  assert.deepEqual(s.wordCards.cat, { box: 2, due: '2026-12-09', learnedAt: '2026-11-29' });
  recordWordCard(s, 'cat', true, '2026-12-09');
  assert.deepEqual(s.wordCards.cat, { box: 3, due: '2026-12-23', learnedAt: '2026-11-29' });
  recordWordCard(s, 'cat', true, '2026-12-23');
  assert.equal(s.wordCards.cat.box, 3, '3 盒封顶，不会再升');
  assert.equal(s.wordCards.cat.due, '2027-01-06');
  recordWordCard(s, 'dog', false, '2026-11-29');
  assert.deepEqual(s.wordCards.dog, { box: 0, due: '2026-11-30', learnedAt: '2026-11-29' });
  assert.equal(s.points, 4, '错了不给分，全对才给');
});

test('学单词：三方向考题——每道 4 个选项、恰好一个正确、选项不重复', () => {
  const entry = wordFakeEntries[0];
  for (const mode of ['en-cn', 'cn-en', 'listen']) {
    const q = buildWordQuiz(entry, wordFakeEntries, mode);
    assert.equal(q.options.length, 4, `${mode} 应有 4 个选项`);
    assert.equal(q.options.filter((o) => o.correct).length, 1, `${mode} 应恰好一个正确`);
    assert.equal(new Set(q.options.map((o) => o.text)).size, 4, `${mode} 选项不能重复`);
    assert.ok(q.options.some((o) => o.correct && o.text === q.answer), `${mode} 正确项要和答案一致`);
  }
  const enCn = buildWordQuiz(entry, wordFakeEntries, 'en-cn');
  assert.equal(enCn.prompt, 'cat');
  assert.equal(enCn.answer, '猫');
  const listen = buildWordQuiz(entry, wordFakeEntries, 'listen');
  assert.equal(listen.prompt, '', '听音题不能把单词显示出来');
  assert.equal(listen.speak, 'cat');
});

test('学单词：进度统计与当天计数', () => {
  const s = defaultState();
  applyPlacement(s, ['cat', 'dog'], '2026-11-29');
  recordWordCard(s, 'cat', true, '2026-11-29');
  recordWordCard(s, 'cat', true, '2026-11-30');
  recordWordCard(s, 'cat', true, '2026-12-03');
  const st = wordStats(s, 100, '2026-12-03');
  assert.equal(st.learned, 2);
  assert.equal(st.mastered, 1, 'cat 到 3 盒算掌握，dog 还在 1 盒');
  assert.equal(st.dueToday, 1, 'dog 12-02 到期，12-03 当天待复习');
  countWordLearned(s, true, '2026-12-03');
  countWordLearned(s, false, '2026-12-03');
  assert.deepEqual(s.wordDaily, { date: '2026-12-03', newLearned: 1, reviewed: 1 });
  ensureWordDaily(s, '2026-12-04');
  assert.deepEqual(s.wordDaily, { date: '2026-12-04', newLearned: 0, reviewed: 0 }, '换天清零');
});

/* ---------- 学概念（社会先学） ---------- */

const conceptFakeCards = [
  { topicId: 'cns_001', what: '权利是依法可以做的事，义务是依法必须做的事。', why: '享受权利的同时也要尽义务。', pitfall: '有言论自由也不能损害别人。', trick: '权利是“可以做”，义务是“必须做”。' },
  { topicId: 'cns_002', what: '公民的基本权利包括人身自由、政治权利等。', why: '选举权是政治权利。', pitfall: '受教育既是权利也是义务。', trick: '三类权利对号入座。' },
  { topicId: 'cns_016', what: '1840年鸦片战争爆发，中国近代史由此开始。', why: '战后签订《南京条约》。', pitfall: '林则徐领导虎门销烟。', trick: '1840 鸦片战争，中国近代史开端。' },
  { topicId: 'cns_062', what: '1851年，洪秀全在广西金田村起义。', why: '太平天国定都天京。', pitfall: '1856年天京事变让运动由盛转衰。', trick: '1851 金田起义 → 1856 天京事变 → 1864 天京陷落。' },
  { topicId: 'cns_085', what: '大洲分界线是地图上用来区分相邻大洲的界线。', why: '读图时沿着分界线看。', pitfall: '暂无', trick: '沿着分界线看，认清两侧各是哪洲。' },
  { topicId: 'cns_086', what: '世界各地的气候分成不同类型。', why: '看世界气候分布图。', pitfall: '气候特点讲怎么样，分布讲在哪里。', trick: '以温定带，以水定型。' },
];

test('学概念：90 张卡真实数据——cns_001–cns_090 齐全，每张都有技巧且不超过 40 字', () => {
  const cards = loadJSON('concept-cards/society-concept-cards.json');
  assert.equal(cards.length, 90);
  assert.equal(CONCEPT_TOTAL, 90);
  assert.deepEqual(cards.map((c) => c.topicId), Array.from({ length: 90 }, (_, i) => `cns_${String(i + 1).padStart(3, '0')}`));
  for (const c of cards) {
    assert.ok(c.what, `${c.topicId} 要有“是什么”`);
    assert.ok(c.why, `${c.topicId} 要有“为什么重要”`);
    assert.ok(c.pitfall, `${c.topicId} 要有易错点`);
    assert.ok(c.trick && c.trick.length <= 40, `${c.topicId} 的“怎么记”要有一句、不超过 40 字`);
  }
  // 口诀类技巧必须原样在卡里：朝代歌开头、核心价值观 24 字、时间锚点
  const byId = Object.fromEntries(cards.map((c) => [c.topicId, c]));
  assert.equal(byId.cns_011.trick, '夏商与西周，东周分两段。');
  assert.equal(byId.cns_010.trick, '三层各 8 字：富强民主文明和谐，自由平等公正法治，爱国敬业诚信友善。');
  assert.equal(byId.cns_018.trick, '1919 五四 → 1921 建党 → 1949 建国。');
});

test('学概念：新档自带概念卡状态字段', () => {
  const s = defaultState();
  assert.deepEqual(s.conceptCards, {});
  assert.equal(s.conceptDaily, null);
});

test('学概念：当天计划先复习到期的、再学 3 张新卡', () => {
  const s = defaultState();
  recordConceptCard(s, 'cns_001', true, '2026-11-29');
  // cns_001 1 盒、3 天后到期：12-02 当天它就是复习项，排在新卡前面
  const plan = todayConceptPlan(s, conceptFakeCards, '2026-12-02');
  assert.deepEqual(plan.review.map((c) => c.topicId), ['cns_001']);
  assert.deepEqual(plan.newCards.map((c) => c.topicId), ['cns_002', 'cns_016', 'cns_062']);
  assert.equal(plan.newCards.length, CONCEPTS_PER_DAY);
});

test('学概念：盒子间隔——考对升盒、错了回 0 盒、3 盒封顶', () => {
  const s = defaultState();
  recordConceptCard(s, 'cns_016', true, '2026-11-29');
  assert.deepEqual(s.conceptCards.cns_016, { box: 1, due: '2026-12-02', learnedAt: '2026-11-29' });
  assert.equal(s.points, 1);
  recordConceptCard(s, 'cns_016', true, '2026-12-02');
  assert.deepEqual(s.conceptCards.cns_016, { box: 2, due: '2026-12-09', learnedAt: '2026-11-29' });
  recordConceptCard(s, 'cns_016', true, '2026-12-09');
  assert.deepEqual(s.conceptCards.cns_016, { box: 3, due: '2026-12-23', learnedAt: '2026-11-29' });
  recordConceptCard(s, 'cns_016', true, '2026-12-23');
  assert.equal(s.conceptCards.cns_016.box, 3, '3 盒封顶，不会再升');
  assert.equal(s.conceptCards.cns_016.due, '2027-01-06');
  recordConceptCard(s, 'cns_062', false, '2026-11-29');
  assert.deepEqual(s.conceptCards.cns_062, { box: 0, due: '2026-11-30', learnedAt: '2026-11-29' });
  assert.equal(s.points, 4, '错了不给分，考对才给');
});

test('学概念：考题从这考点里挑基础题，复习时轮着换一道', () => {
  const questions = loadJSON('questions/society.json');
  const q0 = pickConceptCheckQuestion('cns_001', questions, 0);
  assert.ok(q0, 'cns_001 应有基础题可考');
  assert.equal(q0.topicId, 'cns_001');
  assert.equal(q0.difficulty, 'basic');
  assert.equal(q0.choices.length, 4);
  assert.ok(q0.choices.some((c) => c.key === q0.answer), '答案字母必须在选项里');
  const q1 = pickConceptCheckQuestion('cns_001', questions, 1);
  assert.ok(q1 && q1.id !== q0.id, '第 2 次考应换一道基础题');
  assert.equal(pickConceptCheckQuestion('cns_999', questions, 0), null, '没有这考点返回 null');
  // 90 个考点每个都至少有一道基础题可考
  const cards = loadJSON('concept-cards/society-concept-cards.json');
  for (const c of cards) {
    assert.ok(pickConceptCheckQuestion(c.topicId, questions, 0), `${c.topicId} 没有基础题可考`);
  }
});

test('学概念：进度统计与当天计数', () => {
  const s = defaultState();
  recordConceptCard(s, 'cns_001', true, '2026-11-29');
  recordConceptCard(s, 'cns_002', true, '2026-11-29');
  recordConceptCard(s, 'cns_001', true, '2026-12-02');
  recordConceptCard(s, 'cns_001', true, '2026-12-09');
  const st = conceptStats(s, 90, '2026-12-09');
  assert.equal(st.learned, 2);
  assert.equal(st.mastered, 1, 'cns_001 到 3 盒算掌握，cns_002 还在 1 盒');
  assert.equal(st.dueToday, 1, 'cns_002 12-02 到期，12-09 当天待复习');
  countConceptLearned(s, true, '2026-12-09');
  countConceptLearned(s, false, '2026-12-09');
  assert.deepEqual(s.conceptDaily, { date: '2026-12-09', newLearned: 1, reviewed: 1 });
  ensureConceptDaily(s, '2026-12-10');
  assert.deepEqual(s.conceptDaily, { date: '2026-12-10', newLearned: 0, reviewed: 0 }, '换天清零');
});

const scienceFakeCards = [
  { id: 'sci_001', subject: 'physics', kind: 'formula', topicId: 'cnp_003', title: '速度', formula: 'v = s / t', symbols: 'v 是速度，s 是路程，t 是时间', unit: 'm/s', example: { given: 's = 100m，t = 20s', ask: 'v 是多少？', vars: { s: 100, t: 20 }, expr: 's/t', answer: 5, unit: 'm/s' }, trick: '速度 = 路程 ÷ 时间。' },
  { id: 'sci_002', subject: 'physics', kind: 'formula', topicId: 'cnp_026', title: '密度', formula: 'ρ = m / V', symbols: 'ρ 是密度，m 是质量，V 是体积', unit: 'g/cm³', example: { given: 'm = 200g，V = 100cm³', ask: 'ρ 是多少？', vars: { m: 200, V: 100 }, expr: 'm/V', answer: 2, unit: 'g/cm³' }, trick: '密度 = 质量 ÷ 体积。' },
  { id: 'sci_016', subject: 'physics', kind: 'concept', topicId: 'cnp_017', title: '平面镜成像', what: '平面镜成的像是虚像，大小和物体相等。', why: '像和物关于镜面对称，做题先找对称点。', pitfall: '平面镜成虚像，不能用光屏承接。', trick: '等大、等距、垂直、对称。' },
  { id: 'sci_021', subject: 'chemistry', kind: 'concept', topicId: 'cnk_j006', title: '氧气', what: '氧气的化学式是 O₂，两个氧原子抱团。', why: '氧气能助燃，铁丝在氧气里剧烈燃烧。', pitfall: '氧气本身不燃烧，它是帮助燃烧。', trick: 'O₂ 是两个氧抱团。' },
];

test('学科学：48 张卡真实数据——15 张物理公式卡 + 33 张概念卡，每张都有口诀且不超过 40 字', () => {
  const cards = loadJSON('cards/science-cards.json');
  assert.equal(cards.length, 48);
  assert.equal(SCIENCE_TOTAL, 48);
  assert.deepEqual(cards.map((c) => c.id), Array.from({ length: 48 }, (_, i) => `sci_${String(i + 1).padStart(3, '0')}`));
  assert.equal(cards.filter((c) => c.kind === 'formula').length, 15);
  assert.equal(cards.filter((c) => c.kind === 'concept').length, 33);
  for (const c of cards) {
    assert.ok(c.title && c.topicId && c.subject, `${c.id} 要有标题、考点、科目`);
    assert.ok(c.trick && c.trick.length <= 40, `${c.id} 的口诀/怎么记要有一句、不超过 40 字`);
    if (c.kind === 'formula') {
      assert.ok(c.formula && c.symbols && c.unit, `${c.id} 公式卡要有公式、字母意思、单位`);
      assert.ok(c.example && typeof c.example.answer === 'number', `${c.id} 公式卡要有数字例题`);
      // 数字例题用 expr + vars 重新算一遍，必须等于 answer
      const fn = new Function(...Object.keys(c.example.vars), `return ${c.example.expr};`);
      const got = fn(...Object.values(c.example.vars));
      assert.ok(Math.abs(got - c.example.answer) < 1e-9, `${c.id} 例题重算 ${got} != ${c.example.answer}`);
    } else {
      assert.ok(c.what && c.why && c.pitfall, `${c.id} 概念卡要有是什么、为什么重要、易错点`);
      for (const k of ['what', 'why', 'pitfall']) assert.ok(c[k].length <= 40, `${c.id} 的 ${k} 不超过 40 字`);
    }
  }
  // 口诀类技巧必须原样在卡里：化合价、金属活动性、凸透镜、血液循环
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(byId.sci_024.trick, '一价氢氯钾钠银，二价氧钙钡镁锌；三铝四硅五价磷。');
  assert.equal(byId.sci_031.trick, '钾钙钠镁铝，锌铁锡铅氢，铜汞银铂金。');
  assert.equal(byId.sci_017.trick, '一倍焦距分虚实，二倍焦距分大小。');
  assert.equal(byId.sci_043.trick, '左体右肺：左心室走体循环，右心室走肺循环。');
});

test('学科学：48 张卡的考点都在题库里，每个考点至少有一道基础题可考', () => {
  const cards = loadJSON('cards/science-cards.json');
  const topics = [
    ...loadJSON('topics/physics.json'),
    ...loadJSON('topics/chemistry.json'),
    ...loadJSON('topics/biology.json'),
  ];
  const questions = [
    ...loadJSON('questions/physics.json'),
    ...loadJSON('questions/chemistry.json'),
    ...loadJSON('questions/biology.json'),
  ];
  const topicIds = new Set(topics.map((t) => t.id));
  for (const c of cards) {
    assert.ok(topicIds.has(c.topicId), `${c.id} 的考点 ${c.topicId} 不在题库里`);
    const q0 = pickConceptCheckQuestion(c.topicId, questions, 0);
    assert.ok(q0, `${c.id} 的考点 ${c.topicId} 没有基础题可考`);
    assert.equal(q0.difficulty, 'basic');
  }
});

test('学科学：新档自带科学卡状态字段', () => {
  const s = defaultState();
  assert.deepEqual(s.scienceCards, {});
  assert.equal(s.scienceDaily, null);
});

test('学科学：当天计划先复习到期的、再学 3 张新卡', () => {
  const s = defaultState();
  recordScienceCard(s, 'sci_001', true, '2026-11-29');
  // sci_001 1 盒、3 天后到期：12-02 当天它就是复习项，排在新卡前面
  const plan = todaySciencePlan(s, scienceFakeCards, '2026-12-02');
  assert.deepEqual(plan.review.map((c) => c.id), ['sci_001']);
  assert.deepEqual(plan.newCards.map((c) => c.id), ['sci_002', 'sci_016', 'sci_021']);
  assert.equal(plan.newCards.length, SCIENCE_PER_DAY);
});

test('学科学：盒子间隔——考对升盒、错了回 0 盒、3 盒封顶', () => {
  const s = defaultState();
  recordScienceCard(s, 'sci_001', true, '2026-11-29');
  assert.deepEqual(s.scienceCards.sci_001, { box: 1, due: '2026-12-02', learnedAt: '2026-11-29' });
  assert.equal(s.points, 1);
  recordScienceCard(s, 'sci_001', true, '2026-12-02');
  assert.deepEqual(s.scienceCards.sci_001, { box: 2, due: '2026-12-09', learnedAt: '2026-11-29' });
  recordScienceCard(s, 'sci_001', true, '2026-12-09');
  assert.deepEqual(s.scienceCards.sci_001, { box: 3, due: '2026-12-23', learnedAt: '2026-11-29' });
  recordScienceCard(s, 'sci_001', true, '2026-12-23');
  assert.equal(s.scienceCards.sci_001.box, 3, '3 盒封顶，不会再升');
  assert.equal(s.scienceCards.sci_001.due, '2027-01-06');
  recordScienceCard(s, 'sci_002', false, '2026-11-29');
  assert.deepEqual(s.scienceCards.sci_002, { box: 0, due: '2026-11-30', learnedAt: '2026-11-29' });
  assert.equal(s.points, 4, '错了不给分，考对才给');
});

test('学科学：选公式题——4 个选项、恰好一个正确、同科目、不重复', () => {
  const cards = loadJSON('cards/science-cards.json');
  const card = cards.find((c) => c.id === 'sci_001');
  const opts = buildFormulaOptions(card, cards);
  assert.equal(opts.length, 4);
  assert.equal(new Set(opts).size, 4, '选项不重复');
  assert.ok(opts.includes('v = s / t'), '正确公式必须在选项里');
  const byFormula = Object.fromEntries(cards.map((c) => [c.formula, c]));
  assert.ok(opts.every((f) => byFormula[f].subject === 'physics'), '干扰项必须是同科目公式');
  const chem = cards.find((c) => c.id === 'sci_021');
  assert.equal(buildFormulaOptions(chem, cards), null, '化学没有公式卡，选公式题跳过');
});

test('学科学：进度统计与当天计数', () => {
  const s = defaultState();
  recordScienceCard(s, 'sci_001', true, '2026-11-29');
  recordScienceCard(s, 'sci_002', true, '2026-11-29');
  recordScienceCard(s, 'sci_001', true, '2026-12-02');
  recordScienceCard(s, 'sci_001', true, '2026-12-09');
  const st = scienceStats(s, 48, '2026-12-09');
  assert.equal(st.learned, 2);
  assert.equal(st.mastered, 1, 'sci_001 到 3 盒算掌握，sci_002 还在 1 盒');
  assert.equal(st.dueToday, 1, 'sci_002 12-02 到期，12-09 当天待复习');
  countScienceLearned(s, true, '2026-12-09');
  countScienceLearned(s, false, '2026-12-09');
  assert.deepEqual(s.scienceDaily, { date: '2026-12-09', newLearned: 1, reviewed: 1 });
  ensureScienceDaily(s, '2026-12-10');
  assert.deepEqual(s.scienceDaily, { date: '2026-12-10', newLearned: 0, reviewed: 0 }, '换天清零');
});

/* ---------- 老师带着学：先学一句一句教，先听再看 ---------- */

test('老师带着学：单词一个词拆成四步——先听、再一句一句看，最后考', () => {
  const full = wordTeachSteps(wordFakeEntries[0]);
  assert.deepEqual(full.map((s) => s.id), ['listen', 'gloss', 'hook', 'example']);
  assert.deepEqual(full.map((s) => s.lang), ['en', 'zh', 'zh', 'en']);
  assert.equal(full[0].say, 'cat', '第 1 步读的是词本身');
  assert.equal(full[1].say, '猫', '第 2 步读的是中文意思');
  assert.equal(full[2].say, 'c-a-t', '第 3 步读的是记忆钩子');
  assert.equal(full[3].say, 'The cat is small.', '第 4 步读的是例句英文');
  assert.ok(full.every((s) => s.title && s.text && s.next), '每步都要有名字、要显示的那行、下一步按钮的字');
  // 没有钩子的词（858 词库续学）跳过钩子那步，不出空步
  const noHook = wordTeachSteps({ ...wordFakeEntries[0], hook: '' });
  assert.deepEqual(noHook.map((s) => s.id), ['listen', 'gloss', 'example']);
  // 没有例句的词跳过例句那步
  const noExample = wordTeachSteps({ ...wordFakeEntries[0], example: '', example_cn: '' });
  assert.deepEqual(noExample.map((s) => s.id), ['listen', 'gloss', 'hook']);
});

test('老师带着学：概念卡拆成四步——是什么、怎么记、为什么、小心别错', () => {
  const full = conceptTeachSteps(conceptFakeCards[0]);
  assert.deepEqual(full.map((s) => s.id), ['what', 'trick', 'why', 'pitfall']);
  assert.ok(full.every((s) => s.lang === 'zh'), '概念卡全是中文，全部中文读');
  assert.equal(full[0].say, conceptFakeCards[0].what);
  assert.equal(full[1].say, conceptFakeCards[0].trick);
  assert.equal(full[2].say, conceptFakeCards[0].why);
  assert.equal(full[3].say, conceptFakeCards[0].pitfall);
  // 易错点写了“暂无”的跳过那步，不出空步
  const noPitfall = conceptTeachSteps(conceptFakeCards[4]);
  assert.deepEqual(noPitfall.map((s) => s.id), ['what', 'trick', 'why']);
  // 没有口诀的跳过怎么记那步
  const noTrick = conceptTeachSteps({ ...conceptFakeCards[0], trick: '' });
  assert.deepEqual(noTrick.map((s) => s.id), ['what', 'why', 'pitfall']);
});

test('老师带着学：公式卡拆成三步——公式、口诀、例题；概念卡走概念步骤', () => {
  const formula = { kind: 'formula', id: 'sci_001', title: '速度', formula: 'v = s / t', symbols: 'v 表示速度，s 表示路程，t 表示时间', unit: '米/秒', trick: '路程除以时间就是速度。', example: { given: '路程 100 米', ask: '时间 20 秒，求速度', answer: 5, unit: '米/秒' } };
  const steps = scienceTeachSteps(formula);
  assert.deepEqual(steps.map((s) => s.id), ['formula', 'trick', 'example']);
  assert.equal(steps[0].text, 'v = s / t', '第 1 步显示的是公式');
  assert.equal(steps[0].say, formula.symbols, '第 1 步读的是字母意思，不是公式字符');
  assert.ok(steps[0].sub.includes('米/秒'), '公式那步小字里要有单位');
  assert.equal(steps[2].say, '路程 100 米，时间 20 秒，求速度');
  const concept = { kind: 'concept', id: 'sci_020', topicId: 'cns_001', what: '权利是依法可以做的事。', why: '享受权利也要尽义务。', pitfall: '暂无', trick: '权利是“可以做”。' };
  assert.deepEqual(scienceTeachSteps(concept).map((s) => s.id), ['what', 'trick', 'why']);
});

test('老师带着学：真实数据——100 词、90 张概念卡、48 张科学卡每步都有话可读', () => {
  const starter = loadJSON('words/english-starter-100.json');
  const bank = loadJSON('words/english-words.json');
  const joined = joinStarterWords(starter, bank);
  assert.equal(joined.length, 100);
  for (const e of joined) {
    const steps = wordTeachSteps(e);
    assert.ok(steps.length >= 3 && steps.length <= 4, `${e.word} 应有 3-4 步`);
    assert.equal(steps[0].id, 'listen', '第 1 步一定是先听');
    assert.equal(steps[0].lang, 'en', '第 1 步读英文');
    assert.ok(steps.every((s) => s.say && s.text && s.next), `${e.word} 每步都要有读的话、显示的字、下一步按钮`);
  }
  const conceptCards = loadJSON('concept-cards/society-concept-cards.json');
  assert.equal(conceptCards.length, 90);
  for (const c of conceptCards) {
    const steps = conceptTeachSteps(c);
    assert.ok(steps.length >= 3 && steps.length <= 4, `${c.topicId} 应有 3-4 步`);
    assert.equal(steps[0].id, 'what', '第 1 步一定是先听它是什么');
    assert.ok(steps.every((s) => s.lang === 'zh' && s.say && s.text), `${c.topicId} 每步都要有读的话和显示的字`);
  }
  const scienceCards = loadJSON('cards/science-cards.json');
  assert.equal(scienceCards.length, 48);
  for (const c of scienceCards) {
    const steps = scienceTeachSteps(c);
    if (c.kind === 'formula') {
      assert.deepEqual(steps.map((s) => s.id), ['formula', 'trick', 'example'], `${c.id} 公式卡应有三步`);
      assert.equal(steps[0].text, c.formula);
    } else {
      assert.ok(steps.length >= 3 && steps.length <= 4, `${c.id} 概念卡应有 3-4 步`);
      assert.equal(steps[0].id, 'what');
    }
    assert.ok(steps.every((s) => s.say && s.text), `${c.id} 每步都要有读的话和显示的字`);
  }
});

const reciteFakeItems = [
  { id: 'rec_001', topicId: 'cnc_j004', title: '观沧海', author: '曹操', kind: 'poem', lines: ['东临碣石，以观沧海。', '水何澹澹，山岛竦峙。'], gloss: '曹操登山看海。', blanks: [{ line: 0, word: '碣石' }, { line: 1, word: '澹澹' }], trick: '背法：先看海景，再看日月。' },
  { id: 'rec_002', topicId: 'cnc_j004', title: '次北固山下', author: '王湾', kind: 'poem', lines: ['客路青山外，行舟绿水前。', '潮平两岸阔，风正一帆悬。'], gloss: '诗人在北固山下停船。', blanks: [{ line: 0, word: '青山' }, { line: 1, word: '一帆悬' }], trick: '背法：先写景，再写时。' },
  { id: 'rec_003', topicId: 'cnc_j004', title: '闻王昌龄左迁龙标遥有此寄', author: '李白', kind: 'poem', lines: ['杨花落尽子规啼，闻道龙标过五溪。', '我寄愁心与明月，随君直到夜郎西。'], gloss: '李白听说好友被贬。', blanks: [{ line: 0, word: '子规啼' }, { line: 1, word: '明月' }], trick: '背法：明月是寄愁的信。' },
];

test('语文默写：86 首真实数据——七上 + 七下 25 首 + 八上 + 八下 31 首 + 九上 + 九下 30 首，每首都有白话解释、挖空点和背法', () => {
  const items = loadJSON('recite/recite-items.json');
  assert.equal(items.length, 86);
  assert.equal(RECITE_TOTAL, 86);
  assert.deepEqual(items.map((p) => p.id), Array.from({ length: 86 }, (_, i) => `rec_${String(i + 1).padStart(3, '0')}`));
  assert.ok(items.every((p) => p.kind === 'poem'), 'A、B、C 批全是古诗词');
  for (const p of items) {
    assert.ok(p.title && p.author && p.topicId, `${p.id} 要有标题、作者、考点`);
    assert.ok(Array.isArray(p.lines) && p.lines.length >= 2 && p.lines.every((l) => l.length > 0), `${p.id} 要有全文逐行`);
    assert.ok(p.gloss && p.gloss.length <= 60, `${p.id} 白话解释不超过 60 字`);
    assert.ok(p.trick && p.trick.length <= 40, `${p.id} 背法要有一句、不超过 40 字`);
    assert.ok(p.blanks.length >= 2 && p.blanks.length <= 4, `${p.id} 挖空点 2-4 个`);
    const lines = new Set(p.blanks.map((b) => b.line));
    assert.equal(lines.size, p.blanks.length, `${p.id} 挖空点不能在同一行`);
    for (const b of p.blanks) assert.ok(p.lines[b.line].includes(b.word), `${p.id} 挖空的词必须在那行里`);
  }
  // 背法类技巧必须原样在库里：天净沙、山重水复、落红、春望、关雎、骊山怀古、木兰诗
  const byId = Object.fromEntries(items.map((p) => [p.id, p]));
  assert.equal(byId.rec_004.trick, '背法：三句景，一句人，九个词串起来。');
  assert.equal(byId.rec_020.trick, '背法：山重水复疑无路，柳暗花明又一村。');
  assert.equal(byId.rec_021.trick, '背法：落红化作春泥，更护花。');
  assert.equal(byId.rec_036.trick, '背法：国破山河在，感时花溅泪，家书抵万金。');
  assert.equal(byId.rec_044.trick, '背法：求之、思服、反侧、采之、友之、乐之。');
  assert.equal(byId.rec_084.trick, '背法：阿房一炬，草萧疏，水萦纡，赢输都变做了土。');
  assert.equal(byId.rec_086.trick, '背法：市鞍马、辞爷娘、赴戎机、十年归、还故乡。');
  // 木兰诗全文 20 行，是库里最长的一首
  assert.equal(byId.rec_086.lines.length, 20);
  assert.equal(byId.rec_086.lines[9], '万里赴戎机，关山度若飞。');
});

test('语文默写：86 首诗的考点都在语文题库里', () => {
  const items = loadJSON('recite/recite-items.json');
  const topics = loadJSON('topics/chinese.json');
  const topicIds = new Set(topics.map((t) => t.id));
  for (const p of items) assert.ok(topicIds.has(p.topicId), `${p.id} 的考点 ${p.topicId} 不在题库里`);
});

test('语文默写：新档自带默写状态字段', () => {
  const s = defaultState();
  assert.deepEqual(s.reciteCards, {});
  assert.equal(s.reciteDaily, null);
});

test('语文默写：当天计划先复习到期的、再学 2 首新诗', () => {
  const s = defaultState();
  recordReciteCard(s, 'rec_001', true, '2026-11-29');
  // rec_001 1 盒、3 天后到期：12-02 当天它就是复习项，排在新诗前面
  const plan = todayRecitePlan(s, reciteFakeItems, '2026-12-02');
  assert.deepEqual(plan.review.map((p) => p.id), ['rec_001']);
  assert.deepEqual(plan.newItems.map((p) => p.id), ['rec_002', 'rec_003']);
  assert.equal(plan.newItems.length, RECITE_PER_DAY);
});

test('语文默写：盒子间隔——默对升盒、错了回 0 盒、3 盒封顶', () => {
  const s = defaultState();
  recordReciteCard(s, 'rec_001', true, '2026-11-29');
  assert.deepEqual(s.reciteCards.rec_001, { box: 1, due: '2026-12-02', learnedAt: '2026-11-29' });
  assert.equal(s.points, 1);
  recordReciteCard(s, 'rec_001', true, '2026-12-02');
  assert.deepEqual(s.reciteCards.rec_001, { box: 2, due: '2026-12-09', learnedAt: '2026-11-29' });
  recordReciteCard(s, 'rec_001', true, '2026-12-09');
  assert.deepEqual(s.reciteCards.rec_001, { box: 3, due: '2026-12-23', learnedAt: '2026-11-29' });
  recordReciteCard(s, 'rec_001', true, '2026-12-23');
  assert.equal(s.reciteCards.rec_001.box, 3, '3 盒封顶，不会再升');
  assert.equal(s.reciteCards.rec_001.due, '2027-01-06');
  recordReciteCard(s, 'rec_002', false, '2026-11-29');
  assert.deepEqual(s.reciteCards.rec_002, { box: 0, due: '2026-11-30', learnedAt: '2026-11-29' });
  assert.equal(s.points, 4, '错了不给分，默对才给');
});

test('语文默写：打字默写逐字比对——标点不用管，错字、漏行、多打都算错', () => {
  const lines = ['东临碣石，以观沧海。', '水何澹澹，山岛竦峙。'];
  // 全对：标点、空格随便打
  let cmp = compareReciteLines(lines, '东临碣石以观沧海\n水何澹澹山岛竦峙');
  assert.equal(cmp.allOk, true);
  // 错一个字
  cmp = compareReciteLines(lines, '东临碣石，以观沧海。\n水何淡淡，山岛竦峙。');
  assert.equal(cmp.allOk, false);
  assert.equal(cmp.results[0].ok, true);
  assert.equal(cmp.results[1].ok, false);
  assert.equal(cmp.results[1].expected, '水何澹澹，山岛竦峙。');
  // 漏一行
  cmp = compareReciteLines(lines, '东临碣石，以观沧海。');
  assert.equal(cmp.allOk, false);
  assert.equal(cmp.results[1].typed, '');
  // 多打一行
  cmp = compareReciteLines(lines, '东临碣石，以观沧海。\n水何澹澹，山岛竦峙。\n幸甚至哉，歌以咏志。');
  assert.equal(cmp.allOk, false);
  assert.equal(cmp.extraLines.length, 1);
  // 末尾多换行不算多打
  cmp = compareReciteLines(lines, '东临碣石，以观沧海。\n水何澹澹，山岛竦峙。\n');
  assert.equal(cmp.allOk, true);
});

test('语文默写：填空——挖空的词换成横线，原词留着点开看', () => {
  const item = reciteFakeItems[0];
  const rows = applyBlanks(item);
  assert.equal(rows[0].text, '东临＿＿＿，以观沧海。');
  assert.deepEqual(rows[0].blanks, ['碣石']);
  assert.equal(rows[1].text, '水何＿＿＿，山岛竦峙。');
  assert.deepEqual(rows[1].blanks, ['澹澹']);
});

test('语文默写：进度统计与当天计数', () => {
  const s = defaultState();
  recordReciteCard(s, 'rec_001', true, '2026-11-29');
  recordReciteCard(s, 'rec_002', true, '2026-11-29');
  recordReciteCard(s, 'rec_001', true, '2026-12-02');
  recordReciteCard(s, 'rec_001', true, '2026-12-09');
  const st = reciteStats(s, 86, '2026-12-09');
  assert.equal(st.learned, 2);
  assert.equal(st.mastered, 1, 'rec_001 到 3 盒算掌握，rec_002 还在 1 盒');
  assert.equal(st.dueToday, 1, 'rec_002 12-02 到期，12-09 当天待复习');
  countReciteLearned(s, true, '2026-12-09');
  countReciteLearned(s, false, '2026-12-09');
  assert.deepEqual(s.reciteDaily, { date: '2026-12-09', newLearned: 1, reviewed: 1 });
  ensureReciteDaily(s, '2026-12-10');
  assert.deepEqual(s.reciteDaily, { date: '2026-12-10', newLearned: 0, reviewed: 0 }, '换天清零');
});
