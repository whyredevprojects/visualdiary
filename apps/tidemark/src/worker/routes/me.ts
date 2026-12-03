import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { MeDto, SettingsDto } from "../../shared/api";
import { updateSettingsSchema } from "../../shared/schemas";
import { coachState } from "../coach/state";
import { type SettingsRow, settings } from "../db/schema";
import type { AppEnv } from "../env";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, readSettings, toSettingsDto, touchActive } from "../settings";

export const meRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const row = await touchActive(db, await readSettings(db, user.id, c.req.raw), c.req.raw);
  return c.json<MeDto>({
    user,
    settings: toSettingsDto(row),
    coach: await coachState(db, user.id, row.timeZone),
  });
});

export const settingsRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .patch("/", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, updateSettingsSchema);
    const row = await ensureSettings(db, user.id, c.req.raw);
    const n = input.nudges ?? {};
    const r = input.routine ?? {};
    // Only the columns this request names (plus updatedAt): writing back the
    // whole row would let two quick PATCHes to different fields undo each
    // other, and would revert activity and pause state written elsewhere.
    const changes: Partial<SettingsRow> = {
      ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
      ...(input.workingDays !== undefined
        ? { workingDays: JSON.stringify([...new Set(input.workingDays)].sort((a, b) => a - b)) }
        : {}),
      ...(n.morning ? { morningEnabled: n.morning.enabled, morningTime: n.morning.time } : {}),
      ...(n.evening ? { eveningEnabled: n.evening.enabled, eveningTime: n.evening.time } : {}),
      ...(n.weekly ? { weeklyEnabled: n.weekly.enabled, weeklyTime: n.weekly.time } : {}),
      ...(n.monthly ? { monthlyEnabled: n.monthly.enabled, monthlyTime: n.monthly.time } : {}),
      ...(r.morning !== undefined ? { morningRoutine: r.morning } : {}),
      ...(r.evening !== undefined ? { eveningRoutine: r.evening } : {}),
      ...(r.weekly !== undefined ? { weeklyRoutine: r.weekly } : {}),
      ...(r.monthly !== undefined ? { monthlyRoutine: r.monthly } : {}),
      ...(input.followUpEnabled !== undefined ? { followUpEnabled: input.followUpEnabled } : {}),
      ...(input.quietHours
        ? { quietStart: input.quietHours.start, quietEnd: input.quietHours.end }
        : {}),
      ...(input.pausedUntil !== undefined ? { pausedUntil: input.pausedUntil } : {}),
      updatedAt: Date.now(),
    };
    // RETURNING gives the row as stored, including concurrent writes to other columns.
    const updated = await db
      .update(settings)
      .set(changes)
      .where(eq(settings.userId, user.id))
      .returning()
      .get();
    return c.json<SettingsDto>(toSettingsDto(updated ?? { ...row, ...changes }));
  })

  .post("/onboarded", async (c) => {
    const { db, user } = c.var;
    const row = await ensureSettings(db, user.id, c.req.raw);
    const onboardedAt = row.onboardedAt ?? Date.now();
    await db.update(settings).set({ onboardedAt }).where(eq(settings.userId, user.id));
    return c.json<SettingsDto>(toSettingsDto({ ...row, onboardedAt }));
  });
