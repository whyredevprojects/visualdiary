import { addDays, datesBetween } from "@workspace/dates";
import { describe, expect, it } from "vitest";
import {
  type DayOverride,
  DEFAULT_DISPLAY,
  type LocalDate,
  type PayPeriod,
  type WorkDay,
} from "../../src/shared/domain";
import {
  buildTimesheet,
  copyHoursText,
  csvFileName,
  defuseFormula,
  signedDecimalHours,
  type TimesheetDayInput,
  timesheetTable,
  toCsv,
  toTsv,
} from "../../src/shared/export/timesheet";
import { at, compute, day, H, lunch, pto, seg, ZONE } from "./domain-fixtures";

const PERIOD: PayPeriod = { start: "2026-11-23", end: "2026-12-06", payday: "2026-12-10" };
/** Thursday 3 Dec, 12:00: after every day before it rolled over. */
const NOW = at("2026-12-03", "12:00");
const TODAY = "2026-12-03";

function input(d: WorkDay, extra: Partial<TimesheetDayInput> = {}): TimesheetDayInput {
  return {
    totals: compute(d, NOW),
    timeZone: ZONE,
    override: d.override,
    edited: false,
    manual: false,
    ...extra,
  };
}

/** A full period: 9h Mon–Thu, 4h Fri, nothing at weekends, with a few special days. */
function period(special: Record<LocalDate, WorkDay> = {}): TimesheetDayInput[] {
  return datesBetween(PERIOD.start, PERIOD.end).map((date) => {
    const custom = special[date];
    if (custom) return input(custom);
    const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (date >= TODAY || wd === 0 || wd === 6) return input(day(date));
    const end = wd === 5 ? "13:00" : "18:00";
    return input(day(date, { segments: [seg(date, "09:00", end)] }));
  });
}

const opts = {
  prefs: DEFAULT_DISPLAY,
  weekStartsOn: 1 as const,
  today: TODAY,
  trackingSince: null,
};

describe("buildTimesheet", () => {
  it("has one row per day, blank for days off and leave, and week subtotals of the rounded days", () => {
    const leave: DayOverride = pto();
    const sheet = buildTimesheet(
      PERIOD,
      period({ "2026-11-26": day("2026-11-26", {}, { override: leave }) }),
      opts,
    );
    expect(sheet.rows).toHaveLength(14);
    expect(sheet.rows.map((r) => r.cell).slice(0, 7)).toEqual([
      "9.00",
      "9.00",
      "9.00",
      "",
      "4.00",
      "",
      "",
    ]);
    expect(sheet.rows[3]?.notes).toEqual(["PTO"]);
    expect(sheet.weeks.map((w) => w.minutes)).toEqual([31 * 60, 27 * 60]);
    expect(sheet.total.minutes).toBe(58 * 60);
    // PTO keeps the balance honest even though it exports blank.
    expect(sheet.weeks[0]?.balanceMs).toBe(0);
    expect(sheet.weeks[0]?.creditedMs).toBe(H(40));
    expect(sheet.total.targetMs).toBe(H(80));
  });

  it("counts today only for its overtime while open, and ignores days before tracking started", () => {
    const sheet = buildTimesheet(
      PERIOD,
      period({ [TODAY]: day(TODAY, { segments: [seg(TODAY, "09:00", null)] }) }),
      { ...opts, trackingSince: "2026-11-30" },
    );
    // Week 2: Mon–Wed even, Thu open (3h worked, not yet behind).
    expect(sheet.weeks[1]?.balanceMs).toBe(0);
    expect(sheet.weeks[0]?.targetMs).toBe(0);
    expect(sheet.total.balanceMs).toBe(0);
    expect(sheet.rows.find((r) => r.date === TODAY)?.cell).toBe("3.00");
  });

  it("rounds per day, flags review, edited and overtime, and records unpaid breaks", () => {
    const d1 = "2026-11-23";
    const d2 = "2026-11-24";
    const d3 = "2026-11-25";
    const days = period({
      // 09:00–18:52 with a 45-minute lunch: 9:07 worked + 0:30 covered = 9:37 (→ 9:30), 0:15 unpaid.
      [d1]: day(d1, {
        segments: [seg(d1, "09:00", "12:00"), seg(d1, "12:45", "18:52")],
        absences: [lunch(d1, "12:00", "12:45")],
      }),
      // Forgot to clock out: provisional up to zero.
      [d2]: day(d2, { segments: [seg(d2, "09:00", null)] }),
      [d3]: day(d3, { segments: [seg(d3, "08:00", "18:30")] }),
    });
    const sheet = buildTimesheet(PERIOD, days, {
      ...opts,
      prefs: { ...DEFAULT_DISPLAY, rounding: 15 },
    });
    const r1 = sheet.rows[0];
    expect(r1?.cell).toBe("9.50");
    expect(r1?.breakMs).toBe(H(0, 15));
    expect(r1?.notes).toEqual(["+0:37 OT"]);
    expect(sheet.rows[1]).toMatchObject({ needsReview: true, provisional: true, cell: "9.00" });
    expect(sheet.needsReview).toEqual([d2]);
    expect(sheet.rows[2]?.cell).toBe("10.50");
    const edited = buildTimesheet(
      PERIOD,
      [{ ...days[0], manual: true } as TimesheetDayInput],
      opts,
    );
    expect(edited.rows[0]?.notes).toContain("edited");
  });

  it("splits weeks on a Sunday start", () => {
    const sheet = buildTimesheet(PERIOD, period(), { ...opts, weekStartsOn: 7 });
    expect(sheet.weeks.map((w) => [w.start, w.end])).toEqual([
      ["2026-11-23", "2026-11-28"],
      ["2026-11-29", "2026-12-05"],
      ["2026-12-06", "2026-12-06"],
    ]);
    expect(sheet.weeks.reduce((s, w) => s + w.minutes, 0)).toBe(sheet.total.minutes);
  });

  it("formats hours as H:MM when asked", () => {
    const sheet = buildTimesheet(PERIOD, period(), {
      ...opts,
      prefs: { ...DEFAULT_DISPLAY, hoursFormat: "hm" },
    });
    expect(sheet.rows[0]?.cell).toBe("9:00");
  });
});

