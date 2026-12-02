/**
 * Which nudges are due for one user right now (concept.md §4). Pure: the
 * scheduler loads the inputs, calls this, then logs and sends.
 *
 * Rules:
 * - Only reflection points that are part of the user's routine are nudged:
 *   the effective switch is `routine[kind] && nudges[kind].enabled`. An
 *   optional point gets no nudge, follow-up or review repeat, whatever its
 *   stored nudge switch says (the switch and time are kept as they are).
 * - Morning/evening nudges on working days at the user's times; skipped when
 *   that entry exists (draft or done).
 * - One follow-up 60 minutes after a sent morning/evening nudge, while the
 *   entry is still missing; never after 5 silent working days.
 * - Weekly review nudge on the week's last working day from Friday on
 *   (Friday if none), monthly on the month's last working day; skipped when
 *   the review exists, the user skipped that period, or its window isn't open
 *   yet. Same day → monthly only.
 * - A review nudge that went unanswered is repeated once, folded into the
 *   next working day's morning nudge.
 * - Quiet hours: anything whose slot falls inside them is dropped, not delayed.
 * - Going quiet: after 10 silent working days, one "We'll go quiet" message
 *   instead of the next daily nudge, then everything pauses until the user
 *   opens the app again. Paused-until dates pause everything too.
 * - A slot is due when its instant is in the last DUE_WINDOW_MS: a late cron
 *   still sends, a stale one doesn't fire hours later.
 *
 * Known limitations (by design, not fixed):
 * - With the morning optional, a review repeat is never sent: repeats only
 *   travel folded into the morning nudge.
 * - With both morning and evening optional, the going-quiet message never
 *   fires: it replaces a daily nudge, and there is none. The silent-day count
 *   itself is unchanged (a day with either entry type counts as active).
 */

import {
  addDays,
  isWorkingDay,
  type LocalDate,
  lastWorkingDayBefore,
  lastWorkingDayLabel,
  lastWorkingDayOfMonth,
  localDate,
  localMinutes,
  monthKeyOf,
  monthName,
  nextWorkingDayAfter,
  weekKeyOf,
  weekRange,
  zonedParts,
  zonedTimeToUtc,
} from "../../shared/dates";
import {
  DAY_ROLLOVER_HOUR,
  type EntryType,
  FOLLOW_UP_DELAY_MINUTES,
  type LocalTime,
  type NudgeKind,
  PAUSE_ALL_AFTER_DAYS,
  type PeriodType,
  POINT_OF_PERIOD,
  QUIET_FOLLOW_UPS_AFTER_DAYS,
  type Routine,
  type Weekday,
} from "../../shared/domain";
import { isSkipped, reviewWindow, type SkippedThrough } from "../../shared/periods";
import type { PushPayload } from "../../shared/push";

export const DUE_WINDOW_MS = 15 * 60_000;

export type NudgeLogKind = NudgeKind | "follow_up" | "review_repeat" | "going_quiet";

export interface NudgeSettings {
  timeZone: string;
  workingDays: readonly Weekday[];
  nudges: Record<NudgeKind, { enabled: boolean; time: LocalTime }>;
  /** Which reflection points are part of the routine; optional ones are never nudged. */
  routine: Routine;
  followUpEnabled: boolean;
  quietHours: { start: LocalTime; end: LocalTime };
  pausedUntil: LocalDate | null;
  autoPaused: boolean;
  lastActiveAt: number | null;
  /** When the going-quiet count last restarted (pause lifted, device subscribed). */
  quietResetAt: number | null;
  createdAt: number;
}

export interface NudgeLogEntry {
  kind: NudgeLogKind;
  targetKey: string;
  sentAt: number;
}

export interface NudgeState {
  /** "YYYY-MM-DD:morning" for every recent entry, draft or done (≥ 3 weeks back). */
  entryKeys: ReadonlySet<string>;
  /** The most recent date with any entry, ever. */
  lastEntryDate: LocalDate | null;
  /** "week:2026-W49" / "month:2026-11" for every review that exists, draft or done. */
  reviewKeys: ReadonlySet<string>;
  /** Review periods the user skipped from Today: no nudge or repeat for them. */
  skipped: SkippedThrough;
  /** Recent nudge log (≥ 2 weeks back). */
  log: readonly NudgeLogEntry[];
}

export interface PlannedNudge {
  kind: NudgeLogKind;
  targetKey: string;
  payload: PushPayload;
  /** Further log rows written with this one (a folded-in review repeat). */
  alsoLog: { kind: NudgeLogKind; targetKey: string }[];
  /** Set autoPaused after sending (going quiet). */
  pauseAfter: boolean;
}

