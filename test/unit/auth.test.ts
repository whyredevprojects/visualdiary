import { describe, expect, it } from "vitest";
import { isEmailAllowed } from "../../src/worker/auth";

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
