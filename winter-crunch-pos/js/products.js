// Product management. Cost price and margin are derived from selling price and profit per item.
import { sb, run } from './database.js';
import { kvGet, kvSet } from './offline.js';
import { $, esc, inr, toast, modal, confirmDialog, parsePaise, margin, fmtP, isOnline, emit } from './util.js';

let products = [];
let loaded = false;
export const getCached = () => products;

export async function getProducts({ force = false } = {}) {
  if (loaded && !force) return products;
  if (isOnline()) {
    try {
      products = await run(sb.from('products').select('*').is('deleted_at', null).order('sort_order').order('created_at'));
      await kvSet('products', products); loaded = true; return products;
    } catch (e) { if (e.kind !== 'network') throw e; }
  }
  products = (await kvGet('products').catch(() => null)) || []; loaded = true;
  return products;
}

const root = () => $('#page-products');
export function init() {
  root().innerHTML = `<div class="page-head"><h1>Products</h1><button class="btn btn-primary" id="addProd">+ Add product</button></div><div id="prodList"></div>`;
  $('#addProd').addEventListener('click', () => openForm());
  $('#prodList').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const p = products.find(x => x.id === b.dataset.id);
    if (b.dataset.act === 'edit') openForm(p); else if (b.dataset.act === 'del') remove(p);
  });
}
export async function show() {
  $('#prodList').innerHTML = '<div class="spinner"></div>';
  try { await getProducts({ force: true }); } catch (e) { toast(e.message, 'error'); }
  render();
}
function render() {
  const el = $('#prodList');
  if (!products.length) { el.innerHTML = `<div class="card"><div class="empty"><h3>No products yet</h3><p>Add what you sell, with its price and your profit on each item.</p></div></div>`; return; }
  el.innerHTML = `<div class="prod-cards">${products.map(p => `
    <div class="card prod-card"><div class="prod-top"><h3>${esc(p.name)}</h3><b class="prod-price">${inr(p.selling_price)}</b></div>
      <div class="prod-stats"><span>Profit <b>${inr(p.profit_per_item)}</b></span><span>Cost <b>${inr(p.cost_price)}</b></span><span>Margin <b>${margin(p.profit_per_item, p.selling_price)}%</b></span></div>
      <div class="btn-row"><button class="btn btn-ghost" data-act="edit" data-id="${p.id}">Edit</button><button class="btn btn-quiet danger" data-act="del" data-id="${p.id}">Delete</button></div></div>`).join('')}</div>`;
}
function needOnline() { if (!isOnline()) { toast('Connect to the internet to change products', 'error'); return false; } return true; }

function openForm(p) {
  if (!needOnline()) return;
  const m = modal(`<form id="pf" novalidate><div class="modal-body"><h2>${p ? 'Edit product' : 'Add product'}</h2>
    <div class="field"><label for="pn">Product name</label><input class="input" id="pn" maxlength="60" value="${esc(p?.name || '')}" autocomplete="off"></div>
    <div class="field"><label for="pp">Selling price (₹)</label><input class="input" id="pp" inputmode="decimal" value="${p ? Number(p.selling_price) : ''}" autocomplete="off"></div>
    <div class="field"><label for="pr">Profit per item (₹)</label><input class="input" id="pr" inputmode="decimal" value="${p ? Number(p.profit_per_item) : ''}" autocomplete="off"></div>
    <div class="calc-box" id="pcalc">Enter a price and profit to see cost and margin.</div><div class="form-err" id="perr" role="alert"></div></div>
    <div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit" id="psave">${p ? 'Save changes' : 'Add product'}</button></div></form>`);
  const calc = () => {
    const price = parsePaise(m.$('#pp').value), prof = parsePaise(m.$('#pr').value);
    const box = m.$('#pcalc');
    if (price === null || prof === null) { box.textContent = 'Enter a price and profit to see cost and margin.'; return null; }
    if (price <= 0) { box.textContent = 'Selling price must be more than 0.'; return null; }
    if (prof > price) { box.textContent = 'Profit cannot be more than the selling price.'; return null; }
    box.innerHTML = `Cost price <b>${fmtP(price - prof)}</b> · Profit margin <b>${margin(prof, price)}%</b>`;
    return { price, prof };
  };
  m.$('#pp').addEventListener('input', calc); m.$('#pr').addEventListener('input', calc); calc();
  m.$('#pf').addEventListener('submit', async e => {
    e.preventDefault();
    const name = m.$('#pn').value.trim(), err = m.$('#perr'); err.textContent = '';
    if (!name) { err.textContent = 'Enter a product name.'; return; }
    const v = calc(); if (!v) { err.textContent = 'Check the price and profit. Use numbers with up to 2 decimals; profit cannot exceed price.'; return; }
    const btn = m.$('#psave'); btn.disabled = true;
    try {
      const row = { name, selling_price: v.price / 100, profit_per_item: v.prof / 100 };
      if (p) await run(sb.from('products').update(row).eq('id', p.id)); else await run(sb.from('products').insert(row));
      m.close(); await getProducts({ force: true }); render(); emit('wcc:products'); toast(p ? 'Product updated' : 'Product added', 'success');
    } catch (ex) {
      err.textContent = ex.code === '23505' ? 'A product with this name already exists.' : ex.message; btn.disabled = false;
    }
  });
}
async function remove(p) {
  if (!needOnline()) return;
  const ok = await confirmDialog({ title: `Delete ${p.name}?`, message: 'It will no longer appear in Quick Sale. Past orders and reports keep it.', confirmText: 'Delete', danger: true });
  if (!ok) return;
  try { await run(sb.from('products').update({ deleted_at: new Date().toISOString() }).eq('id', p.id)); await getProducts({ force: true }); render(); emit('wcc:products'); toast('Product deleted', 'success'); }
  catch (e) { toast(e.message, 'error'); }
}
