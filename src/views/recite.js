/**
 * 语文默写（先学）：听一遍 → 看白话解释 → 填空过一遍 → 整首打字默写。
 * 新诗：先学（听 + 看 + 填空），再打字默写。复习诗：先打字默写，再回看学卡对答案。
 * 打字默写不考标点，只比汉字。错了标红、重默错句；重默对了也算会，3 天后复查。
 */
import { esc, dayKey } from '../util.js';
import { addDailyMinutes } from '../engine/scheduler.js';
import { loadReciteItems } from '../data.js';
import {
  RECITE_PER_DAY,
  todayRecitePlan,
  recordReciteCard,
  ensureReciteDaily,
  countReciteLearned,
  reciteStats,
  compareReciteLines,
  applyBlanks,
} from '../engine/recite.js';

const speech = ('speechSynthesis' in window) ? window.speechSynthesis : null;

function speakZh(text) {
  if (!speech || !text) return;
  try {
    speech.cancel();
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.85;
    const v = speech.getVoices().find((x) => (x.lang || '').toLowerCase().startsWith('zh'));
    if (v) u.voice = v;
    speech.speak(u);
  } catch { /* 没声音也不影响默写 */ }
}

function stopSpeak() {
  try { speech?.cancel(); } catch { /* ignore */ }
}

function speakPoem(item) {
  stopSpeak();
  speakZh(item.lines.join(' '), { rate: 0.85 });
}

function poemCard(item, state, mode) {
  const blanked = applyBlanks(item);
  const card = state.reciteCards?.[item.id];
  const lines = blanked
    .map(
      (l, i) => `
      <div class="recite-line" data-line="${i}">
        ${esc(l.text)}
        ${l.blanks.map((w) => `<button class="blank-reveal" data-word="${esc(w)}" type="button">点我看答案</button>`).join('')}
      </div>`,
    )
    .join('');
  return `
  <div class="card">
    <div class="muted">${esc(item.author)} · ${mode === 'review' ? '复习' : '新诗'}</div>
    <h2>${esc(item.title)}</h2>
    <div class="recite-poem">${lines}</div>
    <div class="row" style="margin-top: 10px">
      <button id="recite-speak" class="btn ghost" type="button">🔊 听一遍</button>
      <span class="muted">点空白处看原词</span>
    </div>
    <p class="muted" style="margin-top: 12px">白话意思：${esc(item.gloss)}</p>
    <p>💡 背法：${esc(item.trick)}</p>
    ${card ? `<p class="muted">这首诗在第 ${card.box} 盒，${card.due} 再默。</p>` : ''}
  </div>`;
}

