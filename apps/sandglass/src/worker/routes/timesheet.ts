/**
 * Timesheet for a pay period (rows, totals, submitted stamp). OWNED BY THE
 * `timesheet_history` SLICE. Mounted at /api/timesheet in app.ts.
 *
 * Periods are derived from the user's pay-period settings; the only thing
 * stored per period is "submitted on" (pay_period_submissions).
 */

import { HttpError } from "@workspace/accounts/server";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { WorkDayDto } from "../../shared/api";
import type { SubmissionDto, TimesheetDto } from "../../shared/api/timesheet";
import { type PayPeriod, payPeriodByKey, workDateOf } from "../../shared/domain";
import { buildTimesheet } from "../../shared/export/timesheet";
import { localDate } from "../../shared/schemas/common";
import { type UserContext, userContext } from "../context";
import { loadDays, toWorkDayDto } from "../days";
import { payPeriodSubmissions } from "../db/schema";
import type { AppEnv } from "../env";
import { parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import { displayOf, payPeriodOf } from "../settings";

type Ctx = Context<AppEnv>;

async function periodOf(c: Ctx): Promise<{ user: UserContext; period: PayPeriod }> {
  const key = parseValue(localDate, c.req.param("periodStart"));
  const user = await userContext(c);
  const period = payPeriodByKey(key, payPeriodOf(user.row));
  if (!period) throw new HttpError(404, "not_a_period", "No pay period starts on that date.");
  return { user, period };
}

const submissionWhere = (userId: string, periodStart: string) =>
  and(eq(payPeriodSubmissions.userId, userId), eq(payPeriodSubmissions.periodStart, periodStart));

export const timesheetRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/:periodStart", async (c) => {
    const { user, period } = await periodOf(c);
    const now = Date.now();
    const [records, submission] = await Promise.all([
      loadDays(c.var.db, user.ctx, period.start, period.end),
      c.var.db
        .select()
        .from(payPeriodSubmissions)
        .where(submissionWhere(c.var.user.id, period.start))
        .get(),
    ]);
    const days: WorkDayDto[] = records.map((r) => toWorkDayDto(r, user.ctx, now));
    const sheet = buildTimesheet(period, days, {
      prefs: displayOf(user.row),
      weekStartsOn: user.row.weekStartsOn,
      today: workDateOf(now, user.ctx.timeZone, user.ctx.rolloverHour),
      trackingSince: user.ctx.trackingSince,
    });
    return c.json<TimesheetDto>({
      period,
      submittedAt: submission?.submittedAt ?? null,
      days,
      sheet,
      computedAt: now,
    });
  })

  .post("/:periodStart/submitted", async (c) => {
    const { period } = await periodOf(c);
    const now = Date.now();
    await c.var.db
      .insert(payPeriodSubmissions)
      .values({
        userId: c.var.user.id,
        periodStart: period.start,
        periodEnd: period.end,
        submittedAt: now,
      })
      .onConflictDoUpdate({
        target: [payPeriodSubmissions.userId, payPeriodSubmissions.periodStart],
        set: { periodEnd: period.end, submittedAt: now },
      });
    return c.json<SubmissionDto>({ periodStart: period.start, submittedAt: now });
  })

  .delete("/:periodStart/submitted", async (c) => {
    const { period } = await periodOf(c);
    await c.var.db.delete(payPeriodSubmissions).where(submissionWhere(c.var.user.id, period.start));
    return c.json<SubmissionDto>({ periodStart: period.start, submittedAt: null });
  });
