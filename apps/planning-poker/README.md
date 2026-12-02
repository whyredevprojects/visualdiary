# Planning Poker

Real-time planning poker for estimating stories as a team. Create a room, share
its six-character code or link, vote, reveal, and keep a history of past rounds.

Part of the [work tools monorepo](../../README.md). Two ways in:

- **Quick rooms** (`/room/:code`): no sign-in, no database. Anyone with a room
  link can join, exactly as before.
- **Teams**: sign in with the shared Yehudar Development account (see the root
  README's "One account, every product"), create a team, share its one
  reusable invite link (`/join/:token`), and run any number of named sessions
  (`/team/:teamId/session/:sessionId`). Sessions are members-only and can be
  closed (everyone is disconnected) and reopened.

## How it works

| Piece     | Where                              | Notes                                                                       |
| --------- | ---------------------------------- | --------------------------------------------------------------------------- |
| Client    | `src/app/`                         | Angular 22 (standalone components, signals, zoneless), Web Awesome 3        |
| Room sync | `src/app/services/room.service.ts` | Yjs document + awareness over a y-partyserver WebSocket                     |
| Accounts  | `src/app/auth/`                    | Sign-in (link or code), `/auth/confirm`, account menu, route guard          |
| Teams     | `src/app/teams/`                   | Teams list, team page, `/join/:token`, team session room                    |
| Worker    | `party/worker.ts`                  | Routes `/api/*` to the Hono app and `/parties/*` through the WebSocket gate |
| Gate      | `party/gate.ts`                    | Who may open which room (see below), before any Durable Object is reached   |
| API       | `party/api/`                       | Accounts (`@workspace/accounts`), teams, invites, team sessions             |
| Rooms     | `party/server.ts`                  | `PlanningPoker` Durable Object (one per room) storing the Yjs doc           |
| Contract  | `src/app/shared/team-api.ts`       | DTOs, room-name rules and close codes shared by the client and the Worker   |
| Data      | `migrations/`                      | Own D1 (`planning-poker`): teams, members, invites, team sessions           |
| Config    | `wrangler.jsonc`                   | Static assets + Worker; only `/api/*` and `/parties/*` run the Worker       |

More detail for contributors (state model, API, conventions) is in
[CLAUDE.md](CLAUDE.md).

### Rooms and who may open them

Every room is `/parties/planning-poker/{name}`, and the Worker checks the name
before routing:

- `planning-poker-{CODE}` (6 of `A-Z0-9`): a quick room, open to anyone.
- `t-{sessionId}` (a lowercase UUID): a team session. Needs a session cookie of
  a verified account (else 401), membership in the session's team (else 404)
  and an open session (else 403 `session_closed`). Cross-origin upgrades are
  refused (403).
- Anything else: 404. Nobody can invent a room name that skips the checks.

The Worker passes the signed-in user's id to the room in a header it sets
itself (any copy from the client is stripped); the room keeps it on the
connection. Closing a session, deleting a team, or removing (or a member
leaving) closes the affected sockets through Durable Object RPC, which
`/parties/*` doesn't expose. The room also re-checks access in D1 when a team
socket connects, so an upgrade that passed the Worker just before a close or
removal can't slip in after the RPC ran, and it tracks every socket itself
(partyserver's own list is keyed by the client-chosen `_pk` id, which the
Worker replaces with its own on team rooms). Close codes: `4410` session
closed or team deleted, `4403` removed from the team; clients shouldn't
reconnect on these. A quick-room link whose code isn't 6 letters or digits
shows an error instead of a room that never connects.

### The client

- **Signing in** is the same as in the other products: `/sign-in` takes an
  email and sends one email with a link and a 6-digit code (Turnstile when
  configured, via `GET /api/config`). The code signs in on that page; the link
  opens `/auth/confirm`, which strips the token from the address bar and only
  uses it when **Sign in** is pressed. If the link signs in a different account
  than the one this browser asked for, it says so and offers **Sign out**.
  Signed-in pages (`/team/…`, `/join/…`) send anyone else to
  `/sign-in?next=…` and come back afterwards. The better-auth client
  (`@workspace/accounts/client/vanilla`) is a lazy chunk.
- **Home**: signed in, "Your teams" (and creating one) above the quick room;
  signed out, the quick room and "Sign in for teams". The account menu changes
  the account's name (what teammates see in sessions) and signs out.
- **Team page**: sessions (start, join, close, reopen), members (owner: make
  owner, remove), leave, and for the owner rename, delete and the invite link.
  Only the token's hash is stored, so the link can be shown only when it's
  created: the owner's browser keeps the latest one it created
  (`localStorage`, `pp-invite-{teamId}`) and shows it while it's still the
  team's current link; elsewhere the owner creates a new one.
- **Join page** (`/join/:token`): previews the team; only **Join team** joins.
- **Team session room**: the quick room's UI (`room/room-view.ts`) with the
  account's name, no name prompt. On close code `4410` it shows "This session
  was closed" (with **Reopen**), on `4403` that you left the team. A refused
  upgrade (closed, removed) only shows up as failed reconnects, so after two
  of those the page asks the API why.

### Data

Planning Poker's own D1 database holds `teams`, `team_members` (role `owner`
or `member`), `team_invites` (one per team; only the SHA-256 of the token is
stored, so regenerating the link makes the old one stop working) and
`team_sessions` (open while `closed_at` is null). Users live in the shared
identity database (`ACCOUNTS_DB`) and are referenced by id only; member names
are read from there.

## Development

From the repo root run `pnpm install` once, then in this directory:

```bash
pnpm run dev        # ng serve (:4200) + wrangler dev (:8787) together
pnpm test           # Angular unit tests + Durable Object tests + Worker API tests
pnpm run typecheck
pnpm run preview    # production build served by wrangler dev on :8787
```

`pnpm run dev` first creates `.dev.vars` from `.dev.vars.example` (with a fresh
local session secret) if it's missing, and applies the D1 migrations locally
(both databases; the shared identity schema comes from
`apps/sprint-diary/migrations`). Open http://localhost:4200: the Angular dev
server proxies `/api` and `/parties` to `wrangler dev` (`proxy.conf.json`), so
the session cookie and the room WebSocket are same-origin, as in production.
Without `RESEND_API_KEY`, sign-in emails (link and code) are printed in the
`wrangler dev` output. `ng serve` compiles `@workspace/accounts` from source
(`prebundle.exclude` in `angular.json`; Vite's pre-bundler can't resolve its
extensionless TypeScript imports), which is why `better-auth` is also a direct
dependency here.

This app keeps its own TypeScript (6.0, which Angular 22 requires). Linting and
formatting use the repo's Biome config: run `pnpm run lint` (or `lint:fix`)
from the repo root.

## Deployment

CI deploys the `planning-poker` Worker to `poker.yehudardevelopment.com` on
every push to `main` (see the root README): it applies this app's D1
migrations (`pnpm run db:migrate:remote`), creates `BETTER_AUTH_SECRET` if
missing, and deploys. `RESEND_API_KEY` is set by hand (the same value as the
other products'). Turnstile stays off until `TURNSTILE_SECRET_KEY` is set and
`TURNSTILE_SITE_KEY` in `wrangler.jsonc` is filled in. `pnpm run deploy` builds
and runs `wrangler deploy` by hand.
