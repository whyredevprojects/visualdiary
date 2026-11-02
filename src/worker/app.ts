import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody } from "../shared/api-types";
import type { AppEnv } from "./env";
import { HttpError } from "./lib/errors";
import { authRateLimit, sameOriginOnly, withServices } from "./middleware";
import { configRoutes } from "./routes/config";
import { entryRoutes } from "./routes/entries";
import { inviteRoutes } from "./routes/invites";
import { linkRoutes } from "./routes/links";
import { meRoutes } from "./routes/me";
import { sprintRoutes } from "./routes/sprints";
import { teamRoutes } from "./routes/teams";
import { requireTurnstile } from "./turnstile";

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
  // better-auth handles everything under /api/auth (sign-up, sign-in,
  // sessions, password reset, magic links). Everything that checks a
  // password or sends an email is throttled per IP; sign-out and profile
  // edits aren't, so a shared office IP can't lock people out of those.
  // Anything that sends an email or creates an account also needs a
  // Turnstile token when Turnstile is configured.
  .post("/auth/sign-in/*", authRateLimit)
  .post("/auth/sign-up/*", authRateLimit)
  .post("/auth/request-password-reset", authRateLimit)
  .post("/auth/reset-password", authRateLimit)
  .post("/auth/change-password", authRateLimit)
  .post("/auth/verify-password", authRateLimit)
  .post("/auth/change-email", authRateLimit)
  .post("/auth/delete-user", authRateLimit)
  .post("/auth/sign-up/*", requireTurnstile)
  .post("/auth/sign-in/magic-link", requireTurnstile)
  .post("/auth/request-password-reset", requireTurnstile)
  .on(["GET", "POST"], "/auth/*", (c) => c.var.auth.handler(c.req.raw))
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
  console.error("Unhandled error", err);
  return c.json<ApiErrorBody>(
    { error: { code: "internal", message: "Something went wrong" } },
    500,
  );
});
