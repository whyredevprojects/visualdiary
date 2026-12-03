import { describe, expect, it } from "vitest";
import {
  APPS,
  appById,
  appForUrl,
  HOME_APP,
  homeUrl,
  RETURN_TO_MAX_LENGTH,
  SUITE_NAME,
  validateReturnTo,
} from "../src/apps";

const prod = { dev: false };
const dev = { dev: true };

describe("the registry", () => {
  it("has unique ids and origins, all https on deskdrawer.work", () => {
    expect(new Set(APPS.map((a) => a.id)).size).toBe(APPS.length);
    expect(new Set(APPS.map((a) => a.origin)).size).toBe(APPS.length);
    for (const app of APPS) {
      expect(new URL(app.origin).origin).toBe(app.origin);
      expect(app.origin).toMatch(/^https:\/\/([a-z]+\.)?deskdrawer\.work$/);
      expect(app.accent).toMatch(/^#[0-9a-f]{6}$/);
      expect(app.accentText).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("uses unique dev ports, none of them the accounts dev server's (5176)", () => {
    const ports = APPS.flatMap((a) => a.devPorts);
    expect(new Set(ports).size).toBe(ports.length);
    expect(ports).not.toContain(5176);
  });

  it("puts the home app (the suite) first", () => {
    expect(HOME_APP).toMatchObject({
      id: "home",
      name: SUITE_NAME,
      origin: "https://deskdrawer.work",
    });
    expect(SUITE_NAME).toBe("Desk Drawer");
    expect(appById("tidemark")?.name).toBe("Tidemark");
    expect(appById("nope")).toBeNull();
  });

  it("gives every accentText at least 4.5:1 against white", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const app of APPS) {
      expect(1.05 / (luminance(app.accentText) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("appForUrl", () => {
  it.each([
    ["https://tidemark.deskdrawer.work/entries/7?x=1#y", "tidemark"],
    ["https://deskdrawer.work/", "home"],
    ["https://deskdrawer.work", "home"],
    ["https://poker.deskdrawer.work/t/abc", "poker"],
    ["HTTPS://Sandglass.DeskDrawer.Work/today", "sandglass"],
    ["https://sprintdiary.deskdrawer.work:443/", "sprintdiary"],
    // WHATWG URL parsing treats "\" as "/" in http(s) URLs, exactly as browsers do.
    ["https://tidemark.deskdrawer.work\\@evil.com/", "tidemark"],
  ])("accepts %s", (url, id) => {
    expect(appForUrl(url, prod)?.id).toBe(id);
  });

  it.each([
    ["wrong scheme", "http://tidemark.deskdrawer.work/"],
    ["javascript:", "javascript:alert(1)//https://tidemark.deskdrawer.work"],
    ["data:", "data:text/html,https://tidemark.deskdrawer.work"],
    ["credentials", "https://user:pass@tidemark.deskdrawer.work/"],
    ["username only", "https://tidemark.deskdrawer.work@evil.com/"],
    ["protocol-relative", "//tidemark.deskdrawer.work/"],
    ["relative path", "/entries/7"],
    ["backslashes", "\\\\evil.com/"],
    ["look-alike suffix", "https://tidemark.deskdrawer.work.evil.com/"],
    ["look-alike prefix", "https://eviltidemark.deskdrawer.work/"],
    ["unknown subdomain", "https://evil.deskdrawer.work/"],
    ["the login origin itself", "https://accounts.deskdrawer.work/"],
    ["nested subdomain", "https://a.tidemark.deskdrawer.work/"],
    ["trailing dot", "https://tidemark.deskdrawer.work./"],
    ["other port", "https://tidemark.deskdrawer.work:8443/"],
    ["dev origin in production", "http://localhost:5174/"],
    ["empty", ""],
    ["garbage", "not a url"],
  ])("refuses %s", (_label, url) => {
    expect(appForUrl(url, prod)).toBeNull();
  });

  it("refuses URLs longer than RETURN_TO_MAX_LENGTH", () => {
    const base = "https://tidemark.deskdrawer.work/";
    expect(appForUrl(base + "a".repeat(RETURN_TO_MAX_LENGTH - base.length), prod)).not.toBeNull();
    expect(appForUrl(base + "a".repeat(RETURN_TO_MAX_LENGTH - base.length + 1), prod)).toBeNull();
  });

  it("accepts registered localhost dev origins only in dev", () => {
    expect(appForUrl("http://localhost:5174/entries", dev)?.id).toBe("tidemark");
    expect(appForUrl("http://localhost:5199/", dev)?.id).toBe("tidemark");
    expect(appForUrl("http://localhost:4200/", dev)?.id).toBe("poker");
    expect(appForUrl("https://tidemark.deskdrawer.work/", dev)?.id).toBe("tidemark");
    expect(appForUrl("http://localhost:9999/", dev)).toBeNull();
    expect(appForUrl("https://localhost:5174/", dev)).toBeNull();
    expect(appForUrl("http://127.0.0.1:5174/", dev)).toBeNull();
    expect(appForUrl("http://localhost:5176/", dev)).toBeNull();
  });
});

describe("validateReturnTo", () => {
  it("returns the normalised URL and its app", () => {
    expect(validateReturnTo("https://TIDEMARK.deskdrawer.work/entries/7", prod)).toEqual({
      app: appById("tidemark"),
      url: "https://tidemark.deskdrawer.work/entries/7",
      valid: true,
    });
  });

  it.each([null, undefined, "", "https://evil.com/", "//evil.com"])(
    "falls back to the home app for %s",
    (value) => {
      expect(validateReturnTo(value, prod)).toEqual({
        app: HOME_APP,
        url: "https://deskdrawer.work/",
        valid: false,
      });
    },
  );

  it("accepts the login origin's own pages only when told its origin", () => {
    const login = { ...prod, loginOrigin: "https://accounts.deskdrawer.work" };
    expect(validateReturnTo("https://accounts.deskdrawer.work/account", login)).toEqual({
      app: HOME_APP,
      url: "https://accounts.deskdrawer.work/account",
      valid: true,
    });
    expect(validateReturnTo("https://accounts.deskdrawer.work/account", prod).valid).toBe(false);
    for (const path of ["/api/continue", "/api", "/login?x=1", "/auth/confirm", "/auth"]) {
      expect(validateReturnTo(`https://accounts.deskdrawer.work${path}`, login).valid).toBe(false);
    }
    expect(validateReturnTo("https://u:p@accounts.deskdrawer.work/account", login).valid).toBe(
      false,
    );
    // Not a prefix match: /loginx and /apix are pages like any other.
    expect(validateReturnTo("https://accounts.deskdrawer.work/apix", login).valid).toBe(true);
  });

  it("falls back to the home app's dev server in dev", () => {
    expect(validateReturnTo("https://evil.com/", dev).url).toBe(homeUrl(dev));
    expect(homeUrl(dev)).toMatch(/^http:\/\/localhost:\d+\/$/);
  });
});
