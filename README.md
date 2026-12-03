# Yehudar Development work tools

A pnpm monorepo of small work-productivity products. They share one account
system (Planning Poker's quick rooms still need no sign-in; its teams do).
Each product is its own Cloudflare Worker.

| Product                               | What it is                                                 | Domain                        |
| ------------------------------------- | ---------------------------------------------------------- | ----------------------------- |
| [Desk Drawer home](apps/home)         | The home page: every tool in one drawer, one account       | `deskdrawer.work`             |
| [Sprint Diary](apps/sprint-diary)     | Team sprint diary that becomes your retrospective          | `sprintdiary.deskdrawer.work` |
| [Tidemark](apps/tidemark)             | A quiet personal reflection at each end of the working day | `tidemark.deskdrawer.work`    |
| [Planning Poker](apps/planning-poker) | Real-time planning poker: quick rooms, or team sessions    | `poker.deskdrawer.work`       |
| [Sandglass](apps/sandglass)           | Clock in, count the day down, timesheet filled in          | `sandglass.deskdrawer.work`   |

```
apps/
  home/             The deskdrawer.work home page (Worker + prerendered React pages)
  sprint-diary/     Team sprint diary + retro (Worker + React SPA)
  tidemark/         Daily/weekly/monthly reflection with push nudges and an optional AI coach
  planning-poker/   Real-time planning poker (Angular SPA + Durable Object with Yjs)
  sandglass/        Personal attendance log: countdown, week balance, pay-period timesheet
packages/
  accounts/         The shared account system (better-auth config, identity schema,
                    auth middleware, sign-in email, Turnstile)
  dates/            Calendar, time-zone and 04:00 day-rollover arithmetic (pure)
  push/             Web Push: VAPID, aes128gcm encryption, push-service rules
docs/home/          Home page design
docs/tidemark/      Product spec and AI coaching design
docs/sandglass/     Sandglass concept and theming
scripts/            CI helpers (secret bootstrap)
```

## One account, every product

You sign in to each product separately (they're different domains, so they
can't share a cookie), but it's **the same account**: the same email address
signs you in everywhere. There are no passwords. You enter your email and get
one email with both a sign-in link and a 6-digit code: click the link, or type
the code into the page you're on. Both expire after 15 minutes and work once.
The link opens a confirm page with a **Sign in** button, and nothing is used
up until you press it, so email link scanners can't burn it (details in
`packages/accounts/README.md`).

How it works:

- **One identity database.** The tables better-auth owns (`users`,
  `accounts` (linked providers; unused for now), `sessions`, `verifications`
  (hashed link tokens and codes)) live in a single
  D1 database. Every product's Worker binds it. It's the database Sprint
  Diary started with, so its migrations live in
  `apps/sprint-diary/migrations`, and Sprint Diary's tables keep real foreign
  keys to `users`.
- **One auth configuration.** `packages/accounts` builds the better-auth
  instance (`createAccountsAuth`) with the same passwordless sign-in (magic
  link + email code), session rules, email-domain rules and anti-enumeration
  behaviour for every product. Each product only supplies its identity DB
  binding and its name for emails.
- **Per-product sessions and secrets.** Each Worker runs its own better-auth
  on its own origin with its own `BETTER_AUTH_SECRET`, so a session cookie
  for one product is useless on another. Session _rows_ are shared, so
  "sign out everywhere" ends sessions in every product.
- **Product data stays separate.** Each newer product keeps its own data in
  its own D1 database (Tidemark: `tidemark`, Sandglass: `sandglass`, Planning
  Poker: `planning-poker`) and refers to users by id. SQLite can't enforce a
  foreign key across databases, so products scope every query by the
  signed-in user's id and clean up their own rows when asked.
- **Signing up in a second product** with an existing email just signs you in
  to your existing account (its name is kept): sign-in and sign-up are the
  same request, answered the same way whether or not the email has an
  account.

True single sign-on (one sign-in for all products) would need either a
shared parent-domain cookie or an OAuth/OIDC flow between products. Both are
possible later; neither is needed for "same account everywhere".

## Development

Requires Node 22.22.3+ (Planning Poker's Angular 22 needs it) and pnpm 10.

```bash
pnpm install
pnpm check        # typecheck + lint + all tests, every package
```

Per-app instructions (local dev server, migrations, configuration) are in
each app's README.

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
workerd with local D1), builds, and Tidemark's and Sandglass's Playwright
end-to-end tests. On `main` it then deploys each product as its own job:
apply D1 migrations, create any missing generated secrets, deploy. A new
product whose `wrangler.jsonc` still has the all-zero placeholder D1 id
(its database isn't created yet) is skipped with a notice.

**Generated secrets** (`scripts/ensure-secrets.ts`): session-signing secrets,
Tidemark's AI-key encryption key and Tidemark's and Sandglass's Web Push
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
