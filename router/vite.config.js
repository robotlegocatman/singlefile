import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// Builds the Worker in src/index.js (settings in cloudflare.config.ts). No frontend: the site comes from GitHub.
export default defineConfig({ plugins: [cloudflare()] });
