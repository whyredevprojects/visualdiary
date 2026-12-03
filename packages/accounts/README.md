# @workspace/accounts

The account system every product in this monorepo shares. See the root
README's "One account, every product" for the design.

**Central login (in progress).** `docs/accounts/central-login-plan.md`
moves sign-in to one accounts Worker (`accounts.deskdrawer.work`) that apps
reach over a service binding. Its app-side contract is in place (M1); the
entries below it are what apps use after their cutover, and the rest of this
README describes the per-app sign-in that still runs until then.

- `@workspace/accounts/apps`: the app registry (`APPS`, `SUITE_NAME`,
  `appForUrl`, `validateReturnTo`), which drives the login origin's
  `return_to` allowlist and branding.
- `@workspace/accounts/service`: the `AccountsApi` RPC contract
  (`kind`, `getSession`, `signOut`, `updateName`, `getUsers`) and the fake's
  `FakeAccountsApi` (`devSignIn`). Types only.
- `@workspace/accounts/app`: for app Workers, no better-auth:
  `requireUser`, `sameOriginOnly`, `appAuthRoutes()` (mount at
  `/api/auth`), `sessionFor`, `loginUrl`, `withSetCookies`, the `HttpError`
  helpers and `describeError`. Bindings: `ACCOUNTS` (service binding to
  `accounts`, entrypoint `AccountsService`), `APP_ORIGIN`, `ACCOUNTS_URL`.
- `@workspace/accounts/client/core` adds `fetchSession`, `signOut`,
  `updateName`, `goToLogin`, `loginPath`, `forwardConfirmLink` and
  `noteSignedInUser` (plain `fetch`, for the app's own `/api/auth/*`).
- `@workspace/accounts/testing`: the fake accounts service
  (`testing/fake-accounts-worker.mjs`, in-memory) and its wiring:
  `fakeAccountsWorker()` for `cloudflareTest({ miniflare: { workers } })`,
  `fakeAccountsAuxiliaryWorker()` for Vite's `auxiliaryWorkers` (name pinned
  to "accounts", also under CLOUDFLARE_ENV), `FAKE_ACCOUNTS_WRANGLER_CONFIG`
  for a second `wrangler dev -c`. With the fake bound, `/api/auth/login` goes to the app's
  own `/api/auth/dev-login` form.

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
  That entry builds better-auth's React client; apps on another framework
  (Planning Poker's Angular app) use `@workspace/accounts/client/vanilla`
  (the same client from `better-auth/client`, same helpers), and
  `@workspace/accounts/client/core` has just the helpers (sign-in link and
  pending-sign-in handling, error messages, `safeNext()`) without
  better-auth, for code that must stay out of the initial bundle.

How sign-in works:

- `POST /auth/sign-in/magic-link` (Turnstile-checked) stores a hashed link
  token and a hashed code, then emails both. Asking again replaces the code;
  earlier links stay valid until they expire.
- The link opens the app's confirm page, `/auth/confirm#token=…` (the token
  is in the fragment, so it never reaches server logs or a Referer). The page
  makes no request on load and strips the token from the address bar; only
  its **Sign in** button uses it, via `POST /auth/confirm-link`
  (same-origin only, rate-limited), which calls better-auth's
  `magicLinkVerify` server-side and returns just the session cookie and the
  signed-in email. Link scanners (Safe Links, Mimecast…) that open or render
  the link therefore can't burn it. better-auth's own
  `GET /auth/magic-link/verify`, which consumes on GET, is never reached: it
  redirects to the confirm page with the token intact (so emails sent before
  this change still work).
- Link tokens live in the shared identity database, so one issued by another
  product also works here. `confirm-link` therefore re-checks
  `ALLOWED_EMAIL_DOMAINS` for the signed-in account and, if it's outside,
  deletes the new session and answers 400 without the cookie.
- The confirm page says only "Sign in to {product}" before the click (the
  link may not be the visitor's own). If the link signs in a different
  account than the one this browser asked for (login CSRF: someone sent
  their own link), it says "You're now signed in as {email}. If that's not
  your account, sign out." with a **Sign out** button instead of
  redirecting.
- Or the code (`POST /auth/sign-in/email-otp`) signs in. Link and code
  expire after 15 minutes and work once, independently: using one leaves
  the other working until it expires. A code allows 5 wrong guesses, after
  which even the right one is refused. If the link fails, the confirm page
  offers the code instead.
- The sign-in page remembers the address and the post-sign-in destination
  in `localStorage` for the confirm page (they can't ride on the link), for
  15 minutes; older entries are ignored and removed. The confirm page works
  without them.
- Abuse limits per address: at most 5 sign-in emails per 15 minutes (more
  requests get the same answer but send nothing), and at most 15 wrong codes
  per hour across resends. Only guesses against an outstanding code count,
  so an address that never asked for a code can't be locked out. Past the
  cap, code sign-in for the address is refused and its emails carry only
  the link until the hour is up; a successful sign-in by link or code clears
  the count. Remaining trade-off: someone who knows an address has just
  asked for a code can lock it out of codes (not out of links) for an hour.
  Sign-in requests are also throttled per IP (per /64 for IPv6).
- Only sessions of users with a verified email count (`requireUser`): every
  sign-in proves the address, so an unverified user's session is a leftover
  from password sign-in.
- An email with no account gets one, named from the address unless a name
  was given on the sign-up page.

Local development: without `RESEND_API_KEY` on a plain-http origin, emails
are printed to the console. With `DEV_MAILBOX=1` as well, the last email per
address is also served at `GET /api/auth/dev-mailbox?to=…` (used by the
end-to-end tests); it is 404 everywhere else.

The package ships TypeScript source; apps compile it with their own build.
Unit tests run in workerd: `pnpm --filter @workspace/accounts test`.
