import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { InsightsDto } from "../../shared/api";
import { addDays, localDate, mondayOf } from "../../shared/dates";
import { computeInsights, INSIGHT_WEEKS, INTENTION_DAYS } from "../../shared/insights";
import { entries } from "../db/schema";
import type { AppEnv } from "../env";
import { entriesBetween, factsOf } from "../journal";
import { requireUser } from "../middleware";
import { ensureSettings, parseWorkingDays } from "../settings";

export const insightRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const s = await ensureSettings(db, user.id, c.req.raw);
  const wd = parseWorkingDays(s.workingDays);
  const today = localDate(Date.now(), s.timeZone);
  // Enough history for the rhythm grid and for each day's derived intention.
  const gridStart = addDays(mondayOf(today), -7 * (INSIGHT_WEEKS - 1));
  const intentionsStart = addDays(today, -INTENTION_DAYS);
  // Date strings sort chronologically; take the earlier of the two.
  const [earliest = gridStart] = [gridStart, intentionsStart].sort();
  const from = addDays(earliest, -7);
  const rows = await entriesBetween(db, user.id, from, today);
  const insights = computeInsights(factsOf(rows), today, wd);
  // The headline count is all-time, not just the window.
  const total = await db
    .select({ n: sql<number>`count(*)` })
    .from(entries)
    .where(and(eq(entries.userId, user.id), eq(entries.status, "done")))
    .get();
  return c.json<InsightsDto>({ ...insights, totalEntries: total?.n ?? 0 });
});
