import { HttpError } from "@workspace/accounts/server";
import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { PushDeviceDto } from "../../shared/api";
import { pushSubscribeSchema } from "../../shared/schemas";
import { pushSubscriptions } from "../db/schema";
import { toPushDeviceDto } from "../dto";
import type { AppEnv, Env } from "../env";
import { newId } from "../lib/ids";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { type PushContext, sendToDevices, userSubscriptions } from "../push/send";
import { loadVapidKeys, vapidSubject } from "../push/vapid";

const unsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2048) });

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

  // Upsert by endpoint. An endpoint belongs to a browser profile, so when a
  // different account subscribes from the same browser it moves over.
  .post("/subscriptions", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, pushSubscribeSchema);
    const now = Date.now();
    const fields = {
      userId: user.id,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      label: input.label || "This device",
      failureCount: 0,
    };
    const row = await db
      .insert(pushSubscriptions)
      .values({ id: newId(), endpoint: input.endpoint, createdAt: now, ...fields })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: fields })
      .returning()
      .get();
    return c.json<PushDeviceDto>(toPushDeviceDto(row));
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
    const subs = await userSubscriptions(db, user.id);
    const sent = await sendToDevices(db, ctx, subs, {
      title: "Tidemark",
      body: "Nudges will look like this.",
      url: "/settings",
      tag: "tidemark-test",
    });
    return c.json({ sent });
  });
