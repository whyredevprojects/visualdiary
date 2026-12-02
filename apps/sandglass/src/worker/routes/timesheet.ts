/**
 * Timesheet for a pay period (rows, totals, submitted stamp). OWNED BY THE
 * `timesheet_history` SLICE. Mounted at /api/timesheet in app.ts.
 */

import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";

export const timesheetRoutes = new Hono<AppEnv>().use(requireUser);
