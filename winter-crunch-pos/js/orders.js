// Order history: search, filters, details, payment confirmation, cancellation, refunds, sync queue.
import { sb, run, rpc } from './database.js';
import { outboxAll, retry, discard, flush, summary } from './offline.js';
import { showReceipt, receiptFromOrder, receiptFromPayload, receiptHTML, STATUS_LABEL } from './receipts.js';
import { specOrders, doExport } from './export.js';
import { playSuccess } from './sound.js';
import { $, $$, esc, inr, fmtDateTime, fmtTime, modal, confirmDialog, toast, isOnline, parsePaise, fmtP, ymd, parseYmd, startOfDay, addDays, emit, debounce, rangeFor, pluralize } from './util.js';

const today = () => ymd(new Date());
let f = { q: '', from: today(), to: today(), method: '', status: '' };
let list = [], serverCount = 0, seq = 0;
const root = () => $('#page-orders');
const METHOD = { cash: 'Cash', upi: 'UPI' };
const STATUS_CLS = { completed: 'ok', pending: 'warn', cancelled: 'err', partially_refunded: 'warn', refunded: 'err' };
const SYNC_LABEL = { local: 'Not uploaded', syncing: 'Uploading…', failed: 'Upload failed', synced: 'Uploaded' };

export function init() {
  root().innerHTML = `<div class="page-head"><h1>Orders</h1><div class="btn-row"><button class="btn btn-ghost" data-x="csv">CSV</button><button class="btn btn-ghost" data-x="pdf">PDF</button></div></div>
    <div id="syncBox"></div>
    <div class="card filters"><div class="field grow"><label for="oq">Search order number or product</label><input class="input" id="oq" type="search" placeholder="e.g. WCC-2612 or Brownie" autocomplete="off"></div>
      <div class="filter-row"><div class="field"><label for="ofrom">From</label><input class="input" type="date" id="ofrom"></div><div class="field"><label for="oto">To</label><input class="input" type="date" id="oto"></div>
      <div class="field"><label for="om">Payment</label><select class="input" id="om"><option value="">All</option><option value="cash">Cash</option><option value="upi">UPI</option></select></div>
      <div class="field"><label for="os">Status</label><select class="input" id="os"><option value="">All</option>${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div></div>
      <div class="btn-row"><button class="btn btn-quiet" id="oall">All dates</button><button class="btn btn-quiet" id="otoday">Today</button></div></div>
    <div id="orderList"></div>`;
  const r = root(), reload = debounce(load, 300);
  $('#oq', r).addEventListener('input', e => { f.q = e.target.value; reload(); });
  [['#ofrom', 'from'], ['#oto', 'to'], ['#om', 'method'], ['#os', 'status']].forEach(([s, k]) => $(s, r).addEventListener('change', e => { f[k] = e.target.value; load(); }));
  $('#oall', r).addEventListener('click', () => { f.from = f.to = ''; syncInputs(); load(); });
  $('#otoday', r).addEventListener('click', () => { f.from = f.to = today(); syncInputs(); load(); });
  r.addEventListener('click', e => {
    const x = e.target.closest('[data-x]'); if (x) return exportList(x.dataset.x);
    const row = e.target.closest('[data-oid]'); if (row) { const o = list.find(a => a.id === row.dataset.oid); if (o) openDetail(o); }
    const s = e.target.closest('[data-sync]'); if (s) syncAction(s.dataset.sync, s.dataset.id);
  });
  window.addEventListener('wcc:sync', () => { if (root().classList.contains('active')) renderSync(); });
  window.addEventListener('wcc:data-changed', () => { if (root().classList.contains('active')) load(); });
}
function syncInputs() { const r = root(); $('#oq', r).value = f.q; $('#ofrom', r).value = f.from; $('#oto', r).value = f.to; $('#om', r).value = f.method; $('#os', r).value = f.status; }
export function show() { syncInputs(); load(); }

