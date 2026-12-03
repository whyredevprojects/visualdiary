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
4. The session cookie (`__Secure-deskdrawer.session_token`) is set for
   `deskdrawer.work` (COOKIE_DOMAIN), so every app receives it and asks
   `AccountsService.getSession` who it belongs to. Signing out anywhere signs
   out of the whole suite.

## Data

The identity tables are still in Sprint Diary's D1 database (`visualdiary`),
whose migrations (`apps/sprint-diary/migrations`) Sprint Diary's deploy
applies. This Worker binds the same database and never migrates it. Moving
the identity tables to a database of their own is milestone M7 of the plan.

## Local development

```sh
cp .dev.vars.example .dev.vars   # then set BETTER_AUTH_SECRET
pnpm dev                         # http://localhost:5176
```

Locally the cookie is host-only on `localhost` (COOKIE_DOMAIN is empty), and
every app's dev port shares it. Run an app with `pnpm dev:suite` to sign in
here; plain `pnpm dev` in an app uses the fake accounts service instead.
Without RESEND_API_KEY, emails are printed to the console. With
`DEV_MAILBOX=1` the last one per address is also at
`/api/auth/dev-mailbox?to=…`.

## Tests

```sh
pnpm test        # API tests and the contract test, in workerd with local D1
pnpm typecheck
```

- `test/api/*` exercise the HTTP API end to end.
- `test/contract.test.ts` runs the same assertions against the real
  `AccountsService` and against the fake from `@workspace/accounts/testing`,
  so the fake that apps test against can't drift from the real service.

`zod` is a dependency only for types: `tsc -b` has to be able to name the zod
types in better-auth's inferred auth type (TS2883).

## Deploy

CI deploys this Worker (`deploy-accounts` in `.github/workflows/ci.yml`)
before any app. On first deploy it creates BETTER_AUTH_SECRET. Set by hand:
RESEND_API_KEY (from the `mail.deskdrawer.work` domain in Resend) and, to
turn Turnstile on, TURNSTILE_SECRET_KEY together with the site key in
`wrangler.jsonc`.
