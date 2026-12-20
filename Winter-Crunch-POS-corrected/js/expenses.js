// Expense management with custom categories. Expenses are voided (with a reason), never deleted.
import { sb, run, rpc } from './database.js';
import { specExpenses, doExport } from './export.js';
import { $, esc, inr, fmtDate, modal, confirmDialog, toast, isOnline, parsePaise, ymd, emit, rangeFor, pluralize, addDays } from './util.js';

let cats = [], items = [];
let f = { range: 'month', from: ymd(new Date()), to: ymd(new Date()), cat: '', showVoid: true };
const root = () => $('#page-expenses');
const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']];
const rng = () => rangeFor(f.range, f.from, f.to);

export function init() {
  root().innerHTML = `<div class="page-head"><h1>Expenses</h1><div class="btn-row"><button class="btn btn-ghost" data-e="cats">Categories</button><button class="btn btn-primary" data-e="add">+ Add expense</button></div></div>
    <div class="card filters"><div class="chips" id="eRanges">${RANGES.map(([k, l]) => `<button class="chip" data-range="${k}">${l}</button>`).join('')}</div>
      <div class="filter-row" id="eCustom" hidden><div class="field"><label for="efrom">From</label><input class="input" type="date" id="efrom"></div><div class="field"><label for="eto">To</label><input class="input" type="date" id="eto"></div></div>
      <div class="filter-row"><div class="field"><label for="ecat">Category</label><select class="input" id="ecat"></select></div>
      <label class="switch inline"><input type="checkbox" id="evoid" checked><span>Show voided</span></label></div></div>
    <div id="eSummary"></div><div id="eList"></div>`;
  const r = root();
  r.addEventListener('click', e => {
    const b = e.target.closest('[data-e],[data-range],[data-act]'); if (!b) return;
    if (b.dataset.range) { f.range = b.dataset.range; load(); }
    else if (b.dataset.e === 'add') openForm(); else if (b.dataset.e === 'cats') openCats();
    else if (b.dataset.e === 'csv' || b.dataset.e === 'pdf') exp(b.dataset.e);
    else if (b.dataset.act) { const x = items.find(i => i.id === b.dataset.id); if (b.dataset.act === 'edit') openForm(x); else voidFlow(x); }
  });
  $('#efrom', r).addEventListener('change', e => { f.from = e.target.value; if (f.to < f.from) f.to = f.from; load(); });
  $('#eto', r).addEventListener('change', e => { f.to = e.target.value; if (f.to < f.from) f.from = f.to; load(); });
  $('#ecat', r).addEventListener('change', e => { f.cat = e.target.value; load(); });
  $('#evoid', r).addEventListener('change', e => { f.showVoid = e.target.checked; render(); });
}
export async function show() { await loadCats(); load(); }
async function loadCats() {
  if (!isOnline()) return;
  try { cats = await run(sb.from('expense_categories').select('*').order('name')); } catch { /* keep old */ }
  const sel = $('#ecat'); sel.innerHTML = `<option value="">All categories</option>${cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}`; sel.value = f.cat;
}
async function load() {
  const r = root(); $('#eRanges', r).querySelectorAll('[data-range]').forEach(b => b.classList.toggle('on', b.dataset.range === f.range));
  $('#eCustom', r).hidden = f.range !== 'custom'; $('#efrom', r).value = f.from; $('#eto', r).value = f.to;
  if (!isOnline()) { $('#eList').innerHTML = '<div class="card empty"><h3>You are offline</h3><p>Expenses need an internet connection.</p></div>'; $('#eSummary').innerHTML = ''; return; }
  $('#eList').innerHTML = '<div class="spinner"></div>';
  const g = rng();
  try {
    let q = sb.from('expenses').select('*, expense_categories(name)').gte('expense_date', g.fromYmd).lte('expense_date', g.toYmd).order('expense_date', { ascending: false }).order('created_at', { ascending: false });
    if (f.cat) q = q.eq('category_id', f.cat);
    items = await run(q);
  } catch (e) { $('#eList').innerHTML = `<div class="card empty"><h3>Could not load expenses</h3><p>${esc(e.message)}</p></div>`; return; }
  render();
}
function render() {
  const live = items.filter(i => !i.is_void), total = live.reduce((s, i) => s + Math.round(Number(i.amount) * 100), 0);
  $('#eSummary').innerHTML = `<div class="stats"><div class="stat accent"><div class="label">Total expenses</div><div class="value">${inr(total / 100)}</div></div><div class="stat"><div class="label">Entries</div><div class="value">${live.length}</div></div></div>
    <div class="btn-row" style="margin:10px 0"><button class="btn btn-ghost" data-e="csv">Export CSV</button><button class="btn btn-ghost" data-e="pdf">Export PDF</button></div>`;
  const shown = items.filter(i => f.showVoid || !i.is_void);
  $('#eList').innerHTML = shown.length ? `<div class="rows">${shown.map(i => `<div class="row-card static${i.is_void ? ' void' : ''}"><div class="row-top"><b>${esc(i.description || 'No description')}</b><b>${inr(i.amount)}</b></div>
    <div class="row-sub"><span>${esc(fmtDate(i.expense_date))}</span><span>${esc(i.expense_categories?.name || 'No category')}</span></div>
    ${i.is_void ? `<div class="pills"><span class="pill err">Void</span><span class="muted small">${esc(i.void_reason || '')}</span></div>` : `<div class="btn-row"><button class="btn btn-ghost sm" data-act="edit" data-id="${i.id}">Edit</button><button class="btn btn-quiet danger sm" data-act="void" data-id="${i.id}">Void</button></div>`}</div>`).join('')}</div>`
    : `<div class="card"><div class="empty"><h3>No expenses in this period</h3><p>Add ingredients, packaging, transport or anything else you spend on.</p></div></div>`;
}
function needOnline() { if (!isOnline()) { toast('Connect to the internet to change expenses', 'error'); return false; } return true; }

