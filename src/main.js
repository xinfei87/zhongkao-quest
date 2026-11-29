import { loadIndex, loadSubject, loadQuestionGroups } from './data.js';
import { loadState, saveState } from './store/local.js';
import { buildSession, pickSubject, groupByTopic, rotateSubject } from './engine/scheduler.js';
import { pickVariantQuestion } from './engine/backtrack.js';
import { buildGroupsIndex, isHidden } from './engine/groups.js';
import { dayKey, toast } from './util.js';
import { renderHome } from './views/home.js';
import { renderChapters } from './views/chapters.js';
import { renderQuiz } from './views/quiz.js';
import { renderLabs } from './views/labs.js';
import { renderMe } from './views/me.js';
import { renderRewards } from './views/rewards.js';
import { renderParent } from './views/parent.js';
import { renderTeacher } from './views/teacher.js';
import { renderWords } from './views/words.js';
import { renderConcepts } from './views/concepts.js';
import { renderScience } from './views/science.js';
import { renderRecite } from './views/recite.js';
import { hasAnyTeacherKey, saveTeacherKey, isValidGateKey, gateKeySlot, saveArkKey, saveTeacherProvider } from './engine/teacher.js';
import { decodeTeacherShare } from './store/teacherShare.js';

const app = {
  state: loadState(),
  index: null,
  route: 'home',
  session: null,
  lastSession: null,
  ready: false,

  async init() {
    const view = document.getElementById('view');
    // V2.8 口令门（2026-11-29 飞哥定：谁有 Key 谁进）：本机没贴过 Key、且不是拿着
    // T7 分享码进来的老师，先贴 Key 再进站。已贴 Key（iPad、家长手机）直接进站，不拦孩子做题。
    if (!hasAnyTeacherKey(localStorage) && !this.teacherSnapshot) {
      this.renderLoginGate(view);
      return;
    }
    view.innerHTML = '<p class="hint" style="padding:40px 0;text-align:center">正在准备今天的关卡…</p>';
    try {
      this.index = await loadIndex();
    } catch (e) {
      view.innerHTML = `<div class="card"><h2>题库没加载出来</h2><p class="hint">${e.message}<br>请检查网络后刷新，或确认 data/ 目录已随站点一起发布。</p></div>`;
      return;
    }
    this.ready = true;
    window.addEventListener('hashchange', () => this.routeFromHash());
    this.bindShell();
    this.routeFromHash();
    this.registerSW();
  },

  /** V2.8 口令门（2026-11-29 飞哥定：谁有 Key 谁进）：
   * 门只剩一条路：粘贴自己的 Key（Gemini AQ. 开头或火山 ark- 开头），存进本机就进站。
   * 每个人用自己的 Key，记录也只存在自己设备上，不限人数。
   * 账号 test + 网站密码、共享 Key 包那套已拆掉（V2.5 的 siteauth.js 不再被引用）。
   * 老师不用贴 Key：门上点“我是老师”，粘贴家长给的 T7 分享码，直接进只读查看；
   * 码解开就把快照放进 app.teacherSnapshot，再走一次 init（这时要先加载题库），进老师页。 */
  renderLoginGate(view) {
    view.innerHTML = `
      <section class="card" style="max-width:420px;margin:40px auto;text-align:center">
        <h1 style="font-size:20px;margin-bottom:6px">每日一关 · 初三基础闯关</h1>
        <p class="hint">粘贴你自己的 Key 进入：Gemini Key（AQ. 开头）或火山 Key（ark- 开头）都行。Key 只存在这台设备上，不会上传；每个人用自己的 Key，记录也只存在自己设备上。</p>
        <input class="answer-input" id="site-key-input" type="password" placeholder="粘贴 Key" autocomplete="off" style="margin-top:16px;text-align:center" />
        <button class="btn btn-primary" id="site-key-save" style="margin-top:12px">保存 Key 并进入</button>
        <p class="hint" id="site-key-msg" style="margin-top:10px;min-height:18px"></p>
        <p class="hint" style="margin-top:14px"><a href="javascript:void(0)" id="site-teacher-link">我是老师？用分享码进，不用贴 Key</a></p>
        <div id="site-teacher" style="display:none;margin-top:10px">
          <textarea class="answer-input" id="site-teacher-code" rows="3" style="font-family:monospace;font-size:13px" placeholder="粘贴 T7- 开头的分享码"></textarea>
          <button class="btn" id="site-teacher-view" style="margin-top:10px">查看学生进度</button>
          <p class="hint" id="site-teacher-msg" style="margin-top:8px;min-height:18px"></p>
          <p class="hint">只读查看，不能改；也看不到家长 PIN 和 Key。分享码 7 天内有效，过期请家长重新生成。</p>
        </div>
      </section>`;
    const keyInput = view.querySelector('#site-key-input');
    const keySave = view.querySelector('#site-key-save');
    const keyMsg = view.querySelector('#site-key-msg');
    const saveKey = () => {
      const v = keyInput.value;
      if (!isValidGateKey(v)) {
        keyMsg.textContent = '这串不像 Key（Gemini 要以 AQ. 开头，火山要以 ark- 开头），请检查是不是复制全了';
        return;
      }
      if (gateKeySlot(v) === 'gemini') {
        saveTeacherKey(localStorage, v);
        saveTeacherProvider(localStorage, 'gemini');
      } else {
        saveArkKey(localStorage, v);
        saveTeacherProvider(localStorage, 'ark');
      }
      this.init();
    };
    keySave.onclick = saveKey;
    keyInput.onkeydown = (e) => { if (e.key === 'Enter') saveKey(); };
    keyInput.focus();
    // 老师只贴 T7 分享码，不用贴 Key：解开就把快照放进 app.teacherSnapshot，再走一次 init。
    const teacherLink = view.querySelector('#site-teacher-link');
    const teacherBox = view.querySelector('#site-teacher');
    const teacherCode = view.querySelector('#site-teacher-code');
    const teacherView = view.querySelector('#site-teacher-view');
    const teacherMsg = view.querySelector('#site-teacher-msg');
    teacherLink.onclick = () => { teacherBox.style.display = 'block'; teacherCode.focus(); };
    teacherView.onclick = async () => {
      const code = teacherCode.value;
      if (!code.trim()) { teacherMsg.textContent = '先粘贴分享码'; return; }
      try {
        const payload = await decodeTeacherShare(code);
        this.teacherSnapshot = payload;
        this.go('teacher');
        this.init();
      } catch (e) {
        teacherMsg.textContent = e?.message || '分享码不对';
      }
    };
  },

  bindShell() {
    const logo = document.querySelector('.brand');
    let timer;
    const start = () => { timer = setTimeout(() => { this.go('parent'); }, 700); };
    const stop = () => clearTimeout(timer);
    if (logo) {
      logo.addEventListener('pointerdown', start);
      logo.addEventListener('pointerup', stop);
      logo.addEventListener('pointerleave', stop);
    }
  },

  go(route) {
    location.hash = `#/${route}`;
  },

  routeFromHash() {
    const hash = location.hash.replace(/^#\/?/, '') || 'home';
    const [route] = hash.split('?');
    this.route = route;
    this.render();
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  },

  render() {
    const view = document.getElementById('view');
    const tab = document.getElementById('tabbar');
    const hasTab = ['home', 'labs', 'me'].includes(this.route);
    tab.hidden = !hasTab;
    tab.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.tab === this.route));
    this.renderTopbar();

    switch (this.route) {
      case 'chapters': renderChapters(this, view); break;
      case 'quiz': renderQuiz(this, view); break;
      case 'labs': renderLabs(this, view); break;
      case 'me': renderMe(this, view); break;
      case 'rewards': renderRewards(this, view); break;
      case 'parent': renderParent(this, view); break;
      // V2：老师只读查看（粘贴家长分享码，只能看不能改）
      case 'teacher': renderTeacher(this, view); break;
      // 单词先学：英语从零开始（摸底 → 每天 5 个新词 → 三方向考 → 间隔重复）
      case 'words': renderWords(this, view); break;
      // 概念先学：社会先学（一张卡 + 一道基础题考出来 → 间隔重复）
      case 'concepts': renderConcepts(this, view); break;
      // 科学先学：公式卡先选公式、再代入算数；概念卡一张卡 + 一道基础题考出来
      case 'science': renderScience(this, view); break;
      // 语文先学：古诗词默写（听一遍 → 填空过一遍 → 整首打字默写 → 逐字比对）
      case 'recite': renderRecite(this, view); break;
      default: renderHome(this, view);
    }
  },

  registerSW() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  },

  renderTopbar() {    const bar = document.getElementById('topbar');
    const s = this.state;
    const todayDone = s.today?.date === dayKey() && s.today.done;
    bar.innerHTML = `
      <div class="brand"><span class="brand-logo">关</span><span>每日一关</span></div>
      <div class="topbar-stats">
        <span class="chip">🔥 ${s.streak.days || 0} 天</span>
        <span class="chip">⭐ ${s.points || 0}</span>
        ${todayDone ? '<span class="chip" style="color:#059669">今日已打卡</span>' : ''}
      </div>`;
  },

  /** 开始今日一关 / 指定章节 */
  async startSession({ subjectId, chapter = null, size = null } = {}) {
    // V2：首页显示的科目和实际开的科目必须是同一个。旧版首页用 pickSubject 取
    // “今天这科”，开局却用 rotateSubject 先轮换到下一科——语文做完首页却显示
    // “数学 · 今天已完成”，就是这么错标的。现在开局也用 pickSubject，只在
    // 用户点“换一关”时才轮换。
    const subject = subjectId
      ? this.index.subjects.find((x) => x.id === subjectId)
      : pickSubject(this.index.subjects, this.state);
    if (!subject) return toast('还没有可练的科目');
    this.state.today = { date: dayKey(), subject: subject.id, done: false };
    saveState(this.state);
    toast('正在准备题目…');
    const [d, groupsRaw] = await Promise.all([loadSubject(subject.id), loadQuestionGroups()]);
    const groups = buildGroupsIndex(groupsRaw);
    const session = buildSession({
      subject: subject.id,
      topics: d.topics,
      questions: d.questions,
      state: this.state,
      chapter,
      size: size || this.state.profile.dailyQuestions || 4,
      groups,
    });
    if (!session.questions.length) return toast('这一章暂时没有可用的题');
    // V2：记下本关主攻年级和考点，首页显示“主攻七年级 · 某某考点”
    this.state.focus = { subject: subject.id, grade: session.focusGrade ?? null, topic: session.focusTopicName || '' };
    saveState(this.state);
    this.session = {
      ...session,
      title: chapter || '今日一关',
      subjectName: subject.name,
      color: subject.color,
      startedAt: Date.now(),
      mini: false,
      data: d,
      groups,
    };
    saveState(this.state);
    this.go('quiz');
  },

  /** 换一关 */
  switchSubject() {
    const next = rotateSubject(this.index.subjects, this.state);
    if (!next) return;
    saveState(this.state);
    toast(`换成${next.name}`);
    this.render();
  },

  /** 错题回炉 */
  async startWrongReview() {
    const pending = (this.state.wrongBook || []).filter((w) => w.status !== 'cleared');
    if (!pending.length) return toast('错题本已经清空了');
    const count = new Map();
    pending.forEach((w) => count.set(w.subject, (count.get(w.subject) || 0) + 1));
    const subjectId = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const [d, groupsRaw] = await Promise.all([loadSubject(subjectId), loadQuestionGroups()]);
    const groups = buildGroupsIndex(groupsRaw);
    const byTopic = groupByTopic(d.questions);
    // V2：回炉优先出同考点变式题（背住原题答案是过不了关的），变式题带 variantOf
    // 指向原错题，答对了算到原错题头上；没有变式题时才回落到原题。
    // 轮着显示：hidden 的原题直接跳过（不显示）；变式替原题再测，blocked 里
    // 是已选的变式，不含原题本身。
    const pickedIds = [];
    const questions = pending
      .filter((w) => w.subject === subjectId)
      .slice(0, 5)
      .map((w) => {
        const orig = d.questionsById.get(w.questionId);
        if (!orig || isHidden(w.questionId, groups)) return null;
        const variant = pickVariantQuestion({
          topicId: w.topicId,
          questionsByTopic: byTopic,
          excludeIds: [w.questionId, ...pickedIds],
          groups,
          blockedIds: pickedIds,
        });
        const q = variant ? { ...variant, variantOf: w.questionId } : orig;
        pickedIds.push(q.id);
        return q;
      })
      .filter(Boolean);
    if (!questions.length) return toast('错题对应的题目没找到');
    const subject = this.index.subjects.find((s) => s.id === subjectId);
    this.session = {
      subject: subjectId,
      subjectName: subject.name,
      color: subject.color,
      title: '错题回炉',
      chapter: '',
      questions,
      flashcards: [],
      estimatedMinutes: questions.length * 2,
      startedAt: Date.now(),
      mini: false,
      data: d,
      groups,
    };
    this.go('quiz');
  },

  /** 小测：实验室「看完测一题」、回溯补题 */
  startMiniQuiz({ questions, title, data = null, onDone, returnTo = null }) {
    this.session = {
      questions,
      flashcards: [],
      title,
      mini: true,
      data,
      startedAt: Date.now(),
      onDone,
      // V2：测完回哪里（实验室的测题回 #/labs，不填默认回首页）
      returnTo,
    };
    this.go('quiz');
  },
};

window.app = app;
app.init();
