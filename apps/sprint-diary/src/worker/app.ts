import { accountsRoutes, describeError, HttpError } from "@workspace/accounts/server";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody } from "../shared/api-types";
import type { AppEnv } from "./env";
import { sameOriginOnly, withServices } from "./middleware";
import { configRoutes } from "./routes/config";
import { entryRoutes } from "./routes/entries";
import { inviteRoutes } from "./routes/invites";
import { linkRoutes } from "./routes/links";
import { meRoutes } from "./routes/me";
import { sprintRoutes } from "./routes/sprints";
import { teamRoutes } from "./routes/teams";

/*
 * Each router is mounted under its own prefix on purpose: in Hono, a
 * sub-router's `.use()` middleware applies to every path under its mount
 * point, so sharing a prefix would leak `requireUser` onto public routes.
 */
export const app = new Hono<AppEnv>()
  .basePath("/api")
  // HSTS, nosniff, frame denial etc. on API responses (static assets get
  // theirs from public/_headers).
  .use(secureHeaders())
  .use(withServices)
  // better-auth handles everything under /api/auth (passwordless sign-in
  // by emailed link or code, sessions, profile) for the shared account
  // system, with per-IP throttling and the Turnstile check (packages/accounts).
  .route("/auth", accountsRoutes())
  .route("/config", configRoutes)
  .use(sameOriginOnly)
  .route("/me", meRoutes)
  .route("/teams", teamRoutes)
  .route("/invites", inviteRoutes)
  .route("/sprints", sprintRoutes)
  .route("/entries", entryRoutes)
  .route("/links", linkRoutes);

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
