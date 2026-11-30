import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  CoachMemoryDto,
  CoachNoteDto,
  CoachSentDto,
  CoachStateDto,
  ExperimentDto,
} from "../../src/shared/api";
import type { Usage } from "../../src/worker/coach/models";
import { MODELS } from "../../src/worker/coach/models";
import { COACH_PERSONA, TASK_EVENING } from "../../src/worker/coach/prompts";
import {
  type CoachModel,
  CoachProviderError,
  type GenerateRequest,
  type ProviderErrorKind,
  setCoachModelFactory,
} from "../../src/worker/coach/provider";
import { coachRuntime, MALFORMED_RETRY_LINE } from "../../src/worker/coach/service";
import {
  FIXTURE_1_EVENING,
  FIXTURE_2_MORNING,
  FIXTURE_3_EVENING,
  FIXTURE_4_CRISIS,
  FIXTURE_5_WEEKLY,
  MONTHLY_SAMPLE,
} from "../fixtures/coach";
import { resetNow, saveEntry, setNow, signUp, type TestClient, userIdOf } from "../helpers";

const API_KEY = "sk-ant-api03-test0123456789abcdefghij-LAST";
const USAGE: Usage = { inputTokens: 4000, outputTokens: 600, cachedInputTokens: 0 };

/** A scripted model: each call takes the next reply (data or an error kind). */
class FakeModel implements CoachModel {
  calls: GenerateRequest<unknown>[] = [];
  replies: (unknown | ProviderErrorKind)[] = [];
  keyCheck: ProviderErrorKind | null = null;
  keys: string[] = [];

  async generate<T>(req: GenerateRequest<T>) {
    this.calls.push(req as GenerateRequest<unknown>);
    const next = this.replies.shift();
    if (next === undefined) throw new Error("FakeModel: no reply scripted");
    if (typeof next === "string") throw new CoachProviderError(next as ProviderErrorKind);
    return { data: req.schema.parse(next), usage: USAGE, model: req.model };
  }

  async checkKey() {
    if (this.keyCheck) throw new CoachProviderError(this.keyCheck);
    return USAGE;
  }
}

let fake: FakeModel;
const realSleep = coachRuntime.sleep;
const sleeps: number[] = [];

beforeEach(() => {
  fake = new FakeModel();
  setCoachModelFactory((key) => {
    fake.keys.push(key);
    return fake;
  });
  sleeps.length = 0;
  coachRuntime.sleep = async (ms) => {
    sleeps.push(ms);
  };
  setNow("2026-11-10T18:00:00Z"); // Tuesday
});
afterEach(() => {
  setCoachModelFactory(null);
  coachRuntime.sleep = realSleep;
  resetNow();
});

const FIXTURE_1_ENTRY = {
  wentWell:
    "Shipped the export fix. Pairing with Dana on the flaky test was fast, we found it in 20 min.",
  didntGo:
    "Spent the whole afternoon in Slack answering questions, never got to the migration plan. Again felt busy but not productive.",
  doDifferently: "Protect focus time.",
};

async function withKey(): Promise<TestClient & { email: string }> {
  const c = await signUp();
  await c.json<CoachStateDto>("PUT", "/api/coach/key", { apiKey: API_KEY });
  return c;
}

const eveningNote = (c: TestClient, date = "2026-11-10", extra: Record<string, unknown> = {}) =>
  c.request("POST", "/api/coach/notes", {
    target: { kind: "entry", date, type: "evening" },
    ...extra,
  });

