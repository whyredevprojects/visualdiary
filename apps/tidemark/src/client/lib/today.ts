/** Which card leads on Today (concept §5). Pure: unit-tested in today.test.ts. */

import type { EntryDto, SettingsDto } from "../../shared/api";
import {
  DAY_ROLLOVER_HOUR,
  DEFAULT_ROUTINE,
  type EntryType,
  type Routine,
} from "../../shared/domain";

export type EntryState = "none" | "draft" | "done";

export function entryState(entry: EntryDto | null): EntryState {
  if (!entry) return "none";
  return entry.status === "done" ? "done" : "draft";
}

/**
 * The person's routine: which reflection points Tidemark offers on its own.
 * The one place the client falls back to the default, for settings cached
 * before the field existed.
 */
export function routineOf(settings: Pick<Partial<SettingsDto>, "routine">): Routine {
  return settings.routine ?? DEFAULT_ROUTINE;
}

/**
 * Morning leads before 12:00 if not done, evening after 15:00 if not done,
 * otherwise whichever is still open. Hours before the 04:00 rollover still
 * belong to the previous evening. Only entries in the routine take part:
 * an optional one never leads. null when no routine entry is still open.
 */
export function primaryEntry(
  hour: number,
  morning: EntryState,
  evening: EntryState,
  routine: Pick<Routine, "morning" | "evening">,
): EntryType | null {
  const h = hour < DAY_ROLLOVER_HOUR ? hour + 24 : hour;
  const morningOpen = routine.morning && morning !== "done";
  const eveningOpen = routine.evening && evening !== "done";
  if (!morningOpen && !eveningOpen) return null;
  if (h < 12 && morningOpen) return "morning";
  if (h >= 15 && eveningOpen) return "evening";
  return morningOpen ? "morning" : "evening";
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