export async function renderRecite(app, root) {
  const items = await loadReciteItems();
  const state = app.state;
  ensureReciteDaily(state);
  const today = dayKey();
  const plan = todayRecitePlan(state, items, today);
  const stats = reciteStats(state, items.length, today);
  const startedAt = Date.now();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    stopSpeak();
    const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
    addDailyMinutes(state, minutes);
    app.save();
  };
  addEventListener('hashchange', stopSpeak, { once: true });

  const queue = [...plan.review.map((p) => ({ item: p, isNew: false })), ...plan.newItems.map((p) => ({ item: p, isNew: true }))];
  let idx = 0;
  let sessionNew = 0;
  let sessionReviewed = 0;
  let sessionOk = 0;

  function hub() {
    root.innerHTML = `
    <div class="page">
      <h1>📝 语文默写</h1>
      <p class="muted">古诗词先学：每天 2 首新诗，填空过一遍、整首打字默写，错了重默错句。</p>
      <div class="card">
        <div class="stats">
          <div><b>${stats.learned}/${stats.total}</b><span>已学</span></div>
          <div><b>${stats.mastered}</b><span>已掌握</span></div>
          <div><b>${stats.dueToday}</b><span>今天待复习</span></div>
        </div>
        <p>今天：复习 ${plan.review.length} 首 + 新学 ${plan.newItems.length} 首</p>
        ${
          queue.length
            ? `<button id="recite-start" class="btn primary" type="button">开始默写</button>`
            : `<p>今天的默写都做完了，明天再来 2 首新诗。</p>`
        }
      </div>
      <div class="card">
        <h3>其他科目也在“先学”</h3>
        <p class="muted">英语单词、社會概念卡、科学公式卡都已上线；九上九下的古诗词和文言文重点句正在排队。</p>
      </div>
      <div class="row"><button id="recite-redo" class="btn ghost" type="button">重新开始</button></div>
    </div>`;
    const start = root.querySelector('#recite-start');
    if (start) start.onclick = () => learn();
    root.querySelector('#recite-redo').onclick = () => {
      if (!confirm('重新开始会清空所有默写进度，确定吗？')) return;
      state.reciteCards = {};
      state.reciteDaily = null;
      app.save();
      renderRecite(app, root);
    };
  }

  function finishItem(known) {
    const cur = queue[idx];
    recordReciteCard(state, cur.item.id, known, today);
    countReciteLearned(state, cur.isNew, today);
    if (cur.isNew) sessionNew += 1;
    else sessionReviewed += 1;
    if (known) sessionOk += 1;
    app.save();
    idx += 1;
    if (idx >= queue.length) doneScreen();
    else learn();
  }

  /** 新诗：先学卡（听 + 看 + 填空）→ 打字默写。复习诗：先打字默写 → 学卡对答案。 */
  function learn() {
    const cur = queue[idx];
    const { item, isNew } = cur;
    if (isNew) learnCard(item, () => typeStep(item, null, () => finishItem(true), () => finishItem(false)));
    else typeStep(item, null, () => learnCard(item, () => finishItem(true)), () => learnCard(item, () => finishItem(false)));
  }

  function learnCard(item, next) {
    root.innerHTML = `
    <div class="page">
      ${poemCard(item, state, queue[idx].isNew ? 'new' : 'review')}
      <div class="row">
        <button id="recite-next" class="btn primary" type="button">${queue[idx].isNew ? '开始默写' : '这首我会了'}</button>
        ${queue[idx].isNew ? `<button id="recite-known" class="btn ghost" type="button">这个我会了，直接过</button>` : ''}
      </div>
    </div>`;
    root.querySelector('#recite-speak').onclick = () => speakPoem(item);
    root.querySelectorAll('.blank-reveal').forEach((b) => {
      b.onclick = () => {
        b.outerHTML = `<span class="blank-word">${esc(b.dataset.word)}</span>`;
      };
    });
    root.querySelector('#recite-next').onclick = () => next();
    const known = root.querySelector('#recite-known');
    if (known) known.onclick = () => finishItem(true);
  }

  /**
   * 打字默写：文本框里把整首诗打出来，一行一句，标点不用管。
   * expectedLines 为 null 时默整首；重默错句时只默错的那几行。
   */
  function typeStep(item, retry, onOk, onFail) {
    const expected = retry || item.lines;
    const title = retry ? `重默错句（${retry.length} 行）` : `打字默写：《${item.title}》`;
    root.innerHTML = `
    <div class="page">
      <div class="card">
        <h2>${esc(title)}</h2>
        <p class="muted">${retry ? '把上面标红的那几句重新打一遍。' : '把整首诗打出来，一行一句，标点不用管。'}</p>
        <textarea id="recite-input" rows="${Math.max(3, expected.length + 1)}" placeholder="在这里打出来……"></textarea>
        <div class="row" style="margin-top: 10px">
          <button id="recite-submit" class="btn primary" type="button">提交</button>
        </div>
        <div id="recite-result"></div>
      </div>
    </div>`;
    const input = root.querySelector('#recite-input');
    const result = root.querySelector('#recite-result');
    input.focus();
    root.querySelector('#recite-submit').onclick = () => {
      const cmp = compareReciteLines(expected, input.value);
      if (cmp.allOk) {
        result.innerHTML = `<p style="color: green">✓ 全对！${retry ? '错句补上了。' : '整首一字不差。'}</p>`;
        setTimeout(onOk, 600);
        return;
      }
      const wrong = cmp.results.map((r, i) => ({ ...r, i })).filter((r) => !r.ok);
      result.innerHTML = `
        <div class="card" style="margin-top: 12px">
          <h3>错了 ${wrong.length} 行，标红的是正确答案：</h3>
          ${cmp.results
            .map(
              (r) => `<p style="color: ${r.ok ? 'green' : 'red'}">${r.ok ? '✓' : '✗'} ${esc(r.expected)}${r.ok ? '' : `（你打的是：${esc(r.typed || '没打')}）`}</p>`,
            )
            .join('')}
          ${cmp.extraLines.length ? `<p style="color: red">多打了 ${cmp.extraLines.length} 行，也算错。</p>` : ''}
          <div class="row">
            <button id="recite-retry" class="btn primary" type="button">重默错句</button>
            <button id="recite-giveup" class="btn ghost" type="button">明天再默</button>
          </div>
        </div>`;
      root.querySelector('#recite-retry').onclick = () => {
        const wrongLines = wrong.map((r) => r.expected);
        typeStep(item, wrongLines, onOk, onFail);
      };
      root.querySelector('#recite-giveup').onclick = () => onFail();
    };
  }

  function doneScreen() {
    finish();
    root.innerHTML = `
    <div class="page">
      <div class="card">
        <h2>今天的默写做完了 ✓</h2>
        <p>新学 ${sessionNew} 首 · 复习 ${sessionReviewed} 首 · 默对 ${sessionOk} 首</p>
        <p class="muted">每天 2 首新诗，${items.length} 首${Math.ceil(items.length / RECITE_PER_DAY)}天默完；错了的明天回来再默。</p>
        <button id="recite-home" class="btn primary" type="button">回首页</button>
      </div>
    </div>`;
    root.querySelector('#recite-home').onclick = () => app.go('home');
  }

  hub();
  return () => finish();
}
