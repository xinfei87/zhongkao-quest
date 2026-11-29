/**
 * 学单词（英语从零开始）：摸底 → 每天 5 个新词 → 三方向考出来 → 盒子间隔重复。
 * 首页“先学”区的第一块：英语先从单词起；社会概念卡、科学公式卡、语文默写以后也进这个区。
 * 顺序是音、形、义、用：先会读、再会认、再会用；词是地基，语法和做题都在词之后。
 */
import { dayKey, esc } from '../util.js';
import { saveState } from '../store/local.js';
import { addDailyMinutes } from '../engine/scheduler.js';
import { loadWords, loadStarterWords } from '../data.js';
import {
  joinStarterWords, applyPlacement, todayWordPlan, recordWordCard,
  buildWordQuiz, wordStats, countWordLearned,
  WORD_STARTER_TOTAL,
} from '../engine/words.js';

const speech = ('speechSynthesis' in window) ? window.speechSynthesis : null;

function speakEn(text) {
  if (!speech || !text) return;
  try {
    speech.cancel();
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 0.85;
    const v = speech.getVoices().find((x) => (x.lang || '').toLowerCase().startsWith('en'));
    if (v) u.voice = v;
    speech.speak(u);
  } catch { /* 没声音也不影响学词 */ }
}

function stopSpeak() {
  try { speech?.cancel(); } catch { /* ignore */ }
}

const QUIZ_MODES = [
  { mode: 'en-cn', title: '第 1 考：看到英文，选中文' },
  { mode: 'cn-en', title: '第 2 考：看到中文，选英文' },
  { mode: 'listen', title: '第 3 考：听到读音，选英文' },
];

