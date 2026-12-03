import { describe, expect, it } from "vitest";
import { GOOGLE_ERRORS, googleError, googleHandoffPath } from "../src/central/google";
import { googleConnectedEmail } from "../src/server/email-templates";
import {
  blankProviderTokens,
  GOOGLE_ENDPOINTS,
  googleConfigured,
  googleEmailVerified,
  googleEndpoints,
} from "../src/server/google";

describe("googleConfigured", () => {
  it("needs both the client ID and the secret", () => {
    expect(googleConfigured({})).toBe(false);
    expect(googleConfigured({ GOOGLE_CLIENT_ID: "id" })).toBe(false);
    expect(googleConfigured({ GOOGLE_CLIENT_SECRET: "secret" })).toBe(false);
    expect(googleConfigured({ GOOGLE_CLIENT_ID: " ", GOOGLE_CLIENT_SECRET: "secret" })).toBe(false);
    expect(googleConfigured({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })).toBe(true);
  });
});

describe("googleEndpoints", () => {
  it("is Google's own in production, whatever GOOGLE_OAUTH_ORIGIN says", () => {
    for (const origin of [undefined, "http://localhost:5195", "https://evil.example"]) {
      expect(
        googleEndpoints({
          BETTER_AUTH_URL: "https://accounts.deskdrawer.work",
          ...(origin ? { GOOGLE_OAUTH_ORIGIN: origin } : {}),
        }),
      ).toBe(GOOGLE_ENDPOINTS);
    }
  });

  it("points at a local fake only when both origins are plain-http localhost", () => {
    expect(
      googleEndpoints({
        BETTER_AUTH_URL: "http://localhost:5196",
        GOOGLE_OAUTH_ORIGIN: "http://localhost:5195/ignored",
      }),
    ).toEqual({
      authorization: "http://localhost:5195/o/oauth2/v2/auth",
      token: "http://localhost:5195/token",
      userinfo: "http://localhost:5195/v1/userinfo",
    });
    for (const origin of ["https://localhost:5195", "http://example.com", "not a url"]) {
      expect(
        googleEndpoints({ BETTER_AUTH_URL: "http://localhost:5196", GOOGLE_OAUTH_ORIGIN: origin }),
      ).toBe(GOOGLE_ENDPOINTS);
    }
  });
});

describe("googleEmailVerified", () => {
  it("counts only an explicit true", () => {
    expect(googleEmailVerified({ email_verified: true })).toBe(true);
    expect(googleEmailVerified({ email_verified: "true" })).toBe(true);
    for (const value of [false, "false", undefined, "yes", 1 as unknown as boolean]) {
      expect(googleEmailVerified({ email_verified: value })).toBe(false);
    }
  });
});

describe("googleError", () => {
  it("words every code as one of a few, never echoing what came in", () => {
    expect(googleError("access_denied")).toBe("access_denied");
    expect(googleError("email_not_verified")).toBe("email_not_verified");
    // An unverified address that matches an account reads the same.
    expect(googleError("account_not_linked")).toBe("email_not_verified");
    expect(googleError("domain_restricted")).toBe("domain_restricted");
    expect(googleError("state_mismatch")).toBe("google_expired");
    expect(googleError("account_already_linked_to_different_user")).toBe("google_in_use");
    for (const other of [null, "", "invalid_code", "<script>", "unable_to_get_user_info"]) {
      expect(googleError(other)).toBe("google_failed");
    }
    for (const code of ["x", "state_invalid", "no_code"]) {
      expect(GOOGLE_ERRORS).toContain(googleError(code));
    }
  });
});

describe("googleHandoffPath", () => {
  it("is the SPA's handoff, marked as after a Google sign-in", () => {
    expect(googleHandoffPath("https://tidemark.deskdrawer.work/a?b=1")).toBe(
      "/continue?return_to=https%3A%2F%2Ftidemark.deskdrawer.work%2Fa%3Fb%3D1&after=google",
    );
  });
});

describe("blankProviderTokens", () => {
  it("drops every token and expiry, keeping the rest", () => {
    expect(
      blankProviderTokens({
        providerId: "google",
        accountId: "sub",
        email: "ada@gmail.com",
        accessToken: "ya29",
        refreshToken: "1//r",
        idToken: "eyJ",
        accessTokenExpiresAt: new Date(),
        refreshTokenExpiresAt: new Date(),
      }),
    ).toEqual({
      providerId: "google",
      accountId: "sub",
      email: "ada@gmail.com",
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
    });
  });
});

describe("googleConnectedEmail", () => {
  const branding = { productName: "Desk Drawer", accountName: "Desk Drawer", accent: "#7d5510" };

  it("names the Google address and links to the account page", () => {
    const email = googleConnectedEmail(branding, "ada@example.com", {
      googleEmail: "ada@gmail.com",
      accountUrl: "https://accounts.deskdrawer.work/account",
    });
    expect(email.subject).toBe("Google sign-in was added to your Desk Drawer account");
    expect(email.text).toContain("The Google account ada@gmail.com can now sign in");
    expect(email.text).toContain("https://accounts.deskdrawer.work/account");
    expect(email.html).toContain("disconnect Google and sign out everywhere");
  });

  it("escapes the address Google reported", () => {
    const email = googleConnectedEmail(branding, "ada@example.com", {
      googleEmail: '<img src=x onerror="alert(1)">@gmail.com',
      accountUrl: "https://accounts.deskdrawer.work/account",
    });
    expect(email.html).not.toContain("<img");
    expect(email.html).toContain("&lt;img");
  });
});
