import { readFile } from "node:fs/promises";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { FAKE_ACCOUNTS_WRANGLER_CONFIG } from "@workspace/accounts/testing";
import { defineConfig, type Plugin } from "vite";

const SW_SOURCE = "src/client/sw/sw.ts";

/**
 * Serves the service worker at /sw.js. In the build it is a second client
 * entry with a fixed, unhashed file name at the site root; in dev it is
 * transformed on request (it imports nothing, so the output is a plain
 * classic script either way).
 */
function serviceWorker(): Plugin {
  return {
    name: "tidemark:service-worker",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split("?")[0] !== "/sw.js") return next();
        try {
          const env = server.environments.client;
          const result = await env.transformRequest(`/${SW_SOURCE}`);
          if (!result) throw new Error("Service worker transform failed");
          res.setHeader("Content-Type", "text/javascript");
          res.setHeader("Cache-Control", "no-cache");
          res.setHeader("Service-Worker-Allowed", "/");
          res.end(result.code);
        } catch (error) {
          next(error);
        }
      });
    },
    // Fail early if the worker grows an import (it must stay standalone).
    async buildStart() {
      const source = await readFile(SW_SOURCE, "utf8");
      if (/^\s*import\s/m.test(source)) this.error("sw.ts must not import modules");
    },
  };
}

/**
 * Where local D1 and other binding state lives. The end-to-end suite
 * (playwright.config.ts) points this at a throwaway directory so it never
 * touches a developer's own .wrangler/state; `wrangler d1 migrations apply
 * --local --persist-to <dir>` writes to the same place.
 */
const persistTo = process.env.TIDEMARK_PERSIST_TO;

/**
 * The ACCOUNTS service binding, locally. By default (`pnpm dev`, the e2e
 * suite) the dev server runs the fake accounts Worker beside the app, and
 * "Sign in" opens a plain form at /api/auth/dev-login. `pnpm dev:suite`
 * (ACCOUNTS_MODE=suite) runs no fake, so the binding reaches a running
 * `pnpm --filter accounts dev` through the local dev registry; set
 * ACCOUNTS_URL=http://localhost:5176 in .dev.vars for that. Never part of a
 * build: a Worker named "accounts" must not be deployed from here.
 */
function accountsWorkers(command: "build" | "serve") {
  if (command !== "serve" || process.env.ACCOUNTS_MODE === "suite") return [];
  // Named exactly "accounts" (the binding's service), even under
  // CLOUDFLARE_ENV=e2e, which would otherwise make it "accounts-e2e".
  return [{ configPath: FAKE_ACCOUNTS_WRANGLER_CONFIG, config: { name: "accounts" } }];
}

export default defineConfig(({ command }) => ({
  plugins: [
    serviceWorker(),
    react(),
    cloudflare({
      ...(persistTo ? { persistState: { path: persistTo } } : {}),
      auxiliaryWorkers: accountsWorkers(command),
    }),
  ],
  // Sprint Diary has Vite's default (5173); the accounts registry lists 5174 for Tidemark.
  server: { port: 5174 },
  environments: {
    client: {
      build: {
        rollupOptions: {
          input: { index: "index.html", sw: SW_SOURCE },
          output: {
            entryFileNames: (chunk) => (chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js"),
          },
        },
      },
    },
  },
  build: {
    // React, React Router, TanStack Query, zod and the Web Awesome
    // components we use. Raise deliberately, not casually.
    chunkSizeWarningLimit: 800,
  },
}));
