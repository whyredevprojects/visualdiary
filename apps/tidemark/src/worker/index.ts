import { describeError } from "@workspace/accounts/server";
import { app } from "./app";
import type { Env } from "./env";
import { runScheduler } from "./nudges/scheduler";

/*
 * Static assets (the React app) are served by Workers Static Assets before
 * this handler runs; only `/api/*` reaches here (see `run_worker_first`).
 */
export default {
  fetch: app.fetch,
  // Every 5 minutes (wrangler.jsonc): send the nudges that are due.
  scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runScheduler(env, Math.max(Date.now(), controller.scheduledTime)).catch((error: unknown) => {
        console.error("Nudge run failed", describeError(error));
      }),
    );
  },
} satisfies ExportedHandler<Env>;
