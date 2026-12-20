// Quick Sale: product buttons, cart, discounts, payment confirmation.
import { getProducts } from './products.js';
import { saveOrder } from './offline.js';
import { calcOrder } from './calc.js';
import { showReceipt, receiptFromPayload } from './receipts.js';
import { playSuccess } from './sound.js';
import { $, $$, esc, inr, fmtP, toPaise, parsePaise, toast, uuid, newOrderNumber, pluralize, emit } from './util.js';

const KEY = 'wcc_cart';
const fresh = () => ({ attemptId: uuid(), orderNumber: newOrderNumber(), createdAt: null, lines: {}, discount: { type: 'none', value: 0 }, method: null });
let state = (() => { try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.attemptId && s.lines) return s; } catch { /* new cart */ } return fresh(); })();
let products = [], submitting = false, customType = 'fixed';
const save = () => localStorage.setItem(KEY, JSON.stringify(state));
const lines = () => Object.values(state.lines);
const calc = () => calcOrder(lines().map(l => ({ price: l.price, profit: l.profit, qty: l.qty })), state.discount);
const root = () => $('#page-sale');

export function init() {
  root().innerHTML = `<div class="sale">
    <section class="sale-products" aria-label="Products"><div id="productGrid" class="product-grid"></div></section>
    <aside class="cart" id="cart" aria-label="Current order">
      <div class="cart-head"><h2>Current order</h2><button class="icon-btn-dk" data-act="closeCart" aria-label="Close order panel">✕</button></div>
      <div class="cart-scroll"><div id="cartLines"></div>
        <div class="disc"><div class="disc-title">Discount</div>
          <div class="chips" id="discChips">
            <button class="chip" data-disc="fixed:500">₹5</button><button class="chip" data-disc="fixed:1000">₹10</button><button class="chip" data-disc="fixed:2000">₹20</button>
            <button class="chip" data-disc="percent:5">5%</button><button class="chip" data-disc="percent:10">10%</button><button class="chip" data-act="customDisc">Custom</button></div>
          <div class="disc-custom" id="discCustom" hidden><div class="seg"><button type="button" data-dt="fixed" class="on">₹</button><button type="button" data-dt="percent">%</button></div>
            <input class="input" id="discInput" inputmode="decimal" placeholder="Amount" autocomplete="off"><button class="btn btn-primary" data-act="applyCustom">Apply</button></div>
          <div id="discMsg" class="form-err" role="alert"></div></div></div>
      <div class="cart-foot"><div class="totals" id="totals"></div>
        <div class="pay-methods" id="payMethods" role="group" aria-label="Payment method"><button data-pay="cash">Cash</button><button data-pay="upi">UPI</button></div>
        <button class="btn btn-primary btn-lg btn-block" id="confirmBtn">Choose Cash or UPI</button>
        <div class="cart-secondary"><button class="btn btn-ghost" id="holdBtn">Save as pending</button><button class="btn btn-quiet danger" id="clearBtn">Clear order</button></div></div>
    </aside>
    <button class="cart-bar" id="cartBar" data-act="openCart"></button></div>`;
  const r = root();
  $('#productGrid', r).addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) add(b.dataset.id); });
  $('#cartLines', r).addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return; const l = state.lines[b.dataset.id]; if (!l) return;
    if (b.dataset.act === 'inc') l.qty = Math.min(999, l.qty + 1);
    else if (b.dataset.act === 'dec') { l.qty -= 1; if (l.qty <= 0) delete state.lines[l.id]; }
    else if (b.dataset.act === 'rm') delete state.lines[l.id];
    changed();
  });
  r.addEventListener('click', e => {
    const b = e.target.closest('[data-act],[data-disc],[data-pay],[data-dt]'); if (!b) return;
    if (b.dataset.disc) setChip(b.dataset.disc);
    else if (b.dataset.pay) { state.method = state.method === b.dataset.pay ? null : b.dataset.pay; changed(); }
    else if (b.dataset.dt) { customType = b.dataset.dt; $$('[data-dt]', r).forEach(x => x.classList.toggle('on', x === b)); $('#discInput').placeholder = customType === 'fixed' ? 'Amount in ₹' : 'Percent'; }
    else if (b.dataset.act === 'customDisc') { const c = $('#discCustom'); c.hidden = !c.hidden; if (!c.hidden) $('#discInput').focus(); }
    else if (b.dataset.act === 'applyCustom') applyCustom();
    else if (b.dataset.act === 'openCart') $('#cart').classList.add('open');
    else if (b.dataset.act === 'closeCart') $('#cart').classList.remove('open');
  });
  $('#discInput', r).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyCustom(); } });
  $('#confirmBtn', r).addEventListener('click', () => submit(true));
  $('#holdBtn', r).addEventListener('click', () => submit(false));
  $('#clearBtn', r).addEventListener('click', clearCart);
  window.addEventListener('wcc:products', () => { if (root().classList.contains('active')) show(); });
}
export async function show() {
  try { products = await getProducts({ force: navigator.onLine }); } catch { products = await getProducts(); }
  renderAll();
}
function renderProducts() {
  const g = $('#productGrid');
  if (!products.length) { g.innerHTML = `<div class="card empty" style="grid-column:1/-1"><h3>No products yet</h3><p>Add your menu items first.</p><a class="btn btn-primary" href="#products">Go to Products</a></div>`; return; }
  g.innerHTML = products.map(p => { const q = state.lines[p.id]?.qty || 0;
    return `<button class="prod${q ? ' in' : ''}" data-id="${p.id}"><span class="prod-name">${esc(p.name)}</span><span class="prod-pr">${inr(p.selling_price)}</span>${q ? `<span class="badge">${q}</span>` : ''}</button>`; }).join('');
}
function renderCart() {
  const c = calc(), ls = lines(), cur = $('#cartLines');
  cur.innerHTML = ls.length ? ls.map(l => `<div class="line"><div class="line-main"><b>${esc(l.name)}</b><small>${fmtP(l.price)} each</small></div>
    <div class="qty"><button data-act="dec" data-id="${l.id}" aria-label="Decrease ${esc(l.name)}">−</button><span>${l.qty}</span><button data-act="inc" data-id="${l.id}" aria-label="Increase ${esc(l.name)}">+</button></div>
    <div class="line-tot">${fmtP(l.price * l.qty)}</div><button class="line-x" data-act="rm" data-id="${l.id}" aria-label="Remove ${esc(l.name)}">✕</button></div>`).join('')
    : `<div class="empty"><p>Tap a product to start an order.</p></div>`;
  $$('#discChips [data-disc]').forEach(b => b.classList.toggle('on', b.dataset.disc === `${state.discount.type}:${state.discount.value}` && state.discount.type !== 'none'));
  $('#discMsg').textContent = c.error || '';
  $('#totals').innerHTML = `<div><span>Subtotal</span><span>${fmtP(c.subtotal)}</span></div>${c.discount ? `<div class="disc-line"><span>Discount${state.discount.type === 'percent' ? ` (${state.discount.value}%)` : ''} <button class="link" data-disc="none">remove</button></span><span>-${fmtP(c.discount)}</span></div>` : ''}<div class="grand"><span>Total</span><span>${fmtP(c.total)}</span></div>`;
  $$('#payMethods [data-pay]').forEach(b => b.classList.toggle('on', b.dataset.pay === state.method));
  const btn = $('#confirmBtn'), ok = ls.length && !c.error && !submitting;
  btn.disabled = !(ok && state.method); btn.textContent = submitting ? 'Saving…' : state.method ? `Confirm ${state.method === 'cash' ? 'cash' : 'UPI'} payment · ${fmtP(c.total)}` : 'Choose Cash or UPI';
  $('#holdBtn').disabled = !ok; $('#clearBtn').disabled = !ls.length || submitting;
  const bar = $('#cartBar'); bar.hidden = !ls.length; bar.innerHTML = `<span>Review order · ${pluralize(c.itemCount, 'item')}</span><b>${fmtP(c.total)}</b>`;
}
function renderAll() { renderProducts(); renderCart(); }
function changed() { save(); renderAll(); }
function add(id) {
  const p = products.find(x => x.id === id); if (!p) return;
  const l = state.lines[id] ||= { id, name: p.name, price: toPaise(p.selling_price), profit: toPaise(p.profit_per_item), qty: 0 };
  l.qty = Math.min(999, l.qty + 1); changed();
}
function setChip(v) {
  if (v === 'none' || `${state.discount.type}:${state.discount.value}` === v) state.discount = { type: 'none', value: 0 };
  else { const [t, n] = v.split(':'); state.discount = { type: t, value: Number(n) }; }
  changed();
}
function applyCustom() {
  const raw = $('#discInput').value.trim(), msg = $('#discMsg');
  let v = null;
  if (customType === 'fixed') v = parsePaise(raw); else if (/^\d+(\.\d{1,2})?$/.test(raw)) v = parseFloat(raw);
  if (v === null || v <= 0) { msg.textContent = 'Enter a valid discount greater than 0.'; return; }
  const prev = state.discount;
  state.discount = { type: customType, value: v };
  const c = calc(); if (c.error) { state.discount = prev; msg.textContent = c.error; return; }
  $('#discInput').value = ''; $('#discCustom').hidden = true; changed();
}
function clearCart() { if (!lines().length) return; state = fresh(); changed(); toast('Order cleared'); }

