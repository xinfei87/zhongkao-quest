/** 数据加载：按科目懒加载，带内存缓存与版本参数 */
const BASE = new URL('../data/', import.meta.url);
const cache = new Map();

async function getJSON(path, v) {
  const url = new URL(path, BASE);
  if (v) url.searchParams.set('v', v);
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`加载失败：${path} (${res.status})`);
  return res.json();
}

let indexPromise = null;

export function loadIndex() {
  indexPromise ||= getJSON('index.json');
  return indexPromise;
}

/** 轮着显示的题组数据（data/question-groups.json）：hidden + spacingPairs。
 * 题库文件小，随科目一起懒加载；加载失败返回 null（当没有分组约束），页面不卡死。 */
let groupsPromise = null;
export async function loadQuestionGroups() {
  if (!groupsPromise) {
    groupsPromise = (async () => {
      try {
        const index = await loadIndex();
        const v = String(index.generatedAt || '').slice(0, 10).replace(/-/g, '');
        return await getJSON('question-groups.json', v);
      } catch {
        return null;
      }
    })();
  }
  return groupsPromise;
}

/** 英语词库（data/words/english-words.json，858 条）与起步 100 词表。 */
let wordsPromise = null;
export function loadWords() {
  if (!wordsPromise) {
    wordsPromise = (async () => {
      const index = await loadIndex();
      const v = String(index.generatedAt || '').slice(0, 10).replace(/-/g, '');
      return getJSON('words/english-words.json', v);
    })();
  }
  return wordsPromise;
}

let starterPromise = null;
export function loadStarterWords() {
  if (!starterPromise) {
    starterPromise = (async () => {
      const index = await loadIndex();
      const v = String(index.generatedAt || '').slice(0, 10).replace(/-/g, '');
      return getJSON('words/english-starter-100.json', v);
    })();
  }
  return starterPromise;
}

/** 社会概念卡（data/concept-cards/society-concept-cards.json，90 张：是什么/为什么重要/易错点/怎么记）。 */
let conceptCardsPromise = null;
export function loadConceptCards() {
  if (!conceptCardsPromise) {
    conceptCardsPromise = (async () => {
      const index = await loadIndex();
      const v = String(index.generatedAt || '').slice(0, 10).replace(/-/g, '');
      return getJSON('concept-cards/society-concept-cards.json', v);
    })();
  }
  return conceptCardsPromise;
}

/** 科学卡（data/cards/science-cards.json，48 张：物理公式卡 15 张 + 概念卡 33 张）。 */
let scienceCardsPromise = null;
export function loadScienceCards() {
  if (!scienceCardsPromise) {
    scienceCardsPromise = (async () => {
      const index = await loadIndex();
      const v = String(index.generatedAt || '').slice(0, 10).replace(/-/g, '');
      return getJSON('cards/science-cards.json', v);
    })();
  }
  return scienceCardsPromise;
}

/** 语文默写（data/recite/recite-items.json：A 批 25 首七上 + 七下古诗词；B/C/D 批追加）。 */
let reciteItemsPromise = null;
export function loadReciteItems() {
  if (!reciteItemsPromise) {
    reciteItemsPromise = (async () => {
      const index = await loadIndex();
      const v = String(index.generatedAt || '').slice(0, 10).replace(/-/g, '');
      return getJSON('recite/recite-items.json', v);
    })();
  }
  return reciteItemsPromise;
}

export async function loadSubject(id) {
  if (cache.has(id)) return cache.get(id);
  const index = await loadIndex();
  const v = String(index.generatedAt || '').slice(0, 10).replace(/-/g, '');
  const p = Promise.all([
    getJSON(`topics/${id}.json`, v),
    getJSON(`questions/${id}.json`, v),
    getJSON(`deps/${id}.json`, v),
  ]).then(([topics, questions, deps]) => {
    const subject = index.subjects.find((s) => s.id === id);
    topics.forEach((t) => { t.subject = id; });
    return {
      subject,
      topics,
      questions,
      deps,
      topicById: Object.fromEntries(topics.map((t) => [t.id, t])),
      questionsById: new Map(questions.map((q) => [q.id, q])),
    };
  });
  cache.set(id, p);
  return p;
}

export function preload(id) {
  loadSubject(id).catch(() => {});
}
