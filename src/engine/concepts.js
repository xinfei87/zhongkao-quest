/**
 * 学概念（社会先学）：先学后练，一张卡 + 一道基础题考出来 → 盒子间隔重复。
 * 社会期中 13/100，基础最弱；概念卡是“学”的那一步——先把“是什么、怎么记、
 * 易错点”看懂，再用这考点的一道基础题当场考出来，考对才算会。
 * 每天 3 张新卡 + 到期复习；和单词同一套盒子规则（recordFlashcard / recordWordCard）。
 */
import { dayKey, addDays } from '../util.js';

export const CONCEPTS_PER_DAY = 3;
export const CONCEPT_REVIEW_CAP = 6;
/** 盒子间隔：学会当天 +1 天复查，之后 +3、+7、+14 天；3 盒就是“掌握了”。 */
export const CONCEPT_BOX_GAPS = [1, 3, 7, 14];
export const CONCEPT_TOTAL = 90;

/**
 * 当天计划：先复习到期的卡（最多 6 个，最早到期的先），再学 3 张新卡。
 * 新卡按卡片顺序来（cns_001 → cns_090，先易后难、道法 → 历史 → 地理）。
 */
export function todayConceptPlan(state, cards, date = dayKey()) {
  const stored = state.conceptCards || {};
  const review = cards
    .filter((c) => stored[c.topicId] && stored[c.topicId].due <= date)
    .sort((a, b) => (stored[a.topicId].due < stored[b.topicId].due ? -1 : stored[a.topicId].due > stored[b.topicId].due ? 1 : 0))
    .slice(0, CONCEPT_REVIEW_CAP);
  const reviewSet = new Set(review.map((c) => c.topicId));
  const fresh = cards
    .filter((c) => !stored[c.topicId] && !reviewSet.has(c.topicId))
    .slice(0, CONCEPTS_PER_DAY);
  return { review, newCards: fresh };
}

/**
 * 记一张概念卡：考对了升一盒（最高 3 盒），错了回 0 盒、明天再来。
 * “这个我会了”也走这里：自认会进 1 盒、3 天后回来用基础题复查验证。
 */
export function recordConceptCard(state, topicId, known, date = dayKey()) {
  const stored = (state.conceptCards ||= {});
  const cur = stored[topicId] || { box: 0, due: date };
  const box = known ? Math.min(3, cur.box + 1) : 0;
  const gap = known ? CONCEPT_BOX_GAPS[box] : 1;
  stored[topicId] = { box, due: addDays(date, gap), learnedAt: cur.learnedAt || date };
  state.points = (state.points || 0) + (known ? 1 : 0);
}

export function ensureConceptDaily(state, date = dayKey()) {
  if (!state.conceptDaily || state.conceptDaily.date !== date) {
    state.conceptDaily = { date, newLearned: 0, reviewed: 0 };
  }
  return state.conceptDaily;
}

export function countConceptLearned(state, isNew, date = dayKey()) {
  const d = ensureConceptDaily(state, date);
  if (isNew) d.newLearned += 1;
  else d.reviewed += 1;
}

/** 家长看板 / 首页用的概念进度：只读 state，不用等卡片加载。 */
export function conceptStats(state, total = CONCEPT_TOTAL, date = dayKey()) {
  const stored = state.conceptCards || {};
  const ids = Object.keys(stored);
  return {
    total,
    learned: ids.length,
    mastered: ids.filter((id) => stored[id].box >= 3).length,
    dueToday: ids.filter((id) => stored[id].due <= date).length,
  };
}

/**
 * 概念卡的考题：从这考点里挑一道基础题。attempt 是这张卡当前的盒子数，
 * 轮着挑（第 1 次考第 1 道基础题，复习时换一道），同一张卡不会总考同一道题。
 * 没有基础题时退到该考点任意一道题；一道都没有返回 null（调用方直接过卡）。
 */
export function pickConceptCheckQuestion(topicId, questions, attempt = 0) {
  const ofTopic = (questions || []).filter((q) => q.topicId === topicId);
  if (!ofTopic.length) return null;
  const basics = ofTopic.filter((q) => q.difficulty === 'basic');
  const pool = basics.length ? basics : ofTopic;
  return pool[attempt % pool.length];
}

/**
 * 老师带着学：一张概念卡拆成一句一句教，每步只给一行、先听再看。
 * what（它是什么）→ trick（怎么记，没有口诀就跳过）→ why（为什么重要）
 * → pitfall（小心别错，写了“暂无”的跳过）→ 然后 1 道基础题考出来。
 * 每步：{ id, lang, say（这步读出来的话）, title（这步叫什么）, text（这行显示什么）,
 * sub（小字）, next（下一步按钮的字） }。
 */
export function conceptTeachSteps(card) {
  const steps = [
    { id: 'what', lang: 'zh', say: card.what, title: '它是什么', text: card.what, sub: '', next: '懂了，下一步' },
  ];
  if (card.trick) {
    steps.push({ id: 'trick', lang: 'zh', say: card.trick, title: '怎么记', text: card.trick, sub: '', next: '记住了，下一步' });
  }
  if (card.why) {
    steps.push({ id: 'why', lang: 'zh', say: card.why, title: '为什么重要', text: card.why, sub: '', next: '明白了，下一步' });
  }
  if (card.pitfall && card.pitfall !== '暂无') {
    steps.push({ id: 'pitfall', lang: 'zh', say: card.pitfall, title: '小心别错', text: card.pitfall, sub: '', next: '知道了，开始考' });
  }
  return steps;
}
