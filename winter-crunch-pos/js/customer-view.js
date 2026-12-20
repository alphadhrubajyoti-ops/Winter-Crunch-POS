// Customer-facing receipt layout. Pure rendering: used on the admin phone and on the separate display page.
import { esc, inr, fmtDateTime } from './util.js';

const label = m => ({ cash: 'Cash', upi: 'UPI' }[m] || '');
export function customerHTML(model) {
  const b = model.brand || {}, r = model.receipt;
  const head = `<div class="cv-brand"><img src="${esc(b.logo || 'assets/logo.svg')}" alt=""><div><div class="cv-name">${esc(b.name || 'Winter Crunch Cafe')}</div>${b.event ? `<div class="cv-event">${esc(b.event)}</div>` : ''}</div></div>`;
  if (!r) return `<div class="cv">${head}<div class="cv-idle"><h1>Welcome!</h1><p>Your order will appear here.</p></div></div>`;
  const rows = r.items.map(i => `<div class="cv-row"><div><b>${esc(i.name)}</b><span>${i.qty} × ${inr(i.price)}</span></div><div>${inr(i.total)}</div></div>`).join('');
  const status = r.paymentStatus || '';
  return `<div class="cv">${head}
    <div class="cv-meta"><span>Order <b>${esc(r.number)}</b></span><span>${esc(fmtDateTime(r.created_at))}</span></div>
    <div class="cv-items">${rows}</div>
    <div class="cv-sum">
      ${r.discount > 0 ? `<div class="cv-line"><span>Subtotal</span><span>${inr(r.subtotal)}</span></div><div class="cv-line disc"><span>Discount${r.discountLabel ? ' (' + esc(r.discountLabel) + ')' : ''}</span><span>-${inr(r.discount)}</span></div>` : ''}
      <div class="cv-total"><span>Total</span><span>${inr(r.total)}</span></div>
    </div>
    <div class="cv-pay">${label(r.method) ? `<span>Paid by <b>${label(r.method)}</b></span>` : ''}<span class="cv-badge ${status === 'Paid' ? 'ok' : 'warn'}">${esc(status)}</span></div>
    ${b.footer ? `<div class="cv-foot">${esc(b.footer)}</div>` : ''}</div>`;
}
