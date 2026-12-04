import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANN,
  createFakeAccounts,
  type FakeAccounts,
  provideFakeAccounts,
  signIn,
} from "../../testing/fake-auth";
import {
  createLobbyServiceStub,
  type LobbyServiceStub,
  lobbyState,
} from "../../testing/lobby-service-stub";
import { createRoomServiceStub } from "../../testing/room-service-stub";
import {
  createTeamApiStub,
  notFound,
  ROOM_ID,
  roomDetail,
  SESSION_ID,
  sessionDetail,
  sessionPage,
  TEAM_ID,
  type TeamApiStub,
  teamSession,
} from "../../testing/team-api-stub";
import { AuthService } from "../auth/auth.service";
import { LobbyService, type LobbySession, type LobbyState } from "../services/lobby.service";
import { RoomService } from "../services/room.service";
import { ApiError, TeamApiService } from "../services/team-api.service";
import { defaultSessionName } from "./room-format";
import { CONFIRM_MS, JOIN_MS, mergeHistory, TeamRoomPageComponent } from "./team-room-page";

let api: TeamApiStub;
let lobby: LobbyServiceStub;
let router: Router;
let accounts: FakeAccounts;
let query: Record<string, string>;

const ROOM = { id: ROOM_ID, name: "Checkout" };
const DANA = { userId: "user-dana", name: "Dana Kim" };

const live = (over: Partial<LobbySession> = {}): LobbySession => ({
  id: SESSION_ID,
  name: "Sprint 42 refinement",
  channel: `t-${SESSION_ID}`,
  startedBy: DANA.userId,
  startedByName: DANA.name,
  startedAt: 10,
  ...over,
});

const state = (over: Partial<LobbyState> = {}) => lobbyState({ room: ROOM, ...over });

const ended = (id: string, closedAt: number) =>
  teamSession({ id, name: `Session ${id}`, closedAt, closedBy: ANN.id, closedByName: ANN.name });

/** Lets pending promise callbacks (API mocks) run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

async function setup(detail = roomDetail()): Promise<TeamRoomPageComponent> {
  api.room.mockResolvedValue(detail);
  const c = TestBed.runInInjectionContext(() => new TeamRoomPageComponent());
  await c.load();
  TestBed.tick();
  return c;
}

/** The lobby sends a state. */
function send(s: LobbyState): void {
  lobby.state.set(s);
  TestBed.tick();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  query = {};
  api = createTeamApiStub();
  api.teamKinds.mockResolvedValue({ off: [], kinds: [] });
  lobby = createLobbyServiceStub();
  accounts = createFakeAccounts();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: TeamApiService, useValue: api },
      { provide: LobbyService, useValue: lobby },
      { provide: RoomService, useValue: createRoomServiceStub() },
      provideFakeAccounts(accounts),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            paramMap: convertToParamMap({ teamId: TEAM_ID, roomId: ROOM_ID }),
            get queryParamMap() {
              return convertToParamMap(query);
            },
          },
        },
      },
    ],
  });
  // The page provides its own LobbyService; rendered tests get the stub instead
  TestBed.overrideComponent(TeamRoomPageComponent, {
    set: { providers: [{ provide: LobbyService, useValue: lobby }] },
  });
  signIn(TestBed.inject(AuthService));
  router = TestBed.inject(Router);
  vi.spyOn(router, "navigate").mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("loading", () => {
  it("RPAGE-01: an idle room shows the lobby and opens the lobby socket", async () => {
    const c = await setup();
    expect(api.room).toHaveBeenCalledWith(TEAM_ID, ROOM_ID);
    expect(lobby.connect).toHaveBeenCalledWith(ROOM_ID);
    expect(c.view()).toBe("lobby");
    expect(c.roomName()).toBe("Checkout");
    expect(c.teamName()).toBe("Platform");
  });

  it("RPAGE-02: arriving while a session is live goes straight to it", async () => {
    const c = await setup(roomDetail({ liveSession: teamSession() }));
    expect(c.view()).toBe("session");
    expect(c.joining()).toBeNull();
    expect(c.shownSession()?.channel).toBe(`t-${SESSION_ID}`);
  });

  it("RPAGE-03: not found, and other failures that can be retried", async () => {
    api.room.mockRejectedValue(notFound());
    const c = TestBed.runInInjectionContext(() => new TeamRoomPageComponent());
    await c.load();
    expect(c.view()).toBe("not-found");
    expect(lobby.disconnect).toHaveBeenCalled();

    api.room.mockRejectedValue(new ApiError(0, "network", "Offline"));
    await c.load();
    expect(c.view()).toBe("error");
    expect(c.loadError()).toBe("Offline");

    api.room.mockResolvedValue(roomDetail());
    await c.load();
    expect(c.view()).toBe("lobby");
  });

  it("RPAGE-04: an archived room shows its history only, without a lobby socket", async () => {
    const c = await setup(roomDetail({ archivedAt: 5 }, sessionPage([ended("s1", 40)])));
    expect(c.view()).toBe("archived");
    expect(lobby.connect).not.toHaveBeenCalled();
    expect(lobby.disconnect).toHaveBeenCalled();
    expect(c.history().map((s) => s.id)).toEqual(["s1"]);
  });

  it("RPAGE-05: a signed-out poll goes to the login page and back", async () => {
    const c = await setup();
    TestBed.inject(AuthService).markSignedOut();
    api.room.mockRejectedValue(new ApiError(401, "unauthorized", "Sign in"));
    await c.load(true);
    expect(accounts.goToLogin).toHaveBeenCalledWith(router.url);
  });
});

