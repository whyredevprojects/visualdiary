/**
 * Settings, allowances and account data.
 *
 * Mounted at /api/settings (settingsRoutes), /api/allowances
 * (allowanceRoutes) and /api/data (dataRoutes: export / delete my data).
 * See src/shared/api/settings.ts for the endpoint list.
 */

import { HttpError } from "@workspace/accounts/app";
import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { SettingsDto, TagDto } from "../../shared/api/common";
import type { AllowanceDto, DataExportDto } from "../../shared/api/settings";
import { entityId } from "../../shared/schemas/common";
import {
  createAllowanceSchema,
  deleteDataSchema,
  exportFormat,
  updateAllowanceSchema,
  updateSettingsSchema,
} from "../../shared/schemas/settings";
import { refreshReminderState } from "../cron/reminders";
import { buildCsv, buildExport } from "../data/export";
import type { Database } from "../db/client";
import {
  type AllowanceRow,
  absences,
  allowances,
  dayOverrides,
  milestones,
  payPeriodSubmissions,
  punchLog,
  pushSubscriptions,
  reminderLog,
  reminderState,
  type SettingsRow,
  segments,
  settings,
  type TagRow,
  tags,
  workDays,
} from "../db/schema";
import type { AppEnv } from "../env";
import { newId } from "../lib/ids";
import { parseBody, parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import {
  ensureSettings,
  parseReminders,
  readSettings,
  toAllowanceDto,
  toSettingsDto,
} from "../settings";

export const settingsRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .patch("/", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, updateSettingsSchema);
    const row = await ensureSettings(db, user.id, c.req.raw);
    const d = input.display ?? {};
    // Only the columns this request names (plus updatedAt), so two quick
    // PATCHes to different fields can't undo each other.
    const changes: Partial<SettingsRow> = {
      ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
      ...(input.weekStartsOn !== undefined ? { weekStartsOn: input.weekStartsOn } : {}),
      ...(input.rolloverHour !== undefined ? { rolloverHour: input.rolloverHour } : {}),
      ...(input.maxSessionMinutes !== undefined
        ? { maxSessionMinutes: input.maxSessionMinutes }
        : {}),
      ...(input.schedule !== undefined ? { schedule: JSON.stringify(input.schedule) } : {}),
      ...(input.payPeriod !== undefined
        ? {
            payPeriodKind: input.payPeriod.kind,
            payPeriodAnchor: input.payPeriod.anchor,
            paydayOffsetDays: input.payPeriod.paydayOffsetDays,
          }
        : {}),
      ...(input.askReasonWhenEarly !== undefined
        ? { askReasonWhenEarly: input.askReasonWhenEarly }
        : {}),
      ...(d.hoursFormat !== undefined ? { hoursFormat: d.hoursFormat } : {}),
      ...(d.decimalPlaces !== undefined ? { decimalPlaces: d.decimalPlaces } : {}),
      ...(d.clockFormat !== undefined ? { clockFormat: d.clockFormat } : {}),
      ...(d.rounding !== undefined ? { rounding: d.rounding } : {}),
      ...(d.countdownSeconds !== undefined ? { countdownSeconds: d.countdownSeconds } : {}),
      ...(d.showEvenTime !== undefined ? { showEvenTime: d.showEvenTime } : {}),
      ...(d.celebrations !== undefined ? { celebrations: d.celebrations } : {}),
      ...(input.reminders !== undefined
        ? {
            reminders: JSON.stringify({ ...parseReminders(row.reminders), ...input.reminders }),
          }
        : {}),
      ...(input.quietHours !== undefined
        ? { quietStart: input.quietHours.start, quietEnd: input.quietHours.end }
        : {}),
      ...(input.pausedUntil !== undefined ? { pausedUntil: input.pausedUntil } : {}),
      ...(input.trackingSince !== undefined ? { trackingSince: input.trackingSince } : {}),
      updatedAt: Date.now(),
    };
    const updated = await db
      .update(settings)
      .set(changes)
      .where(eq(settings.userId, user.id))
      .returning()
      .get();
    // Zone, schedule, reminder switches, quiet hours and pause all move reminders.
    await refreshReminderState(db, user.id);
    return c.json<SettingsDto>(toSettingsDto(updated ?? { ...row, ...changes }));
  })

  .post("/onboarded", async (c) => {
    const { db, user } = c.var;
    const row = await ensureSettings(db, user.id, c.req.raw);
    const onboardedAt = row.onboardedAt ?? Date.now();
    await db.update(settings).set({ onboardedAt }).where(eq(settings.userId, user.id));
    return c.json<SettingsDto>(toSettingsDto({ ...row, onboardedAt }));
  });

