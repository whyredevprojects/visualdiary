import { describe, expect, it } from "vitest";
import {
  availableAllowance,
  computeDay,
  emptyWorkDay,
  lunchAllowanceOf,
  UNTAGGED,
  workDateOf,
  workDayWindow,
} from "../../src/shared/domain";
import {
  absence,
  at,
  compute,
  day,
  ERRAND_TAG,
  FRI,
  H,
  LUNCH,
  LUNCH_TAG,
  lunch,
  MON,
  pto,
  SAT,
  seg,
  ZONE,
} from "./domain-fixtures";

describe("work-day resolution", () => {
  it("rolls the work day over at 04:00 local, not midnight", () => {
    expect(workDateOf(at(MON, "23:59"), ZONE)).toBe(MON);
    expect(workDateOf(at(MON, "01:30"), ZONE)).toBe(MON);
    expect(workDateOf(at(MON, "03:59"), ZONE)).toBe(MON);
    expect(workDateOf(at("2026-12-01", "04:00"), ZONE)).toBe("2026-12-01");
  });

  it("uses the zone of the punch", () => {
    // 23:30 UTC on Monday is already Tuesday 08:30 in Tokyo.
    const t = Date.parse("2026-11-30T23:30:00Z");
    expect(workDateOf(t, "Asia/Tokyo")).toBe("2026-12-01");
    expect(workDateOf(t, "America/New_York")).toBe(MON);
  });

  it("windows a day from 04:00 to the next day's 04:00, 23 or 25 hours across DST", () => {
    const w = workDayWindow(MON, ZONE);
    expect(w.end - w.start).toBe(H(24));
    const spring = workDayWindow("2026-03-28", ZONE);
    expect(spring.end - spring.start).toBe(H(23));
    const fall = workDayWindow("2026-10-24", ZONE);
    expect(fall.end - fall.start).toBe(H(25));
  });
});

describe("computeDay: a normal Monday", () => {
  const d = day(MON, {
    segments: [seg(MON, "09:00", "12:30"), seg(MON, "13:00", "17:30")],
    absences: [lunch(MON, "12:30", "13:00")],
  });

  it("credits work plus covered lunch", () => {
    const t = compute(d, at(MON, "17:30"));
    expect(t.targetMs).toBe(H(9));
    expect(t.workedMs).toBe(H(8));
    expect(t.allowanceMs).toBe(H(0, 30));
    expect(t.creditedMs).toBe(H(8, 30));
    expect(t.remainingMs).toBe(H(0, 30));
    expect(t.overtimeMs).toBe(0);
    expect(t.lostMs).toBe(0);
    expect(t.exportMs).toBe(H(8, 30));
    expect(t.firstIn).toBe(at(MON, "09:00"));
    expect(t.lastOut).toBe(at(MON, "17:30"));
  });

  it("is not short until it is closed, then the remainder is the shortfall", () => {
    const working = day(MON, {
      segments: [seg(MON, "09:00", "12:30"), seg(MON, "13:00", null)],
      absences: [lunch(MON, "12:30", "13:00")],
    });
    const open = compute(working, at(MON, "17:30"));
    expect(open.remainingMs).toBe(H(0, 30));
    expect(open.closed).toBe(false);
    expect(open.shortfallMs).toBe(0);
    const done = compute(
      { ...d, closedAt: at(MON, "17:30"), shortfallTagId: ERRAND_TAG },
      at(MON, "18:00"),
    );
    expect(done.state).toBe("done");
    expect(done.closed).toBe(true);
    expect(done.shortfallMs).toBe(H(0, 30));
    expect(done.shortfallTagId).toBe(ERRAND_TAG);
    expect(done.balanceMs).toBe(-H(0, 30));
  });

  it("finds when the countdown hit zero, counting lunch as credited", () => {
    const full = day(MON, {
      segments: [seg(MON, "09:00", "12:30"), seg(MON, "13:00", "19:00")],
      absences: [lunch(MON, "12:30", "13:00")],
    });
    const t = compute(full, at(MON, "19:00"));
    expect(t.zeroAt).toBe(at(MON, "18:00"));
    expect(t.overtimeMs).toBe(H(1));
    expect(t.remainingMs).toBe(0);
  });
});

