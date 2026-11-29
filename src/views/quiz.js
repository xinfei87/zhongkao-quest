import { esc, toast, openSheet, closeSheet, vibrate, dayKey } from '../util.js';
import { judge, inputCount } from '../engine/judge.js';
import { groupByTopic, recordAnswer, recordFlashcard, markShaky, completeSession, markAnsweredOnce, addDailyMinutes } from '../engine/scheduler.js';
import { pickConfirmQuestion, pickVariantQuestion, diagnose } from '../engine/backtrack.js';
import { EMPTY_GROUPS } from '../engine/groups.js';
import { buildHintLevels, HINT_LEVELS } from '../engine/hints.js';
import { buildSpeakPlan } from '../engine/readaloud.js';
import { askTeacher, askTeacherFollowUp, hasAnyTeacherKey, readTeacherCache, readTeacherThread, writeTeacherThread, clearTeacherThread, clearTeacherCache, TEACHER_KEY_URL, TEACHER_ARK_KEY_URL, classifyTeacherTestError, teacherTestMessage, TEACHER_ASK_TIMEOUT_MS, getTeacherProvider } from '../engine/teacher.js';
import { labForTopic } from '../labs.js';
import { saveState } from '../store/local.js';

const PRAISE = ['稳，这一分拿到了', '对了，继续保持', '漂亮，基础分抓住了', '这题你拿下了'];
const READ_PROMPT = '🔊 读题目';
const READ_EXPLANATION = '🔊 读讲解';
const speech = typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function'
  ? window.speechSynthesis : null;
let localVoices = [];
if (speech) {
  const refreshVoices = () => {
    localVoices = speech.getVoices().filter((voice) => voice.localService);
  };
  speech.addEventListener('voiceschanged', refreshVoices);
  refreshVoices();
}

