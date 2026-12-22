// The poop.skin router Worker (fancy-unit-4afd): landing page, Lumen's chat at /~chat/, Lumen for the rest.
// Pushing a change in router/ to main on GitHub deploys it automatically (Cloudflare Workers Builds: npm ci, then cf deploy).
// By hand, from this folder: cf deploy   (set CLOUDFLARE_ACCOUNT_ID to the poop.skin account first)
// CHAT: the LumenChat Durable Object (src/chat.js), with its own SQLite storage for accounts and messages.
// FILES: the R2 bucket lumen-chat-files, for chat attachments and profile pictures.
// AI: Workers AI, for Lumen AI, the chatbot on Lumen's AI page (src/ai.js). Free: 10,000 neurons a day for the account.
// CF_ANALYTICS_TOKEN: a read-only API token (Account Analytics: Read, Zone Analytics: Read) for the insights page
//   (src/insights.js). Its value is set in the dashboard: fancy-unit-4afd → Settings → Variables and Secrets.
// GA_PROPERTY_ID, GA_SERVICE_KEY: the Google Analytics property number and a Google Cloud service account's JSON key
//   (project lumen-insights-517102, Viewer on the property) for the insights page's visitors (src/analytics.js). Same place.
// ADSTERRA_API_KEY: an Adsterra API token for the insights page's ad revenue (src/adsterra.js). Same place.
// Saving anything in the dashboard drops CHAT's worker name from the remote settings, and the next automatic build
//   then stops on the difference; deploy once by hand with: cf deploy --force
import { defineConfig, bindings, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "fancy-unit-4afd",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-01",
    // The landing page (../landing, see vite.config.js) at /, without running the Worker; any other path runs it.
    assets: { htmlHandling: "auto-trailing-slash", notFoundHandling: "none" },
    exports: {
      LumenChat: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      CHAT: bindings.durableObject({ worker: "fancy-unit-4afd", exportName: "LumenChat" }),
      FILES: bindings.r2({ name: "lumen-chat-files" }),
      AI: bindings.ai({ dev: { remote: true } }),   // Workers AI has no local copy: local dev uses the real one (and its free neurons)
      CF_ANALYTICS_TOKEN: bindings.secret(),
      GA_PROPERTY_ID: bindings.secret(),
      GA_SERVICE_KEY: bindings.secret(),
      ADSTERRA_API_KEY: bindings.secret(),
    },
  },
});
