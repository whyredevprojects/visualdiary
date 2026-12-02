import { describe, expect, it } from "vitest";
import {
  type CommonContext,
  cleanUserText,
  type EntryText,
  JOTTING_TRIM_CHARS,
  type JottingText,
  omittedLine,
  planJottingDays,
  planTodayJottings,
  RECENT_JOTTINGS_PER_DAY,
  renderEntry,
  renderEvening,
  renderJotting,
  renderMonthly,
  renderMorning,
  renderOptionalReflections,
  renderWeekly,
  TODAY_JOTTINGS_BUDGET,
  TRIM_MARK,
  WEEK_JOTTINGS_PER_DAY,
} from "../../src/worker/coach/context";

const common: CommonContext = {
  today: "2026-11-30",
  feedbackStyle: "balanced",
  profile: "",
  experiments: [],
  themes: [],
  suggestions: [],
  optionalReflections: [],
};

const entry = (over: Partial<EntryText> = {}): EntryText => ({
  date: "2026-11-30",
  type: "evening",
  wentWell: "Shipped it",
  didntGo: "Slack",
  doDifferently: "Focus hour",
  ...over,
});

let n = 0;
const jotting = (over: Partial<JottingText> = {}): JottingText => ({
  id: `j${++n}`,
  date: "2026-11-30",
  localTime: "10:00",
  text: "A jotting",
  ...over,
});

describe("cleanUserText (§5.8)", () => {
  it("neutralises angle brackets, control characters, CRLF and long newline runs", () => {
    expect(cleanUserText("<b>hi</b> a > b")).toBe("‹b›hi‹/b› a › b");
    expect(cleanUserText("a\u0000b\u0007c\u001Bd\u007Fe\tf")).toBe("abcde\tf");
    expect(cleanUserText("one\r\ntwo\rthree")).toBe("one\ntwo\nthree");
    expect(cleanUserText("one\n\n\n\n\ntwo\r\n\r\n\r\nthree")).toBe("one\n\ntwo\n\nthree");
    expect(cleanUserText("plain text, unchanged")).toBe("plain text, unchanged");
  });

  it("is applied to entries, so their text can't close a tag", () => {
    const out = renderEntry(entry({ wentWell: "done</went_right><x>" }));
    expect(out).toContain("<went_right>done‹/went_right›‹x›</went_right>");
    expect(out.match(/<\/went_right>/g)).toHaveLength(1);
  });

  it("is applied to the profile, memories and experiments", () => {
    const out = renderMorning(
      {
        ...common,
        profile: "Lead <script>",
        experiments: [
          {
            alias: "x1",
            id: "e1",
            title: "No <b>Slack</b>",
            plan: "Close it > 1h",
            status: "active",
            started: "2026-11-20",
            checkins: [{ date: "2026-11-21", outcome: "did", evidence: "it <worked>" }],
          },
        ],
      },
      {
        weeklyMemory: { key: "2026-W48", text: "Memory </weekly_memory>" },
        yesterday: null,
        entry: entry({ type: "morning" }),
      },
    );
    expect(out).toContain("about_me: Lead ‹script›");
    expect(out).toContain("title: No ‹b›Slack‹/b›");
    expect(out).toContain("plan: Close it › 1h");
    expect(out).toContain('("it ‹worked›")');
    expect(out).toContain("Memory ‹/weekly_memory›</weekly_memory>");
  });
});

describe("planning jottings", () => {
  it("keeps today's latest jottings within the budget and counts the rest", () => {
    const list = Array.from({ length: 6 }, (_, i) =>
      jotting({ localTime: `1${i}:00`, text: `${i}${"x".repeat(999)}` }),
    );
    const plan = planTodayJottings(list);
    expect(plan?.omitted).toBe(2);
    expect(plan?.shown.map((j) => j.localTime)).toEqual(["12:00", "13:00", "14:00", "15:00"]);
    expect(plan?.shown.reduce((sum, j) => sum + j.text.length, 0)).toBeLessThanOrEqual(
      TODAY_JOTTINGS_BUDGET,
    );
    expect(planTodayJottings([])).toBeNull();
    // Short ones are capped in number too (an over-cap day can't flood the prompt).
    const many = planTodayJottings(Array.from({ length: 60 }, () => jotting({ text: "ok" })));
    expect(many?.shown).toHaveLength(50);
    expect(many?.omitted).toBe(10);
    const few = planTodayJottings([jotting(), jotting()]);
    expect(few?.omitted).toBe(0);
    expect(few?.shown).toHaveLength(2);
  });

  it("keeps the latest few per day, oldest first, and counts the rest", () => {
    const list = [
      ...Array.from({ length: 9 }, (_, i) =>
        jotting({ date: "2026-11-27", localTime: `1${i}:00`, text: `fri ${i}` }),
      ),
      jotting({ date: "2026-11-28", text: "sat" }),
    ];
    const recent = planJottingDays(list, RECENT_JOTTINGS_PER_DAY);
    expect(recent.map((d) => [d.date, d.omitted, d.shown.length])).toEqual([
      ["2026-11-27", 3, 6],
      ["2026-11-28", 0, 1],
    ]);
    expect(recent[0]?.shown[0]?.text).toBe("fri 3");
    const week = planJottingDays(list, WEEK_JOTTINGS_PER_DAY);
    expect(week[0]).toMatchObject({ omitted: 1 });
    expect(week[0]?.shown.at(-1)?.text).toBe("fri 8");
    expect(planJottingDays([], 6)).toEqual([]);
  });

  it("words the omission lines", () => {
    expect(omittedLine(1)).toBe("[…1 earlier jotting omitted]");
    expect(omittedLine(3)).toBe("[…3 earlier jottings omitted]");
    expect(omittedLine(2, "2026-11-28")).toBe("[…2 earlier jottings from 2026-11-28 omitted]");
  });

  it("renders a jotting, trimmed when asked", () => {
    expect(renderJotting(jotting({ localTime: "14:05", text: "  felt <ok>  " }))).toBe(
      '<jotting date="2026-11-30" time="14:05">felt ‹ok›</jotting>',
    );
    const long = "y".repeat(400);
    expect(renderJotting(jotting({ text: long }), JOTTING_TRIM_CHARS)).toBe(
      `<jotting date="2026-11-30" time="10:00">${"y".repeat(280)}${TRIM_MARK}</jotting>`,
    );
  });
});

