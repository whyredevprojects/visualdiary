# Sandglass

_Clock in, see how much day you have to work with, and have your biweekly timesheet already filled in._

A personal attendance log: your hours in hand for the day with the week balance under it,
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

## Features and where they live

| Feature                      | Worker                                         | Shared (pure, unit-tested)                                  | Client                                                         |
| ---------------------------- | ---------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| Now: countdown and punches   | `routes/now.ts` (`/now`, `/punch`)             | `shared/now/` (hero model, optimistic queue, timeline)      | `pages/NowPage.tsx`, `features/now/` (outbox, tag sheet)       |
| Timesheet, history, day edit | `routes/days.ts`, `routes/timesheet.ts`        | `shared/export/` (sheet, copy hours, TSV/CSV)               | `pages/{Timesheet,History,Day}Page.tsx`, `features/timesheet/` |
| Stats and tags               | `routes/stats.ts`, `routes/tags.ts`            | `shared/stats/` (ranges, aggregates, chart geometry, icons) | `pages/{Stats,Tags}Page.tsx`, `features/stats/`                |
| Settings, onboarding, data   | `routes/settings.ts`, `data/export.ts`         | `shared/settings/`                                          | `pages/{Settings,Welcome}Page.tsx`, `features/settings/`       |
| Reminders and Web Push       | `cron/reminders.ts`, `push/`, `routes/push.ts` | `shared/reminders/planner.ts`                               | `features/settings/push.ts`, `sw/sw.ts`                        |

Punches are idempotent (a client id per punch, `punch_log`) and undoable for
30 seconds; the browser queues them in a localStorage outbox while offline
and replays them with the same id. Every write to day data (`/punch`, `/now`,
`/days`) recomputes the user's next reminder through the
`refreshRemindersAfterWrite` middleware.

A forgotten clock-out is never closed silently: the day needs review
(`/now` lists it, with one-tap answers). If the user clocks in on a later day
first, the open segment is closed at the moment the countdown hit zero and
flagged `segments.needs_review` until the user confirms or changes the end.

Deep links: `/now?do=clock_in|lunch|step_out|back|done` (manifest shortcuts,
notification buttons, iOS Shortcuts) run once, if the current state allows.

Conventions:

- **Arithmetic** only through `src/shared/domain` (import from the barrel). The browser recomputes live with `liveTotals(dto, settings, now)` from `src/client/lib/live.ts` and `useClock()`.
- **Reads** of days go through `loadDays` / `loadDay` / `toWorkDayDto` / `ensureWorkDay` in `src/worker/days.ts`; settings through `userContext(c)` (`src/worker/context.ts`).
- **Routes**: every handler is behind `requireUser` and scopes every query by `c.var.user.id`. Bodies are validated with the zod schemas in `src/shared/schemas/` via `parseBody` / `parseValue`.
- **Client data** goes through TanStack Query hooks in `src/client/features/<feature>/queries.ts`, using the keys in `src/client/lib/queries.ts`; after any write that changes day data call `invalidateDayData(qc)`.
- **UI** is Web Awesome on the Forge tokens: `--wa-*` and `--sg-*` only, no hex in feature CSS, classes prefixed `sg-<feature>-`. Icons go in `scripts/icons/<feature>.json`, then `pnpm run icons`.
- **Migrations** are additive and numbered (`pnpm db:generate` after changing `src/worker/db/schema.ts`).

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

CI deploys `main` (see the root README); until Sandglass's database exists
its deploy job is skipped with a notice. One-time setup:

- Create the database: `pnpm exec wrangler d1 create sandglass`, and replace
  the all-zero `database_id` in `wrangler.jsonc` with the id it prints.
- `ACCOUNTS_DB` points at the shared identity database (`visualdiary`).
- The custom domain `sandglass.yehudardevelopment.com` is declared under
  `routes`; the CI token needs **Zone → DNS → Edit** for it.
- Generated secrets (`BETTER_AUTH_SECRET`, `VAPID_PRIVATE_JWK`) are created by
  CI on first deploy (`scripts/ensure-secrets.ts` at the repo root).
- Set `RESEND_API_KEY` by hand (the same key as Sprint Diary):
  `pnpm exec wrangler secret put RESEND_API_KEY`.
- Optional: Turnstile. Add the Sandglass hostname to the widget, put its site
  key in `TURNSTILE_SITE_KEY` and `wrangler secret put TURNSTILE_SECRET_KEY`.

**Rotating `VAPID_PRIVATE_JWK`** invalidates every push subscription; devices
re-subscribe when the user turns reminders on again.

## Configuration

| Name                    | Where              | Purpose                                     |
| ----------------------- | ------------------ | ------------------------------------------- |
| `BETTER_AUTH_SECRET`    | secret (generated) | Signs Sandglass's session cookies           |
| `VAPID_PRIVATE_JWK`     | secret (generated) | Web Push signing key (P-256 JWK)            |
| `RESEND_API_KEY`        | secret (manual)    | Sends sign-in emails (link + code)          |
| `BETTER_AUTH_URL`       | var                | Public origin                               |
| `EMAIL_FROM`            | var                | Sender on a Resend-verified domain          |
| `TURNSTILE_SITE_KEY`    | var                | Bot check on sign-in emails (optional)      |
| `ALLOWED_EMAIL_DOMAINS` | var                | Restrict sign-up by email domain (optional) |

Icons are [Font Awesome Free](https://fontawesome.com/license/free) (CC BY 4.0),
self-hosted under `public/icons/fa`.
