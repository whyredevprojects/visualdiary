/**
 * The Worker's side of the Durable Objects: closing sockets and counting people, by RPC. Session
 * channels (`PlanningPoker.disconnect` / `participantCount`) and room lobbies (`RoomLobby`,
 * `refresh` / `disconnect` / `presentCount`). RPC isn't reachable over /parties.
 */

import { describeError } from "@workspace/accounts/app";
import { CLOSE_CODES, lobbyChannelName, sessionChannelName } from "../../src/app/shared/team-api";
import type { Env } from "./env";

const room = (env: Env, sessionId: string) =>
  env.PlanningPoker.getByName(sessionChannelName(sessionId));

/** Attempts per room for `disconnectRooms` (an RPC can fail if the room's instance resets). */
const DISCONNECT_ATTEMPTS = 3;

/**
 * Closes sockets in the given sessions' rooms: everyone's, or only `userId`'s. Runs after the
 * database change that took the access away, so a reconnect is refused by the gate, and a
 * connect already past the gate is refused by the room itself (it re-checks D1 in onConnect).
 * Each room is tried a few times; a room that still fails is logged, not thrown: the database
 * change already happened.
 */
export async function disconnectRooms(
  env: Env,
  sessionIds: readonly string[],
  userId: string | null,
): Promise<void> {
  const [code, reason] =
    userId === null
      ? [CLOSE_CODES.sessionClosed, "Session closed"]
      : [CLOSE_CODES.removed, "No longer in this team"];
  await Promise.all(
    sessionIds.map(async (id) => {
      for (let attempt = 1; attempt <= DISCONNECT_ATTEMPTS; attempt++) {
        try {
          // A fresh stub per attempt: a stub that saw an error may be broken for good.
          await room(env, id).disconnect(userId, code, reason);
          return;
        } catch (error) {
          if (attempt === DISCONNECT_ATTEMPTS) {
            console.error("Room disconnect failed", describeError(error));
          }
        }
      }
    }),
  );
}

/** Live participant counts per session id (null where a room didn't answer). */
export async function participantCounts(
  env: Env,
  sessionIds: readonly string[],
): Promise<Map<string, number | null>> {
  const entries = await Promise.all(
    sessionIds.map(async (id): Promise<[string, number | null]> => {
      try {
        return [id, await room(env, id).participantCount()];
      } catch (error) {
        console.error("Participant count failed", describeError(error));
        return [id, null];
      }
    }),
  );
  return new Map(entries);
}

// --- Room lobbies (RoomLobby, party/lobby.ts) ---

const lobby = (env: Env, roomId: string) => env.RoomLobby.getByName(lobbyChannelName(roomId));

/**
 * Runs `call` up to DISCONNECT_ATTEMPTS times (the caller makes a fresh stub per attempt: a stub
 * that saw an error may be broken for good). Logs the last failure; never throws.
 */
async function withRetries(message: string, call: () => Promise<unknown>): Promise<void> {
  for (let attempt = 1; attempt <= DISCONNECT_ATTEMPTS; attempt++) {
    try {
      await call();
      return;
    } catch (error) {
      if (attempt === DISCONNECT_ATTEMPTS) console.error(message, describeError(error));
    }
  }
}

/** The close codes the Worker asks a lobby to close sockets with. */
export type LobbyCloseCode = typeof CLOSE_CODES.removed | typeof CLOSE_CODES.roomGone;

/**
 * Tells room `roomId`'s lobby (`RoomLobby` instance `lobbyChannelName(roomId)`) to re-read the
 * room and its live session from D1 (`store.lobbyAccess`) and broadcast the new `LobbyState` to
 * everyone connected, if it differs from what it last sent. Carries no payload, so a late or
 * reordered call can only make the lobby late, never wrong.
 *
 * Call it after the D1 write, for: a session started or resumed, a session ended (after
 * `disconnectRooms` on its channel), a room renamed.
 *
 * Retried like `disconnectRooms` (a fresh stub per attempt, up to 3 attempts). Never throws: a
 * lobby that still fails is logged (`describeError`), because the D1 change already happened
 * and the room page's 30-second poll covers it. Resolves once the lobby has answered or the
 * attempts are used up. Waking an idle lobby with no connections is fine (it just has nobody to
 * tell).
 */
export async function refreshLobby(env: Env, roomId: string): Promise<void> {
  await withRetries("Lobby refresh failed", () => lobby(env, roomId).refresh());
}

/**
 * Closes sockets in the given rooms' lobbies: everyone's (`userId` null) or only `userId`'s (all
 * of that user's tabs). Runs after the D1 change that took the access away, so a reconnect is
 * refused by the gate and a connect already past the gate is refused by the lobby's own D1
 * re-check in `onConnect`.
 *
 * Pairings used by the API (section 9 of docs/planning-poker/rooms-ux.md):
 * - member left or was removed: `(teamRoomIds, userId, CLOSE_CODES.removed)`, alongside
 *   `disconnectRooms` for the team's live session channels;
 * - room archived or deleted: `([roomId], null, CLOSE_CODES.roomGone)`, after ending its live
 *   session (`store.endSessionIfLive` + `disconnectRooms`);
 * - team deleted: `(teamRoomIds, null, CLOSE_CODES.roomGone)`.
 *
 * The reason text is chosen here ("No longer in this team" / "Room is gone"). Rooms are handled
 * concurrently, each retried up to 3 times; never throws (failures are logged), like
 * `disconnectRooms`. An empty `roomIds` resolves immediately.
 */
export async function disconnectLobbies(
  env: Env,
  roomIds: readonly string[],
  userId: string | null,
  code: LobbyCloseCode,
): Promise<void> {
  const reason = code === CLOSE_CODES.removed ? "No longer in this team" : "Room is gone";
  await Promise.all(
    roomIds.map((id) =>
      withRetries("Lobby disconnect failed", () => lobby(env, id).disconnect(userId, code, reason)),
    ),
  );
}

/**
 * Distinct people connected to each room right now (lobby sockets, i.e. everyone on the room
 * page, in the lobby or in a session), by RPC `RoomLobby.presentCount()`. The result has exactly
 * one entry per given room id; the value is null where a lobby didn't answer (one attempt, the
 * error is logged, never thrown), like `participantCounts`. Feeds `TeamRoomDto.present`; call
 * it for non-archived rooms only. Asking does not create presence or keep a lobby awake.
 */
export async function lobbyPresentCounts(
  env: Env,
  roomIds: readonly string[],
): Promise<Map<string, number | null>> {
  const entries = await Promise.all(
    roomIds.map(async (id): Promise<[string, number | null]> => {
      try {
        return [id, await lobby(env, id).presentCount()];
      } catch (error) {
        console.error("Lobby present count failed", describeError(error));
        return [id, null];
      }
    }),
  );
  return new Map(entries);
}
