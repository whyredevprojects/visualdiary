import { describe, expect, it } from "vitest";
import { rateLimitKey } from "../src/server/middleware";

describe("rateLimitKey", () => {
  it("keys IPv4 clients by their address", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey(undefined)).toBe("unknown");
  });

  it("keys IPv6 clients by their /64, however the address is written", () => {
    const key = "2001:db8:aa:bb::/64";
    expect(rateLimitKey("2001:db8:aa:bb:1:2:3:4")).toBe(key);
    expect(rateLimitKey("2001:0db8:00aa:00bb:ffff:ffff:ffff:ffff")).toBe(key);
    expect(rateLimitKey("2001:DB8:AA:BB::1")).toBe(key);
    expect(rateLimitKey("2001:db8:aa:bb::")).toBe(key);
    expect(rateLimitKey("2001:db8:aa:bc::1")).not.toBe(key);
    expect(rateLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitKey("::1")).toBe("0:0:0:0::/64");
  });

  it("treats IPv4-mapped IPv6 as the IPv4 client it is", () => {
    expect(rateLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("passes malformed values through rather than collapsing them together", () => {
    expect(rateLimitKey("1::2::3")).toBe("1::2::3");
  });
});
