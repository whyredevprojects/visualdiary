/**
 * Now screen and punches. OWNED BY THE `now` SLICE.
 *
 * Mounted at /api/now (nowRoutes) and /api/punch (punchRoutes) in app.ts.
 * Planned: GET /now (today + week line + needs-review list), POST /punch
 * (clock_in | lunch | step_out | back | done, idempotent by clientId via
 * punch_log), POST /punch/undo, POST /punch/resolve-review, PATCH of the
 * open absence's tag/note.
 */

import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";

export const nowRoutes = new Hono<AppEnv>().use(requireUser);

export const punchRoutes = new Hono<AppEnv>().use(requireUser);
