/**
 * Renders the user message for each touchpoint, following the templates in
 * docs/tidemark/ai-coaching.md §5.8. Pure: the service loads the data.
 * Empty sections are the literal "none"; older entry fields are cut at 500
 * characters and marked "[…trimmed]" (never silently). Everything the
 * person typed goes through cleanUserText, so their writing can't close or
 * open a tag.
 */

import { weekdayName } from "../../shared/dates";
import { LIMITS, REFLECTION_POINTS, type ReflectionPoint } from "../../shared/domain";

export const TRIM_CHARS = 500;
export const REVIEW_TRIM_CHARS = 800;
export const TRIM_MARK = "[…trimmed]";
export const JOTTING_TRIM_CHARS = 280;
export const TODAY_JOTTINGS_BUDGET = 4000;
export const RECENT_JOTTINGS_PER_DAY = 6;
export const WEEK_JOTTINGS_PER_DAY = 8;

/** Neutralises markup and noise in anything the person typed (§5.8). */
export function cleanUserText(text: string): string {
  return (
    text
      .replace(/\r\n?/g, "\n")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/</g, "‹")
      .replace(/>/g, "›")
      .replace(/\n{3,}/g, "\n\n")
  );
}

/** Cleaned and trimmed, for short fields that are never cut. */
const clean = (text: string) => cleanUserText(text).trim();

export interface EntryText {
  date: string;
  type: "morning" | "evening";
  wentWell: string;
  didntGo: string;
  doDifferently: string;
}

export interface ExperimentContext {
  alias: string;
  id: string;
  title: string;
  plan: string;
  status: "active" | "done" | "dropped";
  started: string;
  checkins: { date: string; outcome: string; evidence: string | null }[];
}

export interface ThemeContext {
  key: string;
  label: string;
  kind: string;
  withinControl: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  recentDates: string[];
}

export interface SuggestionContext {
  date: string;
  who: string;
  themeKey: string | null;
  response: "none" | "raised_it" | "not_for_me";
}

export interface CommonContext {
  today: string;
  feedbackStyle: "gentle" | "balanced" | "direct";
  profile: string;
  experiments: ExperimentContext[];
  themes: ThemeContext[];
  suggestions: SuggestionContext[];
  /** The reflection points written only when the person chooses (not part of their routine). */
  optionalReflections: ReflectionPoint[];
}

export function trimField(text: string, max = TRIM_CHARS): string {
  const t = clean(text);
  if (!t) return "none";
  return t.length > max ? `${t.slice(0, max)}${TRIM_MARK}` : t;
}

const full = (text: string) => clean(text) || "none";

function renderToday(c: CommonContext): string {
  return `<today>${c.today} (${weekdayName(c.today)})</today>`;
}

function renderPreferences(c: CommonContext): string {
  return [
    "<preferences>",
    `feedback_style: ${c.feedbackStyle}`,
    `about_me: ${clean(c.profile) || "none"}`,
    "</preferences>",
  ].join("\n");
}

const REFLECTION_LABELS: Record<ReflectionPoint, string> = {
  morning: "morning",
  evening: "evening",
  weekly: "weekly review",
  monthly: "monthly review",
};

/** Optional points by human label, in fixed order, or "none" (§5.8). */
export function renderOptionalReflections(points: readonly ReflectionPoint[]): string {
  const labels = REFLECTION_POINTS.filter((p) => points.includes(p)).map(
    (p) => REFLECTION_LABELS[p],
  );
  return `<optional_reflections>${labels.join(", ") || "none"}</optional_reflections>`;
}

export function renderExperiments(experiments: readonly ExperimentContext[]): string {
  const active = experiments.filter((e) => e.status === "active").length;
  const body =
    experiments.length === 0
      ? "none"
      : experiments
          .map((e) => {
            const checkins =
              e.checkins.length === 0
                ? "none"
                : e.checkins
                    .map(
                      (ch) =>
                        `${ch.date}=${ch.outcome}${ch.evidence ? ` ("${clean(ch.evidence)}")` : ""}`,
                    )
                    .join("; ");
            return [
              `<experiment id="${e.alias}" status="${e.status}" started="${e.started}">`,
              `title: ${clean(e.title)}`,
              `plan: ${clean(e.plan)}`,
              `checkins: ${checkins}`,
              "</experiment>",
            ].join("\n");
          })
          .join("\n");
  return `<experiments active="${active}" max_active="2">\n${body}\n</experiments>`;
}

function renderThemes(themes: readonly ThemeContext[]): string {
  const body =
    themes.length === 0
      ? "none"
      : themes
          .map(
            (t) =>
              `${t.key} | ${t.label} | kind=${t.kind} | within_control=${t.withinControl} | seen ${t.count}x | first ${t.firstSeen} | last ${t.lastSeen} | dates in last 14 days: ${t.recentDates.join(", ") || "none"}`,
          )
          .join("\n");
  return `<themes>\n${body}\n</themes>`;
}

