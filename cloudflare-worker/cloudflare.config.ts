// The singlefile Worker: serves the loader from the GitHub repo (see src/index.js).
// Deploy from this folder with: cf deploy   (set CLOUDFLARE_ACCOUNT_ID to the poop.skin account first)
// AI: Workers AI, used for Achromatize's AI page (/~ai/chat) because Achroma's own AI server stopped answering.
import { defineConfig, bindings } from "cf/config";

export default defineConfig({
  worker: {
    name: "singlefile",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-11-27",
    env: {
      AI: bindings.ai(),
    },
  },
});
