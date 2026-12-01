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
- The link opens the app's confirm page, `/auth/confirm#token=…` (the token
  is in the fragment, so it never reaches server logs or a Referer). The page
  makes no request on load and strips the token from the address bar; only
  its **Sign in** button uses it, via `POST /auth/confirm-link`
  (same-origin only, rate-limited), which calls better-auth's
  `magicLinkVerify` server-side and returns just the session cookie. Link
  scanners (Safe Links, Mimecast…) that open or render the link therefore
  can't burn it. better-auth's own `GET /auth/magic-link/verify`, which
  consumes on GET, is never reached: it redirects to the confirm page with
  the token intact (so emails sent before this change still work).
- Or the code (`POST /auth/sign-in/email-otp`) signs in. Link and code
  expire after 15 minutes and work once, independently: using one leaves
  the other working until it expires. A code allows 5 wrong guesses, after
  which even the right one is refused. If the link fails, the confirm page
  offers the code instead.
- The sign-in page remembers the address and the post-sign-in destination
  in `localStorage` for the confirm page (they can't ride on the link); the
  confirm page works without them.
- Abuse limits per address: at most 5 sign-in emails per 15 minutes (more
  requests get the same answer but send nothing), and at most 15 wrong codes
  per hour across resends. Past that, code sign-in for the address is
  refused and its emails carry only the link until the hour is up. Someone
  can therefore lock an address out of codes (not out of links) by guessing.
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
