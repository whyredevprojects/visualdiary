import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { AbsenceDto, TagDto, WorkDayDto } from "../../src/shared/api/common";
import type { NowDto, PunchResultDto } from "../../src/shared/api/now";
import type { PunchInput } from "../../src/shared/schemas/now";
import { createDatabase } from "../../src/worker/db/client";
import { punchLog } from "../../src/worker/db/schema";
import { resetNow, setNow, signUp, type TestClient, userIdOf } from "../helpers";

afterEach(resetNow);

const H = 3_600_000;
const M = 60_000;

/** Wall-clock instants in Amsterdam in Dec 2026 (CET, UTC+1). */
const ams = (date: string, time: string) => Date.parse(`${date}T${time}:00+01:00`);
/** Moves the server clock to `date` `time` in Amsterdam. */
const clock = (date: string, time: string) => setNow(new Date(ams(date, time)).toISOString());

const WED = "2026-12-02";
const TUE = "2026-12-01";
const FRI = "2026-12-04";

function punch(
  client: TestClient,
  action: PunchInput["action"],
  at: number,
  extra: Partial<PunchInput> = {},
): Promise<PunchResultDto> {
  return client.json<PunchResultDto>("POST", "/api/punch", {
    clientId: crypto.randomUUID(),
    action,
    at,
    ...extra,
  });
}

const todayOf = (now: NowDto): WorkDayDto => {
  const day = now.week.find((d) => d.date === now.today);
  if (!day) throw new Error("today missing");
  return day;
};

