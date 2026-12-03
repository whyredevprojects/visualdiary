# Accounts (accounts.deskdrawer.work)

The login origin for every Desk Drawer app. It is the only Worker that holds
the session secret, sends sign-in email and reads the identity tables. The
design is [docs/accounts/central-login-plan.md](../../docs/accounts/central-login-plan.md);
section 16.8 is the HTTP API the login pages use.

- **Browsers** reach the login pages (`/login`, `/auth/confirm`, a React SPA
  in `src/client`) and `/api/*`.
- **Apps** reach it over a service binding to the `AccountsService`
  entrypoint (`src/worker/index.ts`), never over HTTP. The contract is
  `packages/accounts/src/service/api.ts`; apps use it through
  `@workspace/accounts/app`.

The Worker's logic lives in `packages/accounts/src/central` (routes, the
central better-auth instance, the RPC service, the return row) on top of
`src/server` (sign-in emails, limits, Turnstile). `src/worker` only wires it up.

## How sign-in works

1. An app sends a signed-out person to `/login?return_to=<url in the app>`.
   `return_to` is checked against the app registry
   (`packages/accounts/src/apps.ts`); anything else becomes the home app.
2. The sign-in email is branded for that app (sender name, subject, accent).
   It holds a code and a link. The link carries only its token. Where it
   leads is stored server-side in a verification row keyed by the token's
   hash, so it works when opened in another browser.
3. A code sign-in goes on through `/api/continue?return_to=…`; a link
   sign-in gets its destination back from `POST /api/auth/confirm-link`.
4. Or a passkey: "Sign in with a passkey", or passkey autofill in the email
   field, signs in on this page with no email, then goes through
   `/api/continue` the same way. After an email sign-in the hand-off page
   offers to add one (once; "Not now" is remembered for 90 days), and the
   account page lists, renames, removes and adds them. The rules are in
   `packages/accounts/README.md` ("Passkeys").
5. Or Google, when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set:
   "Sign in with Google" sends only the destination; the Worker validates
   it, keeps it in better-auth's server-side state, and validates it again
   when Google redirects back to `/api/auth/callback/google`. A verified
   Google address signs in to the account with that address, or creates
   one; an unverified one is refused. The handoff then offers a passkey as
   after an email sign-in, and the account page connects and disconnects
   Google. The rules are in `packages/accounts/README.md` ("Sign in with
   Google").
6. The session cookie (`__Secure-deskdrawer.session_token`) is set for
   `deskdrawer.work` (COOKIE_DOMAIN), so every app receives it and asks
   `AccountsService.getSession` who it belongs to. Signing out anywhere signs
   out of the whole suite.

## Data

The identity tables are still in Sprint Diary's D1 database (`visualdiary`),
whose migrations (`apps/sprint-diary/migrations`, wrangler.jsonc's
`migrations_dir`) both this Worker's deploy and Sprint Diary's apply. The
passkeys table is `0003_passkeys`; it has to exist before this Worker serves
passkeys, so CI's `deploy-accounts` applies the migrations before it deploys.
`0004_google_accounts` (a column and a unique index on `accounts`) has to
exist before this Worker serves Google, the same way. Moving
the identity tables to a database of their own is milestone M7 of the plan.

## Local development

```sh
cp .dev.vars.example .dev.vars   # then set BETTER_AUTH_SECRET
pnpm dev                         # http://localhost:5176
```

Locally the cookie is host-only on `localhost` (COOKIE_DOMAIN is empty), and
every app's dev port shares it. For Google locally, make a separate OAuth
client with the redirect URI
`http://localhost:5176/api/auth/callback/google` and put its ID and secret
in `.dev.vars`. Run an app with `pnpm dev:suite` to sign in
here; plain `pnpm dev` in an app uses the fake accounts service instead.
Without RESEND_API_KEY, emails are printed to the console. With
`DEV_MAILBOX=1` the last one per address is also at
`/api/auth/dev-mailbox?to=…`.

## Tests

```sh
pnpm test        # API tests and the contract test, in workerd with local D1
pnpm typecheck
pnpm e2e         # the login pages in Chromium (port 5196)
pnpm e2e:suite   # one account across apps: this Worker on 5176 plus the
                 # Tidemark, Sandglass and home e2e servers in suite mode
```

- `test/api/*` exercise the HTTP API end to end. `test/api/passkeys.test.ts`
  runs real registrations and sign-ins against the passkey plugin with a
  software authenticator (`test/authenticator.ts`: a WebCrypto P-256 key,
  `none` attestation).
- `e2e/passkeys.spec.ts` uses Chromium's virtual authenticator (CDP
  `WebAuthn`): add a passkey after an email sign-in, sign out and back in
  with it, passkey autofill, a failed user verification, and removal (with
  the Signal API telling the authenticator). `e2e/pages.spec.ts` covers the
  account page's list against the mock API.
- `test/api/google.test.ts` runs the whole Google flow in workerd, with
  the Worker's calls to Google answered by `e2e/fake-google-core.ts`: new
  and returning users, linking a verified address, refusing an unverified
  one, the domain allowlist, the destination's round trip and tampering,
  cancelled and expired attempts, and the account page's connect and
  disconnect. `e2e/google.spec.ts` drives the same fake as a server
  (`e2e/fake-google.ts`, port 5195, started by `playwright.config.ts`),
  which `.dev.vars.e2e` points the Worker at with `GOOGLE_OAUTH_ORIGIN`:
  the browser really leaves for its origin and comes back, under the login
  page's CSP.
- `docs/screenshots/` holds the main pages (sign-in with the passkey button,
  sign-in with Google, the passkey offer, the account page with passkeys,
  and with Google connected), light and dark,
  desktop and 390 px, written by `e2e/screenshots.spec.ts`.
- `test/contract.test.ts` runs the same assertions against the real
  `AccountsService` and against the fake from `@workspace/accounts/testing`,
  so the fake that apps test against can't drift from the real service.

- `e2e-suite/cross-app.spec.ts` (`playwright.suite.config.ts`) signs in
  once on the real login page (adding a passkey when offered) and checks the
  session in Tidemark, Sandglass and on the home page, then signs out in
  Sandglass and checks every one of them is signed out, then signs back in
  with the passkey. It runs this Worker with `CLOUDFLARE_ENV=suite`
  (`.dev.vars.suite`, registered as `accounts` so the apps' bindings find
  it). Ports 5176, 5197, 5198 and 5199 must be free.

`zod` and `@simplewebauthn/server` are dependencies only for types: `tsc -b`
has to be able to name their types in better-auth's inferred auth type
(TS2883).

## Deploy

CI deploys this Worker (`deploy-accounts` in `.github/workflows/ci.yml`)
before any app. On first deploy it creates BETTER_AUTH_SECRET. Set by hand:
RESEND_API_KEY (from the `mail.deskdrawer.work` domain in Resend) and, to
turn Turnstile on, TURNSTILE_SECRET_KEY together with the site key in
`wrangler.jsonc`. Google sign-in, optionally: GOOGLE_CLIENT_ID and
GOOGLE_CLIENT_SECRET from a Google Cloud OAuth web client whose redirect
URI is `https://accounts.deskdrawer.work/api/auth/callback/google` (console
steps: plan, section 17.1). Passkeys need no secret: `PASSKEY_RP_ID` is a var
(`deskdrawer.work`) that must never change once anyone has a passkey. CI
applies the identity migrations before deploying; deploying by hand, run
`pnpm exec wrangler d1 migrations apply DB --remote` here first (plan,
section 17).
