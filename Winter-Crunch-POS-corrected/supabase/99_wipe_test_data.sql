-- OPTIONAL. Run ONCE, manually, in the Supabase SQL Editor after you finish testing and
-- BEFORE the real event, to remove test orders, payments, refunds, expenses, closings and the audit log.
-- Your products, categories, settings, logo and administrator account are kept.
-- The app itself can never do this: it never deletes financial records.
-- THIS CANNOT BE UNDONE.
truncate table public.refunds, public.payments, public.order_items, public.orders,
               public.expenses, public.daily_closings, public.audit_log, public.display_sessions
  restart identity;
