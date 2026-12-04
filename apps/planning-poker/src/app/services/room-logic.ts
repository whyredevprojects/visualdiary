// Pure derivations behind RoomService's computed signals (kept free of Angular/Yjs so they
// can be tested as plain functions).
import { POINTS } from "../kinds/core";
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
 * observer's. Point voting predates kinds, so there anything stored as a vote counts as cast.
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
      ([peerId, vote]) =>
        !observers.has(peerId) && (kind === POINTS || parseVote(kind, settings, vote) !== null),
    ),
  );
}

/** Point voting: deduped by name, keeping departed voters until the round is cleared. */
export function pointPlayers(
  online: Player[],
  votes: Record<string, string>,
  names: Record<string, string>,
): Player[] {
  const onlineIds = new Set(online.map((p) => p.peerId));
  // Players who voted and then left: keep them (and their vote) until the round is cleared
  const departed: Player[] = Object.keys(votes)
    .filter((peerId) => !onlineIds.has(peerId))
    .map((peerId) => ({ name: names[peerId] ?? "Unknown", peerId, offline: true }));

  const seen = new Map<string, Player>();
  for (const p of [...online, ...departed]) {
    const existing = seen.get(p.name);
    // Prefer the entry that has voted; otherwise the first (online before departed) wins
    if (!existing || (!votes[existing.peerId] && votes[p.peerId])) {
      seen.set(p.name, p);
    }
  }
  return Array.from(seen.values());
}

/**
 * Fills in missing voter names in history entries. `currentPlayers` are the online players
 * (already deduped by name, as `pointPlayers` does).
 */
export function resolveHistory(
  history: HistoryEntry[],
  currentPlayers: Player[],
  names: Record<string, string>,
): HistoryEntry[] {
  const onlineNameCount = new Map<string, number>();
  for (const p of currentPlayers) {
    onlineNameCount.set(p.name, (onlineNameCount.get(p.name) ?? 0) + 1);
  }

  return history.map((entry) => {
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

    return { ...entry, players: resolvedPlayers };
  });
}
