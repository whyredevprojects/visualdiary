import { magicLinkClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export { safeNext } from "./safe-next";

/** better-auth's browser client; it talks to /api/auth on the same origin. */
export function createAccountsClient() {
  return createAuthClient({ basePath: "/api/auth", plugins: [magicLinkClient()] });
}
