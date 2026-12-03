import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { addPasskeyProblem, passkeySignInProblem } from "./messages";
import {
  classifyPasskeyError,
  dismissOffer,
  formatLastUsed,
  OFFER_SNOOZE_MS,
  offerDismissed,
  PasskeyError,
  type PasskeyFailure,
  passkeysSupported,
  signalAccountPasskeys,
  signalRemovedPasskey,
  signalUnknownPasskey,
} from "./passkeys";

const dom = (name: string, message = "") => Object.assign(new Error(message), { name });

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
});

describe("classifyPasskeyError", () => {
  it.each<[unknown, PasskeyFailure]>([
    [new PasskeyError("exists"), "exists"],
    [new ApiError(0, null, ""), "offline"],
    [new ApiError(429, "rate_limited", ""), "rate_limited"],
    [new ApiError(401, "UNAUTHORIZED", ""), "signed_out"],
    [new ApiError(400, "PASSKEY_NOT_FOUND", ""), "not_found"],
    [new ApiError(403, "SESSION_NOT_FRESH", ""), "not_fresh"],
    [new ApiError(403, "domain_restricted", ""), "domain_restricted"],
    [new ApiError(400, "AUTHENTICATION_FAILED", ""), "failed"],
    [Object.assign(dom("AbortError"), { code: "ERROR_CEREMONY_ABORTED" }), "aborted"],
    [dom("NotAllowedError"), "cancelled"],
    [dom("InvalidStateError"), "exists"],
    [dom("NotSupportedError"), "unsupported"],
    [new Error("WebAuthn is not supported in this browser"), "unsupported"],
    [dom("SecurityError"), "failed"],
    [null, "failed"],
  ])("%s → %s", (error, kind) => {
    expect(classifyPasskeyError(error)).toBe(kind);
  });
});

describe("passkey messages", () => {
  it("says nothing when a ceremony was superseded", () => {
    expect(passkeySignInProblem("aborted")).toBeNull();
    expect(addPasskeyProblem("aborted")).toBeNull();
  });

  it("treats a cancelled sheet as info and points at email", () => {
    expect(passkeySignInProblem("cancelled")).toEqual({
      message: "No passkey was used. You can sign in with email instead.",
      tone: "info",
    });
    expect(passkeySignInProblem("unsupported")?.tone).toBe("info");
    expect(passkeySignInProblem("not_found")?.message).toMatch(/isn't linked to an account/);
  });

  it("never names the address or whether it has an account", () => {
    const kinds: PasskeyFailure[] = ["cancelled", "not_found", "failed", "unsupported"];
    for (const kind of kinds) {
      expect(passkeySignInProblem(kind)?.message).not.toMatch(/@|no account|not registered/i);
    }
  });

  it("explains adding failures", () => {
    expect(addPasskeyProblem("exists")?.message).toMatch(/already has a passkey/);
    expect(addPasskeyProblem("failed")?.tone).toBe("danger");
  });
});

describe("the post-sign-in offer", () => {
  it("remembers Not now per account, for a while", () => {
    expect(offerDismissed("u1", 1_000)).toBe(false);
    dismissOffer("u1", 1_000);
    expect(offerDismissed("u1", 2_000)).toBe(true);
    expect(offerDismissed("u2", 2_000)).toBe(false);
    expect(offerDismissed("u1", 1_000 + OFFER_SNOOZE_MS)).toBe(false);
  });

  it("ignores a broken or future value", () => {
    localStorage.setItem("dd:passkey-offer-dismissed", "not json");
    expect(offerDismissed("u1")).toBe(false);
    dismissOffer("u1", 5_000);
    expect(offerDismissed("u1", 4_000)).toBe(false);
  });

  it("survives storage that throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => dismissOffer("u1")).not.toThrow();
    expect(offerDismissed("u1")).toBe(false);
  });
});

describe("formatLastUsed", () => {
  const now = new Date(2026, 11, 3, 15, 0).getTime();
  it.each([
    [null, "Never used"],
    [new Date(2026, 11, 3, 1, 0).getTime(), "Last used today"],
    [new Date(2026, 11, 2, 23, 0).getTime(), "Last used yesterday"],
    [new Date(2026, 10, 30, 12, 0).getTime(), "Last used 3 days ago"],
    [new Date(2026, 9, 1, 12, 0).getTime(), "Last used 1 Oct 2026"],
  ])("%s → %s", (at, text) => {
    expect(formatLastUsed(at, now)).toBe(text);
  });
});

describe("the WebAuthn Signal API", () => {
  function stubBrowser(methods: Record<string, unknown>) {
    const pkc = Object.assign(() => undefined, methods);
    vi.stubGlobal("window", { PublicKeyCredential: pkc });
    vi.stubGlobal("PublicKeyCredential", pkc);
  }

  it("does nothing where the browser lacks it", async () => {
    expect(passkeysSupported()).toBe(false);
    await expect(signalUnknownPasskey("localhost", "abc")).resolves.toBeUndefined();
    stubBrowser({});
    expect(passkeysSupported()).toBe(true);
    await expect(
      signalRemovedPasskey("localhost", { credentialId: "abc", userHandle: "h" }),
    ).resolves.toBeUndefined();
  });

  it("reports a passkey the server doesn't know", async () => {
    const unknown = vi.fn(async () => undefined);
    stubBrowser({ signalUnknownCredential: unknown });
    await signalUnknownPasskey("deskdrawer.work", "cred");
    expect(unknown).toHaveBeenCalledWith({ rpId: "deskdrawer.work", credentialId: "cred" });
  });

  it("lists each handle's one accepted passkey and the account's details", async () => {
    const accepted = vi.fn(async () => undefined);
    const details = vi.fn(async () => {
      throw new Error("refused"); // best-effort: a refusal changes nothing
    });
    stubBrowser({ signalAllAcceptedCredentials: accepted, signalCurrentUserDetails: details });
    await signalAccountPasskeys("deskdrawer.work", { email: "ada@example.com", name: "" }, [
      { credentialId: "c1", userHandle: "h1" },
      { credentialId: "c2", userHandle: null },
    ]);
    expect(accepted).toHaveBeenCalledTimes(1);
    expect(accepted).toHaveBeenCalledWith({
      rpId: "deskdrawer.work",
      userId: "h1",
      allAcceptedCredentialIds: ["c1"],
    });
    expect(details).toHaveBeenCalledWith({
      rpId: "deskdrawer.work",
      userId: "h1",
      name: "ada@example.com",
      displayName: "ada@example.com",
    });
  });

  it("asks the manager to drop a removed passkey", async () => {
    const accepted = vi.fn(async () => undefined);
    const unknown = vi.fn(async () => undefined);
    stubBrowser({ signalAllAcceptedCredentials: accepted, signalUnknownCredential: unknown });
    await signalRemovedPasskey("deskdrawer.work", { credentialId: "c1", userHandle: "h1" });
    expect(accepted).toHaveBeenCalledWith({
      rpId: "deskdrawer.work",
      userId: "h1",
      allAcceptedCredentialIds: [],
    });
    expect(unknown).toHaveBeenCalledWith({ rpId: "deskdrawer.work", credentialId: "c1" });
  });
});
