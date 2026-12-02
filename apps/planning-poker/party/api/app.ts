import {
  accountsRoutes,
  describeError,
  HttpError,
  publicAccountsConfig,
  requireUser,
  sameOriginOnly,
} from "@workspace/accounts/server";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody, MeDto, PublicConfigDto } from "../../src/app/shared/team-api";
import { getAuth } from "./auth";
import type { AppEnv } from "./env";
import { inviteRoutes, teamRoutes } from "./teams";

const withAuth = createMiddleware<AppEnv>(async (c, next) => {
  c.set("auth", getAuth(c.env));
  await next();
});

/*
 * The Worker's JSON API, under /api. Each router is mounted under its own prefix: in Hono a
 * sub-router's `.use()` applies to every path under its mount point, so sharing a prefix would
 * leak `requireUser` onto public routes.
 */
export const app = new Hono<AppEnv>()
  .basePath("/api")
  .use(secureHeaders())
  // Public runtime configuration (no auth instance needed, so it works without secrets).
  .get("/config", (c) => c.json<PublicConfigDto>(publicAccountsConfig(c.env)))
  .use(withAuth)
  // The shared account system: sign-in by link or code, sessions, profile (name) updates.
  .route("/auth", accountsRoutes())
  .use(sameOriginOnly)
  .get("/me", requireUser, (c) => {
    const { id, email, name } = c.var.user;
    return c.json<MeDto>({ user: { id, email, name } });
  })
  .route("/teams", teamRoutes)
  .route("/invites", inviteRoutes);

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
