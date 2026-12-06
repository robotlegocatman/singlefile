// The poop.skin router Worker (fancy-unit-4afd): landing page, Achromatize at /a/, Lumen for the rest.
// Pushing a change in router/ to main on GitHub deploys it automatically (Cloudflare Workers Builds: npm ci, then cf deploy).
// By hand, from this folder: cf deploy   (set CLOUDFLARE_ACCOUNT_ID to the poop.skin account first)
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "fancy-unit-4afd",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-01",
  },
});
