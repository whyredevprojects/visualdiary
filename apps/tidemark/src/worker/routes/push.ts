import { HttpError } from "@workspace/accounts/server";
import { and, asc, desc, eq, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { PushDeviceDto } from "../../shared/api";
import { pushSubscribeSchema } from "../../shared/schemas";
import { pushSubscriptions, settings } from "../db/schema";
import { toPushDeviceDto } from "../dto";
import type { AppEnv, Env } from "../env";
import { newId } from "../lib/ids";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { type PushContext, sendToDevices, userSubscriptions } from "../push/send";
import { loadVapidKeys, vapidSubject } from "../push/vapid";
import { ensureSettings } from "../settings";

const unsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2048) });

/** Devices per account; subscribing an 11th replaces the oldest. */
export const MAX_PUSH_SUBSCRIPTIONS = 10;
/** Minimum time between test notifications. */
export const PUSH_TEST_INTERVAL_MS = 60_000;

/** Push signing context, or null when VAPID_PRIVATE_JWK isn't set. */
export async function pushContext(env: Env): Promise<PushContext | null> {
  const keys = loadVapidKeys(env.VAPID_PRIVATE_JWK);
  if (!keys) return null;
  return { keys: await keys, subject: vapidSubject(env.BETTER_AUTH_URL) };
}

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
  // the same browser the old row is deleted and the caller gets a fresh one
  // (the previous account just stops getting pushes on that shared device).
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
      // A device that just subscribed restarts the going-quiet count, so an
      // older account's first nudge isn't "We'll go quiet" (concept.md §4).
      db.update(settings).set({ quietResetAt: now }).where(eq(settings.userId, user.id)),
    ]);
    const saved = row[0];
    if (!saved) throw new HttpError(500, "push_subscribe_failed", "Couldn't save this device");
    return c.json<PushDeviceDto>(toPushDeviceDto(saved));
  })

  // Idempotent: removing a device that is already gone is not an error.
  .delete("/subscriptions", async (c) => {
    const { db, user } = c.var;
    const { endpoint } = await parseBody(c, unsubscribeSchema);
    await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, endpoint)));
    return c.body(null, 204);
  })

  .post("/test", async (c) => {
    const { db, user } = c.var;
    const ctx = await pushContext(c.env);
    if (!ctx) throw new HttpError(503, "push_not_configured", "Notifications aren't set up here");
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
        "A test nudge was just sent. Try again in a minute.",
      );
    }
    const subs = await userSubscriptions(db, user.id);
    const sent = await sendToDevices(db, ctx, subs, {
      title: "Tidemark",
      body: "Nudges will look like this.",
      url: "/settings",
      tag: "tidemark-test",
    });
    return c.json({ sent });
  });
