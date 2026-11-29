/**
 * 学概念（社会先学）：老师带着一句一句学，再一道基础题考出来 → 盒子间隔重复。
 * 首页“先学”区的第二块：社会 13/100，先学概念再做题。
 * 一张卡拆成四步：先听是什么，再听怎么记、为什么重要、小心别错；每步只给一行，
 * 听完才出现下一行。考错了退回重听一遍，再换一道基础题考（只退一次）。
 * 新卡：先学卡、再考 1 道基础题；复习卡：先考、再对卡。
 */
import { dayKey, esc } from '../util.js';
import { saveState } from '../store/local.js';
import { addDailyMinutes } from '../engine/scheduler.js';
import { loadConceptCards, loadSubject } from '../data.js';
import {
  todayConceptPlan, recordConceptCard, pickConceptCheckQuestion,
  conceptStats, countConceptLearned, conceptTeachSteps, CONCEPT_TOTAL,
} from '../engine/concepts.js';

const speech = ('speechSynthesis' in window) ? window.speechSynthesis : null;

function speakZh(text) {
  if (!speech || !text) return;
  try {
    speech.cancel();
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.9;
    const v = speech.getVoices().find((x) => (x.lang || '').toLowerCase().startsWith('zh'));
    if (v) u.voice = v;
    speech.speak(u);
  } catch { /* 没声音也不影响学概念 */ }
}

function stopSpeak() {
  try { speech?.cancel(); } catch { /* ignore */ }
}

