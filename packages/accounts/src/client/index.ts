import { emailOTPClient, magicLinkClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { ACCOUNTS_BASE_PATH } from "./core";

export * from "./core";

/** better-auth's browser client (React flavour); it talks to /api/auth on the same origin. */
export function createAccountsClient() {
  return createAuthClient({
    basePath: ACCOUNTS_BASE_PATH,
    plugins: [magicLinkClient(), emailOTPClient()],
  });
}