async function localOrders() {
  const recs = (await outboxAll()).filter(r => r.state !== 'synced');
  return recs.map(rec => { const m = receiptFromPayload(rec.payload, rec); return { _local: true, _receipt: m, sync: rec.state, error: rec.error, id: rec.id, order_number: m.number, created_at: rec.payload.created_at,
    total: m.total, payment_method: m.method, payment_status: rec.payload.payment_status, status: m.status, order_items: m.items.map(i => ({ product_name: i.name, quantity: i.qty })) }; });
}
const inRange = o => (!f.from || new Date(o.created_at) >= startOfDay(parseYmd(f.from))) && (!f.to || new Date(o.created_at) < addDays(parseYmd(f.to), 1));
function localMatches(o) {
  if (!inRange(o)) return false; if (f.method && o.payment_method !== f.method) return false; if (f.status && o.status !== f.status) return false;
  const q = f.q.trim().toLowerCase();
  return !q || o.order_number.toLowerCase().includes(q) || o.order_items.some(i => i.product_name.toLowerCase().includes(q));
}
async function fetchServer() {
  let q = sb.from('orders').select('*, order_items(*), refunds(*)').order('created_at', { ascending: false }).limit(300);
  if (f.from) q = q.gte('created_at', startOfDay(parseYmd(f.from)).toISOString());
  if (f.to) q = q.lt('created_at', addDays(parseYmd(f.to), 1).toISOString());
  if (f.method) q = q.eq('payment_method', f.method);
  if (f.status) q = q.eq('status', f.status);
  const s = f.q.replace(/[%,()*]/g, ' ').trim();
  if (s) {
    const [a, b] = await Promise.all([run(sb.from('orders').select('id').ilike('order_number', `%${s}%`).limit(500)), run(sb.from('order_items').select('order_id').ilike('product_name', `%${s}%`).limit(2000))]);
    const ids = [...new Set([...a.map(x => x.id), ...b.map(x => x.order_id)])];
    if (!ids.length) return [];
    q = q.in('id', ids);
  }
  return run(q);
}
export async function load() {
  const my = ++seq, el = $('#orderList');
  el.innerHTML = '<div class="spinner"></div>';
  const local = (await localOrders()).filter(localMatches);
  let server = [], offlineNote = '';
  if (isOnline()) { try { server = await fetchServer(); } catch (e) { if (e.kind === 'network') offlineNote = 'Could not reach the server. Showing orders saved on this device.'; else { if (my === seq) el.innerHTML = `<div class="card empty"><h3>Could not load orders</h3><p>${esc(e.message)}</p></div>`; return; } } }
  else offlineNote = 'You are offline. Showing orders saved on this device only.';
  if (my !== seq) return;
  const have = new Set(server.map(o => o.id));
  list = [...local.filter(o => !have.has(o.id)), ...server].sort((a, b) => b.created_at.localeCompare(a.created_at));
  serverCount = server.length; render(offlineNote); renderSync();
}
function render(note) {
  const el = $('#orderList');
  if (!list.length) { el.innerHTML = `${note ? `<p class="note warn">${esc(note)}</p>` : ''}<div class="card"><div class="empty"><h3>No orders found</h3><p>Try a different date or clear the filters.</p></div></div>`; return; }
  const live = list.filter(o => o.status !== 'cancelled'), tot = live.reduce((s, o) => s + Number(o.total), 0);
  el.innerHTML = `${note ? `<p class="note warn">${esc(note)}</p>` : ''}<p class="muted small">${pluralize(list.length, 'order')} · ${inr(tot)} total excluding cancelled${serverCount >= 300 ? ' · showing the latest 300' : ''}</p>
    <div class="rows">${list.map(o => `<button class="row-card" data-oid="${o.id}"><div class="row-top"><b>${esc(o.order_number)}</b><b>${inr(o.total)}</b></div>
    <div class="row-sub"><span>${esc(fmtDateTime(o.created_at))}</span><span>${METHOD[o.payment_method] || 'No method'}</span></div>
    <div class="pills"><span class="pill ${o.payment_status === 'paid' ? 'ok' : o.payment_status === 'cancelled' ? 'err' : 'warn'}">${o.payment_status === 'paid' ? 'Paid' : o.payment_status === 'cancelled' ? 'Cancelled' : 'Unpaid'}</span>
      <span class="pill ${STATUS_CLS[o.status]}">${STATUS_LABEL[o.status]}</span>${o._local ? `<span class="pill ${o.sync === 'failed' ? 'err' : 'warn'}">${SYNC_LABEL[o.sync]}</span>` : ''}</div></button>`).join('')}</div>`;
}
async function renderSync() {
  const s = await summary(), box = $('#syncBox'); if (!box) return;
  if (!s.pending && !s.failed) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card sync-card"><b>${s.pending ? `${pluralize(s.pending, 'order')} saved on this device, waiting to upload` : ''}${s.pending && s.failed ? ' · ' : ''}${s.failed ? `${pluralize(s.failed, 'order')} failed to upload` : ''}</b>
    <p class="muted small">${isOnline() ? 'Uploading happens automatically. You can also retry now.' : 'They will upload automatically when the internet returns.'}</p>
    <button class="btn btn-primary" data-sync="all" ${isOnline() ? '' : 'disabled'}>Retry upload now</button></div>`;
}
async function syncAction(kind, id) {
  if (kind === 'all') { await flush(); toast('Upload attempted'); }
  else if (kind === 'retry') { await retry(id); }
  else if (kind === 'discard') {
    const ok = await confirmDialog({ title: 'Discard this order?', message: 'This order was rejected by the server and was never saved to the cloud. Discarding removes it from this device permanently.', confirmText: 'Discard order', danger: true });
    if (ok) await discard(id);
  }
  load();
}

// ---------------- detail
function openDetail(o) {
  const m = receiptFromOrder(o);
  const refunds = (o.refunds || []).slice().sort((a, b) => a.created_at.localeCompare(b.created_at));
  const body = `<div class="modal-body"><div class="pills" style="margin-bottom:10px"><span class="pill ${STATUS_CLS[o.status]}">${STATUS_LABEL[o.status]}</span>${o._local ? `<span class="pill ${o.sync === 'failed' ? 'err' : 'warn'}">${SYNC_LABEL[o.sync]}</span>` : ''}</div>
    ${o._local && o.error ? `<p class="note ${o.sync === 'failed' ? 'err' : 'warn'}">${esc(o.error)}</p>` : ''}
    ${receiptHTML(m)}
    ${refunds.length ? `<h3 style="margin:14px 0 6px">Refund history</h3>${refunds.map(r => `<div class="kv"><span>${esc(fmtDateTime(r.created_at))} · ${r.kind === 'full' ? 'Final' : 'Partial'} · ${esc(r.reason)}</span><b>-${inr(r.amount)}</b></div>`).join('')}` : ''}
    <div id="detAct" class="det-actions"></div></div>
    <div class="modal-foot wrap"><button class="btn btn-ghost" data-d="receipt">Receipt options</button><button class="btn btn-primary" data-close>Close</button></div>`;
  const mo = modal(body, { cls: 'modal-receipt' });
  const act = mo.$('#detAct');
  const online = isOnline();
  if (o._local) {
    act.innerHTML = `${o.sync !== 'synced' ? `<button class="btn btn-ghost" data-d="retry" ${online ? '' : 'disabled'}>Retry upload</button>` : ''}${o.sync === 'failed' ? '<button class="btn btn-quiet danger" data-d="discard">Discard order</button>' : ''}`;
  } else if (!online) {
    act.innerHTML = '<p class="muted small">Connect to the internet to confirm payment, cancel or refund.</p>';
  } else {
    const parts = [];
    if (o.status === 'pending') parts.push(`<div class="card flat"><b>Payment received?</b><div class="btn-row" style="margin-top:8px"><button class="btn btn-primary" data-d="paycash">Confirm cash</button><button class="btn btn-primary" data-d="payupi">Confirm UPI</button></div></div>`);
    if (['completed', 'partially_refunded'].includes(o.status)) parts.push('<button class="btn btn-ghost" data-d="refund">Refund…</button>');
    if (['pending', 'completed'].includes(o.status) && Number(o.refunded_total) === 0) parts.push('<button class="btn btn-quiet danger" data-d="cancel">Cancel order…</button>');
    act.innerHTML = parts.join('');
  }
  mo.root.addEventListener('click', async e => {
    const b = e.target.closest('[data-d]'); if (!b) return; const d = b.dataset.d;
    if (d === 'receipt') showReceipt(m);
    else if (d === 'retry') { await retry(o.id); mo.close(); load(); }
    else if (d === 'discard') { mo.close(); syncAction('discard', o.id); }
    else if (d === 'paycash' || d === 'payupi') confirmPayment(o, d === 'paycash' ? 'cash' : 'upi', mo);
    else if (d === 'cancel') cancelFlow(o, mo);
    else if (d === 'refund') refundFlow(o, mo);
  });
}
async function confirmPayment(o, method, mo) {
  try { await rpc('confirm_order_payment', { p_order_id: o.id, p_method: method }); mo.close(); playSuccess(o.id); toast(`${METHOD[method]} payment confirmed`, 'success'); emit('wcc:data-changed', { source: 'confirm' }); load(); }
  catch (e) { toast(e.message, 'error'); }
}
function reasonModal({ title, lead, confirmText, extra = '', onSubmit }) {
  const m = modal(`<form novalidate><div class="modal-body"><h2>${esc(title)}</h2><p class="muted">${lead}</p>${extra}
    <div class="field"><label for="rr">Reason (required)</label><textarea class="input" id="rr" rows="2" maxlength="200"></textarea></div><div class="form-err" id="rerr" role="alert"></div></div>
    <div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>Back</button><button class="btn btn-danger" type="submit">${esc(confirmText)}</button></div></form>`, { cls: 'modal-sm' });
  m.$('form').addEventListener('submit', async e => { e.preventDefault(); const reason = m.$('#rr').value.trim(); const err = m.$('#rerr'); err.textContent = '';
    if (reason.length < 3) { err.textContent = 'Enter a reason (at least 3 characters).'; return; }
    const r = await onSubmit(reason, m, err); if (r === false) return; });
  return m;
}
function cancelFlow(o, detail) {
  reasonModal({ title: `Cancel ${o.order_number}?`, lead: `This voids the ${inr(o.total)} sale. It stays in order history but is not counted as revenue.`, confirmText: 'Cancel order',
    onSubmit: async (reason, m, err) => {
      const ok = await confirmDialog({ title: 'Cancel this order?', message: 'This cannot be undone.', confirmText: 'Yes, cancel order', danger: true, cancelText: 'Go back' }); if (!ok) return false;
      try { await rpc('cancel_order', { p_order_id: o.id, p_reason: reason }); m.close(); detail.close(); toast('Order cancelled', 'success'); emit('wcc:data-changed', { source: 'cancel' }); load(); }
      catch (e) { err.textContent = e.message; return false; }
    } });
}
function refundFlow(o, detail) {
  const left = Math.round((Number(o.total) - Number(o.refunded_total)) * 100);
  const extra = `<div class="kv"><span>Order total</span><b>${inr(o.total)}</b></div><div class="kv"><span>Already refunded</span><b>${inr(o.refunded_total)}</b></div><div class="kv"><span>Can still refund</span><b>${fmtP(left)}</b></div>
    <div class="seg wide" style="margin:10px 0"><button type="button" data-rt="full" class="on">Full (${fmtP(left)})</button><button type="button" data-rt="partial">Partial</button></div>
    <div class="field" id="amtWrap" hidden><label for="ramt">Refund amount (₹)</label><input class="input" id="ramt" inputmode="decimal" autocomplete="off"></div>`;
  let kind = 'full';
  const m = reasonModal({ title: `Refund ${o.order_number}`, lead: 'Refunds are recorded separately from expenses and reduce net sales.', confirmText: 'Review refund', extra,
    onSubmit: async (reason, mm, err) => {
      const amt = kind === 'full' ? left : parsePaise(mm.$('#ramt').value);
      if (!amt || amt <= 0) { err.textContent = 'Enter a refund amount greater than 0.'; return false; }
      if (amt > left) { err.textContent = `Refund cannot be more than ${fmtP(left)}.`; return false; }
      const ok = await confirmDialog({ title: `Refund ${fmtP(amt)}?`, message: `Return ${fmtP(amt)} by ${METHOD[o.payment_method]} for order ${o.order_number}. This cannot be undone.`, confirmText: 'Record refund', danger: true, cancelText: 'Go back' }); if (!ok) return false;
      try { await rpc('refund_order', { p_order_id: o.id, p_amount: amt / 100, p_reason: reason }); mm.close(); detail.close(); toast('Refund recorded', 'success'); emit('wcc:data-changed', { source: 'refund' }); load(); }
      catch (e) { err.textContent = e.message; return false; }
    } });
  m.root.addEventListener('click', e => { const b = e.target.closest('[data-rt]'); if (!b) return; kind = b.dataset.rt;
    m.$$('[data-rt]').forEach(x => x.classList.toggle('on', x === b)); m.$('#amtWrap').hidden = kind === 'full'; if (kind === 'partial') m.$('#ramt').focus(); });
}
async function exportList(fmt) {
  const rows = list.filter(o => !o._local);
  if (!rows.length) return toast('No orders to export', 'error');
  const from = f.from ? parseYmd(f.from) : new Date(Math.min(...rows.map(o => new Date(o.created_at))));
  const to = f.to ? parseYmd(f.to) : new Date(Math.max(...rows.map(o => new Date(o.created_at))));
  const range = rangeFor('custom', ymd(from), ymd(to)); range.label = f.from || f.to ? 'Filtered orders' : 'All orders';
  try { await doExport(specOrders(rows, range), fmt); } catch (e) { toast('Export failed: ' + e.message, 'error'); }
}
