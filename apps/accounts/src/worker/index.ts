import { WorkerEntrypoint } from "cloudflare:workers";
import { createAccountsService } from "@workspace/accounts/central";
import type {
  AccountsApi,
  AccountsServiceKind,
  SessionResult,
  SignOutResult,
  UpdateNameResult,
  UserName,
} from "@workspace/accounts/service";
import { app } from "./app";
import { getAuth } from "./auth";
import type { Env } from "./env";

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;

const services = new WeakMap<Env, AccountsApi>();

/**
 * The RPC entrypoint apps bind to (`"entrypoint": "AccountsService"`). It
 * has no public URL: only Workers with a service binding can call it.
 * The contract is @workspace/accounts/service; the methods are in
 * packages/accounts/src/server/service.ts.
 */
export class AccountsService extends WorkerEntrypoint<Env> implements AccountsApi {
  #service(): AccountsApi {
    let service = services.get(this.env);
    if (!service) {
      service = createAccountsService(getAuth(this.env), this.env.DB);
      services.set(this.env, service);
    }
    return service;
  }

  kind(): Promise<AccountsServiceKind> {
    return this.#service().kind();
  }

  getSession(cookie: string | null): Promise<SessionResult | null> {
    return this.#service().getSession(cookie);
  }

  signOut(cookie: string | null): Promise<SignOutResult> {
    return this.#service().signOut(cookie);
  }

  updateName(cookie: string | null, name: string): Promise<UpdateNameResult> {
    return this.#service().updateName(cookie, name);
  }

  getUsers(ids: string[]): Promise<UserName[]> {
    return this.#service().getUsers(ids);
  }
}
