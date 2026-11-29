/**
 * 语文默写（语文先学）：填空过一遍 → 整首打字默写 → 逐字比对 → 盒子间隔重复。
 * 语文期中 42/120，古诗文默写是每天能直接拿分的地基。A 批 25 首（七上 + 七下），
 * B 批 31 首（八上 + 八下），C 批 30 首（九上 + 九下，含木兰诗）。D 批文言文重点句再往后加。每天 2 首新诗 + 到期复习；和单词、概念卡同一套盒子规则。
 * 打字默写不考标点：只比汉字本身。第一次全对算会；错了标红、重默错句，
 * 重默对了也算会（3 天后回来复查验证）；重默还错，明天再来。
 */
import { dayKey, addDays } from '../util.js';

export const RECITE_PER_DAY = 2;
export const RECITE_REVIEW_CAP = 6;
/** 盒子间隔：学会当天 +1 天复查，之后 +3、+7、+14 天；3 盒就是“掌握了”。 */
export const RECITE_BOX_GAPS = [1, 3, 7, 14];
export const RECITE_TOTAL = 86;

/**
 * 当天计划：先复习到期的诗（最多 6 首，最早到期的先），再学 2 首新诗。
 * 新诗按默写库顺序来（七上 → 七下，先易后难）。
 */
export function todayRecitePlan(state, items, date = dayKey()) {
  const stored = state.reciteCards || {};
  const review = items
    .filter((p) => stored[p.id] && stored[p.id].due <= date)
    .sort((a, b) => (stored[a.id].due < stored[b.id].due ? -1 : stored[a.id].due > stored[b.id].due ? 1 : 0))
    .slice(0, RECITE_REVIEW_CAP);
  const reviewSet = new Set(review.map((p) => p.id));
  const fresh = items
    .filter((p) => !stored[p.id] && !reviewSet.has(p.id))
    .slice(0, RECITE_PER_DAY);
  return { review, newItems: fresh };
}

/**
 * 记一首诗：默对了升一盒（最高 3 盒），错了回 0 盒、明天再来。
 * “这个我会了”也走这里：自认会进 1 盒、3 天后回来打字复查验证。
 */
export function recordReciteCard(state, itemId, known, date = dayKey()) {
  const stored = (state.reciteCards ||= {});
  const cur = stored[itemId] || { box: 0, due: date };
  const box = known ? Math.min(3, cur.box + 1) : 0;
  const gap = known ? RECITE_BOX_GAPS[box] : 1;
  stored[itemId] = { box, due: addDays(date, gap), learnedAt: cur.learnedAt || date };
  state.points = (state.points || 0) + (known ? 1 : 0);
}

export function ensureReciteDaily(state, date = dayKey()) {
  if (!state.reciteDaily || state.reciteDaily.date !== date) {
    state.reciteDaily = { date, newLearned: 0, reviewed: 0 };
  }
  return state.reciteDaily;
}

export function countReciteLearned(state, isNew, date = dayKey()) {
  const d = ensureReciteDaily(state, date);
  if (isNew) d.newLearned += 1;
  else d.reviewed += 1;
}

/** 家长看板 / 首页用的默写进度：只读 state，不用等默写库加载。 */
export function reciteStats(state, total = RECITE_TOTAL, date = dayKey()) {
  const stored = state.reciteCards || {};
  const ids = Object.keys(stored);
  return {
    total,
    learned: ids.length,
    mastered: ids.filter((id) => stored[id].box >= 3).length,
    dueToday: ids.filter((id) => stored[id].due <= date).length,
  };
}

/** 默写不考标点：去掉标点和空白，只比汉字本身。 */
const RECITE_STRIP = /[，。；：、！？·—…「」『』（）《》〈〉"'«»\s]/g;
export function normalizeReciteLine(s) {
  return (s || '').replace(RECITE_STRIP, '');
}

/**
 * 逐行比对打字默写：孩子在文本框里把整首诗打出来，一行一句。
 * 返回每行的 {expected, typed, ok} + allOk；多打的行记在 extraLines 里（也算错）。
 */
export function compareReciteLines(expectedLines, typedText) {
  const typed = (typedText || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const results = expectedLines.map((exp, i) => ({
    expected: exp,
    typed: typed[i] || '',
    ok: normalizeReciteLine(typed[i] || '') === normalizeReciteLine(exp),
  }));
  const extraLines = typed.slice(expectedLines.length);
  return { results, allOk: results.every((r) => r.ok) && extraLines.length === 0, extraLines };
}

/**
 * 填空默写用的行：把每行里的挖空词换成“＿＿＿”。
 * 返回每行 {text, blanks: [word, ...]}，点一下空白处就能看到原词。
 */
export function applyBlanks(item) {
  const byLine = {};
  for (const b of item.blanks || []) {
    (byLine[b.line] ||= []).push(b.word);
  }
  return item.lines.map((line, i) => {
    let text = line;
    const blanks = byLine[i] || [];
    for (const w of blanks) text = text.replace(w, '＿＿＿');
    return { text, blanks };
  });
}
