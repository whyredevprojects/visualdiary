import { describe, expect, it } from "vitest";
import {
  deviceUpdateFor,
  isAllowedPushEndpoint,
  MAX_PUSH_FAILURES,
  parseRetryAfter,
  pushTopic,
  vapidPublicKeyFromJwk,
} from "../src/server/index";

const JWK = JSON.stringify({
  kty: "EC",
  crv: "P-256",
  x: "WB-J5LEcy4ulvD5elkotpd-HiBIjaPJlSP-Wv8rGdjc",
  y: "B5iR7FwopJaZPsfZinMS7RSUeEVB2PKgjSCr1-_pl_A",
  d: "V63zhu326JiILtFtheloiQcsdPjz8po8j4JU3E9eG1A",
});

describe("@workspace/push", () => {
  it("allows only known push services over https", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/x")).toBe(true);
    expect(isAllowedPushEndpoint("https://push.apple.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/x")).toBe(false);
  });

  it("parses Retry-After and caps it at a day", () => {
    expect(parseRetryAfter("30", 0)).toBe(30_000);
    expect(parseRetryAfter("999999", 0)).toBe(24 * 60 * 60_000);
    expect(parseRetryAfter(null, 0)).toBeNull();
    expect(parseRetryAfter("soon", 0)).toBeNull();
  });

  it("maps outcomes to device bookkeeping", () => {
    expect(deviceUpdateFor({ kind: "sent" }, 3, 10)).toEqual({ kind: "succeeded", at: 10 });
    expect(deviceUpdateFor({ kind: "gone" }, 0, 10)).toEqual({ kind: "delete" });
    expect(deviceUpdateFor({ kind: "rejected_payload" }, 0, 10)).toEqual({ kind: "none" });
    expect(deviceUpdateFor({ kind: "busy", retryAfterMs: 5 }, 0, 10)).toEqual({
      kind: "backoff",
      until: 15,
    });
    expect(deviceUpdateFor({ kind: "busy", retryAfterMs: null }, 0, 10)).toEqual({
      kind: "none",
    });
    expect(deviceUpdateFor({ kind: "failed" }, 0, 10)).toEqual({ kind: "count_failure" });
    expect(deviceUpdateFor({ kind: "failed" }, MAX_PUSH_FAILURES - 1, 10)).toEqual({
      kind: "delete",
    });
  });

  it("derives topics and the VAPID public key", () => {
    expect(pushTopic("sg:lunch-over/2026-12-02", "sandglass")).toBe("sglunch-over2026-12-02");
    expect(pushTopic("::", "sandglass")).toBe("sandglass");
    expect(vapidPublicKeyFromJwk(JWK)).toMatch(/^B[A-Za-z0-9_-]{86}$/);
    expect(vapidPublicKeyFromJwk("nope")).toBeNull();
  });
});
