import { describe, expect, it } from "vitest";
import { detectPushSupport, deviceLabel, type PushEnv } from "../src/client/index";

describe("@workspace/push/client", () => {
  it("detects push support and labels devices", () => {
    const base: PushEnv = {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1",
      maxTouchPoints: 5,
      hasServiceWorker: true,
      hasPushManager: true,
      hasNotification: true,
      permission: "default",
      standalone: false,
    };
    expect(detectPushSupport(base)).toBe("ios-install");
    expect(detectPushSupport({ ...base, standalone: true })).toBe("supported");
    expect(deviceLabel(base.userAgent, 5)).toBe("Safari on iPhone");
  });
});
