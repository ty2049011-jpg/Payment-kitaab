# SmartKhata – Digital Udhaar & Khata (Phase 1)

Multi-tenant udhaar/khata app for small Indian shops. Frontend is a single static `index.html`
(Supabase JS from CDN); backend is Supabase (Auth + Postgres + RLS).

## What changed in v2 (upgrade)
- Static, crawlable landing page (title, meta, canonical, Open Graph, JSON-LD, FAQ) + `robots.txt`, `sitemap.xml`, icons, share image, 404 page
- Dark navy premium theme (light theme toggle), responsive dashboard with quick actions, overdue and recent customers
- Customers list with total udhaar / received / last payment / next due and filters
- WhatsApp reminder preview (editable) + reminder history (click-to-chat; never claims delivery)
- Reports: daily/weekly/monthly collection, total udhaar, pending, customer-wise; CSV + PDF export
- Data loading is paginated (no 1,000-row cap)
- Tests: `node tests/app.test.js` (runs the real app script against stubs)
- **Pending (needs approval):** `supabase/migrations/20261212000003_*.sql` (customer email + reminder history logging)
- **Design only:** `docs/AUTOMATIC_REMINDERS.md`, `supabase/functions/send-reminders/` (needs WhatsApp Business Platform credentials)

## Structure
- `index.html` – app (auth, shop registration, customers, udhaar, payments, ledger, reminders via wa.me)
- `supabase/migrations/` – schema, RLS, triggers and RPCs (already applied to project `seqbrvphiymyvidldhxy`)
- `supabase/tests/cross_tenant_test.sql` – rollback-safe cross-tenant security test (any `FAIL` = bug)
- `netlify.toml` – static deploy config

## Setup
1. **Database**: run the migration in the Supabase SQL editor (skip if already applied), then the test file.
2. **Config**: `SB_URL` and `SB_KEY` are near the top of the script in `index.html`. Only the *publishable* key belongs there; never commit a secret/service-role key.
3. **Auth URLs**: Supabase Dashboard → Authentication → URL Configuration → set Site URL and Redirect URLs to your deployed site (needed for email verification and password reset).
4. **Deploy**: connect this repo to Netlify or Vercel (publish dir `.`), or run `npx serve .` locally.

## Security model
- Every business table has `shop_id` + RLS using `is_member(shop_id)`.
- `shop_id` is derived server-side (triggers / RPCs); client-sent values are ignored.
- Money is stored in paise (`bigint`). Ledger, payments and udhaar tables are append-only; corrections use reversal entries.
- Udhaar, payment and reversal go through RPCs with idempotency keys and balance checks.

## Roadmap
1. ✅ Schema, RLS, auth, shop onboarding, tests
2. ✅ Customers, udhaar, payments, ledger, manual WhatsApp
   - ✅ Separate pages with their own URLs (`#/home`, `#/customers`, `#/customers/<id>`, `#/ledger`, `#/ledger/<id>`, `#/daybook`, `#/monthly`, `#/reminders`) – browser back button works
   - ✅ Accounting views: Party-wise Trial Balance, customer Account Statement (Dr/Cr, running balance, opening/closing), Day Book, Monthly summary
   - ✅ Dashboard redesign: green sidebar (desktop) + top header, gradient stat cards, Daily/Monthly/Yearly period tabs, summary bar chart, due-payments panel
   - ✅ English / Hinglish language toggle (customer WhatsApp messages follow the chosen language)
   - ✅ Per-customer Payment History (date filters, balance after each payment, WhatsApp receipt, reversal/undo)
3. Pagination, PDF statements, Storage
4. WhatsApp Cloud API (templates, consent, scheduler, delivery webhooks) via Edge Functions + pg_cron
5. Subscription plans and limits (no fake payments)
6. Platform admin panel (`admin_stats()` is ready)
7. Hardening: rate limits, audit review, load test

## Auth troubleshooting (important)
- Supabase Dashboard → Authentication → **URL Configuration**:
  - **Site URL** = your live site (e.g. `https://paymenthisaab.netlify.app`). If it is left as `http://localhost:3000`, email verification and password-reset links open localhost and fail.
  - **Redirect URLs** → add `https://paymenthisaab.netlify.app/**` (and any custom domain). Links to URLs not on this list silently fall back to the Site URL.
- Built-in Supabase email is for testing only (very low hourly limit). For production configure **custom SMTP** (Resend, Brevo, SES) under Authentication → SMTP Settings.
- Turn on **Leaked password protection** (Authentication → Providers/Password settings) if your plan supports it.

## Google sign-in ("Continue with Google")
The button is built in and **stays hidden until the Google provider is enabled** in Supabase (the app checks `/auth/v1/settings`). Once you enable it, the button appears automatically:
1. Google Cloud Console → APIs & Services → Credentials → **Create OAuth client ID** (Web application).
   - Authorized redirect URI: `https://seqbrvphiymyvidldhxy.supabase.co/auth/v1/callback`
   - Authorized JavaScript origin: your live site (e.g. `https://paymenthisaab.netlify.app`)
2. Supabase Dashboard → Authentication → Providers → **Google** → enable, paste Client ID and Client Secret, save.
3. Make sure Site URL / Redirect URLs (see Auth troubleshooting) include your live site.

## Accounting convention
Customers are debtors. Udhaar given = **Debit (Dr)**, payment received = **Credit (Cr)**. Balance is shown as `Dr` (customer owes) or `Cr`. Reversals are posted on the opposite side, so the original entry and its reversal both stay visible in statements (audit trail) and the running balance stays correct.

## Login investigation (14 Dec 2026)
- Backend healthy: all accounts verified, bcrypt hashes present, none banned; the frontend reaches the correct Supabase project.
- `invalid_credentials` from Supabase means *wrong password or unregistered email* (identical response by design).
- Password-reset emails were requested but never completed (tokens unused) -> default SMTP + Site URL `localhost:3000` (dashboard settings, see "Auth troubleshooting").
- Code hardening: trailing-space retry on login, whitespace rejected at signup/reset, no autocorrect/capitalise on credential fields, submitted email shown in the error.
- Tests: `node tests/app.test.js` and `node tests/auth.test.js`.
