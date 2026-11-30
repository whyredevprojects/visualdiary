import { describe, expect, it } from "vitest";
import { safeNext } from "../src/client/safe-next";

const ORIGIN = "https://diary.example";

describe("safeNext", () => {
  it.each([
    ["/teams/1?x=2#y", "/teams/1?x=2#y"],
    ["/join/abc", "/join/abc"],
  ])("keeps same-origin path %s", (input, expected) => {
    expect(safeNext(input, ORIGIN)).toBe(expected);
  });

  it.each([
    null,
    "",
    "teams",
    "//evil.com",
    "/\\evil.com",
    "/\\/evil.com",
    "https://evil.com",
    "javascript:alert(1)",
  ])("rejects %j", (input) => {
    expect(safeNext(input, ORIGIN)).toBe("/");
  });
});
