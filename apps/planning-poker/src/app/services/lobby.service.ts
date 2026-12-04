import { Injectable, type Signal, signal } from "@angular/core";
import type { LobbyState } from "../shared/lobby-protocol";

export type {
  LobbyLastEnded,
  LobbyPresence,
  LobbySession,
  LobbyState,
} from "../shared/lobby-protocol";

/**
 * The lobby socket's connection state.
 * - `connecting`: no socket has opened yet since the last `connect()` (also the initial value
 *   and the value after `disconnect()`).
 * - `open`: the socket is open (a `state` frame arrives right after opening).
 * - `reconnecting`: the socket closed with a code that isn't final (network, server restart, a
 *   refused upgrade) and the service is retrying with backoff. Also the value once `ended` is
 *   set (the socket is closed and stays closed).
 */
export type LobbyStatus = "connecting" | "open" | "reconnecting";

/**
 * Why the lobby closed this client's socket for good. Maps from the close code:
 * `CLOSE_CODES.removed` (4403) → `removed` (left or removed from the team),
 * `CLOSE_CODES.roomGone` (4404) → `gone` (room archived or deleted, or team deleted),
 * `CLOSE_CODES.unauthorized` (4401) → `unauthorized` (signed out).
 */
export type LobbyEnd = "removed" | "gone" | "unauthorized";

/**
 * The room page's lobby socket (party `LOBBY_PARTY`, channel `lobbyChannelName(roomId)`, host
 * `environment.partyHost`), on `partysocket` with its reconnect/backoff. The page keeps it open
 * for as long as it is open, in the lobby and during a session, and derives its view from
 * `state`. Receive-only: the client never sends anything.
 *
 * Not provided in root: the room page lists it in its component `providers`, so each room page
 * gets its own instance; it closes its socket when that injector is destroyed (DestroyRef).
 *
 * Step 0: signatures only. Package B implements it; components test against
 * `createLobbyServiceStub()` (src/testing/lobby-service-stub.ts), which must stay in step with
 * this class's public surface.
 */
@Injectable()
export class LobbyService {
  private readonly stateSignal = signal<LobbyState | null>(null);
  private readonly statusSignal = signal<LobbyStatus>("connecting");
  private readonly endedSignal = signal<LobbyEnd | null>(null);

  /**
   * The latest well-formed state the lobby sent (`parseLobbyState`; malformed frames are
   * ignored), or null before the first one after `connect()`. Kept while reconnecting and after
   * `ended` is set, so the page doesn't flicker; replaced by the first state of the next
   * connection. Reset to null by `connect()` to another room and by `disconnect()`.
   */
  readonly state: Signal<LobbyState | null> = this.stateSignal.asReadonly();

  /** The socket's connection state; see `LobbyStatus`. */
  readonly status: Signal<LobbyStatus> = this.statusSignal.asReadonly();

  /**
   * Set when the server closed the socket with a final close code (see `LobbyEnd`); the service
   * then stops reconnecting, and the page asks the API what happened. Null otherwise. Reset to
   * null by `connect()` and `disconnect()`.
   */
  readonly ended: Signal<LobbyEnd | null> = this.endedSignal.asReadonly();

  /**
   * Opens the lobby socket for room `roomId` (a lowercase UUID) and keeps it open, reconnecting
   * after non-final closes, until `disconnect()`, a final close code, or destruction.
   *
   * Sets `status` to `connecting` and `ended` to null. Calling it again with the same room
   * while connected (or reconnecting) is a no-op; with another room, or after `ended` was set,
   * it closes the current socket first, resets `state` to null (other room only) and connects
   * afresh. Never throws for network errors: they show in `status`.
   */
  connect(_roomId: string): void {
    throw new Error("not implemented");
  }

  /**
   * Closes the socket and stops reconnecting. Resets `state` and `ended` to null and `status`
   * to `connecting`. Idempotent; safe to call before `connect()`.
   */
  disconnect(): void {
    throw new Error("not implemented");
  }
}
