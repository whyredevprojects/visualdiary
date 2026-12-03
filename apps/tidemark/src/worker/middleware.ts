import { createMiddleware } from "hono/factory";
import { createDatabase } from "./db/client";
import type { AppEnv } from "./env";

export { requireUser, sameOriginOnly } from "@workspace/accounts/app";

export const withServices = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", createDatabase(c.env.DB));
  await next();
});