export async function renderWords(app, root) {
  const s = app.state;
  const today = dayKey();
  root.innerHTML = '<p class="hint">正在准备单词…</p>';
  let starter, bank;
  try {
    [starter, bank] = await Promise.all([loadStarterWords(), loadWords()]);
  } catch {
    root.innerHTML = `
      <section class="card"><h1 style="font-size:20px">学单词</h1>
      <p class="hint">单词表加载失败，请检查网络后刷新再试。</p>
      <div class="btn-row"><button class="btn btn-primary" id="back">回首页</button></div></section>`;
    root.querySelector('#back').onclick = () => app.go('home');
    return;
  }
  const entries = joinStarterWords(starter, bank);
  const starterWords = new Set(entries.map((e) => e.word));
  // 起步 100 词学完后，新词顺着 858 词库的顺序继续（那时没有钩子，钩子行不显示）。
  const allEntries = [...entries, ...bank.filter((e) => !starterWords.has(e.word)).map((e) => ({ ...e, hook: '' }))];

  window.addEventListener('hashchange', stopSpeak);

  let screen = s.wordPlacement?.done ? 'hub' : 'placement';
  let placeIdx = 0;
  const known = [];
  let plan = null;
  let queue = [];
  let qi = 0;
  let step = 'listen';
  let quizItems = [];
  let subQi = 0;
  let subCorrect = 0;
  let pickedIdx = null;
  let sessionNew = 0;
  let sessionReview = 0;
  let sessionPoints = 0;
  let startedAt = Date.now();
  let minutesFlushed = false;

  function render() {
    stopSpeak();
    if (screen === 'placement') return renderPlacement();
    if (screen === 'hub') return renderHub();
    if (screen === 'learn') return renderLearn();
    return renderDone();
  }

  function backRow() {
    return '<div class="btn-row" style="margin-bottom:12px"><button class="btn btn-sm btn-ghost" id="back">← 返回</button></div>';
  }

  function wireBack() {
    root.querySelector('#back').onclick = () => app.go('home');
  }

  /* ---------- 摸底：100 个词一个一个过，会的点“会” ---------- */
  function renderPlacement() {
    const entry = entries[placeIdx];
    root.innerHTML = `
      ${backRow()}
      <section class="card" style="text-align:center">
        <h1 style="font-size:20px">先摸个底</h1>
        <p class="hint">100 个最基础的词，会的点“会”，不会的点“不会”，5 分钟就够。会的以后少练，不会的从头学。</p>
        <p class="hint">第 ${placeIdx + 1} / 100 个</p>
        <div style="font-size:44px;font-weight:700;margin:16px 0 4px">${esc(entry.word)}</div>
        <button class="btn btn-sm" id="hear">🔊 听一听</button>
        <div class="btn-row" style="margin-top:20px;justify-content:center">
          <button class="btn btn-primary" id="know" style="min-width:96px">会</button>
          <button class="btn" id="unknown" style="min-width:96px">不会</button>
        </div>
        <p style="margin-top:16px"><button class="btn btn-sm btn-ghost" id="skip">跳过摸底，直接从第 1 个词开始学</button></p>
      </section>`;
    wireBack();
    speakEn(entry.word);
    root.querySelector('#hear').onclick = () => speakEn(entry.word);
    root.querySelector('#skip').onclick = () => {
      applyPlacement(s, [], today);
      saveState(s);
      screen = 'hub';
      render();
    };
    const nextPlace = () => {
      placeIdx += 1;
      if (placeIdx >= entries.length) {
        applyPlacement(s, known, today);
        saveState(s);
        screen = 'hub';
      }
      render();
    };
    root.querySelector('#know').onclick = () => { known.push(entry.word); nextPlace(); };
    root.querySelector('#unknown').onclick = () => nextPlace();
  }

  /* ---------- 首页：今天学什么 ---------- */
  function renderHub() {
    const st = wordStats(s, WORD_STARTER_TOTAL, today);
    plan = todayWordPlan(s, allEntries, today);
    const doneToday = plan.review.length === 0 && plan.newWords.length === 0;
    const wd = s.wordDaily?.date === today ? s.wordDaily : null;
    root.innerHTML = `
      ${backRow()}
      <section class="card">
        <h1 style="font-size:20px">学单词 · 英语从零开始</h1>
        <p class="hint">顺序是听、认、懂、用：先会读、再会认、再会用。一个词四步：听 → 跟读 → 看 → 考。</p>
        <div class="grid-3">
          <div class="stat"><b>${st.learned}</b><span>已学 / ${st.total}</span></div>
          <div class="stat"><b>${st.mastered}</b><span>已掌握</span></div>
          <div class="stat"><b>${st.dueToday}</b><span>今天待复习</span></div>
        </div>
        ${wd ? `<p class="hint" style="margin-top:8px">今天已学 ${wd.newLearned} 个新词、复习了 ${wd.reviewed} 个。</p>` : ''}
        ${doneToday
          ? '<p class="hint" style="margin-top:12px">今天的词都学完了，明天再来。掌握了的词隔几天还会回来考你一次。</p>'
          : `<p class="hint" style="margin-top:12px">今天：复习 ${plan.review.length} 个 + 新学 ${plan.newWords.length} 个。</p>
             <button class="btn btn-primary" id="start" style="margin-top:8px">开始学词</button>`}
        <p style="margin-top:16px"><button class="btn btn-sm btn-ghost" id="redo">重新摸底（会清空已经学的词，慎点）</button></p>
      </section>
      <section class="card">
        <div class="row-title">其他科目也在“先学”</div>
        <div class="row-sub">社会概念卡已经上线；科学公式卡已经上线；语文默写 A 批七上七下、B 批八上八下共 56 首已经上线；九上九下的古诗词和文言文重点句正在排队。</div>
      </section>`;
    wireBack();
    const start = root.querySelector('#start');
    if (start) {
      start.onclick = () => {
        queue = [
          ...plan.review.map((e) => ({ entry: e, mode: 'review' })),
          ...plan.newWords.map((e) => ({ entry: e, mode: 'learn' })),
        ];
        qi = 0;
        step = queue[0].mode === 'review' ? 'quiz' : 'listen';
        if (step === 'quiz') startQuiz(queue[0].entry);
        sessionNew = 0;
        sessionReview = 0;
        sessionPoints = 0;
        startedAt = Date.now();
        minutesFlushed = false;
        screen = 'learn';
        render();
      };
    }
    root.querySelector('#redo').onclick = () => {
      if (!window.confirm('重新摸底会清空已经学的单词记录，确定吗？')) return;
      s.wordCards = {};
      s.wordPlacement = null;
      s.wordDaily = null;
      saveState(s);
      placeIdx = 0;
      known.length = 0;
      screen = 'placement';
      render();
    };
  }

  /* ---------- 学词流程 ---------- */
  function startQuiz(entry) {
    quizItems = QUIZ_MODES.map((m) => buildWordQuiz(entry, allEntries, m.mode));
    subQi = 0;
    subCorrect = 0;
    pickedIdx = null;
  }

  function finishWord(entry, isNew) {
    const allCorrect = subCorrect === 3;
    recordWordCard(s, entry.word, allCorrect, today);
    countWordLearned(s, isNew, today);
    if (allCorrect) sessionPoints += 1;
    if (isNew) sessionNew += 1;
    else sessionReview += 1;
    saveState(s);
  }

  function advance() {
    qi += 1;
    if (qi >= queue.length) {
      screen = 'done';
      render();
      return;
    }
    const next = queue[qi];
    step = next.mode === 'review' ? 'quiz' : 'listen';
    if (step === 'quiz') startQuiz(next.entry);
    render();
  }

  function renderLearn() {
    const item = queue[qi];
    if (!item) {
      screen = 'done';
      return render();
    }
    const { entry, mode } = item;
    const isNew = mode === 'learn';
    const pos = `${qi + 1} / ${queue.length}`;

    if (step === 'listen') {
      root.innerHTML = `
        ${backRow()}
        <section class="card" style="text-align:center">
          <p class="hint">新词 ${pos} · 先听，再跟读</p>
          <div style="font-size:44px;font-weight:700;margin:16px 0 4px">${esc(entry.word)}</div>
          <p class="hint">点一下听一听，再自己出声读一遍</p>
          <div class="btn-row" style="margin-top:16px;justify-content:center">
            <button class="btn" id="hear">🔊 再听一遍</button>
            <button class="btn btn-primary" id="next">我读好了，下一步</button>
          </div>
        </section>`;
      wireBack();
      speakEn(entry.word);
      root.querySelector('#hear').onclick = () => speakEn(entry.word);
      root.querySelector('#next').onclick = () => { step = 'see'; render(); };
      return;
    }

    if (step === 'see') {
      root.innerHTML = `
        ${backRow()}
        <section class="card" style="text-align:center">
          <p class="hint">${isNew ? `新词 ${pos} · 看一看，记一记` : `复习 ${pos} · 对一下答案`}</p>
          <div style="font-size:40px;font-weight:700;margin:12px 0 4px">${esc(entry.word)}</div>
          <p style="font-size:18px">${esc(entry.gloss)}${entry.pos ? ` <span class="hint">${esc(entry.pos)}</span>` : ''}</p>
          ${entry.hook ? `<p class="hint" style="margin-top:10px">💡 记忆钩子：${esc(entry.hook)}</p>` : ''}
          ${entry.example ? `<p style="margin-top:12px">${esc(entry.example)}</p><p class="hint">${esc(entry.example_cn)}</p>
          <button class="btn btn-sm" id="hear-ex">🔊 读例句</button>` : ''}
          <div class="btn-row" style="margin-top:20px;justify-content:center">
            ${isNew
              ? '<button class="btn btn-primary" id="next">开始考一考</button>'
              : '<button class="btn btn-primary" id="next">下一个词</button>'}
          </div>
        </section>`;
      wireBack();
      const hearEx = root.querySelector('#hear-ex');
      if (hearEx) hearEx.onclick = () => speakEn(entry.example);
      root.querySelector('#next').onclick = () => {
        if (isNew) {
          startQuiz(entry);
          step = 'quiz';
          render();
        } else {
          advance();
        }
      };
      return;
    }

    // step === 'quiz'：三方向，一道一道考
    const q = quizItems[subQi];
    const qTitle = QUIZ_MODES[subQi].title;
    const promptHtml = q.mode === 'listen'
      ? `<p style="font-size:18px">听一听，选出你听到的词</p><button class="btn" id="hear-q">🔊 再听一遍</button>`
      : `<div style="font-size:32px;font-weight:700;margin:12px 0">${esc(q.prompt)}</div>
         <p class="hint">${q.mode === 'en-cn' ? '看到英文，选中文' : '看到中文，选英文'}</p>`;
    root.innerHTML = `
      ${backRow()}
      <section class="card">
        <p class="hint">${isNew ? '新词' : '复习'} ${pos} · ${qTitle}</p>
        <div style="text-align:center;margin:8px 0 16px">${promptHtml}</div>
        <div class="choices" id="opts">
          ${q.options.map((o, i) => `<button class="choice" data-i="${i}"><span class="key">${'ABCD'[i]}</span>${esc(o.text)}</button>`).join('')}
        </div>
        <p class="hint" id="feedback" style="margin-top:12px"></p>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary" id="next-q" style="visibility:hidden">${subQi < 2 ? '下一考' : '看结果'}</button>
        </div>
      </section>`;
    wireBack();
    if (q.mode === 'listen') {
      speakEn(q.speak);
      root.querySelector('#hear-q').onclick = () => speakEn(q.speak);
    }
    root.querySelectorAll('#opts .choice').forEach((btn) => {
      btn.onclick = () => {
        if (pickedIdx !== null) return;
        pickedIdx = Number(btn.dataset.i);
        const picked = q.options[pickedIdx];
        const correctIdx = q.options.findIndex((o) => o.correct);
        root.querySelectorAll('#opts .choice').forEach((b, i) => {
          b.disabled = true;
          if (i === correctIdx) b.style.cssText = 'border-color:#059669;background:#ecfdf5';
          else if (i === pickedIdx) b.style.cssText = 'border-color:#dc2626;background:#fef2f2';
        });
        const fb = root.querySelector('#feedback');
        if (picked.correct) {
          subCorrect += 1;
          fb.textContent = '对了！';
        } else {
          fb.textContent = `不对，正确答案是“${q.answer}”。`;
        }
        root.querySelector('#next-q').style.visibility = 'visible';
      };
    });
    root.querySelector('#next-q').onclick = () => {
      pickedIdx = null;
      subQi += 1;
      if (subQi >= 3) {
        finishWord(entry, isNew);
        if (isNew) advance();
        else { step = 'see'; render(); }
      } else {
        render();
      }
    };
  }

  /* ---------- 今天学完了 ---------- */
  function renderDone() {
    if (!minutesFlushed) {
      const mins = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
      addDailyMinutes(s, mins, today);
      minutesFlushed = true;
      saveState(s);
    }
    root.innerHTML = `
      ${backRow()}
      <section class="card" style="text-align:center">
        <h1 style="font-size:20px">今天学完了 🎉</h1>
        <p class="hint">新学 ${sessionNew} 个词、复习了 ${sessionReview} 个，三方向全对 ${sessionPoints} 个。</p>
        <p class="hint">对了的词过几天还会回来考你一次，错了的明天再来。明天继续，每天 5 个新词。</p>
        <div class="btn-row" style="margin-top:16px;justify-content:center">
          <button class="btn btn-primary" id="home">回首页</button>
        </div>
      </section>`;
    wireBack();
    root.querySelector('#home').onclick = () => app.go('home');
  }

  render();
}
