import { build } from "esbuild";

await build({
  entryPoints: ["app/static/js/convex-bridge.ts"],
  outfile: "app/static/js/convex-bridge.bundle.js",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  sourcemap: false,
  legalComments: "none",
});
