import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanCode,
  handoffPath,
  hasToolContext,
  localNext,
  loginPath,
  normaliseEmail,
  readPending,
  rememberPending,
  resolveDestination,
  secondsLeft,
  signedInWith,
} from "./destination";

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("resolveDestination", () => {
  it("accepts a registered app and shows its context", () => {
    const d = resolveDestination("https://poker.deskdrawer.work/t/abc", false);
    expect(d).toMatchObject({ valid: true, url: "https://poker.deskdrawer.work/t/abc" });
    expect(d.app.name).toBe("Planning Poker");
    expect(hasToolContext(d)).toBe(true);
  });

  it.each([
    "https://tidemark.deskdrawer.work.evil.com/",
    "https://evil.deskdrawer.work/",
    "//poker.deskdrawer.work/",
    "javascript:alert(1)",
    "https://user:pw@poker.deskdrawer.work/",
    "http://localhost:5174/",
  ])("treats %s as no destination", (value) => {
    const d = resolveDestination(value, false);
    expect(d.valid).toBe(false);
    expect(d.app.id).toBe("home");
    expect(hasToolContext(d)).toBe(false);
  });

  it("accepts dev origins only on a plain-http login origin", () => {
    expect(resolveDestination("http://localhost:5174/", true).app.id).toBe("tidemark");
  });

  it("gives the home app no tool chip even when valid", () => {
    expect(hasToolContext(resolveDestination("https://deskdrawer.work/", false))).toBe(false);
  });
});

describe("paths", () => {
  it("builds the handoff and login paths", () => {
    expect(handoffPath("https://deskdrawer.work/")).toBe(
      "/continue?return_to=https%3A%2F%2Fdeskdrawer.work%2F",
    );
    // After an email sign-in the hand-off may offer a passkey (design 3.4).
    expect(handoffPath("https://deskdrawer.work/", { after: "email" })).toBe(
      "/continue?return_to=https%3A%2F%2Fdeskdrawer.work%2F&after=email",
    );
    // The Worker builds the same path after a Google sign-in.
    expect(handoffPath("https://deskdrawer.work/", { after: "google" })).toBe(
      "/continue?return_to=https%3A%2F%2Fdeskdrawer.work%2F&after=google",
    );
    expect(signedInWith("google")).toBe("google");
    expect(signedInWith("email")).toBe("email");
    expect(signedInWith("passkey")).toBeNull();
    expect(loginPath({ next: "/account", notice: "session-ended" })).toBe(
      "/login?next=%2Faccount&notice=session-ended",
    );
    expect(loginPath()).toBe("/login");
  });

  it("only allows this origin's own pages as next", () => {
    expect(localNext("/account")).toBe("/account");
    expect(localNext("//evil.com")).toBeNull();
    expect(localNext("/api/continue")).toBeNull();
  });
});

describe("pending sign-in", () => {
  it("keeps the absolute destination for the confirm page", () => {
    rememberPending({ email: "ada@example.com", returnTo: "https://tidemark.deskdrawer.work/x" });
    expect(readPending()).toEqual({
      email: "ada@example.com",
      returnTo: "https://tidemark.deskdrawer.work/x",
    });
  });

  it("forgets it after 15 minutes", () => {
    rememberPending({ email: "ada@example.com", returnTo: "https://deskdrawer.work/" });
    expect(readPending(Date.now() + 15 * 60 * 1000 + 1)).toBeNull();
    expect(readPending()).toBeNull();
  });
});

describe("input helpers", () => {
  it("keeps six digits of a pasted code", () => {
    expect(cleanCode(" 419-237 ")).toBe("419237");
    expect(cleanCode("12345678")).toBe("123456");
  });

  it("normalises an address", () => {
    expect(normaliseEmail("  Ada@Example.COM ")).toBe("ada@example.com");
    expect(normaliseEmail("ada@")).toBeNull();
    expect(normaliseEmail("a b@c.de")).toBeNull();
  });

  it("counts the resend wait in whole seconds", () => {
    expect(secondsLeft(10_000, 0)).toBe(10);
    expect(secondsLeft(10_000, 9_001)).toBe(1);
    expect(secondsLeft(10_000, 12_000)).toBe(0);
  });
});
