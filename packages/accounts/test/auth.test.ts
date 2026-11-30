import { describe, expect, it } from "vitest";
import {
  ACCOUNT_LIMITS,
  createAccountsAuth,
  isEmailAllowed,
  MissingAuthSecretError,
  nameFromEmail,
  secureCookiesFor,
} from "../src/server/auth";
import { describeError } from "../src/server/errors";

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

describe("createAccountsAuth", () => {
  const base = { AUTH_RATE_LIMITER: {} as RateLimit };
  const options = { db: {} as D1Database, branding: { productName: "Test" } };

  it("refuses to start without a strong secret (no silent public default)", () => {
    expect(() => createAccountsAuth({ ...base, BETTER_AUTH_SECRET: "" }, options)).toThrow(
      MissingAuthSecretError,
    );
    expect(() => createAccountsAuth({ ...base, BETTER_AUTH_SECRET: "short" }, options)).toThrow(
      MissingAuthSecretError,
    );
  });

  it("starts with a secret of at least 32 characters", () => {
    expect(() =>
      createAccountsAuth({ ...base, BETTER_AUTH_SECRET: "x".repeat(32) }, options),
    ).not.toThrow();
  });
});

describe("describeError", () => {
  it("never surfaces a failed query's params", () => {
    const wrapped = new Error(
      "Failed query: insert into entries values (?)\nparams: my private text",
      {
        cause: new Error("D1_ERROR: UNIQUE constraint failed: entries.id"),
      },
    );
    wrapped.name = "DrizzleQueryError";
    const described = describeError(wrapped);
    expect(JSON.stringify(described)).not.toContain("private");
    expect(described.message).toContain("UNIQUE constraint failed");
  });
});
