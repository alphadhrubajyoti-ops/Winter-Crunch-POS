-- ============================================================================
-- Winter Crunch Cafe POS  —  database schema, security and business logic
-- Run this whole file once in Supabase: SQL Editor -> New query -> paste -> Run.
-- It is safe to re-run (idempotent).
-- ============================================================================

-- ---------------------------------------------------------------- admin ----
-- Exactly one administrator. The "singleton" column + unique constraint makes a
-- second row impossible.
create table if not exists public.admin_profile (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  singleton  boolean not null default true unique check (singleton),
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_profile where id = auth.uid());
$$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

-- -------------------------------------------------------------- settings ----
create table if not exists public.app_settings (
  id            int primary key default 1 check (id = 1),
  cafe_name     text not null default 'Winter Crunch Cafe' check (length(trim(cafe_name)) between 1 and 60),
  event_name    text not null default 'Food FISTA'          check (length(event_name) <= 60),
  receipt_footer text not null default 'Thank you for visiting Winter Crunch Cafe! Merry Christmas!' check (length(receipt_footer) <= 200),
  logo_url      text,
  updated_at    timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- -------------------------------------------------------------- products ----
create table if not exists public.products (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(trim(name)) between 1 and 60),
  selling_price   numeric(10,2) not null check (selling_price > 0),
  profit_per_item numeric(10,2) not null check (profit_per_item >= 0),
  cost_price      numeric(10,2) generated always as (selling_price - profit_per_item) stored,
  sort_order      int not null default 0,
  deleted_at      timestamptz,                      -- soft delete keeps order history intact
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint profit_not_above_price check (profit_per_item <= selling_price)
);
create unique index if not exists products_name_active_uq on public.products (lower(name)) where deleted_at is null;

-- ---------------------------------------------------------------- orders ----
create table if not exists public.orders (
  id              uuid primary key,                 -- generated on the device => idempotent sync
  order_number    text not null unique,
  created_at      timestamptz not null default now(),   -- device timestamp is preserved
  paid_at         timestamptz,
  synced_at       timestamptz not null default now(),
  subtotal        numeric(10,2) not null check (subtotal >= 0),
  discount_type   text not null default 'none' check (discount_type in ('none','fixed','percent')),
  discount_value  numeric(10,2) not null default 0 check (discount_value >= 0),
  discount_amount numeric(10,2) not null default 0 check (discount_amount >= 0),
  total           numeric(10,2) not null check (total >= 0),
  gross_profit    numeric(10,2) not null,           -- item profit minus discount, before refunds
  payment_method  text check (payment_method in ('cash','upi')),
  payment_status  text not null check (payment_status in ('pending','paid','cancelled')),
  status          text not null check (status in ('completed','pending','cancelled','partially_refunded','refunded')),
  refunded_total  numeric(10,2) not null default 0 check (refunded_total >= 0),
  cancel_reason   text,
  cancelled_at    timestamptz,
  constraint discount_within_subtotal check (discount_amount <= subtotal),
  constraint total_matches check (total = subtotal - discount_amount),
  constraint refund_within_total check (refunded_total <= total),
  constraint paid_has_method check (payment_status <> 'paid' or (payment_method is not null and paid_at is not null))
);
create index if not exists orders_created_idx on public.orders (created_at desc);
create index if not exists orders_paid_idx    on public.orders (paid_at) where payment_status = 'paid';
create index if not exists orders_status_idx  on public.orders (status);

create table if not exists public.order_items (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders(id) on delete restrict,
  product_id   uuid references public.products(id) on delete set null,
  product_name text not null,
  unit_price   numeric(10,2) not null check (unit_price >= 0),
  unit_profit  numeric(10,2) not null check (unit_profit >= 0),
  quantity     int not null check (quantity between 1 and 999),
  line_total   numeric(12,2) generated always as (unit_price * quantity) stored
);
create index if not exists order_items_order_idx   on public.order_items (order_id);
create index if not exists order_items_product_idx on public.order_items (product_id);

create table if not exists public.payments (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders(id) on delete restrict,
  method       text not null check (method in ('cash','upi')),
  amount       numeric(10,2) not null check (amount >= 0),
  status       text not null default 'confirmed' check (status in ('confirmed','void')),
  confirmed_at timestamptz not null default now()
);
create unique index if not exists payments_one_confirmed on public.payments (order_id) where status = 'confirmed';

