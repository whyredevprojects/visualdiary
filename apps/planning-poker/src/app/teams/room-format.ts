// Wording and formatting shared by the team page and the room page (rooms-ux.md, sections 3–4).
import { plural } from "../shared/format";
import type { TeamRoomDto, TeamSessionDto } from "../shared/team-api";

/** Team and room details refresh this often while the page is visible (counts, live state). */
export const REFRESH_MS = 30_000;

/** The room page refetches the team's voting types on refocus at most this often. */
export const KINDS_REFRESH_MS = 60_000;

const dayMonth = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "2 Dec" in the viewer's locale, with the year when it isn't this year. */
export function formatDay(ms: number, now = Date.now()): string {
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return (sameYear ? dayMonth : dayMonthYear).format(ms);
}

/** The Start card's prefilled session name: "Checkout · 4 Dec". */
export const defaultSessionName = (roomName: string, now = Date.now()): string =>
  `${roomName} · ${dayMonth.format(now)}`;

/** "48 min", "1 h 10 min", "2 h", "under a minute" (rounded to minutes). */
export function formatDuration(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "under a minute";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Up to two initials for an avatar: "Dana Kim" → "DK", "priya" → "P". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters
    .map((w) => [...(w ?? "")][0] ?? "")
    .join("")
    .toUpperCase();
}

/** How a room's row describes it, in the order of section 3 (first match wins). */
export interface RoomStatus {
  kind: "live" | "waiting" | "history" | "new";
  text: string;
  /** For the row's accessible name: "live, 5 people". */
  spoken: string;
}

export function roomStatus(room: TeamRoomDto, now = Date.now()): RoomStatus {
  if (room.liveSession) {
    const who =
      room.present === null
        ? null
        : room.present === 0
          ? "nobody here"
          : plural(room.present, "person", "people");
    return {
      kind: "live",
      text: who ? `Live · ${who}` : "Live",
      spoken: who ? `live, ${who}` : "live",
    };
  }
  if (room.present) {
    const text = `${room.present} waiting`;
    return { kind: "waiting", text, spoken: text };
  }
  if (room.lastSessionAt !== null) {
    const text = `Last session ${formatDay(room.lastSessionAt, now)} · ${plural(room.sessionCount, "session")}`;
    return { kind: "history", text, spoken: text };
  }
  return { kind: "new", text: "No sessions yet", spoken: "no sessions yet" };
}

/** A history row's second line: "2 Dec, 14:05 · 48 min · started by Dana". */
export function sessionSummary(s: TeamSessionDto, formatDateTime: (ms: number) => string): string {
  const parts = [formatDateTime(s.createdAt)];
  if (s.closedAt !== null) parts.push(formatDuration(s.closedAt - s.createdAt));
  parts.push(`started by ${s.createdByName ?? "a former member"}`);
  if (s.closedAt !== null && s.closedBy === null) parts.push("ended automatically");
  return parts.join(" · ");
}

/** The room's permanent link. */
export const roomUrl = (teamId: string, roomId: string): string =>
  `${location.origin}/team/${teamId}/room/${roomId}`;

/** Copies text; false when the clipboard isn't available or refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
