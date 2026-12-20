// Reports, exports and daily closing.
import { sb, run, rpc } from './database.js';
import { specSales, specProducts, specOrders, specExpenses, specClosing, doExport } from './export.js';
import { $, esc, inr, rangeFor, fmtDate, fmtDateTime, toast, isOnline, ymd, addDays, startOfDay, parseYmd, emit, confirmDialog, pluralize } from './util.js';

let f = { range: 'today', from: ymd(new Date()), to: ymd(new Date()) };
let rep = null, closeDate = ymd(new Date()), closeRep = null, closings = [];
const root = () => $('#page-reports');
const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']];
const rng = () => rangeFor(f.range, f.from, f.to);
const report = r => rpc('get_report', { p_from: r.fromISO, p_to: r.toISO, p_from_date: r.fromYmd, p_to_date: r.toYmd });

export function init() {
  root().innerHTML = `<div class="page-head"><h1>Reports</h1></div>
    <div class="card filters"><div class="chips" id="rRanges">${RANGES.map(([k, l]) => `<button class="chip" data-range="${k}">${l}</button>`).join('')}</div>
      <div class="filter-row" id="rCustom" hidden><div class="field"><label for="rfrom">From</label><input class="input" type="date" id="rfrom"></div><div class="field"><label for="rto">To</label><input class="input" type="date" id="rto"></div></div></div>
    <div id="rBody"></div>
    <section class="card" style="margin-top:14px"><h2>Export</h2><div id="rExports"></div></section>
    <section class="card" style="margin-top:14px"><h2>Daily closing</h2><div id="rClose"></div></section>`;
  const r = root();
  r.addEventListener('click', e => {
    const b = e.target.closest('[data-range],[data-x],[data-cl]'); if (!b) return;
    if (b.dataset.range) { f.range = b.dataset.range; load(); }
    else if (b.dataset.x) exportKind(b.dataset.x, b.dataset.f);
    else if (b.dataset.cl) closingAction(b.dataset.cl, b.dataset.id, b.dataset.f);
  });
  $('#rfrom', r).addEventListener('change', e => { f.from = e.target.value; if (f.to < f.from) f.to = f.from; load(); });
  $('#rto', r).addEventListener('change', e => { f.to = e.target.value; if (f.to < f.from) f.from = f.to; load(); });
  $('#rClose', r).addEventListener('change', e => { if (e.target.id === 'cDate' && e.target.value) { closeDate = e.target.value; loadClosing(); } });
  window.addEventListener('wcc:data-changed', () => { if (root().classList.contains('active')) { load(); } });
}
export function show() { load(); loadClosing(); }

