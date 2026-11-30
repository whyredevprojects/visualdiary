import { describe, expect, it } from "vitest";
import {
  detectPushSupport,
  deviceLabel,
  isIos,
  type PushEnv,
  urlBase64ToUint8Array,
} from "./push-support";

const UA = {
  chromeMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  safariMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15",
  safariIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
  chromeIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0 Mobile/15E148 Safari/604.1",
  firefoxWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0",
  edgeWin:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",
  samsung:
    "Mozilla/5.0 (Linux; Android 16; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
};

const env = (overrides: Partial<PushEnv>): PushEnv => ({
  userAgent: UA.chromeMac,
  maxTouchPoints: 0,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: "default",
  standalone: false,
  ...overrides,
});

describe("detectPushSupport", () => {
  it("supports a normal desktop browser", () => {
    expect(detectPushSupport(env({}))).toBe("supported");
  });

  it("asks iOS users to install first", () => {
    expect(detectPushSupport(env({ userAgent: UA.safariIphone, hasPushManager: false }))).toBe(
      "ios-install",
    );
    // iPadOS pretends to be a Mac.
    expect(detectPushSupport(env({ userAgent: UA.safariMac, maxTouchPoints: 5 }))).toBe(
      "ios-install",
    );
  });

  it("supports installed iOS web apps", () => {
    expect(detectPushSupport(env({ userAgent: UA.safariIphone, standalone: true }))).toBe(
      "supported",
    );
  });

  it("reports blocked permission and missing APIs", () => {
    expect(detectPushSupport(env({ permission: "denied" }))).toBe("denied");
    expect(detectPushSupport(env({ hasPushManager: false }))).toBe("unsupported");
    expect(detectPushSupport(env({ hasNotification: false, permission: null }))).toBe(
      "unsupported",
    );
  });

  it("detects iOS", () => {
    expect(isIos(UA.chromeIphone, 5)).toBe(true);
    expect(isIos(UA.safariMac, 0)).toBe(false);
  });
});

describe("deviceLabel", () => {
  it.each([
    [UA.chromeMac, 0, "Chrome on Mac"],
    [UA.safariMac, 0, "Safari on Mac"],
    [UA.safariMac, 5, "Safari on iPad"],
    [UA.safariIphone, 5, "Safari on iPhone"],
    [UA.chromeIphone, 5, "Chrome on iPhone"],
    [UA.firefoxWin, 0, "Firefox on Windows"],
    [UA.edgeWin, 0, "Edge on Windows"],
    [UA.chromeAndroid, 5, "Chrome on Android"],
    [UA.samsung, 5, "Samsung Internet on Android"],
    ["curl/8.0", 0, "Browser"],
  ])("labels %s", (ua, touch, label) => {
    expect(deviceLabel(ua, touch)).toBe(label);
  });
});

describe("urlBase64ToUint8Array", () => {
  it("decodes base64url without padding", () => {
    expect([...urlBase64ToUint8Array("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });
});