export function renderQuiz(app, root) {
  const session = app.session;
  if (!session || !session.questions?.length) {
    app.go('home');
    return;
  }
  const state = app.state;
  const data = session.data;
  const questionsByTopic = data ? groupByTopic(data.questions) : new Map();
  const topicOf = (q) => (data?.topicById?.[q.topicId]) || { name: '', chapter: '', description: '', mastery: [] };

  const steps = [
    ...session.flashcards.map((c) => ({ kind: 'flash', card: c })),
    ...session.questions.map((q) => ({ kind: 'q', q })),
  ];
  const wrongByTopic = new Map();
  const answeredIds = new Set();
  // 轮着显示：题组索引跟 session 走（小测没有就当没有约束）。
  const groups = session.groups || EMPTY_GROUPS;
  /** blocked 集：本关已答 + 步骤里已有的题 + 最近做过的题。
   * 确认题/变式题是替原题再测，把原题 id 剔掉（原题的搭子照常能当变式）；
   * 回溯题是新内容，原题要留着（传 null 就不剔）。 */
  const blockedFor = (sourceId) => {
    const s = new Set([
      ...answeredIds,
      ...steps.filter((x) => x.q).map((x) => x.q.id),
      ...(state.recent || []),
    ]);
    if (sourceId) s.delete(sourceId);
    return [...s];
  };
  // V2：提示改成三级逐级展开。hintShown 记每道题看过几级提示（影响首答得分判定），
  // 绝不允许像旧版那样点一次按钮就消失、且不留任何文字。
  const hintShown = new Map();
  let cursor = 0;
  let answered = 0;
  let correct = 0;
  let insertedCount = 0;
  let backtrackCount = 0;
  let backtrackBonus = false;
  let finished = false;
  // V2：计时。目标分钟默认 30（孩子档案/家长入口可改）；到点提示收尾，不强制踢出。
  let timerId = null;
  let timeUpNotified = false;
  const goalMinutes = state.profile.dailyGoalMinutes || 30;
  let reading = null;

  function readButton(id, label) {
    return speech ? `<button type="button" class="btn btn-sm btn-ghost" id="${id}" style="margin:8px 0">${label}</button>` : '';
  }

  function clearReading() {
    if (!reading) return;
    reading.button.textContent = reading.label;
    reading = null;
    window.removeEventListener('hashchange', stopReading);
    window.removeEventListener('pagehide', stopReading);
  }

  function stopReading() {
    if (!reading) return;
    clearReading();
    speech.cancel();
  }

  function wireReading(button, label, getPlan) {
    if (!button) return;
    button.onclick = () => {
      const wasReading = reading?.button === button;
      clearReading();
      speech.cancel();
      if (wasReading) return;

      const plan = getPlan();
      if (!plan.length) return;
      const playback = { button, label, utterance: null };
      reading = playback;
      button.textContent = '⏹ 停下';
      window.addEventListener('hashchange', stopReading);
      window.addEventListener('pagehide', stopReading);

      const speakNext = (index) => {
        if (reading !== playback) return;
        const part = plan[index];
        if (!part) {
          clearReading();
          return;
        }
        const utterance = new window.SpeechSynthesisUtterance(part.text);
        playback.utterance = utterance;
        utterance.lang = part.lang;
        utterance.rate = part.lang === 'en-US' ? 0.85 : 0.95;
        utterance.pitch = 1;
        const lang = part.lang.toLowerCase();
        const voice = localVoices.find((item) => item.lang.toLowerCase() === lang)
          || localVoices.find((item) => item.default);
        if (voice) utterance.voice = voice;
        utterance.onend = () => speakNext(index + 1);
        utterance.onerror = () => {
          if (reading === playback) stopReading();
        };
        speech.speak(utterance);
      };
      speakNext(0);
    };
  }

  function paint() {
    stopReading();
    if (cursor >= steps.length) return finish();
    const step = steps[cursor];
    if (step.kind === 'flash') return paintFlash(step);
    if (step.kind === 'backtrack') return paintBacktrack(step);
    return paintQuestion(step);
  }

  /** V2.1 上一题：只回顾，不重新记分、不重新插补救题。
   * 回看靠 step.review（答完当时存的作答结果）和 answeredIds 守卫，
   * 第一题（cursor===0）时按钮禁用。 */
  function goPrev() {
    if (cursor <= 0) return;
    cursor -= 1;
    paint();
  }
  function prevBtnHtml(id = 'prev') {
    return `<button class="btn" id="${id}" ${cursor === 0 ? 'disabled' : ''}>上一题</button>`;
  }
  function wirePrev(scope) {
    const btn = scope.querySelector('#prev') || scope.querySelector('#prev-q');
    if (btn) btn.onclick = () => goPrev();
  }

  // V2：进度按实际做过的题数算。总题数是动态的——答错后插入的补救题/回溯题
  // 都会让总数变大，旧版一直显示初始的 4/4，学生不知道还要做几道。
  function progressHtml() {
    const total = Math.max(1, steps.filter((s) => s.kind === 'q').length);
    const done = Math.min(answered, total);
    const pct = Math.round((done / total) * 100);
    return `
      <div class="progress">
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        <span class="progress-label" id="quiz-timer" title="本关用时">00:00</span>
        <span class="progress-label">${done}/${total}</span>
      </div>
      <div id="timeup-banner" class="timeup-banner" style="display:none">
        今天已练满 ${goalMinutes} 分钟，可以收尾了。做完这道题就可以结束，不用硬撑。
        <button class="btn btn-sm btn-primary" id="finish-early">提前结束本关</button>
      </div>`;
  }

  /** V2：计时器。只在做题页跑，退出/结束时停掉。 */
  function startTimer() {
    if (timerId) return;
    const startedAt = session.startedAt || Date.now();
    const fmt = (ms) => {
      const s = Math.floor(ms / 1000);
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    };
    timerId = setInterval(() => {
      const el = document.querySelector('#quiz-timer');
      if (el) el.textContent = fmt(Date.now() - startedAt);
      // 目标分钟档：到点只提示一次，不强制踢出，让学生做完当前题再结束
      if (!session.mini && !timeUpNotified && Date.now() - startedAt >= goalMinutes * 60 * 1000) {
        timeUpNotified = true;
        toast(`今天已练满 ${goalMinutes} 分钟，可以收尾了`);
        const banner = document.querySelector('#timeup-banner');
        if (banner) {
          banner.style.display = 'block';
          banner.querySelector('#finish-early').onclick = () => {
            cursor = steps.length;
            paint();
          };
        }
      }
    }, 1000);
  }

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  let minutesFlushed = false;
  /** V2.2：本次用时记进今日分钟。退出和收关互斥，只走一条路；再加
   * minutesFlushed 守卫，保证只记一次；0 道题不记（打开看一眼就走不算练）。 */
  function flushMinutes() {
    if (minutesFlushed || answered === 0) return;
    minutesFlushed = true;
    const minutes = Math.max(1, Math.round((Date.now() - session.startedAt) / 60000));
    addDailyMinutes(state, minutes);
    saveState(state);
  }

  function headerHtml(title) {
    return `
      <div class="progress" style="margin-bottom:6px">
        <button class="btn btn-sm btn-ghost" id="quit" style="min-height:36px;padding:0 8px">退出</button>
        <span class="progress-label" style="flex:1;text-align:center">${esc(title)}</span>
        <span style="width:44px"></span>
      </div>`;
  }

  /** ---------- 闪卡 ---------- */
  function paintFlash(step) {
    const card = step.card;
    // V2.1 回看：已经翻过的闪卡只展示答案，不再记分、不再加积分。
    if (step.done) {
      root.innerHTML = `
        ${headerHtml('闪卡热身 · 激活记忆')}
        <button class="flash flipped" id="flash">
          <div class="flash-inner">
            <div class="flash-face">
              <span class="tag">先想一想，再翻面</span>
              <div class="q">${esc(card.front)}</div>
              <span class="hint">点一下卡片看答案</span>
            </div>
            <div class="flash-face back">
              <span class="tag">答案 / 要点</span>
              <div class="a">${esc(card.back)}</div>
            </div>
          </div>
        </button>
        <div class="btn-row" style="margin-top:16px">
          ${prevBtnHtml()}
          <button class="btn btn-primary" id="next">下一题</button>
        </div>
      `;
      root.querySelector('#quit').onclick = quit;
      wirePrev(root);
      root.querySelector('#next').onclick = () => { cursor += 1; paint(); };
      return;
    }
    root.innerHTML = `
      ${headerHtml('闪卡热身 · 激活记忆')}
      <button class="flash" id="flash">
        <div class="flash-inner">
          <div class="flash-face">
            <span class="tag">先想一想，再翻面</span>
            <div class="q">${esc(card.front)}</div>
            <span class="hint">点一下卡片看答案</span>
          </div>
          <div class="flash-face back">
            <span class="tag">答案 / 要点</span>
            <div class="a">${esc(card.back)}</div>
          </div>
        </div>
      </button>
      <div class="btn-row" style="margin-top:16px">
        ${prevBtnHtml('prev-q')}
      </div>
      <div class="btn-row" id="flash-actions" style="margin-top:16px;visibility:hidden">
        <button class="btn btn-ok" id="known">秒懂（3 天后见）</button>
        <button class="btn" id="fuzzy">有点糊（明天见）</button>
      </div>
    `;
    root.querySelector('#quit').onclick = quit;
    wirePrev(root);
    const flash = root.querySelector('#flash');
    flash.onclick = () => {
      flash.classList.add('flipped');
      root.querySelector('#flash-actions').style.visibility = 'visible';
    };
    root.querySelector('#known').onclick = () => {
      step.done = true;
      recordFlashcard(state, card.topicId, true);
      saveState(state);
      cursor += 1;
      paint();
    };
    root.querySelector('#fuzzy').onclick = () => {
      step.done = true;
      recordFlashcard(state, card.topicId, false);
      saveState(state);
      cursor += 1;
      paint();
    };
  }

  /** ---------- 题目 ---------- */
  function paintQuestion(step) {
    const q = step.q;
    const topic = topicOf(q);
    const n = q.type === 'numeric' ? inputCount(q) : 1;
    const multi = n > 1;
    const levels = buildHintLevels(q, topic);
    // V2.1 回看：step.review 是答完当时存的 { isCorrect, myAnswer }，回来只展示，
    // 不重新判分、不重新记。hintShown 里还留着当时看过的提示级数，一并还原。
    const review = step.review || null;
    const shownHints = hintShown.get(q.id) || 0;

    root.innerHTML = `
      ${headerHtml(session.title || '今日一关')}
      ${progressHtml()}
      <div class="quiz-layout">
        <section class="card">
          <div class="q-topic">${esc(topic.chapter || '')}${topic.name ? ' · ' + esc(topic.name) : ''}${step.confirm ? ' · 基础确认' : ''}${step.origin === 'backtrack' ? ' · 前置补学' : ''}</div>
          <div class="q-prompt">${esc(q.prompt)}</div>
          ${readButton('read-prompt', READ_PROMPT)}
          <div id="answer-area"></div>
          <div id="feedback"></div>
          <div style="margin-top:14px">
            ${prevBtnHtml('prev-q')}
            <button class="btn btn-sm btn-ghost" id="hint" ${review ? 'disabled' : ''}>💡 提示（${shownHints}/${HINT_LEVELS}）${review && shownHints >= HINT_LEVELS ? '，看完了' : ''}</button>
            <ol id="hint-list" class="hint-steps" style="display:${shownHints ? 'block' : 'none'}">${levels.slice(0, shownHints).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
          </div>
        </section>
        ${draftHtml()}
      </div>
    `;
    root.querySelector('#quit').onclick = quit;
    mountDraft(root, q.id);
    startTimer();
    wirePrev(root);
    wireReading(root.querySelector('#read-prompt'), READ_PROMPT,
      () => buildSpeakPlan(q, topic, hintShown.get(q.id) || 0));

    const area = root.querySelector('#answer-area');
    // 回看：按当时作答把作答区锁死，直接出讲解，不走判分
    if (review) {
      renderAnswerArea(area, q, n, multi, review.myAnswer);
      showResult(step, q, topic, review.isCorrect, review.myAnswer, { reviewOnly: true });
      return;
    }
    renderAnswerArea(area, q, n, multi, null);

    // V2 三级提示：hint1 考什么、hint2 第一步、hint3 半成品。点一次展开一级，
    // 按钮上的 0/3→1/3→2/3→3/3 真实推进；已展开的提示一直留在页面上，
    // 三级看完按钮才变灰。buildHintLevels 保证三级永远有文字，点后绝不空白。
    const hintList = root.querySelector('#hint-list');
    const hintBtn = root.querySelector('#hint');
    hintBtn.onclick = () => {
      const shown = hintShown.get(q.id) || 0;
      if (shown >= HINT_LEVELS) return;
      hintShown.set(q.id, shown + 1);
      // V2：记一笔提示使用（只记日期和级数），供家长看板看“提示用到第几级”
      state.hintLog = [...(state.hintLog || []), { d: dayKey(), level: shown + 1 }].slice(-200);
      saveState(state);
      hintList.style.display = 'block';
      const li = document.createElement('li');
      li.textContent = levels[shown];
      hintList.appendChild(li);
      const next = shown + 1;
      hintBtn.textContent = next >= HINT_LEVELS ? '💡 提示（3/3，看完了）' : `💡 提示（${next}/${HINT_LEVELS}）`;
      if (next >= HINT_LEVELS) hintBtn.disabled = true;
    };

    // V2：记下学生这道题选了/填了什么，讲解区要原样展示“我的答案”
    let myAnswer = '';

    const handle = (value) => {
      stopReading();
      myAnswer = Array.isArray(value) ? value.join('，') : String(value ?? '');
      const result = judge(q, value);
      if (result === null) return paintSelfCheck(step, q, topic, myAnswer);
      return showResult(step, q, topic, result, myAnswer);
    };

    if (q.type === 'choice') {
      area.querySelectorAll('.choice').forEach((b) => {
        b.onclick = () => handle(b.dataset.key);
      });
      return;
    }

    const inputs = [...area.querySelectorAll('.answer-input')];
    const doSubmit = () => handle(inputs.map((i) => i.value));
    root.querySelector('#submit').onclick = doSubmit;
    inputs.forEach((inp, i) => {
      inp.onkeydown = (e) => {
        if (e.key !== 'Enter') return;
        if (i < inputs.length - 1) inputs[i + 1].focus();
        else doSubmit();
      };
    });
  }

  /** 作答区渲染。presetAnswer 非空时是回看：把当时的答案填回去并锁死，不挂提交逻辑。 */
  function renderAnswerArea(area, q, n, multi, presetAnswer) {
    const locked = presetAnswer !== null && presetAnswer !== undefined;
    if (q.type === 'choice') {
      area.innerHTML = `<div class="choices">${(q.choices || []).map((c) => `
        <button class="choice" data-key="${esc(c.key)}" ${locked ? 'disabled' : ''}><span class="key">${esc(c.key)}</span><span>${esc(c.text)}</span></button>`).join('')}
      </div>`;
      return;
    }
    const values = locked ? String(presetAnswer).split('，') : [];
    area.innerHTML = `
      ${multi ? `<p class="hint" style="margin-bottom:8px">这题有 ${n} 个结果，分别填进下面 ${n} 个格子（顺序不限）。</p>` : ''}
      <div class="choices" style="gap:8px">
        ${Array.from({ length: n }, (_, i) => `<input class="answer-input" data-i="${i}" inputmode="${q.type === 'numeric' ? 'decimal' : 'text'}" placeholder="${multi ? `第 ${i + 1} 个结果` : '在这里写答案'}" autocomplete="off" value="${esc(values[i] || '')}" ${locked ? 'disabled' : ''} />`).join('')}
      </div>
      ${locked ? '' : `<button class="btn btn-primary" id="submit" style="margin-top:14px">提交</button>
      <p class="hint" style="margin-top:10px">${q.type === 'numeric' ? '可以写分数（如 3/4）、小数或百分数。' : '写不出来也没关系，也可以直接看解析。'}</p>`}
    `;
  }

  /** 简答判不出来时，交给孩子自评 */
  function paintSelfCheck(step, q, topic, myAnswer) {
    const fb = root.querySelector('#feedback');
    fb.innerHTML = `
      <div class="feedback" style="background:#F8FAFC;border-color:#E2E8F0">
        <h3>这一步系统判不出来，你自己当老师</h3>
        <p>参考答案：<b>${esc(q.answer)}</b></p>
        <div class="btn-row">
          <button class="btn btn-sm btn-ok" id="self-yes">我写对了</button>
          <button class="btn btn-sm" id="self-no">和我不一样，算错</button>
        </div>
      </div>`;
    fb.querySelector('#self-yes').onclick = () => showResult(step, q, topic, true, myAnswer);
    fb.querySelector('#self-no').onclick = () => showResult(step, q, topic, false, myAnswer);
    fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /** ---------- V2 五段式讲解 ---------- */
  function explanationHtml(q, topic, myAnswer, isCorrect) {
    const parts = [];
    const conclusion = (q.explanation || '').trim();
    parts.push(`<p><b>① 一句话结论：</b>${conclusion ? esc(conclusion) : '先记住答案，再看下面的步骤。'}</p>`);
    const steps = Array.isArray(q.steps) ? q.steps.filter(Boolean) : [];
    if (steps.length) {
      parts.push(`<p style="margin-top:8px"><b>② 分步推导：</b></p><ol class="explain-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`);
    } else {
      // 没写分步讲解的题不编造，明确告诉学生正在补
      parts.push('<p class="hint" style="margin-top:8px">② 分步讲解：这道题的详细分步讲解正在补，先看第①段的一句话结论。</p>');
    }
    if (!isCorrect) {
      if (q.type === 'choice' && myAnswer) {
        const myChoice = (q.choices || []).find((c) => c.key === myAnswer);
        const rightChoice = (q.choices || []).find((c) => c.key === q.answer);
        parts.push(`<p style="margin-top:8px"><b>③ 你错在哪：</b>你选了 ${esc(myAnswer)}${myChoice ? `「${esc(myChoice.text)}」` : ''}，正确答案是 ${esc(q.answer)}${rightChoice ? `「${esc(rightChoice.text)}」` : ''}。对照下面第④段，看看 ${esc(myAnswer)} 为什么不对。</p>`);
      } else if (myAnswer) {
        parts.push(`<p style="margin-top:8px"><b>③ 你错在哪：</b>你填的是 ${esc(myAnswer)}，正确答案是 ${esc(q.answer)}。第②段的第一步就是最容易算错的地方，对着算一遍。</p>`);
      }
    }
    if (q.type === 'choice' && Array.isArray(q.choices)) {
      const why = q.whyWrong || {};
      const items = (q.choices || [])
        .filter((c) => c.key !== q.answer)
        .map((c) => `<li><b>${esc(c.key)}「${esc(c.text)}」</b>：${why[c.key] ? esc(why[c.key]) : '为什么不对，这道题的辨析正在补——先记住它不是答案。'}</li>`)
        .join('');
      parts.push(`<p style="margin-top:8px"><b>④ 干扰项为什么不对：</b></p><ul class="explain-steps">${items}</ul>`);
    }
    parts.push('<p style="margin-top:8px"><b>⑤ 换个问法再测一题：</b>同一考点的变式题会出现在下一关或错题回炉里，换个问法做对了才算真懂。</p>');
    return readButton('read-explanation', READ_EXPLANATION) + parts.join('');
  }

  /** 错题还差几次消灭：连续答对 2 次移出，返回剩余次数 */
  function remainingToClear(questionId) {
    const w = (state.wrongBook || []).find((x) => x.questionId === questionId);
    if (!w) return 0;
    return Math.max(0, 2 - (w.streak || 0));
  }

  /** ---------- V2 问老师（V2.4：多轮讨论） ----------
   * 老师讲完会反问一句，学生要在下面回话，老师再接着讲。讨论记录按题存在
   * localStorage（zkq_teacher_thread_<questionId>），切题回来还在。
   * V2.4 顺手修了截图里的真 bug：原来成功分支从来没恢复按钮，问完一次按钮
   * 会一直卡在“老师正在想…”且点不了。 */
  function wireTeacher(btn, box, q, topic, myAnswer) {
    if (!btn || !box) return;
    // 这道题已有的讨论记录（没有就是 []）；首问成功后第一轮老师讲解就是 thread[0]
    let thread = readTeacherThread(localStorage, q.id);
    let sending = false;

    const noKeyHtml = `<p><b>问老师要先请家长设置一下：</b>家长在“我的 → 家长入口 → AI 老师设置”里选一个老师、粘贴 Key（只存在这台设备上，不会上传）。iPad 建议选“火山方舟 · 豆包”，国内直连，不用翻墙；Gemini 在 iPad 上直连不上。没有 Key 也能先看上面的静态解析。</p><p style="margin-top:6px">火山 Key：<a href="${TEACHER_ARK_KEY_URL}" target="_blank" rel="noopener noreferrer">${TEACHER_ARK_KEY_URL}</a>（控制台 → API Key 管理 → 创建；模型要在“开通管理”里开通 doubao-seed-1-6）</p><p style="margin-top:6px">Gemini Key：<a href="${TEACHER_KEY_URL}" target="_blank" rel="noopener noreferrer">${TEACHER_KEY_URL}</a></p>`;

    // V2：记一笔“问老师”使用次数，供家长看板统计（只记日期，不记内容；首问和追问都记）
    const countTeacherAsk = () => {
      state.teacherAsks = [...(state.teacherAsks || []), dayKey()].slice(-200);
      saveState(state);
    };

    const bubbleHtml = (m) => (m.role === 'teacher'
      ? `<div class="msg-teacher"><p><b>老师讲：</b></p><p style="white-space:pre-wrap">${esc(m.text)}</p></div>`
      : `<div class="msg-student"><p><b>你说：</b></p><p style="white-space:pre-wrap">${esc(m.text)}</p></div>`);

    // 画出讨论区：一来一回的消息 + 输入框 + “告诉老师”发送键
    const showDiscussion = (cachedNote = '') => {
      box.style.display = 'block';
      box.innerHTML = `
        <div class="teacher-thread" id="teacher-thread">${thread.map(bubbleHtml).join('')}</div>
        ${cachedNote ? `<p class="hint" style="margin-top:6px">${cachedNote}</p>` : ''}
        <div class="btn-row" style="margin-top:10px">
          <input class="answer-input" id="teacher-input" placeholder="想一想，告诉老师…" style="flex:2" />
          <button class="btn btn-sm btn-primary" id="teacher-send">告诉老师</button>
        </div>`;
      wireSend();
    };

    // 讨论区里的发送逻辑（只在讨论区画出来之后接线）
    const wireSend = () => {
      const input = box.querySelector('#teacher-input');
      const sendBtn = box.querySelector('#teacher-send');
      const threadEl = box.querySelector('#teacher-thread');
      if (!input || !sendBtn || !threadEl) return;
      const send = async () => {
        const text = input.value.trim();
        if (!text || sending) return;
        sending = true;
        input.disabled = true;
        sendBtn.disabled = true;
        const thinking = document.createElement('p');
        thinking.className = 'hint';
        thinking.textContent = '老师正在想…（最多等 1 分钟）';
        threadEl.appendChild(thinking);
        const nextThread = [...thread, { role: 'user', text }];
        try {
          const { text: reply } = await askTeacherFollowUp({
            question: q, topicName: topic.name, myAnswer,
            hintsShown: hintShown.get(q.id) || 0,
            thread: nextThread, storage: localStorage,
            timeoutMs: TEACHER_ASK_TIMEOUT_MS,
          });
          countTeacherAsk();
          thread = [...nextThread, { role: 'teacher', text: reply }];
          writeTeacherThread(localStorage, q.id, thread);
          thinking.remove();
          threadEl.insertAdjacentHTML('beforeend', bubbleHtml({ role: 'user', text }) + bubbleHtml({ role: 'teacher', text: reply }));
          input.value = '';
        } catch (e) {
          thinking.remove();
          const reason = teacherTestMessage({ ok: false, provider: getTeacherProvider(localStorage), code: classifyTeacherTestError(e) });
          threadEl.insertAdjacentHTML('beforeend', `<p class="hint">老师现在没空：${esc(reason)}这句话没发出去，改改再点一次“告诉老师”。</p>`);
          // 失败不存 thread，输入框留着原话，学生改改再发
        } finally {
          sending = false;
          input.disabled = false;
          sendBtn.disabled = false;
          input.focus();
        }
      };
      sendBtn.onclick = send;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    };

    // 首问：没问过就调 askTeacher（有缓存直接读缓存，不花钱）
    const askFirst = async () => {
      const shown = hintShown.get(q.id) || 0;
      const cached = readTeacherCache(localStorage, q.id);
      if (!hasAnyTeacherKey(localStorage) && !cached) {
        box.style.display = 'block';
        box.innerHTML = noKeyHtml;
        return;
      }
      btn.disabled = true;
      btn.textContent = '老师正在想…';
      box.style.display = 'block';
      box.innerHTML = '<p class="hint">老师正在想…（最多等 1 分钟）</p>';
      try {
        const { text, cached: wasCached } = await askTeacher({
          question: q, topicName: topic.name, myAnswer, hintsShown: shown, storage: localStorage,
          timeoutMs: TEACHER_ASK_TIMEOUT_MS,
        });
        countTeacherAsk();
        thread = [{ role: 'teacher', text }];
        writeTeacherThread(localStorage, q.id, thread);
        showDiscussion(wasCached ? '这段讲解是上次问过的缓存，没再花钱。' : '');
        // V2.4：成功后按钮必须恢复——之前成功分支漏了恢复，按钮会一直卡在“老师正在想…”
        btn.disabled = false;
        btn.textContent = '换个问法再问一次';
      } catch (e) {
        const reason = teacherTestMessage({ ok: false, provider: getTeacherProvider(localStorage), code: classifyTeacherTestError(e) });
        box.innerHTML = `<p>老师现在没空：${esc(reason)}</p><p class="hint">先看上面的静态解析，晚点再点一次。</p>`;
        btn.disabled = false;
        btn.textContent = '问老师，还是不懂';
      }
    };

    // 已有讨论记录：切题回来直接恢复，按钮变成“换个问法再问一次”
    if (thread.length > 0) {
      showDiscussion();
      btn.disabled = false;
      btn.textContent = '换个问法再问一次';
    }

    btn.onclick = async () => {
      // 已有讨论：点“换个问法再问一次”——先 confirm 再清记录、清缓存，重新问一遍
      if (thread.length > 0) {
        // 先守门：没 Key 又没缓存时不清空讨论记录，直接提示去设置
        if (!hasTeacherKey(localStorage) && !readTeacherCache(localStorage, q.id)) {
          box.style.display = 'block';
          box.innerHTML = noKeyHtml;
          return;
        }
        if (!confirm('换个问法会清空这次的讨论记录，重新问老师一遍。确定吗？')) return;
        clearTeacherThread(localStorage, q.id);
        clearTeacherCache(localStorage, q.id);
        thread = [];
      }
      await askFirst();
    };
  }

  function showResult(step, q, topic, isCorrect, myAnswer = '', opts = {}) {
    // V2.1 回看模式：只展示当时的作答和讲解，不记分、不记错题、不插补救题。
    const reviewOnly = !!opts.reviewOnly;
    // V2.1：把这次作答存到 step 上，点“上一题”回来靠它还原；回看时不重存。
    if (!reviewOnly) step.review = { isCorrect, myAnswer };
    const fb = root.querySelector('#feedback');
    const area = root.querySelector('#answer-area');
    const wireExplanationReading = () => wireReading(fb.querySelector('#read-explanation'), READ_EXPLANATION,
      () => buildSpeakPlan(q, topic, 0, { isCorrect, myAnswer }));
    // 锁住作答区：正确答案标绿打✓，自己选错的标红打✕
    // （旧版只标绿，学生回头看不出自己错在哪；.choice.wrong 样式早已存在，只是一直没用上）
    area.querySelectorAll('button').forEach((b) => {
      b.disabled = true;
      const keyEl = b.querySelector('.key');
      if (b.dataset.key && b.dataset.key === q.answer) {
        b.classList.add('correct');
        if (keyEl) keyEl.textContent = '✓';
      } else if (!isCorrect && b.dataset.key && b.dataset.key === myAnswer) {
        b.classList.add('wrong');
        if (keyEl) keyEl.textContent = '✕';
      }
    });
    area.querySelectorAll('.answer-input').forEach((i) => { i.disabled = true; });

    // V2.1：回看守卫——同一道题只记一次分。markAnsweredOnce 第一次返回 true，
    // 回看时返回 false，直接跳过记分/记错题/刷新顶栏，answered、correct 都不动。
    if (!reviewOnly && markAnsweredOnce(answeredIds, q.id)) {
      answered += 1;
      if (isCorrect) correct += 1;
      // V2：看过提示就不是首答；变式题（variantOf）答对了要算到原错题头上
      const firstTry = (hintShown.get(q.id) || 0) === 0 && !step.confirm && step.origin !== 'backtrack';
      const recordQ = q.variantOf ? { ...q, id: q.variantOf } : q;
      recordAnswer(state, { subject: session.subject, question: recordQ, correct: isCorrect, firstTry, myAnswer });
      saveState(state);
      // V2：顶栏积分/天数和总结页必须同一来源，答完一题就刷新顶栏
      app.renderTopbar();
    }

    if (isCorrect) {
      if (!reviewOnly && step.confirm) {
        markShaky(state, q.topicId);
        saveState(state);
      }
      fb.innerHTML = `
        <div class="feedback">
          <h3>${PRAISE[Math.floor(Math.random() * PRAISE.length)]}</h3>
          ${explanationHtml(q, topic, myAnswer, true)}
          <div class="teacher-box" id="teacher-box" style="display:none"></div>
          <div class="btn-row">
            ${prevBtnHtml()}
            <button class="btn btn-primary" id="next">下一题</button>
            <button class="btn btn-sm btn-ghost" id="ask-teacher">问老师，还是不懂</button>
          </div>
        </div>`;
      fb.querySelector('#next').onclick = () => { if (!reviewOnly && step.origin === 'backtrack') backtrackCount += 1; cursor += 1; paint(); };
      wireExplanationReading();
      wirePrev(fb);
      wireTeacher(fb.querySelector('#ask-teacher'), fb.querySelector('#teacher-box'), q, topic, myAnswer);
      vib(8);
      return;
    }

    // 答错：温和、不刺激，先记录再决定下一步
    // V2.1：回看时不重新算连错、不重新插确认题/回溯题，只展示当时的讲解。
    let insert = null;
    let tip = '先把它记下来，等会儿再看一遍。';
    if (!reviewOnly) {
      const count = (wrongByTopic.get(q.topicId) || 0) + 1;
      wrongByTopic.set(q.topicId, count);
      if (count === 1) {
        const confirm = pickConfirmQuestion({
          topicId: q.topicId,
          questionsByTopic,
          excludeIds: [...answeredIds, q.id, ...steps.filter((s) => s.q).map((s) => s.q.id)],
          groups,
          blockedIds: blockedFor(q.id),
        });
        if (confirm) {
          insert = { kind: 'q', q: confirm, confirm: true };
          tip = '我们换一道同一考点的基础题，确认一下是"手滑"还是"真没懂"。';
        }
      }
      if (count >= 2 && count % 2 === 0 && data) {
        const diag = diagnose({
          topicId: q.topicId,
          deps: data.deps,
          questionsByTopic,
          topicById: data.topicById,
          groups,
          blockedIds: blockedFor(null),
        });
        if (diag) {
          insert = { kind: 'backtrack', payload: diag };
          tip = '发现前置小卡点。退一步，先把下面这块补掉，再回来秒杀它。';
        }
      }
      if (insert) steps.splice(cursor + 1, 0, insert);
    }

    // V2：同考点变式题按钮（答错当场就能换个问法再试一次）；实验室只在
    // labForTopic 有把握时才出现，没有合适演示就干脆不显示（不要推错实验）
    const variant = pickVariantQuestion({
      topicId: q.topicId,
      questionsByTopic,
      excludeIds: [q.id, ...answeredIds, ...steps.filter((s) => s.q).map((s) => s.q.id)],
      groups,
      blockedIds: blockedFor(q.id),
    });
    const remain = remainingToClear(q.variantOf || q.id);
    const lab = labForTopic(topic, session.subject);
    fb.innerHTML = `
      <div class="feedback warn">
        <h3>这题先记下来，不算亏</h3>
        <p>${esc(tip)}</p>
        ${remain > 0 ? `<p style="margin-top:8px">这道错题还要连续答对 <b>${remain} 次</b>才能从错题本消灭（变式题做对了也算）。</p>` : ''}
        <div style="margin-top:8px">${explanationHtml(q, topic, myAnswer, false)}</div>
        <div class="teacher-box" id="teacher-box" style="display:none"></div>
        <div class="btn-row">
          ${prevBtnHtml()}
          <button class="btn btn-warm" id="next">我记住了，下一题</button>
          ${variant ? `<button class="btn" id="variant">来一道变式题</button>` : ''}
          <button class="btn btn-sm btn-ghost" id="ask-teacher">问老师，还是不懂</button>
          ${lab ? `<button class="btn" id="lab">动手看演示</button>` : ''}
        </div>
      </div>`;
    fb.querySelector('#next').onclick = () => { cursor += 1; paint(); };
    wireExplanationReading();
    wirePrev(fb);
    if (variant) {
      fb.querySelector('#variant').onclick = () => {
        steps.splice(cursor + 1, 0, { kind: 'q', q: { ...variant, variantOf: q.variantOf || q.id } });
        cursor += 1;
        paint();
      };
    }
    wireTeacher(fb.querySelector('#ask-teacher'), fb.querySelector('#teacher-box'), q, topic, myAnswer);
    if (lab) fb.querySelector('#lab').onclick = () => openLab(lab, topic);
    vib([10, 40, 10]);
    fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /** ---------- 回溯面板 ---------- */
  function paintBacktrack(step) {
    const { payload } = step;
    const names = payload.path.map((id) => topicOf({ topicId: id }).name || id);
    root.innerHTML = `
      ${headerHtml('诊断回溯 · 找到真正卡住的地方')}
      <section class="card">
        <h2 style="font-size:19px;margin-bottom:6px">不是这题太难，是下面这块松了</h2>
        <p class="hint">往下走的顺序：</p>
        <div class="chain">
          ${names.map((n, i) => `${i ? '<span class="chain-arrow">←</span>' : ''}<span class="chain-node ${i === names.length - 1 ? 'root' : ''}">${esc(n)}</span>`).join('')}
        </div>
        ${payload.flashcard ? `
          <div class="card" style="box-shadow:none;background:#F8FAFC">
            <div class="q-topic">补学第 1 步 · 概念闪卡</div>
            <p style="font-weight:600;margin:6px 0">${esc(payload.flashcard.front)}</p>
            <p class="hint">${esc(payload.flashcard.back)}</p>
          </div>` : ''}
        <p style="margin-top:14px">第 2 步：做 ${payload.questions.length} 道最基础的变式题。第 3 步：回到刚才那关重测。</p>
        <div class="btn-row" style="margin-top:16px">
          ${prevBtnHtml()}
          <button class="btn btn-primary" id="go">开始补 ${payload.questions.length} 题（约 3 分钟）</button>
        </div>
      </section>`;
    root.querySelector('#quit').onclick = quit;
    wirePrev(root);
    root.querySelector('#go').onclick = () => {
      const qs = payload.questions.map((q) => ({ ...q }));
      steps.splice(cursor + 1, 0, ...qs.map((q) => ({ kind: 'q', q, origin: 'backtrack' })));
      steps.splice(cursor, 1);
      paint();
    };
  }

  /** ---------- 实验室跳出 ---------- */
  function openLab(lab, topic) {
    const dlg = openSheet(`
      <h2>${esc(lab.title)}</h2>
      <div class="lab-task">观察任务：${esc(lab.task)}</div>
      <p class="hint" style="margin-top:12px">实验会在新标签页打开，回来看完点下面的按钮就行。</p>
      <div class="btn-row" style="margin-top:16px">
        <a class="btn btn-primary" href="${lab.url}" target="_blank" rel="noopener noreferrer" id="open-lab">打开实验</a>
      </div>
      <div class="btn-row" style="margin-top:10px">
        <button class="btn" id="confirm-lab">我看懂了，测 1 题</button>
      </div>
    `);
    dlg.querySelector('#open-lab').onclick = () => {
      const today = dayKey();
      state.labBonus ||= {};
      if (state.labBonus[lab.id] !== today) {
        state.labBonus[lab.id] = today;
        state.points += 5;
        saveState(state);
        toast('+5 分，看完回来测一题');
      }
    };
    dlg.querySelector('#confirm-lab').onclick = () => {
      closeSheet();
      const pool = (questionsByTopic.get(topic.id) || []).filter((q) => q.difficulty === 'basic');
      const q = pool.find((x) => !answeredIds.has(x.id)) || pool[0];
      if (!q) return toast('这一节暂时没有基础题');
      steps.splice(cursor + 1, 0, { kind: 'q', q, origin: 'backtrack' });
      toast('先把这一题做完，再继续');
    };
  }

  /** ---------- 结束 ---------- */
  function finish() {
    stopReading();
    if (finished) return;
    finished = true;
    stopTimer();
    flushMinutes();
    const minutes = Math.max(1, Math.round((Date.now() - session.startedAt) / 60000));
    let bonus = 0;
    if (!session.mini) {
      bonus = completeSession(state, {
        subject: session.subject,
        minutes,
        correct,
        total: answered,
        points: 10 + (backtrackCount ? 5 : 0),
      });
      saveState(state);
      // V2：总结页和顶栏同一来源；lastSession 带科目名，首页不再张冠李戴
      app.renderTopbar();
      app.lastSession = { subject: session.subject, subjectName: session.subjectName || '', correct, total: answered, minutes, bonus };
      app.session = null;
    } else {
      const cb = session.onDone;
      app.session = null;
      toast(`完成 1 题 · +${Math.max(1, correct)} 分`);
      // V2：实验室的测题做完回实验室页，不是首页
      if (cb) cb();
      else if (session.returnTo) app.go(session.returnTo);
      else app.go('home');
      return;
    }

    const rate = answered ? Math.round((correct / answered) * 100) : 0;
    root.innerHTML = `
      <section class="card hero">
        <span class="hero-subject">${esc(session.subjectName || '今日一关')} · 今日一关完成</span>
        <h1>${correct} / ${answered} 题</h1>
        <p class="meta">正确率 ${rate}% · 用时约 ${minutes} 分钟 · 积分 +${bonus}</p>
        <div class="grid-3" style="margin-top:22px">
          <div class="stat"><b>${state.streak.days}</b><span>连续天数</span></div>
          <div class="stat"><b>${state.points}</b><span>总积分</span></div>
          <div class="stat"><b>${(state.wrongBook || []).filter((w) => w.status !== 'cleared').length}</b><span>待消灭错题</span></div>
        </div>
        <button class="btn btn-primary" id="done" style="margin-top:20px">收下今天的打卡</button>
        <button class="btn btn-ghost" id="again" style="margin-top:8px;width:100%">再来一关</button>
      </section>
      <p class="hint" style="text-align:center;margin-top:16px">答错的题已经进错题本，明天热身会先抽它们。</p>
    `;
    root.querySelector('#done').onclick = () => app.go('home');
    root.querySelector('#again').onclick = () => app.startSession({});
  }

  function quit() {
    stopReading();
    if (answered > 0 && !confirm(`现在退出，今天做的 ${answered} 道题会保留并计入今日，但不算打卡。确定吗？`)) return;
    flushMinutes();
    stopTimer();
    app.session = null;
    app.go('home');
  }

  function vib(ms) {
    if (state.settings?.sound === false) return;
    vibrate(ms);
  }

  paint();
}

/* ---------- 草稿纸（V2：手机上也有） ----------
 * 旧版草稿纸只在 ≥768px 显示，手机上整个消失；只有“清空”，换题就丢。
 * V2：窄屏默认折叠、点开能画；加撤销、橡皮擦；按题保存到 localStorage，
 * 换题回来还能看到这道题的草稿；清空要二次确认。 */
function draftHtml() {
  return `
    <aside class="draft" id="draft-box">
      <div class="draft-head">
        <button class="btn btn-sm btn-ghost" id="draft-toggle">📝 草稿纸 ▸</button>
        <span class="draft-tools" id="draft-tools" style="display:none">
          <button class="btn btn-sm btn-ghost" id="draft-undo">撤销</button>
          <button class="btn btn-sm btn-ghost" id="draft-eraser">橡皮擦</button>
          <button class="btn btn-sm btn-ghost" id="clear-draft">清空</button>
        </span>
      </div>
      <canvas id="draft-canvas"></canvas>
    </aside>`;
}

function mountDraft(root, questionId) {
  const box = root.querySelector('#draft-box');
  const canvas = root.querySelector('#draft-canvas');
  if (!box || !canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const storeKey = `zkq_draft_${questionId}`;
  let sized = false;
  let retryQueued = false;
  let drawing = false;
  let last = null;
  let erasing = false;
  // 撤销栈：每次下笔前存一张快照，最多 20 张
  const undoStack = [];

  const snapshot = () => {
    try {
      undoStack.push(canvas.toDataURL());
      if (undoStack.length > 20) undoStack.shift();
    } catch { /* 画布存不下也不影响做题 */ }
  };
  const save = () => {
    try {
      localStorage.setItem(storeKey, canvas.toDataURL());
    } catch { /* 存不下也不影响做题 */ }
  };
  const restore = () => {
    let data = null;
    try {
      data = localStorage.getItem(storeKey);
    } catch { /* 读不到就当空白 */ }
    if (!data) return;
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, canvas.width / dpr, canvas.height / dpr);
    img.src = data;
  };
  // 只有画布可见时才能量尺寸；窄屏折叠时先不定尺寸，等点开再量
  const sizeCanvas = () => {
    if (sized) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      // V2.1：渲染瞬间量不到尺寸（布局还没落定）时，用 requestAnimationFrame
      // 等一帧再量一次、再恢复草稿；只重试一次，之后点开草稿纸或下笔时
      // sizeCanvas 会再试。重试期间不恢复，避免在 0 宽高画布上画坏草稿。
      if (!retryQueued) {
        retryQueued = true;
        requestAnimationFrame(() => {
          retryQueued = false;
          sizeCanvas();
        });
      }
      return;
    }
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    sized = true;
    restore();
  };
  const applyPen = () => {
    ctx.lineWidth = erasing ? 14 : 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = erasing ? '#FFFFFF' : '#334155';
  };
  applyPen();

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.onpointerdown = (e) => {
    sizeCanvas();
    snapshot();
    drawing = true;
    last = pos(e);
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last = p;
  };
  const endStroke = () => {
    if (!drawing) return;
    drawing = false;
    last = null;
    save();
  };
  canvas.onpointerup = endStroke;
  canvas.onpointercancel = endStroke;

  const toggle = root.querySelector('#draft-toggle');
  const tools = root.querySelector('#draft-tools');
  const syncToggle = () => {
    const open = box.classList.contains('open');
    toggle.textContent = open ? '📝 草稿纸 ▾' : '📝 草稿纸 ▸';
    tools.style.display = open ? '' : 'none';
    if (open) sizeCanvas();
  };
  toggle.onclick = () => {
    box.classList.toggle('open');
    syncToggle();
  };
  // 宽屏默认展开（CSS 也会强制显示画布），窄屏默认折叠
  if (window.matchMedia('(min-width: 768px)').matches) {
    box.classList.add('open');
  }
  syncToggle();

  const undoBtn = root.querySelector('#draft-undo');
  if (undoBtn) {
    undoBtn.onclick = () => {
      const prev = undoStack.pop();
      if (prev === undefined) return;
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width / dpr, canvas.height / dpr);
        save();
      };
      img.src = prev;
    };
  }
  const eraserBtn = root.querySelector('#draft-eraser');
  if (eraserBtn) {
    eraserBtn.onclick = () => {
      erasing = !erasing;
      applyPen();
      eraserBtn.textContent = erasing ? '橡皮擦（开）' : '橡皮擦';
    };
  }
  const clear = root.querySelector('#clear-draft');
  if (clear) {
    clear.onclick = () => {
      if (!confirm('确定清空这道题的草稿吗？清空后找不回来。')) return;
      snapshot();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      try {
        localStorage.removeItem(storeKey);
      } catch { /* 删不掉也不影响 */ }
    };
  }
}
