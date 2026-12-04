// The room socket's custom messages and the shared history entry. Shared between the Angular
// client and the Durable Object (party/server.ts). Keep this file free of Angular / browser-only
// imports.

/** Client → server requests (sent as y-partyserver custom messages). */
export type ClientMessage =
  /**
   * Reveal now: close the round as it is (every round is closed by the server). `kind` is the id
   * of the kind the client saw being played and `round` the round's id (`ROUND_KEY`); the server
   * ignores the request when either has moved on, or the round is already closed.
   */
  | { type: "close"; kind: string; round: string }
  /** Sent on every (re)connect: this client's awareness clientID, so the server knows it's live. */
  | { type: "hello"; clientId: number };

/** Server → client messages. `now` lets clients estimate their clock offset. */
export type ServerMessage = { type: "time"; now: number };

/** One entry of the shared `history` Y.Array: a closed round. */
export interface HistoryEntry {
  /**
   * The entry's own id (written by the server since entries had one), so renaming and deleting
   * it target this entry and nothing else. Older entries have none: they are keyed by `timestamp`.
   */
  id?: string;
  /** The story as recorded; a rename is stored apart, in the `historyStories` map (by key). */
  story: string;
  timestamp: number;
  votes: Record<string, string>;
  players: Record<string, string>;
  // Every round records what it meant when it closed, so the entry reads the same after the kind
  // changes or goes away (see `roundEntry`). Entries written before this (no kindId) aren't
  // migrated.
  /** The kind's id. */
  kindId: string;
  kindTitle: string;
  /** The round's `Summary`. */
  outcome: string;
  line: string;
  /** Vote value → the option's text. */
  labels: Record<string, string>;
  /** Nobody is named: `votes` has made-up keys and `players` is empty. */
  anonymous?: boolean;
  /** The round's first `url` setting. */
  url?: string;
}

/** Validation helpers shared by the server and the client. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/** Parses a client request; returns null for anything malformed. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  if (data["type"] === "hello") {
    return isFiniteNumber(data["clientId"]) ? { type: "hello", clientId: data["clientId"] } : null;
  }
  if (data["type"] === "close") {
    const { kind, round } = data;
    return typeof kind === "string" && typeof round === "string"
      ? { type: "close", kind, round }
      : null;
  }
  return null;
}

/** Parses a server message; returns null for anything malformed. */
export function parseServerMessage(raw: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  if (data["type"] === "time" && isFiniteNumber(data["now"])) {
    return { type: "time", now: data["now"] };
  }
  return null;
}