describe("coach key", () => {
  it("validates the key with the provider before storing it, and never returns it", async () => {
    const c = await signUp();
    await c.error("PUT", "/api/coach/key", { apiKey: "not-a-key" }, 400);

    fake.keyCheck = "invalid_key";
    const bad = await c.error("PUT", "/api/coach/key", { apiKey: API_KEY }, 422);
    expect(bad.error).toMatchObject({ code: "coach_error", coachError: "invalid_key" });
    expect((await c.json<CoachStateDto>("GET", "/api/coach")).configured).toBe(false);

    fake.keyCheck = null;
    const res = await c.request("PUT", "/api/coach/key", { apiKey: API_KEY });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain(API_KEY);
    expect(JSON.parse(text)).toMatchObject({
      configured: true,
      enabled: true,
      keyHint: "LAST",
      tier: "thorough",
    });
    expect(fake.keys).toEqual([API_KEY, API_KEY]);

    const stored = await env.DB.prepare(
      "select ciphertext, iv, key_version from coach_credentials",
    ).all();
    expect(JSON.stringify(stored.results)).not.toContain("sk-ant");

    const removed = await c.json<CoachStateDto>("DELETE", "/api/coach/key");
    expect(removed).toMatchObject({ configured: false, enabled: false, keyHint: null });
  });

  it("updates settings, refusing to enable without a key", async () => {
    const c = await signUp();
    const err = await c.error("PATCH", "/api/coach/settings", { enabled: true }, 409);
    expect(err.error.coachError).toBe("not_configured");
    const s = await c.json<CoachStateDto>("PATCH", "/api/coach/settings", {
      tier: "balanced",
      touchpoints: { morning: false },
      profile: "Backend engineer, payments team",
    });
    expect(s).toMatchObject({
      tier: "balanced",
      touchpoints: { morning: false, evening: true },
      profile: "Backend engineer, payments team",
    });
  });
});

