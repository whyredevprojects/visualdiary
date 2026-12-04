// The preview (kind-preview.ts): three made-up voters on an in-memory room.
import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { CHECK, CHECK_SETTINGS, GATE, POLL, SIZE } from "../../testing/kinds";
import { KindPreviewComponent, PreviewRoom } from "./kind-preview";

let room: PreviewRoom;

function render(kind = SIZE) {
  const fixture = TestBed.createComponent(KindPreviewComponent);
  fixture.componentRef.setInput("kind", kind);
  fixture.detectChanges();
  room = fixture.debugElement.injector.get(PreviewRoom);
  return fixture;
}

beforeEach(() => {
  TestBed.overrideComponent(KindPreviewComponent, { set: { imports: [] } });
});

describe("KindPreviewComponent", () => {
  it("PREV-01: Ana answers the first option; Ben waits; Reveal shows the result", () => {
    const fixture = render();
    expect(room.ballots()).toEqual({ ana: room.options()[0]?.value });
    room.vote(room.options()[1]?.value ?? "");
    room.reveal();
    fixture.detectChanges();
    expect(room.phase()).toBe("revealed");
    expect(fixture.componentInstance.answers().map((a) => a.name)).toEqual(["You", "Ana", "Ben"]);
    // Ben didn't answer: the kind's default counts for him, as in a room
    expect(fixture.componentInstance.answers()[2]?.answer).toBe(
      room.labels()[SIZE.defaultValue ?? ""],
    );
    const text = (fixture.nativeElement as HTMLElement).textContent ?? "";
    expect(text).toContain(room.summary().line);
  });

  it("PREV-02: settings come first: nobody answers until they are filled in", () => {
    render(POLL);
    expect(room.missingSettings().length).toBeGreaterThan(0);
    expect(room.ballots()).toEqual({});
  });

  it("PREV-03: closeWhen closes the round once all three answered; next leads on", () => {
    const fixture = render(GATE);
    const c = fixture.componentInstance;
    room.vote(room.options()[0]?.value ?? "");
    room.answerForBen();
    fixture.detectChanges();
    expect(room.phase()).toBe("revealed");
    const stage = c.next();
    expect(stage).not.toBeNull();
    if (stage) {
      c.follow(stage);
      expect(c.stages()).toHaveLength(2);
      expect(room.kind()).toBe(stage);
      c.back();
      expect(room.kind()).toBe(GATE);
    }
  });

  it("PREV-03b: Reveal shows the stage as it is: next doesn't lead on", () => {
    const fixture = render(GATE);
    room.reveal();
    fixture.detectChanges();
    expect(room.phase()).toBe("revealed");
    expect(fixture.componentInstance.next()).toBeNull();
  });

  it("PREV-04: a timer locks the ballot until Start; Time's up counts the default", () => {
    const fixture = render(CHECK);
    for (const [key, value] of Object.entries(CHECK_SETTINGS)) room.setSetting(key, value);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(room.ballotLocked()).toBe(true);
    room.vote("yes");
    expect(room.ballots()).toEqual({});
    el.querySelector<HTMLElement>("[data-testid=preview-start-timer]")?.click();
    fixture.detectChanges();
    expect(room.ballotLocked()).toBe(false);
    // Ana answers "no", so everyone saying yes never closes it early
    room.vote("yes");
    room.answerForBen();
    fixture.detectChanges();
    expect(room.phase()).toBe("voting");
    room.reveal();
    expect(room.ballots()).toEqual({ ana: "no", you: "yes", ben: "yes" });
  });
});
