# Desk Drawer home

The home page at `deskdrawer.work`: the four tools in one drawer, and the way
in to the one account. Design: [docs/home/design.md](../../docs/home/design.md).
Part of the [work tools monorepo](../../README.md).

Sign-in and the account page are **not** here. They live on the accounts
Worker at `accounts.deskdrawer.work` (central login,
[docs/accounts/central-login-plan.md](../../docs/accounts/central-login-plan.md)).
This app links to it:

| Path                      | What it does                                                             |
| ------------------------- | ------------------------------------------------------------------------ |
| `/`                       | Signed-out: pitch, tray, "One key". Signed-in: your drawer.              |
| `/about`, `/privacy`      | Prose pages.                                                             |
| anything else             | 404, "Nothing in this compartment".                                      |
| `/login` (`/sign-in`)     | 302 to `${ACCOUNTS_URL}/login?return_to=${APP_ORIGIN}/` (`?next=/path`). |
| `/account`                | 302 to `${ACCOUNTS_URL}/account`.                                        |
| `/api/auth/session`       | `{ user }`, the shape the planned `appAuthRoutes()` uses.                |
| `POST /api/auth/sign-out` | Same-origin only; ends the session.                                      |
| `www.deskdrawer.work/*`   | 301 to the same path on the apex.                                        |

## How it works

- **Worker + static assets** (Hono, `src/worker`). The Worker runs first for
  every request (`run_worker_first: true`) to handle the redirects above and
  to serve each HTML page in its signed-in or signed-out form.
- **Prerendered pages.** `pnpm run build` runs `vite build`, then a
  server-render build of `src/client/prerender.tsx`, then
  `scripts/prerender.ts`, which writes `index.html`, `about.html`,
  `privacy.html` and `404.html` with their markup in place. Signed-out
  visitors get those files and the client hydrates them; they work with no
  JavaScript.
- **Signed-in pages.** When `getViewer` (`src/worker/viewer.ts`) finds a
  session, the Worker empties `#root` and inlines the viewer as a JSON data
  block (`<script type="application/json" id="dd-boot">`); the client renders
  the signed-in page from it. No flash of the signed-out page, no extra
  request.
- **Tool registry**: `src/shared/tools.ts` is the only source of tool names,
  colours, origins and marks. The marks in `public/tools/` are copies of each
  tool's own `favicon.svg`; a unit test fails when one drifts.
- **Look**: tokens in `src/client/styles/home-theme.css` (`--dd-*`, mapped onto
  Web Awesome's roles), components in `app.css`. Fonts are self-hosted from
  Fontsource (Bricolage Grotesque, Hanken Grotesk). Icons are self-hosted
  Font Awesome SVGs (`pnpm run icons` copies the list in
  `scripts/copy-icons.mjs`). Scheme key `dd-scheme` (`public/theme-init.js`).
- **Logo**: `public/favicon.svg` (mark), `icon-maskable.svg`, `mark-mono.svg`,
  `wordmark.svg` (lockup, text as outlines). PNGs: `node scripts/render-icons.mjs`.

## Central login: what's still a stub

`src/worker/viewer.ts` is the one seam. Until the app-side contract from
`packages/accounts` is wired in, `getViewer` returns null in production, so
everyone sees the signed-out page. In dev servers and tests, `STUB_VIEWER=1`
lets a `dd_stub_viewer=1` cookie stand in for a session (signed in as "Ada
Lovelace"). The file's header lists what to change at merge time.

## Development

```bash
cp .dev.vars.example .dev.vars   # optional
pnpm dev                         # http://localhost:5172
pnpm test                        # Worker, render and unit tests (vitest in workerd)
pnpm e2e                         # Playwright, against vite dev on port 5196
pnpm build                       # client + prerendered pages + Worker
```

Screenshots for design review (`docs/screenshots/`): start `pnpm run
e2e:server`, then `node scripts/screenshots.ts`.

No database and no secrets. Deploys from CI like the other apps.
