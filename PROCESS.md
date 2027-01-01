# Migration process

All dates use Asia/Calcutta. Work proceeds one phase at a time; each phase stops for user approval.

## Phase 1: Safety and staging

| Task | Status |
|---|---|
| Read audit and inventory reports and verify findings in source | Done |
| Identify Flask responsibilities absent from Convex and locate live data | In progress |
| Back up existing data before any data mutation | Blocked |
| Fix stored XSS in both admin script copies and validate customer names | Done |
| Replace 5,000-order dashboard statistics cap with correct running totals | Done |
| Establish isolated staging deployment, branch, data, keys and webhook secret | In progress |
| Run Phase 1 local checks and report results | Done |

### 2027-01-01 follow-up

- Added tests proving the customer-name HTML payload is escaped in both admin script copies, and added a SQLite signup test for allowed Unicode names and rejected markup/digits.
- Added transactional Convex order totals for all-time orders, pending orders, gross value, cancelled value, refunds and net revenue, with daily buckets. Dashboard stats no longer scan only 5,000 orders. Checkout, custom-cake quotes, admin/delivery status changes, captures, payment failures and refunds apply deltas in the same mutation transaction. Repeated provider event IDs remain idempotent.
- Added `refund.processed` handling with currency/amount bounds and a one-time paginated aggregate backfill. It remains unrun. The dashboard displays an initialization button only to Super Admin; it requires confirmation to back up staging and pause order/payment writes. Order-affecting checkout and payment mutations fail closed while initialization runs. Net revenue excludes rejected order value and processed refunds; the existing `revenue` field remains gross order value.
- Added `docs/order-stats-backfill.md` and the `refund.processed` staging webhook event to the staging setup documentation. No hosted data was read or changed; no deployment was attempted.
- At the time of this initial follow-up, Convex docs recommended a separate project for permanent staging: each project has a persistent production deployment; Free preview deployments expire after five days. Owner later approved local configuration changes (recorded below). No Cloudflare, GitHub or Convex hosted settings were changed.
- Local dependencies: `npm ci` succeeded (210 packages; npm reported 5 high-severity advisories and blocked some package install scripts). Installed `requirements.txt` plus pytest 9.2 into `.venv` using Windows Python 3.12. `requirements-dev.txt` as a whole could not install Ruff because its source archive hit the Windows long-path limit. PostgreSQL tests were not run.
- Checks: `npm run test:admin-xss` passed (2); `npm run test:order-stats` passed (5); the added SQLite customer-name test passed (1); `tsc --noEmit` passed; `npm run build:pages` passed (19 static pages, 160 catalog items). Full SQLite suite: 75 passed, 2 failed, 4 deselected. The two failures are existing customized-cake page expectation mismatches in `tests/test_security_phase1.py::test_custom_cake_page_has_inactive_whatsapp_contact_button` and `tests/test_seo.py::test_customized_cake_page_has_customization_flow_without_whatsapp_redirect`; both expect text absent from the current template. The full suite was run before the new name-validation test; that test was then run separately and passed.
- `npm run convex:codegen` was attempted locally but requires a configured Convex deployment and its fetch failed. It did not deploy or mutate hosted data. TypeScript checking uses the repository's schema-derived `DataModelFromSchemaDefinition` types and passed.
- The SQLite test suite added six 66-byte files under `public/uploads` (initial inspection found four files there). They appear to be test upload artifacts; I left them in place because file deletion needs owner approval. No hosted files were touched.
- Removed the duplicate `escapeHtml` declaration in the Flask admin script while making both implementations testable; `node --check` now passes for both admin scripts in module context too.
- At the end of this initial follow-up, next step was owner approval on the separate staging project/workflow plan. The owner has since approved local changes; current next steps are in the newer work log below. Keep aggregate initialization blocked until a restorable staging backup and maintenance window are confirmed.

### 2027-01-01 work log

