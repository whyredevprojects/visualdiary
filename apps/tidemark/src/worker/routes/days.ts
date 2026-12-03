import { badRequest, notFound } from "@workspace/accounts/app";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { DayDto, EntryDto, TodayDto } from "../../shared/api";
import {
  isBackfilled,
  isEntryEditable,
  isWorkingDay,
  lastWorkingDayBefore,
  lastWorkingDayLabel,
  localDate,
} from "../../shared/dates";
import { LIMITS } from "../../shared/domain";
import { entryType, saveEntrySchema } from "../../shared/schemas";
import { type EntryRow, entries } from "../db/schema";
import { toEntryDto, toJottingDto } from "../dto";
import type { AppEnv } from "../env";
import {
  entriesBetween,
  entryOrNull,
  findEntry,
  forgetEntryStatements,
  hasText,
  intentionFor,
  jottingsBetween,
  openReviewsFor,
  parseDateParam,
  readOnly,
} from "../journal";
import { newId } from "../lib/ids";
import { parseBody, parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, parseWorkingDays, readSettings, touchActive } from "../settings";

export const todayRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const s = await touchActive(db, await readSettings(db, user.id, c.req.raw), c.req.raw);
  const now = Date.now();
  const wd = parseWorkingDays(s.workingDays);
  const today = localDate(now, s.timeZone);
  const lastWorking = lastWorkingDayBefore(today, wd);
  const [rows, jottingRows] = await Promise.all([
    entriesBetween(db, user.id, lastWorking, today),
    jottingsBetween(db, user.id, today, today),
  ]);
  const any = await db
    .select({ id: entries.id })
    .from(entries)
    .where(eq(entries.userId, user.id))
    .get();
  return c.json<TodayDto>({
    date: today,
    isWorkingDay: isWorkingDay(today, wd),
    lastWorkingDayLabel: lastWorkingDayLabel(today, lastWorking),
    lastWorkingDate: lastWorking,
    intention: intentionFor(today, wd, rows),
    morning: entryOrNull(rows, today, "morning"),
    evening: entryOrNull(rows, today, "evening"),
    lastEvening: entryOrNull(rows, lastWorking, "evening"),
    openReviews: await openReviewsFor(db, user.id, today, s.timeZone, wd, now),
    firstRun: !any,
    jottings: jottingRows.map(toJottingDto),
  });
});

function assertWritable(date: string, today: string): void {
  if (date > today) throw readOnly("This day hasn't started yet.");
  if (!isEntryEditable(date, today, LIMITS.editableDaysBack)) {
    throw readOnly(`Entries older than ${LIMITS.editableDaysBack} days are read-only.`);
  }
}

export const dayRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/:date", async (c) => {
    const { db, user } = c.var;
    const date = parseDateParam(c.req.param("date"));
    const s = await readSettings(db, user.id, c.req.raw);
    const wd = parseWorkingDays(s.workingDays);
    const today = localDate(Date.now(), s.timeZone);
    const lastWorking = lastWorkingDayBefore(date, wd);
    const [rows, jottingRows] = await Promise.all([
      entriesBetween(db, user.id, lastWorking, date),
      jottingsBetween(db, user.id, date, date),
    ]);
    return c.json<DayDto>({
      date,
      editable: date <= today && isEntryEditable(date, today, LIMITS.editableDaysBack),
      isWorkingDay: isWorkingDay(date, wd),
      intention: intentionFor(date, wd, rows),
      morning: entryOrNull(rows, date, "morning"),
      evening: entryOrNull(rows, date, "evening"),
      lastEvening: entryOrNull(rows, lastWorking, "evening"),
      jottings: jottingRows.map(toJottingDto),
    });
  })

  .put("/:date/:type", async (c) => {
    const { db, user } = c.var;
    const date = parseDateParam(c.req.param("date"));
    const type = parseValue(entryType, c.req.param("type"));
    const input = await parseBody(c, saveEntrySchema);
    const s = await ensureSettings(db, user.id, c.req.raw);
    const now = Date.now();
    assertWritable(date, localDate(now, s.timeZone));

    if (type === "morning" && (input.intentionOutcome !== null || input.feel !== null)) {
      throw badRequest("Morning entries have no intention check or stones", {
        [input.feel !== null ? "feel" : "intentionOutcome"]: "Only for evening entries",
      });
    }
    if (type === "evening" && input.form !== null) {
      throw badRequest("Only morning entries have a form", { form: "Only for morning entries" });
    }
    if (input.status === "done" && !hasText(input.wentWell, input.didntGo, input.doDifferently)) {
      throw badRequest("Write at least one answer before marking this done", {
        _: "Write at least one answer",
      });
    }

    const wd = parseWorkingDays(s.workingDays);
    const lastWorking = lastWorkingDayBefore(date, wd);
    const rows = await entriesBetween(db, user.id, lastWorking, date);
    const existing = findEntry(rows, date, type);
    const form =
      type === "morning"
        ? (input.form ??
          existing?.form ??
          (findEntry(rows, lastWorking, "evening") ? "short" : "full"))
        : null;

    const fields = {
      form,
      wentWell: input.wentWell,
      didntGo: input.didntGo,
      doDifferently: input.doDifferently,
      intentionOutcome: input.intentionOutcome,
      feel: input.feel,
      status: input.status,
      private: input.private,
      updatedAt: now,
      completedAt: input.status === "done" ? (existing?.completedAt ?? now) : null,
    };
    const row: EntryRow = {
      id: existing?.id ?? newId(),
      userId: user.id,
      date,
      type,
      ...fields,
      backfilled: existing?.backfilled ?? isBackfilled(date, now, s.timeZone),
      createdAt: existing?.createdAt ?? now,
    };
    const upsert = db
      .insert(entries)
      .values(row)
      .onConflictDoUpdate({ target: [entries.userId, entries.date, entries.type], set: fields })
      .returning();
    // Hiding an existing entry from the coach: the save and the coach
    // cleanup commit together (a new entry has no notes yet).
    const [savedRows] =
      existing && input.private && !existing.private
        ? await db.batch([upsert, ...forgetEntryStatements(db, user.id, existing)])
        : [await upsert];
    const saved = savedRows[0];
    if (!saved) throw notFound("Entry");
    return c.json<EntryDto>(toEntryDto(saved));
  })

  .delete("/:date/:type", async (c) => {
    const { db, user } = c.var;
    const date = parseDateParam(c.req.param("date"));
    const type = parseValue(entryType, c.req.param("type"));
    const s = await ensureSettings(db, user.id, c.req.raw);
    assertWritable(date, localDate(Date.now(), s.timeZone));
    const where = and(eq(entries.userId, user.id), eq(entries.date, date), eq(entries.type, type));
    const existing = await db
      .select({ id: entries.id, date: entries.date, type: entries.type })
      .from(entries)
      .where(where)
      .get();
    if (!existing) throw notFound("Entry");
    // The entry and everything the coach derived from it go in one batch.
    await db.batch([
      db.delete(entries).where(and(where, eq(entries.id, existing.id))),
      ...forgetEntryStatements(db, user.id, existing),
    ]);
    return c.body(null, 204);
  });
