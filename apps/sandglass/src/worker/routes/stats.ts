/**
 * Stats for a range (week, pay period, month, year, all time). OWNED BY
 * THE `stats_tags` SLICE. Mounted at /api/stats in app.ts.
 */

import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";

export const statsRoutes = new Hono<AppEnv>().use(requireUser);