- Created branch `codex/phase-1-safety-staging`; preserved the pre-existing working-tree changes (`report.md` deletion and untracked audit artifacts).
- Verified SEC-01 in `convex/customer.ts`, `app/blueprints/api.py`, `app/static/js/admin.js` and `static-pages/js/admin.js`. Both dashboard copies now HTML-escape customer name, order number and timestamp before inserting the row. Flask signup and Convex profile completion now accept 2–120 Unicode-letter names with combining marks and internal spaces, straight/curly apostrophes, periods or hyphens.
- Verified PERF-01 in `convex/admin.ts`: stats previously read only the newest 5,000 orders for counts, revenue, pending count and daily totals. Not changed yet. Correct running totals require a staged aggregate initialization and updates across order create, quote, status, payment, reset and other paths. Hosted staging data and a backup/export are inaccessible in this workspace; no deployment or data mutation was attempted. Do not initialize aggregates until the owner confirms a restorable staging backup exists.
- Storage findings from source: Flask uses configured `DATABASE_URL` (PostgreSQL in Vercel/production, local `local.db` when unset); Flask image storage can use disk, DB data URIs or Vercel Blob. Cloudflare staging order/customer/catalog data is in its separate Convex preview deployment; Convex also owns uploaded file storage. No local `local.db` or `instance` data directory was found. `public/uploads` has four tiny files, 264 bytes total; left untouched. Live provider locations, actual deployment contents and backups cannot be verified from this checkout.
- Flask behavior not yet established in Convex includes password/session and SMS/OTP account flows, address/account lifecycle, Flask-specific checkout/API handling, Turnstile, Flask-WTF CSRF and request-origin controls, Redis rate limits/cache, Vercel Blob/disk storage, and Flask operational endpoints. Convex has its own separate implementations for several business workflows, so feature parity needs a route-by-route review.
- Staging source wiring verified: the existing Pages workflow deploys the `staging` Git branch and Cloudflare Pages branch with GitHub `staging` environment values, and targets the named Convex preview `suren-pastries-staging`. Repository wiring uses separate staging variables/secrets and docs require Razorpay Test Mode. Actual cloud project, branch protection, Convex data, key modes and secret values were not inspected. Owner must verify these settings in provider dashboards before a staging deployment.
- Checks run: `node -e ... new Function(...)` for `app/static/js/admin.js` passed in classic-script context; `node --check static-pages/js/admin.js` passed; `python -m py_compile app/blueprints/api.py` passed; `git diff --check` passed. A module-context `node --check app/static/js/admin.js` reports the pre-existing duplicate top-level `escapeHtml` declaration (this legacy file is loaded as a classic script). Python/npm dependencies are not installed in the workspace, so application tests and full build/type checks were not run.
- Next step: resolve staging backup/export and verify provider-side staging separation; then implement aggregate migration and its transactional updates. No hosted deployment or data changes until backup and isolation are confirmed.

## Phase 2: Razorpay in staging

| Task | Status |
|---|---|
| Enforce environment-specific Razorpay key modes and server-side amount calculation | Pending |
| Configure and verify signed, amount/currency checked, idempotent test webhooks | Pending |
| Add pending-payment reconciliation and test the requested payment scenarios | Pending |
| Write staging setup, results and go-live checklist | Pending |

## Phase 3: Feature parity

| Task | Status |
|---|---|
| Add missing checkout, delivery, admin, tracking, uploads, rate limits and bot protection to Convex | Pending |

## Phase 4: Login

| Task | Status |
|---|---|
| Implement customer and delivery MSG91 OTP lifecycle and long-lived sessions | Pending |
| Implement admin password plus authenticator code and short sessions | Pending |
| Keep staging OTPs non-deliverable and preserve accounts/order history | Pending |
| Remove Clerk only after replacement login passes testing | Pending |

## Phase 5: Cleanup and speed

| Task | Status |
|---|---|
| Share duplicated admin code; improve image loading and caching | Pending |
| Remove abandoned Vercel deployment settings while keeping Flask and Python page builds | Done |
| Remove Flask and PostgreSQL only after feature parity is confirmed | Pending |

## Phase 6: Release

| Task | Status |
|---|---|
| Add and run login, price, payment, permissions and XSS tests; carry over useful Flask tests | Pending |
| Gate CI deployment on type checks, tests, build and npm audit | Pending |
| Add production deployment, backup and rollback guides | Pending |
| Record go/no-go verdict and remaining risks | Pending |

## Decisions and manual actions

- No production deploy, production data access, data migration, file deletion or live provider configuration is authorized by this work request.
- Staging must use separate Cloudflare Pages branch configuration and separate Convex deployment/data and provider credentials.
- Proposed staging backend is a separate Convex project with its own production deployment on Free. Owner approved local workflow/configuration changes; no hosted settings, push or deploy was authorized.
- Before the statistics aggregate is initialized, owner must make/verify a restorable backup of the staging Convex deployment, pause staging order/payment writes and confirm the actual staging resources and secret scopes in Cloudflare, Convex and GitHub.

### 2027-01-01 approved local staging and verification work

