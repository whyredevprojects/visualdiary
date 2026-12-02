import { accountsRoutes, describeError, HttpError } from "@workspace/accounts/server";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody } from "../shared/api";
import type { AppEnv } from "./env";
import { sameOriginOnly, withServices } from "./middleware";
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
 * Foundation-owned. Each feature slice owns its router file(s) under
 * routes/ and adds endpoints there; nobody needs to edit this file.
 *
 * Each router is mounted under its own prefix on purpose: in Hono, a
 * sub-router's `.use()` middleware applies to every path under its mount
 * point, so sharing a prefix would leak `requireUser` onto public routes.
 */
export const app = new Hono<AppEnv>()
  .basePath("/api")
  .use(secureHeaders())
  .use(withServices)
  // The shared account system: sign-up, sign-in, sessions, magic links.
  .route("/auth", accountsRoutes())
  .route("/config", configRoutes)
  .use(sameOriginOnly)
  .route("/me", meRoutes)
  // now slice
  .route("/now", nowRoutes)
  .route("/punch", punchRoutes)
  // timesheet_history slice
  .route("/days", dayRoutes)
  .route("/timesheet", timesheetRoutes)
  // stats_tags slice
  .route("/stats", statsRoutes)
  .route("/tags", tagRoutes)
  // settings_pwa slice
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
