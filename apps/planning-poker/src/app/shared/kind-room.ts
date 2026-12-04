// A kind in a room: where it lives in the Yjs doc, which kinds are switched off, and how a
// closed round is recorded. Shared between the Angular client and the Durable Object
// (party/server.ts); keep it free of Angular / browser-only imports.
import type { HistoryEntry } from "./confidence-protocol";
import {
  isAnonymous,
  optionLabels,
  parseKind,
  type ResolvedKind,
  type Settings,
  summarize,
} from "./kind";

// Yjs `session` keys. Clients write them, except that the server writes `stage` (and the
// settings it carries over) when it closes a round of a kind with `next` rules.
/** The kind the room picked, resolved. Missing (older rooms) = point voting. */
export const KIND_KEY = "kind";
/** The kind being played instead, once a `next` rule moved the room on. Cleared by New Round. */
export const STAGE_KEY = "stage";
/** The round's settings (see `parseSettings`), stored as one replaced value. */
export const SETTINGS_KEY = "settings";
/** Whether the room shows plugin kinds. */
export const LABS_KEY = "labs";
/**
 * The `rev` (TeamKindDto) of the saved voting type the room picked, written with it. New Round
 * (and picking it again) takes a newer version from the team's list; never an older one.
 */
export const KIND_REV_KEY = "kindRev";

/**
 * The kill switch: ids of plugin kinds that are off everywhere. Rooms playing one fall back to
 * point voting, and nobody can pick it.
 */
export const DISABLED_KINDS: readonly string[] = [];

/** Plugin kinds that graduated: every room can pick them, without Labs and without its tag. */
export const PROMOTED_KINDS: readonly string[] = [];

const disabled = (kind: ResolvedKind): boolean =>
  DISABLED_KINDS.includes(kind.id) || (kind.next ?? []).some((rule) => disabled(rule.kind));

/** A kind stored in a room, or null for anything a room can't play. */
export function roomKind(raw: unknown): ResolvedKind | null {
  const kind = parseKind(raw);
  return kind && !disabled(kind) ? kind : null;
}

/** The history entry of a closed round. `ballots` (peerId → vote) are the votes that count. */
export function roundEntry(
  kind: ResolvedKind,
  settings: Settings,
  ballots: Record<string, string>,
  players: Record<string, string>,
  story: string,
  timestamp: number,
): HistoryEntry {
  const { outcome, line } = summarize(kind, settings, Object.values(ballots));
  const anonymous = isAnonymous(kind, settings);
  const texts = (type: "text" | "url"): string[] =>
    (kind.settings ?? []).flatMap((field) => {
      const value = field.type === type ? settings[field.key] : undefined;
      return typeof value === "string" && value.trim() ? value.trim() : [];
    });
  const url = texts("url")[0];
  // Sorted and renumbered, an anonymous round keeps its counts and nothing about who voted
  const votes = anonymous
    ? Object.fromEntries(
        Object.values(ballots)
          .sort()
          .map((value, i) => [`a${i + 1}`, value]),
      )
    : ballots;
  return {
    story: story.trim() || (texts("text")[0] ?? ""),
    timestamp,
    votes,
    players: anonymous ? {} : players,
    kindId: kind.id,
    kindTitle: kind.title,
    outcome,
    line,
    labels: optionLabels(kind, settings),
    ...(anonymous ? { anonymous } : {}),
    ...(url ? { url } : {}),
  };
}