describe("GET /now", () => {
  it("returns today, the week and lunch availability", async () => {
    clock(WED, "08:00");
    const client = await signUp();
    const now = await client.json<NowDto>("GET", "/api/now");
    expect(now.today).toBe(WED);
    expect(now.week.map((d) => d.date)).toEqual([
      "2026-11-30",
      TUE,
      WED,
      "2026-12-03",
      FRI,
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(now.reviews).toEqual([]);
    expect(now.lunch).toMatchObject({ applies: true, available: true, minutes: 30 });
    expect(todayOf(now).totals.state).toBe("not_started");
  });

  it("starts the week on Sunday when the setting says so", async () => {
    clock(WED, "08:00");
    const client = await signUp();
    await client.json("PATCH", "/api/settings", { weekStartsOn: 7 });
    const now = await client.json<NowDto>("GET", "/api/now");
    expect(now.week[0]?.date).toBe("2026-11-29");
  });

  it("has no paid lunch on Friday", async () => {
    clock(FRI, "10:00");
    const client = await signUp();
    const now = await client.json<NowDto>("GET", "/api/now");
    expect(now.lunch).toMatchObject({ applies: false, available: false });
  });
});

describe("POST /punch", () => {
  it("clocks in and is idempotent by client id", async () => {
    clock(WED, "09:02");
    const client = await signUp();
    const body = { clientId: crypto.randomUUID(), action: "clock_in", at: ams(WED, "09:02") };
    const first = await client.json<PunchResultDto>("POST", "/api/punch", body);
    expect(first.replayed).toBe(false);
    expect(first.date).toBe(WED);
    const today = todayOf(first.now);
    expect(today.totals.state).toBe("working");
    expect(today.segments).toHaveLength(1);
    expect(today.segments[0]).toMatchObject({ source: "punch", edited: false, end: null });

    const again = await client.json<PunchResultDto>("POST", "/api/punch", body);
    expect(again.replayed).toBe(true);
    expect(todayOf(again.now).segments).toHaveLength(1);
  });

  it("runs a whole day: lunch, step out, back, done", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    const tags = await client.json<TagDto[]>("GET", "/api/tags");
    const lunchTag = tags.find((t) => t.builtin === "lunch");
    const errand = tags.find((t) => t.name === "Errand");

    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "12:30");
    const lunch = await punch(client, "lunch", ams(WED, "12:30"));
    expect(lunch.notices).toEqual([]);
    let today = todayOf(lunch.now);
    expect(today.totals.state).toBe("lunch");
    const lunchAbs = today.absences[0];
    expect(lunchAbs).toMatchObject({ kind: "lunch", tagId: lunchTag?.id });
    expect(lunchAbs?.allowanceId).toBe(lunch.now.lunch.allowanceId);
    expect(lunch.now.lunch.available).toBe(false);

    clock(WED, "12:50");
    await punch(client, "back", ams(WED, "12:50"));
    clock(WED, "15:00");
    const out = await punch(client, "step_out", ams(WED, "15:00"));
    expect(out.absenceId).not.toBeNull();
    expect(todayOf(out.now).totals.state).toBe("away");

    // The step-out sheet tags it afterwards.
    const tagged = await client.json<AbsenceDto>("PATCH", `/api/now/absences/${out.absenceId}`, {
      tagId: errand?.id,
      note: "post office",
    });
    expect(tagged).toMatchObject({ tagId: errand?.id, note: "post office", end: null });

    clock(WED, "15:30");
    await punch(client, "back", ams(WED, "15:30"));
    clock(WED, "18:00");
    const done = await punch(client, "done", ams(WED, "18:00"));
    today = todayOf(done.now);
    expect(today.totals.state).toBe("done");
    expect(today.closedAt).toBe(ams(WED, "18:00"));
    // 9:00 at work minus 30 min away, with a 20-minute lunch credited.
    expect(today.totals.creditedMs).toBe(8 * H + 30 * M);
    expect(today.totals.lostByTag).toEqual({ [errand?.id ?? ""]: 30 * M });
    expect(today.totals.shortfallMs).toBe(30 * M);
  });

  it("makes a second lunch unpaid", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "12:00");
    await punch(client, "lunch", ams(WED, "12:00"));
    clock(WED, "12:10");
    await punch(client, "back", ams(WED, "12:10"));
    clock(WED, "13:00");
    const second = await punch(client, "lunch", ams(WED, "13:00"));
    expect(second.notices).toContainEqual({ kind: "lunch_unpaid" });
    const abs = todayOf(second.now).absences.find((a) => a.start === ams(WED, "13:00"));
    expect(abs).toMatchObject({ kind: "lunch", allowanceId: null });
  });

  it("takes an unpaid lunch on Friday", async () => {
    clock(FRI, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(FRI, "09:00"));
    clock(FRI, "11:00");
    const lunch = await punch(client, "lunch", ams(FRI, "11:00"));
    expect(lunch.notices).toContainEqual({ kind: "lunch_unpaid" });
    expect(todayOf(lunch.now).absences[0]?.allowanceId).toBeNull();
  });

  it("turns the gap after Done into an absence when clocking in again", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "17:00");
    await punch(client, "done", ams(WED, "17:00"));
    clock(WED, "19:00");
    const again = await punch(client, "back", ams(WED, "19:00"));
    const today = todayOf(again.now);
    expect(today.closedAt).toBeNull();
    expect(today.totals.state).toBe("working");
    const gap = today.absences.find((a) => a.kind === "gap");
    expect(gap).toMatchObject({ start: ams(WED, "17:00"), end: ams(WED, "19:00"), tagId: null });
    expect(again.notices).toContainEqual({ kind: "gap_created", absenceId: gap?.id });
    expect(again.absenceId).toBe(gap?.id);
  });

  it("ends the day at the step-out when Done is pressed while away", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    const errand = (await client.json<TagDto[]>("GET", "/api/tags")).find(
      (t) => t.name === "Errand",
    );
    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "16:00");
    await punch(client, "step_out", ams(WED, "16:00"), { tagId: errand?.id });
    clock(WED, "16:30");
    const done = await punch(client, "done", ams(WED, "16:30"));
    const today = todayOf(done.now);
    expect(today.absences).toEqual([]);
    expect(today.closedAt).toBe(ams(WED, "16:00"));
    expect(today.shortfallTagId).toBe(errand?.id);
    expect(today.totals.shortfallMs).toBe(2 * H);
  });

  it("marks late and backdated punches as edited", async () => {
    clock(WED, "09:30");
    const client = await signUp();
    const late = await punch(client, "clock_in", ams(WED, "09:15"));
    expect(late.notices).toContainEqual({ kind: "edited" });
    expect(todayOf(late.now).segments[0]).toMatchObject({ source: "late", edited: true });

    const other = await signUp();
    const backdated = await punch(other, "clock_in", ams(WED, "09:00"), { backdated: true });
    expect(todayOf(backdated.now).segments[0]).toMatchObject({
      source: "backdated",
      edited: true,
      originalStart: ams(WED, "09:30"),
    });
  });

  it("keeps a late punch's times as originals through the first hand edit", async () => {
    clock(TUE, "09:15");
    const client = await signUp();
    const late = await punch(client, "clock_in", ams(TUE, "09:00"));
    const segId = todayOf(late.now).segments[0]?.id;
    if (!segId) throw new Error("no segment");
    clock(TUE, "18:00");
    await punch(client, "done", ams(TUE, "18:00"));
    clock(WED, "10:00");
    const edited = await client.json<WorkDayDto>("PATCH", `/api/days/${TUE}/segments/${segId}`, {
      end: ams(TUE, "17:00"),
    });
    expect(edited.segments[0]).toMatchObject({
      source: "edit",
      end: ams(TUE, "17:00"),
      originalStart: ams(TUE, "09:00"),
      originalEnd: ams(TUE, "18:00"),
    });
  });

  it("refuses a queued punch replayed under another account's session", async () => {
    clock(WED, "09:00");
    const owner = await signUp();
    const ownerId = await userIdOf(owner);
    const other = await signUp();
    const refused = await other.error(
      "POST",
      "/api/punch",
      {
        clientId: crypto.randomUUID(),
        action: "clock_in",
        at: ams(WED, "09:00"),
        expectUserId: ownerId,
      },
      409,
    );
    expect(refused.error.code).toBe("wrong_user");
    const now = await other.json<NowDto>("GET", "/api/now");
    expect(todayOf(now).segments).toEqual([]);
    // The owner's own session still takes it.
    const applied = await punch(owner, "clock_in", ams(WED, "09:00"), { expectUserId: ownerId });
    expect(todayOf(applied.now).segments).toHaveLength(1);
  });

  it("refuses future times, overlaps and punches that don't fit the state", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    const future = await client.error(
      "POST",
      "/api/punch",
      { clientId: crypto.randomUUID(), action: "clock_in", at: ams(WED, "09:05") },
      400,
    );
    expect(future.error.fields).toEqual({ at: "future" });
    await client.error(
      "POST",
      "/api/punch",
      { clientId: crypto.randomUUID(), action: "done", at: ams(WED, "09:00") },
      409,
    );
    await punch(client, "clock_in", ams(WED, "09:00"));
    await client.error(
      "POST",
      "/api/punch",
      { clientId: crypto.randomUUID(), action: "clock_in", at: ams(WED, "09:00") },
      409,
    );
    clock(WED, "12:00");
    const before = await client.error(
      "POST",
      "/api/punch",
      { clientId: crypto.randomUUID(), action: "lunch", at: ams(WED, "08:00") },
      400,
    );
    expect(before.error.fields).toEqual({ at: "end_before_start" });
    await punch(client, "done", ams(WED, "12:00"));
    const overlap = await client.error(
      "POST",
      "/api/punch",
      { clientId: crypto.randomUUID(), action: "clock_in", at: ams(WED, "11:00"), backdated: true },
      400,
    );
    expect(overlap.error.fields).toEqual({ at: "overlap" });
  });

  it("validates the body and the tag", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    await client.error(
      "POST",
      "/api/punch",
      { clientId: "nope", action: "clock_in", at: ams(WED, "09:00") },
      400,
    );
    await client.error(
      "POST",
      "/api/punch",
      { clientId: crypto.randomUUID(), action: "nap", at: ams(WED, "09:00") },
      400,
    );
    await punch(client, "clock_in", ams(WED, "09:00"));
    await client.error(
      "POST",
      "/api/punch",
      { clientId: crypto.randomUUID(), action: "step_out", at: ams(WED, "09:00"), tagId: "x" },
      400,
    );
  });

  it("files work until 01:30 under the previous day", async () => {
    clock(TUE, "20:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(TUE, "20:00"));
    // 01:30 on the 2nd is still Tuesday's work day.
    clock(WED, "01:30");
    const done = await punch(client, "done", Date.parse("2026-12-02T01:30:00+01:00"));
    expect(done.date).toBe(TUE);
  });
});

