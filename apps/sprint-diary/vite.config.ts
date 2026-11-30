import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  build: {
    // Budget for the main client chunk (React, React Router, zod and the
    // better-auth client ≈ 160 kB gzipped). Raise it deliberately, not casually.
    chunkSizeWarningLimit: 560,
  },
});
