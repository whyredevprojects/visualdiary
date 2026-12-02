import { beforeEach, describe, expect, it } from "vitest";
import { forgetInvite, readInvite, rememberInvite } from "./invite-links";

beforeEach(() => localStorage.clear());

describe("invite links kept on this device", () => {
  const invite = { token: "tok", path: "/join/tok", createdAt: 100 };

  it("INV-01: a remembered link is shown while it is the team's current one", () => {
    rememberInvite("t1", invite);
    expect(readInvite("t1", 100)).toBe("/join/tok");
    // Only the path is kept
    expect(localStorage.getItem("pp-invite-t1")).toBe('{"path":"/join/tok","createdAt":100}');
  });

  it("INV-02: a link replaced elsewhere (or turned off) is dropped", () => {
    rememberInvite("t1", invite);
    expect(readInvite("t1", 200)).toBeNull();
    expect(localStorage.getItem("pp-invite-t1")).toBeNull();
    rememberInvite("t1", invite);
    expect(readInvite("t1", null)).toBeNull();
  });

  it("INV-03: junk and other teams' links are ignored", () => {
    localStorage.setItem("pp-invite-t1", '{"path":"https://evil.example","createdAt":100}');
    expect(readInvite("t1", 100)).toBeNull();
    localStorage.setItem("pp-invite-t1", "not json");
    expect(readInvite("t1", 100)).toBeNull();
    rememberInvite("t2", invite);
    expect(readInvite("t1", 100)).toBeNull();
  });

  it("INV-04: forget", () => {
    rememberInvite("t1", invite);
    forgetInvite("t1");
    expect(readInvite("t1", 100)).toBeNull();
  });
});
