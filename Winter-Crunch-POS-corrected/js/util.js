// Shared helpers: DOM, money, dates, ids, toasts, modals.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- money: the app calculates in whole paise (integers) to avoid float errors
export const toPaise = v => Math.round(Number(v) * 100);
export function parsePaise(str) {
  const s = String(str ?? '').trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}
export function fmtP(p) {
  const neg = p < 0; p = Math.abs(Math.round(p));
  const r = Math.floor(p / 100), c = p % 100;
  return (neg ? '-' : '') + '₹' + r.toLocaleString('en-IN') + (c ? '.' + String(c).padStart(2, '0') : '');
}
export const inr = rupees => fmtP(toPaise(rupees));                       // rupees (number from DB) -> "₹1,234"
export function rsP(p) {                                                  // PDF-safe (no ₹ glyph in core PDF fonts)
  const neg = p < 0; p = Math.abs(Math.round(p));
  return (neg ? '-' : '') + 'Rs. ' + (Math.floor(p / 100)).toLocaleString('en-IN') + '.' + String(p % 100).padStart(2, '0');
}
export const rs = rupees => rsP(toPaise(rupees));
export const margin = (profit, price) => price > 0 ? Math.round((profit / price) * 1000) / 10 : 0;

// ---- dates (all "days" are the device's local days)
export const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const parseYmd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
export const fmtDateTime = iso => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
export const fmtDate = v => (v instanceof Date ? v : /^\d{4}-\d{2}-\d{2}$/.test(v) ? parseYmd(v) : new Date(v)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
export const fmtTime = iso => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

export function rangeFor(key, customFrom, customTo, now = new Date()) {
  const today = startOfDay(now);
  let from, to, label;
  if (key === 'yesterday') { from = addDays(today, -1); to = today; label = 'Yesterday'; }
  else if (key === 'week') { const dow = (today.getDay() + 6) % 7; from = addDays(today, -dow); to = addDays(from, 7); label = 'This week'; }
  else if (key === 'month') { from = new Date(today.getFullYear(), today.getMonth(), 1); to = new Date(today.getFullYear(), today.getMonth() + 1, 1); label = 'This month'; }
  else if (key === 'custom') { from = parseYmd(customFrom); to = addDays(parseYmd(customTo), 1); label = 'Custom range'; }
  else { from = today; to = addDays(today, 1); label = 'Today'; }
  return { key, label, from, to, fromYmd: ymd(from), toYmd: ymd(addDays(to, -1)), fromISO: from.toISOString(), toISO: to.toISOString() };
}

// ---- ids
const ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function newOrderNumber(d = new Date()) {
  const b = crypto.getRandomValues(new Uint8Array(5));
  return `WCC-${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` + [...b].map(x => ALPHA[x % 32]).join('');
}
export const randomToken = (bytes = 16) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, '0')).join('');

// ---- misc
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;
export function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
}
const scripts = {};
export function loadScript(src) {
  return scripts[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete scripts[src]; rej(new Error('Could not load ' + src)); };
    document.head.appendChild(s);
  });
}
export const pluralize = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

// ---- toasts
export function toast(message, type = '') {
  const box = $('#toasts'); if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast ' + type; el.textContent = message; el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  box.appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 6000 : 3200);
}

// ---- modals
let openCount = 0;
export function modal(html, { cls = '', dismissible = true, onClose } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(back); openCount++; document.body.classList.add('modal-open');
  const root = back.firstElementChild;
  const api = {
    root, back,
    $: s => $(s, root), $$: s => $$(s, root),
    close(result) {
      if (!back.isConnected) return;
      back.remove(); openCount = Math.max(0, openCount - 1);
      if (!openCount) document.body.classList.remove('modal-open');
      document.removeEventListener('keydown', onKey);
      onClose?.(result);
    }
  };
  const onKey = e => { if (e.key === 'Escape' && dismissible && back === [...document.querySelectorAll('.modal-back')].pop()) api.close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', e => { if (e.target === back && dismissible) api.close(); });
  root.addEventListener('click', e => { if (e.target.closest('[data-close]')) api.close(); });
  const first = root.querySelector('[autofocus],input:not([type=hidden]),textarea,select');
  if (first && !('ontouchstart' in window)) first.focus();
  return api;
}
export function confirmDialog({ title, message, confirmText = 'Confirm', danger = false, cancelText = 'Cancel' }) {
  return new Promise(resolve => {
    let decided = false;
    const m = modal(`<div class="modal-body"><h2>${esc(title)}</h2><p class="muted" style="margin:8px 0 0">${esc(message)}</p></div>
      <div class="modal-foot"><button class="btn btn-ghost" data-close>${esc(cancelText)}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="cdOk">${esc(confirmText)}</button></div>`,
      { cls: 'modal-sm', onClose: () => { if (!decided) resolve(false); } });
    m.$('#cdOk').addEventListener('click', () => { decided = true; m.close(); resolve(true); });
  });
}
export function emit(name, detail) { window.dispatchEvent(new CustomEvent(name, { detail })); }
