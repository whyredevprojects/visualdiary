import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { MeDto, SettingsDto } from "../../shared/api";
import { updateSettingsSchema } from "../../shared/schemas";
import { coachState } from "../coach/state";
import { settings } from "../db/schema";
import type { AppEnv } from "../env";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, toSettingsDto, touchActive } from "../settings";

export const meRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const row = await touchActive(db, await ensureSettings(db, user.id, c.req.raw));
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
    const r = input.reviewsOnToday ?? {};
    const next = {
      ...row,
      ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
      ...(input.workingDays !== undefined
        ? { workingDays: JSON.stringify([...new Set(input.workingDays)].sort((a, b) => a - b)) }
        : {}),
      ...(n.morning ? { morningEnabled: n.morning.enabled, morningTime: n.morning.time } : {}),
      ...(n.evening ? { eveningEnabled: n.evening.enabled, eveningTime: n.evening.time } : {}),
      ...(n.weekly ? { weeklyEnabled: n.weekly.enabled, weeklyTime: n.weekly.time } : {}),
      ...(n.monthly ? { monthlyEnabled: n.monthly.enabled, monthlyTime: n.monthly.time } : {}),
      ...(input.followUpEnabled !== undefined ? { followUpEnabled: input.followUpEnabled } : {}),
      ...(input.quietHours
        ? { quietStart: input.quietHours.start, quietEnd: input.quietHours.end }
        : {}),
      ...(input.pausedUntil !== undefined ? { pausedUntil: input.pausedUntil } : {}),
      ...(r.week !== undefined ? { showWeeklyReview: r.week } : {}),
      ...(r.month !== undefined ? { showMonthlyReview: r.month } : {}),
      updatedAt: Date.now(),
    };
    // Only the columns this endpoint owns; activity and pause state are
    // written elsewhere and must not be reverted by a concurrent PATCH.
    const {
      userId: _userId,
      createdAt: _createdAt,
      lastActiveAt: _lastActiveAt,
      autoPaused: _autoPaused,
      quietResetAt: _quietResetAt,
      lastPushTestAt: _lastPushTestAt,
      onboardedAt: _onboardedAt,
      ...changes
    } = next;
    await db.update(settings).set(changes).where(eq(settings.userId, user.id));
    return c.json<SettingsDto>(toSettingsDto(next));
  })

  .post("/onboarded", async (c) => {
    const { db, user } = c.var;
    const row = await ensureSettings(db, user.id, c.req.raw);
    const onboardedAt = row.onboardedAt ?? Date.now();
    await db.update(settings).set({ onboardedAt }).where(eq(settings.userId, user.id));
    return c.json<SettingsDto>(toSettingsDto({ ...row, onboardedAt }));
  });
