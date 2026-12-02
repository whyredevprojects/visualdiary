# Sandglass

_Clock in, watch the day run down to zero, and have your biweekly timesheet already filled in._

A personal attendance log: a daily countdown with the week balance under it,
a lunch allowance, tags for time away, and a pay-period timesheet in decimal
hours ready to copy into the official log. Part of the
[work tools monorepo](../../README.md): you sign in with the same account as
Sprint Diary and Tidemark.

- Product spec: [docs/sandglass/concept.md](../../docs/sandglass/concept.md) (section 8 overrides anything earlier)
- Theme ("Forge"): [docs/sandglass/theming.md](../../docs/sandglass/theming.md)

## How it works

| Piece          | Where                                    | Notes                                                                         |
| -------------- | ---------------------------------------- | ----------------------------------------------------------------------------- |
| Domain core    | `src/shared/domain/`                     | Pure TypeScript, shared by Worker and browser; all time arithmetic lives here |
| API            | `src/worker/app.ts`, `routes/`           | Hono under `/api`; every query is scoped by the signed-in user's id           |
| Accounts       | `src/worker/auth.ts`                     | `@workspace/accounts` against the shared identity DB (`ACCOUNTS_DB`)          |
| Data           | `src/worker/db/schema.ts`, `migrations/` | Sandglass's own D1 database (`DB`)                                            |
| Day reads      | `src/worker/days.ts`                     | Loads a date range in fixed queries, fills empty dates, maps rows to domain   |
| Dates, push    | `@workspace/dates`, `@workspace/push`    | Shared with Tidemark (04:00 rollover, IANA zones; VAPID + aes128gcm)          |
| Reminders      | `src/worker/cron/reminders.ts`           | Cron every minute                                                             |
| Client         | `src/client/`                            | React 19, React Router, TanStack Query, Web Awesome 3, Archivo Variable       |
| Service worker | `src/client/sw/sw.ts` → `/sw.js`         | Standalone script, no imports                                                 |

Rules the domain enforces (tests in `test/unit/domain-*.test.ts`):

- A work day is the local date of its first clock-in; the day rolls over at 04:00 in the punch's IANA zone. Durations come from instants, so DST never adds or removes an hour.
- Credited = segments + allowance-covered absence (+ override credit). Remaining, overtime, lost (per tag), shortfall (once closed) and balance derive from it.
- Lunch: 30 minutes, Mon–Thu, one continuous use; it covers absence and is never a bonus.
- A segment open at rollover or longer than 14 h needs review and counts only up to the moment the countdown hit zero.
- PTO and sick credit the day's target; holidays have target 0. Override credit is never exported: those days are blank on the timesheet.
- Pay periods derive from kind, anchor and payday offset (default: 14 days from Mon 23 Nov 2026, paid end + 4 days).

## File ownership

Sandglass is built by four feature slices working in parallel in one tree.
Each slice edits only its own files; the foundation files are shared and
nobody edits them (ask for a change instead). New files a slice creates
belong to it, under its own folders.

