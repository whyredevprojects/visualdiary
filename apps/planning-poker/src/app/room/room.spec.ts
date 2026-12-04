import { Injector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANN, createFakeAccounts, provideFakeAccounts } from "../../testing/fake-auth";
import { createRoomServiceStub, type RoomServiceStub } from "../../testing/room-service-stub";
import { createTeamApiStub, type TeamApiStub } from "../../testing/team-api-stub";
import { RoomService } from "../services/room.service";
import { TeamApiService } from "../services/team-api.service";
import type { TeamKindDto } from "../shared/team-api";
import { loadQuickKinds } from "./quick-kinds";
import { RoomComponent } from "./room";

let stub: RoomServiceStub;
let api: TeamApiStub;
let accounts = createFakeAccounts();
let code = "ABC123";

function create(): RoomComponent {
  return TestBed.runInInjectionContext(() => new RoomComponent());
}

beforeEach(() => {
  code = "ABC123";
  localStorage.clear();
  stub = createRoomServiceStub();
  api = createTeamApiStub();
  accounts = createFakeAccounts();
  TestBed.configureTestingModule({
    providers: [
      { provide: RoomService, useValue: stub },
      { provide: TeamApiService, useValue: api },
      provideFakeAccounts(accounts),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            get paramMap() {
              return convertToParamMap({ code });
            },
          },
        },
      },
    ],
  });
});

afterEach(() => vi.restoreAllMocks());

describe("init / name prompt", () => {
  it("ROOM-INIT-01: connects with the saved name", () => {
    localStorage.setItem("pp-name", "Ann");
    const c = create();
    c.ngOnInit();
    expect(stub.connect).toHaveBeenCalledWith("ABC123", "Ann");
    expect(c.awaitingName()).toBe(false);
  });

  it("ROOM-INIT-02: asks for a name first", () => {
    const c = create();
    c.ngOnInit();
    expect(c.awaitingName()).toBe(true);
    expect(stub.connect).not.toHaveBeenCalled();
  });

  it("ROOM-INIT-03: submitting a name saves it trimmed and connects", () => {
    const c = create();
    c.ngOnInit();
    c.pendingName = "  Bob ";
    c.submitName();
    expect(localStorage.getItem("pp-name")).toBe("Bob");
    expect(stub.connect).toHaveBeenCalledWith("ABC123", "Bob");
    expect(c.awaitingName()).toBe(false);
  });

  it("ROOM-INIT-04: a blank name does nothing", () => {
    const c = create();
    c.ngOnInit();
    c.pendingName = "   ";
    c.submitName();
    expect(localStorage.getItem("pp-name")).toBeNull();
    expect(stub.connect).not.toHaveBeenCalled();
    expect(c.awaitingName()).toBe(true);
  });

  it("ROOM-INIT-05: disconnects on destroy", () => {
    create().ngOnDestroy();
    expect(stub.disconnect).toHaveBeenCalled();
  });
});

// The Worker only accepts 6-character A-Z / 0-9 codes; anything else would never connect.
describe("room code from the link", () => {
  it("ROOM-CODE-01: a lowercase or padded code is normalised before connecting", () => {
    code = " abc123 ";
    localStorage.setItem("pp-name", "Ann");
    const c = create();
    c.ngOnInit();
    expect(stub.connect).toHaveBeenCalledWith("ABC123", "Ann");
    expect(c.invalidCode()).toBe(false);
  });

  it.each(["AB12C", "ABC1234", "AB-123", ""])(
    "ROOM-CODE-02: %j is not a room: say so, never connect",
    (bad) => {
      code = bad;
      localStorage.setItem("pp-name", "Ann");
      const c = create();
      c.ngOnInit();
      expect(c.invalidCode()).toBe(true);
      expect(stub.connect).not.toHaveBeenCalled();
      c.pendingName = "Ann";
      c.submitName();
      expect(stub.connect).not.toHaveBeenCalled();
    },
  );

  it("ROOM-CODE-03: an invalid code doesn't ask for a name", () => {
    code = "nope";
    const c = create();
    c.ngOnInit();
    expect(c.invalidCode()).toBe(true);
    expect(c.awaitingName()).toBe(false);
  });
});

describe("saved voting types in a quick room", () => {
  const SAVED: TeamKindDto = {
    kind: {
      schema: 1,
      id: `custom-${"a".repeat(20)}`,
      title: "Triage",
      prompt: "",
      options: [
        { value: "a", label: "A" },
        { value: "b", label: "B" },
      ],
      ballot: "radios",
      visibility: "hidden",
      results: { layout: "per-person", stat: "mode" },
    },
    rev: 5,
    createdBy: ANN.id,
    createdByName: ANN.name,
  };

  it("ROOM-KINDS-01: signed in: the person's saved types, never a login redirect", async () => {
    accounts.user = ANN;
    api.availableKinds.mockResolvedValue({ kinds: [SAVED] });
    expect(await loadQuickKinds(TestBed.inject(Injector))).toEqual({
      off: [],
      kinds: [SAVED],
    });
    expect(accounts.goToLogin).not.toHaveBeenCalled();
  });

  it("ROOM-KINDS-02: signed out: nothing, no request, no login redirect", async () => {
    expect(await loadQuickKinds(TestBed.inject(Injector))).toBeNull();
    expect(api.availableKinds).not.toHaveBeenCalled();
    expect(accounts.goToLogin).not.toHaveBeenCalled();
  });

  it("ROOM-KINDS-03: a failed request offers nothing", async () => {
    accounts.user = ANN;
    api.availableKinds.mockRejectedValue(new Error("offline"));
    expect(await loadQuickKinds(TestBed.inject(Injector))).toBeNull();
  });

  it("ROOM-KINDS-04: the room hands the list to its view once it loads", async () => {
    accounts.user = ANN;
    localStorage.setItem("pp-name", "Ann");
    api.availableKinds.mockResolvedValue({ kinds: [SAVED] });
    const c = create();
    c.ngOnInit();
    expect(c.kindList()).toBeNull();
    await vi.waitFor(() => expect(c.kindList()).toEqual({ off: [], kinds: [SAVED] }));
    // The room connected as before: the socket gate doesn't change
    expect(stub.connect).toHaveBeenCalledWith("ABC123", "Ann");
  });

  it("ROOM-KINDS-05: signed out, the room's list stays empty", async () => {
    localStorage.setItem("pp-name", "Ann");
    const c = create();
    c.ngOnInit();
    await vi.waitFor(() => expect(accounts.fetchSession).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(c.kindList()).toBeNull();
    expect(api.availableKinds).not.toHaveBeenCalled();
  });
});
