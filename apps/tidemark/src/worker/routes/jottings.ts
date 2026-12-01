/**
 * Jottings: short timestamped notes made during the day. Raw material for
 * the evening and weekly reflections (and the coach); saving one never calls
 * the coach and derives nothing.
 *
 * Ids are client-generated UUIDs so offline saves can be replayed: PUT is
 * create-if-absent and never overwrites, and an id held by another user is
 * refused with 409 rather than revealed or replaced.
 */

import { badRequest, HttpError, notFound } from "@workspace/accounts/server";
import { and, count, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { JottingDto, JottingSavedDto } from "../../shared/api";
import {
  addDays,
  dayStart,
  diffDays,
  isEntryEditable,
  localClock,
  localDate,
} from "../../shared/dates";
import { LIMITS } from "../../shared/domain";
import { matchesSafetyBackstop } from "../../shared/safety";
import { createJottingSchema, jottingId, updateJottingSchema } from "../../shared/schemas";
import type { Database } from "../db/client";
import { type JottingRow, jottings } from "../db/schema";
import { toJottingDto } from "../dto";
import type { AppEnv } from "../env";
import { forgetJottingStatements, jottingsBetween, parseDateParam } from "../journal";
import { parseBody, parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings } from "../settings";
import { MAX_RANGE_DAYS } from "./entries";

const jottingDailyCap = () =>
  new HttpError(409, "jotting_daily_cap", "That's as many jottings as one day holds.");
const jottingTooOld = () =>
  new HttpError(403, "jotting_too_old", "Jottings older than a week are kept as written.");
const idTaken = () => new HttpError(409, "jotting_id_taken", "That id is already in use.");

/** Test seam: runs between the checks and the insert, to stage a lost race. */
export const jottingRuntime = {
  beforeInsert: async (_id: string): Promise<void> => undefined,
};

/**
 * Where a jotting lands in time: the device's stamp, but never after the
 * server's now (a fast device clock can't push it past 04:00 into
 * tomorrow) and never before the oldest editable day.
 */
export function clampOccurredAt(requested: number | undefined, now: number, timeZone: string) {
  if (requested === undefined || requested > now) return now;
  const earliest = dayStart(addDays(localDate(now, timeZone), -LIMITS.editableDaysBack), timeZone);
  return Math.max(requested, earliest);
}

function saved(row: JottingRow): JottingSavedDto {
  return { jotting: toJottingDto(row), safetyBackstop: matchesSafetyBackstop(row.text) };
}

function findOwn(db: Database, userId: string, id: string) {
  return db
    .select()
    .from(jottings)
    .where(and(eq(jottings.id, id), eq(jottings.userId, userId)))
    .get();
}

/** A replayed PUT: the caller's own row comes back as is; anyone else's id is taken. */
function replay(existing: JottingRow, userId: string): JottingSavedDto {
  if (existing.userId !== userId) throw idTaken();
  return saved(existing);
}

export const jottingRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", async (c) => {
    const { db, user } = c.var;
    const from = parseDateParam(c.req.query("from"));
    const to = parseDateParam(c.req.query("to"));
    if (from > to) throw badRequest("`from` must not be after `to`", { from: "After `to`" });
    if (diffDays(from, to) + 1 > MAX_RANGE_DAYS) {
      throw badRequest(`At most ${MAX_RANGE_DAYS} days at a time`, { to: "Range too long" });
    }
    const rows = await jottingsBetween(db, user.id, from, to);
    return c.json<JottingDto[]>(rows.map(toJottingDto));
  })

  .put("/:id", async (c) => {
    const { db, user } = c.var;
    const id = parseValue(jottingId, c.req.param("id"));
    const input = await parseBody(c, createJottingSchema);
    const s = await ensureSettings(db, user.id, c.req.raw);
    const now = Date.now();

    const byId = () => db.select().from(jottings).where(eq(jottings.id, id)).get();
    const existing = await byId();
    if (existing) return c.json<JottingSavedDto>(replay(existing, user.id), 200);

    const occurredAt = clampOccurredAt(input.occurredAt, now, s.timeZone);
    const date = localDate(occurredAt, s.timeZone);
    // Check-then-insert: a concurrent save can make it 51, which is fine.
    const taken = await db
      .select({ n: count() })
      .from(jottings)
      .where(and(eq(jottings.userId, user.id), eq(jottings.date, date)))
      .get();
    if ((taken?.n ?? 0) >= LIMITS.jottingsPerDay) throw jottingDailyCap();

    await jottingRuntime.beforeInsert(id);
    const [row] = await db
      .insert(jottings)
      .values({
        id,
        userId: user.id,
        date,
        localTime: localClock(occurredAt, s.timeZone),
        occurredAt,
        text: input.text,
        private: input.private,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // Lost a race with a replay of the same id.
      const again = await byId();
      if (!again) throw notFound("Jotting");
      return c.json<JottingSavedDto>(replay(again, user.id), 200);
    }
    return c.json<JottingSavedDto>(saved(row), 201);
  })

  .patch("/:id", async (c) => {
    const { db, user } = c.var;
    const id = parseValue(jottingId, c.req.param("id"));
    const input = await parseBody(c, updateJottingSchema);
    const row = await findOwn(db, user.id, id);
    if (!row) throw notFound("Jotting");
    const s = await ensureSettings(db, user.id, c.req.raw);
    const now = Date.now();
    if (!isEntryEditable(row.date, localDate(now, s.timeZone), LIMITS.editableDaysBack)) {
      throw jottingTooOld();
    }
    const fields = {
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.private !== undefined ? { private: input.private } : {}),
      updatedAt: now,
    };
    const update = db
      .update(jottings)
      .set(fields)
      .where(and(eq(jottings.id, id), eq(jottings.userId, user.id)))
      .returning();
    // Hiding it from the coach forgets what the coach drew from it; editing text doesn't.
    const [updated] =
      input.private === true && !row.private
        ? await db.batch([update, ...forgetJottingStatements(db, user.id, row)])
        : [await update];
    const result = updated[0];
    if (!result) throw notFound("Jotting");
    return c.json<JottingSavedDto>(saved(result));
  })

  .delete("/:id", async (c) => {
    const { db, user } = c.var;
    const id = parseValue(jottingId, c.req.param("id"));
    const row = await findOwn(db, user.id, id);
    if (!row) throw notFound("Jotting");
    // Allowed at any age; the jotting and what the coach drew from it go together.
    await db.batch([
      db.delete(jottings).where(and(eq(jottings.id, id), eq(jottings.userId, user.id))),
      ...forgetJottingStatements(db, user.id, row),
    ]);
    return c.body(null, 204);
  });
