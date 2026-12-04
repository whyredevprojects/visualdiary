import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANN, provideFakeAccounts, signIn } from "../../testing/fake-auth";
import { createRoomServiceStub, type RoomServiceStub } from "../../testing/room-service-stub";
import { SESSION_ID } from "../../testing/team-api-stub";
import { AuthService } from "../auth/auth.service";
import { RoomService } from "../services/room.service";
import {
  focusSessionHeading,
  type SessionTrouble,
  TeamSessionViewComponent,
} from "./team-session-view";

let room: RoomServiceStub;

function render() {
  const fixture = TestBed.createComponent(TeamSessionViewComponent);
  fixture.componentRef.setInput("channel", `t-${SESSION_ID}`);
  fixture.componentRef.setInput("heading", "Checkout");
  fixture.componentRef.setInput("sessionLabel", "Sprint 42 refinement");
  const troubles: SessionTrouble[] = [];
  fixture.componentInstance.trouble.subscribe((t) => troubles.push(t));
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, troubles };
}

beforeEach(() => {
  room = createRoomServiceStub();
  TestBed.configureTestingModule({
    providers: [{ provide: RoomService, useValue: room }, provideFakeAccounts()],
  });
  // The poker table itself is RoomViewComponent's business (room-view.spec.ts)
  TestBed.overrideComponent(TeamSessionViewComponent, {
    set: { imports: [], template: "<h1>Checkout</h1>" },
  });
  signIn(TestBed.inject(AuthService));
});

afterEach(() => vi.restoreAllMocks());

describe("TeamSessionViewComponent", () => {
  it("TSV-01: connects to the session channel with the account's name", () => {
    render();
    expect(room.connectTo).toHaveBeenCalledWith(`t-${SESSION_ID}`, ANN.name);
  });

  it("TSV-02: a final close is reported to the page", () => {
    const { fixture, troubles } = render();
    room.ended.set("closed");
    fixture.detectChanges();
    expect(troubles).toEqual(["closed"]);
  });

  it("TSV-03: refused upgrades are reported every RECHECK_AFTER_FAILURES attempts", () => {
    const { fixture, troubles } = render();
    room.failedAttempts.set(1);
    fixture.detectChanges();
    expect(troubles).toEqual([]);
    room.failedAttempts.set(2);
    fixture.detectChanges();
    expect(troubles).toEqual(["refused"]);
  });

  it("TSV-04: leaving disconnects", () => {
    const { fixture } = render();
    fixture.destroy();
    expect(room.disconnect).toHaveBeenCalled();
  });

  it("TSV-05: focusSessionHeading focuses the table's heading", () => {
    const { fixture } = render();
    document.body.appendChild(fixture.nativeElement);
    focusSessionHeading(fixture.nativeElement);
    expect(document.activeElement?.tagName).toBe("H1");
    fixture.nativeElement.remove();
  });
});
