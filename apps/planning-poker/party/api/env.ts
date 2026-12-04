import type { AccountsAppBindings, AuthUser } from "@workspace/accounts/app";
import type { RoomLobby } from "../lobby";
import type { PlanningPoker } from "../server";

export type { AuthUser } from "@workspace/accounts/app";

/**
 * Bindings and variables declared in wrangler.jsonc / .dev.vars. Sign-in is the central
 * accounts service's (`ACCOUNTS`, a service binding to accounts.deskdrawer.work); Planning
 * Poker holds no auth secret and no identity database.
 */
export interface Env extends AccountsAppBindings {
  /** One Durable Object per room (anonymous code rooms and team session rooms). */
  PlanningPoker: DurableObjectNamespace<PlanningPoker>;
  /** One Durable Object per team room: its lobby (`r-{roomId}`, party `room-lobby`). */
  RoomLobby: DurableObjectNamespace<RoomLobby>;
  /** Planning Poker's own data: teams, members, invites, sessions. */
  DB: D1Database;
}

/** Per-request values set by middleware. */
export interface Variables {
  user: AuthUser;
}

export interface AppEnv {
  Bindings: Env;
  Variables: Variables;
}