async function submit(paid) {
  if (submitting) return;                                   // blocks repeated taps
  const ls = lines(), c = calc();
  if (!ls.length) return; if (c.error) return toast(c.error, 'error');
  if (paid && !state.method) return toast('Choose Cash or UPI first', 'error');
  submitting = true; renderCart();
  state.createdAt ||= new Date().toISOString(); save();
  const payload = { id: state.attemptId, order_number: state.orderNumber, created_at: state.createdAt,
    items: ls.map(l => ({ product_id: l.id, name: l.name, price: l.price / 100, profit: l.profit / 100, qty: l.qty })),
    discount_type: state.discount.type, discount_value: state.discount.type === 'fixed' ? state.discount.value / 100 : state.discount.value,
    payment_method: state.method, payment_status: paid ? 'paid' : 'pending' };
  try {
    const rec = await saveOrder(payload);
    if (rec.state === 'failed') { toast(`Order was not saved: ${rec.error}`, 'error'); return; }
    const model = receiptFromPayload(payload, rec);
    state = fresh(); save(); $('#cart').classList.remove('open'); renderAll();
    if (paid) playSuccess(payload.id);                      // only after the order is durably recorded
    emit('wcc:data-changed', { source: 'sale' });
    showReceipt(model, { success: true });
  } catch (e) { toast('Could not save the order: ' + e.message, 'error'); }
  finally { submitting = false; renderCart(); }
}
