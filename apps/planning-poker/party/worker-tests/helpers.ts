import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import type { ApiErrorBody } from "../../src/app/shared/team-api";
import { getAuth } from "../api/auth";
import worker from "../worker";

export const ORIGIN = "https://poker.test";

/*
 * Requests go straight to the Worker's fetch in this isolate (the room Durable Objects run in
 * the same workerd). waitUntil work is awaited before returning.
 */
export async function dispatch(request: Request): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(request as Parameters<typeof worker.fetch>[0], env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

let ipCounter = 0;

/** A browser-like client: keeps cookies and sends a same-origin `Origin` header. */
export class TestClient {
  private cookies = new Map<string, string>();
  private readonly ip = `10.2.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
  id = "";

  headers(extra: Record<string, string> = {}): Headers {
    const headers = new Headers({ Origin: ORIGIN, "CF-Connecting-IP": this.ip, ...extra });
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
  ): Promise<Response> {
    const headers = this.headers(extra);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const res = await dispatch(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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
  connect(room: string, extra: Record<string, string> = {}): Promise<Response> {
    return dispatch(
      new Request(`${ORIGIN}/parties/planning-poker/${room}`, {
        headers: this.headers({ Upgrade: "websocket", ...extra }),
      }),
    );
  }
}

let userCounter = 0;

/** Signs up a fresh user and returns a client holding their session. */
export async function signUp(name = `User ${++userCounter}`): Promise<TestClient> {
  const client = new TestClient();
  const email = `poker${userCounter}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const otp = await getAuth(env).api.createVerificationOTP({ body: { email, type: "sign-in" } });
  await client.json("POST", "/api/auth/sign-in/email-otp", { email, otp, name });
  const session = await client.json<{ user: { id: string } }>("GET", "/api/auth/get-session");
  client.id = session.user.id;
  return client;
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
