// Digital receipts (screen, copy, share, PDF) and the customer display.
import { sb, run } from './database.js';
import { settings, logoSrc, brand, getLogoPng } from './settings.js';
import { customerHTML } from './customer-view.js';
import { calcOrder } from './calc.js';
import { $, esc, inr, toPaise, fmtDateTime, modal, toast, isOnline, loadScript, download, randomToken, confirmDialog, rs } from './util.js';

const r2 = n => Math.round(n * 100) / 100;
export const STATUS_LABEL = { completed: 'Completed', pending: 'Pending', cancelled: 'Cancelled', partially_refunded: 'Partially refunded', refunded: 'Refunded' };
const METHOD = { cash: 'Cash', upi: 'UPI' };

// ---------- receipt models
export function receiptFromPayload(p, rec) {
  const items = p.items.map(i => ({ name: i.name, qty: i.qty, price: i.price, total: r2(toPaise(i.price) * i.qty / 100) }));
  const c = calcOrder(p.items.map(i => ({ price: toPaise(i.price), profit: toPaise(i.profit), qty: i.qty })),
    { type: p.discount_type, value: p.discount_type === 'fixed' ? toPaise(p.discount_value) : p.discount_value });
  const paid = p.payment_status === 'paid';
  return { id: p.id, number: rec?.server?.order_number || p.order_number, created_at: p.created_at, paid_at: paid ? p.created_at : null, items,
    subtotal: c.subtotal / 100, discount: c.discount / 100, discountLabel: p.discount_type === 'percent' ? `${Number(p.discount_value)}%` : '',
    total: c.total / 100, method: p.payment_method || null, paymentStatus: paid ? 'Paid' : 'Pending', status: paid ? 'completed' : 'pending',
    refunded: 0, refunds: [], cancel_reason: null, sync: rec?.state || null };
}
export function receiptFromOrder(o) {
  if (o._local) return o._receipt;
  const items = (o.order_items || []).map(i => ({ name: i.product_name, qty: i.quantity, price: Number(i.unit_price), total: Number(i.line_total) }));
  return { id: o.id, number: o.order_number, created_at: o.created_at, paid_at: o.paid_at, items, subtotal: Number(o.subtotal), discount: Number(o.discount_amount),
    discountLabel: o.discount_type === 'percent' ? `${Number(o.discount_value)}%` : '', total: Number(o.total), method: o.payment_method,
    paymentStatus: o.status === 'cancelled' ? 'Cancelled' : o.payment_status === 'paid' ? 'Paid' : 'Pending', status: o.status,
    refunded: Number(o.refunded_total || 0), refunds: (o.refunds || []).map(x => ({ amount: Number(x.amount), reason: x.reason, created_at: x.created_at, kind: x.kind })),
    cancel_reason: o.cancel_reason, sync: null };
}

