/**
 * The Worker's side of the room Durable Objects: closing sockets and counting people, by RPC
 * (`PlanningPoker.disconnect` / `participantCount`). RPC isn't reachable over /parties.
 */

import { describeError } from "@workspace/accounts/server";
import { CLOSE_CODES, teamRoomName } from "../../src/app/shared/team-api";
import type { Env } from "./env";

const room = (env: Env, sessionId: string) => env.PlanningPoker.getByName(teamRoomName(sessionId));

/**
 * Closes sockets in the given sessions' rooms: everyone's, or only `userId`'s. Runs after the
 * database change that took the access away, so a reconnect is refused by the gate. Failures
 * are logged, never thrown: the database change already happened.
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
      try {
        await room(env, id).disconnect(userId, code, reason);
      } catch (error) {
        console.error("Room disconnect failed", describeError(error));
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
