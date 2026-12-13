# Suren Pastries — Migration Implementation

**Status:** Static Pages / Convex staging implementation is prepared; external service setup and deployment remain.
**Repository baseline:** [`KinGMssN/suren_pastries` at `4c7ec871fa83828ffcb5531d39483538bf2273cd`](https://github.com/KinGMssN/suren_pastries/tree/4c7ec871fa83828ffcb5531d39483538bf2273cd)
**Date:** 2026-12-10

This migration is based on that GitHub commit. No production database export, live user records, secret values, or service account was used. The existing Flask app remains in the repository as the legacy source; the Pages build renders its checked-in templates and public catalog into static output, while staging API calls use Convex.

## 1. Target architecture

Keep the existing customer-facing design, copy, and image assets while moving page delivery to static Cloudflare Pages and data/business logic to Convex. The Pages build renders the existing Flask templates into static files and replaces their same-origin API calls with a small Convex bridge. The vanilla JavaScript UI remains in place.

```mermaid
flowchart LR
  Browser[Customer / Admin / Delivery browser]
  Pages[Cloudflare Pages\nstatic HTML, CSS, JS, assets]
  Auth[Clerk authentication]
  Convex[Convex queries, mutations, actions]
  Pay[Razorpay]
  Cron[Convex 5-minute payment reconciliation]

  Browser --> Pages
  Browser --> Auth
  Browser --> Convex
  Auth -->|signed JWT| Convex
  Convex -->|create / verify / reconcile| Pay
  Pay -->|signed webhook| Convex
  Cron --> Convex
```

Cloudflare Pages serves static assets. The browser bridge sends authenticated queries, mutations, and actions directly to Convex. Convex HTTP actions receive payment and auth-provider webhooks. Avoid Pages Functions in the first release: this keeps the API and its secrets in one backend and avoids adding another request quota or authorization boundary. If a Pages Function is later needed, its origin and response headers must be configured separately.

Use independent development, staging, and production deployments. A Pages preview must call development or staging Convex only. Development and staging use test payment credentials and non-production auth settings; production credentials are added only to production deployment settings and never committed. No SMS notification integration is configured. For now, staging uses a `pages.dev` preview hostname; no domain or DNS change is needed.

## 2. Authentication decision

### Recommendation for evaluation

For staging, use a Clerk **development** instance, separate Convex staging deployment, Cloudflare Pages preview, and Razorpay Test Mode. Customers authenticate with Google OAuth and complete a Convex profile with their full name and phone number. Admin accounts authenticate with Clerk and use Convex role assignments. Delivery accounts use independent Convex-managed credentials and sessions. This supports rehearsal without importing existing customers or contacting real customers.

For production after a domain is purchased, Clerk remains the hosted option. Customer Google OAuth does not require phone OTP; administrator MFA and the existing delivery phone sign-in may have plan requirements. Existing customer password import is no longer needed because the customer dataset is being excluded. Clerk Pro currently lists MFA and a $20/month price when billed annually; SMS authentication is separately priced/available by plan. [Clerk auth options](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options), [Clerk pricing](https://clerk.com/pricing)

Important constraint: Clerk says a production instance must have a domain associated with it, and its production keys cannot be used with a hosting provider's preview domain. So staging can use `pages.dev` with the Clerk development instance; production Clerk activation waits until the business owns a domain and can configure DNS. [Clerk environments](https://clerk.com/docs/guides/development/managing-environments), [Clerk production deployment](https://clerk.com/docs/guides/development/deployment/production)

If production must launch before domain purchase, evaluate Better Auth with the Convex component as the alternative: Better Auth documents phone OTP and custom Twilio delivery, plus a 2FA plugin. This avoids the Clerk production-domain prerequisite but adds integration and maintenance work; Convex's own docs note integration gaps and recommend Convex Auth for new Convex projects. Make that choice before production auth is implemented. [Better Auth phone plugin](https://better-auth.com/docs/plugins/phone-number), [Better Auth and Convex](https://github.com/better-auth/better-auth/blob/main/docs/content/docs/integrations/convex.mdx), [Convex Auth guidance](https://docs.convex.dev/auth/convex-auth/)

Convex Auth is the lower-cost alternative: its current v2 docs call it stable and free, and list username/email plus password, magic link, passkeys, and OAuth. Those docs do not list phone OTP or TOTP, and say supported frontends are React SPAs and Next.js SSR. Better Auth has phone-number and 2FA plugins, but Convex documents integration gaps and recommends Convex Auth for new Convex projects. For this vanilla-JS UI and the separate administrator/delivery requirements, these alternatives need more custom work or a frontend framework decision. [Convex Auth](https://docs.convex.dev/auth/convex-auth/), [Convex and Better Auth guidance](https://docs.convex.dev/auth/convex-auth/)

### Working authentication choices

- Use Clerk Google OAuth for customer sign-in. After first sign-in, require full name and phone number and upsert a Convex profile keyed by the Clerk user ID. Reuse complete profiles on future sign-ins; do not collect addresses during registration.
- Do not migrate previous customer accounts, password hashes, saved addresses, OTP challenges, reset codes, or sessions. New customers register after cutover.
- Only the configured initial Super Admin can use the one-time bootstrap token. Super Admins assign later roles by email; Convex binds an assignment to the user's Clerk subject at first sign-in. Admin and Super Admin authorization is checked inside Convex.
- Delivery partners are provisioned by a Super Admin with a name, unique phone number and password. Convex stores PBKDF2 password hashes and hashed, expiring session tokens. Delivery personnel do not use Clerk or manage their own credentials.
- Enforce all roles in Convex from the verified identity and server-side role tables, regardless of the identity provider.

No previous customer identity records or customer credentials migrate. Staff sessions and pending OTP challenges also do not migrate; staff re-authenticate after cutover. Do not copy legacy session cookies, reset codes, OTP hashes, or delivery verification tokens.

## 3. Convex data model

Use Convex document IDs internally. Numeric `legacyId` values are compatibility identifiers for the existing browser code; they are not authorization credentials. Staging starts with empty customer, address, order, and staff-auth datasets. Store money as integer paise, timestamps as UTC milliseconds, and snapshot order line names/prices at checkout. Convex indexes are lookup paths, not database uniqueness constraints; mutations enforce uniqueness and idempotency transactionally.

| Table | Main fields and relationships | Indexes / notes |
|---|---|---|
| `customers` | Post-cutover accounts only: `authSubject`, normalized phone, name, created time, account state | `by_authSubject`, `by_phone`; initial production setup leaves this table empty |
| `customerAddresses` | customer ID, label, address line, city, pincode, default flag | `by_customer`, `by_customer_default`; only owner and authorized staff can read |
| `admins` | legacy Clerk subject, username, role and active flag | `by_authSubject`, `by_username`; retained for existing admin records |
| `adminRoleAssignments` | normalized email, optional bound Clerk subject, exactly `super_admin` or `admin`, active state and timestamps | `by_email`, `by_authSubject`; email identifies initial assignment, Clerk subject is the stable login identity; legacy `menu_admin` maps to `admin` |
| `deliveryPeople` | name, unique phone, active state, PBKDF2 salt/hash and created time | `by_phone`; never return password fields from public functions |
| `deliverySessions` | hashed random token, delivery person ID, active flag, creation/expiry/revocation times | `by_tokenHash`, `by_deliveryPerson_active`, `by_expiresAt`; only session tokens are accepted for delivery operations |
| `categories` | name, sort order | `by_name`, `by_sortOrder` |
| `menuItems` | name, description, price paise, emoji/tag, stock quantity or unlimited, availability/in-stock/special flags, category ID, image storage ID, created time | `by_category`, `by_available`, `by_special`; add compound indexes for actual bounded query patterns |
| `menuItemSizes` | menu item ID, name, price paise, default/available flags, display order | `by_menuItem`, optionally `by_menuItem_available_order` |
| `addons` | name, price paise, available flag, display order | `by_name`, `by_available_order` |
| `menuItemAddons` | menu item ID, add-on ID, optional size ID, optional price override paise | `by_menuItem`, `by_addon`, `by_size` |
| `categoryAddons` | category ID, add-on ID, optional price override paise | `by_category`, `by_addon` |
| `teamMembers` | name, role, avatar emoji, optional photo storage ID, sort order | `by_sortOrder`; public query returns only published fields |
| `coupons` | normalized code, description, type, percent or flat paise value, max uses, uses, expiry, active | `by_code`, `by_active_expiry`; usage and redemption update in checkout mutation |
| `orders` | opaque order number, idempotency key, customer ID/contact snapshot, channel/status/payment status, provider references, quote fields, delivery snapshot, assigned delivery person, COD-collected flag, money totals, coupon, timestamps, optional `activeCustomerKey` | `by_orderNumber`, `by_idempotencyKey`, `by_customer_createdAt`, `by_status_createdAt`, `by_deliveryPerson`, `by_deliveryPerson_status`, `by_razorpayOrderId`, `by_activeCustomerKey` |
| `orderItems` | order ID, optional menu item ID, name/emoji/size/add-on snapshots, unit prices in paise, quantity | `by_order`; immutable after payment/acceptance except controlled correction flow |
| `paymentWebhookEvents` | provider event ID, event type, order/payment reference, received/processed time, outcome, body digest | `by_providerEventId`, `by_receivedAt`; do not persist raw webhook body or payment secret |
| `siteContent` | key, value | key lookup; sanitize/escape at render boundary |
| `auditLogs` | actor ID/role snapshot, action, resource type/ID, timestamp, outcome | `by_actor_time`, `by_time`; no passwords, OTPs, auth tokens, or full request bodies |

| `dashboardExportLogs` | admin subject, export type, export time | `by_admin_time`, `by_time`; no exported PII in this table |
| `rateLimitBuckets` | keyed hash of delivery mobile number, action, window, count, expiry | `by_key_action`, `by_expiresAt`; throttles delivery login attempts and expired buckets are pruned hourly |
| `dailyMetrics` | date and bounded dashboard aggregates | `by_dateKey`; optional if order volume makes live dashboard aggregation too expensive |

## 4. Checkout and order rules

- `orders.createCheckout` re-reads current menu, sizes, add-ons, coupon, address ownership, stock, and customer state inside one mutation. It calculates every amount server-side, decrements finite inventory atomically, and records the idempotency key. An existing active order is checked through `by_activeCustomerKey` in the same transaction; delivered or rejected orders release that key.
- Preserve the current rules: quantity 1–20 per line, at most 50 lines; 5% tax rounded half-up to a whole rupee; free delivery at a subtotal of ₹499 or more, otherwise ₹40; percentage coupon rounded half-up, flat coupon capped at subtotal; size/add-on prices are authoritative from the database. Encode rupees as paise and make the rounding rule explicit so display rounding does not change totals.
- Preserve order states `pending → accepted → preparing → ready → delivered`, with `rejected` as a terminal alternative. Keep `whatsapp`, `online`, and `cod` channel values for migrated order history. Current WhatsApp ordering is unavailable; do not present it as working until a separately approved integration exists.
- A custom cake request remains a logged-in customer flow with a saved address, future delivery date, description, and optional JPEG/PNG/WebP reference image up to 2 MiB. It starts unpriced; admin quote is ₹1–₹1,000,000; customer confirmation is required before checkout/payment.
- The order number remains a random, non-sequential `SP` identifier. Enforce uniqueness on insert and retry on collision.

## 5. API and authorization map

The table summarizes the implemented staging backend responsibilities and their authorization boundaries.

| Current capability | Convex target | Authorization and safety |
|---|---|---|
| Public menu, team, editable site content | public queries for menu/team/content | Return only public fields; use bounded indexed reads |
| Coupon preview | query/action to validate current coupon | Revalidate in checkout; never trust a browser-calculated discount |
| Customer profile, address CRUD, order history, active order | owner-scoped queries/mutations | Derive customer ID from verified identity; reject IDs belonging to another customer |
| Public order tracking | narrowly scoped query/HTTP action by opaque order number | Return status and safe summary only; do not return phone, full address, payment identifiers, or staff account data |
| Checkout and custom cake quote confirmation | mutations; provider calls in actions | Mutation owns pricing, inventory, coupon count, idempotency, active-order constraint; quote changes are audited |
| Admin menu, sizes, add-ons, import | mutations and paginated admin queries | Super Admin and Admin; validate imported rows and cap batch size |
| Admin orders, dashboard, JSON exports, coupons, content, team, delivery roster | mutations/queries/actions | `super_admin` only; exports are bounded and logged; no deleted-customer archive is created |
| Delivery order list/detail/assignment/delivered | queries/mutations | Staff can see only assigned orders and the minimum address details needed for delivery; delivery completion must match assigned order |
| Razorpay order creation and checkout verification | Node action plus internal mutation | Secret held only in Convex environment; verify signature and fetch provider order/payment state server-side |
| Razorpay webhook | HTTP action + idempotent internal mutation | Verify HMAC against the raw request body before parsing; deduplicate provider event ID; check order reference, amount, currency, and captured state |
| Stale payment reconciliation | internal action/mutation on a 5-minute schedule | Indexed bounded batch; reconcile remote state; idempotent updates; preserve failures for manual review |
| Clerk identity | Clerk JWT template consumed by Convex | Require signed email claims and server-side role/ownership checks; customer name and phone are completed in Convex after Google OAuth |

Every public query/mutation uses Convex argument validators. Every protected function checks the verified subject and server-side role/ownership; UI hiding and Clerk `publicMetadata` are not authorization. HTTP actions expose only the Razorpay webhook and protected cake-reference endpoints. Razorpay/Clerk server-to-server webhooks do not use browser CORS as authentication.

## 6. Payment flow and reconciliation

The implemented webhook verifies the raw-body HMAC, deduplicates provider event IDs, maps the Razorpay order to a local online order, and checks captured amount and INR currency before updating payment state. Provider callbacks are treated as retryable and idempotent.

After admin acceptance, create the Razorpay order for the server-calculated amount. Verify the checkout signature using the provider's server rules, then confirm captured state before marking paid. The Convex cron checks a bounded batch of stale pending payments every five minutes. Do not let a browser redirect alone mark payment as captured.

The legacy app has no customer refund endpoint or operational refund workflow even though its refund-policy content mentions cancellation/refund situations. This remains a product/operations gap. Automated refunds are not available.

## 7. Image storage, privacy, and abuse controls

Admin menu/team uploads are stored in Convex file storage and documents retain storage IDs. Public menu/team images use URLs from Convex storage. Convex `storage.getUrl()` produces a bearer URL that anyone can reuse; it is not appropriate for private customer cake references. Serve those references only after an authorization check through a protected endpoint, or use storage with expiring private URLs. Never put image bytes/base64 in a Convex document; documents are limited to 1 MiB. [Convex file storage security model](https://docs.convex.dev/file-storage/overview), [Convex document limits](https://docs.convex.dev/production/state/limits)

Do not log OTP codes, hashes, credentials, full phone numbers, addresses, payment payloads, or Clerk/Twilio/Razorpay tokens. Log opaque record IDs, action names, provider event IDs, result codes, and trace IDs. Keep PII out of error messages returned to public clients. Store only a keyed hash for rate-limit identities where possible. Add expiry cleanup for rate buckets, webhook metadata, and temporary files. The staging account-deletion flow removes profiles and addresses and anonymizes retained completed/rejected order history. It does not create a deleted-customer archive.

Clerk provides staging sign-in and provider-side abuse controls. Custom per-action rate limits, production SMS spend alerts, and Turnstile are not configured; add them before production.

## 8. Capacity and platform cost

Current published Convex Free limits include 1 million function calls/month, 0.5 GB database storage, 1 GB database I/O/month, 20 GB-hours of action compute/month, 1 GB file storage, and 1 GB file egress/month. Free and Starter use the S16 deployment class, currently 16 concurrent queries and mutations and 8 concurrent scheduled jobs. Function calls include client calls, scheduled executions, subscription updates, and file accesses. Non-US regions are listed at 1.3× US pricing. Free caps are hard limits; Starter is metered beyond included usage. [Convex limits and pricing notes](https://docs.convex.dev/production/state/limits)

Cloudflare Pages currently allows 500 builds/month on Free, one concurrent build, a 20-minute build timeout, 20,000 site files, and 25 MiB per static asset. Static delivery fits this app well. Pages Functions consume the Workers quota; Workers Free currently allows 100,000 requests/day, so avoid routing normal API traffic through Pages Functions. [Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

Clerk Pro currently lists $20/month when billed annually, with MFA and 50,000 monthly retained users included per app; phone authentication is paid for production and SMS delivery may add usage cost. This is a planning snapshot, not a quote. [Clerk pricing](https://clerk.com/pricing)

The supplied planning envelope is up to 20 concurrent customers and about 100 customer visits per day; this is not an order-count estimate. Start staging on S16 and measure peak query/mutation concurrency, calls, I/O, storage, egress, and action usage. S16 permits 16 concurrent queries and mutations, so 20 simultaneous sessions are not equivalent to 20 simultaneous function executions, but bursts could exceed the execution limit. Use indexed queries and bounded pagination. Order tracking currently polls every eight seconds; measure this load in staging before deciding whether to switch to a Convex live subscription. Do not assume Free is safe for production until staging measurements are reviewed.

## 9. Deployment, domains, and rollback

- Build the static Pages site from this GitHub repository. Keep the Flask application and source database untouched while reviewing the static staging build; the staging Pages build does not deploy or write to them.
- Create a dedicated staging Pages project/branch and Convex staging deployment. Keep staging data synthetic; do not copy production customer PII. Use Clerk's development instance and Razorpay Test Mode. Production provider settings remain separate.
- No domain is owned yet. Use the Pages `*.pages.dev` hostname for staging and leave custom-domain setup untouched. A production Clerk instance cannot use a provider preview domain, so production auth activation follows domain purchase.
- Later, a custom apex domain requires its zone and nameservers on Cloudflare. A subdomain can use a CNAME to the Pages site, but the domain must first be attached to the Pages project. [Cloudflare Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
- Before cutover, verify the new system contains only synthetic staging accounts/orders and reviewed public catalog/content. Do not export or import previous customer profiles, addresses, credentials, sessions, or orders.
- At cutover, freeze legacy writes and settle or reconcile any in-flight Razorpay payments in the legacy system. Keep historical customer/order data out of the new system, then point the agreed domain to Pages and provider webhooks to Convex. Do not dual-process payment webhooks.
- Keep the old app read-only for a time window selected by the owner. A rollback must freeze new Convex writes, reconcile all Convex orders and Razorpay events, preserve them, and transfer/resolve the post-snapshot delta before legacy checkout is reopened. A DNS revert alone is not a data rollback.
- Use separate development/staging/production Convex deployments and Pages environments. Keep provider keys out of frontend bundles, Git, issue text, and logs. Use Razorpay Test Mode for rehearsal; use separate live credentials only after the owner supplies them to the production secret store.

## 10. Source parity and known gaps

The implementation renders the public site as static Pages output and routes customer, admin, delivery, checkout, cake quote, and payment operations to Clerk plus Convex. It includes admin menu/add-on/coupon/team/content management, delivery assignment/completion, a JSON report download, and protected cake-reference access. Staging seeds only repository-owned catalog data.

Known differences or source gaps to resolve:

- There is no branch entity in the current data model. Assume one location for version one; add branch IDs before launch if a second location is planned. Per-branch stock/pricing, order routing, and dashboard scoping would require a schema expansion.
- There is no automated order-status SMS flow in the current API; preserve the current behavior unless the owner requests it as a separate feature.
- Customer cancel/refund is not an API operation, despite refund-policy copy.
- Configure Clerk MFA for administrators in the development instance before staging review.
- No production cutover/import has been performed. Legacy completed orders and open orders remain in the source database; this staging system starts with no orders.
- The admin export is JSON rather than the legacy Excel workbook. Refund/cancel workflow and automated status SMS are not implemented in the current source API.

## 11. Decisions and data scope

- Custom domain/DNS: none now; defer purchase and DNS changes. Use `pages.dev` for staging.
- Staging: required, with isolated Pages and Convex environments, Clerk development auth, and Razorpay Test Mode.
- Traffic: budget for up to 20 concurrent customers and about 100 customer visits/day; validate actual function burst usage in staging.
- Prior customers: exclude legacy customer profiles, addresses, password hashes, OTP material, and sessions from the new system. This design does not delete or mutate records in the legacy source database.
- Branches: assume one location for version one because the GitHub model has no branch concept; branch-specific inventory/pricing would require a schema expansion.
- Auth behavior: Customers use Google OAuth through Clerk and complete their Convex profile once; Clerk user ID prevents duplicate profiles. Delivery accounts remain rostered by an administrator and activated after their existing verified sign-in.

No legacy customer profiles, addresses, passwords, OTP material, sessions, or orders are imported. Staging starts with repository-owned catalog seed data only. The GitHub repository contains no production export, and the legacy source database is unchanged.

### Domain options for later

1. **Simplest fit:** Cloudflare Registrar. It sells/renews at registry cost, includes WHOIS redaction and DNSSEC, and pairs directly with Pages. The tradeoff is that Cloudflare Registrar domains must use Cloudflare nameservers; you cannot switch to a different DNS provider while the domain is there. [Cloudflare Registrar overview](https://developers.cloudflare.com/registrar/), [Cloudflare Registrar registration requirements](https://developers.cloudflare.com/registrar/get-started/register-domain/)
2. **Keep registrar flexibility:** Porkbun for registration, with DNS hosted at Cloudflare. Porkbun currently lists free WHOIS privacy and shows registration/renewal/transfer prices on its domain page; Cloudflare says a third-party-registered domain can still use Cloudflare DNS. Compare the renewal price for the exact TLD before purchase. [Porkbun .com pricing](https://porkbun.com/products/domains/com), [Cloudflare Registrar overview](https://developers.cloudflare.com/registrar/about/), [Cloudflare DNS FAQ](https://developers.cloudflare.com/dns/faq/)

For the brand, check availability of `.com` first; if the business primarily serves India and the budget allows, also consider owning the matching `.in`. Do not buy either until the owner selects the exact name. Once purchased, use a Cloudflare Pages custom domain: apex requires the domain zone/nameservers on Cloudflare; a subdomain can point to Pages with a CNAME after adding it in the Pages dashboard. [Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)

## 12. Official platform references

- [Convex Auth](https://docs.convex.dev/auth/convex-auth/)
- [Convex function and database limits](https://docs.convex.dev/production/state/limits)
- [Convex indexes](https://docs.convex.dev/database/reading-data/indexes)
- [Convex HTTP actions](https://docs.convex.dev/functions/http-actions)
- [Convex cron jobs](https://docs.convex.dev/scheduling/cron-jobs)
- [Convex file storage security](https://docs.convex.dev/file-storage/overview)
- [Clerk and Convex integration](https://docs.convex.dev/auth/clerk)
- [Clerk phone, password, and MFA options](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options)
- [Convex preview deployments and deploy keys](https://docs.convex.dev/production/multiple-deployments)
- [Clerk pricing](https://clerk.com/pricing)
- [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- [Cloudflare Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare Registrar overview](https://developers.cloudflare.com/registrar/)
- [Porkbun domain pricing](https://porkbun.com/products/domains/com)
- [Razorpay webhooks](https://razorpay.com/docs/webhooks/)
- [Convex environment variables](https://docs.convex.dev/production/environment-variables)
- [Convex CLI environment commands](https://docs.convex.dev/cli/reference/env)
