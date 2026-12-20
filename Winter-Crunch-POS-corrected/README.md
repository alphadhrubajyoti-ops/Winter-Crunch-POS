# Winter Crunch Cafe POS

A mobile-first, installable (PWA) point-of-sale system for the Winter Crunch Cafe stall at Food FISTA.
Plain HTML/CSS/JavaScript + Supabase (database, auth, storage) + Cloudflare Pages. No build step.

**Features:** Quick Sale (cart, quantity controls, ₹ and % discounts, Cash/UPI, manual payment confirmation,
save-as-pending), success chime, digital receipts (copy / share / PDF), customer display (on the same phone or
another device), products with automatic cost and margin, orders with search and filters, cancellation, full and
partial refunds, expenses with custom categories, dashboard, reports, daily closing, CSV and PDF exports, logo and
branding settings, and full offline mode with safe order sync.

---

## Setup (about 15 minutes)

### 1. Create the Supabase project
1. Go to https://supabase.com, create a free project, and keep the database password somewhere safe.
2. **Authentication → Sign In / Providers → Email:** turn **OFF** "Allow new users to sign up" (this makes the app single-administrator).
   Keep "Confirm email" off or create the user pre-confirmed (next step).
3. **Authentication → Users → Add user → Create new user:** enter your admin email and a strong password, tick "Auto Confirm User".

### 2. Create the database
1. **SQL Editor → New query**, paste the whole of `supabase/01_schema.sql`, click **Run**. (Safe to run again.)
2. Open `supabase/02_make_admin.sql`, replace `YOUR_ADMIN_EMAIL_HERE` with your admin email, paste it into a new query and **Run**.
   It must show exactly one row. This is what makes that user the only administrator.

### 3. Connect the app
1. **Project Settings → API**: copy the **Project URL** and the **publishable (anon) key**.
2. Paste both into `config/supabase.js`.
3. **Never** paste the `service_role` / secret key anywhere in this project.

### 4. Allow password-reset links
**Authentication → URL Configuration:** set **Site URL** to your deployed address (for example `https://winter-crunch.pages.dev`)
and add `https://winter-crunch.pages.dev/login.html` to **Redirect URLs**. (Local testing: also add `http://localhost:8080/login.html`.)

### 5. Test locally (optional)
```
python3 -m http.server 8080
```
Open http://localhost:8080. Service workers and PWA install need `https` or `localhost`; on a phone use the deployed site.

### 6. Deploy
1. Create a GitHub repository and push this folder (everything in it, including `supabase/` is fine to commit; there are no secrets).
2. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git**, pick the repo.
3. Framework preset: **None**. Build command: *(empty)*. Build output directory: `/` (root). Save and deploy.
4. Open the Pages URL on the Android phone with Chrome, sign in, then menu → **Install app** / **Add to Home screen**.

### 7. Before the event
1. Sign in, open **Products** and add your menu (name, selling price, profit per item).
2. **Settings:** upload the cafe logo, set the cafe/event name and receipt footer, test the sound.
3. Make a few **test orders**, then run `supabase/99_wipe_test_data.sql` in the SQL Editor once to clear test orders and expenses
   (products, categories, settings and your login stay).
4. **Open the app once while online and sign in** on the stall phone so everything is cached for offline use.

---

## How the important parts work

**Payments.** Pick Cash or UPI, receive the money (the QR code is your physical one), then tap **Confirm payment**. Only then is the
order stored as paid and the chime played. "Save as pending" stores an unpaid order; confirm it later from **Orders**.

**Offline.** Every order is first written to the phone (IndexedDB), then uploaded through an idempotent database function keyed by the
order's unique ID, so retries, double taps and reconnects can never create a duplicate. A header pill shows Online / Offline / orders to
upload. Orders saved offline are labelled "Saved on this device, not yet uploaded" (never as backed up). While offline you can sell and
view receipts; confirming pending orders, cancelling, refunding, expenses, product changes and reports need the internet.
If the server rejects an order it is kept as **Failed** with the reason, and is never silently deleted.

**Money rules.** All amounts are `numeric(10,2)` in the database and whole paise in the browser. Totals, discounts, refunds and reports are
calculated in the database.
* Net sales = gross sales − discounts − refunds.
* Cash and UPI collected are shown after refunds (refunds go back through the order's own payment method).
* Gross profit = profit on items sold − discounts − refunds. Net profit = gross profit − expenses.
* Cancelled orders are excluded from revenue; refunds are recorded separately from expenses and counted on the day they are paid out.
* Orders, payments and refunds can never be edited or deleted by the app; products are archived and expenses are voided with a reason.
  Cancellations, refunds, payment confirmations and edits are written to an audit log.

**Security.** One administrator (enforced in the database). Row Level Security is on for every table; the signed-out role has no table access.
Money records can only be changed through server functions that check the administrator. The logo bucket is publicly readable but only the
administrator can write. The customer display link is a random 128-bit token that expires after 12 hours, can be ended any time, and exposes
only the receipt being shown.

**Customer display.** After an order, tap **Customer display**: "Show on this phone" (full screen) or "Open on another device" to get a
private link for a second phone/tablet that refreshes itself after every order.

**Updating the app.** After changing any file, edit `CACHE` in `sw.js` (for example `wcc-pos-v1.0.1`) before deploying so phones refresh.
The new version is picked up the second time the app is opened.

## Project layout
```
index.html  login.html  display.html  manifest.json  sw.js  _headers
config/supabase.js          <- your URL and publishable key
css/        style.css, responsive.css
js/         app, auth, database, offline (IndexedDB + sync), calc, util, settings, products, sales, orders,
            expenses, reports, dashboard, receipts, customer-view, display, export, sound, login
js/vendor/  supabase-js, jsPDF, jsPDF-AutoTable (bundled so everything works offline)
supabase/   01_schema.sql, 02_make_admin.sql, 99_wipe_test_data.sql (optional)
```

## Notes and limits
* PDFs print amounts as "Rs." because the standard PDF fonts have no ₹ glyph. On screen the ₹ symbol is used.
* `_headers` applies a strict Content-Security-Policy on Cloudflare Pages. If you use a custom Supabase domain, add it to `connect-src` and `img-src`.
* Sound is a per-device setting. Browsers allow audio only after the first tap, which happens naturally while billing.
* Offline login is not possible: sign in once online; the session and data are then kept on the device.


## Repair build v2 — deployment and verification
- Upload the contents of `winter-crunch-pos` as the repository root, or set
  Cloudflare Pages' root directory to `winter-crunch-pos` if uploading the enclosing folder.
  Build command: empty; output directory: `.` (the folder containing index.html).
- Existing Supabase URL and publishable key are retained. Do not rerun the wipe SQL.
- Keep the same Pages domain to retain browser storage. Do not clear app/WebView data
  or uninstall the app while orders are waiting to upload. Browser and WebView storage
  may be separate. Back up your database before production changes.
- In Kodular, set the WebViewer Home URL to the HTTPS Pages root, enable JavaScript
  and DOM storage, and use the WebViewer's own error event for initial navigation
  failures. A web page cannot show its own error screen before it has loaded.
  A service worker can provide the cached shell only after a successful online load
  and only if the WebView supports it. First load needs internet.
- Test on the actual phone: sign in, add products, make a small pending order and
  paid order, verify receipts and sync, then test a refund, cancellation, reports,
  logout and login. Test offline after an online load and reconnect; check the
  pending upload count. Test in a separate test database if possible.
- This build was checked for JavaScript syntax, local asset references and
  calculation cases. Live Supabase, Cloudflare and Kodular end-to-end testing
  requires your deployed environment and device; it was not performed here.