/* ── Allowances ───────────────────────────────────────────────────────── */

async function ownTag(db: Database, userId: string, tagId: string | null | undefined) {
  if (tagId === null || tagId === undefined) return;
  const tag = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.userId, userId), eq(tags.id, tagId)))
    .get();
  if (!tag) throw new HttpError(400, "bad_request", "No such tag", { tagId: "No such tag" });
}

async function ownAllowance(db: Database, userId: string, id: string): Promise<AllowanceRow> {
  const row = await db
    .select()
    .from(allowances)
    .where(and(eq(allowances.userId, userId), eq(allowances.id, id)))
    .get();
  if (!row) throw new HttpError(404, "not_found", "No such allowance");
  return row;
}

/**
 * Paid absence budgets. Changes apply to work days created from now on:
 * each day snapshots its allowances when it is created, so history never
 * moves. The built-in Lunch allowance can be changed but not removed, and
 * it stays one continuous use (concept §8.3).
 */
export const allowanceRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", async (c) => {
    const { db, user } = c.var;
    await readSettings(db, user.id, c.req.raw);
    const rows = await db
      .select()
      .from(allowances)
      .where(eq(allowances.userId, user.id))
      .orderBy(asc(allowances.sortOrder), asc(allowances.createdAt))
      .all();
    return c.json<AllowanceDto[]>(rows.map(toAllowanceDto));
  })

  .post("/", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, createAllowanceSchema);
    await ensureSettings(db, user.id, c.req.raw);
    await ownTag(db, user.id, input.tagId);
    const existing = await db
      .select({ sortOrder: allowances.sortOrder })
      .from(allowances)
      .where(eq(allowances.userId, user.id))
      .all();
    const now = Date.now();
    const row = await db
      .insert(allowances)
      .values({
        id: newId(),
        userId: user.id,
        name: input.name,
        minutes: input.minutes,
        usesPerDay: input.usesPerDay,
        weekdays: JSON.stringify(input.weekdays),
        tagId: input.tagId,
        builtin: null,
        sortOrder: existing.reduce((max, r) => Math.max(max, r.sortOrder + 1), 0),
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    return c.json<AllowanceDto>(toAllowanceDto(row), 201);
  })

  .patch("/:id", async (c) => {
    const { db, user } = c.var;
    const id = parseValue(entityId, c.req.param("id"));
    const input = await parseBody(c, updateAllowanceSchema);
    const row = await ownAllowance(db, user.id, id);
    if (row.builtin === "lunch" && input.usesPerDay !== undefined && input.usesPerDay !== 1) {
      throw new HttpError(400, "bad_request", "Lunch is one continuous break a day", {
        usesPerDay: "Lunch is one continuous break a day",
      });
    }
    await ownTag(db, user.id, input.tagId);
    const changes: Partial<AllowanceRow> = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.minutes !== undefined ? { minutes: input.minutes } : {}),
      ...(input.usesPerDay !== undefined ? { usesPerDay: input.usesPerDay } : {}),
      ...(input.weekdays !== undefined ? { weekdays: JSON.stringify(input.weekdays) } : {}),
      ...(input.tagId !== undefined ? { tagId: input.tagId } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      updatedAt: Date.now(),
    };
    const updated = await db
      .update(allowances)
      .set(changes)
      .where(and(eq(allowances.userId, user.id), eq(allowances.id, id)))
      .returning()
      .get();
    return c.json<AllowanceDto>(toAllowanceDto(updated ?? { ...row, ...changes }));
  })

  // Archived, not deleted: absences and day snapshots still name it.
  .delete("/:id", async (c) => {
    const { db, user } = c.var;
    const id = parseValue(entityId, c.req.param("id"));
    const row = await ownAllowance(db, user.id, id);
    if (row.builtin === "lunch") {
      throw new HttpError(409, "builtin", "Lunch is built in. Change it, or set it to no days.");
    }
    const now = Date.now();
    await db
      .update(allowances)
      .set({ archivedAt: row.archivedAt ?? now, updatedAt: now })
      .where(and(eq(allowances.userId, user.id), eq(allowances.id, id)));
    return c.body(null, 204);
  });

