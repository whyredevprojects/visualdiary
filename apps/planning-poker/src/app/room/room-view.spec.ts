import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { createRoomServiceStub, type RoomServiceStub } from "../../testing/room-service-stub";
import { RoomService } from "../services/room.service";
import { RoomViewComponent } from "./room-view";

let stub: RoomServiceStub;
let fire: MockInstance<() => void>;

function create(): RoomViewComponent {
  return TestBed.runInInjectionContext(() => new RoomViewComponent());
}

beforeEach(() => {
  stub = createRoomServiceStub();
  fire = vi
    .spyOn(RoomViewComponent.prototype as unknown as { fireConfetti(): void }, "fireConfetti")
    .mockImplementation(() => undefined);
  TestBed.configureTestingModule({
    providers: [{ provide: RoomService, useValue: stub }],
  });
});

afterEach(() => vi.restoreAllMocks());

describe("hasConsensus", () => {
  const consensus = (votes: Record<string, string>, phase: "voting" | "revealed" = "revealed") => {
    stub.phase.set(phase);
    // This client saw the round revealed
    stub.revealedLive.set("");
    stub.votes.set(votes);
    return create().hasConsensus();
  };

  it("ROOM-CONS-01: not while voting", () => {
    expect(consensus({ p1: "5", p2: "5" }, "voting")).toBe(false);
  });
  it("ROOM-CONS-02: equal votes", () => {
    expect(consensus({ p1: "5", p2: "5" })).toBe(true);
  });
  it("ROOM-CONS-03: needs two votes", () => {
    expect(consensus({ p1: "5" })).toBe(false);
  });
  it("ROOM-CONS-04: different votes", () => {
    expect(consensus({ p1: "5", p2: "8" })).toBe(false);
  });
  it("ROOM-CONS-05: ignores ?", () => {
    expect(consensus({ p1: "5", p2: "5", p3: "?" })).toBe(true);
  });
  it("ROOM-CONS-06: only ? votes", () => {
    expect(consensus({ p1: "?", p2: "?" })).toBe(false);
  });
  it("ROOM-CONS-07: ignores observers' votes", () => {
    stub.uniquePlayers.set([
      { name: "Ann", peerId: "p1" },
      { name: "Bob", peerId: "p2", observer: true },
      { name: "Cy", peerId: "p3" },
    ]);
    expect(consensus({ p1: "5", p2: "8", p3: "5" })).toBe(true);
  });
  it("ROOM-CONS-08: departed votes count", () => {
    stub.uniquePlayers.set([{ name: "Ann", peerId: "p1" }]);
    expect(consensus({ p1: "5", p9: "8" })).toBe(false);
  });
});

describe("confetti effects", () => {
  it("ROOM-EFF-04: consensus fires once per reveal", () => {
    stub.phase.set("revealed");
    stub.revealedLive.set("");
    stub.votes.set({ p1: "5", p2: "8" });
    create();
    TestBed.tick();
    expect(fire).toHaveBeenCalledTimes(0);
    stub.votes.set({ p1: "5", p2: "5" });
    TestBed.tick();
    expect(fire).toHaveBeenCalledTimes(1);
    stub.votes.set({ p1: "5", p2: "5" });
    TestBed.tick();
    expect(fire).toHaveBeenCalledTimes(1);
    stub.phase.set("voting");
    TestBed.tick();
    expect(fire).toHaveBeenCalledTimes(1);
    stub.phase.set("revealed");
    TestBed.tick();
    expect(fire).toHaveBeenCalledTimes(2);
  });

  it("ROOM-EFF-05: a round already revealed when the room loads isn't celebrated", () => {
    stub.phase.set("revealed");
    stub.votes.set({ p1: "5", p2: "5" });
    create();
    TestBed.tick();
    expect(fire).toHaveBeenCalledTimes(0);
    // The next round, revealed while this client is there, is
    stub.phase.set("voting");
    stub.roundId.set("r2");
    TestBed.tick();
    stub.phase.set("revealed");
    stub.revealedLive.set("r2");
    TestBed.tick();
    expect(fire).toHaveBeenCalledTimes(1);
  });
});
