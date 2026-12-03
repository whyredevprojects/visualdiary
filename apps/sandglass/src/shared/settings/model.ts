/** Pure helpers for the settings screens (unit-tested in test/unit/settings-model.test.ts). */

import {
  type LocalDate,
  type PayPeriodConfig,
  payPeriodContaining,
  type ReminderKind,
  shiftPayPeriod,
} from "../domain";

const DAY_LABEL = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** "Thu 10 Dec". */
export function formatDayLabel(date: LocalDate): string {
  return DAY_LABEL.format(new Date(`${date}T12:00:00Z`)).replace(",", "");
}

/** The first due date on or after `today` (the last period's can still be ahead). */
export function nextPayday(config: PayPeriodConfig, today: LocalDate): LocalDate {
  const current = payPeriodContaining(today, config);
  const previous = shiftPayPeriod(current, -1, config);
  return previous.payday >= today ? previous.payday : current.payday;
}

/** The current period and the next due date, in words. */
export function payPeriodSummary(config: PayPeriodConfig, today: LocalDate): string {
  const current = payPeriodContaining(today, config);
  return `This period: ${formatDayLabel(current.start)} – ${formatDayLabel(current.end)}, due ${formatDayLabel(current.payday)}. Next timesheet due: ${formatDayLabel(nextPayday(config, today))}.`;
}

/** "Lunch, 30 min, once a day, Mon–Thu" style summary of an allowance. */
export function describeWeekdays(days: readonly number[]): string {
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 0) return "no days";
  if (sorted.length === 7) return "every day";
  const runs: string[] = [];
  let start = sorted[0] ?? 1;
  let prev = start;
  for (const d of [...sorted.slice(1), 99]) {
    if (d === prev + 1) {
      prev = d;
      continue;
    }
    const a = names[start - 1] ?? "";
    const b = names[prev - 1] ?? "";
    runs.push(start === prev ? a : prev === start + 1 ? `${a}, ${b}` : `${a}–${b}`);
    start = d;
    prev = d;
  }
  return runs.join(", ");
}

/** True when the browser's zone differs from the stored one (offer, never change silently). */
export function zoneDiffers(device: string | null, stored: string): device is string {
  return device !== null && device !== stored;
}

/** Labels and hints for each reminder switch (concept §3 table). */
export const REMINDER_COPY: Record<ReminderKind, { label: string; hint: string }> = {
  clock_in: {
    label: "Forgot to clock in?",
    hint: "15 minutes after your scheduled start, on a working day with no punch and no day off.",
  },
  lunch_over: {
    label: "Lunch is over",
    hint: "When the lunch allowance runs out and you're still out.",
  },
  still_out: { label: "Still out?", hint: "When you've been stepped out for an hour." },
  day_complete: { label: "Day well spent", hint: "When you've used the day's full hours." },
  still_clocked_in: {
    label: "Still clocked in?",
    hint: "An hour after the full day, then once more at 21:00.",
  },
  timesheet_due: {
    label: "Timesheet due",
    hint: "16:00 on the last working day of the timesheet period.",
  },
};
