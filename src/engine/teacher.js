/**
 * 在线“问老师”（V2，AI 讲解兜底）。两个提供商：
 * - Gemini（谷歌）：免费 Key，但 iPad 在国内直连不上 generativelanguage.googleapis.com；
 * - 火山方舟 · 豆包（2026-11-29 起默认推荐）：国内直连，OpenAI 兼容接口，
 *   模型 doubao-seed-1-6-251015，Key 在方舟控制台“API Key 管理”里建，
 *   模型要先在“开通管理”里开通，没开通会报 ModelNotOpen（HTTP 400）。
 *
 * 安全红线（绝对不要碰）：
 * - 任何 API Key 都不许写进仓库、代码、提交历史。Key 只能由家长在家长入口手动粘贴，
 *   只保存在本机浏览器的 localStorage（键名见下），永不上传、不进 git、不进同步口令码。
 * - 请求只发给 Google Gemini 或火山方舟官方接口，只传：题目、选项、学生选的答案、正确答案、
 *   已看过的提示级数、本题一句话解析。不传姓名、学校、设备信息等任何个人信息。
 * - 没填 Key、调用失败、超时、429 时，一律回落到静态解析，页面绝不卡死。
 * - 同一题的 AI 讲解做 localStorage 缓存（key 含 questionId），第二次直接读缓存，不重复花钱。
 */
export const TEACHER_KEY_LS = 'zkq_teacher_key';
export const TEACHER_MODEL_LS = 'zkq_teacher_model';
export const TEACHER_CACHE_PREFIX = 'zkq_teacher_';
// 提供商：'gemini'（默认，老用户不动）或 'ark'（火山方舟 · 豆包）
export const TEACHER_PROVIDER_LS = 'zkq_teacher_provider';
export const TEACHER_ARK_KEY_LS = 'zkq_teacher_ark_key';
export const TEACHER_ARK_MODEL_LS = 'zkq_teacher_ark_model';
/** 火山老师默认模型：Seed 2.1 Pro——豆包最准的一档，讲题、改作文都用它。
 * 飞哥 2026-11-29 定：省钱不是目的，提效才是目的。一道题约 ¥0.02，
 * 一天 20 次约 ¥0.4，一个月约 ¥12；免费额度还够用很久（见轮换链）。
 * 作文批改（第二批）同样走这条链；语音（第二批）用 doubao-tts。
 * 价格以方舟控制台为准。 */
export const TEACHER_ARK_DEFAULT_MODEL = 'doubao-seed-2.1-pro';
/** 火山精选模型（飞哥 2026-11-29 已全部开通，各有 50 万 token 免费额度，
 * Evolving 有 550 万；2.0-mini 只剩 11.4 万、已不用）。
 * 既是家长入口下拉框的选项，也是轮换链的顺序：主模型额度用完/限流/挂了，
 * 自动按这个顺序换下一个，家长不用管。模型名以控制台“开通管理”里显示的为准；
 * 某个名字调不通会报 404，链会自动跳过它。 */
