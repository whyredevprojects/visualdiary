import {
  appAuthRoutes,
  describeError,
  HttpError,
  requireUser,
  sameOriginOnly,
} from "@workspace/accounts/app";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody, MeDto } from "../../src/app/shared/team-api";
import type { AppEnv } from "./env";
import { kindRoutes } from "./kinds";
import { inviteRoutes, teamRoutes } from "./teams";

/*
 * The Worker's JSON API, under /api. Each router is mounted under its own prefix: in Hono a
 * sub-router's `.use()` applies to every path under its mount point, so sharing a prefix would
 * leak `requireUser` onto public routes.
 *
 * GET routes have no side effects (the apps share a registrable domain, so a sibling app's page
 * can make the browser send GETs here with the session cookie); every write is a same-origin
 * POST, PATCH or DELETE.
 */
export const app = new Hono<AppEnv>()
  .basePath("/api")
  .use(secureHeaders())
  // The central accounts service: session, sign-out, name changes, and the redirect to the
  // login page (`/api/auth/login?next=…`). Applies its own same-origin check to writes.
  .route("/auth", appAuthRoutes())
  .use(sameOriginOnly)
  .get("/me", requireUser, (c) => {
    const { id, email, name } = c.var.user;
    return c.json<MeDto>({ user: { id, email, name } });
  })
  .route("/teams", teamRoutes)
  .route("/invites", inviteRoutes)
  .route("/kinds", kindRoutes);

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
