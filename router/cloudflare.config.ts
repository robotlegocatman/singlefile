// The poop.skin router Worker (fancy-unit-4afd): landing page, Achromatize at /a/, Lumen's chat at /~chat/, Lumen for the rest.
// Pushing a change in router/ to main on GitHub deploys it automatically (Cloudflare Workers Builds: npm ci, then cf deploy).
// By hand, from this folder: cf deploy   (set CLOUDFLARE_ACCOUNT_ID to the poop.skin account first)
// CHAT: the LumenChat Durable Object (src/chat.js), with its own SQLite storage for accounts and messages.
// FILES: the R2 bucket lumen-chat-files, for chat attachments and profile pictures.
// ACHROMATIZE: the singlefile Worker (Achromatize at /a/), called directly so it isn't a second billed request.
import { defineConfig, bindings, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "fancy-unit-4afd",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-01",
    exports: {
      LumenChat: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      CHAT: bindings.durableObject({ worker: "fancy-unit-4afd", exportName: "LumenChat" }),
      FILES: bindings.r2({ name: "lumen-chat-files" }),
      ACHROMATIZE: bindings.worker({ worker: "singlefile" }),
    },
  },
});