export const TEACHER_ARK_MODELS = [
  { id: 'doubao-seed-2.1-pro', label: 'Seed 2.1 Pro（默认：最准，讲题/改作文）' },
  { id: 'doubao-seed-evolving', label: 'Seed Evolving（最新旗舰，免费额度最多）' },
  { id: 'doubao-seed-2.1-turbo', label: 'Seed 2.1 Turbo（又快又准）' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro（数学推理强）' },
  { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro（中文强）' },
  { id: 'doubao-seed-2.0-pro', label: 'Seed 2.0 Pro（旗舰备选）' },
  { id: 'doubao-seed-2.1-lite', label: 'Seed 2.1 Lite（快，讲基础题够用）' },
  { id: 'doubao-seed-2.0-lite', label: 'Seed 2.0 Lite（均衡备选）' },
  { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash（快）' },
  { id: 'glm-5.3-flash', label: 'GLM 5.3 Flash（快）' },
];
/** 轮换链最多试几个模型（首选 + 5 个备选），再多孩子等太久 */
export const TEACHER_ARK_CHAIN_MAX = 6;
/** 轮换链：首选放最前，后面按精选列表顺序补齐、去重。 */
export function buildArkModelChain(primary) {
  const list = [];
  const push = (id) => { if (id && !list.includes(id) && list.length < TEACHER_ARK_CHAIN_MAX) list.push(id); };
  push(primary);
  for (const m of TEACHER_ARK_MODELS) push(m.id);
  return list;
}
export const TEACHER_ARK_ENDPOINT = 'https://ark.cn-beijing.volces.com/api/v3/chat/completions';
export const TEACHER_ARK_KEY_URL = 'https://console.volcengine.com/ark';
// V2.3：默认模型改成 gemini-3.5-flash-lite。2026-11-27 实测：老 Key 调
// gemini-2.5-flash-lite 直接 404（“no longer available to new users”，官方让改
// 用 gemini-3.5-flash-lite），站里每次问老师都先白白撞一次 404 再回落，既慢又
// 费一次请求；3.5-flash-lite 实测 1.1 秒出答案，flash-lite-latest 1.2 秒。
// 不要用 gemini-2.5-flash（已下线）和 gemini-4-hydrogen（免费层 28-94 秒才回一句，太慢）。
export const TEACHER_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// 默认模型 404 时的回落模型（同在实测的模型列表里）
export const TEACHER_FALLBACK_MODEL = 'gemini-flash-lite-latest';
export const TEACHER_KEY_URL = 'https://aistudio.google.com/apikey';

/** 系统提示词（锁死）：初三能听懂的大白话，一次只讲一步，先反问再讲，不直接甩答案 */
export const TEACHER_SYSTEM_PROMPT = [
  '你是一位耐心细致的初中老师，正在给一个初三学生讲一道他刚做错的中考基础题。',
  '规则：1）只用初三学生能听懂的大白话，不要用术语堆砌；',
  '2）一次只讲一步，每段不超过 150 字；',
  '3）先反问一句“你觉得第一步该先看什么”，等学生想一想再讲，不要一上来就把完整答案甩出来；',
  '4）先讲他选错的那一步错在哪，再讲正确的做法；',
  '5）最后留一道同考点的变式小问让他自己试，不要直接给变式题的答案。',
].join('\n');

/** 本机有没有存 Key（只做有无判断，绝不把 Key 值打出来） */
export function hasTeacherKey(storage) {
  try {
    return Boolean(storage?.getItem?.(TEACHER_KEY_LS)?.trim());
  } catch {
    return false;
  }
}

/** Key 看起来像 Gemini Key：去空格后以 AQ. 开头、长度大于 20。
 * 口令门认两种 Key，用 isValidGateKey（见下）；这里只做 Gemini 那一半的格式检查。
 * 注意：这只是格式检查，不是联网验证——贴错 Key 进站后问老师会报 NO_KEY/HTTP_401。 */
export function isValidTeacherKey(key) {
  const k = typeof key === 'string' ? key.trim() : '';
  return k.startsWith('AQ.') && k.length > 20;
}

/** 火山 Key：方舟 API Key 是 UUID 样子；只做长度检查，真正校验靠调接口 */
export function isValidArkKey(key) {
  const k = typeof key === 'string' ? key.trim() : '';
  return k.length >= 20;
}

/**
 * 口令门“重新贴 Key”认的 Key：Gemini（AQ. 开头）或火山方舟（ark- 开头的新格式、
 * 或纯 UUID 的老格式）。只做格式检查，不联网验证——进站后问老师能不能用，
 * 看家长入口里选的是哪个提供商、各贴各的 Key。
 * 背景：2026-11-29 晚飞哥在手机上贴了火山 ark- Key，门只认 AQ. 格式，把他挡在外面。
 */
export function isValidGateKey(key) {
  const k = typeof key === 'string' ? key.trim() : '';
  if (isValidTeacherKey(k)) return true;
  if (k.startsWith('ark-') && k.length > 20) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return true;
  return false;
}

/** 按 Key 的样子决定存哪个槽：AQ. 存 Gemini 槽，ark- 或 UUID 存火山槽。 */
export function gateKeySlot(key) {
  const k = typeof key === 'string' ? key.trim() : '';
  return isValidTeacherKey(k) ? 'gemini' : 'ark';
}

/** 只给家长看 Key 的末 4 位（**** + 后 4 位），完整 Key 永远不显示 */
export function getTeacherKeySuffix(storage) {
  try {
    const k = storage?.getItem?.(TEACHER_KEY_LS)?.trim() || '';
    return k ? `****${k.slice(-4)}` : '';
  } catch {
    return '';
  }
}

export function getTeacherModel(storage) {
  try {
    return storage?.getItem?.(TEACHER_MODEL_LS)?.trim() || TEACHER_DEFAULT_MODEL;
  } catch {
    return TEACHER_DEFAULT_MODEL;
  }
}

/** 当前老师走哪个提供商：'gemini' 或 'ark'；没设置过默认 gemini（老用户不动） */
export function getTeacherProvider(storage) {
  try {
    return storage?.getItem?.(TEACHER_PROVIDER_LS)?.trim() === 'ark' ? 'ark' : 'gemini';
  } catch {
    return 'gemini';
  }
}

export function saveTeacherProvider(storage, provider) {
  try {
    storage?.setItem?.(TEACHER_PROVIDER_LS, provider === 'ark' ? 'ark' : 'gemini');
  } catch { /* 浏览器不让存就当没改，不报错 */ }
}

/** 本机有没有存火山 Key（只做有无判断，绝不把 Key 值打出来） */
export function hasArkKey(storage) {
  try {
    return Boolean(storage?.getItem?.(TEACHER_ARK_KEY_LS)?.trim());
  } catch {
    return false;
  }
}

/** 两个提供商任一有 Key 就算有老师可用（做题页没 Key 提示、进站口令门共用） */
export function hasAnyTeacherKey(storage) {
  return hasTeacherKey(storage) || hasArkKey(storage);
}

/** 只给家长看火山 Key 的末 4 位（**** + 后 4 位），完整 Key 永远不显示 */
export function getArkKeySuffix(storage) {
  try {
    const k = storage?.getItem?.(TEACHER_ARK_KEY_LS)?.trim() || '';
    return k ? `****${k.slice(-4)}` : '';
  } catch {
    return '';
  }
}

export function getArkModel(storage) {
  try {
    return storage?.getItem?.(TEACHER_ARK_MODEL_LS)?.trim() || TEACHER_ARK_DEFAULT_MODEL;
  } catch {
    return TEACHER_ARK_DEFAULT_MODEL;
  }
}

export function saveArkKey(storage, key) {
  try {
    if (!key?.trim()) storage?.removeItem?.(TEACHER_ARK_KEY_LS);
    else storage?.setItem?.(TEACHER_ARK_KEY_LS, key.trim());
  } catch { /* 浏览器不让存就当没填，不报错 */ }
}

export function saveArkModel(storage, model) {
  try {
    if (!model?.trim()) storage?.removeItem?.(TEACHER_ARK_MODEL_LS);
    else storage?.setItem?.(TEACHER_ARK_MODEL_LS, model.trim());
  } catch { /* 同上 */ }
}

export function saveTeacherKey(storage, key) {
  try {
    if (!key?.trim()) storage?.removeItem?.(TEACHER_KEY_LS);
    else storage?.setItem?.(TEACHER_KEY_LS, key.trim());
  } catch { /* 浏览器不让存就当没填，不报错 */ }
}

export function saveTeacherModel(storage, model) {
  try {
    if (!model?.trim()) storage?.removeItem?.(TEACHER_MODEL_LS);
    else storage?.setItem?.(TEACHER_MODEL_LS, model.trim());
  } catch { /* 同上 */ }
}

/** 拼给 AI 的用户消息（纯函数，便于测试；只含题目相关内容） */
export function buildTeacherUserText({ question, topicName, myAnswer, hintsShown = 0 }) {
  const q = question || {};
  const lines = [
    `题目（${topicName || '中考基础题'}）：${q.prompt || ''}`,
  ];
  if (Array.isArray(q.choices) && q.choices.length) {
    lines.push(`选项：${q.choices.map((c) => `${c.key}. ${c.text}`).join('；')}`);
  }
  if (myAnswer !== undefined && myAnswer !== null && myAnswer !== '') {
    lines.push(`学生选的答案：${myAnswer}`);
  }
  lines.push(`正确答案：${q.answer || ''}`);
  if (q.explanation) lines.push(`本题一句话解析：${q.explanation}`);
  lines.push(`学生已经看过的提示级数：${hintsShown} 级（共 3 级），看了还是不懂。`);
  lines.push('请按系统提示词讲这道题。');
  return lines.join('\n');
}

function cacheKey(questionId) {
  return `${TEACHER_CACHE_PREFIX}${questionId}`;
}

/** V2.4：清掉一道题的首问缓存（“换个问法再问一次”时用，逼它重新问） */
export function clearTeacherCache(storage, questionId) {
  try { storage?.removeItem?.(cacheKey(questionId)); } catch { /* 不报错 */ }
}

export function readTeacherCache(storage, questionId) {
  try {
    const raw = storage?.getItem?.(cacheKey(questionId));
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return typeof obj?.text === 'string' && obj.text ? obj.text : null;
  } catch {
    return null;
  }
}

function writeTeacherCache(storage, questionId, text) {
  try {
    storage?.setItem?.(cacheKey(questionId), JSON.stringify({ text, at: Date.now() }));
  } catch { /* 缓存写不进也不影响做题 */ }
}

/**
 * 问老师一次。返回 { text, cached }；失败时抛错，调用方必须 catch 后回落到静态解析。
 * 提供商按本机设置走：gemini 调 Google，ark 调火山方舟（豆包）。
 * @param {object} p.question 题目；p.topicName 考点名；p.myAnswer 学生答案
 * @param {number} p.hintsShown 已看提示级数；p.storage localStorage；p.fetchImpl fetch（测试可注入）
 * @param {number} [p.timeoutMs=20000] 超时 20 秒即放弃
 * @param {boolean} [p.force=false] 为 true 时跳过缓存直接重新问（“换个问法再问一次”）
 */
export async function askTeacher({
  question, topicName, myAnswer, hintsShown = 0,
  storage, fetchImpl = fetch, timeoutMs = 20000, force = false,
} = {}) {
  if (!question?.id) throw new Error('题目不完整，问不了老师');
  if (!force) {
    const cached = readTeacherCache(storage, question.id);
    if (cached) return { text: cached, cached: true };
  }

  const provider = getTeacherProvider(storage);
  let text;
  if (provider === 'ark') {
    text = await callArkApi({
      key: requireArkKey(storage),
      models: buildArkModelChain(getArkModel(storage)),
      messages: buildArkMessages({ question, topicName, myAnswer, hintsShown }),
      fetchImpl, timeoutMs,
    });
  } else {
    text = await callGeminiApi({
      key: requireTeacherKey(storage),
      model: getTeacherModel(storage),
      systemText: TEACHER_SYSTEM_PROMPT,
      contents: [{ role: 'user', parts: [{ text: buildTeacherUserText({ question, topicName, myAnswer, hintsShown }) }] }],
      fetchImpl, timeoutMs,
    });
  }
  writeTeacherCache(storage, question.id, text);
  return { text, cached: false };
}

/** 取 Key，没有就抛 NO_KEY（调用方据此提示去家长入口设置） */
function requireTeacherKey(storage) {
  const key = storage?.getItem?.(TEACHER_KEY_LS)?.trim();
  if (!key) throw new Error('NO_KEY');
  return key;
}

/** 取火山 Key，没有就抛 NO_KEY（调用方据此提示去家长入口设置） */
function requireArkKey(storage) {
  const key = storage?.getItem?.(TEACHER_ARK_KEY_LS)?.trim();
  if (!key) throw new Error('NO_KEY');
  return key;
}

/**
 * 调一次 Gemini generateContent（首问和追问共用）。
 * 先调指定模型；404（模型下线/改名）时改调回落模型再试一次，其他错误不重试。
 * 超时、429、空回复都抛错，调用方 catch 后回落到静态解析，页面绝不卡死。
 */
async function callGeminiApi({ key, model, systemText, contents, fetchImpl = fetch, timeoutMs = 20000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const callOnce = async (m) => fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents,
        generationConfig: { maxOutputTokens: 800, temperature: 0.3 },
      }),
      signal: ctrl.signal,
    },
  );
  try {
    let res = await callOnce(model);
    if (res.status === 404 && model !== TEACHER_FALLBACK_MODEL) {
      res = await callOnce(TEACHER_FALLBACK_MODEL);
    }
    if (!res.ok) {
      if (res.status === 429) throw new Error('RATE_LIMIT');
      throw new Error(`HTTP_${res.status}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    if (!text) throw new Error('EMPTY');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 调火山方舟 chat completions（OpenAI 兼容接口，首问和追问共用）。
 * 鉴权是 Authorization: Bearer <Ark API Key>；模型按轮换链顺序试：
 * 某个模型报 400（没开通/额度用完/名字不对）、402（余额不足）、404（模型不存在）、
 * 429（限流）、5xx（服务端问题）时，自动换下一个模型再试；401（Key 错了）直接抛，
 * 换模型也没用。网络不通/超时也直接抛——换模型到不了同一个地址，不让孩子干等。
 * 链试完都没成，抛最后一个错误，调用方 catch 后回落到静态解析，页面绝不卡死。
 */
async function callArkApi({ key, model, models, messages, fetchImpl = fetch, timeoutMs = 20000, onModel } = {}) {
  // models 已是排好的轮换链（askTeacher 传进来），直接用；没传才按 model 现排一条。
  const chain = Array.isArray(models) && models.length
    ? models.slice(0, TEACHER_ARK_CHAIN_MAX)
    : buildArkModelChain(model);
  const RETRYABLE = [400, 402, 404, 429, 500, 502, 503];
  let lastError = null;
  for (const m of chain) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(TEACHER_ARK_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        // 首答按“一次只讲一步”来写，600 字以内足够；上限收短一点，回得也快一点
        body: JSON.stringify({ model: m, messages, max_tokens: 600, temperature: 0.3 }),
        signal: ctrl.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (text) { onModel?.(m); return text; }
      lastError = new Error('EMPTY');
      continue;
    }
    lastError = res.status === 429 ? new Error('RATE_LIMIT') : new Error(`HTTP_${res.status}`);
    if (!RETRYABLE.includes(res.status)) throw lastError;
  }
  throw lastError || new Error('EMPTY');
}

/* ================= 家长入口“测试一下” =================
 * 填完 Key 不用等孩子做错题才发现通不通：点一下就发一句最小的试探
 * （只问“请只回两个字：你好”，花不到 1 分钱），当场告诉你通没通、
 * 没通是哪里的问题。返回 { ok, provider, model?, reply?, code? }，
 * 从不抛错——任何失败都变成一个 code，界面直接显示中文原因。
 */
export function classifyTeacherTestError(error) {
  const msg = error?.message || '';
  if (msg === 'NO_KEY') return 'NO_KEY';
  if (msg === 'RATE_LIMIT') return 'RATE_LIMIT';
  if (msg === 'EMPTY') return 'EMPTY';
  if (msg.startsWith('HTTP_')) {
    const n = Number(msg.slice(5));
    if (n === 401) return 'HTTP_401';
    if (n === 400) return 'HTTP_400';
    if (n === 402) return 'HTTP_402';
    if (n === 404) return 'HTTP_404';
    if (n >= 500 && n < 600) return 'HTTP_5xx';
    return msg;
  }
  if (error?.name === 'AbortError') return 'TIMEOUT';
  if (error instanceof TypeError) return 'NETWORK';
  return 'UNKNOWN';
}

/** 真正讲题的时限：测试按钮只问两个字、20 秒够了；讲一道题要生成几百字，
 * 非流式接口必须等全文生成完才回，20 秒经常不够。给 60 秒，首答再收短一点。 */
export const TEACHER_ASK_TIMEOUT_MS = 60000;

export async function testTeacherConnection({ storage, fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  const provider = getTeacherProvider(storage);
  try {
    if (provider === 'ark') {
      const key = requireArkKey(storage);
      let usedModel = null;
      const text = await callArkApi({
        key,
        models: buildArkModelChain(getArkModel(storage)),
        messages: [
          { role: 'system', content: '你是一名初中老师。' },
          { role: 'user', content: '请只回两个字：你好' },
        ],
        fetchImpl, timeoutMs,
        onModel: (m) => { usedModel = m; },
      });
      return { ok: true, provider, model: usedModel || getArkModel(storage), reply: text };
    }
    const key = requireTeacherKey(storage);
    const model = getTeacherModel(storage);
    const text = await callGeminiApi({
      key, model,
      systemText: '你是一名初中老师。',
      contents: [{ role: 'user', parts: [{ text: '请只回两个字：你好' }] }],
      fetchImpl, timeoutMs,
    });
    return { ok: true, provider, model, reply: text };
  } catch (e) {
    return { ok: false, provider, code: classifyTeacherTestError(e) };
  }
}

/** 把一次测试结果翻译成家长看得懂的一句话（纯函数，方便单测）。 */
export function teacherTestMessage(result) {
  const isArk = result.provider === 'ark';
  const name = isArk ? '火山方舟 · 豆包' : 'Gemini';
  if (result.ok) {
    const reply = (result.reply || '').replace(/\s+/g, '').slice(0, 12);
    return `通了！${name}用 ${result.model} 回了一句${reply ? `：“${reply}”` : ''}。可以去做题了，错了点“问老师”就能讲。`;
  }
  switch (result.code) {
    case 'NO_KEY': return '还没填 Key：先在上面粘贴 Key、点“保存 Key”，再点测试。';
    case 'HTTP_401': return isArk
      ? 'Key 不对：火山说这个 Key 不存在。请到控制台重新复制一遍 Key，注意别带空格、别多粘字符；丢了只能重建一把新的。'
      : 'Key 不对：谷歌说这个 Key 不存在。请到 AI Studio 重新复制一遍 Key。';
    case 'HTTP_400': return isArk
      ? '模型没开通或名字不对：链上的模型都报 400。请到控制台“开通管理”里确认主用模型已开通。'
      : '模型名字不对：报 400，换一个模型再测。';
    case 'HTTP_402': return '余额不足：火山说余额不够了。请到控制台看余额，免费额度用完要充值。';
    case 'HTTP_404': return isArk
      ? '模型名字不对：链上的模型都报 404。下拉框里换一个模型，保存后再测。'
      : '模型名字不对：这个模型不存在，换一个再测。';
    case 'RATE_LIMIT': return '调用太频繁：等一两分钟再点测试。';
    case 'TIMEOUT': return isArk
      ? '老师想得太久了（超过 1 分钟还没回话）：可能这道题要讲的内容比较多，或者火山那边比较忙。先看上面的静态解析，晚点再点一次；也可以点“测试一下”确认 Key 和网络都没问题。'
      : '老师想得太久了（超过 1 分钟还没回话）：先看上面的静态解析，晚点再点一次。';
    case 'EMPTY': return '老师回了空话：再点一次测试试试。';
    case 'NETWORK': return isArk
      ? '这台设备连不上火山接口：请检查 iPad 的 Wi-Fi，或换个网络再试；也可以在 Safari 里打开 ark.cn-beijing.volces.com，看能不能打开。'
      : '这台设备连不上谷歌：iPad 在国内直连不上谷歌是正常的，换火山方舟再测。';
    case 'HTTP_5xx': return isArk
      ? '火山那边出问题了（服务端错误），等一会儿再点测试。'
      : '谷歌那边出问题了（服务端错误），等一会儿再点测试。';
    default: return `测了一下，没拿到明确结果（${result.code || '未知'}），再点一次试试。`;
  }
}

/* ================= V2.4 多轮讨论 =================
 * 每道题一个 thread，存在 localStorage（键名 zkq_teacher_thread_<questionId>），
 * 形状 [{ role: 'user' | 'teacher', text }]。第一轮就是首问的老师讲解（已进 thread，
 * 不用重新问）；切到别的题回来，这道题的讨论记录还在。家长看板只统计次数，不看内容。
 */
export const TEACHER_THREAD_PREFIX = 'zkq_teacher_thread_';
/** 学生连续回这么多次还没过关键步骤，老师直接给完整做法并收尾，不再反问 */
export const TEACHER_MAX_STUDENT_TURNS = 6;

function threadKey(questionId) {
  return `${TEACHER_THREAD_PREFIX}${questionId}`;
}

/** thread → JSON 字符串（纯函数，便于测试；脏条目直接丢掉） */
export function serializeTeacherThread(thread) {
  try {
    const clean = (Array.isArray(thread) ? thread : []).filter(
      (m) => m && typeof m.text === 'string' && (m.role === 'user' || m.role === 'teacher'),
    ).map((m) => ({ role: m.role, text: m.text }));
    return JSON.stringify(clean);
  } catch {
    return '[]';
  }
}

/** JSON 字符串 → thread（纯函数；解析失败或格式不对都回 []，不抛错） */
export function parseTeacherThread(raw) {
  try {
    const arr = JSON.parse(raw || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (m) => m && typeof m.text === 'string' && (m.role === 'user' || m.role === 'teacher'),
    ).map((m) => ({ role: m.role, text: m.text }));
  } catch {
    return [];
  }
}

export function readTeacherThread(storage, questionId) {
  try {
    return parseTeacherThread(storage?.getItem?.(threadKey(questionId)));
  } catch {
    return [];
  }
}

export function writeTeacherThread(storage, questionId, thread) {
  try {
    storage?.setItem?.(threadKey(questionId), serializeTeacherThread(thread));
  } catch { /* 写不进也不影响做题 */ }
}

export function clearTeacherThread(storage, questionId) {
  try {
    storage?.removeItem?.(threadKey(questionId));
  } catch { /* 不报错 */ }
}

/** 老师对话消息（与提供商无关）：[{ role: 'user' | 'assistant', content }]。
 * 第 0 条永远是原题上下文（user）；之后是 thread（teacher→assistant）。
 * Gemini 侧再转成 user/model 交替的 contents，火山侧直接当 OpenAI messages 用。 */
export function buildTeacherMessages({ question, topicName, myAnswer, hintsShown = 0, thread = [] }) {
  const msgs = [{ role: 'user', content: buildTeacherUserText({ question, topicName, myAnswer, hintsShown }) }];
  for (const m of Array.isArray(thread) ? thread : []) {
    if (!m || typeof m.text !== 'string') continue;
    msgs.push({ role: m.role === 'teacher' ? 'assistant' : 'user', content: m.text });
  }
  return msgs;
}

/**
 * 拼追问的 contents（纯函数，便于测试）。
 * 第 0 条永远是原题上下文（user）；之后是 thread：一轮 teacher 首答 → model，
 * 再 user/teacher 交替。Gemini 多轮要求 user/model 严格交替，同 role 连续出现时
 * 合并进上一条，绝不发两条同 role 相邻的消息。
 */
export function buildTeacherFollowUpContents({ question, topicName, myAnswer, hintsShown = 0, thread = [] }) {
  const contents = [];
  for (const m of buildTeacherMessages({ question, topicName, myAnswer, hintsShown, thread })) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += `\n${m.content}`;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  return contents;
}

/** 火山用的 OpenAI 消息数组（纯函数）：system 在最前，之后 user/assistant 交替。 */
export function buildArkMessages({ systemText = TEACHER_SYSTEM_PROMPT, question, topicName, myAnswer, hintsShown = 0, thread = [] }) {
  return [
    { role: 'system', content: systemText },
    ...buildTeacherMessages({ question, topicName, myAnswer, hintsShown, thread }),
  ];
}

/**
 * 追问用的 system prompt：原老师人设不变，再加追问规则——
 * 答对了夸一句推进下一步，答错了温和指出、给更小的提示，一次只讲一步；
 * 学生回够 TEACHER_MAX_STUDENT_TURNS 次还没过关键步骤，直接给完整做法收尾。
 */
export function buildTeacherFollowUpSystemPrompt(userTurns = 0) {
  const extra = [
    '现在是同一道题的继续讨论：学生已经听过你的第一段讲解，正在回你的反问。',
    '根据他这次回的话接着讲：答对了先夸一句，再推进下一步；答错了温和指出错在哪，再给一个比刚才更小的提示；一次只讲一步，每段不超过 150 字；不要直接把完整答案甩出来。',
  ];
  if (userTurns >= TEACHER_MAX_STUDENT_TURNS) {
    extra.push(`学生已经连续回了 ${userTurns} 次还没过关键步骤，这次直接给完整做法，分步写清楚，然后收尾鼓励他去做下一题，不要再反问。`);
  }
  return `${TEACHER_SYSTEM_PROMPT}\n${extra.join('\n')}`;
}

/**
 * 追问一次（学生回了一句话之后）。返回 { text, cached: false }；失败时抛错。
 * thread 必须以一条 user 消息结尾（就是学生刚回的那句）；追问不写首问缓存。
 * @param {Array} p.thread [{role:'user'|'teacher', text}]，含学生刚回的最后一句
 */
export async function askTeacherFollowUp({
  question, topicName, myAnswer, hintsShown = 0, thread = [],
  storage, fetchImpl = fetch, timeoutMs = 20000,
} = {}) {
  if (!question?.id) throw new Error('题目不完整，问不了老师');
  const msgs = Array.isArray(thread) ? thread : [];
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') {
    throw new Error('讨论记录不完整，先让学生回一句话');
  }
  const userTurns = msgs.filter((m) => m.role === 'user').length;
  const provider = getTeacherProvider(storage);
  let text;
  if (provider === 'ark') {
    text = await callArkApi({
      key: requireArkKey(storage),
      models: buildArkModelChain(getArkModel(storage)),
      messages: buildArkMessages({ systemText: buildTeacherFollowUpSystemPrompt(userTurns), question, topicName, myAnswer, hintsShown, thread: msgs }),
      fetchImpl, timeoutMs,
    });
  } else {
    text = await callGeminiApi({
      key: requireTeacherKey(storage),
      model: getTeacherModel(storage),
      systemText: buildTeacherFollowUpSystemPrompt(userTurns),
      contents: buildTeacherFollowUpContents({ question, topicName, myAnswer, hintsShown, thread: msgs }),
      fetchImpl, timeoutMs,
    });
  }
  return { text, cached: false };
}
