import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { POLL, POLL_SETTINGS } from "../../../testing/kinds";
import { createRoomServiceStub, type RoomServiceStub } from "../../../testing/room-service-stub";
import { RoomService } from "../../services/room.service";
import { OptionResultsComponent } from "./option-results";

let stub: RoomServiceStub;
const rows = () => TestBed.runInInjectionContext(() => new OptionResultsComponent()).rows();

beforeEach(() => {
  stub = createRoomServiceStub();
  stub.kind.set(POLL);
  stub.settings.set(POLL_SETTINGS);
  stub.uniquePlayers.set([
    { name: "Ann", peerId: "p1" },
    { name: "Bob", peerId: "p2" },
    { name: "Cy", peerId: "p3", observer: true },
  ]);
  stub.votes.set({ p1: "Sushi", p2: "Sushi", p3: "Pizza", p9: "Pizza", p8: "Tacos" });
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
});

describe("OptionResultsComponent", () => {
  it("OPT-01: a count and the voters per option, in the options' order", () => {
    expect(rows()).toEqual([
      // p9 left and isn't listed any more: counted, not named. Observers and votes for
      // something that isn't an option don't count.
      { value: "Pizza", text: "Pizza", count: 1, voters: "" },
      { value: "Sushi", text: "Sushi", count: 2, voters: "Ann, Bob" },
    ]);
  });

  it("OPT-02: an anonymous round names nobody", () => {
    stub.settings.set({ ...POLL_SETTINGS, secret: true });
    expect(rows().map((r) => [r.count, r.voters])).toEqual([
      [1, ""],
      [2, ""],
    ]);
  });

  it("OPT-03: renders a row per option", () => {
    const fixture = TestBed.createComponent(OptionResultsComponent);
    fixture.detectChanges();
    const text = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll(".option"),
      (row) => Array.from(row.children, (cell) => cell.textContent?.trim()),
    );
    expect(text).toEqual([
      ["Pizza", "", "1"],
      ["Sushi", "Ann, Bob", "2"],
    ]);
  });
});
