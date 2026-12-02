import { afterEach, describe, expect, it, vi } from "vitest";
import type { MeDto, TagDto } from "../../src/shared/api/common";
import type { AllowanceDto, DataExportDto, PushDeviceDto } from "../../src/shared/api/settings";
import { resetNow, setNow, signUp } from "../helpers";
import { fakeSubscription, stubPushService } from "./push-fixtures";

afterEach(() => {
  resetNow();
  vi.restoreAllMocks();
});

const TUE = "2026-12-01";
const ams = (date: string, time: string) => Date.parse(`${date}T${time}:00+01:00`);

describe("allowances", () => {
  it("lists the seeded Lunch and adds, edits and archives others", async () => {
    const client = await signUp();
    const [lunch] = await client.json<AllowanceDto[]>("GET", "/api/allowances");
    expect(lunch).toMatchObject({
      builtin: "lunch",
      minutes: 30,
      usesPerDay: 1,
      weekdays: [1, 2, 3, 4],
    });

    const coffee = await client.json<AllowanceDto>(
      "POST",
      "/api/allowances",
      { name: "Coffee", minutes: 10, usesPerDay: 2, weekdays: [5, 1, 1, 2] },
      201,
    );
    expect(coffee).toMatchObject({
      name: "Coffee",
      weekdays: [1, 2, 5],
      builtin: null,
      sortOrder: 1,
    });

    const edited = await client.json<AllowanceDto>("PATCH", `/api/allowances/${coffee.id}`, {
      minutes: 15,
    });
    expect(edited.minutes).toBe(15);

    await client.json("DELETE", `/api/allowances/${coffee.id}`, undefined, 204);
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.allowances.map((a) => a.name)).toEqual(["Lunch"]);
    const all = await client.json<AllowanceDto[]>("GET", "/api/allowances");
    expect(all.find((a) => a.id === coffee.id)?.archived).toBe(true);
  });

  it("keeps Lunch: editable, one use, never deleted", async () => {
    const client = await signUp();
    const [lunch] = await client.json<AllowanceDto[]>("GET", "/api/allowances");
    if (!lunch) throw new Error("no lunch");
    const changed = await client.json<AllowanceDto>("PATCH", `/api/allowances/${lunch.id}`, {
      minutes: 45,
      weekdays: [1, 2, 3, 4, 5],
    });
    expect(changed).toMatchObject({ minutes: 45, weekdays: [1, 2, 3, 4, 5] });
    const split = await client.error(
      "PATCH",
      `/api/allowances/${lunch.id}`,
      { usesPerDay: 2 },
      400,
    );
    expect(split.error.fields?.usesPerDay).toBeDefined();
    const del = await client.error("DELETE", `/api/allowances/${lunch.id}`, undefined, 409);
    expect(del.error.code).toBe("builtin");
  });

  it("validates input and scopes to the user", async () => {
    const a = await signUp();
    const b = await signUp();
    await a.error(
      "POST",
      "/api/allowances",
      { name: "", minutes: 0, usesPerDay: 1, weekdays: [] },
      400,
    );
    const [bTag] = await b.json<TagDto[]>("GET", "/api/tags");
    const bad = await a.error(
      "POST",
      "/api/allowances",
      { name: "Coffee", minutes: 10, usesPerDay: 1, weekdays: [1], tagId: bTag?.id },
      400,
    );
    expect(bad.error.fields?.tagId).toBeDefined();
    const [bLunch] = await b.json<AllowanceDto[]>("GET", "/api/allowances");
    await a.error("PATCH", `/api/allowances/${bLunch?.id}`, { minutes: 5 }, 404);
  });
});

describe("data export and delete", () => {
  it("exports JSON and CSV with the user's rows", async () => {
    setNow(new Date(ams(TUE, "09:00")).toISOString());
    const client = await signUp();
    await client.json("POST", "/api/punch", {
      clientId: crypto.randomUUID(),
      action: "clock_in",
      at: ams(TUE, "09:00"),
    });
    const res = await client.request("GET", "/api/data/export?format=json");
    expect(res.headers.get("Content-Disposition")).toContain("sandglass-2026-12-01.json");
    const data = (await res.json()) as DataExportDto;
    expect(data.app).toBe("sandglass");
    expect(data.tags.length).toBeGreaterThan(0);
    expect(data.workDays.map((d) => d.date)).toEqual([TUE]);
    expect(data.workDays[0]?.segments).toHaveLength(1);

    const csv = await client.request("GET", "/api/data/export?format=csv");
    expect(csv.headers.get("Content-Type")).toContain("text/csv");
    const lines = (await csv.text()).trim().split("\r\n");
    expect(lines[0]).toMatch(/^record,date,kind,start,end/);
    expect(lines[1]).toBe(
      "segment,2026-12-01,work,2026-12-01 09:00,,Europe/Amsterdam,,,,punch,false,,",
    );

    await client.error("GET", "/api/data/export?format=xml", undefined, 400);
  });

  it("deletes everything after confirmation; the next visit starts over", async () => {
    const client = await signUp();
    await client.json("POST", "/api/settings/onboarded");
    await client.json("POST", "/api/push/subscriptions", await fakeSubscription());
    await client.error("DELETE", "/api/data", {}, 400);
    await client.json("DELETE", "/api/data", { confirm: "delete" }, 204);
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.settings.onboardedAt).toBeNull();
    expect(me.allowances.map((a) => a.name)).toEqual(["Lunch"]);
    expect(await client.json<PushDeviceDto[]>("GET", "/api/push/subscriptions")).toEqual([]);
  });
});

describe("push devices", () => {
  it("subscribes (upsert by endpoint), lists, removes", async () => {
    const client = await signUp();
    const sub = await fakeSubscription("Chrome on Mac");
    const saved = await client.json<PushDeviceDto>("POST", "/api/push/subscriptions", sub);
    expect(saved.label).toBe("Chrome on Mac");
    await client.json("POST", "/api/push/subscriptions", { ...sub, label: "Renamed" });
    const list = await client.json<PushDeviceDto[]>("GET", "/api/push/subscriptions");
    expect(list.map((d) => d.label)).toEqual(["Renamed"]);
    await client.json("DELETE", "/api/push/subscriptions", { endpoint: sub.endpoint }, 204);
    expect(await client.json<PushDeviceDto[]>("GET", "/api/push/subscriptions")).toEqual([]);
  });

  it("refuses endpoints that aren't push services", async () => {
    const client = await signUp();
    const sub = await fakeSubscription();
    await client.error(
      "POST",
      "/api/push/subscriptions",
      { ...sub, endpoint: "https://evil.example/x" },
      400,
    );
  });

  it("moves a shared browser's endpoint to the account that subscribes last", async () => {
    const a = await signUp();
    const b = await signUp();
    const sub = await fakeSubscription();
    await a.json("POST", "/api/push/subscriptions", sub);
    await b.json("POST", "/api/push/subscriptions", sub);
    expect(await a.json<PushDeviceDto[]>("GET", "/api/push/subscriptions")).toEqual([]);
    expect(await b.json<PushDeviceDto[]>("GET", "/api/push/subscriptions")).toHaveLength(1);
  });

  it("sends a test reminder at most once a minute", async () => {
    const client = await signUp();
    await client.json("POST", "/api/push/subscriptions", await fakeSubscription());
    const push = stubPushService();
    expect(await client.json("POST", "/api/push/test")).toEqual({ sent: 1 });
    const again = await client.error("POST", "/api/push/test", undefined, 429);
    expect(again.error.code).toBe("rate_limited");
    expect(push.endpoints).toHaveLength(1);
  });
});
