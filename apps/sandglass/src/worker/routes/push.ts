/**
 * Push devices: subscribe, unsubscribe, list, test. OWNED BY THE
 * `settings_pwa` SLICE (lift apps/tidemark/src/worker/routes/push.ts onto
 * @workspace/push/server). Mounted at /api/push in app.ts.
 */

import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";

export const pushRoutes = new Hono<AppEnv>().use(requireUser);