describe("coach notes", () => {
  it("needs a key and the coach switched on", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    expect((await (await eveningNote(c)).json()) as object).toMatchObject({
      error: { coachError: "not_configured" },
    });
    await c.json("PUT", "/api/coach/key", { apiKey: API_KEY });
    await c.json("PATCH", "/api/coach/settings", { enabled: false });
    const res = await eveningNote(c);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { coachError: "disabled" } });
    expect(fake.calls).toHaveLength(0);
  });

  it("generates the evening note (fixture 1), stores what was sent, and dedupes", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    fake.replies.push(FIXTURE_1_EVENING);
    const res = await eveningNote(c);
    expect(res.status).toBe(200);
    const note = (await res.json()) as CoachNoteDto;
    expect(note).toMatchObject({
      target: { kind: "entry", date: "2026-11-10", type: "evening" },
      output: { touchpoint: "evening", data: FIXTURE_1_EVENING },
      model: MODELS.opus,
    });

    const [call] = fake.calls;
    expect(call?.system).toEqual([COACH_PERSONA, TASK_EVENING]);
    expect(call).toMatchObject({
      model: MODELS.opus,
      maxTokens: 1500,
      effort: "low",
      timeoutMs: 25000,
    });
    expect(call?.user).toContain("<today>2026-11-10 (Tuesday)</today>");
    expect(call?.user).toContain('<entry_today date="2026-11-10" type="evening">');
    expect(call?.user).toContain(
      "<do_differently_tomorrow>Protect focus time.</do_differently_tomorrow>",
    );
    expect(call?.user).toContain('<experiments active="0" max_active="2">\nnone\n</experiments>');
    expect(call?.user).toContain("<recent_entries>\nnone\n</recent_entries>");
    expect(call?.user).not.toContain(c.email);
    expect(call?.user.endsWith("Write the evening note for today's entry.")).toBe(true);

    const sent = await c.json<CoachSentDto>("GET", `/api/coach/notes/${note.id}/sent`);
    expect(sent).toEqual({
      noteId: note.id,
      model: MODELS.opus,
      sentText: call?.user,
      inputTokens: 4000,
      outputTokens: 600,
    });

    // A second request (double click, revisit) returns the stored note.
    const again = (await (await eveningNote(c)).json()) as CoachNoteDto;
    expect(again.id).toBe(note.id);
    expect(fake.calls).toHaveLength(1);
    expect(await c.json<CoachNoteDto[]>("GET", "/api/coach/notes?date=2026-11-10")).toHaveLength(1);

    // Usage meter: 4000 × $4 + 600 × $20 per MTok = $0.028 → 3 cents.
    const state = await c.json<CoachStateDto>("GET", "/api/coach");
    expect(state.usage).toEqual({
      month: "2026-11",
      calls: 1,
      estimatedCents: 3,
      ceilingCents: 300,
    });
  });

  it("regenerates only when the input changed, up to two refreshes", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    fake.replies.push(FIXTURE_1_EVENING, FIXTURE_1_EVENING, FIXTURE_1_EVENING);
    await eveningNote(c);
    // Same input + regenerate: stored note, no call.
    await eveningNote(c, "2026-11-10", { regenerate: true });
    expect(fake.calls).toHaveLength(1);
    for (const n of [1, 2]) {
      await saveEntry(c, "2026-11-10", "evening", {
        ...FIXTURE_1_ENTRY,
        doDifferently: `Protect focus time ${n}`,
      });
      expect((await eveningNote(c, "2026-11-10", { regenerate: true })).status).toBe(200);
    }
    expect(fake.calls).toHaveLength(3);
    await saveEntry(c, "2026-11-10", "evening", {
      ...FIXTURE_1_ENTRY,
      doDifferently: "third edit",
    });
    const res = await eveningNote(c, "2026-11-10", { regenerate: true });
    expect(res.status).toBe(429);
    expect(await c.json<CoachNoteDto[]>("GET", "/api/coach/notes?date=2026-11-10")).toHaveLength(3);
  });

  it("skips thin entries without calling, unless the safety backstop matches", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", { wentWell: "Fine day." });
    expect((await eveningNote(c)).status).toBe(204);
    expect(fake.calls).toHaveLength(0);

    await saveEntry(c, "2026-11-10", "evening", {
      wentWell: "Nothing.",
      didntGo: "I want to die.",
    });
    fake.replies.push(FIXTURE_4_CRISIS);
    const res = await eveningNote(c);
    expect(res.status).toBe(200);
    expect(((await res.json()) as CoachNoteDto).output.data.safety.level).toBe("crisis");
    // The strain counter records date and level only.
    const events = await env.DB.prepare("select date, level from safety_events").all();
    expect(events.results).toContainEqual({ date: "2026-11-10", level: "crisis" });
  });

  it("never sends private entries", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", { ...FIXTURE_1_ENTRY, private: true });
    const res = await eveningNote(c);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { coachError: "excluded" } });

    // Earlier private entries are left out of later context too.
    await saveEntry(c, "2026-11-09", "evening", { wentWell: "PRIVATE-DETAIL", private: true });
    await saveEntry(c, "2026-11-10", "evening", { ...FIXTURE_1_ENTRY, private: false });
    fake.replies.push(FIXTURE_1_EVENING);
    await eveningNote(c);
    expect(fake.calls[0]?.user).not.toContain("PRIVATE-DETAIL");
  });

  it("making an entry private deletes its notes", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    fake.replies.push(FIXTURE_1_EVENING);
    await eveningNote(c);
    await saveEntry(c, "2026-11-10", "evening", { ...FIXTURE_1_ENTRY, private: true });
    expect(await c.json("GET", "/api/coach/notes?date=2026-11-10")).toEqual([]);
  });

  it("picks the model from the tier", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    await saveEntry(c, "2026-11-10", "morning", {
      doDifferently: "Review Sam's PR first thing, before stand-up.",
    });
    await c.json("PATCH", "/api/coach/settings", { tier: "balanced" });
    fake.replies.push(FIXTURE_1_EVENING, FIXTURE_2_MORNING);
    await eveningNote(c);
    const morning = await c.json<CoachNoteDto>("POST", "/api/coach/notes", {
      target: { kind: "entry", date: "2026-11-10", type: "morning" },
    });
    expect(morning.output).toEqual({ touchpoint: "morning", data: FIXTURE_2_MORNING });
    expect(fake.calls.map((c) => c.model)).toEqual([MODELS.sonnet, MODELS.haiku]);
    expect(fake.calls[1]?.maxTokens).toBe(800);
  });

  it("validates targets", async () => {
    const c = await withKey();
    await c.error(
      "POST",
      "/api/coach/notes",
      { target: { kind: "entry", date: "2026-11-10", type: "evening" } },
      404,
    );
    await c.error(
      "POST",
      "/api/coach/notes",
      { target: { kind: "review", periodType: "week", periodKey: "2026-11" } },
      400,
    );
    await c.error("GET", "/api/coach/notes", undefined, 400);
    await c.error("GET", "/api/coach/notes?period=week:nope", undefined, 400);
  });

  it("keeps other users out", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    fake.replies.push(FIXTURE_1_EVENING);
    const note = (await (await eveningNote(c)).json()) as CoachNoteDto;
    const other = await signUp();
    await other.error("GET", `/api/coach/notes/${note.id}/sent`, undefined, 404);
    await other.error("DELETE", `/api/coach/notes/${note.id}`, undefined, 404);
    await other.error("POST", "/api/coach/experiments", { noteId: note.id }, 404);
    expect(await other.json("GET", "/api/coach/notes?date=2026-11-10")).toEqual([]);
  });
});

