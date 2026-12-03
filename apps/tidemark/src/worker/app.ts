import { appAuthRoutes, describeError, HttpError } from "@workspace/accounts/app";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody } from "../shared/api";
import { CoachError } from "./coach/errors";
import type { AppEnv } from "./env";
import { sameOriginOnly, withServices } from "./middleware";
import { coachRoutes } from "./routes/coach";
import { configRoutes } from "./routes/config";
import { dataRoutes, exportRoutes } from "./routes/data";
import { dayRoutes, todayRoutes } from "./routes/days";
import { entryRoutes } from "./routes/entries";
import { insightRoutes } from "./routes/insights";
import { jottingRoutes } from "./routes/jottings";
import { meRoutes, settingsRoutes } from "./routes/me";
import { pushRoutes } from "./routes/push";
import { reviewRoutes } from "./routes/reviews";
import { searchRoutes } from "./routes/search";

/*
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
  .route("/me", meRoutes)
  .route("/settings", settingsRoutes)
  .route("/today", todayRoutes)
  .route("/entries", entryRoutes)
  .route("/days", dayRoutes)
  .route("/jottings", jottingRoutes)
  .route("/search", searchRoutes)
  .route("/reviews", reviewRoutes)
  .route("/insights", insightRoutes)
  .route("/push", pushRoutes)
  .route("/coach", coachRoutes)
  .route("/export", exportRoutes)
  .route("/data", dataRoutes);

app.notFound((c) =>
  c.json<ApiErrorBody>({ error: { code: "not_found", message: "No such endpoint" } }, 404),
);

app.onError((err, c) => {
  if (err instanceof HttpError) {
    const body: ApiErrorBody = { error: { code: err.code, message: err.message } };
    if (err.fields) body.error.fields = err.fields;
    if (err instanceof CoachError) {
      body.error.coachError = err.kind;
      if (err.safetyBackstop) body.error.safetyBackstop = true;
    }
    return c.json(body, err.status);
  }
  console.error("Unhandled error", describeError(err));
  return c.json<ApiErrorBody>(
    { error: { code: "internal", message: "Something went wrong" } },
    500,
  );
});
