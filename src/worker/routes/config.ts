import { Hono } from "hono";
import type { PublicConfigDto } from "../../shared/api-types";
import type { AppEnv } from "../env";

/** Public, unauthenticated runtime configuration for the browser app. */
export const configRoutes = new Hono<AppEnv>().get("/", (c) =>
  c.json<PublicConfigDto>({
    turnstileSiteKey: c.env.TURNSTILE_SECRET_KEY ? (c.env.TURNSTILE_SITE_KEY ?? null) : null,
  }),
);