create table if not exists public.refunds (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.orders(id) on delete restrict,
  amount     numeric(10,2) not null check (amount > 0),
  method     text check (method in ('cash','upi')),   -- refunded through the order's payment method
  kind       text not null check (kind in ('full','partial')),
  reason     text not null check (length(trim(reason)) >= 3),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists refunds_order_idx   on public.refunds (order_id);
create index if not exists refunds_created_idx on public.refunds (created_at);

-- -------------------------------------------------------------- expenses ----
create table if not exists public.expense_categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index if not exists expense_categories_name_uq on public.expense_categories (lower(name));

create table if not exists public.expenses (
  id           uuid primary key default gen_random_uuid(),
  category_id  uuid references public.expense_categories(id) on delete restrict,
  amount       numeric(10,2) not null check (amount > 0),
  expense_date date not null default current_date,
  description  text not null default '' check (length(description) <= 200),
  is_void      boolean not null default false,
  void_reason  text,
  voided_at    timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists expenses_date_idx on public.expenses (expense_date);

-- --------------------------------------------------- closings, audit, display
create table if not exists public.daily_closings (
  id               uuid primary key default gen_random_uuid(),
  closing_date     date not null,
  created_at       timestamptz not null default now(),
  completed_orders int not null,
  gross_sales      numeric(12,2) not null,
  discounts        numeric(12,2) not null,
  refunds          numeric(12,2) not null,
  net_sales        numeric(12,2) not null,
  cash_collected   numeric(12,2) not null,
  upi_collected    numeric(12,2) not null,
  expenses         numeric(12,2) not null,
  gross_profit     numeric(12,2) not null,
  net_profit       numeric(12,2) not null,
  notes            text,
  snapshot         jsonb not null
);
create index if not exists daily_closings_date_idx on public.daily_closings (closing_date desc, created_at desc);

create table if not exists public.audit_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  actor     uuid default auth.uid(),
  action    text not null,
  entity    text not null,
  entity_id text,
  details   jsonb
);
create index if not exists audit_entity_idx on public.audit_log (entity, entity_id);

-- Temporary customer-facing display sessions. The customer device never reads
-- this table: it can only call get_display_session(token) with the secret token.
create table if not exists public.display_sessions (
  token      text primary key check (length(token) >= 24),
  payload    jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- updated_at triggers
do $$ declare t text; begin
  foreach t in array array['products','expenses','app_settings','display_sessions'] loop
    execute format('drop trigger if exists trg_touch on public.%I', t);
    execute format('create trigger trg_touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- audit triggers for products and expenses (who changed what, old and new)
create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log(action, entity, entity_id, details)
  values (tg_op, tg_table_name, coalesce(new.id::text, old.id::text),
          jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                             'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end));
  return coalesce(new, old);
end $$;
drop trigger if exists trg_audit on public.products;
create trigger trg_audit after insert or update on public.products for each row execute function public.audit_row_change();
drop trigger if exists trg_audit on public.expenses;
create trigger trg_audit after insert or update on public.expenses for each row execute function public.audit_row_change();

-- ============================================================================
-- BUSINESS FUNCTIONS (all money logic lives here, in exact numeric arithmetic)
-- ============================================================================

create or replace function public.gen_order_number(p_at timestamptz default now()) returns text
language sql volatile as $$
  select 'WCC-' || to_char(p_at, 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));
$$;

-- Idempotent order creation. The device generates the order id; sending the
-- same order twice returns the stored order instead of creating a duplicate.
create or replace function public.create_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id      uuid;
  v_exist   public.orders;
  v_row     public.orders;
  v_number  text;
  v_created timestamptz;
  v_method  text;
  v_pstatus text;
  v_dtype   text;
  v_dval    numeric(10,2);
  v_sub     numeric(12,2) := 0;
  v_iprofit numeric(12,2) := 0;
  v_disc    numeric(12,2) := 0;
  v_total   numeric(12,2);
  it        jsonb;
  v_qty     int;
  v_price   numeric(10,2);
  v_profit  numeric(10,2);
  v_name    text;
begin
  if not public.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;

  v_id := (p->>'id')::uuid;
  if v_id is null then raise exception 'Order id is missing' using errcode = '22023'; end if;

  select * into v_exist from public.orders where id = v_id;
  if found then return to_jsonb(v_exist) || jsonb_build_object('duplicate', true); end if;

  v_created := coalesce((p->>'created_at')::timestamptz, now());
  v_method  := nullif(p->>'payment_method', '');
  v_pstatus := coalesce(p->>'payment_status', 'paid');
  v_dtype   := coalesce(nullif(p->>'discount_type', ''), 'none');
  v_dval    := coalesce((p->>'discount_value')::numeric, 0);

  if v_pstatus not in ('paid','pending') then raise exception 'Invalid payment status' using errcode = '22023'; end if;
  if v_method is not null and v_method not in ('cash','upi') then raise exception 'Invalid payment method' using errcode = '22023'; end if;
  if v_pstatus = 'paid' and v_method is null then raise exception 'Choose Cash or UPI before confirming payment' using errcode = '22023'; end if;
  if v_dtype not in ('none','fixed','percent') then raise exception 'Invalid discount type' using errcode = '22023'; end if;
  if v_dval < 0 then raise exception 'Discount cannot be negative' using errcode = '22023'; end if;
  if v_dtype = 'percent' and v_dval > 100 then raise exception 'Percentage discount cannot exceed 100' using errcode = '22023'; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'Order has no items' using errcode = '22023';
  end if;

  for it in select * from jsonb_array_elements(p->'items') loop
    v_qty    := (it->>'qty')::int;
    v_price  := (it->>'price')::numeric;
    v_profit := coalesce((it->>'profit')::numeric, 0);
    v_name   := nullif(trim(it->>'name'), '');
    if v_name is null then raise exception 'Item name is missing' using errcode = '22023'; end if;
    if v_qty is null or v_qty < 1 or v_qty > 999 then raise exception 'Invalid quantity for %', v_name using errcode = '22023'; end if;
    if v_price is null or v_price < 0 then raise exception 'Invalid price for %', v_name using errcode = '22023'; end if;
    if v_profit < 0 or v_profit > v_price then raise exception 'Invalid profit for %', v_name using errcode = '22023'; end if;
    v_sub     := v_sub + v_price * v_qty;
    v_iprofit := v_iprofit + v_profit * v_qty;
  end loop;

  if v_dtype = 'fixed' then v_disc := v_dval;
  elsif v_dtype = 'percent' then v_disc := round(v_sub * v_dval / 100, 2);
  end if;
  if v_disc > v_sub then raise exception 'Discount is more than the order subtotal' using errcode = '22023'; end if;
  v_total := v_sub - v_disc;

  v_number := nullif(trim(p->>'order_number'), '');
  if v_number is null or exists (select 1 from public.orders where order_number = v_number) then
    v_number := public.gen_order_number(v_created);
  end if;

  insert into public.orders (id, order_number, created_at, paid_at, subtotal, discount_type, discount_value,
                             discount_amount, total, gross_profit, payment_method, payment_status, status)
  values (v_id, v_number, v_created, case when v_pstatus = 'paid' then v_created end, v_sub, v_dtype, v_dval,
          v_disc, v_total, v_iprofit - v_disc, v_method, v_pstatus,
          case when v_pstatus = 'paid' then 'completed' else 'pending' end)
  on conflict (id) do nothing
  returning * into v_row;

  if v_row.id is null then   -- lost a race with an identical request
    select * into v_exist from public.orders where id = v_id;
    return to_jsonb(v_exist) || jsonb_build_object('duplicate', true);
  end if;

  insert into public.order_items (order_id, product_id, product_name, unit_price, unit_profit, quantity)
  select v_id,
         (select pr.id from public.products pr where pr.id = nullif(e->>'product_id','')::uuid),
         trim(e->>'name'), (e->>'price')::numeric, coalesce((e->>'profit')::numeric, 0), (e->>'qty')::int
  from jsonb_array_elements(p->'items') e;

  if v_pstatus = 'paid' then
    insert into public.payments (order_id, method, amount, confirmed_at) values (v_id, v_method, v_total, v_created);
  end if;

  return to_jsonb(v_row) || jsonb_build_object('duplicate', false);
end $$;

-- Confirm payment for an order that was saved as pending.
create or replace function public.confirm_order_payment(p_order_id uuid, p_method text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.orders;
begin
  if not public.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_method not in ('cash','upi') then raise exception 'Choose Cash or UPI' using errcode = '22023'; end if;
  select * into v from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = '22023'; end if;
  if v.status <> 'pending' or v.payment_status <> 'pending' then
    raise exception 'This order is not waiting for payment' using errcode = '22023';
  end if;
  update public.orders set payment_status = 'paid', status = 'completed', payment_method = p_method, paid_at = now()
   where id = p_order_id returning * into v;
  insert into public.payments (order_id, method, amount) values (p_order_id, p_method, v.total);
  insert into public.audit_log (action, entity, entity_id, details)
    values ('confirm_payment', 'orders', p_order_id::text, jsonb_build_object('method', p_method, 'amount', v.total));
  return to_jsonb(v);
end $$;

-- Cancel an order (kept in history, excluded from revenue).
create or replace function public.cancel_order(p_order_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.orders;
begin
  if not public.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'Enter a cancellation reason' using errcode = '22023'; end if;
  select * into v from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = '22023'; end if;
  if v.status = 'cancelled' then raise exception 'Order is already cancelled' using errcode = '22023'; end if;
  if v.refunded_total > 0 then raise exception 'This order already has refunds. Refund the remaining amount instead' using errcode = '22023'; end if;
  insert into public.audit_log (action, entity, entity_id, details)
    values ('cancel_order', 'orders', p_order_id::text,
            jsonb_build_object('reason', trim(p_reason), 'previous_status', v.status, 'payment_status', v.payment_status,
                               'method', v.payment_method, 'total', v.total));
  update public.payments set status = 'void' where order_id = p_order_id and status = 'confirmed';
  update public.orders set status = 'cancelled', payment_status = 'cancelled', cancel_reason = trim(p_reason), cancelled_at = now()
   where id = p_order_id returning * into v;
  return to_jsonb(v);
end $$;

-- Full or partial refund (recorded separately from expenses).
create or replace function public.refund_order(p_order_id uuid, p_amount numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.orders; v_amt numeric(10,2); v_left numeric(10,2); v_kind text;
begin
  if not public.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'Enter a refund reason' using errcode = '22023'; end if;
  v_amt := round(p_amount, 2);
  if v_amt is null or v_amt <= 0 then raise exception 'Refund amount must be more than zero' using errcode = '22023'; end if;
  select * into v from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = '22023'; end if;
  if v.payment_status <> 'paid' or v.status not in ('completed','partially_refunded') then
    raise exception 'Only paid orders can be refunded' using errcode = '22023';
  end if;
  v_left := v.total - v.refunded_total;
  if v_amt > v_left then raise exception 'Refund is more than the refundable amount (%)', v_left using errcode = '22023'; end if;
  v_kind := case when v_amt = v_left then 'full' else 'partial' end;
  insert into public.refunds (order_id, amount, method, kind, reason) values (p_order_id, v_amt, v.payment_method, v_kind, trim(p_reason));
  update public.orders
     set refunded_total = refunded_total + v_amt,
         status = case when refunded_total + v_amt = total then 'refunded' else 'partially_refunded' end
   where id = p_order_id returning * into v;
  insert into public.audit_log (action, entity, entity_id, details)
    values ('refund_order', 'orders', p_order_id::text, jsonb_build_object('amount', v_amt, 'kind', v_kind, 'reason', trim(p_reason)));
  return to_jsonb(v);
end $$;

-- Void an expense (kept for history, excluded from totals).
create or replace function public.void_expense(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.expenses;
begin
  if not public.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'Enter a reason for voiding' using errcode = '22023'; end if;
  update public.expenses set is_void = true, void_reason = trim(p_reason), voided_at = now()
   where id = p_id and not is_void returning * into v;
  if v.id is null then raise exception 'Expense not found or already void' using errcode = '22023'; end if;
  return to_jsonb(v);
end $$;

-- ------------------------------------------------------------- reporting ----
-- p_from inclusive, p_to exclusive (timestamps); p_from_date / p_to_date inclusive (expenses).
--  * Revenue orders: paid and not cancelled, by paid time.
--  * Refunds are counted on the day they are paid out (cash basis) and reduce
--    net sales, cash/UPI collected and gross profit.
--  * Gross profit = sum(item profit) - discounts - refunds.
create or replace function public.get_report(p_from timestamptz, p_to timestamptz, p_from_date date, p_to_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r jsonb;
  v_gross numeric; v_disc numeric; v_total numeric; v_profit numeric; v_cash numeric; v_upi numeric;
  v_orders int; v_items int;
  v_ref numeric; v_ref_cash numeric; v_ref_upi numeric; v_ref_n int;
  v_exp numeric; v_exp_n int;
  v_pend_n int; v_pend numeric; v_canc_n int; v_canc numeric;
  v_products jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;

  select coalesce(sum(subtotal),0), coalesce(sum(discount_amount),0), coalesce(sum(total),0), coalesce(sum(gross_profit),0),
         coalesce(sum(total) filter (where payment_method = 'cash'),0), coalesce(sum(total) filter (where payment_method = 'upi'),0),
         count(*) filter (where status in ('completed','partially_refunded'))
    into v_gross, v_disc, v_total, v_profit, v_cash, v_upi, v_orders
    from public.orders
   where payment_status = 'paid' and status <> 'cancelled' and paid_at >= p_from and paid_at < p_to;

  select coalesce(sum(oi.quantity),0) into v_items
    from public.order_items oi join public.orders o on o.id = oi.order_id
   where o.payment_status = 'paid' and o.status in ('completed','partially_refunded') and o.paid_at >= p_from and o.paid_at < p_to;

  select coalesce(sum(rf.amount),0), coalesce(sum(rf.amount) filter (where rf.method = 'cash'),0),
         coalesce(sum(rf.amount) filter (where rf.method = 'upi'),0), count(*)
    into v_ref, v_ref_cash, v_ref_upi, v_ref_n
    from public.refunds rf where rf.created_at >= p_from and rf.created_at < p_to;

  select coalesce(sum(amount),0), count(*) into v_exp, v_exp_n
    from public.expenses where not is_void and expense_date between p_from_date and p_to_date;

  select count(*), coalesce(sum(total),0) into v_pend_n, v_pend
    from public.orders where payment_status = 'pending' and status = 'pending' and created_at >= p_from and created_at < p_to;

  select count(*), coalesce(sum(total),0) into v_canc_n, v_canc
    from public.orders where status = 'cancelled' and created_at >= p_from and created_at < p_to;

  with sold as (
    select (array_agg(oi.product_id))[1] as product_id, max(oi.product_name) as name,
           sum(oi.quantity)::int as qty, sum(oi.line_total) as sales, sum(oi.unit_profit * oi.quantity) as profit
      from public.order_items oi join public.orders o on o.id = oi.order_id
     where o.payment_status = 'paid' and o.status in ('completed','partially_refunded') and o.paid_at >= p_from and o.paid_at < p_to
     group by coalesce(oi.product_id::text, lower(oi.product_name))
  ), allp as (
    select product_id, name, qty, sales, profit from sold
    union all
    select pr.id, pr.name, 0, 0::numeric, 0::numeric from public.products pr
     where pr.deleted_at is null and pr.id not in (select product_id from sold where product_id is not null)
  )
  select coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'name', name, 'qty', qty, 'sales', sales, 'profit', profit)
                            order by qty desc, name), '[]'::jsonb)
    into v_products from allp;

  r := jsonb_build_object(
    'gross_sales', v_gross, 'discounts', v_disc, 'refunds', v_ref, 'refund_count', v_ref_n,
    'net_sales', v_total - v_ref,
    'completed_orders', v_orders, 'items_sold', v_items,
    'cash_collected', v_cash - v_ref_cash, 'upi_collected', v_upi - v_ref_upi,
    'cash_gross', v_cash, 'upi_gross', v_upi, 'cash_refunded', v_ref_cash, 'upi_refunded', v_ref_upi,
    'pending_count', v_pend_n, 'pending_amount', v_pend,
    'cancelled_count', v_canc_n, 'cancelled_amount', v_canc,
    'profit_before_refunds', v_profit, 'gross_profit', v_profit - v_ref,
    'expenses', v_exp, 'expense_count', v_exp_n,
    'net_profit', v_profit - v_ref - v_exp,
    'products', v_products,
    'from', p_from, 'to', p_to);
  return r;
end $$;

-- Save a daily closing record computed on the server from the same report logic.
create or replace function public.close_day(p_date date, p_from timestamptz, p_to timestamptz, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; c public.daily_closings;
begin
  if not public.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  r := public.get_report(p_from, p_to, p_date, p_date);
  insert into public.daily_closings (closing_date, completed_orders, gross_sales, discounts, refunds, net_sales, cash_collected,
                                    upi_collected, expenses, gross_profit, net_profit, notes, snapshot)
  values (p_date, (r->>'completed_orders')::int, (r->>'gross_sales')::numeric, (r->>'discounts')::numeric, (r->>'refunds')::numeric,
          (r->>'net_sales')::numeric, (r->>'cash_collected')::numeric, (r->>'upi_collected')::numeric, (r->>'expenses')::numeric,
          (r->>'gross_profit')::numeric, (r->>'net_profit')::numeric, nullif(trim(coalesce(p_notes,'')), ''), r)
  returning * into c;
  insert into public.audit_log (action, entity, entity_id, details)
    values ('close_day', 'daily_closings', c.id::text, jsonb_build_object('date', p_date, 'net_sales', c.net_sales));
  return to_jsonb(c);
end $$;

-- Customer display: the only thing the (signed-out) customer device may call.
create or replace function public.get_display_session(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select payload from public.display_sessions where token = p_token and expires_at > now();
$$;

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================
do $$ declare t text; begin
  foreach t in array array['admin_profile','app_settings','products','orders','order_items','payments','refunds',
                           'expense_categories','expenses','daily_closings','audit_log','display_sessions'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Drop old policies so the script can be re-run safely
do $$ declare pol record; begin
  for pol in select schemaname, tablename, policyname from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  end loop;
end $$;

-- Read-only for the admin (writes happen only through the functions above)
create policy admin_read on public.admin_profile   for select to authenticated using (public.is_admin());
create policy admin_read on public.orders          for select to authenticated using (public.is_admin());
create policy admin_read on public.order_items     for select to authenticated using (public.is_admin());
create policy admin_read on public.payments       for select to authenticated using (public.is_admin());
create policy admin_read on public.refunds         for select to authenticated using (public.is_admin());
create policy admin_read on public.audit_log       for select to authenticated using (public.is_admin());
create policy admin_read on public.daily_closings  for select to authenticated using (public.is_admin());
-- Admin read + insert + update (never hard-delete money records)
create policy admin_select on public.products  for select to authenticated using (public.is_admin());
create policy admin_insert on public.products  for insert to authenticated with check (public.is_admin());
create policy admin_update on public.products  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_select on public.expenses  for select to authenticated using (public.is_admin());
create policy admin_insert on public.expenses  for insert to authenticated with check (public.is_admin());
create policy admin_update on public.expenses  for update to authenticated using (public.is_admin() and not is_void) with check (public.is_admin() and not is_void);
create policy admin_select on public.app_settings for select to authenticated using (public.is_admin());
create policy admin_update on public.app_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
-- Categories: full control (deleting one that is in use is blocked by a foreign key)
create policy admin_all on public.expense_categories for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- Display sessions: admin manages; customers use get_display_session()
create policy admin_all on public.display_sessions for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Table privileges: nothing for signed-out users
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke delete on public.products, public.expenses, public.app_settings, public.orders, public.order_items, public.payments,
                 public.refunds, public.daily_closings, public.audit_log, public.admin_profile from authenticated;
revoke insert, update on public.orders, public.order_items, public.payments, public.refunds, public.daily_closings,
                         public.audit_log, public.admin_profile from authenticated;
revoke insert on public.app_settings from authenticated;
-- Expenses: only descriptive fields can be edited directly; voiding goes through void_expense()
revoke update on public.expenses from authenticated;
grant update (category_id, amount, expense_date, description) on public.expenses to authenticated;

-- Function privileges
revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.create_order(jsonb) to authenticated;
grant execute on function public.confirm_order_payment(uuid, text) to authenticated;
grant execute on function public.cancel_order(uuid, text) to authenticated;
grant execute on function public.refund_order(uuid, numeric, text) to authenticated;
grant execute on function public.void_expense(uuid, text) to authenticated;
grant execute on function public.get_report(timestamptz, timestamptz, date, date) to authenticated;
grant execute on function public.close_day(date, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.get_display_session(text) to anon, authenticated;

-- ------------------------------------------------------------------ storage
-- Public bucket for the cafe logo: anyone can view, only the admin can write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 2097152, array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/png','image/jpeg','image/webp'];

drop policy if exists "branding admin insert" on storage.objects;
drop policy if exists "branding admin update" on storage.objects;
drop policy if exists "branding admin delete" on storage.objects;
create policy "branding admin insert" on storage.objects for insert to authenticated with check (bucket_id = 'branding' and public.is_admin());
create policy "branding admin update" on storage.objects for update to authenticated using (bucket_id = 'branding' and public.is_admin());
create policy "branding admin delete" on storage.objects for delete to authenticated using (bucket_id = 'branding' and public.is_admin());
