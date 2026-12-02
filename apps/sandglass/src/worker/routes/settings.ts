/**
 * Settings, allowances and account data. OWNED BY THE `settings_pwa`
 * SLICE. The foundation implemented PATCH /settings and POST
 * /settings/onboarded (RequireAuth and onboarding need them); keep their
 * contract (SettingsDto) when extending.
 *
 * Mounted at /api/settings (settingsRoutes), /api/allowances
 * (allowanceRoutes) and /api/data (dataRoutes: export / delete my data).
 */

import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { SettingsDto } from "../../shared/api";
import { updateSettingsSchema } from "../../shared/schemas/settings";
import { type SettingsRow, settings } from "../db/schema";
import type { AppEnv } from "../env";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, parseReminders, toSettingsDto } from "../settings";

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
    return c.json<SettingsDto>(toSettingsDto(updated ?? { ...row, ...changes }));
  })

  .post("/onboarded", async (c) => {
    const { db, user } = c.var;
    const row = await ensureSettings(db, user.id, c.req.raw);
    const onboardedAt = row.onboardedAt ?? Date.now();
    await db.update(settings).set({ onboardedAt }).where(eq(settings.userId, user.id));
    return c.json<SettingsDto>(toSettingsDto({ ...row, onboardedAt }));
  });

export const allowanceRoutes = new Hono<AppEnv>().use(requireUser);

export const dataRoutes = new Hono<AppEnv>().use(requireUser);