// ---------- rendering
export function receiptHTML(m) {
  const s = settings, net = r2(m.total - m.refunded);
  return `<div class="receipt">
    <div class="rc-head"><img class="rc-logo" src="${esc(logoSrc())}" alt=""><div class="rc-name">${esc(s.cafe_name)}</div>${s.event_name ? `<div class="rc-sub">${esc(s.event_name)}</div>` : ''}</div>
    <div class="rc-meta"><div><span>Order no.</span><b>${esc(m.number)}</b></div><div><span>Date</span><b>${esc(fmtDateTime(m.created_at))}</b></div></div>
    <div class="rc-items">${m.items.map(i => `<div class="rc-item"><div><b>${esc(i.name)}</b><small>${i.qty} × ${inr(i.price)}</small></div><div>${inr(i.total)}</div></div>`).join('')}</div>
    <div class="rc-sum"><div><span>Subtotal</span><span>${inr(m.subtotal)}</span></div>
      ${m.discount > 0 ? `<div><span>Discount${m.discountLabel ? ' (' + esc(m.discountLabel) + ')' : ''}</span><span>-${inr(m.discount)}</span></div>` : ''}
      <div class="rc-total"><span>Final amount</span><span>${inr(m.total)}</span></div>
      ${m.refunded > 0 ? `<div><span>Refunded</span><span>-${inr(m.refunded)}</span></div><div class="rc-total"><span>Net received</span><span>${inr(net)}</span></div>` : ''}</div>
    <div class="rc-pay"><div><span>Payment method</span><b>${METHOD[m.method] || '—'}</b></div><div><span>Payment status</span><b class="pstat ${m.paymentStatus.toLowerCase()}">${esc(m.paymentStatus)}</b></div>
      ${m.status !== 'completed' && m.status !== 'pending' ? `<div><span>Order status</span><b>${esc(STATUS_LABEL[m.status] || m.status)}</b></div>` : ''}</div>
    ${m.cancel_reason ? `<div class="rc-note">Cancelled: ${esc(m.cancel_reason)}</div>` : ''}
    ${m.sync && m.sync !== 'synced' ? `<div class="rc-note warn">${m.sync === 'failed' ? 'Not saved to the cloud: rejected by the server.' : 'Saved on this device only. Not yet uploaded to the cloud.'}</div>` : ''}
    ${s.receipt_footer ? `<div class="rc-foot">${esc(s.receipt_footer)}</div>` : ''}</div>`;
}
export function receiptText(m) {
  const w = 32, line = (a, b) => a + ' '.repeat(Math.max(1, w - a.length - b.length)) + b, t = n => inr(n).replace('₹', 'Rs.');
  const L = [settings.cafe_name, settings.event_name, '-'.repeat(w), `Order: ${m.number}`, `Date: ${fmtDateTime(m.created_at)}`, '-'.repeat(w)].filter(Boolean);
  m.items.forEach(i => { L.push(i.name); L.push(line(`  ${i.qty} x ${t(i.price)}`, t(i.total))); });
  L.push('-'.repeat(w), line('Subtotal', t(m.subtotal)));
  if (m.discount > 0) L.push(line('Discount' + (m.discountLabel ? ` (${m.discountLabel})` : ''), '-' + t(m.discount)));
  L.push(line('FINAL AMOUNT', t(m.total)));
  if (m.refunded > 0) L.push(line('Refunded', '-' + t(m.refunded)));
  L.push('-'.repeat(w), `Payment: ${METHOD[m.method] || '-'}`, `Status: ${m.paymentStatus}`);
  if (settings.receipt_footer) L.push('', settings.receipt_footer);
  return L.join('\n');
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ } ta.remove(); return ok;
  }
}
async function shareReceipt(m) {
  const text = receiptText(m);
  if (navigator.share) { try { await navigator.share({ title: `${settings.cafe_name} receipt ${m.number}`, text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  toast((await copyText(text)) ? 'Sharing is not available here. Receipt copied instead.' : 'Could not share the receipt', 'error');
}
export async function receiptPDF(m) {
  await loadScript('js/vendor/jspdf.umd.min.js');
  const { jsPDF } = window.jspdf, net = r2(m.total - m.refunded);
  const h = 78 + m.items.length * 10 + (m.discount > 0 ? 6 : 0) + (m.refunded > 0 ? 12 : 0) + (settings.receipt_footer ? 14 : 0);
  const d = new jsPDF({ unit: 'mm', format: [80, h] }); const W = 80, M = 6; let y = 8;
  const logo = await getLogoPng(); if (logo) { d.addImage(logo, 'PNG', W / 2 - 8, y, 16, 16); y += 20; }
  d.setFont('helvetica', 'bold').setFontSize(13).text(settings.cafe_name, W / 2, y, { align: 'center' }); y += 5;
  if (settings.event_name) { d.setFont('helvetica', 'normal').setFontSize(8).text(settings.event_name, W / 2, y, { align: 'center' }); y += 5; }
  const rule = () => { d.setDrawColor(150).setLineDashPattern([0.8, 0.8], 0).line(M, y, W - M, y); y += 4; };
  rule(); d.setFontSize(8).setFont('helvetica', 'normal');
  d.text(`Order: ${m.number}`, M, y); y += 4; d.text(fmtDateTime(m.created_at), M, y); y += 4; rule();
  m.items.forEach(i => {
    const name = d.splitTextToSize(i.name, 46); d.setFont('helvetica', 'bold').text(name, M, y); d.setFont('helvetica', 'normal');
    d.text(rs(i.total), W - M, y, { align: 'right' }); y += 4 * name.length; d.setFontSize(7).text(`${i.qty} x ${rs(i.price)}`, M + 2, y); d.setFontSize(8); y += 5;
  });
  rule();
  const row = (a, b, bold) => { d.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(bold ? 10 : 8).text(a, M, y); d.text(b, W - M, y, { align: 'right' }); y += bold ? 6 : 4.5; };
  row('Subtotal', rs(m.subtotal)); if (m.discount > 0) row('Discount' + (m.discountLabel ? ` (${m.discountLabel})` : ''), '-' + rs(m.discount));
  row('Final amount', rs(m.total), true);
  if (m.refunded > 0) { row('Refunded', '-' + rs(m.refunded)); row('Net received', rs(net), true); }
  rule(); row('Payment method', METHOD[m.method] || '-'); row('Payment status', m.paymentStatus);
  if (settings.receipt_footer) { y += 2; d.setFontSize(7).setFont('helvetica', 'italic').text(d.splitTextToSize(settings.receipt_footer, W - 2 * M), W / 2, y, { align: 'center' }); }
  download(`receipt-${m.number}.pdf`, d.output('blob'));
}

// ---------- receipt modal (also the "order success" screen)
export function showReceipt(m, { success = false, onClose } = {}) {
  const paid = m.paymentStatus === 'Paid';
  const head = success ? `<div class="success"><svg class="tick" viewBox="0 0 52 52" aria-hidden="true"><circle class="tick-c" cx="26" cy="26" r="24"/><path class="tick-p" d="M14 27l8 8 16-17"/></svg>
    <h2>${paid ? 'Payment received' : 'Saved as pending'}</h2><div class="success-amt">${inr(m.total)}</div>
    <p class="muted">${paid ? `Paid by ${METHOD[m.method]}` : 'Confirm payment later from Orders'} · Order ${esc(m.number)}</p>
    ${m.sync === 'local' ? '<p class="note warn">Saved on this device. It uploads automatically when the internet is back. Not backed up to the cloud yet.</p>' : ''}</div>` : '';
  const mo = modal(`<div class="modal-body receipt-wrap">${head}${receiptHTML(m)}</div>
    <div class="modal-foot wrap"><button class="btn btn-ghost" data-r="copy">Copy</button><button class="btn btn-ghost" data-r="share">Share</button><button class="btn btn-ghost" data-r="pdf">PDF</button>
    <button class="btn btn-ghost" data-r="cust">Customer display</button><button class="btn btn-primary" data-close>${success ? 'New order' : 'Close'}</button></div>`,
    { cls: 'modal-receipt', onClose: () => { if (displayActive()) pushDisplay(null); onClose?.(); } });
  if (displayActive()) pushDisplay(m);
  mo.root.addEventListener('click', async e => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    if (b.dataset.r === 'copy') { const ok = await copyText(receiptText(m)); toast(ok ? 'Receipt copied' : 'Could not copy', ok ? 'success' : 'error'); }
    else if (b.dataset.r === 'share') shareReceipt(m);
    else if (b.dataset.r === 'pdf') { b.disabled = true; try { await receiptPDF(m); } catch (err) { toast('Could not create the PDF: ' + err.message, 'error'); } b.disabled = false; }
    else if (b.dataset.r === 'cust') openDisplayMenu(m);
  });
  return mo;
}

// ---------- customer display
const SK = 'wcc_display';
const sessionInfo = () => { try { const s = JSON.parse(localStorage.getItem(SK)); return s && Date.parse(s.expires) > Date.now() ? s : null; } catch { return null; } };
export const displayActive = () => !!sessionInfo();
const displayURL = token => new URL('display.html', location.href).href + '?s=' + token;
const payloadFor = m => !m ? { kind: 'idle', brand: brand() } : {
  kind: 'receipt', brand: brand(),
  receipt: { number: m.number, created_at: m.created_at, items: m.items, subtotal: m.subtotal, discount: m.discount, discountLabel: m.discountLabel, total: m.total, method: m.method, paymentStatus: m.paymentStatus }
};
export async function pushDisplay(m) {
  const s = sessionInfo(); if (!s || !isOnline()) return;
  try { await run(sb.from('display_sessions').update({ payload: payloadFor(m) }).eq('token', s.token)); } catch { /* display is best-effort */ }
}
function localDisplay(m) {
  const d = document.createElement('div'); d.className = 'cv-full';
  d.innerHTML = `<button class="cv-exit" aria-label="Close customer display">✕</button>${customerHTML({ brand: brand(), receipt: payloadFor(m).receipt || null })}`;
  document.body.appendChild(d); document.body.classList.add('modal-open');
  const done = () => { d.remove(); document.body.classList.remove('modal-open'); document.removeEventListener('keydown', k); };
  const k = e => { if (e.key === 'Escape') done(); };
  document.addEventListener('keydown', k); d.querySelector('.cv-exit').addEventListener('click', done);
  d.requestFullscreen?.().catch(() => {});
}
export function openDisplayMenu(m) {
  const mo = modal(`<div class="modal-body"><h2>Customer display</h2>
    <p class="muted">Show the order to the customer. They only ever see the receipt, never your dashboard.</p>
    <button class="btn btn-primary btn-block" id="cdLocal" style="margin:10px 0">Show on this phone</button>
    <div id="cdRemote"></div></div><div class="modal-foot"><button class="btn btn-ghost" data-close>Close</button></div>`, { cls: 'modal-sm' });
  mo.$('#cdLocal').addEventListener('click', () => { mo.close(); localDisplay(m || null); });
  const box = mo.$('#cdRemote');
  const draw = () => {
    const s = sessionInfo();
    if (!s) { box.innerHTML = `<button class="btn btn-ghost btn-block" id="cdStart">Open on another device</button><p class="muted small">Creates a private link that stops working after 12 hours or when you end it.</p>`;
      mo.$('#cdStart').addEventListener('click', start); return; }
    const url = displayURL(s.token);
    box.innerHTML = `<div class="card flat"><b>Display link is live</b><input class="input" readonly value="${esc(url)}" id="cdUrl" style="margin:8px 0">
      <div class="btn-row"><button class="btn btn-ghost" id="cdCopy">Copy link</button><button class="btn btn-ghost" id="cdShare">Share link</button></div>
      <p class="muted small">Open this link on the customer-facing device. It updates by itself after every order.</p>
      <button class="btn btn-quiet danger" id="cdEnd">End display session</button></div>`;
    mo.$('#cdCopy').addEventListener('click', async () => toast((await copyText(url)) ? 'Link copied' : 'Could not copy', ''));
    mo.$('#cdShare').addEventListener('click', async () => { if (navigator.share) { try { await navigator.share({ title: 'Customer display', url }); } catch { /* cancelled */ } } else toast((await copyText(url)) ? 'Link copied' : 'Could not copy'); });
    mo.$('#cdEnd').addEventListener('click', end);
  };
  async function start() {
    if (!isOnline()) return toast('Connect to the internet to start a display session', 'error');
    try {
      const token = randomToken(16), expires = new Date(Date.now() + 12 * 3600e3).toISOString();
      await run(sb.from('display_sessions').delete().lt('expires_at', new Date().toISOString()));
      await run(sb.from('display_sessions').insert({ token, payload: payloadFor(m || null), expires_at: expires }));
      localStorage.setItem(SK, JSON.stringify({ token, expires })); draw();
    } catch (e) { toast(e.message, 'error'); }
  }
  async function end() {
    const s = sessionInfo(); localStorage.removeItem(SK);
    if (s && isOnline()) run(sb.from('display_sessions').delete().eq('token', s.token)).catch(() => {});
    draw(); toast('Display session ended');
  }
  draw();
}
