import { describe, expect, it } from "vitest";
import {
  ACCOUNT_LIMITS,
  isEmailAllowed,
  nameFromEmail,
  secureCookiesFor,
} from "../src/server/auth";

describe("isEmailAllowed", () => {
  it("allows everyone when no domains are configured", () => {
    expect(isEmailAllowed("anyone@anywhere.org", [])).toBe(true);
  });

  it("matches the domain exactly, case-insensitively", () => {
    const domains = ["acme.com", "acme.io"];
    expect(isEmailAllowed("ann@acme.com", domains)).toBe(true);
    expect(isEmailAllowed("ann@ACME.IO", domains)).toBe(true);
    expect(isEmailAllowed("ann@evil.com", domains)).toBe(false);
    expect(isEmailAllowed("ann@sub.acme.com", domains)).toBe(false);
    expect(isEmailAllowed("ann@acme.com.evil.com", domains)).toBe(false);
    expect(isEmailAllowed("ann@notacme.com", domains)).toBe(false);
  });

  it("uses the last @ so a local part can't smuggle the domain", () => {
    expect(isEmailAllowed('"x@acme.com"@evil.com', ["acme.com"])).toBe(false);
  });
});

describe("nameFromEmail", () => {
  it.each([
    ["alice.moreau@acme.com", "Alice Moreau"],
    ["jane.doe-1987@acme.com", "Jane Doe"],
    ["bob@acme.com", "Bob"],
    ["1234@acme.com", "1234"],
  ])("%s → %s", (email, name) => {
    expect(nameFromEmail(email)).toBe(name);
  });

  it("caps the length", () => {
    expect(nameFromEmail(`${"a".repeat(200)}@x.com`)).toHaveLength(ACCOUNT_LIMITS.nameMax);
  });
});

describe("secureCookiesFor", () => {
  it("is secure unless the origin is explicitly plain http", () => {
    expect(secureCookiesFor("https://a.example")).toBe(true);
    expect(secureCookiesFor(undefined)).toBe(true);
    expect(secureCookiesFor("http://localhost:5173")).toBe(false);
  });
});
