/**
 * The central better-auth instance (apps/accounts): the suite's session
 * cookie, and sign-in emails branded for the app the person is signing in
 * to, with the link's destination kept server-side (./return-to.ts).
 */

import { type App, SUITE_NAME, validateReturnTo } from "../apps";
import {
  type AccountsAuth,
  type AccountsBindings,
  createAccountsAuth,
  secureCookiesFor,
} from "../server/auth";
import type { Branding } from "../server/email-templates";
import { storeReturnTo } from "./return-to";

/** How an app names itself in central-login sign-in emails. */
export function brandingFor(app: App): Branding {
  return { productName: app.name, accountName: SUITE_NAME, accent: app.accentText };
}

/** Central login runs on plain http only in local development. */
export function isDevOrigin(env: Pick<AccountsBindings, "BETTER_AUTH_URL">): boolean {
  return !secureCookiesFor(env.BETTER_AUTH_URL);
}

export function createCentralAuth(env: AccountsBindings, db: D1Database): AccountsAuth {
  const dev = isDevOrigin(env);
  return createAccountsAuth(env, {
    db,
    central: async ({ token, metadata, adapter, expiresAt }) => {
      // The browser names a destination, never the app or any text: the
      // app (and so the branding) follows from the validated URL.
      const destination = validateReturnTo(
        typeof metadata?.returnTo === "string" ? metadata.returnTo : null,
        { dev },
      );
      await storeReturnTo(
        adapter,
        token,
        { app: destination.app.id, returnTo: destination.url },
        expiresAt,
      );
      return brandingFor(destination.app);
    },
  });
}
