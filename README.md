# Desk Drawer work tools

A pnpm monorepo of small work-productivity products under one name, Desk
Drawer, and one account: sign in once at `accounts.deskdrawer.work` and every
product knows you (Planning Poker's quick rooms still need no sign-in; its
teams do). Each product is its own Cloudflare Worker.

| Product                               | What it is                                                 | Domain                        |
| ------------------------------------- | ---------------------------------------------------------- | ----------------------------- |
| [Desk Drawer home](apps/home)         | The home page: every tool in one drawer, one account       | `deskdrawer.work`             |
| [Accounts](apps/accounts)             | Sign-in for every product, and the account page            | `accounts.deskdrawer.work`    |
| [Sprint Diary](apps/sprint-diary)     | Team sprint diary that becomes your retrospective          | `sprintdiary.deskdrawer.work` |
| [Tidemark](apps/tidemark)             | A quiet personal reflection at each end of the working day | `tidemark.deskdrawer.work`    |
| [Planning Poker](apps/planning-poker) | Real-time planning poker: quick rooms, or team sessions    | `poker.deskdrawer.work`       |
| [Sandglass](apps/sandglass)           | Clock in, count the day down, timesheet filled in          | `sandglass.deskdrawer.work`   |

```
apps/
  home/             The deskdrawer.work home page (Worker + prerendered React pages)
  accounts/         The login origin: sign-in pages, account page, AccountsService RPC
  sprint-diary/     Team sprint diary + retro (Worker + React SPA)
  tidemark/         Daily/weekly/monthly reflection with push nudges and an optional AI coach
  planning-poker/   Real-time planning poker (Angular SPA + Durable Object with Yjs)
  sandglass/        Personal attendance log: countdown, week balance, pay-period timesheet
packages/
  accounts/         The shared account system: app registry, RPC contract, app-side
                    middleware and routes, the fake for tests, and (for apps/accounts)
                    better-auth config, identity schema, sign-in email, Turnstile
  dates/            Calendar, time-zone and 04:00 day-rollover arithmetic (pure)
  push/             Web Push: VAPID, aes128gcm encryption, push-service rules
docs/accounts/      Central login plan (and the deploy checklist), passkey research
docs/home/          Home page design
docs/tidemark/      Product spec and AI coaching design
docs/sandglass/     Sandglass concept and theming
scripts/            CI helpers (secret bootstrap)
```

## One account, every product

You sign in once, on the login origin `accounts.deskdrawer.work`, and you are
signed in to every product and the home page. Signing out of any of them
signs you out of all of them. There are no passwords: you enter your email
and get one email with both a sign-in link and a 6-digit code. Click the
link, or type the code into the page you're on. Both expire after 15 minutes
and work once. The link opens a confirm page with a **Sign in** button, and
nothing is used up until you press it, so email link scanners can't burn it.
Afterwards you land back where you started, in the product that sent you.
After an email sign-in you can add a **passkey** (fingerprint, face or screen
lock); from then on "Sign in with a passkey", or picking it from the email
field's autofill, signs you in with no email at all. Passkeys are managed on
the account page.

How it works (design and reasoning:
[docs/accounts/central-login-plan.md](docs/accounts/central-login-plan.md)):

- **One login origin.** `apps/accounts` is the only Worker that runs
  better-auth, holds the session secret (`BETTER_AUTH_SECRET`), sends
  sign-in email (Resend, from `mail.deskdrawer.work`) and checks Turnstile.
  A product sends a signed-out person to
  `accounts.deskdrawer.work/login?return_to=<where they were>`; the
  destination must be an origin in the app registry
  (`packages/accounts/src/apps.ts`), or they land on the home page.
- **One shared cookie.** The session cookie
  (`__Secure-deskdrawer.session_token`) is set with
  `Domain=deskdrawer.work`, so the browser sends it to every product. A
  product never reads it itself: its Worker passes the Cookie header to the
  accounts Worker over a **service binding** (`ACCOUNTS`, RPC to the
  `AccountsService` entrypoint, no public URL) and gets back the user or
  nothing, plus a renewed cookie to relay now and then. Sign-out goes the
  same way and expires the cookie for the whole suite.
- **The same code in every product.** `@workspace/accounts/app` gives each
  Worker `requireUser`, `sameOriginOnly` and `appAuthRoutes()` (mounted at
  `/api/auth`: session, sign-out, rename, the redirect to the login page);
  `@workspace/accounts/client/core` gives the browser `fetchSession`,
  `signOut`, `updateName` and `goToLogin`. Products hold no auth secret and
  no better-auth.
- **Same-site, not same-origin.** The products share a registrable domain,
  so the cookie rides along on requests from one product to another. Every
  state-changing request must come from the product's own origin
  (`sameOriginOnly`). Every host under `deskdrawer.work` must be one of
  these Workers, none may serve user-uploaded HTML or scripts, and email
  click tracking stays off (plan, section 5.4).
- **Passkeys on the login origin only.** Every passkey is bound to the
  WebAuthn RP ID `deskdrawer.work`, and only ceremonies from
  `accounts.deskdrawer.work` are accepted. User verification is required.
  Products need nothing: a passkey sign-in ends in the same cookie and the
  same hand-off as email. Details: `packages/accounts/README.md`.
- **One identity database.** The tables better-auth owns (`users`,
  `accounts`, `sessions`, `verifications`, `passkeys`) are in one D1 database, bound
  only by the accounts Worker. It is still Sprint Diary's database
  (`visualdiary`, migrations in `apps/sprint-diary/migrations`), so Sprint
  Diary's tables keep real foreign keys to `users`.
