import { createMiddleware } from "hono/factory";
import { getAuth } from "./auth";
import { createDatabase } from "./db/client";
import type { AppEnv } from "./env";

export { authRateLimit, requireUser, sameOriginOnly } from "@workspace/accounts/server";

export const withServices = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", createDatabase(c.env.DB));
  c.set("auth", getAuth(c.env));
  await next();
});
