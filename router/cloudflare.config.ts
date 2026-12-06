// The poop.skin router Worker (fancy-unit-4afd): landing page, Achromatize at /a/, Lumen for the rest.
// Deploy from this folder with: cf deploy   (set CLOUDFLARE_ACCOUNT_ID to the poop.skin account first)
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "fancy-unit-4afd",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-01",
  },
});
