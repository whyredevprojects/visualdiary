/** Which card leads on Today (concept §5). Pure: unit-tested in today.test.ts. */

import type { EntryDto } from "../../shared/api";
import { DAY_ROLLOVER_HOUR, type EntryType } from "../../shared/domain";

export type EntryState = "none" | "draft" | "done";

export function entryState(entry: EntryDto | null): EntryState {
  if (!entry) return "none";
  return entry.status === "done" ? "done" : "draft";
}

/**
 * Morning leads before 12:00 if not done, evening after 15:00 if not done,
 * otherwise whichever is still open. Hours before the 04:00 rollover still
 * belong to the previous evening. null when both are done.
 */
export function primaryEntry(
  hour: number,
  morning: EntryState,
  evening: EntryState,
): EntryType | null {
  const h = hour < DAY_ROLLOVER_HOUR ? hour + 24 : hour;
  if (morning === "done" && evening === "done") return null;
  if (h < 12 && morning !== "done") return "morning";
  if (h >= 15 && evening !== "done") return "evening";
  if (morning !== "done") return "morning";
  return "evening";
}

/** Local hour on this device in a given IANA zone. */
export function hourInZone(now: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone,
    }).formatToParts(now);
    const hour = parts.find((p) => p.type === "hour")?.value;
    return hour ? Number(hour) : now.getHours();
  } catch {
    return now.getHours();
  }
}