describe("computeDay: lunch allowance", () => {
  it("covers a short lunch exactly: nothing lost, nothing gained", () => {
    const t = compute(
      day(MON, {
        segments: [seg(MON, "09:00", "12:00"), seg(MON, "12:20", "18:00")],
        absences: [lunch(MON, "12:00", "12:20")],
      }),
      at(MON, "18:00"),
    );
    expect(t.allowanceMs).toBe(H(0, 20));
    expect(t.lostMs).toBe(0);
    expect(t.creditedMs).toBe(H(9));
  });

  it("loses the overrun of a long lunch to the Lunch tag", () => {
    const t = compute(
      day(MON, {
        segments: [seg(MON, "09:00", "12:00"), seg(MON, "12:45", "18:00")],
        absences: [lunch(MON, "12:00", "12:45")],
      }),
      at(MON, "18:00"),
    );
    expect(t.allowanceMs).toBe(H(0, 30));
    expect(t.lostMs).toBe(H(0, 15));
    expect(t.lostByTag).toEqual({ [LUNCH_TAG]: H(0, 15) });
  });

  it("gives skipped lunch no extra credit", () => {
    const t = compute(day(MON, { segments: [seg(MON, "09:00", "18:00")] }), at(MON, "18:00"));
    expect(t.creditedMs).toBe(H(9));
    expect(t.allowanceMs).toBe(0);
  });

  it("allows one continuous use: a second lunch is ordinary unpaid time", () => {
    const d = day(MON, {
      segments: [
        seg(MON, "09:00", "12:00"),
        seg(MON, "12:10", "15:00"),
        seg(MON, "15:20", "18:00"),
      ],
      absences: [lunch(MON, "12:00", "12:10"), lunch(MON, "15:00", "15:20")],
    });
    const t = compute(d, at(MON, "18:00"));
    // The first use covers 10 minutes; the unused 20 don't carry to the second break.
    expect(t.allowanceMs).toBe(H(0, 10));
    expect(t.lostMs).toBe(H(0, 20));
    expect(availableAllowance(d, LUNCH.id)).toBeNull();
    expect(availableAllowance(day(MON), LUNCH.id)?.usesLeft).toBe(1);
  });

  it("has no lunch allowance on Friday (Mon–Thu only)", () => {
    const fri = day(FRI, {
      segments: [seg(FRI, "09:00", "11:00"), seg(FRI, "11:30", "13:30")],
      absences: [absence(FRI, "11:00", "11:30", { kind: "lunch", tagId: LUNCH_TAG })],
    });
    expect(lunchAllowanceOf(fri)).toBeNull();
    expect(availableAllowance(fri, LUNCH.id)).toBeNull();
    const t = compute(fri, at(FRI, "13:30"));
    expect(t.targetMs).toBe(H(4));
    expect(t.creditedMs).toBe(H(4));
    expect(t.lostByTag).toEqual({ [LUNCH_TAG]: H(0, 30) });
  });

  it("ignores an allowance id the day's snapshot doesn't have", () => {
    const fri = day(FRI, {
      segments: [seg(FRI, "09:00", "11:00")],
      absences: [lunch(FRI, "11:00", "11:30")],
    });
    expect(compute(fri, at(FRI, "11:30")).allowanceMs).toBe(0);
  });

  it("keeps crediting during lunch until the allowance runs out, then pauses", () => {
    const d = day(MON, {
      segments: [seg(MON, "09:00", "12:00")],
      absences: [lunch(MON, "12:00", null)],
    });
    const during = compute(d, at(MON, "12:10"));
    expect(during.state).toBe("lunch");
    expect(during.creditedMs).toBe(H(3, 10));
    expect(during.openAbsence?.allowanceEndsAt).toBe(at(MON, "12:30"));
    expect(during.openAbsence?.overrunMs).toBe(0);
    const after = compute(d, at(MON, "12:40"));
    expect(after.creditedMs).toBe(H(3, 30));
    expect(after.openAbsence?.overrunMs).toBe(H(0, 10));
    expect(after.lostByTag).toEqual({ [LUNCH_TAG]: H(0, 10) });
  });
});