describe("the lobby", () => {
  it("RPAGE-10: the Start card is prefilled with the room's name and the day", async () => {
    const c = await setup();
    expect(c.sessionNameValue()).toBe(defaultSessionName("Checkout"));
    c.sessionName.set("Backlog grooming");
    expect(c.sessionNameValue()).toBe("Backlog grooming");
  });

  it("RPAGE-11: presence lists people by name, you last", async () => {
    const c = await setup();
    send(
      state({
        present: [{ userId: ANN.id, name: ANN.name }, DANA],
        presentCount: 2,
      }),
    );
    expect(c.people()?.entries.map((p) => [p.name, p.you])).toEqual([
      [DANA.name, false],
      [ANN.name, true],
    ]);
    expect(c.people()?.line).toBe("2 people here");
  });

  it("RPAGE-12: alone, and crowded", async () => {
    const c = await setup();
    send(state({ present: [{ userId: ANN.id, name: ANN.name }], presentCount: 1 }));
    expect(c.people()?.line).toBe("You're the first one here.");

    const crowd = Array.from({ length: 19 }, (_, i) => ({ userId: `u${i}`, name: `P ${i}` }));
    send(state({ present: [...crowd, { userId: ANN.id, name: ANN.name }], presentCount: 20 }));
    const p = c.people();
    expect(p?.entries).toHaveLength(11);
    expect(p?.entries.at(-1)?.you).toBe(true);
    expect(p?.more).toBe(9);
  });

  it("RPAGE-13: without a lobby connection presence is unknown and a quiet line says so", async () => {
    const c = await setup();
    send(state({ present: [DANA], presentCount: 1 }));
    lobby.status.set("reconnecting");
    TestBed.tick();
    expect(c.people()).toBeNull();
    expect(c.reconnecting()).toBe(true);
  });

  it("RPAGE-15: an old lastEnded (not seen ending here) shows no ended line", async () => {
    const c = await setup();
    send(state({ lastEnded: { id: "old", name: "Old", endedByName: "Dana", auto: false } }));
    expect(c.endedLine()).toBeNull();
  });

  it("RPAGE-14: a rename arrives with the next state", async () => {
    const c = await setup();
    send(state({ room: { id: ROOM_ID, name: "Payments" } }));
    expect(c.roomName()).toBe("Payments");
  });
});

