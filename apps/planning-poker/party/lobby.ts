import { type Connection, type ConnectionContext, Server } from "partyserver";
import { isRecord } from "../src/app/shared/confidence-protocol";
import {
  LOBBY_PRESENT_MAX,
  type LobbyLastEnded,
  type LobbyPresence,
  type LobbySession,
  type LobbyState,
} from "../src/app/shared/lobby-protocol";
import { CLOSE_CODES, roomIdOfLobbyChannel, sessionChannelName } from "../src/app/shared/team-api";
import type { Env } from "./api/env";
import { disconnectRooms } from "./api/rooms";
import { endSessionIfLive, type LobbyAccess, lobbyAccess, type SessionRow } from "./api/store";
import { userNames } from "./api/users";
import { USER_ID_HEADER } from "./server";

/**
 * Request header carrying the signed-in user's account name (URI-encoded) into a room lobby.
 * Only the Worker sets it (party/gate.ts strips any copy a client sends), next to USER_ID_HEADER.
 */
export const USER_NAME_HEADER = "x-pp-user-name";

/** A live session ends by itself once the room has been empty this long. */
export const LOBBY_EMPTY_TIMEOUT_MS = 30 * 60_000;
/** Presence changes are broadcast at most this often (joins and leaves in a burst go as one). */
const PRESENCE_DEBOUNCE_MS = 250;
/** Storage key: the session the armed alarm is meant to end (it ends only that one). */
const ALARM_SESSION_KEY = "autoEndSession";
/** WebSocket readyState OPEN. */
const OPEN = 1;

/** What each connection carries in its (hibernation-proof) attachment. */
interface LobbyConnState {
  ppUserId: string;
  ppUserName: string;
  /** Set once onConnect's D1 re-check let the connection in; only admitted ones are present. */
  ppAdmitted: boolean;
}

/** The parts of LobbyState that come from D1 (everything except presence). */
type RoomPart = Pick<LobbyState, "room" | "session" | "lastEnded">;

/**
 * A team room's lobby: one instance per room, named `r-{roomId}` (`lobbyChannelName`), reached at
 * `/parties/room-lobby/r-{roomId}` through party/gate.ts. Everyone on the room page holds a socket
 * here, in the lobby and during a session; the lobby sends them the full `LobbyState` (see
 * src/app/shared/lobby-protocol.ts) on connect and whenever it changes. Clients send nothing.
 *
 * Hibernates: nothing in memory needs to survive. Who is connected lives in each connection's
 * attachment (`LobbyConnState`), the room and its live session are read from D1. The in-memory
 * fields below are caches; a fresh instance rebuilds them.
 *
 * The Worker tells it about D1 changes by RPC (party/api/rooms.ts: `refresh`, `disconnect`,
 * `presentCount`), which partyserver's fetch never routes to. It also owns ending forgotten
 * sessions: when the last socket closes while a session is live, its alarm ends that session
 * LOBBY_EMPTY_TIMEOUT_MS later unless someone came back.
 */
export class RoomLobby extends Server<Env> {
  static override options = { hibernate: true };

  /** The D1 part of the state as last read, or null when not read since this instance started. */
  private roomPart: RoomPart | null = null;
  /** The last frame broadcast to everyone (so an unchanged state isn't sent again). */
  private lastSent: string | null = null;
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;

  override async onConnect(conn: Connection, ctx: ConnectionContext): Promise<void> {
    const roomId = roomIdOfLobbyChannel(this.name);
    const userId = ctx.request.headers.get(USER_ID_HEADER);
    if (roomId === null || !userId) {
      // Defence in depth: the Worker never routes an unauthenticated upgrade or a bad name here.
      this.refuse(conn, CLOSE_CODES.unauthorized, "Sign in required");
      return;
    }
    const state: LobbyConnState = {
      ppUserId: userId,
      ppUserName: decodeName(ctx.request.headers.get(USER_NAME_HEADER)),
      ppAdmitted: false,
    };
    // Recorded before the check below, so a `disconnect` that runs meanwhile finds it.
    conn.setState(state);

    // The gate checked access, but a removal or archive can commit between that check and this
    // connect, and its `disconnect` RPC may already have run. Check again now that the socket is
    // registered: either this read sees the change, or the change came later and its
    // `disconnect` finds this socket.
    let access: LobbyAccess | null;
    try {
      access = await lobbyAccess(this.env.DB, roomId, userId);
    } catch (err) {
      console.error("lobby access check failed", err);
      // 1011: a server error; the client reconnects, through the gate again.
      this.refuse(conn, 1011, "Try again");
      return;
    }
    if (!access || access.archived) {
      this.refuse(conn, CLOSE_CODES.roomGone, "Room is gone");
      return;
    }
    if (!access.member) {
      this.refuse(conn, CLOSE_CODES.removed, "Not in this team");
      return;
    }
    // Closed by `disconnect` (or by the client) while the check ran
    if (conn.readyState !== OPEN) return;
    conn.setState({ ...state, ppAdmitted: true });

    // Someone is here: a forgotten-session alarm no longer applies.
    await this.disarm();

    const changed = this.setRoomPart(await this.readRoomPart(access));
    if (conn.readyState !== OPEN) return;
    this.sendTo(conn, this.currentFrame());
    // Others learn about the room change now, about the new person a moment later.
    if (changed) this.broadcastNow();
    else this.schedulePresence();
  }

