# Suren Pastries deployment runbook

This runbook takes the merged repository from provider accounts to a working staging site. It then lists the separate steps required for a future production launch. Follow the staging sections first; no domain purchase or DNS change is needed now.

## Current state and architecture

- PR [#9](https://github.com/KinGMssN/suren_pastries/pull/9) is merged to `main`, and its CI checks passed.
- The staging service accounts, credentials, and `staging` branch still need to be configured.
- The target frontend is a static site built into `dist/` and uploaded to Cloudflare Pages by GitHub Actions.
- Convex runs the target backend functions and provides its database, file storage, and scheduled jobs. The schema is in `convex/schema.ts`. There is no separate PostgreSQL database to provision for this target.
- Clerk handles sign-in; Razorpay is used in Test Mode during staging.
- The existing Flask/Vercel app and its database are the legacy system. This deployment does not deploy to or delete data from them. No prior customer accounts, addresses, credentials, or orders are copied to the new Convex database.

## Important: make staging persistent

The current `package.json` script `convex:deploy:staging` runs `convex deploy --preview-name suren-pastries-staging`. Convex preview deployments are temporary: they are cleaned up after five days on Free and Starter, and after 14 days on Professional, Business, and Enterprise by default. Convex documents a separate project as the option for a more permanent staging environment. See [Convex multiple deployments](https://docs.convex.dev/production/multiple-deployments).

For the requested ongoing staging environment, create a separate Convex project for staging and change that script to:

```json
"convex:deploy:staging": "convex deploy"
```

Use a **production deploy key scoped to the staging project's deployment** as `CONVEX_STAGING_DEPLOY_KEY`. The word "production" describes the deployment type within that separate staging project; it must never be a key for the real production project. This directs the existing GitHub workflow to a durable staging database instead of an expiring preview. Make this small repository change and merge it to `main` before creating the `staging` branch.

## 1. Prepare the accounts

Use the existing GitHub account that owns `KinGMssN/suren_pastries`. Enable two-factor authentication for all provider accounts and keep account recovery details with the business owner.

Create or sign in to these accounts:

| Account | Use | Setup |
|---|---|---|
| Cloudflare | Hosts the static frontend | [Create a Cloudflare account](https://developers.cloudflare.com/fundamentals/account/create-account/) |
| Convex | Hosts backend functions, database, and files | [Create a Convex account](https://www.convex.dev/signup) |
| Clerk | Staging customer and admin authentication | [Create a Clerk account](https://clerk.com/docs/getting-started/quickstart/setup-clerk) |
| Razorpay | Optional staging payment tests | [Create a Razorpay account](https://d6xcmfyh68wv8.cloudfront.net/docs/payments/create-account/) |

Create a dedicated Clerk application named **Suren Pastries Staging** and use its Development instance for staging. Create a separate production application/instance only when preparing production. Development instances are not suitable for production traffic; see [Clerk environments](https://clerk.com/docs/guides/development/managing-environments).

## 2. Create the Cloudflare Pages project

The GitHub workflow builds the site and uploads `dist/` with Wrangler. It uses Pages Direct Upload, not Cloudflare's Git integration. Create a Direct Upload Pages project so the project matches the workflow; Cloudflare does not let a Direct Upload project switch to Git integration later. See [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) and [Direct Upload from CI](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/).

1. In the repository root, install dependencies and sign Wrangler in to the Cloudflare account:

   ```powershell
   npm ci
   npx wrangler@4.172.1 login
   ```

2. Create the project with the exact name expected by the staging configuration:

   ```powershell
   npx wrangler@4.172.1 pages project create suren-pastries-staging --production-branch main
   ```

   If the project already exists, skip creation. Do not connect a custom domain. The staging branch will use `https://staging.suren-pastries-staging.pages.dev`.

3. In Cloudflare, create an API token limited to the relevant account with **Account -> Cloudflare Pages -> Edit** permission. Keep its value for the GitHub secret in step 5. Record the Cloudflare account ID; it is an environment variable, not a secret.

## 3. Create the Convex staging backend and database

1. In the Convex dashboard, create a dedicated project named **Suren Pastries Staging**. Select a region close to the bakery's customers from the regions available in the dashboard. Do not use the production project.
2. Copy the staging deployment's `*.convex.cloud` URL and `*.convex.site` URL. Generate a deploy key scoped only to this staging project's deployment.
3. Add these environment variables to the staging deployment in the Convex dashboard:

   | Variable | Value |
   |---|---|
   | `CLERK_JWT_ISSUER_DOMAIN` | Clerk staging issuer URL, including `https://` |
   | `STAGING_WEB_ORIGIN` | `https://staging.suren-pastries-staging.pages.dev` |
   | `RAZORPAY_KEY_ID` | Razorpay Test Mode key ID; omit if checkout testing is deferred |
   | `RAZORPAY_KEY_SECRET` | Razorpay Test Mode secret; omit if checkout testing is deferred |
   | `RAZORPAY_WEBHOOK_SECRET` | A new random signing secret used only for the staging webhook |
   | `INITIAL_ADMIN_SETUP_TOKEN` | A long, randomly generated, one-time staging bootstrap token |

   Keep payment secrets and the bootstrap token in Convex. Never place them in a frontend variable or GitHub variable. The site build exposes only the public Convex URLs and Clerk publishable key.

The first deployment of the workflow applies `convex/schema.ts` and deploys the backend functions. Convex creates and manages the database as part of this deployment; do not create PostgreSQL tables or copy the legacy database.

## 4. Configure Clerk sign-in

In the Clerk **staging Development instance**:

1. Enable phone sign-in and phone verification, and collect the customer's full name. Configure any allowed origins/redirect URLs to include the Pages staging URL.
2. Enable the Convex integration and create a JWT template named exactly `convex`. The app requests this template when it gets a session token. Use the claims expected by the backend:

   ```json
   {
     "aud": "convex",
     "phone_number": "{{user.primary_phone_number}}",
     "phone_number_verified": "{{user.phone_number_verified}}",
     "full_name": "{{user.full_name}}"
   }
   ```

   The backend checks verified identity and phone claims; follow Clerk's [Convex integration guide](https://clerk.com/docs/guides/development/integrations/databases/convex) and [JWT template guide](https://clerk.com/docs/guides/sessions/jwt-templates).
3. Copy the Development instance's publishable key and issuer domain. The publishable key is safe for the browser; the issuer domain is used by the Convex deployment.
4. Require MFA for administrators where available. Use synthetic staging accounts only.

## 5. Configure GitHub Actions staging values

In `KinGMssN/suren_pastries`, go to **Settings -> Environments -> New environment** and create `staging`. Restrict deployments to the `staging` branch after it exists. GitHub documents environments and their protection rules [here](https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments).

Add these **environment variables** (the names must match `.github/workflows/deploy-pages-staging.yml`):

| Variable | Value |
|---|---|
| `PAGES_STAGING_URL` | `https://staging.suren-pastries-staging.pages.dev` |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID from Cloudflare |
| `CLOUDFLARE_PAGES_STAGING_PROJECT` | `suren-pastries-staging` |
| `CONVEX_STAGING_URL` | Staging Convex `*.convex.cloud` URL |
| `CONVEX_STAGING_SITE_URL` | Staging Convex `*.convex.site` URL |
| `CLERK_JWT_ISSUER_DOMAIN` | Clerk staging issuer URL |
| `CLERK_STAGING_PUBLISHABLE_KEY` | Clerk Development publishable key |

Add these **environment secrets**:

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare Pages API token from step 2 |
| `CONVEX_STAGING_DEPLOY_KEY` | Deploy key scoped to the separate staging Convex project |

Do not paste secret values into pull requests, issues, chat, or the repository. GitHub passes them only to the deployment job that references the `staging` environment.

## 6. Deploy the staging branch

After merging the script change from **Important: make staging persistent** and adding the Cloudflare, Convex, and Clerk values above:

1. Create `staging` from the latest `main` and push it. If no local `staging` branch exists:

   ```powershell
   git fetch origin
   git switch --create staging origin/main
   git push --set-upstream origin staging
   ```

2. Open **GitHub -> Actions -> Deploy Cloudflare Pages staging**. The workflow should show these successful stages: install dependencies, validate settings, deploy Convex functions/schema, build `dist/`, and upload the Pages `staging` deployment.
3. Visit `https://staging.suren-pastries-staging.pages.dev`. The static build sets `noindex`; this does not make the site private. Treat staging as public and use only synthetic data.

The workflow is `.github/workflows/deploy-pages-staging.yml`. A push to `staging` redeploys it. The workflow is not a production workflow and does not deploy the legacy Flask/Vercel application.

## 7. Initialize the empty staging database

1. Create a staging admin user in Clerk using a verified phone number.
2. Open `/admin/login` on the staging URL and use the one-time bootstrap token. The first account that completes bootstrap becomes the initial super admin.
3. Immediately remove `INITIAL_ADMIN_SETUP_TOKEN` from the Convex staging environment after bootstrap succeeds.
4. In `/admin`, select **Initialize staging catalog**. This imports the checked-in menu, team, site content, and default coupons. It does not import previous customers, saved addresses, delivery staff accounts, or orders.
5. Add test delivery roster entries from the admin dashboard. Activate a delivery account only after it signs in with the rostered verified phone number.

Staging starts with an empty Convex database. The legacy Flask/PostgreSQL database remains unchanged; this deployment does not erase previous customer records there. Any requested legacy deletion is a separate data-retention operation and should be performed against the confirmed source database with an approved backup/retention procedure.

## 8. Verify the staging release

Use synthetic names, addresses, phone numbers, inventory, and orders. Verify:

- Public pages, menu images, catalog availability, and coupon display.
- Clerk phone verification; customer profile, addresses, account deletion, and order history.
- Admin bootstrap removal, menu/catalog initialization, stock changes, order status, report export, and delivery assignment.
- Custom cake quote confirmation and private cake-reference authorization.
- COD checkout. If online payment is enabled, use only Razorpay Test Mode; configure a test webhook for `payment.captured`, `payment.failed`, and `order.paid` at `https://<convex-site-host>/payments/razorpay/webhook`. See [Razorpay webhooks](https://razorpay.com/docs/webhooks/).
- The workflow, Cloudflare Pages deployment, Convex function logs, database usage, and payment event results.

The planning envelope is up to 20 concurrent customers and around 100 visits per day. Observe Convex function calls, database reads/writes, file storage, and the order-tracking poll traffic during staging before setting production capacity or budget.

## 9. Production launch later

No production deployment workflow is configured yet. Do not point `main` at live services as part of staging setup. When the business selects a domain and launch date:

1. Create separate production Cloudflare, Convex, Clerk, and Razorpay production settings. Use a separate Pages project and a separate Convex production project/deployment so staging data and credentials cannot cross into production.
2. Add a protected GitHub `production` environment, production-only variables/secrets, and a production workflow. Require manual approval before the production job runs.
3. Connect the chosen domain and DNS only then. Update Clerk production redirect/issuer settings and production public URLs after the final domain is known.
4. Complete Razorpay merchant activation and test in Test Mode first. Configure Live Mode keys and a production webhook only during the approved cutover.
5. Initialize production from reviewed public catalog data. Do not migrate prior customer credentials, sessions, addresses, or customer profiles. The current target has no legacy customer import. Keep the legacy app read-only until its required records have been retained or removed according to the business's data policy.
6. Take a database backup/export before launch and rehearse a restore. During cutover, stop legacy checkout writes and reconcile pending payments before opening new checkout. A frontend rollback alone does not undo Convex database writes or payment events.

Custom domain and DNS are deliberately out of scope for now. The Pages `pages.dev` hostname is enough for staging. Revisit domain options in [the target design](docs/phase1-target-design.md#domain-options-for-later) when the business is ready to buy.

## Official platform references

- [Cloudflare Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)
- [Cloudflare Pages CI uploads and API token](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/)
- [Convex preview and multi-deployment guidance](https://docs.convex.dev/production/multiple-deployments)
- [Convex production deployments](https://docs.convex.dev/production/overview)
- [Clerk and Convex integration](https://clerk.com/docs/guides/development/integrations/databases/convex)
- [Clerk development and production instances](https://clerk.com/docs/guides/development/managing-environments)
- [GitHub Actions deployment environments](https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments)
- [Razorpay webhook setup](https://razorpay.com/docs/webhooks/)