- Updated `.github/workflows/deploy-pages-staging.yml` and `package.json` to remove the preview-name deployment path. Pushes no longer trigger deployment; manual dispatch requires the explicit `confirm_staging_deploy` boolean and is restricted to branch `staging`. The workflow pins Pages to `suren-pastries-staging`, and checks that the deploy key is scoped to `prod:<CONVEX_STAGING_DEPLOYMENT_NAME>|` and that the Convex cloud/site URLs match that exact name. Added `scripts/deploy_convex_staging.mjs` with the same fail-closed key/URL checks before invoking Convex CLI. Preview keys and mismatched deployment URLs are rejected before a deploy command starts.
- Updated `docs/staging-setup.md` for a new, separate Convex project using its persistent production deployment; documented exact GitHub `staging` variables and secrets, the local code guards, and first-deploy order. The owner must create the project and set `CONVEX_STAGING_DEPLOYMENT_NAME`, `CONVEX_STAGING_URL`, `CONVEX_STAGING_SITE_URL`, and `CONVEX_STAGING_DEPLOY_KEY` to that project's deployment. Verify/replace the Pages project value/Cloudflare token scope and Clerk staging values in GitHub. Do not push or run workflow dispatch until the owner verifies these dashboard values and approves deployment. The real production project and old preview are not inspected or modified.
- Added `docs/convex-free-backups.md` with a manual dashboard backup/download, encrypted retention, restore, environment-variable recovery and post-restore verification process. No backup or restore was run. The existing staging data backup task remains Blocked pending provider access and a restorable backup.
- Confirmed the two old failing tests were stale. `test_custom_cake_page_has_inactive_whatsapp_contact_button` expected an inactive “Need help with your cake?” action; current app intentionally has an active WhatsApp request button, so the test was renamed and changed to assert the current control. `test_customized_cake_page_has_customization_flow_without_whatsapp_redirect` expected an old heading/fields and the removed `custom-cake-hero` image; current template has a different customization flow and uses the hashed chocolate cake-flavor image, so only test expectations were corrected. The updated tests and two custom-cake request variants pass. No app behavior was changed for these failures.
- `tests/conftest.py` now puts Flask test uploads under pytest's per-test temporary directory instead of `public/uploads`. Confirmed the six 66-byte files below were untracked test upload artifacts written by `test_custom_cake_request_quote_and_customer_confirmation`, and verified the request handler calls `store_image_data_uri`. Deleted only these six after path and Git tracking checks; the four pre-existing tracked files remain. A later full suite left `public/uploads` with only those four tracked files.
- Deleted test artifacts: `public/uploads/bbbb80618f1c3b5c6499c3b5-1292e878.webp`, `...-66f5fccc.webp`, `...-8bc861c5.webp`, `...-990d7043.webp`, `...-dd1fecc4.webp`, `...-f4ebfad5.webp` (each 66 bytes, all untracked).
- Checks: `pytest -q -m "not postgres"` — 78 passed, 4 deselected, 650 warnings (mostly existing datetime/SQLAlchemy deprecations); no PostgreSQL tests ran. XSS test — 2 passed; running totals — 5 passed, covering >5,000 orders, cancellation, partial/full refunds, repeated payment event, and reset. `npx.cmd tsc --noEmit` passed. `npm.cmd run build:pages` passed (19 static pages, 160 catalog items) after retrying the sandbox's initial esbuild parent-directory access denial with approved local filesystem access. `npm.cmd audit --json` reports 5 high package entries, all through locked `ws@8.23.1`; `npm.cmd explain ws` traces it to Convex, Clerk's wallet-related `viem` dependencies, and dev-only Wrangler/Miniflare. The four underlying `ws` advisories require at least `8.23.4`. Proposed fix: update the existing `ws` override and lockfile to `^8.23.4`, then rerun audit, build and tests; do not take npm's suggested major Convex/Wrangler downgrade blindly. No audit fix was run. No hosted command, push or deployment ran.
- `node scripts/deploy_convex_staging.mjs` with no staging identity returned the expected blocked status before invoking Convex CLI. `git diff --check` passed; the staging workflow parsed with the installed Node `yaml` package. Scanned workflow/package deployment references: no old preview-name command remains. External key values and provider-side project identity cannot be validated locally.
- Staging verification remains incomplete because the new project, deployment name, GitHub environment values/secrets, Cloudflare token scope and test payment settings require manual provider setup and cannot be verified from this checkout. After the first approved deploy: bootstrap the staging admin, take/verify a restorable backup, pause order/payment writes, run the totals backfill immediately on the new empty deployment, initialize the catalog, then place and verify a synthetic Test Mode order. Do not run the backfill on hosted data before that point.
- Next step: owner creates/configures the new separate staging project and confirms the exact dashboard values and Cloudflare token scope. Keep Phase 1 incomplete until staging isolation and backup are verified; no push or deployment has happened.

### 2027-01-01 dependency audit and release-path review