  override async onClose(conn: Connection): Promise<void> {
    if (this.admitted(conn).length > 0) {
      this.schedulePresence();
      return;
    }
    // The last person left. If a session is live, end it later unless someone comes back.
    this.cancelPresence();
    this.lastSent = null;
    const roomId = roomIdOfLobbyChannel(this.name);
    if (roomId === null) return;
    try {
      const access = await lobbyAccess(this.env.DB, roomId, "");
      if (access) this.setRoomPart(await this.readRoomPart(access));
      // Someone connected while D1 answered: their onConnect disarms, so don't arm after it.
      if (this.admitted(conn).length > 0) return;
      if (access?.liveSession && !access.archived) await this.arm(access.liveSession.id);
    } catch (err) {
      console.error("lobby close check failed", err);
    }
  }

  override async onAlarm(): Promise<void> {
    const sessionId = await this.ctx.storage.get<string>(ALARM_SESSION_KEY);
    const roomId = roomIdOfLobbyChannel(this.name);
    if (sessionId === undefined || roomId === null || this.admitted().length > 0) {
      await this.disarm();
      return;
    }
    // A D1 failure throws, and the runtime retries the alarm.
    const access = await lobbyAccess(this.env.DB, roomId, "");
    const live = access && !access.archived ? access.liveSession : null;
    if (live && live.id !== sessionId) {
      // Another session went live while the room stayed empty: give that one its own time.
      await this.arm(live.id);
      return;
    }
    if (live) {
      // Conditional: a Resume or End that raced this alarm wins.
      if (await endSessionIfLive(this.env.DB, live.id, null, Date.now())) {
        await disconnectRooms(this.env, [live.id], null);
      }
    }
    await this.ctx.storage.delete(ALARM_SESSION_KEY);
    await this.refresh();
  }

  // --- RPC from the Worker (party/api/rooms.ts). Not reachable over /parties: partyserver's
  // fetch only handles WebSocket upgrades and onRequest, never these methods. ---

  /**
   * Re-reads the room and its live session from D1 and broadcasts the state if it differs from
   * what was last sent. A room that is gone or archived closes every socket with `roomGone`
   * (the Worker normally does that itself with `disconnect`; this covers a lost RPC). With
   * nobody here and a session live, arms the forgotten-session alarm if it isn't armed.
   */
  async refresh(): Promise<void> {
    const roomId = roomIdOfLobbyChannel(this.name);
    if (roomId === null) return;
    const access = await lobbyAccess(this.env.DB, roomId, "");
    if (!access || access.archived) {
      this.roomPart = null;
      this.disconnect(null, CLOSE_CODES.roomGone, "Room is gone");
      return;
    }
    if (this.setRoomPart(await this.readRoomPart(access))) this.broadcastNow();
    if (this.admitted().length === 0 && access.liveSession) {
      const armedFor = await this.ctx.storage.get<string>(ALARM_SESSION_KEY);
      if (armedFor !== access.liveSession.id) await this.arm(access.liveSession.id);
    }
  }

  /**
   * Closes the sockets of `userId` (all their tabs), or every socket when null. Includes sockets
   * still in onConnect's D1 check. Returns how many were closed.
   */
  disconnect(userId: string | null, code: number, reason: string): number {
    let closed = 0;
    for (const conn of this.getConnections()) {
      if (userId !== null && stateOf(conn)?.ppUserId !== userId) continue;
      try {
        conn.close(code, reason);
        closed++;
      } catch (err) {
        console.error("close failed", err);
      }
    }
    return closed;
  }

  /** Distinct people connected (admitted sockets; several tabs count once). */
  presentCount(): number {
    return this.presence().length;
  }

  // --- State ---

  /** Admitted open connections, optionally without `except` (a socket that is closing). */
  private admitted(except?: Connection): Connection[] {
    const result: Connection[] = [];
    for (const conn of this.getConnections()) {
      if (except && (conn === except || conn.id === except.id)) continue;
      if (conn.readyState === OPEN && stateOf(conn)?.ppAdmitted) result.push(conn);
    }
    return result;
  }

