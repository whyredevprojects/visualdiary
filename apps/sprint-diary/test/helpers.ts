import { env, exports } from "cloudflare:workers";
import type { DevSignInOptions, FakeAccountsApi } from "@workspace/accounts/service";
import type {
  ApiErrorBody,
  EntryDto,
  LinkDto,
  SprintDto,
  TeamDetailDto,
} from "../src/shared/api-types";
import type { Sentiment } from "../src/shared/domain";

declare global {
  namespace Cloudflare {
    // Types `exports.default` from "cloudflare:workers" as our Worker.
    interface GlobalProps {
      mainModule: typeof import("../src/worker/index");
    }
  }
}

export const ORIGIN = "https://diary.test";

/** Sends a raw request to the Worker, with no cookies or default headers. */
export function rawFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(`${ORIGIN}${path}`, init));
}

let ipCounter = 0;

/**
 * A minimal browser-like API client: keeps cookies between calls and sends
 * a same-origin `Origin` header, like the real SPA does.
 */
export class TestClient {
  readonly cookies = new Map<string, string>();
  private readonly ip = `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

  /** The `Cookie` header this client would send, optionally filtered by name. */
  cookieHeader(filter: (name: string) => boolean = () => true): string {
    return [...this.cookies]
      .filter(([k]) => filter(k))
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const headers = new Headers({ Origin: ORIGIN, "CF-Connecting-IP": this.ip });
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (this.cookies.size > 0) {
      headers.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const res = await exports.default.fetch(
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
}

let userCounter = 0;

/** The fake accounts service bound in tests (vitest.config.ts). */
export const accounts = env.ACCOUNTS as FakeAccountsApi;

/**
 * Signs `client` in as `email` (creating the account if new) through the
 * fake accounts service, as the central login page would, and gives it the
 * session cookie.
 */
export async function signInAs(
  client: TestClient,
  email: string,
  name?: string,
  options: Omit<DevSignInOptions, "name"> = {},
): Promise<{ id: string; email: string; name: string }> {
  const session = await accounts.devSignIn(email, { ...options, ...(name ? { name } : {}) });
  const eq = session.cookie.indexOf("=");
  client.cookies.set(session.cookie.slice(0, eq), session.cookie.slice(eq + 1));
  return session.user;
}

/** Signs up a fresh user and returns a client holding their session. */
export async function signUp(
  name = `User ${++userCounter}`,
): Promise<TestClient & { email: string }> {
  const client = new TestClient();
  const email = `user${userCounter}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await signInAs(client, email, name);
  return Object.assign(client, { email });
}

/* ------------------------------------------------------------------------ */
/* Domain helpers                                                            */
/* ------------------------------------------------------------------------ */

/** A fixed Monday; sprints in tests are placed relative to it. */
export const MONDAY = "2026-03-02";

/** Asserts a status and returns the parsed error body (if any). */
export async function expectStatus(res: Response, status: number): Promise<ApiErrorBody> {
  const text = await res.text();
  if (res.status !== status) {
    throw new Error(`${res.url} → ${res.status} (expected ${status}): ${text}`);
  }
  return (text ? JSON.parse(text) : { error: { code: "", message: "" } }) as ApiErrorBody;
}

export function createTeam(client: TestClient, name = "Team"): Promise<TeamDetailDto> {
  return client.json<TeamDetailDto>("POST", "/api/teams", { name }, 201);
}

/** `admin` must be an admin of `team` (so the invite code is visible). */
export async function joinTeam(
  member: TestClient,
  admin: TestClient,
  teamId: string,
): Promise<void> {
  const team = await admin.json<TeamDetailDto>("GET", `/api/teams/${teamId}`);
  if (!team.inviteCode) throw new Error("joinTeam: inviter is not an admin");
  await member.json("POST", `/api/invites/${team.inviteCode}/accept`);
}

export function createSprint(
  admin: TestClient,
  teamId: string,
  input: { name?: string; startDate?: string; weeks?: number } = {},
): Promise<SprintDto> {
  return admin.json<SprintDto>(
    "POST",
    `/api/teams/${teamId}/sprints`,
    { name: "Sprint", startDate: MONDAY, weeks: 2, ...input },
    201,
  );
}

export function createEntry(
  client: TestClient,
  sprintId: string,
  input: { startDate?: string; endDate?: string; text?: string; sentiment?: Sentiment } = {},
): Promise<EntryDto> {
  return client.json<EntryDto>(
    "POST",
    `/api/sprints/${sprintId}/entries`,
    { startDate: MONDAY, endDate: MONDAY, text: "Did a thing", sentiment: "good", ...input },
    201,
  );
}

export function createLink(
  client: TestClient,
  sprintId: string,
  fromEntryId: string,
  toEntryId: string,
): Promise<LinkDto> {
  return client.json<LinkDto>(
    "POST",
    `/api/sprints/${sprintId}/links`,
    { fromEntryId, toEntryId },
    201,
  );
}

/** An admin and a member sharing a team with a two-week sprint at MONDAY. */
export async function teamWithSprint() {
  const admin = await signUp("Admin");
  const member = await signUp("Member");
  const team = await createTeam(admin);
  await joinTeam(member, admin, team.id);
  const sprint = await createSprint(admin, team.id);
  return { admin, member, team, sprint };
}
