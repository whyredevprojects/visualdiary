import { describe, expect, it } from "vitest";
import { BOOT_ELEMENT_ID, type BootData } from "../src/shared/viewer";
import { serializeBoot } from "../src/worker/pages";
import { ADA, ORIGIN, realAccounts, send, signIn } from "./helpers";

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
    const { user, headers } = await signIn();
    const res = await send("/", { headers });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("ETag")).toBeNull();
    expect(res.headers.get("Set-Cookie")).toBeNull();
    const html = await res.text();
    expect(html).toContain('<div id="root"></div>');
    expect(html).not.toContain("Small tools for the working day.");
    expect(bootFrom(html)).toEqual({
      viewer: { id: user.id, name: ADA.name, email: ADA.email },
      accountsUrl: "https://accounts.test",
    });
  });

  it("relays a renewed session cookie on the page", async () => {
    const { headers } = await signIn("renew@example.com", { renew: true });
    const res = await send("/", { headers });
    expect(bootFrom(await res.text())?.viewer.email).toBe("renew@example.com");
    expect(res.headers.get("Set-Cookie")).toContain("deskdrawer-fake.session_token=");
  });

  it("rewrites every HTML page for a signed-in viewer, 404 included", async () => {
    const { headers } = await signIn();
    for (const [path, status] of [
      ["/about", 200],
      ["/privacy", 200],
      ["/terms", 200],
      ["/no-such-page", 404],
    ] as const) {
      const res = await send(path, { headers });
      expect(res.status, path).toBe(status);
      expect(bootFrom(await res.text()), path).not.toBeNull();
    }
  });

  it("refetches the page when a signed-in viewer revalidates a signed-out copy", async () => {
    const { headers } = await signIn();
    const res = await send("/", { headers: { ...headers, "If-None-Match": '"v1"' } });
    expect(res.status).toBe(200);
    expect(bootFrom(await res.text())?.viewer.email).toBe(ADA.email);
  });

  it("passes files through untouched", async () => {
    const { headers } = await signIn();
    const res = await send("/favicon.svg", { headers });
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await res.text()).toBe("<svg/>");
  });

  it("ignores a cookie the accounts service doesn't know", async () => {
    const res = await send("/", { headers: { Cookie: "deskdrawer-fake.session_token=nope" } });
    expect(bootFrom(await res.text())).toBeNull();
  });

  it("serves the signed-out page when the accounts service is down", async () => {
    const down = realAccounts(async () => {
      throw new Error("Network connection lost");
    });
    const res = await send("/", { headers: { Cookie: "x=1" } }, { ACCOUNTS: down });
    expect(res.status).toBe(200);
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
  const real = { ACCOUNTS: realAccounts() };

  it("sends www to the apex, keeping the path and query", async () => {
    const res = await send("https://www.home.test/about?x=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe(`${ORIGIN}/about?x=1`);
  });

  it("sends /login to central sign-in, returning to the home page", async () => {
    const res = await send("/login", {}, real);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe("https://accounts.test/login");
    expect(location.searchParams.get("return_to")).toBe(`${ORIGIN}/`);
    expect(location.searchParams.has("mode")).toBe(false);
  });

  it("keeps a same-origin next path and drops anything else", async () => {
    const returnTo = async (next: string) => {
      const res = await send(`/login?next=${encodeURIComponent(next)}`, {}, real);
      return new URL(res.headers.get("Location") ?? "").searchParams.get("return_to");
    };
    expect(await returnTo("/about")).toBe(`${ORIGIN}/about`);
    expect(await returnTo("//evil.example/x")).toBe(`${ORIGIN}/`);
    expect(await returnTo("https://evil.example/")).toBe(`${ORIGIN}/`);
    expect(await returnTo("/\\evil.example")).toBe(`${ORIGIN}/`);
  });

  it("sends /sign-in to the login page and /sign-up to its sign-up variant", async () => {
    const signIn = await send("/sign-in", {}, real);
    expect(signIn.headers.get("Location")).toMatch(/^https:\/\/accounts\.test\/login\?/);
    const signUp = new URL((await send("/sign-up", {}, real)).headers.get("Location") ?? "");
    expect(signUp.pathname).toBe("/login");
    expect(signUp.searchParams.get("mode")).toBe("signup");
  });

  it("sends /account to the account page on the accounts Worker", async () => {
    const account = await send("/account");
    expect(account.status).toBe(302);
    expect(account.headers.get("Location")).toBe("https://accounts.test/account");
  });

  it("with the fake bound, /login goes to the dev sign-in form instead", async () => {
    const res = await send("/login?next=/about");
    expect(res.status).toBe(302);
    const login = await send(res.headers.get("Location") ?? "");
    expect(login.status).toBe(302);
    expect(login.headers.get("Location")).toBe("/api/auth/dev-login?next=%2Fabout");
  });
});

describe("auth API (appAuthRoutes)", () => {
  it("reports the session", async () => {
    expect(await (await send("/api/auth/session")).json()).toEqual({ user: null });
    const { user, headers } = await signIn();
    const res = await send("/api/auth/session", { headers });
    expect(await res.json()).toEqual({ user });
  });

  it("signs out a same-origin request, suite-wide", async () => {
    const { headers } = await signIn();
    const res = await send("/api/auth/sign-out", {
      method: "POST",
      headers: { ...headers, Origin: ORIGIN },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
    const after = await send("/api/auth/session", { headers });
    expect(await after.json()).toEqual({ user: null });
  });

  it("refuses a cross-origin sign-out", async () => {
    const { headers } = await signIn();
    const res = await send("/api/auth/sign-out", {
      method: "POST",
      headers: { ...headers, Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "forbidden" } });
  });

  it("answers 503 when the accounts service is down", async () => {
    const down = realAccounts(async () => {
      throw new Error("Network connection lost");
    });
    const res = await send("/api/auth/session", {}, { ACCOUNTS: down });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "accounts_unavailable" } });
  });

  it("serves the dev sign-in form only while the fake is bound", async () => {
    expect((await send("/api/auth/dev-login")).status).toBe(200);
    const real = await send("/api/auth/dev-login", {}, { ACCOUNTS: realAccounts() });
    expect(real.status).toBe(404);
  });

  it("answers unknown API paths with a JSON 404", async () => {
    const res = await send("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });
});