describe("POST /punch/undo", () => {
  it("reverses a clock-in and a lunch", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    const clockIn = await punch(client, "clock_in", ams(WED, "09:00"));
    const undone = await client.json<PunchResultDto>("POST", "/api/punch/undo", {
      clientId: clockIn.clientId,
    });
    expect(undone.undone).toBe(true);
    expect(todayOf(undone.now).segments).toEqual([]);
    // Undoing twice is harmless.
    const twice = await client.json<PunchResultDto>("POST", "/api/punch/undo", {
      clientId: clockIn.clientId,
    });
    expect(twice.undone).toBe(true);

    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "12:00");
    const lunch = await punch(client, "lunch", ams(WED, "12:00"));
    const back = await client.json<PunchResultDto>("POST", "/api/punch/undo", {
      clientId: lunch.clientId,
    });
    const today = todayOf(back.now);
    expect(today.totals.state).toBe("working");
    expect(today.absences).toEqual([]);
    expect(today.segments[0]?.end).toBeNull();
    expect(back.now.lunch.available).toBe(true);
  });

  it("restores the day after undoing Done and a re-clock-in", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "17:00");
    await punch(client, "done", ams(WED, "17:00"));
    clock(WED, "18:00");
    const again = await punch(client, "clock_in", ams(WED, "18:00"));
    const undone = await client.json<PunchResultDto>("POST", "/api/punch/undo", {
      clientId: again.clientId,
    });
    const today = todayOf(undone.now);
    expect(today.closedAt).toBe(ams(WED, "17:00"));
    expect(today.absences).toEqual([]);
    expect(today.segments).toHaveLength(1);
  });

  it("brings back an absence dropped by Done", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "16:00");
    await punch(client, "step_out", ams(WED, "16:00"));
    const done = await punch(client, "done", ams(WED, "16:00"));
    const undone = await client.json<PunchResultDto>("POST", "/api/punch/undo", {
      clientId: done.clientId,
    });
    const today = todayOf(undone.now);
    expect(today.totals.state).toBe("away");
    expect(today.closedAt).toBeNull();
  });

  it("refuses once the window has passed or a later punch exists", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    const first = await punch(client, "clock_in", ams(WED, "09:00"));
    const lunch = await punch(client, "lunch", ams(WED, "09:00") + 5_000);
    await client.error("POST", "/api/punch/undo", { clientId: first.clientId }, 409);
    clock(WED, "09:01");
    await client.error("POST", "/api/punch/undo", { clientId: lunch.clientId }, 409);
    await client.error("POST", "/api/punch/undo", { clientId: crypto.randomUUID() }, 404);
  });

  it("records the undo in punch_log", async () => {
    clock(WED, "09:00");
    const client = await signUp();
    const p = await punch(client, "clock_in", ams(WED, "09:00"));
    await client.json("POST", "/api/punch/undo", { clientId: p.clientId });
    const userId = await userIdOf(client);
    const row = await createDatabase(env.DB)
      .select()
      .from(punchLog)
      .where(and(eq(punchLog.userId, userId), eq(punchLog.clientId, p.clientId)))
      .get();
    expect(row?.undoneAt).not.toBeNull();
    expect(row?.action).toBe("clock_in");
  });
});

