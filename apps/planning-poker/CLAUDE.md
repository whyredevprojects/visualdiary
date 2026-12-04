# Planning Poker - Claude Code Guide

## Project Overview

Real-time planning poker app built with Angular 22 + PartyServer on Cloudflare Workers (WebSocket) + Yjs (CRDT sync).

## Monorepo

This app lives in `apps/planning-poker` of the work tools pnpm monorepo (see the root
`README.md`). It doesn't use `tsconfig.base.json`. Teams use the central Desk Drawer accounts
service (service binding `ACCOUNTS` to the `accounts` Worker; `@workspace/accounts/app` in the
Worker, `@workspace/accounts/client/core` in the browser) and the app's own D1 database
(binding `DB`, database `planning-poker`). No auth secrets, no identity database, no email.
Quick code rooms need neither.

- Package manager is **pnpm** (workspace root); run `pnpm install` at the repo root, never `npm`.
- It keeps its own TypeScript: 6.0 (Angular 22 supports only `>=6.0 <6.1`; the rest of the repo
  is on TS 7). The Worker (`party/tsconfig.json`) compiles `@workspace/accounts`' TS source with
  it; keep it strict.
- Linting and formatting use the repo's Biome config (`biome.jsonc` at the root); there is no
  per-app lint script. Run `pnpm run lint` / `pnpm run lint:fix` from the root. One override for
  this app turns off `useLiteralKeys`, because the tsconfig's `noPropertyAccessFromIndexSignature`
  requires `obj["key"]` for index-signature types.
- Run the commands below from `apps/planning-poker`, or from the root with
  `pnpm --filter planning-poker run <script>`.

## Key Commands

```bash
pnpm run dev         # .dev.vars + local D1 migrations, then ng serve (:4200, proxies /api and
                     # /parties) + `wrangler dev` (:8787, with the fake accounts service as a
                     # second -c config) concurrently. Open :4200; sign in at /api/auth/dev-login
pnpm run dev:suite   # Same, but ACCOUNTS binds the real accounts dev server (run
                     # `pnpm --filter accounts dev` first; CLOUDFLARE_DEV_REGISTRY_PATH is set)
pnpm run build       # Production build
pnpm test            # Angular unit tests + party/ DO tests (Node) + Worker API tests (workerd)
pnpm run test:worker # Worker API / WebSocket-gate tests only (party/vitest.worker.config.ts)
pnpm run typecheck   # tsc for the app, its specs, party/, its specs and the worker tests
pnpm run preview     # Production build served by `wrangler dev` on :8787 (app + Worker)
pnpm run deploy      # Build + `wrangler deploy` (normally done by CI, see below)
pnpm run db:migrate:local  # Apply the D1 migrations locally
```

## Deployment

The monorepo's GitHub Actions workflow (`.github/workflows/ci.yml`) deploys this Worker on
every push to `main`, after typecheck, lint, tests and build pass for the whole repo
(`deploy` job, matrix entry `planning-poker`): it applies `migrations/` to the remote `DB`,
then deploys to `poker.deskdrawer.work`. The Worker has no secrets; the `accounts` Worker must
be deployed for its `ACCOUNTS` binding. Migrations must stay additive (the old Worker keeps
running during a deploy). One exception, made once: `0004_team_admins.sql` rebuilds
`team_members` to add `'admin'` to the `role` CHECK (the owner accepted a brief failure during
that deploy because nobody used the app yet). Don't take it as precedent.

## Architecture

- **Frontend**: Angular 22, standalone components, signals, zoneless change detection
- **Real-time**: PartyServer/Durable Objects (WebSocket) + Yjs (conflict-free data sync)
- **Persistence**: localStorage for user name (`pp-name`), Yjs snapshot in each room's Durable
  Object storage
- **Accounts and teams**: Hono app under `/api` (`party/api/`) with `appAuthRoutes()` at
  `/api/auth/*` (session, sign-out, update-user, login redirect, dev-login with the fake) and
  `requireUser` (RPC `getSession`, relays renewed cookies) on the team routes; teams, invites
  and team sessions in D1 via plain prepared statements (`party/api/store.ts`); names via
  `env.ACCOUNTS.getUsers` (`party/api/users.ts`, batches of 100; members' emails aren't
  available). GET routes must stay free of side effects (sibling apps share the cookie)
