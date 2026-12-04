// History entries as each kind recorded them (voting-history.spec.ts pins the rest).
import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { createRoomServiceStub, type RoomServiceStub } from "../../../testing/room-service-stub";
import { POINTS } from "../../kinds/core";
import { type HistoryEntry, RoomService } from "../../services/room.service";
import { roundEntry } from "../../shared/kind-room";
import { VotingHistoryComponent } from "./voting-history";

const T0 = 1_700_000_000_000;
const MOOD_ROUND: HistoryEntry = {
  story: "Sprint 12",
  timestamp: T0,
  votes: { p1: "up", p2: "down", p3: "up" },
  players: { p1: "Ann", p2: "Bob", p3: "Cy" },
  kindId: "mood",
  kindTitle: "Mood",
  outcome: "🟢 Up",
  line: "🟢 Up (2 of 3)",
  labels: { up: "🟢 Up", down: "🔴 Down" },
};
const SECRET_ROUND: HistoryEntry = {
  ...MOOD_ROUND,
  timestamp: T0 + 1,
  votes: { a1: "down", a2: "up", a3: "up" },
  players: {},
  anonymous: true,
};
// Point voting records its rounds like every kind
const POINTS_ROUND = roundEntry(
  POINTS,
  {},
  { p1: "3", p2: "5" },
  { p1: "Ann", p2: "Bob" },
  "Old",
  T0 + 2,
);

let stub: RoomServiceStub;

beforeEach(() => {
  stub = createRoomServiceStub();
  stub.resolvedHistory.set(
    [MOOD_ROUND, SECRET_ROUND, POINTS_ROUND].map((entry, i) => ({ ...entry, key: `k${i}` })),
  );
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
});

describe("VotingHistoryComponent with kinds", () => {
  it("VH-K-01: a vote reads as the round showed it", () => {
    const c = TestBed.runInInjectionContext(() => new VotingHistoryComponent());
    expect(c.voteText(MOOD_ROUND, "up")).toBe("🟢 Up");
    // An option the entry doesn't know: the stored text
    expect(c.voteText(MOOD_ROUND, "sideways")).toBe("sideways");
    expect(c.voteText(POINTS_ROUND, "5")).toBe("5");
  });

  it("VH-K-02: an anonymous round is tallied per option", () => {
    const c = TestBed.runInInjectionContext(() => new VotingHistoryComponent());
    expect(c.tally(SECRET_ROUND)).toEqual([
      { text: "🔴 Down", count: 1 },
      { text: "🟢 Up", count: 2 },
    ]);
  });

  it("VH-K-03: renders each entry by what it recorded", () => {
    const fixture = TestBed.createComponent(VotingHistoryComponent);
    fixture.detectChanges();
    const cards = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll("wa-card"),
      (card) => ({
        result: card.querySelector(".average")?.textContent?.trim(),
        copies: card.querySelector("wa-copy-button")?.getAttribute("value"),
        votes: Array.from(card.querySelectorAll(".vote-entry"), (row) =>
          Array.from(row.children, (cell) => cell.textContent?.trim()),
        ),
      }),
    );
    expect(cards).toEqual([
      {
        result: "🟢 Up (2 of 3)",
        copies: "🟢 Up",
        votes: [
          ["Ann", "🟢 Up"],
          ["Bob", "🔴 Down"],
          ["Cy", "🟢 Up"],
        ],
      },
      {
        result: "🟢 Up (2 of 3)",
        copies: "🟢 Up",
        votes: [
          ["🔴 Down", "1"],
          ["🟢 Up", "2"],
        ],
      },
      {
        result: "Avg: 4",
        copies: "4",
        votes: [
          ["Ann", "3"],
          ["Bob", "5"],
        ],
      },
    ]);
  });
});
