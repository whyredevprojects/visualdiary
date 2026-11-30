# @workspace/accounts

The account system every product in this monorepo shares. See the root
README's "One account, every product" for the design.

- `@workspace/accounts/server`: `createAccountsAuth(env, { db, branding })`
  builds better-auth (email + password with PBKDF2, magic links, password
  reset, anti-enumeration, email-domain allowlist). Also `accountsRoutes()`
  (mounts `/auth/*` with per-IP rate limiting and Turnstile), `requireUser`,
  `sameOriginOnly`, `HttpError` helpers, `sendEmail` (Resend) and branded
  email templates.
- `@workspace/accounts/schema`: the identity tables (`users`, `sessions`,
  `accounts`, `verifications`) as Drizzle tables, for products whose
  database _is_ the identity database (Sprint Diary) to reference.
- `@workspace/accounts/client`: `createAccountsClient()` (better-auth's
  browser client) and `safeNext()` for post-sign-in redirects.

The package ships TypeScript source; apps compile it with their own build.
Unit tests run in workerd: `pnpm --filter @workspace/accounts test`.