function openForm(x) {
  if (!needOnline()) return;
  const m = modal(`<form novalidate><div class="modal-body"><h2>${x ? 'Edit expense' : 'Add expense'}</h2>
    <div class="field"><label for="xa">Amount (₹)</label><input class="input" id="xa" inputmode="decimal" value="${x ? Number(x.amount) : ''}" autocomplete="off"></div>
    <div class="field"><label for="xd">Date</label><input class="input" type="date" id="xd" value="${x ? x.expense_date : ymd(new Date())}"></div>
    <div class="field"><label for="xc">Category</label><select class="input" id="xc"><option value="">No category</option>${cats.map(c => `<option value="${c.id}" ${x?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="__new">+ New category…</option></select></div>
    <div class="field" id="xnWrap" hidden><label for="xn">New category name</label><input class="input" id="xn" maxlength="40" autocomplete="off"></div>
    <div class="field"><label for="xs">Description</label><input class="input" id="xs" maxlength="200" value="${esc(x?.description || '')}" autocomplete="off"></div>
    <div class="form-err" id="xerr" role="alert"></div></div>
    <div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit" id="xsave">${x ? 'Save changes' : 'Add expense'}</button></div></form>`);
  m.$('#xc').addEventListener('change', e => { m.$('#xnWrap').hidden = e.target.value !== '__new'; if (e.target.value === '__new') m.$('#xn').focus(); });
  m.$('form').addEventListener('submit', async e => {
    e.preventDefault(); const err = m.$('#xerr'); err.textContent = '';
    const amt = parsePaise(m.$('#xa').value); if (!amt || amt <= 0) { err.textContent = 'Enter an amount greater than 0 (up to 2 decimals).'; return; }
    const date = m.$('#xd').value; if (!date) { err.textContent = 'Choose a date.'; return; }
    const btn = m.$('#xsave'); btn.disabled = true;
    try {
      let cat = m.$('#xc').value || null;
      if (cat === '__new') {
        const name = m.$('#xn').value.trim(); if (!name) throw new Error('Enter a name for the new category.');
        const dup = cats.find(c => c.name.toLowerCase() === name.toLowerCase());
        if (dup) cat = dup.id; else { const c = await run(sb.from('expense_categories').insert({ name }).select().single()); cat = c.id; await loadCats(); }
      }
      const row = { amount: amt / 100, expense_date: date, category_id: cat, description: m.$('#xs').value.trim() };
      if (x) await run(sb.from('expenses').update(row).eq('id', x.id)); else await run(sb.from('expenses').insert(row));
      m.close(); toast(x ? 'Expense updated' : 'Expense added', 'success'); emit('wcc:data-changed', { source: 'expense' }); load();
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
  });
}
function voidFlow(x) {
  if (!needOnline()) return;
  const m = modal(`<form novalidate><div class="modal-body"><h2>Void this expense?</h2><p class="muted">${esc(x.description || 'Expense')} · ${inr(x.amount)}. It stays in the history but is no longer counted.</p>
    <div class="field"><label for="vr">Reason (required)</label><input class="input" id="vr" maxlength="200" autocomplete="off"></div><div class="form-err" id="verr" role="alert"></div></div>
    <div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>Back</button><button class="btn btn-danger" type="submit">Void expense</button></div></form>`, { cls: 'modal-sm' });
  m.$('form').addEventListener('submit', async e => {
    e.preventDefault(); const reason = m.$('#vr').value.trim();
    if (reason.length < 3) { m.$('#verr').textContent = 'Enter a reason (at least 3 characters).'; return; }
    try { await rpc('void_expense', { p_id: x.id, p_reason: reason }); m.close(); toast('Expense voided', 'success'); emit('wcc:data-changed', { source: 'expense' }); load(); }
    catch (ex) { m.$('#verr').textContent = ex.message; }
  });
}
function openCats() {
  if (!needOnline()) return;
  const m = modal(`<div class="modal-body"><h2>Expense categories</h2><p class="muted">Create your own. Categories used by expenses cannot be deleted.</p>
    <form id="cAdd" class="inline-form"><input class="input" id="cn" maxlength="40" placeholder="New category name" autocomplete="off"><button class="btn btn-primary" type="submit">Add</button></form>
    <div class="form-err" id="cerr" role="alert"></div><div id="cList"></div></div><div class="modal-foot"><button class="btn btn-primary" data-close>Done</button></div>`, { onClose: () => loadCats() });
  const draw = () => { m.$('#cList').innerHTML = cats.length ? cats.map(c => `<div class="cat-row" data-id="${c.id}"><input class="input" value="${esc(c.name)}" maxlength="40" aria-label="Category name"><button class="btn btn-ghost sm" data-c="save">Save</button><button class="btn btn-quiet danger sm" data-c="del">Delete</button></div>`).join('') : '<p class="muted">No categories yet.</p>'; };
  draw();
  m.$('#cAdd').addEventListener('submit', async e => { e.preventDefault(); const name = m.$('#cn').value.trim(); const err = m.$('#cerr'); err.textContent = ''; if (!name) return;
    try { await run(sb.from('expense_categories').insert({ name })); await loadCats(); m.$('#cn').value = ''; draw(); } catch (ex) { err.textContent = ex.code === '23505' ? 'That category already exists.' : ex.message; } });
  m.$('#cList').addEventListener('click', async e => {
    const b = e.target.closest('[data-c]'); if (!b) return; const row = b.closest('[data-id]'), id = row.dataset.id, err = m.$('#cerr'); err.textContent = '';
    try {
      if (b.dataset.c === 'save') { const name = row.querySelector('input').value.trim(); if (!name) { err.textContent = 'Name cannot be empty.'; return; } await run(sb.from('expense_categories').update({ name }).eq('id', id)); toast('Category renamed', 'success'); }
      else { const ok = await confirmDialog({ title: 'Delete category?', message: 'This only works if no expense uses it.', confirmText: 'Delete', danger: true }); if (!ok) return; await run(sb.from('expense_categories').delete().eq('id', id)); toast('Category deleted'); }
      await loadCats(); draw();
    } catch (ex) { err.textContent = ex.code === '23503' ? 'This category is used by expenses, so it cannot be deleted.' : ex.code === '23505' ? 'That name already exists.' : ex.message; }
  });
}
async function exp(fmt) {
  if (!items.length) return toast('No expenses to export', 'error');
  const g = rng(); try { await doExport(specExpenses(items, g), fmt); } catch (e) { toast('Export failed: ' + e.message, 'error'); }
}