function renderSuggestions(suggestions: readonly SuggestionContext[]): string {
  const body =
    suggestions.length === 0
      ? "none"
      : suggestions
          .map(
            (s) => `${s.date} | ${s.who} | theme=${s.themeKey ?? "none"} | response=${s.response}`,
          )
          .join("\n");
  return `<recent_suggestions>\n${body}\n</recent_suggestions>`;
}

export function renderEntry(e: EntryText, trim = true): string {
  const f = trim ? trimField : full;
  return [
    `<entry date="${e.date}" type="${e.type}">`,
    `<went_right>${f(e.wentWell)}</went_right>`,
    `<went_wrong>${f(e.didntGo)}</went_wrong>`,
    `<do_differently>${f(e.doDifferently)}</do_differently>`,
    "</entry>",
  ].join("\n");
}

const renderEntries = (list: readonly EntryText[]) =>
  list.length === 0 ? "none" : list.map((e) => renderEntry(e)).join("\n");

export interface Memory {
  key: string;
  text: string;
}

function weeklyMemory(m: Memory | null): string {
  return m
    ? `<weekly_memory week="${m.key}">${clean(m.text)}</weekly_memory>`
    : "<weekly_memory>none</weekly_memory>";
}

function monthlyMemory(m: Memory | null): string {
  return m
    ? `<monthly_memory month="${m.key}">${clean(m.text)}</monthly_memory>`
    : "<monthly_memory>none</monthly_memory>";
}

export interface JottingText {
  id: string;
  date: string;
  localTime: string;
  text: string;
}

/** One day's jottings as sent: the latest that fit, and how many earlier ones were left out. */
export interface JottingDay {
  date: string;
  omitted: number;
  shown: JottingText[];
}

/**
 * Today's jottings in full, latest first within `budget` characters; the
 * earlier ones that don't fit are counted, never silently dropped.
 */
export function planTodayJottings(
  list: readonly JottingText[],
  budget = TODAY_JOTTINGS_BUDGET,
): JottingDay | null {
  const first = list[0];
  if (!first) return null;
  const shown: JottingText[] = [];
  let used = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const j = list[i] as JottingText;
    const size = clean(j.text).length;
    // Also capped in number, so the ids stay well inside D1's 100 bound
    // parameters when the note's sources are checked (a racing save can
    // make a day hold one or two more than the daily cap).
    if (shown.length >= LIMITS.jottingsPerDay) break;
    if (shown.length > 0 && used + size > budget) break;
    shown.unshift(j);
    used += size;
  }
  return { date: first.date, omitted: list.length - shown.length, shown };
}

/** Per date: the latest `perDay` jottings, oldest first, and a count of the rest. */
export function planJottingDays(list: readonly JottingText[], perDay: number): JottingDay[] {
  const byDate = new Map<string, JottingText[]>();
  for (const j of list) byDate.set(j.date, [...(byDate.get(j.date) ?? []), j]);
  return [...byDate]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, day]) => ({
      date,
      omitted: Math.max(0, day.length - perDay),
      shown: day.slice(-perDay),
    }));
}

export function renderJotting(j: JottingText, max?: number): string {
  const text = max === undefined ? full(j.text) : trimField(j.text, max);
  return `<jotting date="${j.date}" time="${j.localTime}">${text}</jotting>`;
}

/** "[…1 earlier jotting omitted]", or "[…2 earlier jottings from 2026-11-28 omitted]". */
export function omittedLine(n: number, date?: string): string {
  const from = date ? ` from ${date}` : "";
  return `[…${n} earlier jotting${n === 1 ? "" : "s"}${from} omitted]`;
}

function renderJottingDay(day: JottingDay, max: number | undefined, dated: boolean): string[] {
  return [
    ...(day.omitted > 0 ? [omittedLine(day.omitted, dated ? day.date : undefined)] : []),
    ...day.shown.map((j) => renderJotting(j, max)),
  ];
}

function renderJottingDays(days: readonly JottingDay[]): string {
  const lines = days.flatMap((d) => renderJottingDay(d, JOTTING_TRIM_CHARS, true));
  return lines.length === 0 ? "none" : lines.join("\n");
}

const join = (...blocks: readonly string[]) => blocks.join("\n\n");

export function renderMorning(
  c: CommonContext,
  input: { weeklyMemory: Memory | null; yesterday: EntryText | null; entry: EntryText },
): string {
  const e = input.entry;
  return join(
    renderToday(c),
    renderPreferences(c),
    renderOptionalReflections(c.optionalReflections),
    renderExperiments(c.experiments),
    weeklyMemory(input.weeklyMemory),
    `<yesterday>\n${input.yesterday ? renderEntry(input.yesterday) : "none"}\n</yesterday>`,
    [
      `<entry_today date="${e.date}" type="morning">`,
      `<went_right_yesterday>${full(e.wentWell)}</went_right_yesterday>`,
      `<went_wrong_yesterday>${full(e.didntGo)}</went_wrong_yesterday>`,
      `<do_differently_today>${full(e.doDifferently)}</do_differently_today>`,
      "</entry_today>",
    ].join("\n"),
    "Write the morning intention for this entry.",
  );
}

