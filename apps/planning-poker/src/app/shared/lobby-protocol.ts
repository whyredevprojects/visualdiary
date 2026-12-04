// The room lobby's WebSocket protocol (party `room-lobby`, channel `r-{roomId}`), shared by the
// Angular client (LobbyService) and the RoomLobby Durable Object.
// Keep this file free of Angular / browser-only imports.

import { isFiniteNumber, isRecord } from "./confidence-protocol";

/** `LobbyState.present` lists at most this many people; `presentCount` counts everyone. */
export const LOBBY_PRESENT_MAX = 50;

/** A session as the lobby announces it: the one to be in. */
export interface LobbySession {
  id: string;
  name: string;
  /** The session channel to connect to in PARTY (`t-{id}`, `sessionChannelName(id)`). */
  channel: string;
  /** User id of whoever started the session (its `createdBy`; a resume doesn't change it). */
  startedBy: string;
  /** That account's name, or null if it no longer exists. */
  startedByName: string | null;
  /** The session's `createdAt` (epoch ms). */
  startedAt: number;
}

/** The session that ended last, for the "… ended by Dana" line in the lobby. */
export interface LobbyLastEnded {
  id: string;
  name: string;
  /** Who pressed End, or null when it ended automatically or the account is gone. */
  endedByName: string | null;
  /** True when it ended by itself (the room was empty for 30 minutes, or the migration). */
  auto: boolean;
}

/** One person connected to the room (one entry however many tabs they have). */
export interface LobbyPresence {
  userId: string;
  /** The account name the Worker attached at connect. */
  name: string;
}

/**
 * Server → client, as a JSON text frame. The only message type, always the full state. Sent to
 * a connection when it opens, and to everyone when presence changes (debounced about 250 ms),
 * when a session starts or ends, and when the room is renamed. Client → server: nothing.
 */
export interface LobbyState {
  type: "state";
  room: { id: string; name: string };
  /** The live session to be in, or null: show the lobby. */
  session: LobbySession | null;
  /** Set on the first state after a session ended, and kept until the next one starts. */
  lastEnded: LobbyLastEnded | null;
  /** Distinct people connected, by name; at most LOBBY_PRESENT_MAX. */
  present: LobbyPresence[];
  /** Distinct people connected (may exceed `present.length`). */
  presentCount: number;
}

const isString = (v: unknown): v is string => typeof v === "string";
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === "string";

function parseSession(v: unknown): LobbySession | null | undefined {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  const { id, name, channel, startedBy, startedByName, startedAt } = v;
  if (
    !isString(id) ||
    !isString(name) ||
    !isString(channel) ||
    !isString(startedBy) ||
    !isNullableString(startedByName) ||
    !isFiniteNumber(startedAt)
  ) {
    return undefined;
  }
  return { id, name, channel, startedBy, startedByName, startedAt };
}

function parseLastEnded(v: unknown): LobbyLastEnded | null | undefined {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  const { id, name, endedByName, auto } = v;
  if (!isString(id) || !isString(name) || !isNullableString(endedByName)) return undefined;
  if (typeof auto !== "boolean") return undefined;
  return { id, name, endedByName, auto };
}

function parsePresent(v: unknown): LobbyPresence[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const present: LobbyPresence[] = [];
  for (const p of v) {
    if (!isRecord(p) || !isString(p["userId"]) || !isString(p["name"])) return undefined;
    present.push({ userId: p["userId"], name: p["name"] });
  }
  return present;
}

/**
 * Parses a lobby frame. Returns null for anything that isn't a well-formed `LobbyState` (bad
 * JSON, another type, a missing or mistyped field), so a client never acts on half a state.
 * Unknown extra fields are ignored and dropped, so the server may add fields later.
 */
export function parseLobbyState(raw: string): LobbyState | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || data["type"] !== "state") return null;
  const room = data["room"];
  if (!isRecord(room) || !isString(room["id"]) || !isString(room["name"])) return null;
  const session = parseSession(data["session"]);
  const lastEnded = parseLastEnded(data["lastEnded"]);
  const present = parsePresent(data["present"]);
  const presentCount = data["presentCount"];
  if (session === undefined || lastEnded === undefined || present === undefined) return null;
  if (!isFiniteNumber(presentCount) || !Number.isInteger(presentCount) || presentCount < 0) {
    return null;
  }
  return {
    type: "state",
    room: { id: room["id"], name: room["name"] },
    session,
    lastEnded,
    present,
    presentCount,
  };
}
