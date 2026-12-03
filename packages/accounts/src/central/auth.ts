/**
 * The central better-auth instance (apps/accounts): the suite's session
 * cookie, and sign-in emails branded for the app the person is signing in
 * to, with the link's destination kept server-side (./return-to.ts).
 */

import { type App, type AppMatchOptions, HOME_APP, SUITE_NAME, validateReturnTo } from "../apps";
import {
  type AccountsAuth,
  type AccountsBindings,
  createAccountsAuth,
  secureCookiesFor,
  sendInBackground,
} from "../server/auth";
import { type Branding, googleConnectedEmail } from "../server/email-templates";
import { storeReturnTo } from "./return-to";

/** How an app names itself in central-login sign-in emails. */
export function brandingFor(app: App): Branding {
  return { productName: app.name, accountName: SUITE_NAME, accent: app.accentText };
}

/** Central login runs on plain http only in local development. */
export function isDevOrigin(env: Pick<AccountsBindings, "BETTER_AUTH_URL">): boolean {
  return !secureCookiesFor(env.BETTER_AUTH_URL);
}

/**
 * How the accounts Worker validates a return_to: the registry's apps (their
 * localhost dev origins too, locally) and its own pages.
 */
export function returnToOptions(env: Pick<AccountsBindings, "BETTER_AUTH_URL">): AppMatchOptions {
  const dev = isDevOrigin(env);
  if (!env.BETTER_AUTH_URL) return { dev };
  try {
    return { dev, loginOrigin: new URL(env.BETTER_AUTH_URL).origin };
  } catch {
    return { dev };
  }
}

/** The account page on the login origin, for links in account emails. */
export function accountPageUrl(env: Pick<AccountsBindings, "BETTER_AUTH_URL">): string {
  return `${env.BETTER_AUTH_URL ? new URL(env.BETTER_AUTH_URL).origin : ""}/account`;
}

export function createCentralAuth(env: AccountsBindings, db: D1Database): AccountsAuth {
  const options = returnToOptions(env);
  return createAccountsAuth(env, {
    db,
    rpName: SUITE_NAME,
    onAccountLinked: ({ user, providerEmail }) => {
      sendInBackground(env, {
        ...googleConnectedEmail(brandingFor(HOME_APP), user.email, {
          googleEmail: providerEmail,
          accountUrl: accountPageUrl(env),
        }),
        fromName: SUITE_NAME,
      });
    },
    central: async ({ token, metadata, adapter, expiresAt }) => {
      // The browser names a destination, never the app or any text: the
      // app (and so the branding) follows from the validated URL.
      const destination = validateReturnTo(
        typeof metadata?.returnTo === "string" ? metadata.returnTo : null,
        options,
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
