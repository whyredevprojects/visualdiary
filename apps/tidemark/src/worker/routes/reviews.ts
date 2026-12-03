import { badRequest, notFound } from "@workspace/accounts/app";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import type { ReviewDetailDto, ReviewDto, ReviewSummaryDto } from "../../shared/api";
import { addDays, datesBetween, localDate } from "../../shared/dates";
import type { PeriodType } from "../../shared/domain";
import { deriveIntention } from "../../shared/insights";
import {
  isValidPeriodKey,
  periodLabel,
  periodRange,
  reviewWindow,
  shiftPeriod,
  weeksOfMonth,
} from "../../shared/periods";
import { periodType, saveReviewSchema } from "../../shared/schemas";
import type { Database } from "../db/client";
import { type JottingRow, type ReviewRow, reviewSkips, reviews } from "../db/schema";
import { toEntryDto, toJottingDto, toReviewDto, toReviewSummaryDto } from "../dto";
import type { AppEnv } from "../env";
import {
  entriesBetween,
  factsOf,
  findEntry,
  forgetReviewStatements,
  hasText,
  jottingsBetween,
  readOnly,
} from "../journal";
import { newId } from "../lib/ids";
import { parseBody, parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, parseWorkingDays, readSettings } from "../settings";

export function parsePeriod(typeParam: string | undefined, keyParam: string | undefined) {
  const type = parseValue(periodType, typeParam);
  const key = keyParam ?? "";
  if (!isValidPeriodKey(type, key)) {
    throw badRequest(
      type === "week" ? "Expected a week like 2026-W49" : "Expected a month like 2026-11",
      {
        key: "Invalid period key",
      },
    );
  }
  return { type, key };
}

export function findReview(db: Database, userId: string, type: PeriodType, key: string) {
  return db
    .select()
    .from(reviews)
    .where(
      and(eq(reviews.userId, userId), eq(reviews.periodType, type), eq(reviews.periodKey, key)),
    )
    .get();
}

