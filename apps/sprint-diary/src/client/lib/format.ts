import type { IsoDate } from "../../shared/dates";

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  timeZone: "UTC",
});
const longFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const rangeFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

const asDate = (iso: IsoDate) => new Date(`${iso}T00:00:00Z`);

/** "Mon 2" */
export const formatDay = (iso: IsoDate) => dayFormat.format(asDate(iso));
/** "Mon 2 Mar" */
export const formatDayLong = (iso: IsoDate) => longFormat.format(asDate(iso));
/** "Mon" */
export const formatWeekday = (iso: IsoDate) => weekdayFormat.format(asDate(iso));
/** "2 – 13 Mar" */
export const formatRange = (start: IsoDate, end: IsoDate) =>
  rangeFormat.formatRange(asDate(start), asDate(end));

export function formatSpan(start: IsoDate, end: IsoDate): string {
  return start === end ? formatDayLong(start) : `${formatDayLong(start)} – ${formatDayLong(end)}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function percent(part: number, total: number): string {
  return total === 0 ? "–" : `${Math.round((part / total) * 100)}%`;
}
