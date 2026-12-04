// The room socket's custom messages and the shared history entry. Shared between the Angular
// client and the Durable Object (party/server.ts). Keep this file free of Angular / browser-only
// imports.

/** Client → server requests (sent as y-partyserver custom messages). */
export type ClientMessage =
  /**
   * Reveal now, for a kind whose rounds the server closes (`closeWhen`). `kind` is the id of the
   * kind the client saw being played; the server ignores the request for any other.
   */
  | { type: "close"; kind: string }
  /** Sent on every (re)connect: this client's awareness clientID, so the server knows it's live. */
  | { type: "hello"; clientId: number };

/** Server → client messages. `now` lets clients estimate their clock offset. */
export type ServerMessage = { type: "time"; now: number };

/** One entry of the shared `history` Y.Array: a closed round. */
export interface HistoryEntry {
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
    return typeof data["kind"] === "string" ? { type: "close", kind: data["kind"] } : null;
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
