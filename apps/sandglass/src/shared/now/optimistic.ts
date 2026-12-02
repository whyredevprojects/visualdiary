/**
 * Optimistic punches (pure, unit-tested in test/unit/now-optimistic.test.ts).
 *
 * Every punch is queued before it is sent (see src/client/features/now/outbox.ts). Until the server
 * answers, the screen shows the server's last state with the queued punches
 * applied on top, by the same rules the Worker uses (routes/now.ts), so the
 * clock stops the moment the button is tapped, online or not. The server
 * stays the authority: its answer replaces this guess.
 */

import type { AbsenceDto, SegmentDto, SettingsDto, WorkDayDto } from "../api/common";
import type { NowDto } from "../api/now";
import { workDateOf } from "../domain";
import type { PunchInput } from "../schemas/now";
import { lunchAvailableOn } from "./model";

/** A punch waiting in the outbox. */
export type QueuedPunch = Required<Pick<PunchInput, "clientId" | "action" | "at">> &
  Pick<PunchInput, "backdated" | "tagId" | "note">;

/** A queued punch as stored in the outbox, tagged with the account it belongs to. */
export type OwnedPunch = QueuedPunch & { userId: string };

/**
 * The POST /punch body for a queued punch. It names the owner, so a punch
 * replayed after someone else signed in on this browser is refused (409
 * wrong_user) instead of landing on their timesheet.
 */
export function punchBody(p: OwnedPunch): PunchInput {
  return {
    clientId: p.clientId,
    action: p.action,
    at: p.at,
    ...(p.backdated !== undefined ? { backdated: p.backdated } : {}),
    ...(p.tagId !== undefined ? { tagId: p.tagId } : {}),
    ...(p.note !== undefined ? { note: p.note } : {}),
    expectUserId: p.userId,
  };
}

/** Splits the outbox into the punches `userId` owns and everyone else's. */
export function partitionByOwner<T extends { userId: string }>(
  items: readonly T[],
  userId: string,
): { own: T[]; others: T[] } {
  return {
    own: items.filter((p) => p.userId === userId),
    others: items.filter((p) => p.userId !== userId),
  };
}

/** Ids of rows a queued punch creates, until the server gives real ones. */
export const pendingId = (clientId: string): string => `pending:${clientId}`;
export const isPendingId = (id: string): boolean => id.startsWith("pending:");
/** The punch behind a pending id (a gap absence's id carries a ":gap" suffix). */
export const clientIdOfPending = (id: string): string =>
  id.slice("pending:".length).replace(/:gap$/, "");
/** The gap absence a queued re-clock-in creates (its tag can't ride along with the punch). */
export const isPendingGap = (id: string): boolean => isPendingId(id) && id.endsWith(":gap");

function newSegment(p: QueuedPunch, zone: string): SegmentDto {
  return {
    id: pendingId(p.clientId),
    start: p.at,
    end: null,
    startZone: zone,
    endZone: null,
    source: p.backdated ? "backdated" : "punch",
    edited: p.backdated === true,
    originalStart: null,
    originalEnd: null,
    needsReview: false,
  };
}

function newAbsence(
  p: QueuedPunch,
  values: Pick<AbsenceDto, "kind" | "start" | "end" | "tagId" | "allowanceId"> & { id?: string },
): AbsenceDto {
  return {
    id: values.id ?? pendingId(p.clientId),
    kind: values.kind,
    start: values.start,
    end: values.end,
    tagId: values.tagId,
    note: p.note ?? null,
    allowanceId: values.allowanceId,
    source: "punch",
    edited: false,
    originalStart: null,
    originalEnd: null,
  };
}

/**
 * One punch applied to its day, or the day unchanged when the punch
 * doesn't fit the day's state (the server will refuse it too).
 */
export function applyPunch(day: WorkDayDto, p: QueuedPunch): WorkDayDto {
  const openSeg = day.segments.find((s) => s.end === null);
  const openAbs = day.absences.find((a) => a.end === null);
  const at = p.at;
  const closeSeg = (s: SegmentDto): SegmentDto =>
    s === openSeg ? { ...s, end: at, endZone: day.timeZone } : s;

  switch (p.action) {
    case "clock_in":
    case "back": {
      if (openSeg) return day;
      let absences = day.absences;
      if (openAbs) {
        absences = absences.map((a) => (a === openAbs ? { ...a, end: at } : a));
      } else {
        const ends = [...day.segments, ...day.absences].flatMap((r) =>
          r.end === null ? [] : [r.end],
        );
        const lastEnd = ends.length > 0 ? Math.max(...ends) : null;
        if (lastEnd !== null && at > lastEnd) {
          const gap = newAbsence(p, {
            id: `${pendingId(p.clientId)}:gap`,
            kind: "gap",
            start: lastEnd,
            end: at,
            tagId: null,
            allowanceId: null,
          });
          absences = [...absences, gap];
        }
      }
      return {
        ...day,
        exists: true,
        closedAt: null,
        absences,
        segments: [...day.segments, newSegment(p, day.timeZone)],
      };
    }

    case "lunch":
    case "step_out": {
      if (!openSeg || openAbs || at <= openSeg.start) return day;
      const lunchRule = day.allowances.find((a) => a.builtin === "lunch") ?? null;
      const isLunch = p.action === "lunch";
      const absence = newAbsence(p, {
        kind: isLunch ? "lunch" : "away",
        start: at,
        end: null,
        tagId: isLunch ? (lunchRule?.tagId ?? null) : (p.tagId ?? null),
        allowanceId: isLunch && lunchRule && lunchAvailableOn(day) ? lunchRule.id : null,
      });
      return {
        ...day,
        segments: day.segments.map(closeSeg),
        absences: [...day.absences, absence],
      };
    }

    case "done": {
      if (openSeg) {
        if (at <= openSeg.start) return day;
        return { ...day, segments: day.segments.map(closeSeg), closedAt: at };
      }
      if (openAbs) {
        return {
          ...day,
          absences: day.absences.filter((a) => a !== openAbs),
          closedAt: openAbs.start,
          shortfallTagId: day.shortfallTagId ?? openAbs.tagId,
          shortfallNote: day.shortfallNote ?? openAbs.note,
        };
      }
      return day;
    }
  }
}

/** The server's Now with the queued punches applied, oldest first. */
export function applyQueued(
  now: NowDto,
  queue: readonly QueuedPunch[],
  settings: Pick<SettingsDto, "timeZone" | "rolloverHour">,
): NowDto {
  if (queue.length === 0) return now;
  let week = now.week;
  for (const p of [...queue].sort((a, b) => a.at - b.at)) {
    const date = workDateOf(p.at, settings.timeZone, settings.rolloverHour);
    week = week.map((d) => (d.date === date ? applyPunch(d, p) : d));
  }
  const today = week.find((d) => d.date === now.today);
  return {
    ...now,
    week,
    lunch: today ? { ...now.lunch, available: lunchAvailableOn(today) } : now.lunch,
  };
}
