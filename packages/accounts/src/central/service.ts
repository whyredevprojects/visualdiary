/**
 * The accounts Worker's RPC methods (`AccountsService` in apps/accounts
 * delegates here), over the central better-auth instance. The contract is
 * src/service/api.ts; the fake in testing/ implements the same one, and
 * apps/accounts/test/contract.test.ts holds both to it.
 *
 * Errors a caller can cause come back as results; only programming errors
 * (getUsers over the cap) throw.
 */

import { APIError } from "better-auth/api";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { type AccountsAuth, normalizeName } from "../server/auth";
import { users } from "../server/schema";
import {
  type AccountsApi,
  GET_USERS_MAX,
  type SessionResult,
  type SignOutResult,
  type UpdateNameResult,
  type UserName,
} from "../service/api";

function cookieHeaders(cookie: string | null): Headers {
  return new Headers(cookie ? { cookie } : {});
}

export function createAccountsService(auth: AccountsAuth, db: D1Database): AccountsApi {
  async function getSession(cookie: string | null): Promise<SessionResult | null> {
    if (!cookie) return null;
    const { headers, response } = await auth.api.getSession({
      headers: cookieHeaders(cookie),
      returnHeaders: true,
    });
    // Only verified users count: every sign-in proves the address, so an
    // unverified user's session is a leftover from password sign-in.
    if (!response?.user.emailVerified) return null;
    const { id, email, name } = response.user;
    return { user: { id, email, name }, setCookie: headers.getSetCookie() };
  }

  return {
    async kind() {
      return "accounts";
    },

    getSession,

    async signOut(cookie): Promise<SignOutResult> {
      const { headers } = await auth.api.signOut({
        headers: cookieHeaders(cookie),
        returnHeaders: true,
      });
      return { setCookie: headers.getSetCookie() };
    },

    async updateName(cookie, name): Promise<UpdateNameResult> {
      const session = await getSession(cookie);
      if (!session) return { ok: false, error: "unauthorized", message: "Please sign in" };
      let normalized: string;
      try {
        normalized = normalizeName(name);
      } catch (error) {
        if (error instanceof APIError) {
          return { ok: false, error: "invalid_name", message: error.message };
        }
        throw error;
      }
      await auth.api.updateUser({ headers: cookieHeaders(cookie), body: { name: normalized } });
      return { ok: true, user: { ...session.user, name: normalized } };
    },

    async getUsers(ids): Promise<UserName[]> {
      const unique = [...new Set(ids)];
      if (unique.length > GET_USERS_MAX) {
        throw new RangeError(`getUsers takes at most ${GET_USERS_MAX} ids`);
      }
      if (unique.length === 0) return [];
      return drizzle(db)
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, unique));
    },
  };
}
