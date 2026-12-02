import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoomServiceStub, type RoomServiceStub } from "../../testing/room-service-stub";
import { RoomService } from "../services/room.service";
import { RoomComponent } from "./room";

let stub: RoomServiceStub;
let code = "ABC123";

function create(): RoomComponent {
  return TestBed.runInInjectionContext(() => new RoomComponent());
}

beforeEach(() => {
  code = "ABC123";
  localStorage.clear();
  stub = createRoomServiceStub();
  TestBed.configureTestingModule({
    providers: [
      { provide: RoomService, useValue: stub },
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
