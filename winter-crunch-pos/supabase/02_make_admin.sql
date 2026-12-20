-- Run AFTER you have created your administrator user in
-- Authentication -> Users -> Add user.  Replace the email below with that user's email.
-- This is what makes the account the one and only administrator.
insert into public.admin_profile (id, email)
select id, email from auth.users where lower(email) = lower('YOUR_ADMIN_EMAIL_HERE')
on conflict do nothing;

-- Check: this should return exactly one row.
select id, email, created_at from public.admin_profile;