export const reviewRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", async (c) => {
    const { db, user } = c.var;
    const type = parseValue(periodType, c.req.query("type"));
    const rows = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.userId, user.id), eq(reviews.periodType, type)))
      .orderBy(desc(reviews.periodKey))
      .all();
    return c.json<ReviewSummaryDto[]>(rows.map(toReviewSummaryDto));
  })

  .get("/:type/:key", async (c) => {
    const { db, user } = c.var;
    const { type, key } = parsePeriod(c.req.param("type"), c.req.param("key"));
    const s = await readSettings(db, user.id, c.req.raw);
    const wd = parseWorkingDays(s.workingDays);
    const now = Date.now();
    const today = localDate(now, s.timeZone);
    const { from, to } = periodRange(type, key);

    const [review, rows, weekly, jottingRows] = await Promise.all([
      findReview(db, user.id, type, key),
      // A week of lead-in so the first day's intention can be derived.
      entriesBetween(db, user.id, addDays(from, -7), to),
      type === "month"
        ? db
            .select()
            .from(reviews)
            .where(
              and(
                eq(reviews.userId, user.id),
                eq(reviews.periodType, "week"),
                inArray(reviews.periodKey, weeksOfMonth(key)),
              ),
            )
            .orderBy(asc(reviews.periodKey))
            .all()
        : Promise.resolve([] as ReviewRow[]),
      // Monthly reviews see jottings only through the weekly memory.
      type === "week"
        ? jottingsBetween(db, user.id, from, to)
        : Promise.resolve([] as JottingRow[]),
    ]);

    const inPeriod = rows.filter((r) => r.date >= from && r.date <= to);
    const facts = factsOf(rows);
    const intentions: ReviewDetailDto["preRead"]["intentions"] = [];
    const feel: ReviewDetailDto["preRead"]["feel"] = [];
    for (const date of datesBetween(from, to)) {
      const intention = deriveIntention(date, wd, facts);
      const evening = findEntry(rows, date, "evening");
      if (intention) {
        intentions.push({ date, text: intention.text, outcome: evening?.intentionOutcome ?? null });
      }
      if (evening?.feel != null) feel.push({ date, feel: evening.feel });
    }
    const next = shiftPeriod(type, key, 1);

    return c.json<ReviewDetailDto>({
      periodType: type,
      periodKey: key,
      label: periodLabel(type, key),
      from,
      to,
      window: reviewWindow(type, key, s.timeZone, wd, now),
      review: review ? toReviewDto(review) : null,
      preRead: {
        entries: inPeriod.map(toEntryDto),
        weeklyReviews: weekly.map(toReviewDto),
        daysReflected: new Set(inPeriod.filter((r) => r.status === "done").map((r) => r.date)).size,
        intentions,
        feel,
        jottings: jottingRows.map(toJottingDto),
      },
      prevKey: shiftPeriod(type, key, -1),
      nextKey: periodRange(type, next).from <= today ? next : null,
    });
  })

  .put("/:type/:key", async (c) => {
    const { db, user } = c.var;
    const { type, key } = parsePeriod(c.req.param("type"), c.req.param("key"));
    const input = await parseBody(c, saveReviewSchema);
    const s = await ensureSettings(db, user.id, c.req.raw);
    const now = Date.now();
    const window = reviewWindow(type, key, s.timeZone, parseWorkingDays(s.workingDays), now);
    if (window.state === "not_open") {
      throw readOnly(
        type === "week"
          ? "This review opens Friday at noon."
          : "This review opens at noon on the month's last working day.",
      );
    }
    if (window.state === "closed") throw readOnly("This review can no longer be changed.");
    if (input.status === "done" && !hasText(...input.answers)) {
      throw badRequest("Write at least one answer before marking this done", {
        _: "Write at least one answer",
      });
    }

    const existing = await findReview(db, user.id, type, key);
    const fields = {
      answers: JSON.stringify(input.answers),
      status: input.status,
      private: input.private,
      updatedAt: now,
      completedAt: input.status === "done" ? (existing?.completedAt ?? now) : null,
    };
    const upsert = db
      .insert(reviews)
      .values({
        id: existing?.id ?? newId(),
        userId: user.id,
        periodType: type,
        periodKey: key,
        createdAt: existing?.createdAt ?? now,
        ...fields,
      })
      .onConflictDoUpdate({
        target: [reviews.userId, reviews.periodType, reviews.periodKey],
        set: fields,
      })
      .returning();
    // Hiding an existing review from the coach: save and cleanup commit together.
    const [savedRows] =
      existing && input.private && !existing.private
        ? await db.batch([upsert, ...forgetReviewStatements(db, user.id, existing)])
        : [await upsert];
    const saved = savedRows[0];
    if (!saved) throw notFound("Review");
    return c.json<ReviewDto>(toReviewDto(saved));
  })

  // Skip one open period's review ("not this one"): Today leaves it (and any
  // older open one of that kind) out and its nudge doesn't fire. The review
  // itself is untouched and can still be written. Idempotent.
  .put("/:type/:key/skip", async (c) => {
    const { db, user } = c.var;
    const { type, key } = parsePeriod(c.req.param("type"), c.req.param("key"));
    const s = await ensureSettings(db, user.id, c.req.raw);
    const now = Date.now();
    const window = reviewWindow(type, key, s.timeZone, parseWorkingDays(s.workingDays), now);
    if (window.state !== "open") throw readOnly("Only an open review can be skipped.");
    await db
      .insert(reviewSkips)
      .values({ userId: user.id, periodType: type, periodKey: key, createdAt: now })
      .onConflictDoNothing();
    return c.body(null, 204);
  })

  // Undo a skip. Idempotent, and allowed after the window closes.
  .delete("/:type/:key/skip", async (c) => {
    const { db, user } = c.var;
    const { type, key } = parsePeriod(c.req.param("type"), c.req.param("key"));
    await db
      .delete(reviewSkips)
      .where(
        and(
          eq(reviewSkips.userId, user.id),
          eq(reviewSkips.periodType, type),
          eq(reviewSkips.periodKey, key),
        ),
      );
    return c.body(null, 204);
  });