describe("computeDay: open punches", () => {
  it("counts an open segment up to now", () => {
    const d = day(MON, { segments: [seg(MON, "09:00", null)] });
    const t = compute(d, at(MON, "12:00"));
    expect(t.state).toBe("working");
    expect(t.workedMs).toBe(H(3));
    expect(t.remainingMs).toBe(H(6));
    expect(t.needsReview).toBe(false);
    expect(t.openSegmentId).toBe(d.segments[0]?.id);
  });

  it("flips to overtime past the target, with no cap", () => {
    const t = compute(day(MON, { segments: [seg(MON, "07:00", null)] }), at(MON, "20:00"));
    expect(t.remainingMs).toBe(0);
    expect(t.overtimeMs).toBe(H(4));
    expect(t.zeroAt).toBe(at(MON, "16:00"));
  });

  it("pauses while stepped out and records untagged lost time", () => {
    const d = day(MON, {
      segments: [seg(MON, "09:00", "10:00")],
      absences: [absence(MON, "10:00", null)],
    });
    const t = compute(d, at(MON, "10:25"));
    expect(t.state).toBe("away");
    expect(t.creditedMs).toBe(H(1));
    expect(t.lostByTag).toEqual({ [UNTAGGED]: H(0, 25) });
  });

  it("does not start a day that has no punches", () => {
    const t = compute(day(MON), at(MON, "08:00"));
    expect(t.state).toBe("not_started");
    expect(t.remainingMs).toBe(H(9));
    expect(t.closed).toBe(false);
    expect(t.zeroAt).toBeNull();
    expect(t.firstIn).toBeNull();
  });

  it("treats a missed working day as a full shortfall once it rolls over", () => {
    const t = compute(emptyWorkDay(MON, ZONE, 540), at(MON, "05:00") + H(24));
    expect(t.state).toBe("done");
    expect(t.shortfallMs).toBe(H(9));
  });
});

describe("computeDay: forgotten clock-out (needs review)", () => {
  it("flags a segment still open at rollover and counts it only to zero", () => {
    const d = day(MON, { segments: [seg(MON, "09:00", null)] });
    const t = compute(d, at("2026-12-01", "10:00"));
    expect(t.needsReview).toBe(true);
    // Open for 25 hours: past the rollover and past the 14-hour maximum.
    expect(t.reviewReasons).toEqual(["open_at_rollover", "over_max_session"]);
    expect(t.provisional).toBe(true);
    expect(t.creditedMs).toBe(H(9));
    expect(t.overtimeMs).toBe(0);
    expect(t.closed).toBe(true);
    expect(t.lastOut).toBe(at(MON, "18:00"));
    expect(t.zeroAt).toBe(at(MON, "18:00"));
  });

  it("keeps asking about a segment closed automatically at zero", () => {
    const closed = { ...seg(MON, "09:00", "18:00"), needsReview: true };
    const t = compute(day(MON, { segments: [closed] }), at("2026-12-01", "10:00"));
    expect(t.needsReview).toBe(true);
    expect(t.reviewReasons).toEqual(["auto_closed"]);
    expect(t.provisional).toBe(true);
    expect(t.creditedMs).toBe(H(9));
    const confirmed = { ...closed, needsReview: false };
    expect(
      compute(day(MON, { segments: [confirmed] }), at("2026-12-01", "10:00")).needsReview,
    ).toBe(false);
  });

  it("flags a segment longer than the maximum session the same day", () => {
    const d = day(MON, { segments: [seg(MON, "04:30", null)] });
    const t = compute(d, at(MON, "18:45"));
    expect(t.reviewReasons).toEqual(["over_max_session"]);
    expect(t.creditedMs).toBe(H(9));
    expect(compute(d, at(MON, "18:15")).needsReview).toBe(false);
  });

  it("gives no phantom overtime on a weekend left open", () => {
    const t = compute(day(SAT, { segments: [seg(SAT, "10:00", null)] }), at("2026-12-06", "12:00"));
    expect(t.needsReview).toBe(true);
    expect(t.workedMs).toBe(0);
    expect(t.overtimeMs).toBe(0);
  });

  it("counts an earlier short stretch before cutting the open one at zero", () => {
    const d = day(MON, {
      segments: [seg(MON, "08:00", "12:00"), seg(MON, "12:30", null)],
      absences: [lunch(MON, "12:00", "12:30")],
    });
    const t = compute(d, at("2026-12-01", "09:00"));
    expect(t.creditedMs).toBe(H(9));
    expect(t.lastOut).toBe(at(MON, "17:00"));
  });
});

