# Desk Drawer home

The home page at `deskdrawer.work`: the four tools in one drawer, and the way
in to the one account. Design: [docs/home/design.md](../../docs/home/design.md).
Part of the [work tools monorepo](../../README.md).

Sign-in and the account page are **not** here. They live on the accounts
Worker at `accounts.deskdrawer.work` (central login,
[docs/accounts/central-login-plan.md](../../docs/accounts/central-login-plan.md)).
This app links to it:

| Path                           | What it does                                                             |
| ------------------------------ | ------------------------------------------------------------------------ |
| `/`                            | Signed-out: pitch, tray, "One key". Signed-in: your drawer.              |
| `/about`, `/privacy`, `/terms` | Prose pages.                                                             |
| anything else                  | 404, "Nothing in this compartment".                                      |
| `/login` (`/sign-in`)          | 302 to `${ACCOUNTS_URL}/login?return_to=${APP_ORIGIN}/` (`?next=/path`). |
| `/sign-up`                     | The same, with `mode=signup`.                                            |
| `/account`                     | 302 to `${ACCOUNTS_URL}/account`.                                        |
| `/api/auth/*`                  | `appAuthRoutes()` from `@workspace/accounts/app`: session, sign-out.     |
| `www.deskdrawer.work/*`        | 301 to the same path on the apex.                                        |

## How it works

- **Worker + static assets** (Hono, `src/worker`). The Worker runs first for
  every request (`run_worker_first: true`) to handle the redirects above and
  to serve each HTML page in its signed-in or signed-out form.
- **Prerendered pages.** `pnpm run build` runs `vite build`, then a
  server-render build of `src/client/prerender.tsx`, then
  `scripts/prerender.ts`, which writes `index.html`, `about.html`,
  `privacy.html`, `terms.html` and `404.html` with their markup in place. Signed-out
  visitors get those files and the client hydrates them; they work with no
  JavaScript.
- **Signed-in pages.** `getViewer` (`src/worker/viewer.ts`) asks the
  accounts service over the `ACCOUNTS` service binding (`sessionFor`). When
  there is a session, the Worker empties `#root` and inlines the viewer as a
  JSON data block (`<script type="application/json" id="dd-boot">`); the
  client renders the signed-in page from it. No flash of the signed-out
  page, no extra request. A renewed session cookie is relayed on the page
  response. If the accounts service can't be reached, pages are served
  signed-out (the API answers 503).
- **Tools**: names, origins and colours come from the suite's app registry
  (`@workspace/accounts/apps`); `src/shared/tools.ts` adds the home-only copy,
  marks and dark-scheme text colour by app id. The marks in `public/tools/`
  are copies of each tool's own `favicon.svg`; a unit test fails when one
  drifts.
- **Look**: tokens in `src/client/styles/home-theme.css` (`--dd-*`, mapped onto
  Web Awesome's roles), components in `app.css`. Fonts are self-hosted from
  Fontsource (Bricolage Grotesque, Hanken Grotesk). Icons are self-hosted
  Font Awesome SVGs (`pnpm run icons` copies the list in
  `scripts/copy-icons.mjs`). Scheme key `dd-scheme` (`public/theme-init.js`).
- **Logo**: `public/favicon.svg` (mark), `icon-maskable.svg`, `mark-mono.svg`,
  `wordmark.svg` (lockup, text as outlines). PNGs: `node scripts/render-icons.mjs`.

## Development

```bash
cp .dev.vars.example .dev.vars   # optional
pnpm dev                         # http://localhost:5172, with the fake accounts service
pnpm dev:suite                   # the same, against a running `pnpm --filter accounts dev`
pnpm test                        # Worker, render and unit tests (vitest in workerd)
pnpm e2e                         # Playwright, against vite dev on port 5197
pnpm build                       # client + prerendered pages + Worker
```

`pnpm dev` runs the fake accounts Worker beside the app
(`@workspace/accounts/testing`), so "Sign in" opens a plain form at
`/api/auth/dev-login` that signs in by email alone. `pnpm dev:suite` runs no
fake: the `ACCOUNTS` binding reaches the real accounts dev server through
the local dev registry, and `/login` goes to `http://localhost:5176/login`.
The tests sign in with the fake's `devSignIn`.

Screenshots for design review (`docs/screenshots/`): start `pnpm run
e2e:server`, then `node scripts/screenshots.ts`.

No database and no secrets. Deploys from CI like the other apps.