async function load() {
  const r = root(); $('#rRanges', r).querySelectorAll('[data-range]').forEach(b => b.classList.toggle('on', b.dataset.range === f.range));
  $('#rCustom', r).hidden = f.range !== 'custom'; $('#rfrom', r).value = f.from; $('#rto', r).value = f.to;
  const body = $('#rBody'); renderExports();
  if (!isOnline()) { body.innerHTML = '<div class="card empty"><h3>You are offline</h3><p>Reports are calculated from the cloud records. Reconnect to view them.</p></div>'; return; }
  body.innerHTML = '<div class="spinner"></div>';
  try { rep = await report(rng()); } catch (e) { body.innerHTML = `<div class="card empty"><h3>Could not load the report</h3><p>${esc(e.message)}</p></div>`; return; }
  const g = rng(), list = rep.products || [], best = list.find(p => p.qty > 0), least = list.length ? list[list.length - 1] : null;
  const S = (l, v, cls = '') => `<div class="stat ${cls}"><div class="label">${l}</div><div class="value">${v}</div></div>`;
  body.innerHTML = `<p class="muted small">${esc(g.label)}: ${esc(fmtDate(g.from))}${g.fromYmd !== g.toYmd ? ' to ' + esc(fmtDate(addDays(g.to, -1))) : ''}</p>
    <h3 class="sec">Sales</h3><div class="stats">${S('Total gross sales', inr(rep.gross_sales))}${S('Total discounts', inr(rep.discounts))}${S('Total refunds', inr(rep.refunds), rep.refunds > 0 ? 'neg' : '')}${S('Net collected sales', inr(rep.net_sales), 'accent')}${S('Completed orders', rep.completed_orders)}${S('Total items sold', rep.items_sold)}</div>
    <h3 class="sec">Payments</h3><div class="stats">${S('Cash collected', inr(rep.cash_collected))}${S('UPI collected', inr(rep.upi_collected))}${S('Pending payments', inr(rep.pending_amount))}${S('Cancelled orders', rep.cancelled_count)}</div>
    <p class="muted small">Cash and UPI are shown after refunds. Pending payments are orders saved without payment.</p>
    <h3 class="sec">Profit</h3><div class="stats">${S('Gross profit', inr(rep.gross_profit))}${S('Total expenses', inr(rep.expenses))}${S('Net profit', inr(rep.net_profit), rep.net_profit < 0 ? 'neg' : 'accent')}</div>
    <p class="muted small">Gross profit = profit on items sold, minus discounts and refunds.</p>
    <h3 class="sec">Product performance</h3><div class="stats">${S('Best-selling', best ? `${esc(best.name)} <small>×${best.qty}</small>` : 'None yet')}${S('Least-selling', least && list.length > 1 ? `${esc(least.name)} <small>×${least.qty}</small>` : 'None yet')}</div>
    <div class="card table-wrap"><table class="tbl"><thead><tr><th>Product</th><th class="r">Sold</th><th class="r">Sales</th><th class="r">Profit</th></tr></thead><tbody>${list.length ? list.map(p => `<tr><td>${esc(p.name)}</td><td class="r">${p.qty}</td><td class="r">${inr(p.sales)}</td><td class="r">${inr(p.profit)}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">No products yet.</td></tr>'}</tbody></table></div>
    <p class="muted small">Product sales are before the order-level discount. Fully refunded orders are left out of product figures.</p>`;
}
function renderExports() {
  const rows = [['sales', 'Sales report'], ['products', 'Product-wise report'], ['orders', 'Order history'], ['expenses', 'Expense report']];
  $('#rExports').innerHTML = `<p class="muted small">For the selected period above.</p>${rows.map(([k, l]) => `<div class="exp-row"><span>${l}</span><span class="btn-row"><button class="btn btn-ghost sm" data-x="${k}" data-f="csv">CSV</button><button class="btn btn-ghost sm" data-x="${k}" data-f="pdf">PDF</button></span></div>`).join('')}`;
}
async function exportKind(kind, fmt) {
  if (!isOnline()) return toast('Connect to the internet to export', 'error');
  const g = rng();
  try {
    let spec;
    if (kind === 'sales' || kind === 'products') { const rp = rep || await report(g); spec = (kind === 'sales' ? specSales : specProducts)(rp, g); }
    else if (kind === 'orders') {
      const data = await run(sb.from('orders').select('*, order_items(*)').gte('created_at', g.fromISO).lt('created_at', g.toISO).order('created_at', { ascending: false }).limit(5000));
      if (!data.length) return toast('No orders in this period', 'error'); spec = specOrders(data, g);
    } else {
      const data = await run(sb.from('expenses').select('*, expense_categories(name)').gte('expense_date', g.fromYmd).lte('expense_date', g.toYmd).order('expense_date', { ascending: false }));
      if (!data.length) return toast('No expenses in this period', 'error'); spec = specExpenses(data, g);
    }
    await doExport(spec, fmt);
  } catch (e) { toast('Export failed: ' + e.message, 'error'); }
}

// ---------------- daily closing
async function loadClosing() {
  const box = $('#rClose');
  if (!isOnline()) { box.innerHTML = '<p class="muted">Daily closing needs an internet connection.</p>'; return; }
  const d = parseYmd(closeDate), r = rangeFor('custom', closeDate, closeDate);
  try { [closeRep, closings] = await Promise.all([report(r), run(sb.from('daily_closings').select('*').order('closing_date', { ascending: false }).order('created_at', { ascending: false }).limit(30))]); }
  catch (e) { box.innerHTML = `<p class="muted">Could not load: ${esc(e.message)}</p>`; return; }
  const c = closeRep, K = (l, v) => `<div class="kv"><span>${l}</span><b>${v}</b></div>`;
  box.innerHTML = `<div class="field"><label for="cDate">Opening date</label><input class="input" type="date" id="cDate" value="${closeDate}"></div>
    ${K('Total completed orders', c.completed_orders)}${K('Gross sales', inr(c.gross_sales))}${K('Discounts', '-' + inr(c.discounts))}${K('Refunds', '-' + inr(c.refunds))}${K('Net sales', inr(c.net_sales))}
    ${K('Cash collection', inr(c.cash_collected))}${K('UPI collection', inr(c.upi_collected))}${K('Total expenses', inr(c.expenses))}${K('Gross profit', inr(c.gross_profit))}${K('Net profit', `<span class="${c.net_profit < 0 ? 'neg-t' : ''}">${inr(c.net_profit)}</span>`)}
    <p class="summary-line">On ${esc(fmtDate(d))}: ${pluralize(c.completed_orders, 'completed order')}, net sales ${inr(c.net_sales)}, expenses ${inr(c.expenses)}, net profit ${inr(c.net_profit)}.</p>
    ${c.pending_count ? `<p class="note warn">${pluralize(c.pending_count, 'order')} (${inr(c.pending_amount)}) still waiting for payment on this day.</p>` : ''}
    <div class="field"><label for="cNotes">Notes (optional)</label><textarea class="input" id="cNotes" rows="2" maxlength="300"></textarea></div>
    <div class="btn-row"><button class="btn btn-primary" data-cl="close">Close day and save record</button><button class="btn btn-ghost" data-cl="pv" data-f="pdf">PDF</button><button class="btn btn-ghost" data-cl="pv" data-f="csv">CSV</button></div>
    <p class="muted small">Closing saves these figures as a record. The day is never closed automatically, and you can close it again if more orders come in.</p>
    <h3 class="sec">Saved closings</h3>${closings.length ? closings.map(x => `<div class="exp-row"><span><b>${esc(fmtDate(x.closing_date))}</b><br><small class="muted">Saved ${esc(fmtDateTime(x.created_at))} · net sales ${inr(x.net_sales)} · net profit ${inr(x.net_profit)}</small></span>
      <span class="btn-row"><button class="btn btn-ghost sm" data-cl="rec" data-id="${x.id}" data-f="pdf">PDF</button><button class="btn btn-ghost sm" data-cl="rec" data-id="${x.id}" data-f="csv">CSV</button></span></div>`).join('') : '<p class="muted">No closings saved yet.</p>'}`;
}
async function closingAction(kind, id, fmt) {
  try {
    if (kind === 'pv') { const notes = $('#cNotes')?.value.trim(); await doExport(specClosing(closeRep, closeDate, notes), fmt); }
    else if (kind === 'rec') { const x = closings.find(c => c.id === id); await doExport(specClosing({ ...x, products: x.snapshot?.products }, x.closing_date, x.notes), fmt); }
    else if (kind === 'close') {
      const ok = await confirmDialog({ title: `Close ${fmtDate(parseYmd(closeDate))}?`, message: 'This saves the closing figures as a permanent record.', confirmText: 'Close day' }); if (!ok) return;
      const r = rangeFor('custom', closeDate, closeDate);
      await rpc('close_day', { p_date: closeDate, p_from: r.fromISO, p_to: r.toISO, p_notes: $('#cNotes').value.trim() || null });
      toast('Daily closing saved', 'success'); await loadClosing();
    }
  } catch (e) { toast(e.message.includes('jsPDF') || e.message.startsWith('Could not load') ? 'Export failed: ' + e.message : e.message, 'error'); }
}
