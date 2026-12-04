import { signal } from "@angular/core";
import { vi } from "vitest";
import type { LobbyEnd, LobbyState, LobbyStatus } from "../app/services/lobby.service";

/**
 * Writable-signal stand-in for LobbyService, for component tests. Drive the page by setting
 * `state`, `status` and `ended`; `connect` / `disconnect` are spies that change nothing.
 * Provide it with `{ provide: LobbyService, useValue: stub }` (override the component's own
 * `providers` where the page lists LobbyService there).
 */
export function createLobbyServiceStub() {
  return {
    state: signal<LobbyState | null>(null),
    status: signal<LobbyStatus>("open"),
    ended: signal<LobbyEnd | null>(null),
    connect: vi.fn<(roomId: string) => void>(),
    disconnect: vi.fn<() => void>(),
  };
}

export type LobbyServiceStub = ReturnType<typeof createLobbyServiceStub>;

/** The room id `lobbyState()` uses. */
export const LOBBY_ROOM_ID = "aaaaaaaa-0000-4000-8000-000000000001";

/** A well-formed lobby state (room "Checkout", nobody here, no session) with overrides. */
export const lobbyState = (over: Partial<LobbyState> = {}): LobbyState => ({
  type: "state",
  room: { id: LOBBY_ROOM_ID, name: "Checkout" },
  session: null,
  lastEnded: null,
  present: [],
  presentCount: 0,
  ...over,
});