describe("computeDay: stepped out and never came back", () => {
  it("drops the open absence at rollover and moves its tag to the shortfall", () => {
    const step = absence(MON, "15:00", null, { tagId: ERRAND_TAG });
    const d = day(MON, { segments: [seg(MON, "09:00", "15:00")], absences: [step] });
    const t = compute(d, at("2026-12-01", "09:00"));
    expect(t.droppedAbsenceIds).toEqual([step.id]);
    expect(t.lostMs).toBe(0);
    expect(t.state).toBe("done");
    expect(t.shortfallMs).toBe(H(3));
    expect(t.shortfallTagId).toBe(ERRAND_TAG);
    expect(t.lastOut).toBe(at(MON, "15:00"));
  });

  it("prefers an explicit shortfall tag", () => {
    const d = day(
      MON,
      {
        segments: [seg(MON, "09:00", "15:00")],
        absences: [absence(MON, "15:00", null, { tagId: ERRAND_TAG })],
      },
      { shortfallTagId: "tag-appointment" },
    );
    expect(compute(d, at("2026-12-01", "09:00")).shortfallTagId).toBe("tag-appointment");
  });
});

describe("computeDay: crossing midnight and DST", () => {
  it("keeps work until 01:30 on the previous date", () => {
    const d = day(MON, { segments: [seg(MON, "20:00", "01:30")] });
    expect(workDateOf(d.segments[0]?.start ?? 0, ZONE)).toBe(MON);
    expect(workDateOf(d.segments[0]?.end ?? 0, ZONE)).toBe(MON);
    expect(compute(d, at(MON, "02:00")).workedMs).toBe(H(5, 30));
  });

  it("measures durations from instants across the autumn fall-back (25 h night)", () => {
    // Sat 24 Oct 22:00 CEST → Sun 25 Oct 03:30 CET is 6.5 real hours.
    const d = day("2026-10-24", { segments: [seg("2026-10-24", "22:00", "03:30")] });
    expect(compute(d, at("2026-10-25", "10:00")).workedMs).toBe(H(6, 30));
  });

  it("measures durations from instants across the spring-forward gap (23 h night)", () => {
    // Sat 28 Mar 22:00 CET → Sun 29 Mar 03:30 CEST is 4.5 real hours.
    const d = day("2026-03-28", { segments: [seg("2026-03-28", "22:00", "03:30")] });
    expect(compute(d, at("2026-03-29", "10:00")).workedMs).toBe(H(4, 30));
  });

  it("works in any IANA zone", () => {
    const start = Date.parse("2026-11-30T14:00:00Z"); // 09:00 in New York
    const d = {
      ...day(MON),
      timeZone: "America/New_York",
      segments: [{ id: "x", start, end: start + H(9) }],
    };
    const t = computeDay(d, {
      now: start + H(10),
      dayEnd: workDayWindow(MON, "America/New_York").end,
    });
    expect(t.creditedMs).toBe(H(9));
    expect(t.zeroAt).toBe(start + H(9));
  });
});

describe("computeDay: weekends and overrides", () => {
  it("makes everything overtime on a non-working day", () => {
    const t = compute(day(SAT, { segments: [seg(SAT, "10:00", "12:00")] }), at(SAT, "13:00"));
    expect(t.targetMs).toBe(0);
    expect(t.overtimeMs).toBe(H(2));
    expect(t.zeroAt).toBeNull();
  });

  it("credits PTO for the balance but exports nothing", () => {
    const t = compute(day(MON, {}, { override: pto() }), at("2026-12-01", "09:00"));
    expect(t.creditedMs).toBe(H(9));
    expect(t.balanceMs).toBe(0);
    expect(t.overrideCreditMs).toBe(H(9));
    expect(t.exportMs).toBe(0);
    expect(t.shortfallMs).toBe(0);
  });

  it("gives a holiday a zero target", () => {
    const t = compute(
      day(
        MON,
        {},
        { override: { type: "holiday", targetMinutes: 0, creditedMinutes: 0, note: null } },
      ),
      at("2026-12-01", "09:00"),
    );
    expect(t.targetMs).toBe(0);
    expect(t.balanceMs).toBe(0);
  });

  it("applies a custom target", () => {
    const t = compute(
      day(
        MON,
        { segments: [seg(MON, "09:00", "15:00")] },
        {
          override: { type: "custom", targetMinutes: 360, creditedMinutes: 0, note: "Half day" },
        },
      ),
      at(MON, "15:00"),
    );
    expect(t.targetMs).toBe(H(6));
    expect(t.remainingMs).toBe(0);
  });

  it("supports half-day PTO plus work, exporting only the work", () => {
    const t = compute(
      day(MON, { segments: [seg(MON, "09:00", "13:30")] }, { override: pto(270) }),
      at(MON, "13:30"),
    );
    expect(t.creditedMs).toBe(H(9));
    expect(t.exportMs).toBe(H(4, 30));
  });
});
