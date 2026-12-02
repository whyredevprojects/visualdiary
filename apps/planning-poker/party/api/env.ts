import type { AccountsAuth, AccountsBindings, AuthUser } from "@workspace/accounts/server";
import type { PlanningPoker } from "../server";

export type { AuthUser } from "@workspace/accounts/server";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env extends AccountsBindings {
  /** One Durable Object per room (anonymous code rooms and team session rooms). */
  PlanningPoker: DurableObjectNamespace<PlanningPoker>;
  /** Planning Poker's own data: teams, members, invites, sessions. */
  DB: D1Database;
  /** The shared identity database (users, sessions); migrated by apps/sprint-diary. */
  ACCOUNTS_DB: D1Database;
}

/** Per-request values set by middleware. */
export interface Variables {
  auth: AccountsAuth;
  user: AuthUser;
}

export interface AppEnv {
  Bindings: Env;
  Variables: Variables;
}
