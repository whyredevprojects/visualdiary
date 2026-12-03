import { describe, expect, it } from "vitest";
import { ApiError } from "../api";
import {
  codeProblem,
  connectGoogleProblem,
  linkFailure,
  loginErrorNotice,
  sendEmailProblem,
} from "./messages";

describe("codeProblem (design 3.2)", () => {
  it.each([
    [new ApiError(400, "INVALID_OTP", ""), /didn't match/, "danger"],
    [new ApiError(400, "OTP_EXPIRED", ""), /has expired/, "info"],
    [new ApiError(403, "TOO_MANY_ATTEMPTS", "Too many attempts"), /used up/, "info"],
    [
      new ApiError(403, "TOO_MANY_ATTEMPTS", "Too many wrong codes for this address."),
      /paused for this address/,
      "info",
    ],
    [new ApiError(429, "rate_limited", ""), /from your network/, "danger"],
    [new ApiError(0, null, ""), /offline/, "danger"],
  ] as const)("%o", (error, message, tone) => {
    const problem = codeProblem(error);
    expect(problem.message).toMatch(message);
    expect(problem.tone).toBe(tone);
  });
});

describe("sendEmailProblem", () => {
  it("words Turnstile and domain failures", () => {
    expect(sendEmailProblem(new ApiError(403, "captcha_failed", "")).message).toMatch(/human/);
    expect(sendEmailProblem(new ApiError(400, "domain_restricted", "")).message).toMatch(
      /can't sign in here/,
    );
    expect(sendEmailProblem(new ApiError(500, null, "")).message).toBe(
      "Couldn't send the email. Try again.",
    );
  });

  it("never says whether an address has an account", () => {
    for (const code of ["INVALID_OTP", "USER_NOT_FOUND", null]) {
      expect(sendEmailProblem(new ApiError(400, code, "")).message).not.toMatch(/account/i);
    }
  });
});

describe("linkFailure", () => {
  it("classifies confirm-link errors", () => {
    expect(linkFailure(new ApiError(400, "INVALID_TOKEN", ""))).toBe("unusable");
    expect(linkFailure(new ApiError(400, "domain_restricted", ""))).toBe("domain_restricted");
    expect(linkFailure(new ApiError(0, null, ""))).toBe("offline");
    expect(linkFailure(new ApiError(429, "rate_limited", ""))).toBe("rate_limited");
    expect(linkFailure(new Error("boom"))).toBe("other");
  });
});

describe("loginErrorNotice", () => {
  it("treats a cancelled Google sign-in as info, not danger", () => {
    expect(loginErrorNotice("access_denied")).toMatchObject({ tone: "info" });
    expect(loginErrorNotice(null)).toBeNull();
    expect(loginErrorNotice("weird")?.tone).toBe("danger");
  });

  it("words every code the Google callback sends", () => {
    expect(loginErrorNotice("email_not_verified")?.message).toMatch(/hasn't verified/);
    expect(loginErrorNotice("domain_restricted")?.message).toMatch(/can't sign in here/);
    expect(loginErrorNotice("google_expired")).toMatchObject({ tone: "info" });
    expect(loginErrorNotice("google_failed")?.message).toMatch(/use email/);
  });
});

describe("connectGoogleProblem", () => {
  it("says why Google wasn't connected", () => {
    expect(connectGoogleProblem(null)).toBeNull();
    expect(connectGoogleProblem("access_denied")).toMatchObject({ tone: "info" });
    expect(connectGoogleProblem("google_in_use")?.message).toMatch(/another Desk Drawer account/);
    expect(connectGoogleProblem("<b>")?.message).toBe("Couldn't connect Google. Try again.");
  });
});