describe("coach failures (§7.5, §8)", () => {
  async function failing(...replies: (unknown | ProviderErrorKind)[]) {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    fake.replies.push(...replies);
    const res = await eveningNote(c);
    return {
      c,
      res,
      body: (await res.json()) as { error?: { coachError?: string; safetyBackstop?: boolean } },
    };
  }

  it.each([
    ["invalid_key", 422],
    ["no_access", 422],
    ["no_credit", 422],
    ["spend_cap", 422],
    ["bad_request", 502],
    ["timeout", 504],
    ["refused", 422],
  ] as const)("%s → %i, no retry", async (kind, status) => {
    const { res, body } = await failing(kind, FIXTURE_1_EVENING);
    expect(res.status).toBe(status);
    expect(body.error?.coachError).toBe(kind);
    expect(fake.calls).toHaveLength(1);
  });

  it("never stores a failed note, and the entry is untouched", async () => {
    const { c } = await failing("timeout");
    expect(await c.json("GET", "/api/coach/notes?date=2026-11-10")).toEqual([]);
    const day = await c.json<{ evening: { wentWell: string } }>("GET", "/api/days/2026-11-10");
    expect(day.evening.wentWell).toBe(FIXTURE_1_ENTRY.wentWell);
  });

  it("pauses on an invalid key and stops calling until the key is replaced", async () => {
    const { c } = await failing("invalid_key");
    expect((await c.json<CoachStateDto>("GET", "/api/coach")).pausedReason).toBe("invalid_key");
    const res = await eveningNote(c);
    expect(res.status).toBe(422);
    expect(fake.calls).toHaveLength(1);
    await c.json("PUT", "/api/coach/key", { apiKey: API_KEY });
    expect((await c.json<CoachStateDto>("GET", "/api/coach")).pausedReason).toBeNull();
  });

  it("retries provider_down once after 2 s", async () => {
    const { res } = await failing("provider_down", FIXTURE_1_EVENING);
    expect(res.status).toBe(200);
    expect(sleeps).toEqual([2000]);
    expect(fake.calls).toHaveLength(2);
    const twice = await failing("provider_down", "provider_down");
    expect(twice.res.status).toBe(503);
  });

  it("retries malformed output once with the shape reminder", async () => {
    const { c, res } = await failing("malformed", FIXTURE_1_EVENING);
    expect(res.status).toBe(200);
    expect(fake.calls[1]?.user.endsWith(MALFORMED_RETRY_LINE)).toBe(true);
    const note = (await c.json<CoachNoteDto[]>("GET", "/api/coach/notes?date=2026-11-10"))[0];
    const sent = await c.json<CoachSentDto>("GET", `/api/coach/notes/${note?.id}/sent`);
    expect(sent.sentText.endsWith(MALFORMED_RETRY_LINE)).toBe(true);
  });

  it("treats contact details in the output as malformed", async () => {
    const withPhone = { ...FIXTURE_1_EVENING, question: "Could you call 0800 123 4567?" };
    const { res } = await failing(withPhone, withPhone);
    expect(res.status).toBe(502);
    expect(fake.calls).toHaveLength(2);
  });

  it("retries a truncated reply with 1.5× max_tokens", async () => {
    await failing("truncated", FIXTURE_1_EVENING);
    expect(fake.calls.map((c) => c.maxTokens)).toEqual([1500, 2250]);
  });

  it("falls back down the tier when the model is missing", async () => {
    await failing("model_missing", FIXTURE_1_EVENING);
    expect(fake.calls.map((c) => c.model)).toEqual([MODELS.opus, MODELS.sonnet]);
  });

  it("flags the safety backstop when the coach can't answer a crisis entry", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", {
      wentWell: "Nothing.",
      didntGo: "Missed the deadline again. Everyone would be better off if I just wasn't around.",
    });
    fake.replies.push("refused");
    const res = await eveningNote(c);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: { coachError: "refused", safetyBackstop: true },
    });
  });

  it("stops at the monthly spending ceiling", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    await env.DB.prepare(
      "insert into coach_usage (user_id, month, calls, input_tokens, output_tokens, cost_micros) values (?, '2026-11', 50, 0, 0, 3000000)",
    )
      .bind(await userIdOf(c))
      .run();
    const res = await eveningNote(c);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { coachError: "ceiling_reached" } });
    expect(fake.calls).toHaveLength(0);
  });
});

