# Staging setup

This repository is prepared to deploy a static Cloudflare Pages site with a separate Convex project and that project's persistent production deployment. The staging workflow is `.github/workflows/deploy-pages-staging.yml`. It does not run until the external accounts, environment variables, and secrets below are configured. This is a staging-only Convex project; its “production” deployment is not the restaurant's production project.

Staging uses the Cloudflare `pages.dev` address. Do not buy or connect a custom domain or change DNS now. The Pages output is `noindex`; that discourages search indexing but does not make the URL private. Staging must use test payment keys and synthetic customer accounts.

## 1. Create the staging services

1. In Cloudflare, create a **Direct Upload** Pages project named `suren-pastries-staging`. Do not connect the Git repository or enable automatic builds; GitHub Actions publishes the built `dist` directory with Wrangler after an explicit manual dispatch.
2. In Convex, create a **separate project** named for staging, then use its persistent production deployment. Create a deploy key scoped only to that deployment. Do not use a preview key, the restaurant's real production deployment key, or an admin key. Record the exact deployment name shown in the dashboard; the workflow checks that the deploy key prefix and both URLs match this name. Convex projects keep their production deployments separately; Free preview deployments are temporary and are not used here. [Convex deployments](https://docs.convex.dev/production/multiple-deployments)
3. Create or select a Clerk **development** instance. Enable Google OAuth, add the Pages staging URL to the allowed origins and redirect URLs (including `/sso-callback`), and require MFA for administrator accounts. Customer sign-in uses the Google OAuth button; customers do not use passwords or OTP. Delivery personnel do not use Clerk.
4. Create a Clerk JWT template named `convex` with these claims:

   ```json
   {
     "aud": "convex",
     "email": "{{user.primary_email_address}}",
     "name": "{{user.full_name}}",
     "full_name": "{{user.full_name}}",
     "phone_number": "{{user.primary_phone_number}}",
     "phone_number_verified": "{{user.phone_number_verified}}"
   }
   ```

   The existing `convex` template name is required. Convex reads the signed email claim for initial administrator assignment; it binds the assignment to the stable Clerk subject on first authorized sign-in. Customers enter their name and phone number once in the profile-completion form. [Clerk JWT templates](https://clerk.com/docs/guides/sessions/jwt-templates)

## 2. Prepare the new empty staging Convex project

After reviewing the changes and approving a deployment, use the new staging project's deployment-scoped key securely on a trusted workstation or in GitHub's `staging` environment. The command is intentionally plain `convex deploy`; the key selects the project deployment:

```powershell
npm ci
npm run convex:deploy:staging
```

Copy the deployment name, backend URL (`https://<deployment-name>.convex.cloud`) and site URL (`https://<deployment-name>.convex.site`) from the **new staging project** dashboard. Set these environment variables in that deployment's settings:

- `CLERK_JWT_ISSUER_DOMAIN` — the Clerk development instance issuer URL, including `https://`.
- `STAGING_WEB_ORIGIN` — the full Pages staging origin, such as `https://staging.<pages-project>.pages.dev`, with no trailing slash. This restricts browser access to private cake-reference images to the staging site.
- `RAZORPAY_KEY_ID` — a Razorpay **Test Mode** key ID.
- `RAZORPAY_KEY_SECRET` — its Test Mode secret.
- `RAZORPAY_WEBHOOK_SECRET` — a new webhook signing secret for staging.
- `INITIAL_ADMIN_SETUP_TOKEN` — a randomly generated, one-time staging bootstrap token.
- `INITIAL_ADMIN_EMAIL` — the verified primary email of the Clerk account allowed to perform initial Super Admin bootstrap.

Set `CLERK_JWT_ISSUER_DOMAIN` before the next code deploy so Convex loads the correct Clerk issuer. Configure the Razorpay Test Mode webhook to send `payment.captured`, `payment.failed`, `order.paid`, and `refund.processed` to:

```text
https://<your-convex-site-host>/payments/razorpay/webhook
```

Use the same webhook signing secret in the staging project's deployment environment. Customer authentication does not use Twilio, phone verification, or OTP.

## 3. Configure the GitHub `staging` environment

In the GitHub repository, create an environment named `staging`. Add these **variables**:

| Variable | Value |
|---|---|
| `PAGES_STAGING_URL` | Branch URL, commonly `https://staging.<pages-project>.pages.dev` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| `CONVEX_STAGING_URL` | New staging project's production deployment URL ending in `.convex.cloud` |
| `CONVEX_STAGING_SITE_URL` | Convex staging project URL ending in `.convex.site` |
| `CONVEX_STAGING_DEPLOYMENT_NAME` | Exact deployment name shown by the new staging project |
| `CLERK_JWT_ISSUER_DOMAIN` | Same issuer URL set on the staging project deployment |
| `CLERK_STAGING_PUBLISHABLE_KEY` | Clerk development publishable key |

The workflow pins the Pages project to `suren-pastries-staging`; it does not read a GitHub Pages project-name variable. Create that exact Pages project and scope the Cloudflare token to it where Cloudflare permits.

Add these **secrets** to the same environment:

| Secret | Value |
|---|---|
| `CONVEX_STAGING_DEPLOY_KEY` | Deploy key scoped only to the new staging project's production deployment |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with permission to deploy to `suren-pastries-staging` |

Keep all Razorpay secrets and both one-time admin bootstrap values in the new staging Convex environment. They must not be placed in GitHub variables or the frontend build. Configure a unique staging webhook secret and Test Mode Razorpay keys; never copy production secrets here.

## 4. Deploy the staging branch

Pushing to the `staging` branch does not deploy. After verifying the GitHub secret and variables in the `staging` environment against the new Convex project's dashboard, an owner can manually run **Deploy Cloudflare Pages staging** on branch `staging` and explicitly set `confirm_staging_deploy` to `true`. Without that explicit input, the job is skipped. The workflow also fails unless the deploy key starts with `prod:<configured-staging-deployment-name>|` and both Convex URLs match that exact deployment name. It hard-codes the Pages project to `suren-pastries-staging` and deploys only its `staging` Pages branch. A preview key, a key for a different Convex deployment, or mismatched URLs fail validation. Cloudflare token scope and actual GitHub values still require dashboard verification. Do not dispatch until the owner has approved deployment and completed those checks.

The generated `config.js` contains only the public Convex URLs and Clerk publishable key. It never contains the Razorpay secret, webhook secret, deploy keys, or admin bootstrap token.

## 5. Initialize access and catalog

1. Open `/admin/login` on the staging Pages URL and sign in to Clerk using the account matching `INITIAL_ADMIN_EMAIL`. Initial bootstrap also requires `INITIAL_ADMIN_SETUP_TOKEN`; other signed-in accounts cannot claim this role.
2. After setup succeeds, remove both bootstrap values from the staging Convex deployment. The bootstrap mutation refuses to add another first admin once one exists.
3. Immediately after the first approved deployment and admin bootstrap, take/verify the manual backup described in [Convex Free-plan backup and restore](convex-free-backups.md), pause order/payment writes, then run the one-time [order totals backfill](order-stats-backfill.md) on the new empty staging project. Confirm completion before continuing. This must happen before creating an order.
4. Open `/admin` and choose **Initialize staging catalog**. It imports only the checked-in public menu, team, site content, and default coupons. It does not seed customers, addresses, staff accounts, or orders.
5. Add delivery partners from **Delivery Staff**, providing their name, unique mobile number and initial password. They sign in at `/delivery` without Clerk. Password resets and deactivation are managed from the same section.
6. Submit a synthetic test order and exercise checkout only with synthetic accounts and Razorpay Test Mode. Verify payment behavior, order status changes, delivery assignment, COD collection, account deletion, and private cake-reference access before considering production.

## Capacity and domain timing

Plan for the supplied estimate of up to 20 concurrent customers and about 100 visits per day. This is a small initial workload; measure Convex function concurrency, call counts, database I/O, storage, and payment actions during staging. The current 8-second tracking poll should be included in those measurements.

No custom domain or DNS is needed for staging. When the business is ready to buy a domain, compare Cloudflare Registrar (simple Cloudflare DNS integration) with a registrar such as Porkbun plus Cloudflare DNS (more registrar flexibility). Choose the exact brand domain and compare renewal pricing then; this repository leaves DNS untouched. See [the migration design](phase1-target-design.md#domain-options-for-later) for the tradeoffs.

For Convex environment variable management and deployment configuration, see [Convex environment variables](https://docs.convex.dev/production/environment-variables) and [Convex CLI environment commands](https://docs.convex.dev/cli/reference/env).
