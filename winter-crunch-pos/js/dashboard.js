// Live dashboard: figures come from the database report function (today, local day).
import { sb, run, rpc } from './database.js';
import { kvGet, kvSet, outboxAll } from './offline.js';
import { $, esc, inr, fmtTime, isOnline, rangeFor, pluralize, fmtDateTime } from './util.js';
import { STATUS_LABEL } from './receipts.js';

const root = () => $('#page-dashboard');
let timer;
export function init() {
  root().innerHTML = `<div class="page-head"><h1>Dashboard</h1><button class="btn btn-ghost sm" id="dashRefresh">Refresh</button></div><div id="dashBody"></div>`;
  $('#dashRefresh').addEventListener('click', load);
  root().addEventListener('click', e => { if (e.target.closest('[data-go]')) location.hash = '#orders'; });
  window.addEventListener('wcc:data-changed', () => { if (root().classList.contains('active')) load(); });
  window.addEventListener('wcc:sync', () => { if (root().classList.contains('active')) load(); });
}
export function show() { load(); clearInterval(timer); timer = setInterval(() => { if (root().classList.contains('active') && isOnline()) load(); }, 30000); }
export function hide() { clearInterval(timer); }

async function load() {
  const body = $('#dashBody'); if (!body.innerHTML) body.innerHTML = '<div class="spinner"></div>';
  const g = rangeFor('today');
  let rep = null, recent = [], stale = null;
  if (isOnline()) {
    try {
      [rep, recent] = await Promise.all([
        rpc('get_report', { p_from: g.fromISO, p_to: g.toISO, p_from_date: g.fromYmd, p_to_date: g.toYmd }),
        run(sb.from('orders').select('id,order_number,created_at,total,payment_method,payment_status,status').order('created_at', { ascending: false }).limit(8))]);
      await kvSet('dash', { rep, recent, at: new Date().toISOString(), day: g.fromYmd });
    } catch (e) { if (e.kind !== 'network') { body.innerHTML = `<div class="card empty"><h3>Could not load the dashboard</h3><p>${esc(e.message)}</p></div>`; return; } }
  }
  if (!rep) { const c = await kvGet('dash').catch(() => null); if (c && c.day === g.fromYmd) { rep = c.rep; recent = c.recent; stale = c.at; } }
  const local = (await outboxAll()).filter(r => r.state !== 'synced');
  const localTot = local.reduce((s, r) => s + r.payload.items.reduce((a, i) => a + i.price * i.qty, 0), 0);
  const S = (l, v, cls = '') => `<div class="stat ${cls}"><div class="label">${l}</div><div class="value">${v}</div></div>`;
  let html = '';
  if (local.length) html += `<div class="note warn">${pluralize(local.length, 'order')} saved on this device but not uploaded yet. They are not in the figures below until they sync.</div>`;
  if (!rep) { body.innerHTML = html + `<div class="card empty"><h3>No figures available offline</h3><p>Reconnect to see today's totals. You can still take orders in Quick Sale.</p></div>`; return; }
  if (stale) html += `<div class="note">Offline. Showing figures last updated ${esc(fmtDateTime(stale))}.</div>`;
  const best = (rep.products || []).find(p => p.qty > 0);
  html += `<div class="stats">${S("Today's total sales", inr(rep.net_sales), 'accent')}${S('Total orders', rep.completed_orders)}${S('Items sold', rep.items_sold)}${S('Cash collected', inr(rep.cash_collected))}${S('UPI collected', inr(rep.upi_collected))}
    ${S('Gross profit', inr(rep.gross_profit))}${S('Total expenses', inr(rep.expenses))}${S('Net profit', inr(rep.net_profit), rep.net_profit < 0 ? 'neg' : '')}${S('Best-selling product', best ? `${esc(best.name)} <small>×${best.qty}</small>` : 'None yet')}
    ${rep.pending_count ? S('Pending payments', `${inr(rep.pending_amount)} <small>${rep.pending_count} order${rep.pending_count > 1 ? 's' : ''}</small>`, 'warnbox') : ''}</div>
    <h2 style="margin:18px 0 8px">Recent orders</h2>`;
  html += recent.length ? `<div class="rows">${recent.map(o => `<button class="row-card" data-go><div class="row-top"><b>${esc(o.order_number)}</b><b>${inr(o.total)}</b></div><div class="row-sub"><span>${esc(fmtTime(o.created_at))}</span><span>${{ cash: 'Cash', upi: 'UPI' }[o.payment_method] || 'Unpaid'}</span><span>${STATUS_LABEL[o.status]}</span></div></button>`).join('')}</div>`
    : `<div class="card"><div class="empty"><h3>No orders yet</h3><p>Orders appear here as soon as you take them in Quick Sale.</p></div></div>`;
  body.innerHTML = html;
}
