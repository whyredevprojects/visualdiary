import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { createRoomServiceStub, type RoomServiceStub } from "../../../testing/room-service-stub";
import { RoomService } from "../../services/room.service";
import { VotingHistoryComponent } from "./voting-history";

const T0 = 1_700_000_000_000;
let stub: RoomServiceStub;
let c: VotingHistoryComponent;

beforeEach(() => {
  stub = createRoomServiceStub();
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
  c = TestBed.runInInjectionContext(() => new VotingHistoryComponent());
});

describe("edit flow", () => {
  it("VH-08: saving trims and clears editing", () => {
    c.startEdit(T0, "Old");
    expect(c.editingTimestamp()).toBe(T0);
    expect(c.editingValue()).toBe("Old");
    c.editingValue.set("  New ");
    c.saveEdit(T0);
    expect(stub.updateHistoryStory).toHaveBeenCalledWith(T0, "New");
    expect(c.editingTimestamp()).toBeNull();
  });

  it("VH-09: cancel and delete", () => {
    c.startEdit(T0, "Old");
    c.cancelEdit();
    expect(c.editingTimestamp()).toBeNull();
    c.deleteEntry(T0);
    expect(stub.deleteHistoryEntry).toHaveBeenCalledWith(T0);
  });
});
