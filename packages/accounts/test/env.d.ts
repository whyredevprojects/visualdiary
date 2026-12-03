import type { FakeAccountsApi } from "../src/service/api";

// Bindings of the package's test Worker (test/wrangler.test.jsonc).
declare global {
  namespace Cloudflare {
    interface Env {
      ACCOUNTS: FakeAccountsApi;
      APP_ORIGIN: string;
      ACCOUNTS_URL: string;
    }
  }
}
