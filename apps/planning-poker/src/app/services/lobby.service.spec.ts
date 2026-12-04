import { Component, inject } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { lobbyState } from "../../testing/lobby-service-stub";
import { CLOSE_CODES, LOBBY_PARTY } from "../shared/team-api";
import {
  LOBBY_SOCKET_FACTORY,
  LobbyService,
  type LobbySocketLike,
  type LobbySocketOptions,
} from "./lobby.service";

const ROOM_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ROOM_B = "bbbbbbbb-0000-4000-8000-00000000000b";

/** A partysocket stand-in: records options and listeners, opens nothing. */
class FakeSocket implements LobbySocketLike {
  static instances: FakeSocket[] = [];
  readonly listeners = new Map<string, ((event: never) => void)[]>();
  closed = false;

  constructor(readonly options: LobbySocketOptions) {
    FakeSocket.instances.push(this);
  }

  addEventListener(type: string, cb: (event: never) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }

  close(): void {
    this.closed = true;
  }

  private emit(type: string, event: unknown): void {
    for (const cb of this.listeners.get(type) ?? []) cb(event as never);
  }

  open(): void {
    this.emit("open", {});
  }

  message(data: unknown): void {
    this.emit("message", { data });
  }

  /** A close as partysocket reports it; returns whether it would reconnect. */
  serverClose(code: number): boolean {
    const reconnect = this.options.shouldReconnectOnClose({ code });
    this.emit("close", { code });
    return reconnect;
  }
}

const last = (): FakeSocket => {
  const s = FakeSocket.instances.at(-1);
  if (!s) throw new Error("no socket created");
  return s;
};

let svc: LobbyService;

beforeEach(() => {
  FakeSocket.instances = [];
  TestBed.configureTestingModule({
    providers: [
      LobbyService,
      { provide: LOBBY_SOCKET_FACTORY, useValue: (o: LobbySocketOptions) => new FakeSocket(o) },
    ],
  });
  svc = TestBed.inject(LobbyService);
});

describe("LobbyService", () => {
  it("starts idle, and disconnect before connect is safe", () => {
    expect(svc.state()).toBeNull();
    expect(svc.status()).toBe("connecting");
    expect(svc.ended()).toBeNull();
    svc.disconnect();
    expect(FakeSocket.instances).toEqual([]);
  });

  it("connects to the room's lobby channel in the lobby party", () => {
    svc.connect(ROOM_A);
    expect(last().options).toMatchObject({ party: LOBBY_PARTY, room: `r-${ROOM_A}` });
    expect(svc.status()).toBe("connecting");
    last().open();
    expect(svc.status()).toBe("open");
  });

  it("takes well-formed states and ignores malformed frames", () => {
    svc.connect(ROOM_A);
    last().open();
    const state = lobbyState({ presentCount: 1, present: [{ userId: "u1", name: "Ann" }] });
    last().message(JSON.stringify(state));
    expect(svc.state()).toEqual(state);
    last().message("not json");
    last().message(JSON.stringify({ type: "state" }));
    last().message(new ArrayBuffer(4));
    expect(svc.state()).toEqual(state);
  });

  it("keeps the state while reconnecting after a non-final close", () => {
    svc.connect(ROOM_A);
    last().open();
    last().message(JSON.stringify(lobbyState()));
    expect(last().serverClose(1006)).toBe(true);
    expect(svc.status()).toBe("reconnecting");
    expect(svc.state()).not.toBeNull();
    expect(svc.ended()).toBeNull();
    expect(last().closed).toBe(false);
    last().open();
    expect(svc.status()).toBe("open");
  });

  it.each([
    [CLOSE_CODES.removed, "removed"],
    [CLOSE_CODES.roomGone, "gone"],
    [CLOSE_CODES.unauthorized, "unauthorized"],
  ] as const)("stops for good on close code %i (%s)", (code, end) => {
    svc.connect(ROOM_A);
    last().open();
    last().message(JSON.stringify(lobbyState()));
    expect(last().serverClose(code)).toBe(false);
    expect(svc.ended()).toBe(end);
    expect(svc.status()).toBe("reconnecting");
    expect(last().closed).toBe(true);
    expect(svc.state()).not.toBeNull();
  });

  it("is a no-op to connect to the same room again, and reconnects after an end", () => {
    svc.connect(ROOM_A);
    svc.connect(ROOM_A);
    expect(FakeSocket.instances).toHaveLength(1);
    last().message(JSON.stringify(lobbyState()));
    last().serverClose(CLOSE_CODES.removed);
    svc.connect(ROOM_A);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(svc.ended()).toBeNull();
    expect(svc.status()).toBe("connecting");
    // Same room: the last state stays until the new connection sends one.
    expect(svc.state()).not.toBeNull();
  });

  it("switches rooms: closes the old socket, resets the state, ignores the old socket", () => {
    svc.connect(ROOM_A);
    const first = last();
    first.open();
    first.message(JSON.stringify(lobbyState()));
    svc.connect(ROOM_B);
    expect(first.closed).toBe(true);
    expect(svc.state()).toBeNull();
    expect(last().options.room).toBe(`r-${ROOM_B}`);
    first.message(JSON.stringify(lobbyState()));
    first.serverClose(CLOSE_CODES.roomGone);
    expect(svc.state()).toBeNull();
    expect(svc.ended()).toBeNull();
  });

  it("disconnect closes the socket and resets everything", () => {
    svc.connect(ROOM_A);
    const socket = last();
    socket.open();
    socket.message(JSON.stringify(lobbyState()));
    svc.disconnect();
    expect(socket.closed).toBe(true);
    expect(svc.state()).toBeNull();
    expect(svc.status()).toBe("connecting");
    socket.message(JSON.stringify(lobbyState()));
    expect(svc.state()).toBeNull();
  });

  it("closes its socket when the providing component is destroyed", () => {
    @Component({ template: "", providers: [LobbyService] })
    class Host {
      readonly lobby = inject(LobbyService);
    }
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.lobby.connect(ROOM_A);
    const socket = last();
    fixture.destroy();
    expect(socket.closed).toBe(true);
  });
});