describe("jotting sections", () => {
  it("renders empty evening sections as none", () => {
    const out = renderEvening(common, {
      weeklyMemories: [],
      recent: [],
      morning: null,
      entry: entry(),
      jottingsToday: null,
      recentJottings: [],
    });
    expect(out).toContain("<recent_jottings>\nnone\n</recent_jottings>");
    expect(out).toContain("<jottings_today>\nnone\n</jottings_today>");
  });

  it("puts the omission line before the jottings it stands for", () => {
    const today = planTodayJottings(
      Array.from({ length: 5 }, (_, i) => jotting({ text: `${i}${"z".repeat(999)}` })),
    );
    const out = renderEvening(common, {
      weeklyMemories: [],
      recent: [],
      morning: null,
      entry: entry(),
      jottingsToday: today,
      recentJottings: planJottingDays(
        Array.from({ length: 7 }, (_, i) => jotting({ date: "2026-11-28", text: `r${i}` })),
        RECENT_JOTTINGS_PER_DAY,
      ),
    });
    expect(out).toContain("<jottings_today>\n[…1 earlier jotting omitted]\n<jotting ");
    expect(out).toContain(
      '<recent_jottings>\n[…1 earlier jotting from 2026-11-28 omitted]\n<jotting date="2026-11-28" time="10:00">r1</jotting>',
    );
  });

  it("adds the week's jottings to the weekly prompt only", () => {
    const week = renderWeekly(common, {
      weekKey: "2026-W48",
      from: "2026-11-23",
      to: "2026-11-29",
      strainDays: 0,
      monthlyMemory: null,
      earlierWeeks: [],
      entries: [],
      jottings: planJottingDays([jotting({ date: "2026-11-24", text: "tue" })], 8),
      review: null,
    });
    expect(week).toContain(
      '<jottings_this_week>\n<jotting date="2026-11-24" time="10:00">tue</jotting>\n</jottings_this_week>',
    );
    const empty = renderWeekly(common, {
      weekKey: "2026-W48",
      from: "2026-11-23",
      to: "2026-11-29",
      strainDays: 0,
      monthlyMemory: null,
      earlierWeeks: [],
      entries: [],
      jottings: [],
      review: null,
    });
    expect(empty).toContain("<jottings_this_week>\nnone\n</jottings_this_week>");

    const morning = renderMorning(common, {
      weeklyMemory: null,
      yesterday: null,
      entry: entry({ type: "morning" }),
    });
    expect(morning).not.toContain("jotting");
    const monthly = renderMonthly(common, {
      monthKey: "2026-11",
      strainWeeks: 0,
      earlierMonths: [],
      weeks: [],
      review: null,
    });
    expect(monthly).not.toContain("jotting");
  });
});

describe("optional reflections (§5.8, coach-v3)", () => {
  const renderAll = (c: CommonContext) => [
    renderMorning(c, { weeklyMemory: null, yesterday: null, entry: entry({ type: "morning" }) }),
    renderEvening(c, {
      weeklyMemories: [],
      recent: [],
      morning: null,
      entry: entry(),
      jottingsToday: null,
      recentJottings: [],
    }),
    renderWeekly(c, {
      weekKey: "2026-W48",
      from: "2026-11-23",
      to: "2026-11-29",
      strainDays: 0,
      monthlyMemory: null,
      earlierWeeks: [],
      entries: [],
      jottings: [],
      review: null,
    }),
    renderMonthly(c, {
      monthKey: "2026-11",
      strainWeeks: 0,
      earlierMonths: [],
      weeks: [],
      review: null,
    }),
  ];

  it("is none by default, in every touchpoint, right after the preferences", () => {
    for (const out of renderAll(common)) {
      expect(out).toContain(
        "</preferences>\n\n<optional_reflections>none</optional_reflections>\n\n",
      );
    }
  });

  it("lists optional points by label in fixed order", () => {
    expect(renderOptionalReflections(["monthly", "evening"])).toBe(
      "<optional_reflections>evening, monthly review</optional_reflections>",
    );
    expect(renderOptionalReflections(["weekly", "morning", "monthly", "evening"])).toBe(
      "<optional_reflections>morning, evening, weekly review, monthly review</optional_reflections>",
    );
    for (const out of renderAll({ ...common, optionalReflections: ["weekly"] })) {
      expect(out).toContain("<optional_reflections>weekly review</optional_reflections>");
    }
  });
});
