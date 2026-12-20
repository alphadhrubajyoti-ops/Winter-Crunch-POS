// CSV (Excel / Google Sheets compatible) and branded PDF exports from one report "spec".
// spec = { filename, title, subtitle, landscape?, sections: [ {heading, head, rows, foot?} | {heading, lines:[...]} ] }
// A money cell is written {m: rupees}: CSV gets 123.45, PDF gets "Rs. 123.45".
import { settings, getLogoPng } from './settings.js';
import { loadScript, download, rs, fmtDate, fmtDateTime, ymd, addDays } from './util.js';

export const M = n => ({ m: Number(n) || 0 });
const isM = v => v && typeof v === 'object' && 'm' in v;
const csvCell = v => {
  if (isM(v)) return v.m.toFixed(2);
  if (v == null) return '';
  let s = String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;      // block spreadsheet formula injection
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export function toCSV(spec) {
  const out = [[spec.title], [spec.subtitle], []];
  spec.sections.forEach(s => {
    if (s.heading) out.push([s.heading]);
    if (s.lines) s.lines.forEach(l => out.push([l]));
    else { out.push(s.head); s.rows.forEach(r => out.push(r)); if (s.foot) out.push(s.foot); }
    out.push([]);
  });
  return '\ufeff' + out.map(r => r.map(csvCell).join(',')).join('\r\n');
}
const pcell = v => isM(v) ? rs(v.m) : v == null ? '' : String(v);

export function makePDF(jsPDF, spec, logo) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: spec.landscape ? 'landscape' : 'portrait' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M0 = 14;
  let y = 14, x = M0;
  if (logo) { doc.addImage(logo, 'PNG', M0, y - 4, 16, 16); x = M0 + 20; }
  doc.setFont('helvetica', 'bold').setFontSize(17).setTextColor(23, 75, 53).text(settings.cafe_name, x, y + 3);
  doc.setFontSize(12).setTextColor(183, 46, 50).text(spec.title, x, y + 10);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90).text(spec.subtitle, x, y + 15);
  doc.setFontSize(8).text('Generated ' + fmtDateTime(new Date().toISOString()), W - M0, y + 3, { align: 'right' });
  y += 24; doc.setDrawColor(183, 46, 50).setLineWidth(0.6).line(M0, y - 4, W - M0, y - 4);
  spec.sections.forEach(s => {
    if (y > H - 30) { doc.addPage(); y = 16; }
    if (s.heading) { doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(16, 52, 38).text(s.heading, M0, y); y += 3; }
    if (s.lines) { doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(40); s.lines.forEach(l => { const t = doc.splitTextToSize(l, W - 2 * M0); y += 5; doc.text(t, M0, y); y += 5 * (t.length - 1); }); y += 8; return; }
    const right = {}; s.rows.concat(s.foot ? [s.foot] : []).forEach(r => r.forEach((c, i) => { if (isM(c) || typeof c === 'number') right[i] = { halign: 'right' }; }));
    doc.autoTable({
      startY: y + 1, head: [s.head], body: s.rows.map(r => r.map(pcell)), foot: s.foot ? [s.foot.map(pcell)] : undefined, theme: 'grid', margin: { left: M0, right: M0 },
      headStyles: { fillColor: [23, 75, 53], textColor: 255, halign: 'left' }, footStyles: { fillColor: [245, 238, 223], textColor: [16, 52, 38], fontStyle: 'bold' },
      styles: { fontSize: 9, cellPadding: 2 }, columnStyles: right, alternateRowStyles: { fillColor: [250, 247, 240] },
      didParseCell: d => { if (d.section !== 'body' && right[d.column.index]) d.cell.styles.halign = 'right'; }
    });
    y = doc.lastAutoTable.finalY + 9;
  });
  const n = doc.internal.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(120).text(`${settings.cafe_name} · Page ${i} of ${n}`, W / 2, H - 8, { align: 'center' }); }
  return doc;
}
export async function doExport(spec, fmt) {
  if (fmt === 'csv') { download(spec.filename + '.csv', new Blob([toCSV(spec)], { type: 'text/csv;charset=utf-8' })); return; }
  await loadScript('js/vendor/jspdf.umd.min.js'); await loadScript('js/vendor/jspdf.plugin.autotable.min.js');
  const doc = makePDF(window.jspdf.jsPDF, spec, await getLogoPng());
  download(spec.filename + '.pdf', doc.output('blob'));
}

// ------------------------------------------------------------------ spec builders
const periodText = r => r.key === 'today' || r.key === 'yesterday' ? `${r.label}, ${fmtDate(r.from)}` : `${r.label}: ${fmtDate(r.from)} to ${fmtDate(addDays(r.to, -1))}`;
const stamp = r => `${r.fromYmd}_${r.toYmd}`;
const METHOD = { cash: 'Cash', upi: 'UPI' };

