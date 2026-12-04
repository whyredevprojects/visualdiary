// The room's kind picker (RoomViewComponent): the two built-in modes, then the plugin kinds
// once the room turns Labs on. The mode buttons themselves are pinned by
// confidence-buttons.spec.ts.
import { type ComponentFixture, TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOOD, POLL, SIZE } from "../../testing/kinds";
import { createRoomServiceStub, type RoomServiceStub } from "../../testing/room-service-stub";
import { POINTS } from "../kinds/core";
import { loadLabKinds } from "../kinds/registry";
import { RoomService } from "../services/room.service";
import type { ResolvedKind } from "../shared/kind";
import { RoomViewComponent } from "./room-view";

let stub: RoomServiceStub;
let fixture: ComponentFixture<RoomViewComponent>;
let el: HTMLElement;
let labKinds: readonly ResolvedKind[];

const text = (e: Element) => e.textContent?.replace(/\s+/g, " ").trim() ?? "";
const buttons = () => Array.from(el.querySelectorAll<HTMLElement>(".mode-switch wa-button"));
const button = (label: string) => {
  const found = buttons().find((b) => text(b) === label);
  if (!found) throw new Error(`no wa-button "${label}"`);
  return found;
};

function render(): void {
  fixture = TestBed.createComponent(RoomViewComponent);
  fixture.detectChanges();
  el = fixture.nativeElement as HTMLElement;
}

/** Lets the picker's lazy load of the plugin kinds land. */
async function loaded(): Promise<void> {
  await loadLabKinds();
  await fixture.whenStable();
  fixture.detectChanges();
}

beforeEach(async () => {
  stub = createRoomServiceStub();
  vi.spyOn(
    RoomViewComponent.prototype as unknown as { fireConfetti(): void },
    "fireConfetti",
  ).mockImplementation(() => undefined);
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
  // The child components have their own specs; here they are just their tags
  TestBed.overrideComponent(RoomViewComponent, { set: { imports: [] } });
  labKinds = await loadLabKinds();
});

afterEach(() => vi.restoreAllMocks());

describe("kind picker", () => {
  it("PICK-01: without Labs only the built-in modes are offered", async () => {
    render();
    await loaded();
    expect(buttons().map(text)).toEqual(["Point voting", "Confidence check", "Labs"]);
    expect(button("Point voting").getAttribute("aria-checked")).toBe("true");
    expect(button("Labs").getAttribute("aria-pressed")).toBe("false");
  });

  it("PICK-02: the Labs button toggles Labs for the room", () => {
    render();
    button("Labs").click();
    expect(stub.toggleLabs).toHaveBeenCalledTimes(1);
  });

  it("PICK-03: with Labs on, every plugin kind is offered, marked Labs", async () => {
    stub.labs.set(true);
    render();
    await loaded();
    expect(labKinds.length).toBeGreaterThan(0);
    expect(buttons().map(text)).toEqual([
      "Point voting",
      "Confidence check",
      ...labKinds.map((kind) => `${kind.title} Labs`),
      "Labs",
    ]);
    expect(button("Labs").getAttribute("aria-pressed")).toBe("true");
    expect(el.querySelectorAll(".mode-switch wa-badge")).toHaveLength(labKinds.length);
  });

  it("PICK-04: picking a plugin kind hands the room its resolved definition", async () => {
    stub.labs.set(true);
    render();
    await loaded();
    const kind = labKinds[0];
    button(`${kind.title} Labs`).click();
    expect(stub.selectKind).toHaveBeenCalledWith(kind);
  });

  it("PICK-05: the picked kind is the checked one; Point voting leaves it", async () => {
    stub.labs.set(true);
    stub.kind.set(labKinds[0]);
    render();
    await loaded();
    const picked = button(`${labKinds[0].title} Labs`);
    expect(picked.getAttribute("aria-checked")).toBe("true");
    expect(picked.getAttribute("variant")).toBe("brand");
    expect(button("Point voting").getAttribute("aria-checked")).toBe("false");
    button("Point voting").click();
    expect(stub.selectKind).toHaveBeenCalledWith(POINTS);
  });

  it("PICK-06: in a confidence check no voting kind is checked", async () => {
    stub.labs.set(true);
    stub.kind.set(labKinds[0]);
    stub.mode.set("confidence");
    render();
    await loaded();
    expect(button("Confidence check").getAttribute("aria-checked")).toBe("true");
    expect(button(`${labKinds[0].title} Labs`).getAttribute("aria-checked")).toBe("false");
    expect(button("Point voting").getAttribute("aria-checked")).toBe("false");
  });

  it("PICK-07: plugin kinds can't be picked while a check runs", async () => {
    stub.labs.set(true);
    stub.mode.set("confidence");
    stub.checkPhase.set("checking");
    render();
    await loaded();
    const plugin = button(`${labKinds[0].title} Labs`);
    expect(plugin.hasAttribute("disabled")).toBe(true);
    stub.checkPhase.set("setup");
    fixture.detectChanges();
    expect(plugin.hasAttribute("disabled")).toBe(false);
    // Leaving the confidence check needs the server
    stub.connected.set(false);
    fixture.detectChanges();
    expect(plugin.hasAttribute("disabled")).toBe(true);
  });
});

describe("what a kind adds to the room", () => {
  const has = (tag: string) => el.querySelector(tag) !== null;

  it("PICK-08: point voting: the ballot, nothing else", () => {
    render();
    expect(has("app-ballot")).toBe(true);
    expect(has("app-kind-settings")).toBe(false);
    expect(has("app-option-results")).toBe(false);
  });

  it("PICK-09: a kind with settings shows its form, to observers too", () => {
    stub.kind.set(POLL);
    stub.isObserver.set(true);
    render();
    expect(has("app-kind-settings")).toBe(true);
    expect(has("app-ballot")).toBe(false);
  });

  it("PICK-10: results per option show once the round is revealed", () => {
    stub.kind.set(POLL);
    render();
    expect(has("app-option-results")).toBe(false);
    stub.phase.set("revealed");
    fixture.detectChanges();
    expect(has("app-option-results")).toBe(true);
  });

  it("PICK-11: ...or right away when the kind's votes are live", () => {
    stub.kind.set({ ...MOOD, results: { layout: "per-option", stat: "mode" } });
    render();
    expect(has("app-option-results")).toBe(true);
  });

  it("PICK-12: a kind's own idea of consensus decides the confetti", () => {
    stub.kind.set({ ...SIZE, results: { ...SIZE.results, celebrate: "unanimous" } });
    stub.votes.set({ p1: "s", p2: "s", p3: "unsure" });
    stub.phase.set("revealed");
    render();
    expect(fixture.componentInstance.hasConsensus()).toBe(true);
    stub.kind.set(SIZE);
    expect(fixture.componentInstance.hasConsensus()).toBe(false);
  });
});