| Slice               | Owns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `now`               | `src/worker/routes/now.ts`, `src/shared/api/now.ts`, `src/shared/schemas/now.ts`, `src/client/pages/NowPage.tsx`, `src/client/features/now/**`, `src/client/styles/now.css`, `scripts/icons/now.json`, `test/api/now*.test.ts`, `test/unit/now*.test.ts`, `e2e/now*.spec.ts`                                                                                                                                                                                                                                                                                                                                                                            |
| `timesheet_history` | `src/worker/routes/days.ts`, `src/worker/routes/timesheet.ts`, `src/shared/api/timesheet.ts`, `src/shared/schemas/timesheet.ts`, `src/client/pages/{TimesheetPage,HistoryPage,DayPage}.tsx`, `src/client/features/timesheet/**`, `src/client/styles/timesheet.css`, `scripts/icons/timesheet.json`, tests named `timesheet*`/`history*`/`days*`                                                                                                                                                                                                                                                                                                         |
| `stats_tags`        | `src/worker/routes/stats.ts`, `src/worker/routes/tags.ts`, `src/shared/api/stats.ts`, `src/shared/schemas/stats.ts`, `src/shared/stats/**`, `src/client/pages/{StatsPage,TagsPage}.tsx`, `src/client/features/stats/**`, `src/client/styles/stats.css`, `scripts/icons/stats.json`, tests named `stats*`/`tags*`                                                                                                                                                                                                                                                                                                                                        |
| `settings_pwa`      | `src/worker/routes/settings.ts`, `src/worker/routes/push.ts`, `src/worker/cron/**`, `src/worker/push/**`, `src/shared/api/settings.ts`, `src/shared/schemas/settings.ts`, `src/shared/reminders/**`, `src/client/pages/{SettingsPage,WelcomePage}.tsx`, `src/client/features/settings/**` (incl. `ShellBanners.tsx`), `src/client/sw/sw.ts`, `src/client/styles/settings.css`, `public/manifest.webmanifest`, `public/theme-init.js`, `public/*.png`, `public/*.svg`, `scripts/icons/settings.json`, tests named `settings*`/`push*`/`reminders*`/`onboarding*`                                                                                         |
| foundation (frozen) | everything else: `src/shared/domain/**`, `src/shared/api/{common,convert,index}.ts`, `src/shared/schemas/{common,index}.ts`, `src/worker/{app,index,env,auth,middleware,context,days,settings}.ts`, `src/worker/db/**`, `src/worker/lib/**`, `src/worker/routes/{config,me}.ts`, `migrations/**`, `src/client/{main,router,paths,wa-components,wa-setup}.ts(x)`, `src/client/components/**`, `src/client/hooks/**`, `src/client/lib/**`, `src/client/pages/{AuthPages,LandingPage,NotFoundPage}.tsx`, `src/client/styles/{app,sandglass-theme}.css`, `scripts/icons/shell.json`, `scripts/copy-icons.mjs`, configs, `test/helpers.ts`, `e2e/helpers.ts` |

Conventions every slice follows:

- **Arithmetic** only through `src/shared/domain` (import from the barrel). The browser recomputes live with `liveTotals(dto, settings, now)` from `src/client/lib/live.ts` and `useClock()`.
- **Reads** of days go through `loadDays` / `loadDay` / `toWorkDayDto` / `ensureWorkDay` in `src/worker/days.ts`; settings through `userContext(c)` (`src/worker/context.ts`).
- **Routes** are already mounted in `app.ts` (`/now`, `/punch`, `/days`, `/timesheet`, `/stats`, `/tags`, `/settings`, `/allowances`, `/push`, `/data`); add endpoints to your router file. Every handler is behind `requireUser` and scopes every query by `c.var.user.id`. Validate bodies with zod schemas from your `src/shared/schemas/<slice>.ts` via `parseBody` / `parseValue`; throw `badRequest` / `HttpError` from `@workspace/accounts/server`.
- **Client data** goes through TanStack Query hooks in `src/client/features/<slice>/queries.ts`, using the keys in `src/client/lib/queries.ts` (`keys.now`, `keys.days`, `keys.day`, `keys.timesheet`, `keys.stats`, `keys.tags`, `keys.devices`); after any write that changes day data call `invalidateDayData(qc)`.
- **UI** is Web Awesome on the Forge tokens: `--wa-*` and `--sg-*` only, no hex in feature CSS, classes prefixed `sg-<slice>-`. Components not registered in `wa-components.ts` are imported at the top of the slice's own file. Icons go in `scripts/icons/<slice>.json`, then `pnpm run icons`.
- **Migrations**: the schema covers the whole model. If a slice really needs a column, it adds a new numbered migration file and tells the foundation; it never edits `0000_init.sql`.

## Local development

From the repo root run `pnpm install`, then:

```bash
cd apps/sandglass
cp .dev.vars.example .dev.vars        # fill in the values it describes
node scripts/generate-vapid-jwk.mjs   # paste as VAPID_PRIVATE_JWK in .dev.vars
pnpm db:migrate:local                 # Sandglass's DB and the shared identity DB
pnpm dev                              # http://localhost:5175
```

```bash
pnpm test        # domain unit tests + API tests in workerd with local D1
pnpm run e2e     # Playwright end-to-end tests against the real dev server
pnpm run typecheck
```

## Deploying

Not deployed yet. Before the first deploy: create the database with
`wrangler d1 create sandglass` and put its id in `wrangler.jsonc` (the
committed id is a placeholder), then add Sandglass to the deploy matrix in
`.github/workflows/ci.yml` with
`secrets: BETTER_AUTH_SECRET=random32 VAPID_PRIVATE_JWK=vapid-jwk RESEND_API_KEY=manual`.
