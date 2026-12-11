# Suren Pastries

Flask 3 ordering site using SQLAlchemy, Flask-Login, SQLite for local development, and PostgreSQL/Redis in production.

## Deployment

The current migration target is a static Cloudflare Pages frontend with a Convex backend/database and Clerk authentication. Follow the [deployment runbook](DEPLOYMENT.md) for staging setup and the later production cutover. The Flask/Vercel instructions below describe the legacy application and are not used by the Pages staging workflow.

## Local setup

1. Copy `.env.example` to `.env` and replace the development credentials.
2. Start PostgreSQL with `docker compose up -d db` (or use SQLite by leaving `DATABASE_URL` unset).
3. Install dependencies with `python -m pip install -r requirements-dev.txt`.
4. Apply schema updates with `flask --app wsgi db-upgrade`.
5. Set `ADMIN_PASSWORD` and run `python scripts/seed.py` to initialize the admin and menu.
6. Start with `flask --app wsgi run`.

`DB_POOL_MODE=queue` is suitable for a long-running server. Use `DB_POOL_MODE=null` for short-lived serverless processes. For a PgBouncer/Neon/Supabase transaction pooler, set `DATABASE_POOLER_MODE=transaction`; psycopg prepared statements are then disabled. Use the provider's pooled URL for `DATABASE_URL`, and keep pool sizes within its connection limits.

## Menu CSV

`Main_menu.csv` is the menu source of truth. Required columns are `Name`, `Price`, and `Category`. `Veg` is optional. Any number of `Size_<label>` columns can describe size prices (`Size_Small`, `Size_Medium`, `Size_Large` are examples); a blank cell means that size is unavailable. The first populated size is the default. `Addons` is an optional semicolon-separated list using `Name:Price`, for example `Extra Cheese:20; Mayonnaise:20`. Add-on prices apply to that item and may vary by item; size-specific overrides can be maintained in the admin add-on API.

After changing the CSV, run `python scripts/build_menu_data.py`. The seed script creates size and add-on records from the generated data. Existing variant menu rows are retained by migration 8 so old order foreign keys and snapshots continue to work.

## Production configuration

- Use a strong random `SECRET_KEY`, PostgreSQL 16, and Redis. Configure `FRONTEND_ORIGIN` and `PUBLIC_SITE_URL` for the actual HTTPS domain.
- Optional signup, login, and checkout protection uses Cloudflare Turnstile. Set `CAPTCHA_ENABLED=1`, `TURNSTILE_SITE_KEY`, and `TURNSTILE_SECRET_KEY`; verification fails closed when the provider is unavailable. Keep it disabled for local development unless using Turnstile test keys.
- Customer password recovery and delivery-partner registration/password recovery use SMS through Twilio. Set `PASSWORD_RESET_SMS_ACCOUNT_SID`, `PASSWORD_RESET_SMS_AUTH_TOKEN`, and `PASSWORD_RESET_SMS_FROM`; delivery codes expire after 5 minutes, allow five verification attempts, and have a resend cooldown.
- Put `DATABASE_URL` on a pooled PostgreSQL URL for serverless. `DB_POOL_MODE=null` remains the Vercel default; set `DB_POOL_MODE=queue` only when the runtime can safely retain connections.
- Configure Razorpay credentials and register `/api/payments/razorpay/webhook` for `payment.captured`, `payment.failed`, and `order.paid`; use the same webhook secret in `RAZORPAY_WEBHOOK_SECRET`.
- Vercel Cron calls `/api/cron/reconcile-payments` every five minutes; set `CRON_SECRET`. Other hosting can schedule `flask --app wsgi reconcile-payments`.
- `AUTO_ACCEPT_ORDERS=1` enables automatic acceptance and immediate Razorpay order creation for online orders.
- `/health` checks database connectivity and Redis when Redis is configured.
- `SENTRY_DSN` enables Sentry with request data and user details scrubbed. `PERF_LOG=1` enables timing logs and `PERF_SLOW_QUERY_MS` sets the slow-query threshold.
- Set `IMAGE_STORAGE=vercel-blob` and connect a public Vercel Blob store (the SDK uses the project's OIDC credentials or `VERCEL_BLOB_READ_WRITE_TOKEN`) for production uploads. Local development uses `IMAGE_STORAGE=local` and `IMAGE_STORAGE_DIR`. Before switching an existing deployment, configure storage and run `python scripts/migrate_images.py` to move menu, team, and cake reference images out of database rows.
- Admins sign in with their username and password. Apply `flask --app wsgi db-upgrade` to remove the obsolete TOTP-secret column from an existing database; this migration preserves admin accounts, password hashes, roles, and business data.

## Backups and restore

Use the managed PostgreSQL provider's scheduled encrypted backups and retain a separate copy according to the business retention policy. Regularly restore a recent backup into a disposable database, run `flask --app wsgi db-upgrade`, then verify menu records, customer accounts, order history, and payment references before recording the restore date and result. Never test restores against the production database.

## Load test

Install k6 and run `k6 run scripts/loadtest/checkout.js -e BASE_URL=https://staging.example`. For authenticated checkouts, provide `CUSTOMER_PHONE` and `CUSTOMER_PASSWORD` for a staging account with a saved address. Use only staging credentials and inventory.

## Deployment checks

GitHub Actions runs the SQLite test suite, dependency audit, lint checks, and PostgreSQL-marked tests against a PostgreSQL 16 service. A local PostgreSQL test URL can be supplied through `TEST_POSTGRES_URL`.