/* ── Account data ─────────────────────────────────────────────────────── */

export function exportTagDto(row: TagRow): TagDto {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    icon: row.icon,
    builtin: row.builtin ?? null,
    sortOrder: row.sortOrder,
    archived: row.archivedAt !== null,
  };
}

async function exportFor(db: Database, row: SettingsRow): Promise<DataExportDto> {
  const userId = row.userId;
  const [tagRows, allowanceRows, dayRows, segRows, absRows, overrideRows, submittedRows] =
    await Promise.all([
      db.select().from(tags).where(eq(tags.userId, userId)).orderBy(asc(tags.sortOrder)).all(),
      db
        .select()
        .from(allowances)
        .where(eq(allowances.userId, userId))
        .orderBy(asc(allowances.sortOrder))
        .all(),
      db
        .select()
        .from(workDays)
        .where(eq(workDays.userId, userId))
        .orderBy(asc(workDays.date))
        .all(),
      db
        .select()
        .from(segments)
        .where(eq(segments.userId, userId))
        .orderBy(asc(segments.startAt))
        .all(),
      db
        .select()
        .from(absences)
        .where(eq(absences.userId, userId))
        .orderBy(asc(absences.startAt))
        .all(),
      db
        .select()
        .from(dayOverrides)
        .where(eq(dayOverrides.userId, userId))
        .orderBy(asc(dayOverrides.date))
        .all(),
      db
        .select()
        .from(payPeriodSubmissions)
        .where(eq(payPeriodSubmissions.userId, userId))
        .orderBy(asc(payPeriodSubmissions.periodStart))
        .all(),
    ]);
  return buildExport({
    settings: toSettingsDto(row),
    tags: tagRows.map(exportTagDto),
    allowances: allowanceRows.map(toAllowanceDto),
    workDays: dayRows,
    segments: segRows,
    absences: absRows,
    overrides: overrideRows,
    submitted: submittedRows,
    now: Date.now(),
  });
}

export const dataRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/export", async (c) => {
    const { db, user } = c.var;
    const format = parseValue(exportFormat, c.req.query("format") ?? "json");
    const row = await readSettings(db, user.id, c.req.raw);
    const data = await exportFor(db, row);
    const stamp = new Date(data.exportedAt).toISOString().slice(0, 10);
    c.header("Cache-Control", "no-store");
    if (format === "csv") {
      c.header("Content-Type", "text/csv; charset=utf-8");
      c.header("Content-Disposition", `attachment; filename="sandglass-${stamp}.csv"`);
      return c.body(buildCsv(data));
    }
    c.header("Content-Disposition", `attachment; filename="sandglass-${stamp}.json"`);
    return c.json<DataExportDto>(data);
  })

  // Every Sandglass row for the user, devices included. The account itself
  // (shared with the other apps) stays; the next request starts fresh with
  // default settings and onboarding.
  .delete("/", async (c) => {
    const { db, user } = c.var;
    await parseBody(c, deleteDataSchema);
    const id = user.id;
    await db.batch([
      db.delete(absences).where(eq(absences.userId, id)),
      db.delete(segments).where(eq(segments.userId, id)),
      db.delete(workDays).where(eq(workDays.userId, id)),
      db.delete(dayOverrides).where(eq(dayOverrides.userId, id)),
      db.delete(payPeriodSubmissions).where(eq(payPeriodSubmissions.userId, id)),
      db.delete(punchLog).where(eq(punchLog.userId, id)),
      db.delete(allowances).where(eq(allowances.userId, id)),
      db.delete(tags).where(eq(tags.userId, id)),
      db.delete(milestones).where(eq(milestones.userId, id)),
      db.delete(reminderLog).where(eq(reminderLog.userId, id)),
      db.delete(reminderState).where(eq(reminderState.userId, id)),
      db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, id)),
      db.delete(settings).where(eq(settings.userId, id)),
    ]);
    return c.body(null, 204);
  });
