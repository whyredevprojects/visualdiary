import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { MOOD, POLL, POLL_SETTINGS } from "../../../testing/kinds";
import { createRoomServiceStub, type RoomServiceStub } from "../../../testing/room-service-stub";
import { RoomService } from "../../services/room.service";
import { ParticipantsListComponent } from "./participants-list";

let stub: RoomServiceStub;
const create = () => TestBed.runInInjectionContext(() => new ParticipantsListComponent());
const status = (peerId: string) => {
  const c = create();
  return [c.statusClass(peerId), c.statusText(peerId)];
};

beforeEach(() => {
  stub = createRoomServiceStub();
  stub.uniquePlayers.set([
    { name: "Ann", peerId: "p1" },
    { name: "Bob", peerId: "p2" },
  ]);
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
});

describe("ParticipantsListComponent", () => {
  it("PL-01: point voting: who voted, then what", () => {
    stub.votes.set({ p1: "5" });
    expect(status("p1")[0]).toBe("voted");
    expect(status("p2")[0]).toBe("waiting");
    stub.phase.set("revealed");
    expect(status("p1")).toEqual(["revealed", "5"]);
    expect(status("p2")).toEqual(["revealed", "–"]);
  });

  it("PL-02: a kind with live votes shows them as they are cast", () => {
    stub.kind.set(MOOD);
    stub.votes.set({ p1: "up" });
    expect(status("p1")).toEqual(["revealed", "🟢 Up"]);
    expect(status("p2")[0]).toBe("waiting");
  });

  it("PL-03: a vote that isn't one of the round's options is no vote", () => {
    stub.kind.set(MOOD);
    stub.votes.set({ p1: "5" });
    expect(status("p1")[0]).toBe("waiting");
  });

  it("PL-04: an anonymous round only ever shows who voted", () => {
    stub.kind.set(POLL);
    stub.settings.set({ ...POLL_SETTINGS, secret: true });
    stub.votes.set({ p1: "Pizza" });
    stub.phase.set("revealed");
    expect(status("p1")[0]).toBe("voted");
    expect(status("p2")).toEqual(["revealed", "–"]);
    expect(create().statusText("p1")).toBe("–");
  });

  it("PL-05: no vote status in confidence mode", () => {
    stub.mode.set("confidence");
    stub.votes.set({ p1: "5" });
    expect(status("p1")[0]).toBe("none");
  });

  it("PL-06: renders the vote's text once revealed", () => {
    stub.kind.set(MOOD);
    stub.votes.set({ p1: "down" });
    stub.phase.set("revealed");
    const fixture = TestBed.createComponent(ParticipantsListComponent);
    fixture.detectChanges();
    const tags = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll(".status-badge"),
      (tag) => tag.textContent?.trim(),
    );
    expect(tags).toEqual(["🔴 Down", "–"]);
  });
});