- Set the package `ws` override to `^8.23.4`; `npm install --package-lock-only --ignore-scripts` changed only the `node_modules/ws` lock entry from 8.23.1 to 8.23.4. No forced audit fix was used. `npm audit` now reports 0 vulnerabilities.
- Re-ran checks: `npm audit` — 0 vulnerabilities; `npm run test:admin-xss` — 2 passed; `npm run test:order-stats` — 5 passed; `pytest -q -m "not postgres"` — 78 passed, 4 deselected, 650 existing deprecation warnings; `npx tsc --noEmit` passed; `npm run build:pages` passed (19 pages, 160 catalog items). No PostgreSQL, hosted data, push or deployment was involved.
- Reviewed `.github/workflows`: the staging workflow is `workflow_dispatch` only and the CI workflow has no deploy step. GitHub requires a `workflow_dispatch` workflow file to exist on the default branch for manual dispatch; its run can then target the `staging` ref. At the time of that review, the repo still had `vercel.json`; the owner later confirmed the entire Vercel project was deleted, and the source configuration cleanup is recorded below. The workflow review did not initiate a production deployment.
- First staging deployment sequence: create the separate Convex project and persistent deployment plus the pinned Cloudflare Pages project; set/verify the documented `staging` GitHub environment values, deployment-scoped Convex key and Cloudflare token; set only Test Mode Razorpay credentials and unique staging webhook secret in Convex; ensure the code commit exists on `staging` (a push alone does not run this workflow); after the workflow file is available on default, manually dispatch using the `staging` ref and explicitly set `confirm_staging_deploy=true`; verify the new empty deployment; bootstrap the staging admin, remove bootstrap secrets, make/verify a backup and pause writes, run totals backfill, initialize catalog, then place a synthetic Test Mode order. Do not dispatch until provider-side target values and Vercel behavior are verified.
- Phase 1 remains In progress for staging isolation and Blocked for a verified existing-data backup. The prior commit is local to the current feature branch; no push, merge, or deploy is authorized or performed.

### 2027-01-01 Vercel retirement and workflow-only branch preparation

- Owner confirmed the Vercel project was deleted. Removed only `.vercelignore`, `vercel.json`, Vercel runtime detection/pooling behavior, the Vercel Git SHA fallback, and Vercel token/store entries from `.env.example`. Updated the README and deployment configuration tests. Flask routes, PostgreSQL/SQLite support, the Python `build_static_assets.py` and `scripts/build_pages.py` builders, the reconciliation CLI/route, and database files remain in place. Kept the Vercel Blob adapter, dependency and CSP origin compatibility temporarily because existing stored image references or media may still depend on them; no database or media was deleted or migrated. Historical audit files are retained as records of the earlier repository state.
- Checks after cleanup: full SQLite-marked suite — 78 passed, 4 PostgreSQL tests deselected, 650 existing deprecation warnings; XSS tests — 2 passed; running totals tests — 5 passed; `npx tsc --noEmit` passed; `npm run build:pages` passed with 19 pages and 160 catalog items; Python compile for `config.py`, `app/__init__.py`, `scripts/build_pages.py`, and `tests/test_deployment_config.py` passed. The first SQLite run found a stale pool expectation; updated the test to assert the generic bounded pool and reran successfully. No DB file was deleted or connected to.
- Prepared `codex/manual-staging-workflow` from `origin/main` at `34c9585`; commit `915e9a1` changes only `.github/workflows/deploy-pages-staging.yml`. The workflow has no `push` trigger, only `workflow_dispatch`, a false-by-default explicit confirmation input and staging deployment target guards. It is committed locally to make the branch reviewable, not merged or deployed. The Vercel cleanup remains on `codex/phase-1-safety-staging` and is not included in the workflow-only branch. Updated staging setup instructions to require a Cloudflare Pages Direct Upload project with no Git integration, so pushes do not trigger an independent Cloudflare build.
- The local `origin/staging` ref at `6fc213f` is an ancestor of the feature branch. Pushing the feature branch would be a fast-forward, not a history overwrite. Its two commits add the migration/staging changes and Vercel settings cleanup; the current diff from `origin/staging` is 34 files (868 insertions, 180 deletions) before the final documentation-only update. The pre-existing `report.md` deletion is uncommitted and excluded. A push runs the repository's CI tests; the GitHub staging deploy workflow has no push trigger. Staging setup now specifies a Cloudflare Direct Upload project without Git integration; until that provider setting exists, automatic Cloudflare builds from a push cannot be ruled out from source alone.
- Next step: report the one-file workflow diff and the staging-branch comparison. Keep both branches local; do not push, merge, or deploy.
