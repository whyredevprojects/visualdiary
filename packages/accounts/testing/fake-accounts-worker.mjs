// A fake of the accounts Worker's `AccountsService` RPC entrypoint, for app
// dev servers (as a Vite auxiliary Worker, or a second `wrangler dev -c`
// config) and app API tests (as a vitest-pool-workers auxiliary Worker).
//
// Plain JS on purpose: it is loaded by Vite, wrangler and Miniflare as is,
// with no build step. In-memory users and sessions, per isolate: they reset
// when the dev server restarts. Implements `FakeAccountsApi` from
// src/service/api.ts; the shared contract test keeps it in step with the
// real service.
import { WorkerEntrypoint } from "cloudflare:workers";

// Not the real cookie's name, so a fake session is never mistaken for a real one.
// (Not exported: a Worker module may export only handlers and entrypoints.)
const FAKE_COOKIE_NAME = "deskdrawer-fake.session_token";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const GET_USERS_MAX = 100;
const NAME_MAX = 80;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** @type {Map<string, { id: string, email: string, name: string }>} */
const usersById = new Map();
/** @type {Map<string, string>} email → user id */
const userIdsByEmail = new Map();
/** @type {Map<string, { userId: string, renew: boolean }>} token → session */
const sessions = new Map();

function sessionCookie(token) {
  return `${FAKE_COOKIE_NAME}=${token}; Max-Age=${SESSION_MAX_AGE}; Path=/; HttpOnly; SameSite=Lax`;
}

function expiredCookie() {
  return `${FAKE_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`;
}

function tokenFrom(cookieHeader) {
  if (typeof cookieHeader !== "string") return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === FAKE_COOKIE_NAME) {
      return part.slice(eq + 1).trim() || null;
    }
  }
  return null;
}

function nameFromEmail(email) {
  const local = email.slice(0, email.indexOf("@")) || email;
  const words = local.split(/[._+-]+/).filter((w) => w && !/^\d+$/.test(w));
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  return (name || local).slice(0, NAME_MAX);
}

function copyUser(user) {
  return { id: user.id, email: user.email, name: user.name };
}

function lookup(cookieHeader) {
  const token = tokenFrom(cookieHeader);
  const session = token ? sessions.get(token) : undefined;
  const user = session ? usersById.get(session.userId) : undefined;
  return session && user ? { token, session, user } : null;
}

export class AccountsService extends WorkerEntrypoint {
  async kind() {
    return "fake";
  }

  async getSession(cookie) {
    const found = lookup(cookie);
    if (!found) return null;
    return {
      user: copyUser(found.user),
      setCookie: found.session.renew ? [sessionCookie(found.token)] : [],
    };
  }

  async signOut(cookie) {
    const token = tokenFrom(cookie);
    if (token) sessions.delete(token);
    return { setCookie: [expiredCookie()] };
  }

  async updateName(cookie, name) {
    const found = lookup(cookie);
    if (!found) return { ok: false, error: "unauthorized", message: "Please sign in" };
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed || trimmed.length > NAME_MAX) {
      return {
        ok: false,
        error: "invalid_name",
        message: `Name must be 1–${NAME_MAX} characters`,
      };
    }
    found.user.name = trimmed;
    return { ok: true, user: copyUser(found.user) };
  }

  async getUsers(ids) {
    if (!Array.isArray(ids)) throw new TypeError("ids must be an array");
    const unique = [...new Set(ids)];
    if (unique.length > GET_USERS_MAX) {
      throw new RangeError(`getUsers takes at most ${GET_USERS_MAX} ids`);
    }
    return unique.flatMap((id) => {
      const user = usersById.get(id);
      return user ? [{ id: user.id, name: user.name }] : [];
    });
  }

  /** Fake only: signs in by email alone, creating the user if needed. */
  async devSignIn(email, options = {}) {
    const address = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!EMAIL_PATTERN.test(address)) throw new TypeError("devSignIn needs an email address");
    let id = userIdsByEmail.get(address);
    if (!id) {
      id = crypto.randomUUID();
      const given = typeof options.name === "string" ? options.name.trim() : "";
      const name = given ? given.slice(0, NAME_MAX) : nameFromEmail(address);
      usersById.set(id, { id, email: address, name });
      userIdsByEmail.set(address, id);
    }
    const token = crypto.randomUUID();
    sessions.set(token, { userId: id, renew: options.renew === true });
    const user = usersById.get(id);
    return {
      user: copyUser(user),
      setCookie: [sessionCookie(token)],
      cookie: `${FAKE_COOKIE_NAME}=${token}`,
    };
  }
}

export default {
  fetch() {
    return new Response("Fake accounts service: reachable over its service binding only.", {
      status: 404,
    });
  },
};
