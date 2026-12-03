# Planning Poker

Real-time planning poker for estimating stories as a team. Create a room, share
its six-character code or link, vote, reveal, and keep a history of past rounds.

Part of the [work tools monorepo](../../README.md). Two ways in:

- **Quick rooms** (`/room/:code`): no sign-in, no database. Anyone with a room
  link can join, exactly as before.
- **Teams**: sign in with your Desk Drawer account (one account and one sign-in
  for every app, on the central login page at `accounts.deskdrawer.work`;
  see `docs/accounts/central-login-plan.md`), create a team, share its one
  reusable invite link (`/join/:token`), and run any number of named sessions
  (`/team/:teamId/session/:sessionId`). Sessions are members-only and can be
  closed (everyone is disconnected) and reopened.

## How it works

| Piece     | Where                              | Notes                                                                       |
| --------- | ---------------------------------- | --------------------------------------------------------------------------- |
| Client    | `src/app/`                         | Angular 22 (standalone components, signals, zoneless), Web Awesome 3        |
| Room sync | `src/app/services/room.service.ts` | Yjs document + awareness over a y-partyserver WebSocket                     |
| Accounts  | `src/app/auth/`                    | `AuthService`, account menu, route guard, old sign-in path redirects        |
| Teams     | `src/app/teams/`                   | Teams list, team page, `/join/:token`, team session room                    |
| Worker    | `party/worker.ts`                  | Routes `/api/*` to the Hono app and `/parties/*` through the WebSocket gate |
| Gate      | `party/gate.ts`                    | Who may open which room (see below), before any Durable Object is reached   |
| API       | `party/api/`                       | Account routes (`@workspace/accounts/app`), teams, invites, team sessions   |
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
- `t-{sessionId}` (a lowercase UUID): a team session. Needs a same-origin
  upgrade (else 403: every `*.deskdrawer.work` app shares the session cookie,
  so this is what keeps a sibling app's page out), a live session according to
  the accounts service (`env.ACCOUNTS.getSession` with the request's cookies;
  else 401, or 503 when the service can't be asked), membership in the
  session's team (else 404) and an open session (else 403 `session_closed`).
  Quick rooms never ask the accounts service.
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

- **Signing in** happens on the central login page. **Sign in for teams** and
  the signed-in pages (`/team/…`, `/join/…`) go to `/api/auth/login?next=…`,
  which redirects there and comes back to `next` afterwards. The session
  cookie is shared by every Desk Drawer app, so someone signed in elsewhere is
  signed in here without doing anything, and signing out here signs out of
  them all. Opening the app or a quick room never sends anyone to log in. The
  old `/sign-in?next=…` and `/auth/confirm#token=…` (links emailed before the
  move) only forward to the login and confirm pages. When a different account
  signs in than last time in this browser, the previous person's quick-room
  name, observer choice and peer id are cleared.
- **Home**: signed in, "Your teams" (and creating one) above the quick room;
  signed out, the quick room and "Sign in for teams". The account menu changes
  the account's name (what teammates see in sessions) and signs out.
- **Team page**: sessions (start, join, close, reopen), the invite link (every
  member can see and copy it; the owner can replace it with a new one, which
  stops the old link working), members (owner: make owner, remove), leave, and
  for the owner rename and delete.
- **Join page** (`/join/:token`): previews the team; only **Join team** joins.
- **Team session room**: the quick room's UI (`room/room-view.ts`) with the
  account's name, no name prompt. On close code `4410` it shows "This session
  was closed" (with **Reopen**), on `4403` that you left the team. A refused
  upgrade (closed, removed) only shows up as failed reconnects, so after two
  of those the page asks the API why.

### Data

Planning Poker's own D1 database holds `teams`, `team_members` (role `owner`
or `member`), `team_invites` (one per team; the token is stored as is, since the
link is shown to every member, and regenerating it makes the old one stop
working) and
`team_sessions` (open while `closed_at` is null). Users belong to the central
accounts service and are referenced by id only; names come from it
(`env.ACCOUNTS.getUsers`, in batches of 100). Members' email addresses are not
shown.

## Development

From the repo root run `pnpm install` once, then in this directory:

```bash
pnpm run dev        # ng serve (:4200) + wrangler dev (:8787) with a fake accounts service
pnpm run dev:suite  # the same with the real accounts dev server (pnpm --filter accounts dev)
pnpm test           # Angular unit tests + Durable Object tests + Worker API tests
pnpm run typecheck
pnpm run preview    # production build served by wrangler dev on :8787
```

`pnpm run dev` first creates `.dev.vars` from `.dev.vars.example` if it's
missing (or adds `APP_ORIGIN` and `ACCOUNTS_URL` to an older one), and applies
the D1 migrations locally. Open http://localhost:4200: the Angular dev server
proxies `/api` and `/parties` to `wrangler dev` (`proxy.conf.json`), so the
session cookie and the room WebSocket are same-origin, as in production.

Solo (`pnpm run dev`): `wrangler dev` also runs the fake accounts service
(`-c node_modules/@workspace/accounts/testing/wrangler.fake.jsonc`), and
signing in is a plain form at `/api/auth/dev-login` that takes any email
address. Its users and sessions live in memory until `wrangler dev` restarts.

Suite (`pnpm run dev:suite`): run `pnpm --filter accounts dev` (port 5176)
first. `ACCOUNTS` then binds the real accounts dev server through the local
dev registry (`CLOUDFLARE_DEV_REGISTRY_PATH`, set by the script so wrangler and
the Vite plugin share one), and sign-in goes to its login page; emails print
in its console.

`ng serve` compiles `@workspace/accounts/client/core` from source
(`prebundle.exclude` in `angular.json`; Vite's pre-bundler can't resolve its
extensionless TypeScript imports).

This app keeps its own TypeScript (6.0, which Angular 22 requires). Linting and
formatting use the repo's Biome config: run `pnpm run lint` (or `lint:fix`)
from the repo root.

## Deployment

CI deploys the `planning-poker` Worker to `poker.deskdrawer.work` on
every push to `main` (see the root README): it applies this app's D1
migrations (`pnpm run db:migrate:remote`) and deploys. The Worker has no
secrets: it needs the `accounts` Worker deployed first (its `ACCOUNTS` service
binding), and `APP_ORIGIN` / `ACCOUNTS_URL` in `wrangler.jsonc`. After the
cutover, delete the old `BETTER_AUTH_SECRET` and `RESEND_API_KEY` by hand
(`wrangler secret delete`). `pnpm run deploy` builds and runs `wrangler deploy`
by hand.