describe("getting it out", () => {
  const sheet = buildTimesheet(
    PERIOD,
    period({ "2026-11-26": day("2026-11-26", {}, { override: pto() }) }),
    opts,
  );

  it("Copy hours: one value per line, blank lines for days off and leave", () => {
    const text = copyHoursText(sheet);
    const lines = text.split("\n");
    expect(lines).toHaveLength(14);
    expect(lines.slice(0, 7)).toEqual(["9.00", "9.00", "9.00", "", "4.00", "", ""]);
  });

  it("Copy table: TSV with a header, a row per date and a total", () => {
    const table = timesheetTable(sheet, { ...DEFAULT_DISPLAY, clockFormat: "24" });
    const tsv = toTsv(table).split("\n");
    expect(tsv).toHaveLength(16);
    expect(tsv[0]).toBe("Date\tDay\tHours\tIn\tOut\tUnpaid break\tNotes");
    expect(tsv[1]).toBe("2026-11-23\tMon\t9.00\t09:00\t18:00\t\t");
    expect(tsv[4]).toBe("2026-11-26\tThu\t\t\t\t\tPTO");
    expect(tsv[15]).toBe("Total\t\t58.00\t\t\t\t");
    const twelve = timesheetTable(sheet, { ...DEFAULT_DISPLAY, clockFormat: "12" });
    expect(twelve[1]?.[4]).toBe("6:00 pm");
  });

  it("defuses notes a spreadsheet would read as a formula, in CSV and TSV", () => {
    const risky = {
      ...sheet,
      rows: sheet.rows.map((r, i) =>
        i === 0
          ? { ...r, notes: ['=HYPERLINK("http://x","click")'] }
          : i === 1
            ? { ...r, notes: ["-2h dentist"] }
            : r,
      ),
    };
    const table = timesheetTable(risky, { ...DEFAULT_DISPLAY, clockFormat: "24" });
    expect(table[1]?.[6]).toBe(`'=HYPERLINK("http://x","click")`);
    expect(table[2]?.[6]).toBe("'-2h dentist");
    expect(toCsv(table).split("\r\n")[2]).toBe("2026-11-24,Tue,9.00,09:00,18:00,,'-2h dentist");
    expect(toTsv(table).split("\n")[2]?.endsWith("\t'-2h dentist")).toBe(true);
    // Hours stay numeric.
    expect(table[2]?.[2]).toBe("9.00");
    expect(defuseFormula("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(defuseFormula("PTO")).toBe("PTO");
  });

  it("CSV quotes what needs quoting and ends lines with CRLF", () => {
    expect(
      toCsv([
        ["a", "b,c", 'say "hi"'],
        ["1", "", "x\ny"],
      ]),
    ).toBe('a,"b,c","say ""hi"""\r\n1,,"x\ny"\r\n');
    expect(toTsv([["a\tb", "c"]])).toBe("a b\tc");
    expect(csvFileName(PERIOD)).toBe("sandglass-timesheet-2026-11-23-to-2026-12-06.csv");
  });

  it("signed decimal balances", () => {
    expect(signedDecimalHours(H(1, 30))).toBe("+1.50");
    expect(signedDecimalHours(-H(0, 15))).toBe("−0.25");
    expect(signedDecimalHours(0)).toBe("0.00");
    expect(addDays(PERIOD.end, 4)).toBe(PERIOD.payday);
  });
});
