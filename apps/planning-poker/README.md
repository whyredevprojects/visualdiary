# Planning Poker

Real-time planning poker for estimating stories as a team. Create a room, share
its six-character code or link, vote, reveal, and keep a history of past rounds.

Part of the [work tools monorepo](../../README.md), but self-contained: no
sign-in, no database. Anyone with a room link can join.

## How it works

| Piece     | Where                              | Notes                                                                      |
| --------- | ---------------------------------- | -------------------------------------------------------------------------- |
| Client    | `src/app/`                         | Angular 22 (standalone components, signals, zoneless), Web Awesome 3       |
| Room sync | `src/app/services/room.service.ts` | Yjs document + awareness over a y-partyserver WebSocket                    |
| Server    | `party/server.ts`                  | Worker + `PlanningPoker` Durable Object (one per room) storing the Yjs doc |
| Config    | `wrangler.jsonc`                   | Serves the Angular build as static assets; `/parties/*` goes to the DO     |

More detail for contributors (state model, conventions) is in [CLAUDE.md](CLAUDE.md).

## Development

From the repo root run `pnpm install` once, then in this directory:

```bash
pnpm run dev        # ng serve (:4200) + wrangler dev (:8787) together
pnpm test           # Angular unit tests (Vitest + jsdom) + Durable Object tests
pnpm run typecheck
pnpm run lint       # Prettier check; `pnpm run format` fixes
pnpm run preview    # production build served by wrangler dev on :8787
```

This app keeps its own toolchain (TypeScript 6.0 for Angular 22, Prettier) and
is excluded from the repo's Biome config.

## Deployment

CI deploys the `planning-poker` Worker on every push to `main` (see the root
README). `pnpm run deploy` builds and runs `wrangler deploy` by hand.
