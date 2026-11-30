import { publicAccountsConfig } from "@workspace/accounts/server";
import { Hono } from "hono";
import type { PublicConfigDto } from "../../shared/api";
import type { AppEnv } from "../env";
import { vapidPublicKeyFromJwk } from "../push/vapid";

/** Public, unauthenticated runtime configuration for the browser app. */
export const configRoutes = new Hono<AppEnv>().get("/", (c) =>
  c.json<PublicConfigDto>({
    ...publicAccountsConfig(c.env),
    vapidPublicKey: vapidPublicKeyFromJwk(c.env.VAPID_PRIVATE_JWK),
  }),
);
