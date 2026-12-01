/**
 * Pure helpers for jottings on the client: collapsing the list, merging
 * jottings saved only on this device, mapping errors to the right copy, and
 * the safety check that also covers offline saves.
 */

import type { JottingDto } from "../../shared/api";
import { isEntryEditable, localClock, localDate } from "../../shared/dates";
import { LIMITS } from "../../shared/domain";
import { matchesSafetyBackstop } from "../../shared/safety";
import { ApiError } from "./api";
import type { LocalDraft } from "./local-drafts";

export type JottingDraft = Extract<LocalDraft, { kind: "jotting" }>;

/** A jotting as listed: from the server, or still only on this device. */
export interface JottingView extends JottingDto {
  pending: boolean;
}

/** The last `limit` items unless expanded, and how many earlier ones are hidden. */
export function visibleJottings<T>(
  list: readonly T[],
  expanded: boolean,
  limit = 3,
): { shown: T[]; hidden: number } {
  if (expanded || list.length <= limit) return { shown: [...list], hidden: 0 };
  return { shown: list.slice(-limit), hidden: list.length - limit };
}

export function draftToView(d: JottingDraft): JottingView {
  return {
    id: d.id,
    date: d.date,
    localTime: d.localTime,
    occurredAt: d.occurredAt,
    text: d.input.text.trim(),
    private: d.input.private,
    createdAt: d.savedAt,
    updatedAt: d.savedAt,
    pending: true,
  };
}

/**
 * The server's jottings for `date` plus this device's unsynced ones,
 * de-duplicated by id (a draft wins: it is the newer copy until it syncs),
 * oldest first. Jottings deleted on this device but not yet on the server
 * are left out.
 */
export function mergePending(
  server: readonly JottingDto[],
  local: readonly LocalDraft[],
  date: string,
): JottingView[] {
  const deleted = new Set(local.filter((d) => d.kind === "jottingDelete").map((d) => d.id));
  const pending = local
    .filter((d): d is JottingDraft => d.kind === "jotting" && d.date === date && !deleted.has(d.id))
    .map(draftToView);
  const ids = new Set(pending.map((p) => p.id));
  return [
    ...server
      .filter((j) => !ids.has(j.id) && !deleted.has(j.id))
      .map((j) => ({ ...j, pending: false })),
    ...pending,
  ].sort((a, b) => a.occurredAt - b.occurredAt);
}

/**
 * Whether a failed jotting sync should keep the device copy for another
 * try. Only errors that can never succeed drop it: a bad request (400) or an
 * id another account holds. Everything else (offline, a server fault, an
 * expired session, rate limiting, the daily cap) keeps it.
 */
export function keepJottingDraft(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return !(error.status === 400 || error.code === "jotting_id_taken");
}

export type JotErrorKind = "offline" | "cap" | "too_old" | "gone" | "other";

export function jotErrorKind(error: unknown, online = true): JotErrorKind {
  if (!(error instanceof ApiError)) return online ? "other" : "offline";
  if (error.isNetwork || !online) return "offline";
  if (error.code === "jotting_daily_cap") return "cap";
  if (error.code === "jotting_too_old") return "too_old";
  if (error.status === 404) return "gone";
  return "other";
}

/** Show the support card: the server said so, or the text matches here (covers offline). */
export function needsSupport(text: string, serverFlag: boolean): boolean {
  return serverFlag || matchesSafetyBackstop(text);
}

/**
 * A jotting kept on this device, placed in time exactly as the server would
 * place it: journal date and clock from the settings zone, not the device's.
 */
export function newJottingDraft(
  userId: string,
  id: string,
  text: string,
  priv: boolean,
  timeZone: string,
  now = Date.now(),
): JottingDraft {
  return {
    kind: "jotting",
    userId,
    id,
    date: localDate(now, timeZone),
    localTime: localClock(now, timeZone),
    occurredAt: now,
    input: { text: text.trim(), private: priv },
    savedAt: now,
  };
}

export const jottingCountLabel = (n: number) => (n === 1 ? "1 jotting" : `${n} jottings`);

/** Jottings can be edited for as long as entries can; deleting has no limit. */
export function isJottingEditable(date: string, today: string): boolean {
  return isEntryEditable(date, today, LIMITS.editableDaysBack);
}

/** A stable ISO string for `<time dateTime>`. */
export const jottingDateTime = (j: { occurredAt: number }) => new Date(j.occurredAt).toISOString();
