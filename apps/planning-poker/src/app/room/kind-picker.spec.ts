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
import type { TeamKindDto, TeamKindsDto } from "../shared/team-api";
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

function render(inputs: { team?: boolean; kindList?: TeamKindsDto | null } = {}): void {
  fixture = TestBed.createComponent(RoomViewComponent);
  if (inputs.team !== undefined) fixture.componentRef.setInput("team", inputs.team);
  if (inputs.kindList !== undefined) fixture.componentRef.setInput("kindList", inputs.kindList);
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

/** A saved type as the API serves it. */
const saved = (n: number, title: string, rev = 1, by = "Dana K."): TeamKindDto => ({
  kind: { ...POLL, id: `custom-${String(n).padStart(20, "0")}`, title },
  rev,
  createdBy: `user-${n}`,
  createdByName: by,
});

describe("team rooms", () => {
  it("PICK-20: exactly the types the team has on, saved ones marked Custom; no Labs toggle", async () => {
    const triage = saved(1, "Sizing");
    render({ team: true, kindList: { off: [labKinds[0].id], kinds: [triage] } });
    await loaded();
    expect(buttons().map(text)).toEqual([
      "Point voting",
      "Confidence check",
      ...labKinds.slice(1).map((kind) => kind.title),
      "Sizing Custom",
    ]);
    expect(button("Sizing Custom").getAttribute("title")).toBe("By Dana K. · only in this team");
    expect(stub.setKindList).toHaveBeenLastCalledWith([triage]);
  });

  it("PICK-21: a saved type is picked with its rev", async () => {
    const triage = saved(1, "Sizing", 42);
    render({ team: true, kindList: { off: [], kinds: [triage] } });
    await loaded();
    button("Sizing Custom").click();
    expect(stub.selectKind).toHaveBeenCalledWith(triage.kind, 42);
  });

  it("PICK-22: confidence check off hides its button", async () => {
    render({ team: true, kindList: { off: ["confidence"], kinds: [] } });
    await loaded();
    expect(buttons().map(text)).not.toContain("Confidence check");
    expect(buttons().map(text)[0]).toBe("Point voting");
  });

  it("PICK-23: until the list loads only the core modes show", async () => {
    render({ team: true, kindList: null });
    await loaded();
    expect(buttons().map(text)).toEqual(["Point voting", "Confidence check"]);
  });

  it("PICK-24: a picked type the team no longer offers stays, marked Removed", async () => {
    const gone = saved(9, "Old poll");
    stub.kind.set(gone.kind);
    render({ team: true, kindList: { off: [], kinds: [] } });
    await loaded();
    const removed = button("Old poll Removed");
    expect(removed.getAttribute("aria-checked")).toBe("true");
    expect(removed.hasAttribute("disabled")).toBe(true);
    // Once the room picks another type it is gone
    stub.kind.set(POINTS);
    fixture.detectChanges();
    expect(buttons().map(text)).not.toContain("Old poll Removed");
  });

  it("PICK-25: point voting off: a fresh room moves to the first type on", async () => {
    render({ team: true, kindList: { off: ["points"], kinds: [] } });
    await loaded();
    expect(stub.selectKind).toHaveBeenCalledWith(labKinds[0]);
  });

  it("PICK-26: point voting off: a room with votes stays, Point voting marked Removed", async () => {
    stub.votes.set({ p1: "3" });
    render({ team: true, kindList: { off: ["points"], kinds: [] } });
    await loaded();
    expect(stub.selectKind).not.toHaveBeenCalled();
    expect(buttons().map(text)[0]).toBe("Point voting Removed");
  });

  it("PICK-27: with nothing playable on, point voting stays offered", async () => {
    const off = ["points", ...labKinds.map((k) => k.id)];
    render({ team: true, kindList: { off, kinds: [] } });
    await loaded();
    expect(buttons().map(text)).toEqual(["Point voting", "Confidence check"]);
  });

  it("PICK-28: two buttons with one title: the saved one adds its creator", async () => {
    const twin = saved(2, labKinds[0].title, 1, "Sam T.");
    render({ team: true, kindList: { off: [], kinds: [twin] } });
    await loaded();
    expect(buttons().map(text)).toContain(`${labKinds[0].title} · Sam T. Custom`);
  });

  it("PICK-29: Labs on in the doc changes nothing in a team room", async () => {
    stub.labs.set(true);
    render({ team: true, kindList: { off: [], kinds: [] } });
    await loaded();
    expect(el.querySelectorAll(".mode-switch wa-badge")).toHaveLength(0);
    expect(buttons().map(text)).not.toContain("Labs");
  });
});

describe("quick rooms", () => {
  it("PICK-30: signed out: core and Labs, as before", async () => {
    render({ kindList: null });
    await loaded();
    expect(buttons().map(text)).toEqual(["Point voting", "Confidence check", "Labs"]);
    expect(stub.setKindList).toHaveBeenLastCalledWith([]);
  });

  it("PICK-31: signed in: their saved types too, before the Labs toggle", async () => {
    const mine = saved(3, "Risk poll");
    render({ kindList: { off: [], kinds: [mine] } });
    await loaded();
    expect(buttons().map(text)).toEqual([
      "Point voting",
      "Confidence check",
      "Risk poll Custom",
      "Labs",
    ]);
    expect(button("Risk poll Custom").getAttribute("title")).toBe("By Dana K.");
    button("Risk poll Custom").click();
    expect(stub.selectKind).toHaveBeenCalledWith(mine.kind, 1);
    // Labs still adds the plugin kinds
    stub.labs.set(true);
    fixture.detectChanges();
    await loaded();
    expect(buttons().map(text)).toContain(`${labKinds[0].title} Labs`);
  });
});