describe("needs review", () => {
  it("lists a forgotten clock-out and resolves it", async () => {
    clock(TUE, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(TUE, "09:00"));
    clock(WED, "08:30");
    const now = await client.json<NowDto>("GET", "/api/now");
    expect(now.reviews).toHaveLength(1);
    const review = now.reviews[0];
    expect(review?.day.date).toBe(TUE);
    expect(review?.day.totals.needsReview).toBe(true);
    expect(review?.options.map((o) => o.kind)).toContain("zero");
    expect(review?.options.find((o) => o.kind === "zero")?.at).toBe(ams(TUE, "18:00"));

    const resolved = await client.json<PunchResultDto>("POST", "/api/punch/resolve-review", {
      clientId: crypto.randomUUID(),
      date: TUE,
      end: ams(TUE, "17:45"),
    });
    expect(resolved.now.reviews).toEqual([]);
    const tue = resolved.now.week.find((d) => d.date === TUE);
    expect(tue?.segments[0]).toMatchObject({
      end: ams(TUE, "17:45"),
      source: "review",
      edited: true,
    });
    expect(tue?.closedAt).toBe(ams(TUE, "17:45"));
    expect(tue?.totals.needsReview).toBe(false);
  });

  it("refuses an end in the future or before the start", async () => {
    clock(TUE, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(TUE, "09:00"));
    clock(WED, "08:30");
    const bad = await client.error(
      "POST",
      "/api/punch/resolve-review",
      { clientId: crypto.randomUUID(), date: TUE, end: ams(TUE, "08:00") },
      400,
    );
    expect(bad.error.fields).toEqual({ end: "end_before_start" });
    await client.error(
      "POST",
      "/api/punch/resolve-review",
      { clientId: crypto.randomUUID(), date: WED, end: ams(WED, "08:00") },
      409,
    );
  });

  it("refuses an end past the day's rollover", async () => {
    clock(TUE, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(TUE, "09:00"));
    clock(WED, "09:00");
    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "12:00");
    const bad = await client.error(
      "POST",
      "/api/punch/resolve-review",
      { clientId: crypto.randomUUID(), date: TUE, end: ams(WED, "11:00") },
      400,
    );
    expect(bad.error.fields?.end).toBeDefined();
  });

  it("closes yesterday at zero when clocking in today, and says so", async () => {
    clock(TUE, "09:00");
    const client = await signUp();
    await punch(client, "clock_in", ams(TUE, "09:00"));
    clock(WED, "09:00");
    const today = await punch(client, "clock_in", ams(WED, "09:00"));
    expect(today.notices).toContainEqual({
      kind: "review_closed",
      date: TUE,
      at: ams(TUE, "18:00"),
    });
    const tue = today.now.week.find((d) => d.date === TUE);
    expect(tue?.segments[0]).toMatchObject({
      end: ams(TUE, "18:00"),
      source: "review",
      needsReview: true,
    });
    expect(todayOf(today.now).totals.state).toBe("working");
    // Tuesday still asks for its real end until it's confirmed.
    expect(tue?.totals.needsReview).toBe(true);
    expect(today.now.reviews.map((r) => r.day.date)).toEqual([TUE]);

    clock(WED, "09:05");
    const resolved = await client.json<PunchResultDto>("POST", "/api/punch/resolve-review", {
      clientId: crypto.randomUUID(),
      date: TUE,
      end: ams(TUE, "17:30"),
    });
    expect(resolved.now.reviews).toEqual([]);
    const fixed = resolved.now.week.find((d) => d.date === TUE);
    expect(fixed?.segments[0]).toMatchObject({ end: ams(TUE, "17:30"), needsReview: false });
    expect(fixed?.closedAt).toBe(ams(TUE, "17:30"));
    expect(fixed?.totals.needsReview).toBe(false);
  });

  it("drops an absence left open overnight and moves its tag to the shortfall", async () => {
    clock(TUE, "09:00");
    const client = await signUp();
    const errand = (await client.json<TagDto[]>("GET", "/api/tags")).find(
      (t) => t.name === "Errand",
    );
    await punch(client, "clock_in", ams(TUE, "09:00"));
    clock(TUE, "16:00");
    await punch(client, "step_out", ams(TUE, "16:00"), { tagId: errand?.id });
    clock(WED, "09:00");
    await punch(client, "clock_in", ams(WED, "09:00"));
    clock(WED, "11:00");
    const out = await punch(client, "step_out", ams(WED, "11:00"));
    const tue = out.now.week.find((d) => d.date === TUE);
    expect(tue?.absences).toEqual([]);
    expect(tue?.shortfallTagId).toBe(errand?.id);
    expect(todayOf(out.now).totals.state).toBe("away");
  });
});

