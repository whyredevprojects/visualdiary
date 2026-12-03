import { appAuthRoutes, describeError, HttpError } from "@workspace/accounts/app";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody } from "../shared/api";
import type { AppEnv } from "./env";
import { refreshRemindersAfterWrite, sameOriginOnly, withServices } from "./middleware";
import { configRoutes } from "./routes/config";
import { dayRoutes } from "./routes/days";
import { meRoutes } from "./routes/me";
import { nowRoutes, punchRoutes } from "./routes/now";
import { pushRoutes } from "./routes/push";
import { allowanceRoutes, dataRoutes, settingsRoutes } from "./routes/settings";
import { statsRoutes } from "./routes/stats";
import { tagRoutes } from "./routes/tags";
import { timesheetRoutes } from "./routes/timesheet";

/*
 * One router file per feature under routes/.
 *
 * Each router is mounted under its own prefix on purpose: in Hono, a
 * sub-router's `.use()` middleware applies to every path under its mount
 * point, so sharing a prefix would leak `requireUser` onto public routes.
 */
export const app = new Hono<AppEnv>()
  .basePath("/api")
  .use(secureHeaders())
  .use(withServices)
  // The central account system: session, sign-out, rename, and redirects to
  // the login page on accounts.deskdrawer.work. Applies its own same-origin check.
  .route("/auth", appAuthRoutes())
  .route("/config", configRoutes)
  .use(sameOriginOnly)
  // Punches and day edits move the next reminder (cron/reminders.ts).
  .use(refreshRemindersAfterWrite)
  .route("/me", meRoutes)
  .route("/now", nowRoutes)
  .route("/punch", punchRoutes)
  .route("/days", dayRoutes)
  .route("/timesheet", timesheetRoutes)
  .route("/stats", statsRoutes)
  .route("/tags", tagRoutes)
  .route("/settings", settingsRoutes)
  .route("/allowances", allowanceRoutes)
  .route("/push", pushRoutes)
  .route("/data", dataRoutes);

app.notFound((c) =>
  c.json<ApiErrorBody>({ error: { code: "not_found", message: "No such endpoint" } }, 404),
);

app.onError((err, c) => {
  if (err instanceof HttpError) {
    const body: ApiErrorBody = { error: { code: err.code, message: err.message } };
    if (err.fields) body.error.fields = err.fields;
    return c.json(body, err.status);
  }
  console.error("Unhandled error", describeError(err));
  return c.json<ApiErrorBody>(
    { error: { code: "internal", message: "Something went wrong" } },
    500,
  );
});
