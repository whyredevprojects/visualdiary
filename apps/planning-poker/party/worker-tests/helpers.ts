import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import type { FakeAccountsApi } from "@workspace/accounts/service";
import type { ApiErrorBody } from "../../src/app/shared/team-api";
import type { Env } from "../api/env";
import worker from "../worker";

export const ORIGIN = "https://poker.test";

/*
 * Requests go straight to the Worker's fetch in this isolate (the room Durable Objects run in
 * the same workerd). waitUntil work is awaited before returning.
 */
export async function dispatch(request: Request, bindings: Env = env): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(request as Parameters<typeof worker.fetch>[0], bindings, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** The fake accounts service the Worker's ACCOUNTS binding resolves to in these tests. */
export const accounts = env.ACCOUNTS as FakeAccountsApi;

/** A browser-like client: keeps cookies and sends a same-origin `Origin` header. */
export class TestClient {
  readonly cookies = new Map<string, string>();
  id = "";

  headers(extra: Record<string, string> = {}): Headers {
    const headers = new Headers({ Origin: ORIGIN, ...extra });
    if (this.cookies.size > 0) {
      headers.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    return headers;
  }

  async request(
    method: string,
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
    /** Sent as is instead of `body` as JSON (set its Content-Type in `extra`). */
    rawBody?: string,
  ): Promise<Response> {
    const headers = this.headers(extra);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const payload = rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined);
    const res = await dispatch(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers,
        redirect: "manual",
        ...(payload !== undefined ? { body: payload } : {}),
      }),
    );
    for (const cookie of res.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value === "" || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  async json<T>(method: string, path: string, body?: unknown, expectStatus = 200): Promise<T> {
    const res = await this.request(method, path, body);
    const text = await res.text();
    if (res.status !== expectStatus) {
      throw new Error(`${method} ${path} → ${res.status} (expected ${expectStatus}): ${text}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Asserts the status and returns the error body. */
  async error(method: string, path: string, body: unknown, status: number): Promise<ApiErrorBody> {
    return this.json<ApiErrorBody>(method, path, body, status);
  }

  /** Opens a room WebSocket as this client; returns the upgrade response. */
  connect(
    room: string,
    extra: Record<string, string> = {},
    bindings: Env = env,
  ): Promise<Response> {
    return dispatch(
      new Request(`${ORIGIN}/parties/planning-poker/${room}`, {
        headers: this.headers({ Upgrade: "websocket", ...extra }),
      }),
      bindings,
    );
  }

  /** Takes a session cookie (`name=value`, as `devSignIn` returns it). */
  useCookie(cookie: string): void {
    const eq = cookie.indexOf("=");
    this.cookies.set(cookie.slice(0, eq), cookie.slice(eq + 1));
  }
}

let userCounter = 0;

/**
 * Signs in a fresh user through the fake accounts service and returns a client holding their
 * session. `renew` makes every session check answer with a renewed cookie.
 */
export async function signUp(
  name = `User ${++userCounter}`,
  options: { renew?: boolean } = {},
): Promise<TestClient> {
  const client = new TestClient();
  const email = `poker${++userCounter}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const { user, cookie } = await accounts.devSignIn(email, { name, ...options });
  client.useCookie(cookie);
  client.id = user.id;
  return client;
}

/**
 * The Worker's bindings with ACCOUNTS swapped for a stub, e.g. one that fails like an
 * unreachable service, or records whether it was asked at all.
 */
export function withAccounts(stub: Partial<FakeAccountsApi>): Env {
  return { ...env, ACCOUNTS: stub as FakeAccountsApi };
}

/** A client with no session. */
export const anonymous = (): TestClient => new TestClient();

/** An accepted client end of an upgrade, recording how it was closed. */
export function accept(res: Response): { ws: WebSocket; closed: Promise<CloseEvent> } {
  const ws = res.webSocket;
  if (res.status !== 101 || !ws) throw new Error(`Expected a WebSocket upgrade, got ${res.status}`);
  const closed = new Promise<CloseEvent>((resolve) => {
    ws.addEventListener("close", (event) => resolve(event));
  });
  ws.accept();
  return { ws, closed };
}

/** Resolves with the close event, or "open" if the socket is still open after `ms`. */
export function closedWithin(
  socket: { closed: Promise<CloseEvent> },
  ms = 500,
): Promise<CloseEvent | "open"> {
  return Promise.race([
    socket.closed,
    new Promise<"open">((resolve) => setTimeout(() => resolve("open"), ms)),
  ]);
}

/** The room Durable Object for `name`, for its RPC methods. */
export const roomStub = (name: string) => env.PlanningPoker.getByName(name);