const toMinutes = (t: LocalTime) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Quiet hours may wrap midnight (20:00–07:00). Equal start and end means none. */
export function inQuietHours(
  minutes: number,
  quiet: { start: LocalTime; end: LocalTime },
): boolean {
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  if (start === end) return false;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** The weekly review nudge goes on the week's last working day from Friday on, else Friday. */
export function weeklyNudgeDate(weekKey: string, workingDays: readonly Weekday[]): LocalDate {
  const { from } = weekRange(weekKey);
  for (const offset of [6, 5, 4]) {
    const d = addDays(from, offset);
    if (isWorkingDay(d, workingDays)) return d;
  }
  return addDays(from, 4);
}

/**
 * Consecutive working days with no entry, before today, since the latest of:
 * the last entry, sign-up, and the last restart of the count (quietResetAt:
 * the app opened while auto-paused, or a device subscribed to push). The
 * nudge log is a fallback for pauses lifted before quietResetAt existed.
 */
export function silentWorkingDays(
  today: LocalDate,
  settings: NudgeSettings,
  state: NudgeState,
): number {
  const tz = settings.timeZone;
  const anchors: LocalDate[] = [localDate(settings.createdAt, tz)];
  if (state.lastEntryDate) anchors.push(state.lastEntryDate);
  if (settings.quietResetAt !== null) anchors.push(localDate(settings.quietResetAt, tz));
  const lastQuiet = Math.max(
    0,
    ...state.log.filter((l) => l.kind === "going_quiet").map((l) => l.sentAt),
  );
  if (lastQuiet > 0 && settings.lastActiveAt !== null && settings.lastActiveAt > lastQuiet) {
    anchors.push(localDate(settings.lastActiveAt, tz));
  }
  // Date strings sort chronologically: the latest anchor wins.
  const anchor = anchors.sort().at(-1) ?? today;
  if (settings.workingDays.length === 0) return 0;
  let count = 0;
  for (let d = addDays(today, -1); d > anchor && count < 60; d = addDays(d, -1)) {
    if (isWorkingDay(d, settings.workingDays)) count++;
  }
  return count;
}

const DAILY_COPY = {
  morningShort: { title: "Good morning", body: "A minute to set today's intention." },
  evening: { title: "Winding down", body: "How did today go? Three short questions." },
  followUpTitle: "Still here if you'd like",
  weekly: {
    title: "The week, looking back",
    body: "Your week is ready to review whenever you are.",
  },
  monthlyBody: "A wider look at the month, when you have ten minutes.",
  goingQuiet: {
    title: "We'll go quiet for now",
    body: "Nudges are paused. They start again whenever you come back.",
  },
} as const;

export function planNudges(
  now: number,
  settings: NudgeSettings,
  state: NudgeState,
  subscriptionsCount: number,
): PlannedNudge[] {
  if (subscriptionsCount <= 0 || settings.autoPaused) return [];
  const tz = settings.timeZone;
  const wd = settings.workingDays;
  const today = localDate(now, tz);
  if (settings.pausedUntil && today <= settings.pausedUntil) return [];

  const logged = new Map(state.log.map((l) => [`${l.kind}|${l.targetKey}`, l.sentAt]));
  const isLogged = (kind: NudgeLogKind, key: string) => logged.has(`${kind}|${key}`);
  const hasEntry = (date: LocalDate, type: EntryType) => state.entryKeys.has(`${date}:${type}`);
  // A written or skipped review needs no nudge.
  const reviewHandled = (type: PeriodType, key: string) =>
    state.reviewKeys.has(`${type}:${key}`) || isSkipped(state.skipped, type, key);
  const isDue = (at: number) => at <= now && now - at < DUE_WINDOW_MS;
  const quiet = (at: number) => inQuietHours(localMinutes(at, tz), settings.quietHours);

  const silent = silentWorkingDays(today, settings, state);
  const calendarToday = zonedParts(now, tz).date;
  const days = [addDays(calendarToday, -1), calendarToday];
  const out: PlannedNudge[] = [];

  const plain = (kind: NudgeLogKind, targetKey: string, payload: PushPayload): PlannedNudge => ({
    kind,
    targetKey,
    payload,
    alsoLog: [],
    pauseAfter: false,
  });

  /** Review nudges sent on the working day before `date` and still unanswered. */
  const pendingRepeats = (date: LocalDate) => {
    const repeats: { type: PeriodType; key: string }[] = [];
    for (const l of state.log) {
      if (l.kind !== "weekly" && l.kind !== "monthly") continue;
      const type: PeriodType = l.kind === "weekly" ? "week" : "month";
      // A point made optional after its nudge went out gets no repeat.
      if (!settings.routine[POINT_OF_PERIOD[type]]) continue;
      const sentOn =
        type === "week" ? weeklyNudgeDate(l.targetKey, wd) : lastWorkingDayOfMonth(l.targetKey, wd);
      if (nextWorkingDayAfter(sentOn, wd) !== date) continue;
      if (reviewHandled(type, l.targetKey) || isLogged("review_repeat", `${type}:${l.targetKey}`)) {
        continue;
      }
      if (reviewWindow(type, l.targetKey, tz, wd, now).state !== "open") continue;
      repeats.push({ type, key: l.targetKey });
    }
    return repeats;
  };

  for (const calendarDay of days) {
    for (const kind of ["morning", "evening"] as const) {
      const setting = settings.nudges[kind];
      // Checked before the follow-up too: a point made optional after its
      // nudge went out gets no follow-up.
      if (!settings.routine[kind] || !setting.enabled) continue;
      const at = zonedTimeToUtc(calendarDay, setting.time, tz);
      // A slot before the 04:00 rollover belongs to the previous journal day.
      const target =
        toMinutes(setting.time) < DAY_ROLLOVER_HOUR * 60 ? addDays(calendarDay, -1) : calendarDay;
      if (!isWorkingDay(target, wd)) continue;

      if (isDue(at) && !isLogged(kind, target) && !quiet(at) && !hasEntry(target, kind)) {
        if (silent >= PAUSE_ALL_AFTER_DAYS) {
          const key = `${state.lastEntryDate ?? "never"}:${target}`;
          return [
            {
              ...plain("going_quiet", key, {
                ...DAILY_COPY.goingQuiet,
                url: "/today",
                tag: "tidemark-quiet",
              }),
              pauseAfter: true,
            },
          ];
        }
        if (kind === "morning") {
          const lastWorking = lastWorkingDayBefore(target, wd);
          let { title, body } = hasEntry(lastWorking, "evening")
            ? DAILY_COPY.morningShort
            : {
                title: "Good morning",
                body: `A quick look back at ${lastWorkingDayLabel(target, lastWorking)}, then one thing for today.`,
              };
          const repeats = pendingRepeats(target);
          if (repeats.length > 0) {
            const month = repeats.some((r) => r.type === "month");
            body = `${body} Your ${month ? "month" : "week"} is still there to review, too.`;
          }
          out.push({
            ...plain(kind, target, { title, body, url: "/write/morning", tag: "tidemark-morning" }),
            alsoLog: repeats.map((r) => ({
              kind: "review_repeat" as const,
              targetKey: `${r.type}:${r.key}`,
            })),
          });
        } else {
          out.push(
            plain(kind, target, {
              ...DAILY_COPY.evening,
              url: "/write/evening",
              tag: "tidemark-evening",
            }),
          );
        }
      }

      // The follow-up: one per sent nudge, while the entry is still missing.
      if (
        settings.followUpEnabled &&
        silent < QUIET_FOLLOW_UPS_AFTER_DAYS &&
        isLogged(kind, target) &&
        !hasEntry(target, kind)
      ) {
        const followAt = at + FOLLOW_UP_DELAY_MINUTES * 60_000;
        const key = `${kind}:${target}`;
        if (isDue(followAt) && !isLogged("follow_up", key) && !quiet(followAt)) {
          out.push(
            plain("follow_up", key, {
              title: DAILY_COPY.followUpTitle,
              body: `Your ${kind} reflection is open. No rush.`,
              url: `/write/${kind}`,
              tag: `tidemark-${kind}`,
            }),
          );
        }
      }
    }

    // Reviews.
    const monthKey = monthKeyOf(calendarDay);
    const monthlySetting = settings.nudges.monthly;
    const monthDay = lastWorkingDayOfMonth(monthKey, wd) === calendarDay;
    // An optional monthly doesn't hold back the weekly on the shared day.
    const monthlyToday =
      settings.routine.monthly &&
      monthlySetting.enabled &&
      monthDay &&
      !reviewHandled("month", monthKey);
    // One review nudge a day: once the monthly went out, no weekly that day,
    // even if the month is written or skipped afterwards.
    const monthlySentToday = monthDay && isLogged("monthly", monthKey);

    // The review window opens at 12:00 on the nudge day, so an earlier
    // configured time is sent when the window opens (noon at the earliest).
    const reviewDue = (type: PeriodType, key: string, time: LocalTime) => {
      const window = reviewWindow(type, key, tz, wd, now);
      const at = Math.max(zonedTimeToUtc(calendarDay, time, tz), window.opensAt);
      if (!isDue(at) || quiet(at)) return false;
      return at >= window.opensAt && at < window.closesAt;
    };

    if (monthlyToday && !isLogged("monthly", monthKey)) {
      if (reviewDue("month", monthKey, monthlySetting.time)) {
        out.push(
          plain("monthly", monthKey, {
            title: `${monthName(monthKey)}, looking back`,
            body: DAILY_COPY.monthlyBody,
            url: `/review/month/${monthKey}`,
            tag: "tidemark-monthly",
          }),
        );
      }
    }

    const weekKey = weekKeyOf(calendarDay);
    const weeklySetting = settings.nudges.weekly;
    if (
      settings.routine.weekly &&
      weeklySetting.enabled &&
      !monthlyToday &&
      !monthlySentToday &&
      weeklyNudgeDate(weekKey, wd) === calendarDay &&
      !reviewHandled("week", weekKey) &&
      !isLogged("weekly", weekKey) &&
      reviewDue("week", weekKey, weeklySetting.time)
    ) {
      out.push(
        plain("weekly", weekKey, {
          ...DAILY_COPY.weekly,
          url: `/review/week/${weekKey}`,
          tag: "tidemark-weekly",
        }),
      );
    }
  }

  return out;
}
