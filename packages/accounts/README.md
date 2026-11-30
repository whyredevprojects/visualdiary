# @workspace/accounts

The account system every product in this monorepo shares. See the root
README's "One account, every product" for the design.

- `@workspace/accounts/server`: `createAccountsAuth(env, { db, branding })`
  builds better-auth for passwordless sign-in: one email carries a magic
  link and a 6-digit code, and either signs you in (or creates the account).
  Also anti-enumeration, the email-domain allowlist, `accountsRoutes()`
  (mounts only the `/auth/*` endpoints the products use, with per-IP rate
  limiting and Turnstile on the email-sending request), `requireUser`,
  `sameOriginOnly`, `HttpError` helpers, `sendEmail` (Resend) and the
  branded sign-in email.
- `@workspace/accounts/schema`: the identity tables (`users`, `sessions`,
  `accounts`, `verifications`) as Drizzle tables, for products whose
  database _is_ the identity database (Sprint Diary) to reference.
- `@workspace/accounts/client`: `createAccountsClient()` (better-auth's
  browser client with the magic-link and email-OTP plugins),
  `signInCodeErrorMessage()` and `safeNext()` for post-sign-in redirects.

How sign-in works:

- `POST /auth/sign-in/magic-link` (Turnstile-checked) stores a hashed link
  token and a hashed code, then emails both. Asking again replaces the code;
  earlier links stay valid until they expire.
- The link (`GET /auth/magic-link/verify`) or the code
  (`POST /auth/sign-in/email-otp`) signs in. Both expire after 15 minutes and
  work once. Using the link also invalidates the code; using the code leaves
  the link working until it expires. A code allows 5 wrong guesses, after
  which even the right one is refused.
- An email with no account gets one, named from the address unless a name
  was given on the sign-up page.

Local development: without `RESEND_API_KEY` on a plain-http origin, emails
are printed to the console. With `DEV_MAILBOX=1` as well, the last email per
address is also served at `GET /api/auth/dev-mailbox?to=…` (used by the
end-to-end tests); it is 404 everywhere else.

The package ships TypeScript source; apps compile it with their own build.
Unit tests run in workerd: `pnpm --filter @workspace/accounts test`.
