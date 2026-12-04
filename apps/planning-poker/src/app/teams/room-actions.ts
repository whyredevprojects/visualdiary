// Confirm wording and error handling for the room menu's actions, shared by the team page and
// the room page (rooms-ux.md, section 6 "Room management rules").
import { ApiError, errorMessage } from "../services/team-api.service";
import { plural } from "../shared/format";
import type { TeamRoomDto } from "../shared/team-api";
import type { PendingConfirm } from "./confirm-dialog";

/** `live`: whether a session is live in the room right now (defaults to the room's DTO). */
export function archiveConfirm(
  room: TeamRoomDto,
  run: () => Promise<void>,
  live = room.liveSession !== null,
): PendingConfirm {
  const ending = live ? " The live session will end." : "";
  return {
    title: `Archive ${room.name}?`,
    message: `It leaves the room list. Its history is kept and you can unarchive it any time.${ending}`,
    confirmLabel: "Archive room",
    variant: "brand",
    run,
  };
}

export function deleteConfirm(
  room: TeamRoomDto,
  run: () => Promise<void>,
  live = room.liveSession !== null,
): PendingConfirm {
  const sessions = room.sessionCount + (live ? 1 : 0);
  return {
    title:
      sessions > 0
        ? `Delete ${room.name} and its ${plural(sessions, "session")}?`
        : `Delete ${room.name}?`,
    message: "This can't be undone.",
    confirmLabel: "Delete room",
    run,
  };
}

/** The message for a room-name form: the API's field error when it has one. */
export function nameError(err: unknown): string {
  if (err instanceof ApiError && err.fields["name"]) return err.fields["name"];
  return errorMessage(err);
}
