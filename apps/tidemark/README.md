# Tidemark

_A quiet moment at each end of the working day._

Tidemark is a private work journal with a simple shape: a short look back and
one intention each morning and evening, plus a wider review every week and
month. You choose which of these are part of your routine; the others stay a
quiet link away and are never pushed at you. Gentle browser notifications
nudge you about your routine at the times you choose, and an
optional AI coach (on your own Anthropic key) adds a margin note: a pattern it
noticed, one good question, a small experiment to try, or a suggestion to
talk something through with your manager.

Part of Desk Drawer ([the monorepo](../../README.md)): you sign in once, with
your Desk Drawer account, on `accounts.deskdrawer.work`, and are signed in to
every Desk Drawer app in that browser.

- Product spec: [docs/tidemark/concept.md](../../docs/tidemark/concept.md)
- AI coaching design (prompts, schemas, safety): [docs/tidemark/ai-coaching.md](../../docs/tidemark/ai-coaching.md)
- Design system (Web Awesome theme): [docs/tidemark/design-system.md](../../docs/tidemark/design-system.md)

## How it works

| Piece          | Where                                              | Notes                                                                            |
| -------------- | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| API            | `src/worker/app.ts`, `routes/`                     | Hono under `/api`; every query is scoped by the signed-in user's id              |
| Accounts       | `src/worker/app.ts`, `middleware.ts`               | `@workspace/accounts/app`: the `ACCOUNTS` service binding to the accounts Worker |
| Data           | `src/worker/db/schema.ts`, `migrations/`           | Tidemark's own D1 database (`DB`)                                                |
| Dates          | `src/shared/dates.ts`, `periods.ts`                | Local dates in the user's IANA zone, day rolls over at 04:00                     |
| Nudges         | `src/worker/nudges/plan.ts` (pure), `scheduler.ts` | Cron every 5 min; quiet hours, one follow-up, goes quiet if you do               |
| Web Push       | `src/worker/push/`                                 | VAPID (RFC 8292) + aes128gcm (RFC 8291) on WebCrypto, no dependencies            |
| Coach          | `src/worker/coach/`                                | Provider-neutral `CoachModel` interface; Anthropic adapter on the official SDK   |
| Client         | `src/client/`                                      | React 19, React Router, TanStack Query, Web Awesome 3                            |
| Service worker | `src/client/sw/sw.ts` → `/sw.js`                   | Shows nudges, focuses or opens the right page on click                           |

### The AI coach

- **Off until you add your own Anthropic API key** in Settings. The key is
  validated with a tiny call, then stored encrypted (AES-256-GCM, a random IV
  per record, your user id bound in as additional authenticated data so a
  ciphertext can't be moved to another account). It is decrypted only in
  memory for the duration of one request and never returned to the browser.
- **Tiers, not models:** _Thorough_ (default) uses Claude Opus 5.5 for
  everything; _Balanced_ mixes Haiku 5.5 / Sonnet 5.5 / Opus 5.5 as the design
  doc proposes; _Light_ uses Haiku 5.5. The map lives in
  `src/worker/coach/models.ts`.
- **When it runs:** after you save a morning or evening entry, and when you
  open a weekly or monthly review (each switchable). Nothing is generated in
  the background, so you never pay for text nobody reads. A reflection you've
  taken out of your routine is coached the same way when you do write it, and
  the coach is told it's optional, so it never reads its absence as a gap.
- **Guard rails:** structured outputs validated and normalised server-side,
  a monthly spend ceiling, per-user rate limits, a safety level on every
  output (at "crisis" the app shows its own support card instead of
  coaching), "What was sent" on every note, per-entry "keep from the coach",
  editable memory, and delete controls. Coaching never blocks saving.
- **Not tied to Anthropic:** routes and the coach service talk to the
  `CoachModel` interface (`provider.ts`); `anthropic.ts` is the only file that
  knows about the SDK. Prompts are plain system + user text and JSON schemas.

> The crisis support card's copy (`src/client/components/coach.tsx`) should be
> reviewed by someone qualified before the coach is promoted widely.

## Local development

From the repo root run `pnpm install`, then:

```bash
cd apps/tidemark
cp .dev.vars.example .dev.vars    # fill in the values it describes
node scripts/generate-vapid-jwk.mjs   # paste as VAPID_PRIVATE_JWK in .dev.vars
pnpm db:migrate:local             # Tidemark's DB
pnpm dev                          # http://localhost:5174
```

`pnpm dev` runs a fake accounts service beside the app: **Sign in** opens a
plain form at `/api/auth/dev-login` that signs in by email alone, with no
email sent. To use the real login pages instead, run the accounts Worker
(`pnpm --filter accounts dev`, port 5176) and start Tidemark with
`pnpm dev:suite`; `ACCOUNTS_URL` in `.dev.vars` points at it.

Push notifications need a secure context: `localhost` counts.

```bash
pnpm test        # unit + API tests in workerd with local D1 (fake AI model)
pnpm run e2e     # Playwright end-to-end tests against the real dev server
pnpm run typecheck
```

## Deploying

CI deploys `main` (see the root README). One-time setup:

- The `tidemark` D1 database exists; its id is in `wrangler.jsonc`.
- The `accounts` Worker is deployed first: the `ACCOUNTS` service binding
  (entrypoint `AccountsService`) must resolve.
- The custom domain `tidemark.deskdrawer.work` is declared under
  `routes`; the CI token needs **Zone → DNS → Edit** for it.
- Generated secrets (`COACH_KEY_ENCRYPTION_KEY`, `VAPID_PRIVATE_JWK`) are
  created by CI on first deploy.
- After the cutover, delete the secrets Tidemark no longer uses (CI never
  removes secrets): `pnpm exec wrangler secret delete BETTER_AUTH_SECRET`,
  then the same for `RESEND_API_KEY` and `TURNSTILE_SECRET_KEY` if set.

**Rotating `COACH_KEY_ENCRYPTION_KEY`** makes every stored Anthropic key
undecryptable (users would re-enter theirs); records carry a key version so a
proper rotation (decrypt with the old key, re-encrypt with the new) can be
added when needed. **Rotating `VAPID_PRIVATE_JWK`** invalidates every push
subscription; devices re-subscribe when the user turns nudges on again.

## Configuration

| Name                       | Where              | Purpose                                    |
| -------------------------- | ------------------ | ------------------------------------------ |
| `COACH_KEY_ENCRYPTION_KEY` | secret (generated) | AES-256 key wrapping users' Anthropic keys |
| `VAPID_PRIVATE_JWK`        | secret (generated) | Web Push signing key (P-256 JWK)           |
| `APP_ORIGIN`               | var                | Tidemark's public origin                   |
| `ACCOUNTS_URL`             | var                | The login origin (accounts Worker)         |
| `ACCOUNTS`                 | service binding    | The accounts Worker's `AccountsService`    |

Sign-in email, Turnstile, the auth rate limit and `ALLOWED_EMAIL_DOMAINS` are
the accounts Worker's configuration now (`apps/accounts`).

Icons are [Font Awesome Free](https://fontawesome.com/license/free) (CC BY 4.0),
self-hosted under `public/icons/fa`.
