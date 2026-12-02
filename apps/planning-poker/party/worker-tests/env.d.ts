import type { Env as WorkerEnv } from "../api/env";

declare global {
  namespace Cloudflare {
    // Types `env` from "cloudflare:test" as the Worker's bindings.
    interface Env extends WorkerEnv {
      /** Only present under Vitest; see vitest.worker.config.ts. */
      TEST_MIGRATIONS?: import("cloudflare:test").D1Migration[];
      TEST_ACCOUNTS_MIGRATIONS?: import("cloudflare:test").D1Migration[];
    }
  }
}