describe("start and the joining transition", () => {
  it("RPAGE-20: a session starting while in the lobby plays the transition, then joins", async () => {
    const c = await setup();
    send(state());
    send(state({ session: live() }));
    expect(c.view()).toBe("joining");
    expect(c.joining()?.startedByName).toBe("Dana Kim");
    vi.advanceTimersByTime(JOIN_MS - 1);
    expect(c.view()).toBe("joining");
    vi.advanceTimersByTime(1);
    expect(c.view()).toBe("session");
    expect(c.announcement()).toBe("Session started by Dana Kim");
  });

  it("RPAGE-21: Start sends the prefilled name and waits for the lobby", async () => {
    const c = await setup();
    send(state());
    api.startSession.mockResolvedValue({ session: teamSession(), started: true });
    await c.start();
    expect(api.startSession).toHaveBeenCalledWith(TEAM_ID, ROOM_ID, defaultSessionName("Checkout"));
    expect(c.view()).toBe("lobby");
    send(state({ session: live() }));
    expect(c.view()).toBe("joining");
  });

  it("RPAGE-22: a lobby that stays silent is overruled by the API's answer", async () => {
    const c = await setup();
    send(state());
    api.startSession.mockResolvedValue({ session: teamSession(), started: false });
    await c.start();
    vi.advanceTimersByTime(CONFIRM_MS);
    TestBed.tick();
    expect(c.view()).toBe("joining");
    vi.advanceTimersByTime(JOIN_MS);
    expect(c.shownSession()?.id).toBe(SESSION_ID);
  });

  it("RPAGE-23: without a lobby connection the API's answer applies at once", async () => {
    const c = await setup();
    lobby.status.set("reconnecting");
    api.startSession.mockResolvedValue({ session: teamSession(), started: true });
    await c.start();
    TestBed.tick();
    expect(c.view()).toBe("joining");
  });

  it("RPAGE-24: a REST answer newer than the lobby's last word wins", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(1_000);
    const c = await setup();
    send(state());
    vi.setSystemTime(2_000);
    api.room.mockResolvedValue(roomDetail({ liveSession: teamSession() }));
    await c.load(true);
    TestBed.tick();
    expect(c.liveSession()?.id).toBe(SESSION_ID);
    // …until the lobby speaks again
    vi.setSystemTime(3_000);
    send(state({ presentCount: 0 }));
    expect(c.liveSession()).toBeNull();
  });
});

describe("in a session", () => {
  async function inSession() {
    const c = await setup(roomDetail({ liveSession: teamSession() }));
    send(state({ session: live(), present: [DANA], presentCount: 5 }));
    return c;
  }

  it("RPAGE-30: End asks first, naming how many people go back", async () => {
    const c = await inSession();
    api.closeSession.mockResolvedValue(sessionDetail({ closedAt: 70 }));
    c.confirmEnd();
    expect(c.pending()?.title).toBe("End this session for everyone?");
    expect(c.pending()?.message).toBe(
      "All 5 people go back to the Checkout lobby. You can resume it later from the history.",
    );
    expect(c.pending()?.confirmLabel).toBe("End session");
    await c.runPending();
    expect(api.closeSession).toHaveBeenCalledWith(TEAM_ID, SESSION_ID);
  });

  it("RPAGE-31: the session ending returns everyone to the lobby with the ended line", async () => {
    const c = await inSession();
    api.room.mockResolvedValue(roomDetail({}, sessionPage([ended(SESSION_ID, 70)])));
    send(
      state({
        lastEnded: {
          id: SESSION_ID,
          name: "Sprint 42 refinement",
          endedByName: "Dana",
          auto: false,
        },
      }),
    );
    expect(c.view()).toBe("lobby");
    expect(c.announcement()).toMatch(/^Session ended/);
    expect(c.endedLine()).toEqual({
      id: SESSION_ID,
      name: "Sprint 42 refinement",
      how: "ended by Dana.",
    });
    await flush();
    expect(c.history()[0]?.id).toBe(SESSION_ID);
    c.dismissEnded(SESSION_ID);
    expect(c.endedLine()).toBeNull();
  });

  it("RPAGE-32: the session channel closing shows the lobby before the lobby says so", async () => {
    const c = await inSession();
    api.room.mockResolvedValue(roomDetail({}, sessionPage([ended(SESSION_ID, 70)])));
    c.onSessionTrouble("closed");
    TestBed.tick();
    expect(c.view()).toBe("lobby");
    // A stale state (presence) doesn't send us back in
    send(state({ session: live(), presentCount: 4 }));
    expect(c.view()).toBe("lobby");
    // Ended, then resumed: the same session is live again
    send(state());
    send(state({ session: live() }));
    expect(c.view()).toBe("joining");
  });

  it("RPAGE-33: removed from the team", async () => {
    const c = await inSession();
    c.onSessionTrouble("removed");
    TestBed.tick();
    expect(c.view()).toBe("removed");
    expect(lobby.disconnect).toHaveBeenCalled();
  });

  it("RPAGE-34: a refused session channel asks the API", async () => {
    const c = await inSession();
    c.onSessionTrouble("refused");
    expect(api.room).toHaveBeenCalledTimes(2);
  });
});