describe("experiments", () => {
  it("accepts a proposal, caps active ones at two, and records check-ins", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    fake.replies.push(FIXTURE_1_EVENING);
    const note = (await (await eveningNote(c)).json()) as CoachNoteDto;

    const exp = await c.json<ExperimentDto>(
      "POST",
      "/api/coach/experiments",
      { noteId: note.id, title: "My focus hour" },
      201,
    );
    expect(exp).toMatchObject({
      title: "My focus hour",
      plan: FIXTURE_1_EVENING.experiment?.plan,
      status: "active",
      sourceNoteId: note.id,
      reviewAfterDays: 3,
      checkins: [],
    });
    await c.error("POST", "/api/coach/experiments", { noteId: note.id }, 409);

    // The next evening sees it as x1 and proposes a check-in.
    setNow("2026-11-11T18:00:00Z");
    await saveEntry(c, "2026-11-11", "evening", {
      ...FIXTURE_1_ENTRY,
      wentWell: `${FIXTURE_1_ENTRY.wentWell} Closed Slack after lunch.`,
    });
    fake.replies.push({
      ...FIXTURE_1_EVENING,
      experimentCheckins: [
        { experimentId: "x1", outcome: "did", evidence: "Closed Slack after lunch" },
      ],
    });
    const second = (await (await eveningNote(c, "2026-11-11")).json()) as CoachNoteDto;
    expect(fake.calls[1]?.user).toContain(
      '<experiment id="x1" status="active" started="2026-11-10">',
    );
    expect(second.experimentIds).toEqual({ x1: exp.id });
    const exp2 = await c.json<ExperimentDto>(
      "POST",
      "/api/coach/experiments",
      { noteId: second.id },
      201,
    );

    // Two active: a third is refused, and the coach is told.
    fake.replies.push(FIXTURE_1_EVENING);
    setNow("2026-11-12T18:00:00Z");
    await saveEntry(c, "2026-11-12", "evening", FIXTURE_1_ENTRY);
    const third = (await (await eveningNote(c, "2026-11-12")).json()) as CoachNoteDto;
    expect(third.output.touchpoint === "evening" && third.output.data.experiment).toBeNull();
    expect(fake.calls[2]?.user).toContain('<experiments active="2" max_active="2">');

    const checked = await c.json<ExperimentDto>(
      "POST",
      `/api/coach/experiments/${exp.id}/checkins`,
      {
        date: "2026-11-11",
        outcome: "did",
      },
    );
    expect(checked.checkins).toEqual([
      { date: "2026-11-11", outcome: "did", evidence: "Closed Slack after lunch" },
    ]);
    const corrected = await c.json<ExperimentDto>(
      "POST",
      `/api/coach/experiments/${exp.id}/checkins`,
      {
        date: "2026-11-11",
        outcome: "partly",
      },
    );
    expect(corrected.checkins).toHaveLength(1);
    expect(corrected.checkins[0]?.outcome).toBe("partly");

    const done = await c.json<ExperimentDto>("PATCH", `/api/coach/experiments/${exp.id}`, {
      status: "done",
    });
    expect(done).toMatchObject({ status: "done", closedAt: Date.parse("2026-11-12T18:00:00Z") });
    const list = await c.json<ExperimentDto[]>("GET", "/api/coach/experiments");
    expect(list.map((e) => e.id).sort()).toEqual([exp.id, exp2.id].sort());
    await c.error("PATCH", "/api/coach/experiments/nope", { status: "done" }, 404);
  });
});

