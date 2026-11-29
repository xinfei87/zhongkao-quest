/**
 * 学科学（科学先学）：公式卡先选公式、再代入算数；概念卡一张卡 + 一道基础题考出来。
 * 科学期中 46/160，公式和概念都是“先学”的那一步——先把公式和口诀看懂，
 * 再当场考出来，考对才算会。每天 3 张新卡 + 到期复习；和单词、概念卡同一套盒子规则。
 */
import { dayKey, addDays, shuffle } from '../util.js';
import { conceptTeachSteps } from './concepts.js';

export const SCIENCE_PER_DAY = 3;
export const SCIENCE_REVIEW_CAP = 6;
/** 盒子间隔：学会当天 +1 天复查，之后 +3、+7、+14 天；3 盒就是“掌握了”。 */
export const SCIENCE_BOX_GAPS = [1, 3, 7, 14];
export const SCIENCE_TOTAL = 48;

/**
 * 当天计划：先复习到期的卡（最多 6 张，最早到期的先），再学 3 张新卡。
 * 新卡按卡片顺序来（物理公式 → 物理规律 → 化学 → 生物，先易后难）。
 */
export function todaySciencePlan(state, cards, date = dayKey()) {
  const stored = state.scienceCards || {};
  const review = cards
    .filter((c) => stored[c.id] && stored[c.id].due <= date)
    .sort((a, b) => (stored[a.id].due < stored[b.id].due ? -1 : stored[a.id].due > stored[b.id].due ? 1 : 0))
    .slice(0, SCIENCE_REVIEW_CAP);
  const reviewSet = new Set(review.map((c) => c.id));
  const fresh = cards
    .filter((c) => !stored[c.id] && !reviewSet.has(c.id))
    .slice(0, SCIENCE_PER_DAY);
  return { review, newCards: fresh };
}

/**
 * 记一张科学卡：考对了升一盒（最高 3 盒），错了回 0 盒、明天再来。
 * “这个我会了”也走这里：自认会进 1 盒、3 天后回来复查验证。
 */
export function recordScienceCard(state, cardId, known, date = dayKey()) {
  const stored = (state.scienceCards ||= {});
  const cur = stored[cardId] || { box: 0, due: date };
  const box = known ? Math.min(3, cur.box + 1) : 0;
  const gap = known ? SCIENCE_BOX_GAPS[box] : 1;
  stored[cardId] = { box, due: addDays(date, gap), learnedAt: cur.learnedAt || date };
  state.points = (state.points || 0) + (known ? 1 : 0);
}

export function ensureScienceDaily(state, date = dayKey()) {
  if (!state.scienceDaily || state.scienceDaily.date !== date) {
    state.scienceDaily = { date, newLearned: 0, reviewed: 0 };
  }
  return state.scienceDaily;
}

export function countScienceLearned(state, isNew, date = dayKey()) {
  const d = ensureScienceDaily(state, date);
  if (isNew) d.newLearned += 1;
  else d.reviewed += 1;
}

/** 家长看板 / 首页用的科学进度：只读 state，不用等卡片加载。 */
export function scienceStats(state, total = SCIENCE_TOTAL, date = dayKey()) {
  const stored = state.scienceCards || {};
  const ids = Object.keys(stored);
  return {
    total,
    learned: ids.length,
    mastered: ids.filter((id) => stored[id].box >= 3).length,
    dueToday: ids.filter((id) => stored[id].due <= date).length,
  };
}

/**
 * 公式卡的考题一：选公式。正确公式 + 同科目其他 3 张公式卡的公式当干扰项，
 * 打乱顺序。同一科目公式卡少于 4 张时返回 null（调用方跳过选公式这一步）。
 */
export function buildFormulaOptions(card, cards) {
  const others = cards
    .filter((c) => c.kind === 'formula' && c.subject === card.subject && c.id !== card.id)
    .map((c) => c.formula);
  if (others.length < 3) return null;
  return shuffle([card.formula, ...others.slice(0, 3)]);
}

/**
 * 老师带着学：科学卡也是一句一句教，每步只给一行、先听再看。
 * 公式卡：formula（公式是这个，读的是字母意思）→ trick（口诀）→ example（看个例题）
 * → 然后选公式、代入算数考出来。概念卡和概念卡走同一套步骤。
 * 每步：{ id, lang, say（这步读出来的话）, title（这步叫什么）, text（这行显示什么）,
 * sub（小字）, next（下一步按钮的字） }。
 */
export function scienceTeachSteps(card) {
  if (card.kind !== 'formula') return conceptTeachSteps(card);
  const symbols = card.symbols || '';
  const steps = [
    { id: 'formula', lang: 'zh', say: symbols || card.formula, title: '公式是这个', text: card.formula, sub: symbols ? `${symbols} · 单位：${card.unit}` : `单位：${card.unit}`, next: '懂了，下一步' },
  ];
  if (card.trick) {
    steps.push({ id: 'trick', lang: 'zh', say: card.trick, title: '口诀', text: card.trick, sub: '', next: '记住了，下一步' });
  }
  if (card.example) {
    const ex = `${card.example.given}，${card.example.ask}`;
    steps.push({ id: 'example', lang: 'zh', say: ex, title: '看个例题', text: ex, sub: '', next: '看懂了，开始考' });
  }
  return steps;
}
