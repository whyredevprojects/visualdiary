import {
  centralAccountsRoutes,
  centralLoginConfig,
  continueToApp,
} from "@workspace/accounts/central";
import { describeError, HttpError } from "@workspace/accounts/server";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { secureHeaders } from "hono/secure-headers";
import { getAuth } from "./auth";
import type { AppEnv } from "./env";

interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

const withAuth = createMiddleware<AppEnv>(async (c, next) => {
  c.set("auth", getAuth(c.env));
  await next();
});

/** The login origin's HTTP API (plan section 16.8). */
export const app = new Hono<AppEnv>()
  .basePath("/api")
  .use(secureHeaders())
  .use(withAuth)
  .route("/auth", centralAccountsRoutes())
  .get("/config", (c) =>
    c.json(centralLoginConfig(c.env, c.req.query("return_to")), 200, {
      "Cache-Control": "no-store",
    }),
  )
  .get("/continue", continueToApp);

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