describe("tags and notes", () => {
  it("sets the shortfall reason and scopes absences to their owner", async () => {
    clock(WED, "09:00");
    const a = await signUp();
    const b = await signUp();
    const appointment = (await a.json<TagDto[]>("GET", "/api/tags")).find(
      (t) => t.name === "Appointment",
    );
    await punch(a, "clock_in", ams(WED, "09:00"));
    clock(WED, "15:00");
    const out = await punch(a, "step_out", ams(WED, "15:00"));
    await b.error("PATCH", `/api/now/absences/${out.absenceId}`, { note: "mine" }, 404);
    // Someone else's tag is unknown here.
    const bTag = (await b.json<TagDto[]>("GET", "/api/tags"))[1];
    await a.error("PATCH", `/api/now/absences/${out.absenceId}`, { tagId: bTag?.id }, 400);

    await punch(a, "back", ams(WED, "15:00") + M);
    clock(WED, "15:30");
    await punch(a, "done", ams(WED, "15:30"));
    const day = await a.json<WorkDayDto>("PATCH", `/api/now/days/${WED}/shortfall`, {
      tagId: appointment?.id,
      note: "dentist",
    });
    expect(day.shortfallTagId).toBe(appointment?.id);
    expect(day.shortfallNote).toBe("dentist");
    expect(day.totals.shortfallTagId).toBe(appointment?.id);
    await a.error("PATCH", "/api/now/days/2026-12-09/shortfall", { note: "x" }, 404);
  });
});
