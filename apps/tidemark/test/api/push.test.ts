import { env } from "cloudflare:workers";
import { base64Url } from "@workspace/accounts/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeDto, PushDeviceDto } from "../../src/shared/api";
import { runScheduler } from "../../src/worker/nudges/scheduler";
import { generateEphemeralKey } from "../../src/worker/push/encrypt";
import { MAX_PUSH_FAILURES, parseRetryAfter } from "../../src/worker/push/send";
import { MAX_PUSH_SUBSCRIPTIONS, PUSH_TEST_INTERVAL_MS } from "../../src/worker/routes/push";
import { resetNow, saveEntry, setNow, signUp, type TestClient, userIdOf } from "../helpers";

async function subscription(
  endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`,
) {
  const { publicKey } = await generateEphemeralKey();
  return {
    endpoint,
    keys: {
      p256dh: base64Url(publicKey),
      auth: base64Url(crypto.getRandomValues(new Uint8Array(16))),
    },
    label: "Phone",
  };
}

interface Sent {
  url: string;
  headers: Headers;
  body: Uint8Array;
}

function pushService(
  status: number | ((url: string) => number) = 201,
  headers: Record<string, string> = {},
) {
  const sent: Sent[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    sent.push({
      url: req.url,
      headers: req.headers,
      body: new Uint8Array(await req.arrayBuffer()),
    });
    return new Response(null, {
      status: typeof status === "number" ? status : status(req.url),
      headers,
    });
  }) as typeof globalThis.fetch;
  return { sent, fetch };
}

async function subscribe(c: TestClient, endpoint?: string) {
  const sub = await subscription(endpoint);
  const device = await c.json<PushDeviceDto>("POST", "/api/push/subscriptions", sub);
  return { sub, device };
}

beforeEach(async () => {
  setNow("2026-11-30T08:00:00Z"); // Monday
  await env.DB.exec(
    "delete from push_subscriptions; delete from nudge_log; update settings set last_push_test_at = null;",
  );
});
afterEach(() => {
  resetNow();
  vi.restoreAllMocks();
});

describe("push subscriptions", () => {
  it("upserts by endpoint, lists and deletes", async () => {
    const c = await signUp();
    const { sub, device } = await subscribe(c);
    expect(device).toMatchObject({ endpoint: sub.endpoint, label: "Phone", lastSuccessAt: null });
    const again = await c.json<PushDeviceDto>("POST", "/api/push/subscriptions", {
      ...sub,
      label: "Work phone",
    });
    expect(again.id).toBe(device.id);
    expect(await c.json<PushDeviceDto[]>("GET", "/api/push/subscriptions")).toEqual([
      { ...device, label: "Work phone" },
    ]);
    expect(
      (await c.request("DELETE", "/api/push/subscriptions", { endpoint: sub.endpoint })).status,
    ).toBe(204);
    expect(await c.json("GET", "/api/push/subscriptions")).toEqual([]);
    // Idempotent.
    expect(
      (await c.request("DELETE", "/api/push/subscriptions", { endpoint: sub.endpoint })).status,
    ).toBe(204);
  });

  it("validates subscriptions", async () => {
    const c = await signUp();
    const sub = await subscription();
    await c.error(
      "POST",
      "/api/push/subscriptions",
      { ...sub, endpoint: "http://insecure.example/x" },
      400,
    );
    await c.error(
      "POST",
      "/api/push/subscriptions",
      { ...sub, keys: { p256dh: "short", auth: "x" } },
      400,
    );
  });

  it("only accepts endpoints on known push services", async () => {
    const c = await signUp();
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://push.services.mozilla.com/wpush/v1/abc",
      "https://web.push.apple.com/QGx",
      "https://api.push.apple.com/3/device/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ]) {
      await subscribe(c, endpoint);
    }
    for (const endpoint of [
      "https://push.example.net/send/abc",
      "https://evil.example/fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.evil.example/fcm/send/abc",
      "https://notpush.apple.com/x",
      "https://push.apple.com/x",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://user:pw@fcm.googleapis.com/fcm/send/abc",
      "https://169.254.169.254/latest/meta-data",
      "http://fcm.googleapis.com/fcm/send/abc",
    ]) {
      const err = await c.error(
        "POST",
        "/api/push/subscriptions",
        await subscription(endpoint),
        400,
      );
      expect(err.error.fields).toHaveProperty("endpoint");
    }
    expect(await c.json<unknown[]>("GET", "/api/push/subscriptions")).toHaveLength(6);
  });

  it("gives an endpoint a fresh row for the account that subscribed last, and others can't delete it", async () => {
    const a = await signUp();
    const b = await signUp();
    const { sub, device } = await subscribe(a);
    await env.DB.prepare(
      "update push_subscriptions set last_success_at = 1, failure_count = 2",
    ).run();
    const moved = await b.json<PushDeviceDto>("POST", "/api/push/subscriptions", sub);
    expect(moved.id).not.toBe(device.id);
    expect(moved.lastSuccessAt).toBeNull();
    expect(await a.json("GET", "/api/push/subscriptions")).toEqual([]);
    await a.request("DELETE", "/api/push/subscriptions", { endpoint: sub.endpoint });
    expect(await b.json<unknown[]>("GET", "/api/push/subscriptions")).toHaveLength(1);
    const rows = await env.DB.prepare(
      "select user_id, failure_count from push_subscriptions",
    ).all();
    expect(rows.results).toEqual([{ user_id: await userIdOf(b), failure_count: 0 }]);
  });

  it(`keeps at most ${MAX_PUSH_SUBSCRIPTIONS} devices, replacing the oldest`, async () => {
    const c = await signUp();
    const devices: PushDeviceDto[] = [];
    for (let i = 0; i < MAX_PUSH_SUBSCRIPTIONS; i++) {
      setNow(`2026-11-30T08:${String(i).padStart(2, "0")}:00Z`);
      devices.push((await subscribe(c)).device);
    }
    // Re-subscribing a known device doesn't push anything out.
    const again = await c.json<PushDeviceDto>("POST", "/api/push/subscriptions", {
      ...(await subscription(devices[3]?.endpoint)),
    });
    expect(again.id).toBe(devices[3]?.id);
    expect(await c.json<unknown[]>("GET", "/api/push/subscriptions")).toHaveLength(10);

    setNow("2026-11-30T09:00:00Z");
    const newest = (await subscribe(c)).device;
    const list = await c.json<PushDeviceDto[]>("GET", "/api/push/subscriptions");
    expect(list).toHaveLength(MAX_PUSH_SUBSCRIPTIONS);
    expect(list.map((d) => d.id)).toContain(newest.id);
    expect(list.map((d) => d.id)).not.toContain(devices[0]?.id);
    expect(list.map((d) => d.id)).toContain(devices[1]?.id);
  });

  it("restarts the going-quiet count when a device subscribes", async () => {
    const c = await signUp();
    await subscribe(c);
    const row = await env.DB.prepare("select quiet_reset_at from settings where user_id = ?")
      .bind(await userIdOf(c))
      .first<{ quiet_reset_at: number }>();
    expect(row?.quiet_reset_at).toBe(Date.parse("2026-11-30T08:00:00Z"));
  });

  it("sends a test notification to every device", async () => {
    const c = await signUp();
    await subscribe(c);
    await subscribe(c);
    const service = pushService();
    vi.spyOn(globalThis, "fetch").mockImplementation(service.fetch);
    expect(await c.json("POST", "/api/push/test")).toEqual({ sent: 2 });
    expect(service.sent).toHaveLength(2);
    const devices = await c.json<PushDeviceDto[]>("GET", "/api/push/subscriptions");
    expect(devices.every((d) => d.lastSuccessAt === Date.parse("2026-11-30T08:00:00Z"))).toBe(true);
  });

  it("throttles test notifications per user", async () => {
    const c = await signUp();
    const other = await signUp();
    await subscribe(c);
    await subscribe(other);
    const service = pushService();
    vi.spyOn(globalThis, "fetch").mockImplementation(service.fetch);
    expect(await c.json("POST", "/api/push/test")).toEqual({ sent: 1 });
    const err = await c.error("POST", "/api/push/test", undefined, 429);
    expect(err.error.code).toBe("rate_limited");
    // Another account has its own budget.
    expect(await other.json("POST", "/api/push/test")).toEqual({ sent: 1 });
    setNow(new Date(Date.parse("2026-11-30T08:00:00Z") + PUSH_TEST_INTERVAL_MS).toISOString());
    expect(await c.json("POST", "/api/push/test")).toEqual({ sent: 1 });
    expect(service.sent).toHaveLength(3);
  });
});

describe("push failures", () => {
  const failureCounts = async () =>
    (
      await env.DB.prepare(
        "select endpoint, failure_count, backoff_until from push_subscriptions order by endpoint",
      ).all()
    ).results;

  it("doesn't count 413, 429 or 5xx against a device; counts other 4xx", async () => {
    const c = await signUp();
    const base = "https://fcm.googleapis.com/fcm/send/";
    for (const name of ["a413", "b429", "c500", "d503", "e400"]) await subscribe(c, base + name);
    const service = pushService((url) => Number(url.slice(-3)));
    vi.spyOn(globalThis, "fetch").mockImplementation(service.fetch);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (let i = 0; i < MAX_PUSH_FAILURES - 1; i++) {
      setNow(`2026-11-30T08:0${i * 2}:00Z`);
      expect(await c.json("POST", "/api/push/test")).toEqual({ sent: 0 });
    }
    expect(await failureCounts()).toEqual([
      { endpoint: `${base}a413`, failure_count: 0, backoff_until: null },
      { endpoint: `${base}b429`, failure_count: 0, backoff_until: null },
      { endpoint: `${base}c500`, failure_count: 0, backoff_until: null },
      { endpoint: `${base}d503`, failure_count: 0, backoff_until: null },
      { endpoint: `${base}e400`, failure_count: MAX_PUSH_FAILURES - 1, backoff_until: null },
    ]);
    setNow("2026-11-30T08:30:00Z");
    await c.json("POST", "/api/push/test");
    expect((await failureCounts()).map((r) => r.endpoint)).toEqual([
      `${base}a413`,
      `${base}b429`,
      `${base}c500`,
      `${base}d503`,
    ]);
  });

  it("skips a device until its Retry-After has passed", async () => {
    const c = await signUp();
    await subscribe(c);
    const busy = pushService(429, { "Retry-After": "120" });
    vi.spyOn(globalThis, "fetch").mockImplementation(busy.fetch);
    expect(await c.json("POST", "/api/push/test")).toEqual({ sent: 0 });
    expect((await failureCounts())[0]).toMatchObject({
      failure_count: 0,
      backoff_until: Date.parse("2026-11-30T08:02:00Z"),
    });
    const ok = pushService();
    vi.spyOn(globalThis, "fetch").mockImplementation(ok.fetch);
    setNow("2026-11-30T08:01:30Z");
    expect(await c.json("POST", "/api/push/test")).toEqual({ sent: 0 });
    expect(ok.sent).toHaveLength(0);
    setNow("2026-11-30T08:03:00Z");
    expect(await c.json("POST", "/api/push/test")).toEqual({ sent: 1 });
    expect((await failureCounts())[0]).toMatchObject({ backoff_until: null });
  });

  it("parses Retry-After as seconds or a date, capped at a day", () => {
    const now = Date.parse("2026-11-30T08:00:00Z");
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter("30", now)).toBe(30_000);
    expect(parseRetryAfter("Mon, 30 Nov 2026 08:05:00 GMT", now)).toBe(300_000);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter("0", now)).toBeNull();
    expect(parseRetryAfter("9999999", now)).toBe(24 * 60 * 60_000);
  });
});

describe("scheduler", () => {
  it("sends a due nudge once, to every device, with Web Push headers", async () => {
    const c = await signUp();
    await subscribe(c);
    await subscribe(c);
    const service = pushService();
    const now = Date.parse("2026-11-30T08:31:00Z");
    expect(await runScheduler(env, now, { fetch: service.fetch })).toEqual({ users: 1, sent: 1 });
    expect(service.sent).toHaveLength(2);
    const [first] = service.sent;
    expect(first?.headers.get("content-encoding")).toBe("aes128gcm");
    expect(first?.headers.get("authorization")).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=B/);
    expect(first?.headers.get("ttl")).toBe("14400");
    expect(first?.headers.get("topic")).toBe("tidemark-morning");
    expect(first?.body[20]).toBe(65); // aes128gcm header with the ephemeral key

    // A second run in the same window is a no-op (nudge_log claim).
    expect(await runScheduler(env, now + 4 * 60_000, { fetch: service.fetch })).toEqual({
      users: 1,
      sent: 0,
    });
    expect(service.sent).toHaveLength(2);
    const log = await env.DB.prepare("select kind, target_key, delivered from nudge_log").all();
    expect(log.results).toEqual([{ kind: "morning", target_key: "2026-11-30", delivered: 2 }]);
  });

  it("doesn't send the review nudge for a skipped period", async () => {
    // Monday 30 Nov is November's last working day: its review opens at noon.
    setNow("2026-11-30T12:30:00Z");
    const skipper = await signUp();
    await subscribe(skipper);
    expect((await skipper.request("PUT", "/api/reviews/month/2026-11/skip")).status).toBe(204);
    const other = await signUp();
    await subscribe(other);
    const service = pushService();
    expect(
      await runScheduler(env, Date.parse("2026-11-30T16:00:00Z"), { fetch: service.fetch }),
    ).toEqual({ users: 2, sent: 1 });
    const log = await env.DB.prepare("select user_id, kind, target_key from nudge_log").all();
    expect(log.results).toEqual([
      { user_id: await userIdOf(other), kind: "monthly", target_key: "2026-11" },
    ]);
  });

  it("skips users whose entry exists, and users without devices", async () => {
    const writer = await signUp();
    await subscribe(writer);
    await saveEntry(writer, "2026-11-30", "morning", { status: "draft" });
    await signUp(); // no device
    const service = pushService();
    expect(
      await runScheduler(env, Date.parse("2026-11-30T08:30:00Z"), { fetch: service.fetch }),
    ).toEqual({
      users: 1,
      sent: 0,
    });
    expect(service.sent).toHaveLength(0);
  });

  it("removes gone subscriptions and counts other failures", async () => {
    const c = await signUp();
    const gone = await subscribe(c, "https://fcm.googleapis.com/fcm/send/gone");
    const flaky = await subscribe(c, "https://fcm.googleapis.com/fcm/send/flaky");
    const service = pushService((url) => (url.endsWith("/gone") ? 410 : 400));
    await runScheduler(env, Date.parse("2026-11-30T08:30:00Z"), { fetch: service.fetch });
    const rows = await env.DB.prepare(
      "select endpoint, failure_count from push_subscriptions",
    ).all();
    expect(rows.results).toEqual([{ endpoint: flaky.sub.endpoint, failure_count: 1 }]);
    expect(gone.device.endpoint).toBe("https://fcm.googleapis.com/fcm/send/gone");
  });

  it("sends the going-quiet message after 10 silent working days and pauses", async () => {
    setNow("2026-11-13T10:00:00Z");
    const c = await signUp();
    await subscribe(c);
    await saveEntry(c, "2026-11-13", "evening");
    const service = pushService();
    // Monday 30 Nov: 10 silent working days (16–27 Nov).
    const now = Date.parse("2026-11-30T08:30:00Z");
    expect((await runScheduler(env, now, { fetch: service.fetch })).sent).toBe(1);
    const log = await env.DB.prepare("select kind from nudge_log").all();
    expect(log.results).toEqual([{ kind: "going_quiet" }]);
    setNow("2026-11-30T08:31:00Z");
    // Paused: the evening nudge doesn't go.
    expect(
      (await runScheduler(env, Date.parse("2026-11-30T17:30:00Z"), { fetch: service.fetch })).users,
    ).toBe(0);
    // Opening the app lifts the pause.
    expect((await c.json<MeDto>("GET", "/api/me")).settings.autoPaused).toBe(false);
    expect(
      (await runScheduler(env, Date.parse("2026-11-30T17:30:00Z"), { fetch: service.fetch })).sent,
    ).toBe(1);
  });

  it("doesn't go quiet again when a user returns long after the going-quiet message", async () => {
    setNow("2026-11-13T10:00:00Z");
    const c = await signUp();
    await subscribe(c);
    await saveEntry(c, "2026-11-13", "evening");
    const id = await userIdOf(c);
    // Went quiet on 14 Nov: outside the scheduler's 16-day log lookback by
    // Tuesday 1 Dec, so only quiet_reset_at remembers the pause was lifted.
    await env.DB.prepare(
      "insert into nudge_log (id, user_id, kind, target_key, sent_at) values (?, ?, 'going_quiet', 'x', ?)",
    )
      .bind(crypto.randomUUID(), id, Date.parse("2026-11-14T08:30:00Z"))
      .run();
    await env.DB.prepare("update settings set auto_paused = 1 where user_id = ?").bind(id).run();

    setNow("2026-11-30T12:00:00Z");
    await c.json<MeDto>("GET", "/api/me");
    const service = pushService();
    const tuesday = Date.parse("2026-12-01T08:30:00Z");
    expect((await runScheduler(env, tuesday, { fetch: service.fetch })).sent).toBe(1);
    const log = await env.DB.prepare(
      "select kind from nudge_log where user_id = ? order by sent_at desc limit 1",
    )
      .bind(id)
      .first<{ kind: string }>();
    expect(log?.kind).toBe("morning");
  });
});
