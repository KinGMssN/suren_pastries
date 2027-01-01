# Convex Free-plan manual backup and restore

This procedure is for the **separate staging Convex project**. Never select or use the restaurant's real production project for staging work. Convex Free does not provide scheduled backups. Dashboard-created manual backups are retained for seven days and Free/Starter deployments can retain up to two manual backups. Download a copy for longer retention. Check current plan limits before relying on a backup.

## Create a backup

1. Announce a maintenance window and pause staging checkout, payment callbacks and other order writes. Wait for in-flight work to finish.
2. In the Convex dashboard, select the separate staging project and confirm its persistent deployment name and URL. Open **Backups & Restore** (dashboard wording may change) and choose **Backup Now**. Include file storage when offered. Wait until the backup is complete.
3. Download the completed archive to an encrypted location outside the repository. Do not put it in Git, a website upload directory, or a public cloud bucket. Record the timestamp, staging deployment name, application commit, archive size and SHA-256 digest in a private operations record. Check the archive can be opened and its file list is readable without printing customer data.
4. Keep a separate secure record of the Convex environment variable names and values, Clerk/Razorpay setup, webhook URL, and deployment configuration. A data export does not back up code, environment variables, deploy keys, webhook configuration or GitHub/Cloudflare settings. Never put secret values in this repository.
5. Resume staging writes after confirming the backup completed and the site is healthy.

The Convex CLI can also export a deployment when used with an explicit deployment-scoped staging key and target. Use the exact deployment name from the staging dashboard and include file storage. Never use `--prod` without independently confirming the selected project and target. Keep the export archive outside the repository and validate it locally.

## Restore a backup

Restore replaces data in the selected deployment and can discard writes made after the backup. First pause staging checkout, webhooks and other writes, and create/download a fresh pre-restore backup.

1. Verify the archive's recorded digest and identify its exact source deployment and timestamp.
2. In the Convex dashboard, select the **same separate staging project** and exact persistent deployment. Use the restore action for the downloaded backup and read the destructive confirmation carefully. Do not restore a staging archive to the restaurant's production project.
3. If using the CLI, use a deploy key scoped only to that staging deployment and an explicit deployment target. Verify the command's displayed target before confirming replacement. Do not use an admin key or a key from the real production project.
4. Redeploy the matching application commit only after owner approval. Re-enter any environment variables from the secure operations record; restore does not recreate them. Recheck Clerk issuer, Razorpay Test Mode credentials, unique staging webhook secret, webhook URL, and GitHub/Cloudflare staging settings.
5. Verify the menu, admin access, storage references, dashboard totals and a synthetic end-to-end order/payment in Test Mode. Keep writes paused until checks pass. Document the restore outcome and then resume staging traffic.

## Operational limits

- Manual Convex backups are short-lived in the service; keep downloaded encrypted copies for the retention period the business needs.
- Backups may contain personal data and uploaded files. Limit access and follow the business's retention policy.
- A Free-plan storage or bandwidth quota can prevent an operation from completing. Check the dashboard status; do not assume a requested backup or restore succeeded until it reports completion.
- No backup, restore, hosted data read or hosted data mutation has been performed as part of the local repository changes.
