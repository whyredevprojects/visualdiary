import { describe, expect, it } from "vitest";
import { BOOT_ELEMENT_ID, type BootData } from "../src/shared/viewer";
import { serializeBoot } from "../src/worker/pages";
import { STUB_USER } from "../src/worker/viewer";
import { ORIGIN, SIGNED_IN, send } from "./helpers";

function bootFrom(html: string): BootData | null {
  const match = html.match(
    new RegExp(`<script type="application/json" id="${BOOT_ELEMENT_ID}">(.*?)</script>`),
  );
  return match?.[1] ? (JSON.parse(match[1]) as BootData) : null;
}

describe("pages", () => {
  it("serves the prerendered page to signed-out visitors, varying on the cookie", async () => {
    const res = await send("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("Vary")).toBe("Cookie");
    expect(res.headers.get("Cache-Control")).toBe("private, no-cache");
    const html = await res.text();
    expect(html).toContain("<h1>Small tools for the working day.</h1>");
    expect(bootFrom(html)).toBeNull();
  });

  it("turns the page into the signed-in shell with the viewer inlined", async () => {
    const res = await send("/", { headers: SIGNED_IN });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("ETag")).toBeNull();
    const html = await res.text();
    expect(html).toContain('<div id="root"></div>');
    expect(html).not.toContain("Small tools for the working day.");
    expect(bootFrom(html)).toEqual({ viewer: STUB_USER, accountsUrl: "https://accounts.test" });
  });

  it("rewrites every HTML page for a signed-in viewer, 404 included", async () => {
    for (const [path, status] of [
      ["/about", 200],
      ["/privacy", 200],
      ["/no-such-page", 404],
    ] as const) {
      const res = await send(path, { headers: SIGNED_IN });
      expect(res.status, path).toBe(status);
      expect(bootFrom(await res.text()), path).not.toBeNull();
    }
  });

  it("refetches the page when a signed-in viewer revalidates a signed-out copy", async () => {
    const res = await send("/", { headers: { ...SIGNED_IN, "If-None-Match": '"v1"' } });
    expect(res.status).toBe(200);
    expect(bootFrom(await res.text())?.viewer.email).toBe(STUB_USER.email);
  });

  it("passes files through untouched", async () => {
    const res = await send("/favicon.svg", { headers: SIGNED_IN });
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await res.text()).toBe("<svg/>");
  });

  it("ignores the stub cookie unless STUB_VIEWER is set", async () => {
    const res = await send("/", { headers: SIGNED_IN }, { STUB_VIEWER: "" });
    expect(bootFrom(await res.text())).toBeNull();
  });

  it("adds the security headers", async () => {
    const res = await send("/");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=31536000");
  });

  it("escapes the boot JSON so no value can close the script element", () => {
    const json = serializeBoot({
      viewer: { id: "x", name: "</script><script>alert(1)</script>", email: "a@b.c" },
      accountsUrl: "https://accounts.test",
    });
    expect(json).not.toContain("<");
    expect((JSON.parse(json) as BootData).viewer.name).toBe("</script><script>alert(1)</script>");
  });
});

describe("redirects", () => {
  it("sends www to the apex, keeping the path and query", async () => {
    const res = await send("https://www.home.test/about?x=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe(`${ORIGIN}/about?x=1`);
  });

  it("sends /login to central sign-in, returning to the home page", async () => {
    const res = await send("/login");
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe("https://accounts.test/login");
    expect(location.searchParams.get("return_to")).toBe(`${ORIGIN}/`);
  });

  it("keeps a same-origin next path and drops anything else", async () => {
    const returnTo = async (next: string) => {
      const res = await send(`/login?next=${encodeURIComponent(next)}`);
      return new URL(res.headers.get("Location") ?? "").searchParams.get("return_to");
    };
    expect(await returnTo("/about")).toBe(`${ORIGIN}/about`);
    expect(await returnTo("//evil.example/x")).toBe(`${ORIGIN}/`);
    expect(await returnTo("https://evil.example/")).toBe(`${ORIGIN}/`);
    expect(await returnTo("/\\evil.example")).toBe(`${ORIGIN}/`);
  });

  it("sends old /sign-in bookmarks and /account to the accounts Worker", async () => {
    const signIn = await send("/sign-in");
    expect(signIn.headers.get("Location")).toMatch(/^https:\/\/accounts\.test\/login\?/);
    const account = await send("/account");
    expect(account.status).toBe(302);
    expect(account.headers.get("Location")).toBe("https://accounts.test/account");
  });
});

describe("auth API", () => {
  it("reports the session", async () => {
    expect(await (await send("/api/auth/session")).json()).toEqual({ user: null });
    const res = await send("/api/auth/session", { headers: SIGNED_IN });
    expect(await res.json()).toEqual({ user: STUB_USER });
  });

  it("signs out a same-origin request and clears the stub session", async () => {
    const res = await send("/api/auth/sign-out", {
      method: "POST",
      headers: { ...SIGNED_IN, Origin: ORIGIN },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Set-Cookie")).toContain("dd_stub_viewer=;");
  });

  it("refuses a cross-origin sign-out", async () => {
    const res = await send("/api/auth/sign-out", {
      method: "POST",
      headers: { ...SIGNED_IN, Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
  });

  it("answers unknown API paths with a JSON 404", async () => {
    const res = await send("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });
});
