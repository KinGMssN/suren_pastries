import { spawnSync } from "node:child_process";

const deploymentName = process.env.CONVEX_STAGING_DEPLOYMENT_NAME;
const deployKey = process.env.CONVEX_DEPLOY_KEY;
const expectedPrefix = deploymentName ? `prod:${deploymentName}|` : "";
const expectedUrl = deploymentName ? `https://${deploymentName}.convex.cloud` : "";
const expectedSiteUrl = deploymentName ? `https://${deploymentName}.convex.site` : "";

if (
  !deploymentName ||
  !deployKey?.startsWith(expectedPrefix) ||
  process.env.CONVEX_URL !== expectedUrl ||
  process.env.CONVEX_SITE_URL !== expectedSiteUrl
) {
  console.error("Staging deploy blocked: key and URLs must match the configured staging project's production deployment.");
  process.exit(1);
}

const result = spawnSync("npx", ["convex", "deploy"], {
  stdio: "inherit",
  env: process.env,
  shell: process.platform === "win32",
});
if (result.error) {
  console.error(`Could not start Convex CLI: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
