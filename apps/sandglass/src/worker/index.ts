import { describeError } from "@workspace/accounts/server";
import { app } from "./app";
import { runReminders } from "./cron/reminders";
import type { Env } from "./env";

/*
 * Static assets (the React app) are served by Workers Static Assets before
 * this handler runs; only `/api/*` reaches here (see `run_worker_first`).
 */
export default {
  fetch: app.fetch,
  // Every minute (wrangler.jsonc): send the reminders that are due.
  scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runReminders(env, Math.max(Date.now(), controller.scheduledTime)).catch((error: unknown) => {
        console.error("Reminder run failed", describeError(error));
      }),
    );
  },
} satisfies ExportedHandler<Env>;
