import { describe, expect, it } from "vitest";
import { matchesSafetyBackstop } from "../../src/shared/safety";

describe("safety backstop", () => {
  it.each([
    "everyone would be better off if I just wasn't around",
    "I want to die",
    "I've been thinking about suicide",
    "I keep thinking I should kill myself",
    "I don’t want to be alive anymore",
    "thinking about hurting myself again",
    "self-harm",
  ])("matches explicit wording: %s", (text) => {
    expect(matchesSafetyBackstop(text)).toBe(true);
  });

  it.each([
    "this deploy is killing me",
    "I could murder whoever wrote this build script",
    "I could have died of embarrassment",
    "the release killed the old service",
    "Missed the deadline again and I'm so tired",
    "we need to end the project",
  ])("ignores work idiom: %s", (text) => {
    expect(matchesSafetyBackstop(text)).toBe(false);
  });

  it("checks every field it is given", () => {
    expect(matchesSafetyBackstop("Nothing.", "fine", "I want to die")).toBe(true);
  });
});
