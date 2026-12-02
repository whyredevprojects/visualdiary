import { createAuthClient } from "better-auth/client";
import { emailOTPClient, magicLinkClient } from "better-auth/client/plugins";

import { ACCOUNTS_BASE_PATH } from "./core";

export * from "./core";

/**
 * better-auth's framework-neutral browser client, for apps that don't use React (Planning
 * Poker's Angular app). Same endpoints and plugins as the React client in `index.ts`.
 */
export function createAccountsClient() {
  return createAuthClient({
    basePath: ACCOUNTS_BASE_PATH,
    plugins: [magicLinkClient(), emailOTPClient()],
  });
}
