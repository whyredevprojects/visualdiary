import { env } from "cloudflare:workers";
import { base64Url } from "@workspace/accounts/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeDto, PushDeviceDto } from "../../src/shared/api";
import { runScheduler } from "../../src/worker/nudges/scheduler";
import { generateEphemeralKey } from "../../src/worker/push/encrypt";
import { resetNow, saveEntry, setNow, signUp, type TestClient } from "../helpers";

async function subscription(endpoint = `https://push.example.net/send/${crypto.randomUUID()}`) {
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

function pushService(status: number | ((url: string) => number) = 201) {
  const sent: Sent[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    sent.push({
      url: req.url,
      headers: req.headers,
      body: new Uint8Array(await req.arrayBuffer()),
    });
    return new Response(null, { status: typeof status === "number" ? status : status(req.url) });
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
  await env.DB.exec("delete from push_subscriptions; delete from nudge_log;");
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

  it("moves an endpoint to the account that subscribed last, and others can't delete it", async () => {
    const a = await signUp();
    const b = await signUp();
    const { sub } = await subscribe(a);
    await b.json("POST", "/api/push/subscriptions", sub);
    expect(await a.json("GET", "/api/push/subscriptions")).toEqual([]);
    await a.request("DELETE", "/api/push/subscriptions", { endpoint: sub.endpoint });
    expect(await b.json<unknown[]>("GET", "/api/push/subscriptions")).toHaveLength(1);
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
    const gone = await subscribe(c, "https://push.example.net/gone");
    const flaky = await subscribe(c, "https://push.example.net/flaky");
    const service = pushService((url) => (url.endsWith("/gone") ? 410 : 500));
    await runScheduler(env, Date.parse("2026-11-30T08:30:00Z"), { fetch: service.fetch });
    const rows = await env.DB.prepare(
      "select endpoint, failure_count from push_subscriptions",
    ).all();
    expect(rows.results).toEqual([{ endpoint: flaky.sub.endpoint, failure_count: 1 }]);
    expect(gone.device.endpoint).toBe("https://push.example.net/gone");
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
});
