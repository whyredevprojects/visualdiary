import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  AccountsRequestError,
  type AccountUser,
  fetchSession,
  forwardConfirmLink,
  goToLogin,
  loginPath,
  noteSignedInUser,
  signOut,
  updateName,
} from "../src/client/session";
import type { SessionUser } from "../src/service/api";

const ORIGIN = "https://tidemark.deskdrawer.work";

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json(body, { status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function stubLocation(path: string) {
  const url = new URL(path, ORIGIN);
  const location = {
    origin: ORIGIN,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    assign: vi.fn(),
    replace: vi.fn(),
  };
  vi.stubGlobal("location", location);
  return location;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("describes the user exactly as the service does", () => {
  expectTypeOf<AccountUser>().toEqualTypeOf<SessionUser>();
});

describe("fetchSession", () => {
  it("returns the user, or null when signed out", async () => {
    const user = { id: "u1", email: "a@example.com", name: "A" };
    const fetchMock = stubFetch(200, { user });
    expect(await fetchSession()).toEqual(user);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/auth/session");
    stubFetch(200, { user: null });
    expect(await fetchSession()).toBeNull();
  });

  it("throws when it can't tell (server error, offline)", async () => {
    stubFetch(503, { error: { code: "accounts_unavailable", message: "Down" } });
    await expect(fetchSession()).rejects.toMatchObject({
      name: "AccountsRequestError",
      status: 503,
      code: "accounts_unavailable",
      message: "Down",
    });
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    const error = await fetchSession().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountsRequestError);
    expect((error as AccountsRequestError).status).toBe(0);
  });
});

describe("signOut and updateName", () => {
  it("POST to the app's own routes", async () => {
    const fetchMock = stubFetch(200, { ok: true });
    await signOut();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/auth/sign-out");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");

    const user = { id: "u1", email: "a@example.com", name: "New" };
    const renameMock = stubFetch(200, { user });
    expect(await updateName("New")).toEqual(user);
    const [url, init] = renameMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/auth/update-user");
    expect(init?.body).toBe(JSON.stringify({ name: "New" }));
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  });

  it("surfaces the server's message", async () => {
    stubFetch(400, { error: { code: "bad_request", message: "Name must be 1–80 characters" } });
    await expect(updateName("")).rejects.toThrow("Name must be 1–80 characters");
  });
});

describe("loginPath and goToLogin", () => {
  it("builds the app's login redirect URL with a sanitised next", () => {
    stubLocation("/");
    expect(loginPath("/entries/7?x=1")).toBe("/api/auth/login?next=%2Fentries%2F7%3Fx%3D1");
    expect(loginPath("//evil.com")).toBe("/api/auth/login?next=%2F");
    expect(loginPath(null, { mode: "signup" })).toBe("/api/auth/login?next=%2F&mode=signup");
  });

  it("goes to login, returning to the current page by default", () => {
    const location = stubLocation("/entries/7?x=1#top");
    goToLogin();
    expect(location.assign).toHaveBeenCalledWith(
      "/api/auth/login?next=%2Fentries%2F7%3Fx%3D1%23top",
    );
    goToLogin("/settings", { mode: "signup" });
    expect(location.assign).toHaveBeenLastCalledWith(
      "/api/auth/login?next=%2Fsettings&mode=signup",
    );
  });

  it("forwards an old confirm link with its fragment", () => {
    const location = stubLocation("/auth/confirm#token=abc");
    forwardConfirmLink();
    expect(location.replace).toHaveBeenCalledWith("/api/auth/confirm#token=abc");
  });
});

describe("noteSignedInUser", () => {
  it("says when a different user signs in on this origin", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    expect(noteSignedInUser("u1")).toBe(false);
    expect(noteSignedInUser("u1")).toBe(false);
    expect(noteSignedInUser("u2")).toBe(true);
    expect(noteSignedInUser("u2")).toBe(false);
  });

  it("returns false when storage is unavailable", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {},
    });
    expect(noteSignedInUser("u1")).toBe(false);
  });
});
