import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// Builds the Worker in src/index.js (settings in cloudflare.config.ts). Its only static file is the landing page:
// ../landing becomes the Worker's static assets, so landing/index.html is served at / by Cloudflare without running
// the Worker (static asset requests don't count toward the daily request limit). Everything else runs the Worker.
export default defineConfig({ publicDir: "../landing", plugins: [cloudflare()] });
