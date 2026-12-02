/** Direct-DB builders for the stats and tags API tests (stats_tags slice). */

import { env } from "cloudflare:workers";
import { zonedTimeToUtc } from "@workspace/dates";
import { eq } from "drizzle-orm";
import { ensureWorkDay } from "../../src/worker/days";
import { createDatabase } from "../../src/worker/db/client";
import { absences, segments, settings, workDays } from "../../src/worker/db/schema";
import { newId } from "../../src/worker/lib/ids";
import { settingsContext } from "../../src/worker/settings";

export const ZONE = "Europe/Amsterdam";

export const at = (date: string, time: string) => zonedTimeToUtc(date, time, ZONE);

export function db() {
  return createDatabase(env.DB);
}

async function context(userId: string) {
  const row = await db().select().from(settings).where(eq(settings.userId, userId)).get();
  if (!row) throw new Error("No settings row; sign up first");
  return settingsContext(row);
}

export async function setTrackingSince(userId: string, date: string): Promise<void> {
  await db().update(settings).set({ trackingSince: date }).where(eq(settings.userId, userId));
}

interface DaySpec {
  segments: [string, string | null][];
  absences?: {
    from: string;
    to: string | null;
    tagId?: string | null;
    lunchAllowanceId?: string;
  }[];
  closedAt?: string;
  shortfallTagId?: string;
}

/** Creates a work day with closed segments/absences given as "HH:MM" pairs. */
export async function addDay(userId: string, date: string, spec: DaySpec): Promise<string> {
  const d = db();
  const ctx = await context(userId);
  const wd = await ensureWorkDay(d, ctx, date, ZONE);
  const now = Date.now();
  for (const [from, to] of spec.segments) {
    await d.insert(segments).values({
      id: newId(),
      userId,
      workDayId: wd.id,
      startAt: at(date, from),
      endAt: to === null ? null : at(date, to),
      startZone: ZONE,
      endZone: to === null ? null : ZONE,
      source: "punch",
      edited: false,
      originalStartAt: null,
      originalEndAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  for (const a of spec.absences ?? []) {
    await d.insert(absences).values({
      id: newId(),
      userId,
      workDayId: wd.id,
      kind: a.lunchAllowanceId ? "lunch" : "away",
      startAt: at(date, a.from),
      endAt: a.to === null ? null : at(date, a.to),
      tagId: a.tagId ?? null,
      note: null,
      allowanceId: a.lunchAllowanceId ?? null,
      source: "punch",
      edited: false,
      originalStartAt: null,
      originalEndAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (spec.closedAt || spec.shortfallTagId) {
    await d
      .update(workDays)
      .set({
        closedAt: spec.closedAt ? at(date, spec.closedAt) : null,
        shortfallTagId: spec.shortfallTagId ?? null,
      })
      .where(eq(workDays.id, wd.id));
  }
  return wd.id;
}
