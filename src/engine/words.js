/**
 * 学单词（英语从零开始）：摸底 → 每天 5 个新词 → 三方向考出来 → 盒子间隔重复。
 * 顺序是音、形、义、用：先会读、再会认、再会用；词是地基，语法和做题都在词之后。
 */
import { dayKey, addDays, shuffle } from '../util.js';

export const WORDS_PER_DAY = 5;
export const WORD_REVIEW_CAP = 10;
/** 盒子间隔：学会当天 +1 天复查，之后 +3、+7、+14 天；3 盒就是“掌握了”。 */
export const WORD_BOX_GAPS = [1, 3, 7, 14];
export const WORD_STARTER_TOTAL = 100;

/**
 * 把起步表（顺序 + 记忆钩子）与 858 词库拼成完整词条。
 * 释义/例句以词库为准；起步表里那 34 个词库没有的基础词（人称、be 动词、
 * 冠词、打招呼）用起步表自带的释义和例句。
 */
export function joinStarterWords(starter = [], bank = []) {
  const byWord = new Map(bank.map((e) => [e.word, e]));
  return starter.map((s) => {
    const b = byWord.get(s.word);
    return {
      word: s.word,
      hook: s.hook || '',
      gloss: b?.gloss ?? s.gloss ?? '',
      pos: b?.pos ?? s.pos ?? '',
      example: b?.example ?? s.example ?? '',
      example_cn: b?.example_cn ?? s.example_cn ?? '',
    };
  });
}

/**
 * 摸底：会的词进 1 盒（3 天后复查验证——自认会不等于真会），
 * 不会的词不建卡，留在待学队列里，按起步顺序一个一个学。
 */
export function applyPlacement(state, knownWords = [], date = dayKey()) {
  state.wordCards ||= {};
  for (const w of knownWords) {
    state.wordCards[w] = { box: 1, due: addDays(date, 3), learnedAt: date };
  }
  state.wordPlacement = { done: true, date };
}

/**
 * 当天计划：先复习到期的卡（最多 10 个，最早到期的先），再学 5 个新词。
 * 起步 100 词学完后，新词顺着 858 词库的顺序继续（那时没有钩子，钩子行不显示）。
 */
export function todayWordPlan(state, entries, date = dayKey()) {
  const cards = state.wordCards || {};
  const review = entries
    .filter((e) => cards[e.word] && cards[e.word].due <= date)
    .sort((a, b) => (cards[a.word].due < cards[b.word].due ? -1 : cards[a.word].due > cards[b.word].due ? 1 : 0))
    .slice(0, WORD_REVIEW_CAP);
  const reviewSet = new Set(review.map((e) => e.word));
  const fresh = entries
    .filter((e) => !cards[e.word] && !reviewSet.has(e.word))
    .slice(0, WORDS_PER_DAY);
  return { review, newWords: fresh };
}

/**
 * 记一张词卡：三方向全对升一盒（最高 3 盒），错了回 0 盒、明天再来。
 * 和考点闪卡同一套盒子规则（recordFlashcard），全对才给 1 分。
 */
export function recordWordCard(state, word, known, date = dayKey()) {
  const cards = (state.wordCards ||= {});
  const cur = cards[word] || { box: 0, due: date };
  const box = known ? Math.min(3, cur.box + 1) : 0;
  const gap = known ? WORD_BOX_GAPS[box] : 1;
  cards[word] = { box, due: addDays(date, gap), learnedAt: cur.learnedAt || date };
  state.points = (state.points || 0) + (known ? 1 : 0);
}

export function ensureWordDaily(state, date = dayKey()) {
  if (!state.wordDaily || state.wordDaily.date !== date) {
    state.wordDaily = { date, newLearned: 0, reviewed: 0 };
  }
  return state.wordDaily;
}

export function countWordLearned(state, isNew, date = dayKey()) {
  const d = ensureWordDaily(state, date);
  if (isNew) d.newLearned += 1;
  else d.reviewed += 1;
}

/** 家长看板 / 首页用的单词进度：只读 state，不用等词表加载。 */
export function wordStats(state, total = WORD_STARTER_TOTAL, date = dayKey()) {
  const cards = state.wordCards || {};
  const words = Object.keys(cards);
  return {
    total,
    learned: words.length,
    mastered: words.filter((w) => cards[w].box >= 3).length,
    dueToday: words.filter((w) => cards[w].due <= date).length,
  };
}

/**
 * 三方向考题：en→cn（看英文选中文）、cn→en（看中文选英文）、
 * listen→en（听读音选英文）。每道 4 个选项、恰好一个正确，
 * 干扰项从别的词里挑，中文释义相同的不要（否则两可）。
 * listen 的 prompt 不显示单词本身，只给“听一听”——词在 speak 里。
 */
export function buildWordQuiz(entry, entries, mode) {
  const pool = shuffle(entries.filter((e) => e.word !== entry.word));
  let options;
  if (mode === 'en-cn') {
    const seen = new Set([entry.gloss]);
    const distractors = [];
    for (const e of pool) {
      if (distractors.length >= 3) break;
      if (!e.gloss || seen.has(e.gloss)) continue;
      seen.add(e.gloss);
      distractors.push({ text: e.gloss, correct: false });
    }
    options = shuffle([{ text: entry.gloss, correct: true }, ...distractors]);
    return { mode, prompt: entry.word, promptLang: 'en', options, answer: entry.gloss };
  }
  const distractors = pool.slice(0, 3).map((e) => ({ text: e.word, correct: false }));
  options = shuffle([{ text: entry.word, correct: true }, ...distractors]);
  if (mode === 'cn-en') {
    return { mode, prompt: entry.gloss, promptLang: 'zh', options, answer: entry.word };
  }
  return { mode: 'listen', prompt: '', promptLang: 'en', speak: entry.word, options, answer: entry.word };
}

/**
 * 老师带着学：一个词拆成一句一句教，每步只给一行、先听再看。
 * listen（先听这个词）→ gloss（是什么意思）→ hook（怎么记，没有钩子就跳过）
 * → example（看个例子，没有例句就跳过）→ 然后三方向考。
 * 每步：{ id, lang, say（这步读出来的话）, title（这步叫什么）, text（这行显示什么）,
 * sub（小字）, next（下一步按钮的字） }。空的释义/钩子/例句直接跳过，不出空步。
 */
export function wordTeachSteps(entry) {
  const steps = [
    { id: 'listen', lang: 'en', say: entry.word, title: '先听', text: entry.word, sub: '听一听，再自己出声读一遍', next: '我读好了，下一步' },
  ];
  if (entry.gloss) {
    steps.push({ id: 'gloss', lang: 'zh', say: entry.gloss, title: '是什么意思', text: entry.gloss, sub: entry.pos || '', next: '懂了，下一步' });
  }
  if (entry.hook) {
    steps.push({ id: 'hook', lang: 'zh', say: entry.hook, title: '怎么记', text: entry.hook, sub: '', next: '记住了，下一步' });
  }
  if (entry.example) {
    steps.push({ id: 'example', lang: 'en', say: entry.example, title: '看个例子', text: entry.example, sub: entry.example_cn || '', next: '看懂了，开始考' });
  }
  return steps;
}
