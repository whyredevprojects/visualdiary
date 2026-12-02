/**
 * Work days: read, edit, hand-add, overrides. OWNED BY THE
 * `timesheet_history` SLICE. The foundation implemented the two reads
 * below because every screen needs them; keep their contract (WorkDayDto)
 * when extending this file.
 *
 * Mounted at /api/days in app.ts.
 */

import { badRequest } from "@workspace/accounts/server";
import { diffDays } from "@workspace/dates";
import { Hono } from "hono";
import { z } from "zod";
import type { WorkDayDto } from "../../shared/api";
import { localDate } from "../../shared/schemas/common";
import { userContext } from "../context";
import { loadDay, loadDays, MAX_RANGE_DAYS, toWorkDayDto } from "../days";
import type { AppEnv } from "../env";
import { parseValue } from "../lib/validation";
import { requireUser } from "../middleware";

const rangeQuery = z.object({ from: localDate, to: localDate });

export const dayRoutes = new Hono<AppEnv>()
  .use(requireUser)

  // Every date in [from, to] inclusive, oldest first.
  .get("/", async (c) => {
    const { from, to } = parseValue(rangeQuery, c.req.query());
    if (to < from) throw badRequest("`to` is before `from`");
    if (diffDays(from, to) >= MAX_RANGE_DAYS) {
      throw badRequest(`At most ${MAX_RANGE_DAYS} days at a time`);
    }
    const { ctx } = await userContext(c);
    const now = Date.now();
    const records = await loadDays(c.var.db, ctx, from, to);
    return c.json<WorkDayDto[]>(records.map((r) => toWorkDayDto(r, ctx, now)));
  })

  .get("/:date", async (c) => {
    const date = parseValue(localDate, c.req.param("date"));
    const { ctx } = await userContext(c);
    const record = await loadDay(c.var.db, ctx, date);
    return c.json<WorkDayDto>(toWorkDayDto(record, ctx, Date.now()));
  });
