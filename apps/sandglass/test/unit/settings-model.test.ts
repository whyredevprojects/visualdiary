import { describe, expect, it } from "vitest";
import { DEFAULT_PAY_PERIOD } from "../../src/shared/domain";
import {
  describeWeekdays,
  formatDayLabel,
  nextPayday,
  payPeriodSummary,
  zoneDiffers,
} from "../../src/shared/settings/model";
import { buildCsv, csvCell } from "../../src/worker/data/export";

describe("pay period copy", () => {
  it("formats days like the timesheet header", () => {
    expect(formatDayLabel("2026-12-10")).toBe("Thu 10 Dec");
  });

  it("the next payday may belong to the previous period", () => {
    // Period 9–22 Nov is paid Thu 26 Nov; on Tue 24 Nov that payday is still ahead.
    expect(nextPayday(DEFAULT_PAY_PERIOD, "2026-11-24")).toBe("2026-11-26");
    expect(nextPayday(DEFAULT_PAY_PERIOD, "2026-12-02")).toBe("2026-12-10");
    expect(payPeriodSummary(DEFAULT_PAY_PERIOD, "2026-12-02")).toBe(
      "This period: Mon 23 Nov – Sun 6 Dec, due Thu 10 Dec. Next timesheet due: Thu 10 Dec.",
    );
  });
});

describe("small helpers", () => {
  it("describes weekday sets in runs", () => {
    expect(describeWeekdays([1, 2, 3, 4])).toBe("Mon–Thu");
    expect(describeWeekdays([1, 2, 3, 4, 5, 6, 7])).toBe("every day");
    expect(describeWeekdays([])).toBe("no days");
    expect(describeWeekdays([5, 1, 2])).toBe("Mon, Tue, Fri");
    expect(describeWeekdays([1, 3, 4, 5])).toBe("Mon, Wed–Fri");
  });

  it("offers a zone change only when they differ", () => {
    expect(zoneDiffers(null, "Europe/Amsterdam")).toBe(false);
    expect(zoneDiffers("Europe/Amsterdam", "Europe/Amsterdam")).toBe(false);
    expect(zoneDiffers("America/New_York", "Europe/Amsterdam")).toBe(true);
  });
});

describe("CSV export", () => {
  it("quotes and defuses cells", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(12)).toBe("12");
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell(false)).toBe("false");
  });

  it("writes overrides and rows in date order", () => {
    const csv = buildCsv({
      app: "sandglass",
      version: 1,
      exportedAt: 0,
      settings: {} as never,
      tags: [],
      allowances: [],
      workDays: [],
      overrides: [
        { date: "2026-12-03", type: "pto", targetMinutes: null, creditedMinutes: 540, note: null },
      ],
      submittedPeriods: [],
    });
    expect(csv.split("\r\n")[1]).toBe("override,2026-12-03,pto,,,,540,,,,,,");
  });
});
