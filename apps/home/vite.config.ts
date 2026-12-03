import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // The port central-login-plan.md §2.4 gives the home app (its registry's
  // dev origin). Other apps: Sprint Diary 5173, Tidemark 5174, Sandglass
  // 5175, accounts 5176.
  server: { port: 5172 },
  plugins: [react(), cloudflare()],
  build: {
    // Never inline assets as data: URIs. Small font subsets would otherwise be
    // inlined into the CSS, and the CSP (font-src 'self') blocks data: fonts.
    assetsInlineLimit: 0,
    // React, React DOM and the five Web Awesome components the pages use.
    chunkSizeWarningLimit: 500,
  },
});
