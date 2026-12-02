/**
 * Push devices: subscribe, unsubscribe, list, test. Lifted from Tidemark
 * onto @workspace/push/server. Mounted at /api/push in app.ts.
 */

import { HttpError } from "@workspace/accounts/server";
import { and, asc, desc, eq, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { Hono } from "hono";
import type { PushDeviceDto, PushTestResultDto } from "../../shared/api/settings";
import { pushSubscribeSchema, pushUnsubscribeSchema } from "../../shared/schemas/settings";
import { refreshReminderState } from "../cron/reminders";
import { pushSubscriptions, settings } from "../db/schema";
import type { AppEnv } from "../env";
import { newId } from "../lib/ids";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { pushContext, sendToDevices, toPushDeviceDto, userSubscriptions } from "../push/send";
import { ensureSettings } from "../settings";

/** Devices per account; subscribing an 11th replaces the oldest. */
export const MAX_PUSH_SUBSCRIPTIONS = 10;
/** Minimum time between test notifications. */
export const PUSH_TEST_INTERVAL_MS = 60_000;

export const pushRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/subscriptions", async (c) => {
    const { db, user } = c.var;
    const rows = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id))
      .orderBy(desc(pushSubscriptions.createdAt))
      .all();
    return c.json<PushDeviceDto[]>(rows.map(toPushDeviceDto));
  })

  // Upsert by endpoint. An endpoint belongs to one browser profile, and only
  // that browser can hand it to us, so when another account subscribes from
  // the same browser the old row is deleted (the previous account just stops
  // getting reminders on that shared device).
  .post("/subscriptions", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, pushSubscribeSchema);
    await ensureSettings(db, user.id, c.req.raw);
    const now = Date.now();
    const fields = {
      userId: user.id,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      label: input.label || "This device",
      failureCount: 0,
      backoffUntil: null,
    };
    const mine = await db
      .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id))
      .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id))
      .all();
    const isNew = !mine.some((m) => m.endpoint === input.endpoint);
    const overflow = isNew
      ? mine.slice(0, Math.max(0, mine.length - MAX_PUSH_SUBSCRIPTIONS + 1))
      : [];
    const [, row] = await db.batch([
      db
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.endpoint, input.endpoint),
            ne(pushSubscriptions.userId, user.id),
          ),
        ),
      db
        .insert(pushSubscriptions)
        .values({ id: newId(), endpoint: input.endpoint, createdAt: now, ...fields })
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: fields })
        .returning(),
      ...(overflow.length > 0
        ? [
            db.delete(pushSubscriptions).where(
              and(
                eq(pushSubscriptions.userId, user.id),
                inArray(
                  pushSubscriptions.id,
                  overflow.map((o) => o.id),
                ),
              ),
            ),
          ]
        : []),
    ]);
    const saved = row[0];
    if (!saved) throw new HttpError(500, "push_subscribe_failed", "Couldn't save this device");
    // The first device makes reminders possible: plan them now.
    await refreshReminderState(db, user.id, now);
    return c.json<PushDeviceDto>(toPushDeviceDto(saved));
  })

  // Idempotent: removing a device that is already gone is not an error.
  .delete("/subscriptions", async (c) => {
    const { db, user } = c.var;
    const { endpoint } = await parseBody(c, pushUnsubscribeSchema);
    await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, endpoint)));
    return c.body(null, 204);
  })

  .post("/test", async (c) => {
    const { db, user } = c.var;
    const ctx = await pushContext(c.env);
    if (!ctx) throw new HttpError(503, "push_not_configured", "Reminders aren't set up here");
    await ensureSettings(db, user.id, c.req.raw);
    // Claim the slot atomically: at most one test per interval, however many requests race.
    const now = Date.now();
    const claimed = await db
      .update(settings)
      .set({ lastPushTestAt: now })
      .where(
        and(
          eq(settings.userId, user.id),
          or(
            isNull(settings.lastPushTestAt),
            lte(settings.lastPushTestAt, now - PUSH_TEST_INTERVAL_MS),
          ),
        ),
      )
      .returning({ userId: settings.userId })
      .get();
    if (!claimed) {
      throw new HttpError(
        429,
        "rate_limited",
        "A test reminder was just sent. Try again in a minute.",
      );
    }
    const subs = await userSubscriptions(db, user.id);
    const sent = await sendToDevices(db, ctx, subs, {
      title: "Sandglass",
      body: "Reminders will look like this.",
      url: "/settings",
      tag: "sg-test",
    });
    return c.json<PushTestResultDto>({ sent });
  });