export function renderEvening(
  c: CommonContext,
  input: {
    weeklyMemories: Memory[];
    recent: EntryText[];
    morning: EntryText | null;
    entry: EntryText;
    jottingsToday: JottingDay | null;
    recentJottings: JottingDay[];
  },
): string {
  const e = input.entry;
  const today = input.jottingsToday
    ? renderJottingDay(input.jottingsToday, undefined, false).join("\n")
    : "none";
  const memories =
    input.weeklyMemories.length === 0
      ? weeklyMemory(null)
      : input.weeklyMemories.map(weeklyMemory).join("\n");
  return join(
    renderToday(c),
    renderPreferences(c),
    renderOptionalReflections(c.optionalReflections),
    renderExperiments(c.experiments),
    renderThemes(c.themes),
    renderSuggestions(c.suggestions),
    memories,
    `<recent_entries>\n${renderEntries(input.recent)}\n</recent_entries>`,
    `<recent_jottings>\n${renderJottingDays(input.recentJottings)}\n</recent_jottings>`,
    `<morning_today>\n${input.morning ? renderEntry(input.morning, false) : "none"}\n</morning_today>`,
    `<jottings_today>\n${today || "none"}\n</jottings_today>`,
    [
      `<entry_today date="${e.date}" type="evening">`,
      `<went_right>${full(e.wentWell)}</went_right>`,
      `<went_wrong>${full(e.didntGo)}</went_wrong>`,
      `<do_differently_tomorrow>${full(e.doDifferently)}</do_differently_tomorrow>`,
      "</entry_today>",
    ].join("\n"),
    "Write the evening note for today's entry.",
  );
}

export interface ReviewText {
  wentRight: string;
  wentWrong: string;
  doDifferently: string;
}

function renderOwnReview(tag: string, r: ReviewText | null): string {
  const v = (s: string | undefined) => (s ? clean(s) : "") || "none";
  return [
    `<${tag}>`,
    `<went_right>${v(r?.wentRight)}</went_right>`,
    `<went_wrong>${v(r?.wentWrong)}</went_wrong>`,
    `<do_differently>${v(r?.doDifferently)}</do_differently>`,
    `</${tag}>`,
  ].join("\n");
}

export function renderWeekly(
  c: CommonContext,
  input: {
    weekKey: string;
    from: string;
    to: string;
    strainDays: number;
    monthlyMemory: Memory | null;
    earlierWeeks: Memory[];
    entries: EntryText[];
    jottings: JottingDay[];
    review: ReviewText | null;
  },
): string {
  const earlier =
    input.earlierWeeks.length === 0 ? "none" : input.earlierWeeks.map(weeklyMemory).join("\n");
  return join(
    renderToday(c),
    renderPreferences(c),
    renderOptionalReflections(c.optionalReflections),
    `<week>${input.weekKey}: ${input.from} to ${input.to}</week>`,
    renderExperiments(c.experiments),
    renderThemes(c.themes),
    renderSuggestions(c.suggestions),
    `<strain_days>${input.strainDays}</strain_days>`,
    monthlyMemory(input.monthlyMemory),
    `<earlier_weeks>\n${earlier}\n</earlier_weeks>`,
    `<entries_this_week>\n${renderEntries(input.entries)}\n</entries_this_week>`,
    `<jottings_this_week>\n${renderJottingDays(input.jottings)}\n</jottings_this_week>`,
    renderOwnReview("my_weekly_review", input.review),
    "Write the weekly synthesis for this week.",
  );
}

export function renderMonthly(
  c: CommonContext,
  input: {
    monthKey: string;
    strainWeeks: number;
    earlierMonths: Memory[];
    weeks: {
      weekKey: string;
      headline: string | null;
      memory: string | null;
      review: string | null;
    }[];
    review: ReviewText | null;
  },
): string {
  const earlier =
    input.earlierMonths.length === 0 ? "none" : input.earlierMonths.map(monthlyMemory).join("\n");
  const weeks =
    input.weeks.length === 0
      ? "none"
      : input.weeks
          .map((w) =>
            [
              `<week id="${w.weekKey}">`,
              `<headline>${(w.headline && clean(w.headline)) || "none"}</headline>`,
              `<weekly_memory>${(w.memory && clean(w.memory)) || "none"}</weekly_memory>`,
              `<my_weekly_review>${w.review ? trimField(w.review, REVIEW_TRIM_CHARS) : "none"}</my_weekly_review>`,
              "</week>",
            ].join("\n"),
          )
          .join("\n");
  return join(
    renderToday(c),
    renderPreferences(c),
    renderOptionalReflections(c.optionalReflections),
    `<month>${input.monthKey}</month>`,
    renderExperiments(c.experiments),
    renderThemes(c.themes),
    renderSuggestions(c.suggestions),
    `<strain_weeks>${input.strainWeeks}</strain_weeks>`,
    `<earlier_months>\n${earlier}\n</earlier_months>`,
    `<weeks_this_month>\n${weeks}\n</weeks_this_month>`,
    renderOwnReview("my_monthly_review", input.review),
    "Write the monthly synthesis for this month.",
  );
}
