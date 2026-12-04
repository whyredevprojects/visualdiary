// Pure derivations behind RoomService's computed signals (kept free of Angular/Yjs so they
// can be tested as plain functions).
import { parseVote, type ResolvedKind, type Settings } from "../shared/kind";
import type { HistoryEntry } from "../shared/room-protocol";

export interface Player {
  name: string;
  peerId: string;
  observer?: boolean;
  /** True for a player who left the room but whose vote is kept for this round. */
  offline?: boolean;
}

/**
 * The votes that count in a round (peerId → vote): one of the round's options, and not an
 * observer's.
 */
export function roundBallots(
  kind: ResolvedKind,
  settings: Settings,
  votes: Record<string, string>,
  players: Player[],
): Record<string, string> {
  const observers = new Set(players.filter((p) => p.observer).map((p) => p.peerId));
  return Object.fromEntries(
    Object.entries(votes).filter(
      ([peerId, vote]) => !observers.has(peerId) && parseVote(kind, settings, vote) !== null,
    ),
  );
}

/**
 * The room's players, one per peerId (several tabs of one browser share it and count once, as
 * the server counts them; observing in any tab makes them an observer), keeping departed voters
 * until the round is cleared. Two people who chose the same name are two players.
 */
export function roomPlayers(
  online: Player[],
  votes: Record<string, string>,
  names: Record<string, string>,
): Player[] {
  const byPeer = new Map<string, Player>();
  for (const p of online) {
    const existing = byPeer.get(p.peerId);
    if (!existing) byPeer.set(p.peerId, p);
    else if (p.observer && !existing.observer)
      byPeer.set(p.peerId, { ...existing, observer: true });
  }
  // Players who voted and then left: keep them (and their vote) until the round is cleared
  for (const peerId of Object.keys(votes)) {
    if (!byPeer.has(peerId)) {
      byPeer.set(peerId, { name: names[peerId] ?? "Unknown", peerId, offline: true });
    }
  }
  return Array.from(byPeer.values());
}

/** A history entry as the room shows it, with `key`: unique in the list, stable across edits. */
export interface HistoryRow extends HistoryEntry {
  key: string;
}

/**
 * Each entry's key: its `id`, or for an entry written before entries had one, its timestamp
 * (`t<ms>`, with `#2`, `#3`… for later entries with the same timestamp).
 */
export function historyKeys(history: readonly HistoryEntry[]): string[] {
  const seen = new Map<string, number>();
  return history.map((entry) => {
    const base = entry.id ?? `t${entry.timestamp}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

/**
 * The history as the room shows it: each entry keyed (see `historyKeys`), with its story as
 * renamed (`stories`: key → story) and missing voter names filled in. `currentPlayers` are the
 * online players.
 */
export function resolveHistory(
  history: HistoryEntry[],
  currentPlayers: Player[],
  names: Record<string, string>,
  stories: Record<string, string> = {},
): HistoryRow[] {
  const keys = historyKeys(history);
  const onlineNameCount = new Map<string, number>();
  for (const p of currentPlayers) {
    onlineNameCount.set(p.name, (onlineNameCount.get(p.name) ?? 0) + 1);
  }

  return history.map((entry, i) => {
    const key = keys[i] ?? "";
    const story = stories[key];
    const resolvedPlayers: Record<string, string> = { ...entry.players };

    for (const peerId of Object.keys(entry.votes)) {
      if (resolvedPlayers[peerId]) continue;
      if (names[peerId]) {
        resolvedPlayers[peerId] = names[peerId];
        continue;
      }

      for (const p of currentPlayers) {
        if (onlineNameCount.get(p.name) !== 1) continue;
        if (p.peerId !== peerId) continue;

        const oldEntry = Object.entries(entry.players).find(([, n]) => n === p.name);
        if (oldEntry) {
          // Don't give the name to a second voter while its original owner is online
          const [oldPeerId] = oldEntry;
          const oldPeerOnline = currentPlayers.some((cp) => cp.peerId === oldPeerId);
          if (oldPeerOnline) continue;
        }

        resolvedPlayers[peerId] = p.name;
        break;
      }
    }

    return {
      ...entry,
      ...(typeof story === "string" ? { story } : {}),
      players: resolvedPlayers,
      key,
    };
  });
}
