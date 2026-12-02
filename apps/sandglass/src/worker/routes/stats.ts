/**
 * Stats for a range (week, pay period, month, year, all time). Mounted at /api/stats in app.ts.
 *
 *   GET /stats?range=week|period|month|year|all&key=…  → StatsDto
 *
 * Days are read with loadDays (in chunks of at most MAX_RANGE_DAYS) and
 * computed with computeRecord; src/shared/stats adds them up.
 */

import { badRequest } from "@workspace/accounts/server";
import { Hono } from "hono";
import type { StatsDto } from "../../shared/api/stats";
import { type Instant, type LocalDate, workDateOf } from "../../shared/domain";
import { statsQuery } from "../../shared/schemas/stats";
import { aggregateStats, chunkDates, type StatsDayInput } from "../../shared/stats/aggregate";
import { resolveRange } from "../../shared/stats/ranges";
import { userContext } from "../context";
import { computeRecord, loadDays, MAX_RANGE_DAYS } from "../days";
import type { Database } from "../db/client";
import type { AppEnv } from "../env";
import { parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import { payPeriodOf, type SettingsContext } from "../settings";

/** Every date in [from, to] with its totals at `now`, read in chunks. */
export async function loadStatDays(
  db: Database,
  ctx: SettingsContext,
  from: LocalDate,
  to: LocalDate,
  now: Instant,
): Promise<StatsDayInput[]> {
  const out: StatsDayInput[] = [];
  for (const chunk of chunkDates(from, to, MAX_RANGE_DAYS)) {
    const records = await loadDays(db, ctx, chunk.from, chunk.to);
    for (const rec of records) out.push({ day: rec.day, totals: computeRecord(rec, ctx, now) });
  }
  return out;
}

export const statsRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const q = parseValue(statsQuery, {
    range: c.req.query("range") ?? undefined,
    key: c.req.query("key") ?? undefined,
  });
  const { row, ctx } = await userContext(c);
  const now = Date.now();
  const today = workDateOf(now, ctx.timeZone, ctx.rolloverHour);
  const weekStartsOn = row.weekStartsOn;
  const resolved = resolveRange(q.range, q.key, today, {
    weekStartsOn,
    payPeriod: payPeriodOf(row),
    trackingSince: ctx.trackingSince,
  });
  if (!resolved) throw badRequest("That range doesn't exist", { key: "Unknown range key" });

  const days = await loadStatDays(c.var.db, ctx, resolved.from, resolved.to, now);
  const agg = aggregateStats(days, {
    today,
    now,
    trackingSince: ctx.trackingSince,
    weekStartsOn,
    granularity: resolved.granularity,
    rolloverHour: ctx.rolloverHour,
    schedule: ctx.schedule,
  });
  return c.json<StatsDto>({
    range: resolved.range,
    key: resolved.key,
    from: resolved.from,
    to: resolved.to,
    label: resolved.label,
    payday: resolved.payday,
    prevKey: resolved.prevKey,
    nextKey: resolved.nextKey,
    today,
    isCurrent: resolved.isCurrent,
    granularity: resolved.granularity,
    ...agg,
    computedAt: now,
  });
});
