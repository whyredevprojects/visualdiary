import { type ComponentFixture, TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { POLL } from "../../../testing/kinds";
import { createRoomServiceStub, type RoomServiceStub } from "../../../testing/room-service-stub";
import { RoomService } from "../../services/room.service";
import { KindSettingsComponent } from "./kind-settings";

type Input = HTMLElement & { value: string; checked: boolean };

let stub: RoomServiceStub;
let fixture: ComponentFixture<KindSettingsComponent>;
let el: HTMLElement;

const inputs = () => Array.from(el.querySelectorAll<Input>("wa-input"));
const choices = () => inputs().filter((i) => i.getAttribute("placeholder")?.startsWith("Choice"));
const checkbox = () => el.querySelector<Input>("wa-checkbox");

function type(input: Input, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

beforeEach(() => {
  stub = createRoomServiceStub();
  stub.kind.set(POLL);
  TestBed.configureTestingModule({ providers: [{ provide: RoomService, useValue: stub }] });
  fixture = TestBed.createComponent(KindSettingsComponent);
  fixture.detectChanges();
  el = fixture.nativeElement as HTMLElement;
});

describe("KindSettingsComponent", () => {
  it("SET-01: a control per field of the kind", () => {
    const [question, link] = inputs();
    expect(question.getAttribute("label")).toBe("Question");
    expect(question.getAttribute("type")).toBe("text");
    expect(link.getAttribute("label")).toBe("Link");
    expect(link.getAttribute("type")).toBe("url");
    expect(link.getAttribute("placeholder")).toBe("https://…");
    expect(choices().map((i) => i.getAttribute("placeholder"))).toEqual(["Choice 1", "Choice 2"]);
    expect(checkbox()?.textContent?.trim()).toBe("Anonymous");
  });

  it("SET-02: typing writes the setting; the stored value shows", () => {
    type(inputs()[0], "Lunch?");
    expect(stub.setSetting).toHaveBeenCalledWith("question", "Lunch?");
    stub.settings.set({ question: "Dinner?" });
    fixture.detectChanges();
    expect(inputs()[0].value).toBe("Dinner?");
  });

  it("SET-03: ticking writes the setting", () => {
    const box = checkbox();
    if (!box) throw new Error("no checkbox");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect(stub.setSetting).toHaveBeenCalledWith("secret", true);
    stub.settings.set({ secret: true });
    fixture.detectChanges();
    expect(box.checked).toBe(true);
  });

  it("SET-04: a list grows one input at a time, up to its maximum", () => {
    type(choices()[1], "Sushi");
    expect(stub.setSetting).toHaveBeenLastCalledWith("choices", ["", "Sushi"]);
    stub.settings.set({ choices: ["Pizza", "Sushi"] });
    fixture.detectChanges();
    expect(choices().map((i) => i.value)).toEqual(["Pizza", "Sushi", ""]);
    stub.settings.set({ choices: ["Pizza", "Sushi", "Tacos", "Soup"] });
    fixture.detectChanges();
    expect(choices()).toHaveLength(4);
  });

  it("SET-05: emptying the last item of a list drops it", () => {
    stub.settings.set({ choices: ["Pizza", "Sushi"] });
    fixture.detectChanges();
    type(choices()[1], "");
    expect(stub.setSetting).toHaveBeenLastCalledWith("choices", ["Pizza"]);
    type(choices()[0], "Pasta");
    expect(stub.setSetting).toHaveBeenLastCalledWith("choices", ["Pasta", "Sushi"]);
  });

  it("SET-06: fixed once the round is revealed", () => {
    expect(inputs().some((i) => i.hasAttribute("disabled"))).toBe(false);
    stub.phase.set("revealed");
    fixture.detectChanges();
    expect(inputs().every((i) => i.hasAttribute("disabled"))).toBe(true);
    expect(checkbox()?.hasAttribute("disabled")).toBe(true);
  });

  it("SET-07: fixed while a kind's countdown runs", () => {
    stub.kind.set({ ...POLL, timer: { seconds: 60 } });
    fixture.detectChanges();
    expect(inputs().some((i) => i.hasAttribute("disabled"))).toBe(false);
    stub.timerState.set("running");
    stub.timerEndTime.set(Date.now() + 60_000);
    fixture.detectChanges();
    expect(inputs().every((i) => i.hasAttribute("disabled"))).toBe(true);
  });
});
