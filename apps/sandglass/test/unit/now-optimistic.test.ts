import { describe, expect, it } from "vitest";
import type { WorkDayDto } from "../../src/shared/api/common";
import { toWorkDay } from "../../src/shared/api/convert";
import type { NowDto } from "../../src/shared/api/now";
import { computeDay, workDayWindow } from "../../src/shared/domain";
import { lunchAvailableOn } from "../../src/shared/now/model";
import {
  applyPunch,
  applyQueued,
  clientIdOfPending,
  isPendingGap,
  partitionByOwner,
  pendingId,
  punchBody,
  type QueuedPunch,
} from "../../src/shared/now/optimistic";
import { at, day, FRI, LUNCH, LUNCH_TAG, TUE, ZONE } from "./domain-fixtures";

/** A WorkDayDto for a fixture day with no rows yet. */
function emptyDto(date: string): WorkDayDto {
  const d = day(date);
  const window = workDayWindow(date, ZONE);
  return {
    date,
    exists: false,
    timeZone: ZONE,
    targetMinutes: d.targetMinutes,
    allowances: [...d.allowances],
    segments: [],
    absences: [],
    override: null,
    closedAt: null,
    shortfallTagId: null,
    shortfallNote: null,
    manual: false,
    edited: false,
    window,
    totals: computeDay(d, { now: window.start, dayEnd: window.end }),
    computedAt: window.start,
  };
}

let n = 0;
const p = (action: QueuedPunch["action"], time: string, extra: Partial<QueuedPunch> = {}) =>
  ({ clientId: `c${++n}`, action, at: at(TUE, time), ...extra }) as QueuedPunch;

const run = (dto: WorkDayDto, punches: QueuedPunch[]) => punches.reduce(applyPunch, dto);
const totalsOf = (dto: WorkDayDto, time: string) =>
  computeDay(toWorkDay(dto), { now: at(dto.date, time), dayEnd: dto.window.end });

describe("applyPunch", () => {
  it("follows a whole day like the server does", () => {
    const d = run(emptyDto(TUE), [
      p("clock_in", "09:00"),
      p("lunch", "12:00"),
      p("back", "12:20"),
      p("step_out", "15:00", { tagId: "tag-errand", note: "bank" }),
      p("back", "15:30"),
      p("done", "18:00"),
    ]);
    expect(d.exists).toBe(true);
    expect(d.segments).toHaveLength(3);
    expect(d.absences.map((a) => [a.kind, a.tagId, a.allowanceId])).toEqual([
      ["lunch", LUNCH_TAG, LUNCH.id],
      ["away", "tag-errand", null],
    ]);
    expect(d.absences[1]?.note).toBe("bank");
    expect(d.closedAt).toBe(at(TUE, "18:00"));
    const t = totalsOf(d, "18:30");
    expect(t.state).toBe("done");
    expect(t.creditedMs).toBe(8.5 * 3_600_000);
  });

  it("makes a second lunch unpaid", () => {
    const d = run(emptyDto(TUE), [
      p("clock_in", "09:00"),
      p("lunch", "12:00"),
      p("back", "12:10"),
      p("lunch", "13:00"),
    ]);
    expect(d.absences.map((a) => a.allowanceId)).toEqual([LUNCH.id, null]);
    expect(lunchAvailableOn(d)).toBe(false);
  });

  it("has no paid lunch on Friday", () => {
    const fri = emptyDto(FRI);
    expect(lunchAvailableOn(fri)).toBe(false);
    const d = applyPunch(applyPunch(fri, { ...p("clock_in", "09:00"), at: at(FRI, "09:00") }), {
      ...p("lunch", "11:00"),
      at: at(FRI, "11:00"),
    });
    expect(d.absences[0]?.allowanceId).toBeNull();
  });

  it("records the gap when clocking in after Done", () => {
    const d = run(emptyDto(TUE), [p("clock_in", "09:00"), p("done", "17:00")]);
    const again = p("clock_in", "19:00");
    const after = applyPunch(d, again);
    expect(after.closedAt).toBeNull();
    const gap = after.absences.find((a) => a.kind === "gap");
    expect(gap).toMatchObject({ start: at(TUE, "17:00"), end: at(TUE, "19:00"), tagId: null });
    expect(gap?.id).toBe(`${pendingId(again.clientId)}:gap`);
    expect(isPendingGap(gap?.id ?? "")).toBe(true);
    expect(clientIdOfPending(gap?.id ?? "")).toBe(again.clientId);
  });

  it("ends the day at the step-out when Done is pressed while away", () => {
    const d = run(emptyDto(TUE), [
      p("clock_in", "09:00"),
      p("step_out", "16:00", { tagId: "tag-errand" }),
      p("done", "16:30"),
    ]);
    expect(d.absences).toEqual([]);
    expect(d.closedAt).toBe(at(TUE, "16:00"));
    expect(d.shortfallTagId).toBe("tag-errand");
  });

  it("ignores punches that don't fit the state", () => {
    const empty = emptyDto(TUE);
    expect(applyPunch(empty, p("lunch", "12:00"))).toBe(empty);
    expect(applyPunch(empty, p("done", "12:00"))).toBe(empty);
    const working = applyPunch(empty, p("clock_in", "09:00"));
    expect(applyPunch(working, p("clock_in", "10:00"))).toBe(working);
    expect(applyPunch(working, p("step_out", "08:00"))).toBe(working);
  });

  it("marks backdated clock-ins as edited", () => {
    const d = applyPunch(emptyDto(TUE), p("clock_in", "09:00", { backdated: true }));
    expect(d.segments[0]).toMatchObject({ source: "backdated", edited: true });
  });
});

describe("applyQueued", () => {
  it("applies queued punches to their day in time order and updates lunch", () => {
    const tue = emptyDto(TUE);
    const now: NowDto = {
      today: TUE,
      week: [tue],
      reviews: [],
      lunch: {
        applies: true,
        available: true,
        allowanceId: LUNCH.id,
        minutes: 30,
        tagId: LUNCH_TAG,
      },
      serverNow: at(TUE, "08:00"),
    };
    const settings = { timeZone: ZONE, rolloverHour: 4 };
    expect(applyQueued(now, [], settings)).toBe(now);
    const view = applyQueued(now, [p("lunch", "12:00"), p("clock_in", "09:00")], settings);
    const today = view.week[0];
    expect(today?.segments[0]?.end).toBe(at(TUE, "12:00"));
    expect(today?.absences[0]?.kind).toBe("lunch");
    expect(view.lunch.available).toBe(false);
  });
});

describe("outbox ownership", () => {
  const owned = (clientId: string, userId: string) => ({
    clientId,
    action: "clock_in" as const,
    at: 1,
    note: "x",
    userId,
    queuedAt: 5,
  });

  it("sends the owner with each punch and nothing else of the stored record", () => {
    expect(punchBody(owned("c1", "user-a"))).toEqual({
      clientId: "c1",
      action: "clock_in",
      at: 1,
      note: "x",
      expectUserId: "user-a",
    });
  });

  it("splits one account's queued punches from everyone else's", () => {
    const items = [owned("a1", "user-a"), owned("b1", "user-b"), owned("a2", "user-a")];
    const { own, others } = partitionByOwner(items, "user-a");
    expect(own.map((p) => p.clientId)).toEqual(["a1", "a2"]);
    expect(others.map((p) => p.clientId)).toEqual(["b1"]);
  });
});
