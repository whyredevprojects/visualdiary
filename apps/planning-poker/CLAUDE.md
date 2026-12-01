# Planning Poker - Claude Code Guide

## Project Overview

Real-time planning poker app built with Angular 22 + PartyServer on Cloudflare Workers (WebSocket) + Yjs (CRDT sync).

## Monorepo

This app lives in `apps/planning-poker` of the work tools pnpm monorepo (see the root
`README.md`). It is self-contained: it doesn't use the shared account system, D1 or
`tsconfig.base.json`.

- Package manager is **pnpm** (workspace root); run `pnpm install` at the repo root, never `npm`.
- It keeps its own TypeScript: 6.0 (Angular 22 supports only `>=6.0 <6.1`; the rest of the repo
  is on TS 7).
- Linting and formatting use the repo's Biome config (`biome.jsonc` at the root); there is no
  per-app lint script. Run `pnpm run lint` / `pnpm run lint:fix` from the root. One override for
  this app turns off `useLiteralKeys`, because the tsconfig's `noPropertyAccessFromIndexSignature`
  requires `obj["key"]` for index-signature types.
- Run the commands below from `apps/planning-poker`, or from the root with
  `pnpm --filter planning-poker run <script>`.

## Key Commands

```bash
pnpm run dev         # Run Angular dev server + local Worker (`wrangler dev`, port 8787) concurrently
pnpm run build       # Production build
pnpm test            # Angular unit tests (Vitest + jsdom) + party/ server tests
pnpm run typecheck   # tsc for the app, its specs and party/
pnpm run preview     # Production build served by `wrangler dev` on :8787 (app + Durable Object)
pnpm run deploy      # Build + `wrangler deploy` (normally done by CI, see below)
```

## Deployment

The monorepo's GitHub Actions workflow (`.github/workflows/ci.yml`) deploys this Worker on
every push to `main`, after typecheck, lint, tests and build pass for the whole repo
(`deploy` job, matrix entry `planning-poker`; no D1 migrations or secrets).

## Architecture

- **Frontend**: Angular 22, standalone components, signals, zoneless change detection
- **Real-time**: PartyServer/Durable Objects (WebSocket) + Yjs (conflict-free data sync)
- **Persistence**: localStorage for user name (`pp-name`), Yjs snapshot in each room's Durable Object storage

## Key Files

| File                               | Purpose                                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/app/app.routes.ts`            | Routes: `/` → Landing, `/room/:code` → Room                                              |
| `src/app/landing/landing.ts`       | Home screen (create/join session)                                                        |
| `src/app/room/room.ts`             | Room view + name prompt for direct link visitors                                         |
| `src/app/services/room.service.ts` | Core state: Yjs doc, y-partyserver provider, signals                                     |
| `party/server.ts`                  | Worker + `PlanningPoker` Durable Object (`YServer` from y-partyserver)                   |
| `wrangler.jsonc`                   | Single Worker: serves the Angular build as static assets + `/parties/*` → Durable Object |
| `src/environments/`                | Party host: `localhost:8787` in dev, same origin (`location.host`) in prod               |

## Room Code Format

6-character alphanumeric (A-Z, 0-9), uppercase. Room name: `planning-poker-{code}` (party `planning-poker`).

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
  `src/main.ts`, room-only ones in `src/app/room/web-awesome.ts` (loaded by the room route), so
  the initial bundle stays under the 550 kB budget. Most of the initial Web Awesome code is
  `<wa-icon>` (its built-in system icon set and animation styles), which `wa-button` and
  `wa-input` import too, so it can't be moved out of the initial bundle
- Web Awesome (`^3.x`) uses the short size values (`size="s"`, `"m"`, `"l"`); `small` / `medium` /
  `large` are deprecated and log a console warning
- Web Awesome's global CSS is listed file by file in `angular.json` (`styles`): the parts of
  `webawesome.css` (layers, native, utilities, default theme) minus `utilities/prose.css`, which
  the app doesn't use and whose nested `& * + …` selectors the critical-CSS inliner can't parse
  (build warning). When upgrading Web Awesome, check `dist/styles/utilities.css` for new files
- Biome (repo config): double quotes, `lineWidth: 100`; type-only imports use `import type`
- Inject dependencies with `inject()`, not constructor parameters: Biome's `useImportType` would
  turn a constructor-only DI import into `import type`, which Angular rejects (NG2003)
- Specs live next to the code (`*.spec.ts`); party tests run via `party/vitest.config.ts`
- Run `pnpm run lint:fix` (Biome, from the repo root) before committing
