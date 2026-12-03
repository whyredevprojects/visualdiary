# @workspace/accounts

The account system the Desk Drawer apps share. Sign-in happens in one place,
the accounts Worker at `accounts.deskdrawer.work` (`apps/accounts`). Apps
never run better-auth: they ask that Worker who is signed in over a service
binding, and send signed-out people to its login page. The root README's
"One account, every product" has the overview;
`docs/accounts/central-login-plan.md` has the design, with section 16 as
built.

## Entries

For apps:

- `@workspace/accounts/app`: everything an app's Worker needs, with no
  better-auth and no secrets.
  - `requireUser`: 401 unless the request carries a live session; sets
    `c.var.user` (`{ id, email, name }`) and relays a renewed session
    cookie on the response. A failing accounts service is 503
    `accounts_unavailable`, never "signed out".
  - `sameOriginOnly`: refuses state-changing requests from any other
    origin, sibling apps included (they share a registrable domain, so the
    cookie rides along).
  - `appAuthRoutes()`, mounted at `/api/auth`: `GET /session`,
    `POST /sign-out` (suite-wide), `POST /update-user`,
    `GET /login?next=/path[&mode=signup]` (302 to the login page, returning
    to `APP_ORIGIN + next`), `GET /confirm` (for old emailed links), and,
    only while the fake is bound, the dev sign-in form at `/dev-login`.
  - `sessionFor(accounts, request)` (the same check outside Hono, e.g.
    Planning Poker's WebSocket gate), `loginUrl(env, next, { mode })`,
    `withSetCookies`, `safeNext`, the `HttpError` helpers and
    `describeError`.
  - Bindings (`AccountsAppBindings`): `ACCOUNTS` (service binding to service
    `accounts`, entrypoint `AccountsService`, typed as `AccountsApi`),
    `APP_ORIGIN` and `ACCOUNTS_URL`.
- `@workspace/accounts/client/core`: browser helpers over the app's own
  `/api/auth/*`, plain `fetch`: `fetchSession()`, `signOut()`,
  `updateName(name)`, `loginPath(next)`, `goToLogin(next)`,
  `forwardConfirmLink()` and `noteSignedInUser(id)` (true when another user
  was last signed in on this origin: clear local caches). Also the login
  SPA's pending-sign-in and link-token helpers.
- `@workspace/accounts/apps`: the app registry. `APPS` (id, name,
  production origin, dev ports, accent colours), `SUITE_NAME`, `HOME_APP`,
  `appById`, `appForOrigin`, `appForUrl`, `validateReturnTo`, `homeUrl`.
  It is the login origin's `return_to` allowlist and per-app branding, and
  the home page's tool list. Plain data, safe in browsers.
- `@workspace/accounts/service`: the RPC contract, types only.
  `AccountsApi`: `kind()`, `getSession(cookie)`, `signOut(cookie)`,
  `updateName(cookie, name)`, `getUsers(ids)` (display names, at most 100).
  `FakeAccountsApi` adds `devSignIn(email, { name, renew })`.
- `@workspace/accounts/testing`: the fake accounts service
  (`testing/fake-accounts-worker.mjs`, in-memory users and sessions, cookie
  `deskdrawer-fake.session_token`) and its wiring:
  - `fakeAccountsWorker()` for `cloudflareTest({ miniflare: { workers } })`,
  - `fakeAccountsAuxiliaryWorker()` for the Vite plugin's
    `auxiliaryWorkers` (name pinned to `accounts`, also under
    `CLOUDFLARE_ENV`),
  - `FAKE_ACCOUNTS_WRANGLER_CONFIG` for a second `wrangler dev -c`.

For the accounts Worker only:

- `@workspace/accounts/central`: the login origin. `createCentralAuth`
  (better-auth with the shared `deskdrawer` cookie, its `Domain` from
  `COOKIE_DOMAIN`), the HTTP routes of plan section 16.8, `/api/continue`,
  the return row (`return-to.ts`) and `createAccountsService` (the
  `AccountsService` RPC methods).
- `@workspace/accounts/server`: what `central` builds on.
  `createAccountsAuth` (passwordless better-auth: magic link plus email
  code, anti-enumeration, email-domain allowlist, limits), the sign-in
  email and `sendEmail` (Resend), Turnstile, per-IP rate limiting and the
  confirm-link handler. `server/passkeys.ts` holds the passkey plugin's
  configuration (`passkeyConfig`, `passkeyPlugin`) and passkey naming.
- `@workspace/accounts/schema`: the identity tables (`users`, `sessions`,
  `accounts`, `verifications`, `passkeys`) as Drizzle tables. Sprint Diary references
  `users` from them, since its database is still the identity database.

## Adding an app

1. One entry in `APPS` (`src/apps.ts`): id, name, production origin, dev
   ports (dev server and Playwright), accent colours.
2. In the app's `wrangler.jsonc`: the service binding
   `{ "binding": "ACCOUNTS", "service": "accounts", "entrypoint":
   "AccountsService" }` and the vars `APP_ORIGIN` and `ACCOUNTS_URL`.
3. In its Worker: mount `appAuthRoutes()` at `/api/auth`, then
   `sameOriginOnly`, and `requireUser` on signed-in routes.
4. Locally: `fakeAccountsAuxiliaryWorker()` in `vite.config.ts` unless
   `ACCOUNTS_MODE=suite` (a `dev:suite` script), and `fakeAccountsWorker()`
   in `vitest.config.ts`. Tests sign in with `env.ACCOUNTS.devSignIn`,
   Playwright through `/api/auth/dev-login`.
5. A composite `tsc -b` project that compiles `./app` lists the package
   folders it uses (`src/app`, `src/service`, `src/server/errors.ts`,
   `src/server/encoding.ts`, `src/client/safe-next.ts`), or fails with
   TS6307.

## How sign-in works

On the login origin (details and diagrams in the plan, sections 2 and 3):

- An app sends a signed-out person to
  `/login?return_to=<absolute URL in the app>`. The destination must parse,
  carry no credentials, be at most 2048 characters and have exactly a
  registered origin (`http://localhost:<devPort>` only while the login
  origin itself is on plain http). Anything else becomes the home page.
- `POST /api/auth/sign-in/magic-link` (Turnstile-checked, rate-limited)
  stores a hashed link token and a hashed code, and a return row keyed by
  the token's hash with the destination. It emails both, branded for the
  destination's app (sender name, subject, accent). Asking again replaces
  the code; earlier links stay valid until they expire.
- The link opens `/auth/confirm#token=…` on the login origin. The token is
  in the fragment, so it never reaches server logs or a Referer. The page
  makes no request on load and strips the token from the address bar; only
  its **Sign in** button uses it (`POST /api/auth/confirm-link`,
  same-origin only), which answers with the signed-in email and the stored
  destination. Link scanners that open or render the link can't burn it.
  The link works in another browser or device and still lands in the right
  app. better-auth's own `GET /api/auth/magic-link/verify` only redirects
  to the confirm page.
- If the link signs in a different account than the one this browser asked
  for (login CSRF), the page says "You're now signed in as {email}" and
  offers to sign out instead of redirecting.
- Or the code (`POST /api/auth/sign-in/email-otp`) signs in, and the page
  goes on through `/api/continue?return_to=…`, the only code that redirects
  off the login origin. It re-validates the destination every time.
- Link and code expire after 15 minutes and work once, independently. A
  code allows 5 wrong guesses. Per address: at most 5 sign-in emails per 15
  minutes (more get the same answer but send nothing) and at most 15 wrong
  codes per hour across resends. Sign-in requests are also throttled per IP
  (per /64 for IPv6).
- The session cookie is `__Secure-deskdrawer.session_token` with
  `Domain=deskdrawer.work`, `HttpOnly`, `Secure`, `SameSite=Lax`, 30 days,
  renewed once a day when used. Locally (`COOKIE_DOMAIN` empty, plain
  http) it is `deskdrawer.session_token`, host-only on `localhost`, which
  every dev port shares.
- Apps pass the whole Cookie header to `getSession`. Only sessions of users
  with a verified email count. A renewal comes back as `setCookie`, which
  the app relays unchanged. `signOut` deletes the session row and returns
  the expiring cookies: signing out of one app signs out of all of them.
- An email with no account gets one, named from the address unless a name
  was given on the sign-up page. Sign-in and sign-up are the same request,
  answered the same way whether or not the address has an account.

## Passkeys

Passkeys (milestone M8; docs/accounts/passkeys-research.md) live only on the
login origin, like every other sign-in. Apps need nothing: a passkey sign-in
ends in the same session cookie and the same `/api/continue` hand-off as an
email sign-in.

- **Configuration.** `@better-auth/passkey` 1.7.29 runs only in
  `createCentralAuth`. The RP ID is `PASSKEY_RP_ID` (`deskdrawer.work`,
  never to change once anyone has a passkey); it must be
  `BETTER_AUTH_URL`'s host or a parent of it, or the Worker refuses to
  start passkeys (`PasskeyConfigError`). On `http://localhost` the RP ID is
  always `localhost`. The only accepted origin is `BETTER_AUTH_URL`'s.
  Without `BETTER_AUTH_URL`, passkeys are off (`passkeysEnabled`).
- **Ceremony settings.** Resident keys required (they are what makes
  "Sign in with a passkey" work without an address), user verification
  required (and checked again after the plugin verifies), attestation
  `none`. The signature counter is stored but never enforced: synced
  passkeys report 0.
- **Endpoints.** The plugin's own `/passkey/*` endpoints are disabled
  (unreachable through better-auth's handler); the Worker calls them through
  `auth.api` from its own routes under `/api/auth/passkey/`:
  - `GET generate-authenticate-options`: no address, empty
    `allowCredentials`, so nobody learns whether an address has a passkey.
    No Turnstile. Throttled per IP by `PASSKEY_RATE_LIMITER` (the login
    page asks on every visit for autofill), falling back to
    `AUTH_RATE_LIMITER`.
  - `POST sign-in` (same-origin, `AUTH_RATE_LIMITER`): verifies the
    assertion, re-checks the email-domain allowlist and the verified email
    before the session exists, records `last_used_at`, and sets the session
    cookie exactly as the email sign-ins do. The body is `{ email }`: never
    the session or its token. Failures are 400 `PASSKEY_NOT_FOUND`,
    `CHALLENGE_NOT_FOUND`, `AUTHENTICATION_FAILED` or 403
    `domain_restricted`.
  - `GET generate-register-options` and `POST verify-registration`
    (signed in, same-origin for the POST): need a session less than a day
    old (`SESSION_FRESH_AGE`), else 403 `SESSION_NOT_FRESH` and the page
    asks for an email code first. The passkey is named from its
    authenticator (AAGUID) or the browser and system ("Chrome on macOS"),
    never from client input. Each addition emails the account ("A passkey
    was added to your Desk Drawer account").
  - `GET list`, `POST rename`, `POST delete`: the signed-in user's own
    passkeys only. `delete` answers with the credential ID and WebAuthn
    user handle, so the page can tell the password manager (Signal API).
- **User handle.** The plugin makes up a WebAuthn user handle per passkey
  and doesn't keep it. The Worker stores it (`passkeys.user_handle`) so the
  account page can call `signalAllAcceptedCredentials` and
  `signalCurrentUserDetails`.
- **Challenge cookie.** The plugin's signed challenge cookie gets the
  session cookie's attributes, so with `crossSubDomainCookies` it is sent
  to every `deskdrawer.work` host. It is signed and only the login origin
  reads it.

## Sign in with Google

Google (milestone M6; plan 3.3, 16.10, 17.1) is on only when the accounts
Worker has both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (secrets).
Otherwise the button isn't shown, `/api/config` says `google: false` and
every Google route is 404. Apps need nothing: a Google sign-in ends in the
same session cookie and the same `/api/continue` hand-off.

- **Code.** `src/server/google.ts` configures better-auth's Google
  provider (scopes `openid email profile`, Google's account chooser every
  time, the profile from Google's userinfo endpoint); `src/central/google.ts`
  has the routes. The only redirect URI is
  `${BETTER_AUTH_URL}/api/auth/callback/google`.
- **Flow.** `POST /api/auth/sign-in/social { returnTo }` (same-origin,
  rate-limited) validates the destination and builds better-auth's
  callback URLs from it, so only our own relative paths end up in
  better-auth's server-side state row; the page never supplies a URL.
  PKCE and state are better-auth's (state row plus a signed state cookie).
  `GET /api/auth/callback/google` lets better-auth check the state,
  exchange the code and sign in, then rewrites its redirect: success goes to
  the SPA's handoff (`/continue?return_to=…&after=google`, which may offer
  a passkey) with the destination validated against the registry again;
  any failure goes to `/login?return_to=…&error=<code>`, where `<code>` is
  one of `access_denied`, `email_not_verified`, `domain_restricted`,
  `google_expired`, `google_in_use` or `google_failed`.
- **Linking.** An existing account with the same address is linked only
  when Google says the address is verified; Google is not a trusted
  provider. An unverified address is refused the same way whether or not
  it has an account (checked before the domain allowlist), so nothing is
  revealed. New accounts take Google's name. `ALLOWED_EMAIL_DOMAINS`
  applies as for email. Linking to an existing account emails it ("Google
  sign-in was added…").
- **Account page.** `GET /api/auth/google` (the linked account and its
  address), `POST /api/auth/google/link` (needs a session under a day old,
  like adding a passkey; may link a different verified address), and
  `POST /api/auth/google/unlink` (always allowed: email sign-in remains).
- **Stored.** One `accounts` row per linked Google account: Google's `sub`
  and the address it reported (`accounts.email`, migration
  `0004_google_accounts`, with a unique index on provider and account ID).
  Access, refresh and ID tokens are never stored.
- **Tests.** `GOOGLE_OAUTH_ORIGIN` points the provider at a fake Google,
  and only when both it and `BETTER_AUTH_URL` are plain-http localhost
  origins, so it can never apply to a deployed Worker.

Local development: without `RESEND_API_KEY` on a plain-http origin, emails
are printed to the console. With `DEV_MAILBOX=1` as well, the last email per
address is served at `GET /api/auth/dev-mailbox?to=…` (used by the
end-to-end tests); it is 404 everywhere else.

The package ships TypeScript source; apps compile it with their own build.
Unit tests run in workerd: `pnpm --filter @workspace/accounts test`.
