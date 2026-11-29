/** 小工具：转义、日期、弹层、提示 */
export const esc = (s = '') =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const pad2 = (n) => String(n).padStart(2, '0');

/** 内容更新时间：把 index.json 的 generatedAt（UTC）转成北京时间 "2026-11-29 18:39"。
 * 首页版本行用它，家长一眼就能确认 iPad 上的题库是不是最新。非法/空值返回 ''。 */
export function formatUpdateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((x) => x.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/** 首页版本行文案：有版本就显示“版本 zkq-v6 · 内容更新于 2026-11-29 18:39”，
 * 只有时间就只显示时间，两样都没有返回 ''（不渲染这行）。 */
export function versionLine(index = {}) {
  const time = formatUpdateTime(index.generatedAt);
  const v = (index.version || '').trim();
  if (v && time) return `版本 ${v} · 内容更新于 ${time}`;
  if (time) return `内容更新于 ${time}`;
  return '';
}

/** 本地时区的 YYYY-MM-DD（不能用 toISOString，那会偏到 UTC） */
export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return dayKey(dt);
}

export function diffDays(a, b) {
  const ta = new Date(a + 'T00:00:00').getTime();
  const tb = new Date(b + 'T00:00:00').getTime();
  return Math.round((tb - ta) / 86400000);
}

export const uid = () => Math.random().toString(36).slice(2, 9);

let toastTimer;
export function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 1800);
}

export function openSheet(html) {
  const d = document.getElementById('sheet');
  d.innerHTML = `<div class="sheet-body">${html}</div>`;
  if (!d.open) d.showModal();
  return d;
}

export function closeSheet() {
  const d = document.getElementById('sheet');
  if (d?.open) d.close();
}

export function vibrate(ms = 12) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