describe("talk-to", () => {
  it("records suggestions, takes responses, and enforces the cooldown", async () => {
    const c = await withKey();
    setNow("2026-11-19T18:00:00Z");
    await saveEntry(c, "2026-11-19", "evening", {
      wentWell: "Finished the billing service refactor and wrote the rollout doc.",
      didntGo: "Still can't merge. Platform team hasn't reviewed the infra PR, fourth day waiting.",
      doDifferently: "Keep pinging I guess.",
    });
    fake.replies.push(FIXTURE_3_EVENING);
    const note = (await (await eveningNote(c, "2026-11-19")).json()) as CoachNoteDto;
    expect(note.output.touchpoint === "evening" && note.output.data.talkTo?.who).toBe("manager");

    expect(
      (await c.request("POST", `/api/coach/talk-to/${note.id}`, { response: "not_now" })).status,
    ).toBe(204);
    await c.error("POST", "/api/coach/talk-to/nope", { response: "helpful" }, 404);
    await c.error("POST", `/api/coach/talk-to/${note.id}`, { response: "maybe" }, 400);

    // Next day, same suggestion: dropped by the cooldown, and listed as recent.
    setNow("2026-11-20T18:00:00Z");
    await saveEntry(c, "2026-11-20", "evening", {
      wentWell: "Wrote tests for the billing refactor while waiting for the review.",
      didntGo: "Platform review still hasn't happened; the rollout date is at risk now.",
      doDifferently: "Ask in the platform channel again.",
    });
    fake.replies.push(FIXTURE_3_EVENING);
    const second = (await (await eveningNote(c, "2026-11-20")).json()) as CoachNoteDto;
    expect(second.output.touchpoint === "evening" && second.output.data.talkTo).toBeNull();
    expect(fake.calls[1]?.user).toContain("| manager | theme=platform_review_wait | response=none");
  });
});