describe("the lobby closing for good", () => {
  it("RPAGE-40: removed", async () => {
    const c = await setup();
    lobby.ended.set("removed");
    TestBed.tick();
    expect(c.view()).toBe("removed");
  });

  it("RPAGE-41: room gone: archived", async () => {
    const c = await setup();
    api.room.mockResolvedValue(roomDetail({ archivedAt: 9 }));
    lobby.ended.set("gone");
    TestBed.tick();
    await flush();
    expect(c.view()).toBe("archived");
  });

  it("RPAGE-42: room gone: deleted", async () => {
    const c = await setup();
    api.room.mockRejectedValue(notFound());
    lobby.ended.set("gone");
    TestBed.tick();
    await flush();
    expect(c.view()).toBe("not-found");
  });

  it("RPAGE-43: unauthorized: the session is checked, then sign in", async () => {
    await setup();
    lobby.ended.set("unauthorized");
    TestBed.tick();
    await flush();
    expect(accounts.fetchSession).toHaveBeenCalled();
    expect(accounts.goToLogin).toHaveBeenCalled();
  });

  it("RPAGE-44: back from reconnecting, the page asks the API", async () => {
    await setup();
    lobby.status.set("reconnecting");
    TestBed.tick();
    lobby.status.set("open");
    TestBed.tick();
    expect(api.room).toHaveBeenCalledTimes(2);
  });
});