export async function renderConcepts(app, root) {
  const s = app.state;
  const today = dayKey();
  root.innerHTML = '<p class="hint">正在准备概念卡…</p>';
  let cards, society;
  try {
    [cards, society] = await Promise.all([loadConceptCards(), loadSubject('society')]);
  } catch {
    root.innerHTML = `
      <section class="card"><h1 style="font-size:20px">学概念</h1>
      <p class="hint">概念卡加载失败，请检查网络后刷新再试。</p>
      <div class="btn-row"><button class="btn btn-primary" id="back">回首页</button></div></section>`;
    root.querySelector('#back').onclick = () => app.go('home');
    return;
  }
  const topicById = society.topicById || {};
  const questions = society.questions || [];

  window.addEventListener('hashchange', stopSpeak);

  let screen = 'hub';
  let plan = null;
  let queue = [];
  let qi = 0;
  let step = 'learn';
  let teachSteps = [];
  let teachIdx = 0;
  let retaught = false;
  let checkQ = null;
  let pickedIdx = null;
  let sessionNew = 0;
  let sessionReview = 0;
  let sessionPoints = 0;
  let startedAt = Date.now();
  let minutesFlushed = false;

  function render() {
    stopSpeak();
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

  /* ---------- 首页：今天学什么 ---------- */
  function renderHub() {
    const st = conceptStats(s, CONCEPT_TOTAL, today);
    plan = todayConceptPlan(s, cards, today);
    const doneToday = plan.review.length === 0 && plan.newCards.length === 0;
    const cd = s.conceptDaily?.date === today ? s.conceptDaily : null;
    root.innerHTML = `
      ${backRow()}
      <section class="card">
        <h1 style="font-size:20px">学概念 · 社会先学</h1>
        <p class="hint">社会 13 分，先学概念再做题。老师带着一句一句学：先听是什么，再听怎么记、为什么重要、小心别错，学完用这考点的一道基础题当场考出来，考对才算会；考错了退回重听一遍，再换一道考。</p>
        <div class="grid-3">
          <div class="stat"><b>${st.learned}</b><span>已学 / ${st.total}</span></div>
          <div class="stat"><b>${st.mastered}</b><span>已掌握</span></div>
          <div class="stat"><b>${st.dueToday}</b><span>今天待复习</span></div>
        </div>
        ${cd ? `<p class="hint" style="margin-top:8px">今天已学 ${cd.newLearned} 张新卡、复习了 ${cd.reviewed} 张。</p>` : ''}
        ${doneToday
          ? '<p class="hint" style="margin-top:12px">今天的概念卡都学完了，明天再来。掌握了的卡隔几天还会回来考你一次。</p>'
          : `<p class="hint" style="margin-top:12px">今天：复习 ${plan.review.length} 张 + 新学 ${plan.newCards.length} 张。</p>
             <button class="btn btn-primary" id="start" style="margin-top:8px">开始学概念</button>`}
        <p style="margin-top:16px"><button class="btn btn-sm btn-ghost" id="redo">重新开始（会清空已经学的概念卡，慎点）</button></p>
      </section>
      <section class="card">
        <div class="row-title">其他科目也在“先学”</div>
        <div class="row-sub">英语单词先行（100 词起步表）；科学公式卡已经上线；语文默写 86 首（七上到九下）已经上线；文言文重点句正在排队。</div>
      </section>`;
    wireBack();
    const start = root.querySelector('#start');
    if (start) {
      start.onclick = () => {
        queue = [
          ...plan.review.map((c) => ({ card: c, mode: 'review' })),
          ...plan.newCards.map((c) => ({ card: c, mode: 'learn' })),
        ];
        qi = 0;
        retaught = false;
        step = queue[0].mode === 'review' ? 'quiz' : 'learn';
        if (step === 'quiz') startQuiz(queue[0].card);
        else startTeach(queue[0].card);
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
      if (!window.confirm('重新开始会清空已经学的概念卡记录，确定吗？')) return;
      s.conceptCards = {};
      s.conceptDaily = null;
      saveState(s);
      screen = 'hub';
      render();
    };
  }

  /* ---------- 学概念流程：老师带着学，一句一句教 ---------- */
  function startTeach(card) {
    teachSteps = conceptTeachSteps(card);
    teachIdx = 0;
  }

  function startQuiz(card, attemptOverride) {
    const attempt = attemptOverride ?? ((s.conceptCards?.[card.topicId]?.box) || 0);
    checkQ = pickConceptCheckQuestion(card.topicId, questions, attempt);
    pickedIdx = null;
  }

  function finishConcept(card, isNew, known) {
    recordConceptCard(s, card.topicId, known, today);
    countConceptLearned(s, isNew, today);
    if (known) sessionPoints += 1;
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
    retaught = false;
    step = next.mode === 'review' ? 'quiz' : 'learn';
    if (step === 'quiz') startQuiz(next.card);
    else startTeach(next.card);
    render();
  }

  function renderLearn() {
    const item = queue[qi];
    if (!item) {
      screen = 'done';
      return render();
    }
    const { card, mode } = item;
    const isNew = mode === 'learn';
    const pos = `${qi + 1} / ${queue.length}`;
    const topicName = topicById[card.topicId]?.name || card.topicId;

    if (step === 'learn') {
      const steps = teachSteps;
      const cur = steps[teachIdx];
      const isLast = teachIdx >= steps.length - 1;
      root.innerHTML = `
        ${backRow()}
        <section class="card">
          <p class="hint">${isNew ? `新卡 ${pos} · 老师带着学` : `复习 ${pos} · 对一下答案`}（第 ${teachIdx + 1} / ${steps.length} 步）</p>
          <h1 style="font-size:20px;margin-top:8px">${esc(topicName)}</h1>
          ${steps.slice(0, teachIdx + 1).map((st, i) => `
            <div style="margin-top:12px;${i === teachIdx ? 'border:1px solid #2563eb;background:#eff6ff;border-radius:8px;padding:10px' : ''}">
              <p class="hint">${esc(st.title)}</p>
              <p style="font-size:18px;margin-top:4px">${esc(st.text)}</p>
            </div>`).join('')}
          <div class="btn-row" style="margin-top:16px">
            <button class="btn" id="hear">🔊 再听一遍</button>
          </div>
          <div class="btn-row" style="margin-top:12px">
            ${isNew
              ? `<button class="btn btn-primary" id="next">${isLast ? '开始考一考' : esc(cur.next)}</button>
                 <button class="btn btn-ghost" id="known">这个我会了，直接过</button>`
              : `<button class="btn btn-primary" id="next">${isLast ? '下一个' : esc(cur.next)}</button>`}
          </div>
        </section>`;
      wireBack();
      speakZh(cur.say);
      root.querySelector('#hear').onclick = () => speakZh(cur.say);
      const nextBtn = root.querySelector('#next');
      if (isNew) {
        // 新卡：如果这考点没有基础题可考，最后一步直接变成“下一个”（记为会）
        const hasQ = pickConceptCheckQuestion(card.topicId, questions, 0);
        if (!hasQ && isLast) {
          nextBtn.textContent = '下一个';
          nextBtn.onclick = () => { finishConcept(card, true, true); advance(); };
        } else {
          nextBtn.onclick = () => {
            if (!isLast) {
              teachIdx += 1;
              render();
              return;
            }
            // 重听后回来再考：换一道基础题（盒子数 +1 轮着挑），不原地重做
            const attempt = retaught ? ((s.conceptCards?.[card.topicId]?.box) || 0) + 1 : undefined;
            startQuiz(card, attempt);
            step = 'quiz';
            render();
          };
        }
        root.querySelector('#known').onclick = () => { finishConcept(card, true, true); advance(); };
      } else {
        nextBtn.onclick = () => {
          if (!isLast) {
            teachIdx += 1;
            render();
            return;
          }
          advance();
        };
      }
      return;
    }

    // step === 'quiz'：1 道基础题，考出来
    if (!checkQ) {
      // 没有题可考：直接过卡
      finishConcept(card, isNew, true);
      advance();
      return;
    }
    const q = checkQ;
    const correctChoice = q.choices.find((c) => c.key === q.answer);
    root.innerHTML = `
      ${backRow()}
      <section class="card">
        <p class="hint">${isNew ? '新卡' : '复习'} ${pos} · 考一考：${esc(topicName)}</p>
        <div style="font-size:18px;margin:12px 0">${esc(q.prompt)}</div>
        <div class="choices" id="opts">
          ${q.choices.map((c) => `<button class="choice" data-key="${c.key}"><span class="key">${c.key}</span>${esc(c.text)}</button>`).join('')}
        </div>
        <p class="hint" id="feedback" style="margin-top:12px"></p>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary" id="next-q" style="visibility:hidden">看结果</button>
        </div>
      </section>`;
    wireBack();
    root.querySelectorAll('#opts .choice').forEach((btn) => {
      btn.onclick = () => {
        if (pickedIdx !== null) return;
        pickedIdx = btn.dataset.key;
        const correctIdx = q.choices.findIndex((c) => c.key === q.answer);
        root.querySelectorAll('#opts .choice').forEach((b, i) => {
          b.disabled = true;
          if (i === correctIdx) b.style.cssText = 'border-color:#059669;background:#ecfdf5';
          else if (b.dataset.key === pickedIdx) b.style.cssText = 'border-color:#dc2626;background:#fef2f2';
        });
        const fb = root.querySelector('#feedback');
        if (pickedIdx === q.answer) {
          fb.textContent = '对了！这张卡你会了。';
        } else {
          fb.textContent = `不对，正确答案是“${correctChoice ? correctChoice.text : q.answer}”。${q.explanation ? ` ${q.explanation}` : ''}`;
        }
        root.querySelector('#next-q').style.visibility = 'visible';
      };
    });
    root.querySelector('#next-q').onclick = () => {
      const known = pickedIdx === q.answer;
      if (isNew && !known && !retaught) {
        // 没考对：不记分，先退回重听一遍，再换一道基础题考（只退一次）
        retaught = true;
        step = 'learn';
        startTeach(card);
        render();
        return;
      }
      finishConcept(card, isNew, known);
      if (isNew) advance();
      else { step = 'learn'; startTeach(card); render(); }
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
        <p class="hint">新学 ${sessionNew} 张、复习了 ${sessionReview} 张，考对 ${sessionPoints} 张。</p>
        <p class="hint">对了的卡过几天还会回来考你一次，错了的明天再来。每天 3 张新卡，90 张一个月学完。</p>
        <div class="btn-row" style="margin-top:16px;justify-content:center">
          <button class="btn btn-primary" id="home">回首页</button>
        </div>
      </section>`;
    wireBack();
    root.querySelector('#home').onclick = () => app.go('home');
  }

  render();
}
