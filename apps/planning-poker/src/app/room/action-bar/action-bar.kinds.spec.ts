// The action bar for kinds other than point voting (action-bar.spec.ts pins that one).
import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GATE, MOOD, SIZE } from "../../../testing/kinds";
import { createRoomServiceStub, type RoomServiceStub } from "../../../testing/room-service-stub";
import { RoomService } from "../../services/room.service";
import { ActionBarComponent } from "./action-bar";

let stub: RoomServiceStub;
const create = () => TestBed.runInInjectionContext(() => new ActionBarComponent());

beforeEach(() => {
  stub = createRoomServiceStub();
  stub.uniquePlayers.set([
    { name: "Ann", peerId: "p1" },
    { name: "Bob", peerId: "p2" },
  ]);
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
});

describe("ActionBarComponent with a kind", () => {
  it("AB-K-01: only votes for the round's options are counted", () => {
    stub.kind.set(MOOD);
    stub.votes.set({ p1: "up", p2: "5" });
    expect(create().statusMessage()).toBe("Waiting for votes… (1/2)");
    stub.votes.set({ p1: "up", p2: "down" });
    expect(create().statusMessage()).toBe("All votes in!");
  });

  it("AB-K-02: the result is the kind's summary line", () => {
    stub.kind.set(MOOD);
    stub.votes.set({ p1: "up", p2: "up" });
    const c = create();
    expect(c.averageText()).toBe("🟢 Up (2 of 2)");
    // Not a number to paste into a ticket
    expect(c.averageValue()).toBeNull();
  });

  it("AB-K-03: a kind that averages still offers its points", () => {
    stub.kind.set(SIZE);
    stub.votes.set({ p1: "s", p2: "l" });
    const c = create();
    expect(c.averageText()).toBe("Avg: 2.5");
    expect(c.averageValue()).toBe("2.5");
  });

  it("AB-K-04: copies the average as it is after the reveal", () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stub.kind.set(SIZE);
    stub.votes.set({ p1: "s" });
    // The reveal counts the kind's default for Bob; here it adds a vote
    stub.revealVotes.mockImplementation(() => stub.votes.set({ p1: "s", p2: "l" }));
    create().revealAndCopy();
    expect(writeText).toHaveBeenCalledWith("2.5");
  });

  it("AB-K-05: revealing a round the server closes needs the server", () => {
    stub.kind.set(GATE);
    const fixture = TestBed.createComponent(ActionBarComponent);
    fixture.detectChanges();
    const reveal = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll("wa-button"),
    ).find((b) => b.textContent?.includes("Reveal Votes"));
    expect(reveal?.hasAttribute("disabled")).toBe(false);
    stub.connected.set(false);
    fixture.detectChanges();
    expect(reveal?.hasAttribute("disabled")).toBe(true);
    // Any other kind is revealed by this client, connected or not
    stub.kind.set(MOOD);
    fixture.detectChanges();
    expect(reveal?.hasAttribute("disabled")).toBe(false);
  });
});