describe("history", () => {
  it("RPAGE-50: Show more loads the next page", async () => {
    const c = await setup(roomDetail({}, sessionPage([ended("s1", 90)], 90)));
    api.roomSessions.mockResolvedValue(sessionPage([ended("s2", 80)]));
    await c.showMore();
    expect(api.roomSessions).toHaveBeenCalledWith(TEAM_ID, ROOM_ID, 90);
    expect(c.history().map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(c.nextBefore()).toBeNull();
  });

  it("RPAGE-51: refreshes keep the pages already loaded", () => {
    const shown = [ended("s1", 90), ended("s2", 80), ended("s3", 70)];
    const merged = mergeHistory(shown, 70, sessionPage([ended("s0", 95), ended("s1", 90)], 90));
    expect(merged.sessions.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3"]);
    expect(merged.nextBefore).toBe(70);
    expect(mergeHistory(shown, 70, sessionPage([ended("s1", 90)])).sessions).toHaveLength(1);
  });

  it("RPAGE-52: rows say when, how long and who", async () => {
    const s = teamSession({ createdAt: 0, closedAt: 48 * 60_000, closedBy: null });
    const c = await setup();
    expect(c.summary(s)).toMatch(/ · 48 min · started by Ann Example · ended automatically$/);
    expect(c.summary({ ...s, createdByName: null, closedBy: "x" })).toMatch(
      / · started by a former member$/,
    );
  });

  it("RPAGE-53: Resume reopens the session and waits for the lobby", async () => {
    const s = ended("s1", 90);
    const c = await setup(roomDetail({}, sessionPage([s])));
    send(state());
    api.reopenSession.mockResolvedValue(sessionDetail({ id: "s1" }));
    await c.resume(s);
    expect(api.reopenSession).toHaveBeenCalledWith(TEAM_ID, "s1");
    send(state({ session: live({ id: "s1" }) }));
    expect(c.view()).toBe("joining");
  });

  it("RPAGE-54: Resume racing another session", async () => {
    const s = ended("s1", 90);
    const c = await setup(roomDetail({}, sessionPage([s])));
    api.reopenSession.mockRejectedValue(new ApiError(409, "room_busy", "Conflict"));
    await c.resume(s);
    expect(c.actionError()).toBe("A session is already running in this room.");
  });

  it("RPAGE-55: Resume is blocked while a session is live", async () => {
    const c = await setup();
    send(state({ session: live() }));
    expect(c.resumeBlocked()).toBe(true);
  });

  it("RPAGE-56: ?session= highlights a history row", async () => {
    query = { session: "s1" };
    const c = await setup(roomDetail({}, sessionPage([ended("s1", 90)])));
    expect(c.highlightId).toBe("s1");
  });
});

describe("room menu", () => {
  it("RPAGE-60: rename", async () => {
    const c = await setup();
    api.updateRoom.mockResolvedValue({ ...roomDetail().room, name: "Payments" });
    c.onRoomAction("rename");
    expect(c.renaming()).toBe(true);
    await c.rename("Payments");
    expect(api.updateRoom).toHaveBeenCalledWith(TEAM_ID, ROOM_ID, { name: "Payments" });
    expect(c.roomName()).toBe("Payments");
    expect(c.renaming()).toBe(false);
  });

  it("RPAGE-61: archive shows the archived view and closes the lobby", async () => {
    const c = await setup(roomDetail({}, sessionPage(), "owner"));
    api.updateRoom.mockResolvedValue({ ...roomDetail().room, archivedAt: 9 });
    c.onRoomAction("archive");
    expect(c.pending()?.confirmLabel).toBe("Archive room");
    await c.runPending();
    TestBed.tick();
    expect(c.view()).toBe("archived");
    expect(lobby.disconnect).toHaveBeenCalled();
  });

  it("RPAGE-62: delete goes back to the team", async () => {
    const c = await setup(roomDetail({ sessionCount: 14 }, sessionPage(), "owner"));
    api.deleteRoom.mockResolvedValue(undefined);
    c.onRoomAction("delete");
    expect(c.pending()?.title).toBe("Delete Checkout and its 14 sessions?");
    await c.runPending();
    expect(api.deleteRoom).toHaveBeenCalledWith(TEAM_ID, ROOM_ID);
    expect(router.navigate).toHaveBeenCalledWith(["/team", TEAM_ID]);
  });
});

describe("rendering", () => {
  it("RPAGE-70: the lobby renders presence, the Start card and history", async () => {
    api.room.mockResolvedValue(roomDetail({}, sessionPage([ended("s1", 90)])));
    const fixture = TestBed.createComponent(TeamRoomPageComponent);
    fixture.detectChanges();
    await flush();
    lobby.state.set(
      state({ present: [DANA, { userId: ANN.id, name: ANN.name }], presentCount: 2 }),
    );
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? "";
    expect(text).toContain("Checkout");
    expect(text).toContain("Dana Kim");
    expect(text).toContain("You");
    expect(text).toContain("2 people here");
    expect(text).toContain("Start session");
    expect(text).toContain("Session s1");
    fixture.destroy();
    expect(lobby.disconnect).toHaveBeenCalled();
  });
});

describe("the team's voting types", () => {
  const LIST = { off: ["confidence"], kinds: [] };

  it("ROOMPAGE-KINDS-01: loaded on open and when a session goes live; a failure keeps the list", async () => {
    api.teamKinds.mockResolvedValue(LIST);
    const c = await setup();
    await c.loadKinds(true);
    expect(api.teamKinds).toHaveBeenCalledWith(TEAM_ID);
    expect(c.teamKinds()).toEqual(LIST);
    api.teamKinds.mockRejectedValue(new ApiError(0, "network", "Offline"));
    await c.loadKinds(true);
    expect(c.teamKinds()).toEqual(LIST);
    const calls = api.teamKinds.mock.calls.length;
    api.teamKinds.mockResolvedValue(LIST);
    await c.load();
    api.room.mockResolvedValue(roomDetail({ liveSession: teamSession() }));
    await c.load(true);
    TestBed.tick();
    await flush();
    expect(api.teamKinds.mock.calls.length).toBeGreaterThan(calls);
  });

  it("ROOMPAGE-KINDS-02: on refocus at most once a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const c = await setup();
    await c.loadKinds(true);
    const calls = api.teamKinds.mock.calls.length;
    await c.loadKinds(false);
    expect(api.teamKinds.mock.calls.length).toBe(calls);
    vi.setSystemTime(Date.now() + 61_000);
    await c.loadKinds(false);
    expect(api.teamKinds.mock.calls.length).toBe(calls + 1);
  });
});