export function productRows(rep) { return (rep.products || []).map(p => [p.name, p.qty, M(p.sales), M(p.profit)]); }
export function productSection(rep) {
  const t = (rep.products || []).reduce((a, p) => ({ q: a.q + p.qty, s: a.s + Number(p.sales), p: a.p + Number(p.profit) }), { q: 0, s: 0, p: 0 });
  return { heading: 'Product-wise performance', head: ['Product', 'Qty sold', 'Sales', 'Profit'], rows: productRows(rep), foot: ['Total', t.q, M(t.s), M(t.p)] };
}
export function specSales(rep, range) {
  const bs = (rep.products || []).find(p => p.qty > 0);
  return { filename: `sales-report_${stamp(range)}`, title: 'Sales Report', subtitle: periodText(range), sections: [
    { heading: 'Sales', head: ['Measure', 'Value'], rows: [['Total gross sales', M(rep.gross_sales)], ['Total discounts', M(-rep.discounts)], ['Total refunds', M(-rep.refunds)], ['Net collected sales', M(rep.net_sales)], ['Completed orders', rep.completed_orders], ['Total items sold', rep.items_sold]] },
    { heading: 'Payments', head: ['Measure', 'Value'], rows: [['Cash collected (net of refunds)', M(rep.cash_collected)], ['UPI collected (net of refunds)', M(rep.upi_collected)], ['Pending payments', M(rep.pending_amount)], ['Pending orders', rep.pending_count], ['Cancelled orders', rep.cancelled_count]] },
    { heading: 'Profit', head: ['Measure', 'Value'], rows: [['Gross profit (after discounts and refunds)', M(rep.gross_profit)], ['Total expenses', M(rep.expenses)], ['Net profit', M(rep.net_profit)]] },
    { heading: 'Highlights', lines: [bs ? `Best-selling product: ${bs.name} (${bs.qty} sold)` : 'No products sold in this period.'] },
    productSection(rep)] };
}
export function specProducts(rep, range) {
  const list = rep.products || [], best = list.find(p => p.qty > 0), least = list.length ? list[list.length - 1] : null;
  return { filename: `product-report_${stamp(range)}`, title: 'Product-wise Report', subtitle: periodText(range), sections: [
    { heading: 'Highlights', lines: [best ? `Best-selling: ${best.name} (${best.qty})` : 'Best-selling: none yet', least ? `Least-selling: ${least.name} (${least.qty})` : 'Least-selling: none yet'] },
    productSection(rep)] };
}
export function specOrders(orders, range) {
  const live = orders.filter(o => o.status !== 'cancelled');
  const sum = k => live.reduce((a, o) => a + Number(o[k] || 0), 0);
  return { filename: `order-history_${stamp(range)}`, landscape: true, title: 'Order History', subtitle: periodText(range) + ' · totals exclude cancelled orders', sections: [{
    head: ['Order no.', 'Date and time', 'Items', 'Subtotal', 'Discount', 'Final amount', 'Refunded', 'Method', 'Payment', 'Status'],
    rows: orders.map(o => [o.order_number, fmtDateTime(o.created_at), (o.order_items || []).map(i => `${i.quantity} x ${i.product_name}`).join(', '), M(o.subtotal), M(o.discount_amount), M(o.total), M(o.refunded_total),
      METHOD[o.payment_method] || '-', o.payment_status, o.status.replace('_', ' ')]),
    foot: ['Total', '', `${live.length} orders`, M(sum('subtotal')), M(sum('discount_amount')), M(sum('total')), M(sum('refunded_total')), '', '', '']
  }] };
}
export function specExpenses(list, range) {
  const live = list.filter(e => !e.is_void), total = live.reduce((a, e) => a + Number(e.amount), 0), by = {};
  live.forEach(e => { const k = e.expense_categories?.name || 'No category'; by[k] = (by[k] || 0) + Number(e.amount); });
  return { filename: `expense-report_${stamp(range)}`, title: 'Expense Report', subtitle: periodText(range) + ' · voided entries are not counted', sections: [
    { heading: 'By category', head: ['Category', 'Amount'], rows: Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, M(v)]), foot: ['Total', M(total)] },
    { heading: 'All entries', head: ['Date', 'Category', 'Description', 'Amount', 'Status'],
      rows: list.map(e => [fmtDate(e.expense_date), e.expense_categories?.name || 'No category', e.description || '', M(e.amount), e.is_void ? 'Void: ' + (e.void_reason || '') : 'Active']) }] };
}
// c: closing record fields (numbers) + snapshot; date: yyyy-mm-dd
export function specClosing(c, date, notes) {
  const prod = (c.products || c.snapshot?.products || []);
  const text = `On ${fmtDate(date)}: ${c.completed_orders} completed order${c.completed_orders === 1 ? '' : 's'}, net sales ${rs(c.net_sales)}, expenses ${rs(c.expenses)}, net profit ${rs(c.net_profit)}.`;
  return { filename: `daily-closing_${date}`, title: 'Daily Closing Report', subtitle: `Opening date: ${fmtDate(date)}`, sections: [
    { heading: 'Closing figures', head: ['Measure', 'Value'], rows: [['Opening date', fmtDate(date)], ['Total completed orders', c.completed_orders], ['Gross sales', M(c.gross_sales)], ['Discounts', M(-c.discounts)], ['Refunds', M(-c.refunds)], ['Net sales', M(c.net_sales)],
      ['Cash collection', M(c.cash_collected)], ['UPI collection', M(c.upi_collected)], ['Total expenses', M(c.expenses)], ['Gross profit', M(c.gross_profit)], ['Net profit', M(c.net_profit)]] },
    productSection({ products: prod }),
    { heading: 'Final daily summary', lines: [text, ...(notes ? ['Notes: ' + notes] : [])] }] };
}
