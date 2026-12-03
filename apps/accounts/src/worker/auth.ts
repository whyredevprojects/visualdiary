import { createCentralAuth } from "@workspace/accounts/central";
import { type AccountsAuth, type AccountsBindings, memoizedAuth } from "@workspace/accounts/server";
import type { Env } from "./env";

/** Only the bindings auth needs, so tests can pass their own env. */
type AuthEnv = Pick<Env, "DB"> & AccountsBindings;

/** The central better-auth instance: one per isolate and env object. */
export const getAuth: (env: AuthEnv) => AccountsAuth = memoizedAuth<AuthEnv>((env) =>
  createCentralAuth(env, env.DB),
);
