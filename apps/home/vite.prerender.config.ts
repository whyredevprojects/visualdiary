import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Builds the server-render entry used once, at build time, by
 * scripts/prerender.ts to write the public pages as static HTML
 * (docs/home/design.md §8). Nothing from here is deployed.
 */
export default defineConfig({
  plugins: [react()],
  build: {
    ssr: "src/client/prerender.tsx",
    outDir: "dist/prerender",
    emptyOutDir: true,
    copyPublicDir: false,
  },
});