describe("weekly and monthly syntheses, memory", () => {
  async function weekWithEntries() {
    setNow("2026-11-14T10:00:00Z"); // Saturday; W46 is open
    const c = await withKey();
    for (const date of ["2026-11-10", "2026-11-11", "2026-11-13"]) {
      await saveEntry(c, date, "evening", {
        ...FIXTURE_1_ENTRY,
        wentWell: `${FIXTURE_1_ENTRY.wentWell} (${date})`,
      });
    }
    return c;
  }
  const weekly = (c: TestClient, extra: Record<string, unknown> = {}) =>
    c.request("POST", "/api/coach/notes", {
      target: { kind: "review", periodType: "week", periodKey: "2026-W46" },
      ...extra,
    });

  it("writes the weekly synthesis, the theme ledger and the memory", async () => {
    const c = await weekWithEntries();
    fake.replies.push(FIXTURE_5_WEEKLY);
    const res = await weekly(c);
    expect(res.status).toBe(200);
    const note = (await res.json()) as CoachNoteDto;
    expect(note.target).toEqual({ kind: "review", periodType: "week", periodKey: "2026-W46" });
    if (note.output.touchpoint !== "weekly") throw new Error("expected weekly");
    // x1 wasn't in the request (no experiments), so its review is dropped.
    expect(note.output.data.experimentReviews).toEqual([]);
    expect(note.output.data.patterns).toEqual(FIXTURE_5_WEEKLY.patterns);
    expect(fake.calls[0]).toMatchObject({ maxTokens: 4000, effort: "medium", timeoutMs: 50000 });
    expect(fake.calls[0]?.user).toContain("<week>2026-W46: 2026-11-09 to 2026-11-15</week>");
    expect(fake.calls[0]?.user).toContain("<strain_days>0</strain_days>");

    const memory = await c.json<CoachMemoryDto>("GET", "/api/coach/memory");
    expect(memory.memories).toMatchObject([
      { kind: "weekly", periodKey: "2026-W46", stale: false, editedByUser: false },
    ]);
    expect(memory.themes.map((t) => [t.key, t.count]).sort()).toEqual([
      ["late_review_start", 2],
      ["protected_focus_hour", 2],
    ]);
    expect(
      await c.json<CoachNoteDto[]>("GET", "/api/coach/notes?period=week:2026-W46"),
    ).toHaveLength(1);

    // Edit, then deleting a covered entry marks the memory stale.
    const id = memory.memories[0]?.id;
    const edited = await c.json<CoachMemoryDto["memories"][number]>(
      "PATCH",
      `/api/coach/memory/${id}`,
      { text: "My own words" },
    );
    expect(edited).toMatchObject({ text: "My own words", editedByUser: true });
    await c.request("DELETE", "/api/days/2026-11-10/evening");
    expect((await c.json<CoachMemoryDto>("GET", "/api/coach/memory")).memories[0]?.stale).toBe(
      true,
    );
    expect((await c.request("DELETE", `/api/coach/memory/${id}`)).status).toBe(204);
    await c.error("DELETE", `/api/coach/memory/${id}`, undefined, 404);
  });

  it("needs three entries unless asked to draft anyway", async () => {
    setNow("2026-11-14T10:00:00Z");
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    expect((await weekly(c)).status).toBe(204);
    fake.replies.push(FIXTURE_5_WEEKLY);
    expect((await weekly(c, { regenerate: true })).status).toBe(200);
  });

  it("builds the monthly synthesis from weekly memories", async () => {
    const c = await weekWithEntries();
    fake.replies.push(FIXTURE_5_WEEKLY);
    await weekly(c);
    const monthly = () =>
      c.request("POST", "/api/coach/notes", {
        target: { kind: "review", periodType: "month", periodKey: "2026-11" },
      });
    // One weekly memory: too little for a month.
    expect((await monthly()).status).toBe(204);
    await env.DB.prepare(
      "insert into memories (id, user_id, kind, period_key, text, stale, edited_by_user, headline, updated_at) values (?, ?, 'weekly', '2026-W45', 'Week 45 memory', 0, 0, 'W45 headline', 0)",
    )
      .bind(crypto.randomUUID(), await userIdOf(c))
      .run();
    fake.replies.push(MONTHLY_SAMPLE);
    const res = await monthly();
    expect(res.status).toBe(200);
    const user = fake.calls[1]?.user ?? "";
    expect(user).toContain("<month>2026-11</month>");
    expect(user).toContain(
      '<week id="2026-W45">\n<headline>W45 headline</headline>\n<weekly_memory>Week 45 memory</weekly_memory>',
    );
    expect(user).not.toContain(FIXTURE_1_ENTRY.didntGo); // no raw daily entries
    expect(fake.calls[1]?.model).toBe(MODELS.opus);
    const memory = await c.json<CoachMemoryDto>("GET", "/api/coach/memory");
    expect(memory.memories.find((m) => m.kind === "monthly")?.text).toBe(MONTHLY_SAMPLE.memory);
  });
});

describe("deleting coach data", () => {
  it("deletes a note, then all AI data, keeping entries and accepted experiments", async () => {
    const c = await withKey();
    await saveEntry(c, "2026-11-10", "evening", FIXTURE_1_ENTRY);
    fake.replies.push(FIXTURE_1_EVENING);
    const note = (await (await eveningNote(c)).json()) as CoachNoteDto;
    const exp = await c.json<ExperimentDto>(
      "POST",
      "/api/coach/experiments",
      { noteId: note.id },
      201,
    );

    expect((await c.request("DELETE", `/api/coach/notes/${note.id}`)).status).toBe(204);
    await c.error("GET", `/api/coach/notes/${note.id}/sent`, undefined, 404);
    const kept = await c.json<ExperimentDto[]>("GET", "/api/coach/experiments");
    expect(kept).toMatchObject([{ id: exp.id, sourceNoteId: null }]);

    fake.replies.push(FIXTURE_1_EVENING);
    await eveningNote(c);
    expect((await c.request("DELETE", "/api/coach/data")).status).toBe(204);
    expect(await c.json("GET", "/api/coach/notes?date=2026-11-10")).toEqual([]);
    expect((await c.json<CoachStateDto>("GET", "/api/coach")).usage.calls).toBe(0);
    expect(await c.json<ExperimentDto[]>("GET", "/api/coach/experiments")).toHaveLength(1);
    expect(
      (await c.json<{ evening: unknown }>("GET", "/api/days/2026-11-10")).evening,
    ).not.toBeNull();
    expect((await c.json<CoachStateDto>("GET", "/api/coach")).configured).toBe(true);
  });
});
