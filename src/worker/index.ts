import { app } from "./app";
import type { Env } from "./env";

/*
 * Static assets (the React app) are served by Workers Static Assets before
 * this handler runs; only `/api/*` reaches here (see `run_worker_first`).
 */
export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