- **Product data stays separate.** Each product keeps its own data in its
  own D1 database (Tidemark: `tidemark`, Sandglass: `sandglass`, Planning
  Poker: `planning-poker`) and refers to users by id. SQLite can't enforce a
  foreign key across databases, so products scope every query by the
  signed-in user's id and clean up their own rows when asked.

## Development

Requires Node 22.22.3+ (Planning Poker's Angular 22 needs it) and pnpm 10.

```bash
pnpm install
pnpm check        # typecheck + lint + all tests, every package
```

Per-app instructions (local dev server, migrations, configuration) are in
each app's README.

### Signing in locally: solo and suite mode

Every app can run in one of two ways:

- **Solo (`pnpm dev`, the default).** The app's dev server starts a fake
  accounts Worker beside it (`@workspace/accounts/testing`, in-memory). "Sign
  in" opens a plain form at `/api/auth/dev-login` on the app itself that signs
  in by email alone. No other server is needed. API tests and each app's
  Playwright suite use the same fake.
- **Suite (`pnpm dev:suite`).** No fake: the app's `ACCOUNTS` binding reaches
  a running `pnpm --filter accounts dev` (port 5176) through the local dev
  registry, and "Sign in" goes to the real login pages. Put
  `ACCOUNTS_URL=http://localhost:5176` in the app's `.dev.vars` (the
  examples have it) and `BETTER_AUTH_SECRET` in `apps/accounts/.dev.vars`.
  Without `RESEND_API_KEY`, sign-in emails are printed to the accounts
  console.

All dev servers run on `localhost`, and cookies ignore ports, so the
accounts Worker's host-only session cookie reaches every app like the
production `Domain=deskdrawer.work` cookie does.

Vite-based dev servers find each other through the dev registry with no
setup. Planning Poker runs `wrangler dev`, which keeps its registry
elsewhere; its `dev:suite` script sets
`CLOUDFLARE_DEV_REGISTRY_PATH=$HOME/.config/cloudflare/dev-registry/v5`
(the Vite plugin's directory). Set the same variable yourself if you start
`wrangler dev` some other way and it reports
`Worker "accounts" not found`.

| App            | Dev server            | Playwright (e2e) | Registry `devPorts` |
| -------------- | --------------------- | ---------------- | ------------------- |
| Desk Drawer    | 5172                  | 5197             | 5172, 5197          |
| Sprint Diary   | 5173                  | none             | 5173                |
| Tidemark       | 5174                  | 5199             | 5174, 5199          |
| Sandglass      | 5175                  | 5198             | 5175, 5198          |
| Accounts       | 5176                  | 5196 (and 5176)  | not an app          |
| Planning Poker | 4200 (Worker on 8787) | none             | 4200, 8787          |

`pnpm --filter accounts run e2e:suite` runs the cross-app Playwright spec:
the real accounts Worker on 5176 plus the Tidemark, Sandglass and home e2e
servers in suite mode. Those ports must be free.

**Planning Poker is the odd one out:** it's an Angular 22 app on its own
TypeScript (6.0, which Angular 22 requires; the rest of the repo is on TS 7).
Biome lints and formats it like every other package. It doesn't use
`tsconfig.base.json`; its Worker (`party/`) compiles `@workspace/accounts`
with that TS 6.0, and its own D1 tables are plain SQL rather than Drizzle.

## Agent skills

Web Awesome's official agent skills (`webawesome` component reference,
`webawesome-design` theming and layout) are installed for Claude Code in
`.claude/skills/` with the [skills CLI](https://skills.sh/), as Web Awesome's
docs describe; `skills-lock.json` records their source. After upgrading
`@awesome.me/webawesome`, run `pnpm skills:sync` to refresh them.

## CI and deployment

`.github/workflows/ci.yml` runs typecheck, lint, unit + API tests (inside
workerd with local D1), builds, and the Playwright suites (Tidemark,
Sandglass, the login pages, home, and the cross-app suite). On `main` it
then deploys the accounts Worker first (every product's service binding
needs its entrypoint), then each product as its own job: apply D1
migrations, create any missing generated secrets, deploy. A new
product whose `wrangler.jsonc` still has the all-zero placeholder D1 id
(its database isn't created yet) is skipped with a notice.

**Generated secrets** (`scripts/ensure-secrets.ts`): the accounts Worker's
session-signing secret, Tidemark's AI-key encryption key and Tidemark's and Sandglass's Web Push
(VAPID) keys are created on
the first deploy if missing. The value is generated in the CI process
(`randomBytes(32)`, the same as `openssl rand -base64 32`) and written to
`wrangler secret put` on stdin, so it's never printed, stored or readable
again. Existing secrets are never touched, so rotation is a deliberate manual
`wrangler secret put`. Secrets from other services (`RESEND_API_KEY`) can't be
generated; CI warns while they're missing.

To turn deploys on, create the `production` environment under the repo's
**Settings → Environments** with two secrets:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`: "Edit Cloudflare Workers" template plus
  **Account → D1 → Edit**, and for the products' custom domains
  **Zone → DNS → Edit** on `deskdrawer.work`.

The manual steps for the first deploy (token scope, Resend, Turnstile,
secrets, deploy order, old-domain redirects, removing the old per-app
secrets) are the "Deploy checklist" at the end of
[docs/accounts/central-login-plan.md](docs/accounts/central-login-plan.md).
