import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PunchInput } from "../../src/shared/schemas/now";
import { refreshReminderState, runReminders } from "../../src/worker/cron/reminders";
import { createDatabase } from "../../src/worker/db/client";
import { reminderLog, reminderState } from "../../src/worker/db/schema";
import type { Env } from "../../src/worker/env";
import { resetNow, setNow, signUp, type TestClient, userIdOf } from "../helpers";
import { fakeSubscription, stubPushService } from "./push-fixtures";

afterEach(() => {
  resetNow();
  vi.restoreAllMocks();
});

const db = createDatabase(env.DB);
const workerEnv: Env = env;
/** Wall clock in Amsterdam in Dec 2026 (CET, UTC+1). */
const ams = (date: string, time: string) => Date.parse(`${date}T${time}:00+01:00`);
const clock = (date: string, time: string) => setNow(new Date(ams(date, time)).toISOString());
const TUE = "2026-12-01";

async function nextAtOf(userId: string) {
  const row = await db.select().from(reminderState).where(eq(reminderState.userId, userId)).get();
  return row?.nextAt ?? null;
}

async function subscribedUser(): Promise<{ client: TestClient; userId: string; endpoint: string }> {
  const client = await signUp();
  const sub = await fakeSubscription();
  await client.json("POST", "/api/push/subscriptions", sub);
  return { client, userId: await userIdOf(client), endpoint: sub.endpoint };
}

function punch(client: TestClient, action: PunchInput["action"], at: number) {
  return client.json("POST", "/api/punch", { clientId: crypto.randomUUID(), action, at });
}

describe("reminder state", () => {
  it("is planned when a device subscribes, and cleared without devices", async () => {
    clock(TUE, "08:00");
    const { client, userId, endpoint } = await subscribedUser();
    expect(await nextAtOf(userId)).toBe(ams(TUE, "09:15"));

    await client.request("DELETE", "/api/push/subscriptions", { endpoint });
    await refreshReminderState(db, userId);
    expect(await nextAtOf(userId)).toBeNull();
  });

  it("moves with settings: switching a reminder off, pausing", async () => {
    clock(TUE, "08:00");
    const { client, userId } = await subscribedUser();
    await client.json("PATCH", "/api/settings", { reminders: { clock_in: false } });
    // Next: the 16:00 check isn't due (not the period's last day), so the rollover.
    expect(await nextAtOf(userId)).toBe(Date.parse("2026-12-02T07:00:00+01:00"));
    await client.json("PATCH", "/api/settings", {
      reminders: { clock_in: true },
      pausedUntil: "2026-12-04",
    });
    expect(await nextAtOf(userId)).toBe(Date.parse("2026-12-05T04:00:00+01:00"));
  });
});

/** Keeps a user out of later runReminders tests in this file (they share the database). */
const forget = (userId: string) => db.delete(reminderState).where(eq(reminderState.userId, userId));

describe("reminder state after day writes", () => {
  it("is recomputed after a punch and after an undo", async () => {
    clock(TUE, "08:00");
    const { client, userId } = await subscribedUser();
    expect(await nextAtOf(userId)).toBe(ams(TUE, "09:15"));

    clock(TUE, "08:30");
    const clientId = crypto.randomUUID();
    await client.json("POST", "/api/punch", {
      clientId,
      action: "clock_in",
      at: ams(TUE, "08:30"),
    });
    // No "Forgot to clock in?" any more: the working day is looked at instead.
    const working = await nextAtOf(userId);
    expect(working).not.toBeNull();
    expect(working).toBeLessThan(ams(TUE, "09:15"));
    expect(working).toBeGreaterThanOrEqual(ams(TUE, "08:30"));

    await client.json("POST", "/api/punch/undo", { clientId });
    expect(await nextAtOf(userId)).toBe(ams(TUE, "09:15"));
    await forget(userId);
  });

  it("is recomputed after a day edit", async () => {
    clock(TUE, "08:00");
    const { client, userId } = await subscribedUser();
    await client.json("PUT", `/api/days/${TUE}/override`, { type: "pto" });
    // A day of leave: no "Forgot to clock in?" today.
    expect(await nextAtOf(userId)).not.toBe(ams(TUE, "09:15"));
    await forget(userId);
  });
});

describe("runReminders", () => {
  it("sends 'Forgot to clock in?' once, then reschedules", async () => {
    clock(TUE, "08:00");
    const { userId, endpoint } = await subscribedUser();
    const push = stubPushService();

    await runReminders(workerEnv, ams(TUE, "09:00"));
    expect(push.endpoints).toEqual([]);

    await runReminders(workerEnv, ams(TUE, "09:15"));
    expect(push.endpoints).toEqual([endpoint]);
    const log = await db.select().from(reminderLog).where(eq(reminderLog.userId, userId)).all();
    expect(log.map((l) => `${l.kind}:${l.key}`)).toEqual([`clock_in:${TUE}`]);
    expect(await nextAtOf(userId)).toBe(Date.parse("2026-12-02T07:00:00+01:00"));

    // A second run at the same minute (or an overlapping one) sends nothing more.
    await db
      .update(reminderState)
      .set({ nextAt: ams(TUE, "09:15") })
      .where(eq(reminderState.userId, userId));
    await runReminders(workerEnv, ams(TUE, "09:16"));
    expect(push.endpoints).toHaveLength(1);
  });

  it("sends 'Lunch is over' when the allowance runs out", async () => {
    clock(TUE, "09:00");
    const { client, userId, endpoint } = await subscribedUser();
    await punch(client, "clock_in", ams(TUE, "09:00"));
    clock(TUE, "12:00");
    await punch(client, "lunch", ams(TUE, "12:00"));
    await refreshReminderState(db, userId, ams(TUE, "12:00"));
    expect(await nextAtOf(userId)).toBeLessThanOrEqual(ams(TUE, "12:30"));

    const push = stubPushService();
    await runReminders(workerEnv, ams(TUE, "12:30"));
    expect(push.endpoints).toEqual([endpoint]);
    const log = await db.select().from(reminderLog).where(eq(reminderLog.userId, userId)).all();
    expect(log.map((l) => l.kind)).toEqual(["lunch_over"]);
  });

  it("does nothing for users who aren't due, and drops dead devices", async () => {
    clock(TUE, "08:00");
    const { userId } = await subscribedUser();
    const push = stubPushService(410);
    await runReminders(workerEnv, ams(TUE, "08:30"));
    expect(push.endpoints).toEqual([]);
    await runReminders(workerEnv, ams(TUE, "09:20"));
    expect(push.endpoints).toHaveLength(1);
    await refreshReminderState(db, userId, ams(TUE, "09:21"));
    expect(await nextAtOf(userId)).toBeNull();
  });
});
