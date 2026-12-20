// Pure order maths in whole paise. Mirrors create_order() in the database exactly.
// items: [{ price, profit, qty }] in paise. discount: { type: 'none'|'fixed'|'percent', value }
//   fixed  -> value in paise;  percent -> value is a number like 10 or 12.5
export function calcOrder(items, discount = { type: 'none', value: 0 }) {
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const itemProfit = items.reduce((s, i) => s + i.profit * i.qty, 0);
  const itemCount = items.reduce((s, i) => s + i.qty, 0);
  let disc = 0, error = null;
  const v = Number(discount?.value || 0);
  if (discount?.type === 'fixed') {
    if (!(v >= 0)) error = 'Discount cannot be negative';
    else if (v > subtotal) error = 'Discount is more than the order subtotal';
    else disc = Math.round(v);
  } else if (discount?.type === 'percent') {
    if (!(v >= 0) || v > 100) error = 'Percentage must be between 0 and 100';
    else disc = Math.floor((subtotal * Math.round(v * 100) + 5000) / 10000);   // round half up, integer-exact
  }
  if (error) disc = 0;
  const total = subtotal - disc;
  return { subtotal, discount: disc, total, profit: itemProfit - disc, itemCount, error };
}
export function discountLabel(d, amountP) {
  if (!d || d.type === 'none' || !amountP) return '';
  return d.type === 'percent' ? `${Number(d.value)}%` : '';
}