- **WebSocket gate** (`party/gate.ts`): runs before `routePartykitRequest`. Quick rooms
  (`planning-poker-{CODE}`) pass without asking the accounts service; team rooms
  (`t-{sessionId}`) need a same-origin upgrade, a session (`sessionFor(env.ACCOUNTS, request)`;
  503 when the service fails), team membership and an open session; room lobbies
  (`room-lobby/r-{roomId}`) need the same plus an existing, unarchived room in the user's team;
  any other name is 404.
  The Worker sets `x-pp-user-id` and, for lobbies, `x-pp-user-name` (client copies stripped) and the DO keeps it in connection state (`ppUserId`). The gate also replaces
  `_pk` (partyserver's connection id) on team rooms with its own random id
- **Socket closing**: the DO's RPC methods `disconnect(userId | null, code, reason)` and
  `participantCount()` are called by the Worker (`party/api/rooms.ts`, retried) after the D1
  change; partyserver's fetch never routes to them. They iterate the DO's own `sockets` set, not
  `getConnections()` (an id-keyed map where a reused `_pk` hides a socket). The DO's `onConnect`
  re-checks team-room access in D1 (`roomAccess`) after registering the socket, closing the race
  between the gate's check and a close/removal whose RPC already ran
- **Team rooms and the lobby**: every team session belongs to a room (`team_rooms`; each team
  gets a "General" room); at most one live session per room (partial unique index
  `team_sessions_one_live`, so Start is a conditional insert). Each room has a hibernating
  `RoomLobby` DO (`party/lobby.ts`) that broadcasts one full `LobbyState` (live session,
  presence, last ended). It holds no state of its own: the Worker calls `refresh()` (no payload)
  after each D1 write and the lobby re-reads D1 (`lobbyAccess`). When the last person leaves a
  room with a live session, an alarm ends it after 30 minutes (`endSessionIfLive`). The room
  page (`/team/:teamId/room/:roomId`) swaps lobby ↔ session on that state, with a 30 s REST poll
  as fallback. Spec and rationale: `docs/planning-poker/rooms-ux.md` (repo root)
- **Concurrent writes**: role-sensitive deletes are conditional in one statement
  (`removeMember` only deletes plain members, `deleteTeam` needs the caller to still be owner
  and, for the last member leaving, the only member; invite accept inserts only while the
  invite still exists), so a concurrent transfer/accept can't leave a team without an owner

## Key Files

| File                                   | Purpose                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/app/app.routes.ts`                | Routes, all lazy; `/team/…` and `/join/…` use `signedInGuard` (itself lazy)                |
| `src/app/shared/team-api.ts`           | `/api` contract: DTOs, channel-name patterns, close codes, limits (client + Worker)        |
| `src/app/shared/lobby-protocol.ts`     | Room lobby socket protocol: `LobbyState` and `parseLobbyState` (client + `RoomLobby`)      |
| `src/app/landing/landing.ts`           | Home screen: quick room; "Your teams" (signed in) or "Sign in for teams"                   |
| `src/app/room/room.ts`                 | Quick room: name prompt for direct link visitors, then `RoomViewComponent`                 |
| `src/app/room/room-view.ts`            | The room UI (header, voting, confidence check, history, confetti), shared by both rooms    |
| `src/app/services/room.service.ts`     | Core state: Yjs doc, y-partyserver provider, signals; `connectTo(roomName)`, `ended`       |
| `src/app/auth/`                        | `AuthService`, account menu, guards (`signedInGuard`, `/sign-in` + `/auth/confirm` stubs)  |
| `src/app/services/team-api.service.ts` | Typed `fetch` client for `/api` (`ApiError`; 401 marks the user signed out)                |
| `src/app/teams/`                       | Teams panel (landing), team page, join page, session view (`team-session-view.ts`)         |
| `src/app/shared/web-awesome-teams.ts`  | Web Awesome elements only the account/team pages use (lazy, like `room/web-awesome.ts`)    |
| `party/worker.ts`                      | Worker entry: `/api/*` → Hono app, `/parties/*` → gate → Durable Object                    |
| `party/gate.ts`                        | WebSocket gate for rooms (auth, membership, open session, room-name format)                |
| `party/api/`                           | `app.ts` (Hono), `teams.ts` (routes), `store.ts` (D1 SQL), `rooms.ts` (DO RPC), `users.ts` |
| `party/server.ts`                      | `PlanningPoker` Durable Object (`YServer` from y-partyserver)                              |
| `party/lobby.ts`                       | `RoomLobby` Durable Object: a team room's lobby (presence, live session, 30-min auto-end)  |
| `src/app/services/lobby.service.ts`    | Client for a room lobby socket (partysocket); provided by the room page                    |
| `src/app/teams/team-room-page.ts`      | Room page: lobby, joining transition, session view, history; old session links redirect    |
| `party/worker-tests/`                  | API + gate tests in workerd, local D1, fake accounts service (`env.ACCOUNTS.devSignIn`)    |
| `migrations/`                          | Planning Poker's own D1 schema (teams, members, invites, rooms, sessions)                  |
| `wrangler.jsonc`                       | Static assets + Worker (`/api/*`, `/parties/*`), D1, `ACCOUNTS` binding, vars              |
| `proxy.conf.json`                      | `ng serve` proxy: `/api` and `/parties` → `wrangler dev` (:8787)                           |
| `src/environments/`                    | Party host: the page's own host (`location.host`) in dev and prod                          |

## Room Code Format

6-character alphanumeric (A-Z, 0-9), uppercase. Room name: `planning-poker-{code}` (party `planning-poker`).
Codes from links and the join box go through `normaliseRoomCode` (trim, uppercase, validate): the
Worker refuses any other room name, so an invalid code shows an error instead of connecting.
Team session channels are `t-{sessionId}` (lowercase UUID, `sessionChannelName`); room lobbies are
`r-{roomId}` in party `room-lobby` (`lobbyChannelName`); see `team-api.ts`.

## Team API

All under `/api`, JSON, errors as `{ error: { code, message, fields? } }`. Every team endpoint
needs a signed-in user (401); a team or session the caller isn't in is 404 (never 403), owner-only
actions are 403 for members; writes are same-origin only. Types are in
`src/app/shared/team-api.ts`.

- `GET /me`, `/auth/*` (`appAuthRoutes()`: `session`, `sign-out`, `update-user`, `login`,
  `confirm`, `dev-login`)
- `GET /teams`, `POST /teams {name}` → 201 `{team, invite}`
- `GET /teams/:id` (includes the current invite link, `InviteDto | null`, for every member),
  `PATCH /teams/:id {name}` (owner), `DELETE /teams/:id` (owner)
- `POST /teams/:id/invite` (owner, regenerate) → 201 `InviteDto`; `DELETE /teams/:id/invite`
- `POST /teams/:id/leave`; `DELETE /teams/:id/members/:userId` (owner);
  `POST /teams/:id/members/:userId/make-owner` (owner)
- `GET /teams/:id` also returns `rooms` and `archivedRooms` (`TeamRoomDto`, with live session
  and lobby `present` count)
- `POST /teams/:id/rooms {name}` → 201 (any member; 409 `name_taken` | `room_limit`);
  `GET /teams/:id/rooms/:roomId` (room + first history page); `PATCH …/rooms/:roomId`
  `{name}` (any member) / `{archived}` (owner); `DELETE …/rooms/:roomId` (owner)
- `GET …/rooms/:roomId/sessions?before=` (paged history); `POST …/rooms/:roomId/sessions
  {name?}` → 201 started, or 200 with the already-live session
- `GET /teams/:id/sessions/:sid` (with `room`); `POST /teams/:id/sessions/:sid/close`,
  `…/reopen` (any member; reopen 409 `room_busy` | `room_archived`). The old
  `POST /teams/:id/sessions` answers 410 `gone`
- `POST /invites/preview {token}`, `POST /invites/accept {token}` (joining is never a GET)

## Accounts in the client

- `AuthService.user` / `status` (`unknown` → `signed-in` | `signed-out`); `ready()` checks the
  session once (`fetchSession()` → `/api/auth/session`). `signIn(next?)` is `goToLogin` (the
  central login page via `/api/auth/login`). The app must never send anyone to log in on boot:
  only the team-route guard, the Sign in buttons and a 401 on a team page do. Components use
  `AuthService`; it reaches `@workspace/accounts/client/core` through the `ACCOUNTS_CLIENT`
  token, which tests replace with `createFakeAccounts()` (`src/testing/fake-auth.ts`).
- On each session check, `noteSignedInUser(id)` says whether another account was signed in
  here before; if so `auth/local-data.ts` clears `pp-name`, `pp-observer`, `pp-peer-id` and
  the `pp-check-seen-*` entries. Add any new per-person local data there.
- Team sessions: `RoomService.connectTo("t-{id}", accountName)`. Close codes 4410/4403/4401 set
  `ended` and stop the provider's reconnects; other closes count in `failedAttempts`, which
  the session view reports (`trouble`) so the room page can ask the API what happened.

## State Management

All room state lives in `RoomService` via Yjs maps:

- `session` map: `phase` (`voting` | `revealed`), `storyName`, `hostId`
- `votes` map: `peerId → vote value`
- `history` array: past rounds

Yjs awareness tracks connected players with name + peerId.

## Anonymity

Confidence-check answers only need to be hidden in the UI (no names, counts or other tells
until the round ends). The `confidence` Yjs map is synced to every client, so devtools can see
it; that's fine. We don't need real anonymity, so keep it simple and don't route answers through
the server to hide them.

## Coding Conventions

- Angular standalone components with inline templates and styles
- Signals for reactive state (`signal()`, `computed()`)
- `@if` / `@for` control flow syntax (Angular 17+), not `*ngIf` / `*ngFor`
- Components set `changeDetection: ChangeDetectionStrategy.Eager` (added by the Angular 22
  migration to keep the pre-22 default; Angular 22 defaults to OnPush)
- Web Awesome elements are registered by side-effect imports: ones the landing page uses in
  `src/main.ts`, room-only ones in `src/app/room/web-awesome.ts` (loaded by the room routes),
  account/team ones in `src/app/shared/web-awesome-teams.ts` (loaded by those routes), so
  the initial bundle stays under the 550 kB budget. The initial bundle is close to it (about
  539 kB): keep new code in lazy routes, and keep `AuthService` out of `main`. Angular core lives in
  `main`, so a lazy route that uses a core API nothing else uses grows `main` too
  (`afterNextRender` + `viewChild`/`ElementRef` cost ~10 kB; the room page avoids them) (the route
  guards are dynamic imports for that reason). Most of the initial Web
  Awesome code is `<wa-icon>` (its built-in system icon set and animation styles), which `wa-button` and
  `wa-input` import too, so it can't be moved out of the initial bundle
- Icons are self-hosted: `scripts/copy-icons.mjs` (run by `build`, `start`, `dev`) copies every
  `<wa-icon name="…">` used under `src/` from `@fortawesome/fontawesome-free` (solid, or regular
  with `variant="regular"`) into `public/icons/fa/<variant>` (git-ignored), and `main.ts` calls `setIconPath("/icons/fa")`.
  An icon must have a static `name`, and a name that isn't in Font Awesome Free fails the build
- Web Awesome (`^3.x`) uses the short size values (`size="s"`, `"m"`, `"l"`); `small` / `medium` /
  `large` are deprecated and log a console warning
- Web Awesome's global CSS is listed file by file in `angular.json` (`styles`): the parts of
  `webawesome.css` (layers, native, utilities, default theme) minus `utilities/prose.css`, which
  the app doesn't use and whose nested `& * + …` selectors the critical-CSS inliner can't parse
  (build warning). When upgrading Web Awesome, check `dist/styles/utilities.css` for new files
- Biome (repo config): double quotes, `lineWidth: 100`; type-only imports use `import type`
- Inject dependencies with `inject()`, not constructor parameters: Biome's `useImportType` would
  turn a constructor-only DI import into `import type`, which Angular rejects (NG2003)
- Specs live next to the code (`*.spec.ts`); party tests run via `party/vitest.config.ts`, Worker
  API tests (`party/worker-tests/*.test.ts`) via `party/vitest.worker.config.ts`
- Run `pnpm run lint:fix` (Biome, from the repo root) before committing