  /** Distinct people, in order of their first socket; the name is their latest socket's. */
  private presence(): LobbyPresence[] {
    const byUser = new Map<string, string>();
    for (const conn of this.admitted()) {
      const state = stateOf(conn);
      if (state) byUser.set(state.ppUserId, state.ppUserName);
    }
    return [...byUser].map(([userId, name]) => ({ userId, name }));
  }

  private currentFrame(): string | null {
    if (!this.roomPart) return null;
    const present = this.presence();
    const state: LobbyState = {
      type: "state",
      ...this.roomPart,
      present: present.slice(0, LOBBY_PRESENT_MAX),
      presentCount: present.length,
    };
    return JSON.stringify(state);
  }

  /** Stores the D1 part; true when it differs from what was there. */
  private setRoomPart(part: RoomPart): boolean {
    const changed = JSON.stringify(part) !== JSON.stringify(this.roomPart);
    this.roomPart = part;
    return changed;
  }

  private async readRoomPart(access: LobbyAccess): Promise<RoomPart> {
    const live = access.liveSession;
    const ended = live ? null : access.lastEnded;
    const ids = [live?.created_by, ended?.closed_by].filter((id): id is string => !!id);
    const names = await this.namesOf(ids);
    return {
      room: { id: access.room.id, name: access.room.name },
      session: live ? toLobbySession(live, names) : null,
      lastEnded: ended ? toLastEnded(ended, names) : null,
    };
  }

  /** Account names; people here supply theirs if the accounts service can't be asked. */
  private async namesOf(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    try {
      return await userNames(this.env.ACCOUNTS, ids);
    } catch {
      // userNames logged it. A null name now is corrected by the next refresh.
      return new Map(this.presence().map((p) => [p.userId, p.name]));
    }
  }

  // --- Sending ---

  private sendTo(conn: Connection, frame: string | null): void {
    if (frame === null) return;
    try {
      conn.send(frame);
    } catch (err) {
      console.error("send failed", err);
    }
  }

  /** Sends the current state to everyone admitted, unless it equals the last broadcast. */
  private broadcastNow(): void {
    this.cancelPresence();
    const frame = this.currentFrame();
    if (frame === null || frame === this.lastSent) return;
    this.lastSent = frame;
    for (const conn of this.admitted()) this.sendTo(conn, frame);
  }

  private schedulePresence(): void {
    if (this.presenceTimer !== null) return;
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null;
      void this.broadcastPresence();
    }, PRESENCE_DEBOUNCE_MS);
  }

  private async broadcastPresence(): Promise<void> {
    try {
      if (!this.roomPart) {
        // A fresh instance (after hibernation) hasn't read D1 yet.
        const roomId = roomIdOfLobbyChannel(this.name);
        if (roomId === null) return;
        const access = await lobbyAccess(this.env.DB, roomId, "");
        if (!access || access.archived) return;
        this.setRoomPart(await this.readRoomPart(access));
      }
      this.broadcastNow();
    } catch (err) {
      console.error("presence broadcast failed", err);
    }
  }

  private cancelPresence(): void {
    if (this.presenceTimer === null) return;
    clearTimeout(this.presenceTimer);
    this.presenceTimer = null;
  }

  // --- Forgotten sessions ---

  private async arm(sessionId: string): Promise<void> {
    await this.ctx.storage.put(ALARM_SESSION_KEY, sessionId);
    await this.ctx.storage.setAlarm(Date.now() + LOBBY_EMPTY_TIMEOUT_MS);
  }

  private async disarm(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.delete(ALARM_SESSION_KEY);
  }

  private refuse(conn: Connection, code: number, reason: string): void {
    try {
      conn.close(code, reason);
    } catch (err) {
      console.error("close failed", err);
    }
  }
}

function stateOf(conn: Connection): LobbyConnState | null {
  const s: unknown = conn.state;
  if (!isRecord(s) || typeof s["ppUserId"] !== "string") return null;
  return {
    ppUserId: s["ppUserId"],
    ppUserName: typeof s["ppUserName"] === "string" ? s["ppUserName"] : "",
    ppAdmitted: s["ppAdmitted"] === true,
  };
}

function decodeName(header: string | null): string {
  if (!header) return "";
  try {
    return decodeURIComponent(header);
  } catch {
    return "";
  }
}

function toLobbySession(row: SessionRow, names: Map<string, string>): LobbySession {
  return {
    id: row.id,
    name: row.name,
    channel: sessionChannelName(row.id),
    startedBy: row.created_by,
    startedByName: names.get(row.created_by) ?? null,
    startedAt: row.created_at,
  };
}

function toLastEnded(row: SessionRow, names: Map<string, string>): LobbyLastEnded {
  return {
    id: row.id,
    name: row.name,
    endedByName: row.closed_by ? (names.get(row.closed_by) ?? null) : null,
    auto: row.closed_by === null,
  };
}
