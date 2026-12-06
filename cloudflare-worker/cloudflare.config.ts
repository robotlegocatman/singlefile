// The singlefile Worker: serves the loader from the GitHub repo (see src/index.js).
// Deploy from this folder with: cf deploy   (set CLOUDFLARE_ACCOUNT_ID to the poop.skin account first)
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "singlefile",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-11-27",
  },
});
