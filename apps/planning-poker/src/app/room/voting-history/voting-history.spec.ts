import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRoomServiceStub, type RoomServiceStub } from "../../../testing/room-service-stub";
import { type HistoryRow, RoomService } from "../../services/room.service";
import { VotingHistoryComponent } from "./voting-history";

let stub: RoomServiceStub;
let c: VotingHistoryComponent;

beforeEach(() => {
  stub = createRoomServiceStub();
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
  c = TestBed.runInInjectionContext(() => new VotingHistoryComponent());
});

describe("edit flow", () => {
  it("VH-08: saving trims and clears editing", () => {
    c.startEdit("k1", "Old");
    expect(c.editingKey()).toBe("k1");
    expect(c.editingValue()).toBe("Old");
    c.editingValue.set("  New ");
    c.saveEdit("k1");
    expect(stub.updateHistoryStory).toHaveBeenCalledWith("k1", "New");
    expect(c.editingKey()).toBeNull();
  });

  it("VH-09: cancel and delete", () => {
    c.startEdit("k1", "Old");
    c.cancelEdit();
    expect(c.editingKey()).toBeNull();
    c.deleteEntry("k1");
    expect(stub.deleteHistoryEntry).toHaveBeenCalledWith("k1");
  });
});

describe("rendering", () => {
  it("VH-10: entries are tracked by key, so two with one timestamp render apart", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const row = (key: string, story: string): HistoryRow => ({
      key,
      story,
      timestamp: 1_700_000_000_000,
      votes: {},
      players: {},
      kindId: "points",
      kindTitle: "Point voting",
      outcome: "",
      line: "No numeric votes",
      labels: {},
    });
    stub.resolvedHistory.set([row("t1", "First"), row("t1#2", "Second")]);
    const fixture = TestBed.createComponent(VotingHistoryComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const names = Array.from(el.querySelectorAll(".story-name")).map((e) => e.textContent);
    expect(names).toEqual(["First", "Second"]);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("NG0955");
    // Deleting the second card targets the second entry
    el.querySelectorAll<HTMLElement>(".action-icon.delete")[1]?.click();
    expect(stub.deleteHistoryEntry).toHaveBeenCalledWith("t1#2");
  });
});
