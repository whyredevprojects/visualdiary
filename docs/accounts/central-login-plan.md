# Central login for deskdrawer.work

Status: M0 (spikes) and M1 (contract) done; findings, owner decisions and
the frozen app-side API are in section 16, which wins where it differs from
the sections above. Written against the repo at the start of the
`*.yehudardevelopment.com` → `*.deskdrawer.work` rename and better-auth
1.7.15; the repo is now on 1.7.29, and section 16 re-checks what changed.

How this was checked: by reading the repo and the published better-auth
1.7.15 tarball. `node_modules` was not installed, so nothing here was run.
The three things that most need a real run are listed as spikes in
milestone M0.

## 1. Recommendation

1. **One login origin: a new Worker `apps/accounts` at
   `accounts.deskdrawer.work`.** It is the only place with a sign-in page,
   the confirm page, Turnstile, the Google redirect URI and (later) passkey
   ceremonies. The apex home app (`deskdrawer.work`) is an ordinary app that
   uses it, like the four products.
2. **One session cookie for the whole suite (option a):**
   `__Secure-deskdrawer.session_token; Domain=deskdrawer.work; Path=/;
   HttpOnly; Secure; SameSite=Lax`. Sign in once, signed in everywhere; sign
   out once, signed out everywhere in that browser. No handoff codes.
3. **Only the accounts Worker can read that cookie.** Apps do not hold
   `BETTER_AUTH_SECRET`, do not bind the identity database and do not import
   better-auth. They ask the accounts Worker over a Cloudflare **service
   binding** (`env.ACCOUNTS.getSession(cookieHeader)`, Worker-to-Worker RPC,
   no public hop). This answers the "shared database" question in section 6.
4. **Only the accounts Worker sends email** (section 7). Apps lose
   `RESEND_API_KEY`, `EMAIL_FROM`, Turnstile keys and the auth rate limiter.
5. **The return destination is validated against a registry of apps and kept
   server-side with the sign-in attempt.** The emailed link carries only its
   token. One registry (`packages/accounts/src/apps.ts`) drives both the
   redirect allowlist and email/login-page branding.
6. **Google sign-in is switched on by configuration**: present when
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set on the accounts
   Worker, absent otherwise. One redirect URI.
7. **No D1 schema change** for central login. Google (M6) adds one column
   and one index to `accounts` (`0004_google_accounts`); passkeys add one
   table (`0003_passkeys`). A later, optional milestone moves the identity
   tables into their own database.

A new app then needs: an entry in the registry, a service binding, and
`requireUser`. No secrets, no email, no sign-in UI.

### Why a separate `accounts.` Worker and not the home app

- The login origin handles the most sensitive UI. On its own origin it has
  the tightest CSP and nothing else on the page; the home page stays free to
  grow marketing content without that being a security review.
- The home app is being designed by someone else right now. A separate
  Worker means no shared files and no ordering between the two efforts.
- The service binding makes the accounts Worker a runtime dependency of
  every app. That is easier to reason about when it does one thing.
- Nothing forces the apex: passkeys with rpID `deskdrawer.work` work from
  any subdomain, and Google needs one redirect URI wherever it is.
- Cost: one more Worker and deploy job. The home app can offer
  `deskdrawer.work/login` as a 302 to the accounts origin if a short URL is
  wanted.

### Why the shared cookie (a) and not the code handoff (b)

|                             | (a) parent-domain cookie                                                 | (b) per-app sessions via one-time code                                                                                  |
| --------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Sign in once for all apps   | yes, no redirect                                                         | yes, but each app bounces through the login origin on first visit                                                       |
| Sign out                    | everywhere in this browser, one request                                  | per app; "this browser, all apps" needs sessions linked to each other, which the current `sessions` table can't express |
| App-side code               | read a cookie                                                            | callback route, state cookie, code exchange, own session cookie                                                         |
| Cookie sent to              | every `*.deskdrawer.work` host                                           | only the app's host (`__Host-` prefix possible)                                                                         |
| Sibling-app XSS             | can't read the cookie (HttpOnly); can plant a shadowing cookie (see 5.3) | `__Host-` cookies can't be planted from a sibling                                                                       |
| Dangling subdomain          | receives the session cookie                                              | receives nothing                                                                                                        |
| Works off the shared domain | no                                                                       | yes                                                                                                                     |

(b) is more robust against two things: a subdomain that ends up serving
someone else's content, and cookie planting from a sibling origin. Both
need an attacker to already control a `deskdrawer.work` origin. Every origin
here is ours, built from one repo with `script-src 'self'`, so (a) is the
right trade as long as the rules in 5.4 are kept. (a) is roughly half the
code and gives the sign-out behaviour people expect from a suite.

What (b) would _not_ buy: isolation between Workers. While they share one
identity database, any Worker can insert a session or a handoff row for any
user, whatever the secrets are. Real isolation comes from the service
binding (only one Worker can touch identity), which this plan does anyway.

better-auth 1.7.15, as shipped:

- `better-auth/plugins` has no `oidc-provider`. The OAuth/OIDC server is a
  separate package, `@better-auth/oauth-provider` (not installed), and needs
  its own client/token/consent tables plus the `jwt` plugin's key table.
  Far too much for five first-party apps.
- `one-time-token` is shipped, but it hands over the _same_ session token,
  so it does not create per-app sessions; it is a cookie-less transport,
  not (b).
- `advanced.crossSubDomainCookies` is shipped and is all (a) needs.
- `jwt` is shipped (see 6.3). Passkeys are `@better-auth/passkey` (separate
  package, not installed).

**Hybrid (c)** = (a) for first-party apps plus a handoff for outliers.
Don't build it now. Build it when an app must live on another registrable
domain or is written by a third party. The app-side contract in this plan
(`requireUser`, `/api/auth/login`, `/api/auth/sign-out`) hides the
mechanism, so that change stays inside `packages/accounts` and
`apps/accounts`.

## 2. Architecture

```
Browser ── cookie Domain=deskdrawer.work ──┬─> tidemark.deskdrawer.work   (Worker + SPA)
                                           ├─> sandglass. / sprintdiary. / poker. / apex
                                           └─> accounts.deskdrawer.work   (Worker + login SPA)

app Worker ── env.ACCOUNTS (service binding, RPC) ──> accounts Worker ── D1 identity
                                                          ├── Resend
                                                          ├── Turnstile siteverify
                                                          └── Google OAuth
```

### 2.1 The accounts Worker

Public HTTP (`accounts.deskdrawer.work`):

| Route                                                            | Purpose                                                                                                                          |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /login?return_to=…[&mode=signup]`                           | SPA. Email form, code entry, Google button when enabled.                                                                         |
| `GET /auth/confirm#token=…`                                      | SPA. Where emailed links land; nothing happens until **Sign in** is pressed (unchanged behaviour).                               |
| `GET /api/config`                                                | `{ turnstileSiteKey, google: boolean, app: { id, name, accent } }` for the `return_to` given.                                    |
| `POST /api/auth/sign-in/magic-link`                              | Turnstile + rate limit. Sends the email.                                                                                         |
| `POST /api/auth/sign-in/email-otp`                               | Rate limit. Checks the code, sets the cookie.                                                                                    |
| `POST /api/auth/confirm-link`                                    | Same-origin only. Consumes the link token, sets the cookie, answers `{ email, redirect }`.                                       |
| `POST /api/auth/sign-in/social`, `GET /api/auth/callback/google` | Only routed when Google is configured.                                                                                           |
| `GET /api/continue?return_to=…`                                  | The one exit: needs a session, re-validates the destination, 302s to it. Without a session, 302 to `/login` keeping `return_to`. |
| `GET /api/auth/get-session`, `POST /api/auth/sign-out`           | For the login pages themselves.                                                                                                  |
| `GET /api/auth/magic-link/verify`                                | Redirects to the confirm page (as today).                                                                                        |
| `GET /api/auth/dev-mailbox`                                      | Local/e2e only (as today).                                                                                                       |

RPC, reachable only through a service binding (a named `WorkerEntrypoint`,
so it has no public URL):

```ts
// packages/accounts/src/service/api.ts — types only, no better-auth import
export interface AccountsApi {
  /** null unless the cookie is a live session of a user with a verified email. */
  getSession(cookie: string | null): Promise<SessionResult | null>;
  signOut(cookie: string | null): Promise<{ setCookie: string[] }>;
  updateName(cookie: string | null, name: string): Promise<UpdateNameResult>;
  /** Display names for up to 100 user ids (Planning Poker's member lists). */
  getUsers(ids: string[]): Promise<{ id: string; name: string }[]>;
}
export interface SessionResult {
  user: { id: string; email: string; name: string };
  /** Non-empty when better-auth renewed the session; the app relays these headers. */
  setCookie: string[];
}
```

`getSession` runs `auth.api.getSession` with `asResponse`-style header
capture so a renewed cookie (once a day, `updateAge`) reaches the browser.
The cookie carries `Domain=deskdrawer.work`, so an app can relay it as is.

### 2.2 What an app does

`packages/accounts` gets a new entry, `@workspace/accounts/app`, with no
better-auth in it:

- `requireUser`: calls `c.env.ACCOUNTS.getSession(cookie)`, sets
  `c.var.user`, appends any `setCookie`, else 401.
- `sameOriginOnly`, `HttpError` and friends, `describeError` (moved out of
  `./server` so apps stop importing that entry).
- `appAuthRoutes()`, mounted at `/api/auth`:
  - `GET /session` → `{ user | null }`
  - `POST /sign-out` → RPC `signOut`, relays the expiring cookie
  - `POST /update-user` → RPC `updateName`
  - `GET /login?next=/path[&mode=signup]` → 302 to
    `${ACCOUNTS_URL}/login?return_to=${APP_ORIGIN}${safeNext(next)}`. The
    app's own origin comes from its config, not from the browser.

Browser side, `@workspace/accounts/client/core` gains `fetchSession()`,
`signOut()`, `updateName()` and `goToLogin(next)` as plain `fetch` /
`location.assign`. Apps drop the better-auth browser client.

Each SPA keeps three tiny routes for old bookmarks and in-flight emails:
`/sign-in` and `/sign-up` call `goToLogin`, and `/auth/confirm` does
`location.replace(ACCOUNTS_URL + "/auth/confirm" + location.hash)`. Link
tokens live in the identity database, so a link an app issued just before
its cutover still works on the central confirm page.

### 2.3 The return destination

- Entry: `return_to` is an absolute URL on the query string. It has to be,
  it is a navigation between origins. The accounts Worker accepts it only if
  `new URL()` parses it, it has no credentials, is at most 2048 characters,
  and its **origin is exactly one in the app registry** (https in
  production; the registry's `http://localhost:<port>` origins only when the
  accounts Worker itself runs on plain http). Anything else becomes the home
  app's URL. No wildcards: an unknown subdomain is never a valid destination.
- Email link: on `POST /sign-in/magic-link` the page sends the destination
  in the plugin's `metadata`. A `before` hook validates it (invalid → home)
  and resolves the app. `sendMagicLink` then writes a verification row
  `sign-in-return:<sha256(token)>` with value `{ app, returnTo }` and the
  link's expiry. `confirm-link` consumes that row after the token verifies,
  re-validates, and returns it as `redirect`. The link therefore works in a
  different browser or device and still lands in the right app, and nothing
  about the destination is in the email.
- Email code: same browser, same page. After the code is accepted the page
  navigates to `/api/continue?return_to=…`.
- Google: the page sends only `{ returnTo }`; the Worker validates it and
  builds better-auth's `callbackURL` (`/continue?return_to=…&after=google`,
  the SPA's handoff) and `errorCallbackURL` (`/login?return_to=…`) from the
  validated value. better-auth keeps both in its own state row in
  `verifications`; Google only sees the opaque `state`. On the way back the
  Worker rewrites better-auth's redirect and validates the destination
  against the registry again (16.10). better-auth never handles a
  cross-origin URL, so `trustedOrigins` on the accounts Worker stays just
  its own origin.
- Exit: `/api/continue` is the only code that redirects off the login
  origin, and it validates every time.

Storage choice: the `verifications` table (already used for counters and
codes). No new table, no KV, no cookie. A cookie on the login origin was
considered for the same-browser flows and dropped: it adds a second
mechanism and doesn't cover the link opened elsewhere.

### 2.4 The app registry (single source of truth)

`packages/accounts/src/apps.ts`, plain data, importable by Workers and
browsers:

```ts
export const APPS = [
  {
    id: "home",
    name: "Desk Drawer",
    origin: "https://deskdrawer.work",
    devPort: 5172,
    accent: "#…",
  },
  {
    id: "poker",
    name: "Planning Poker",
    origin: "https://poker.deskdrawer.work",
    devPort: 4200,
    accent: "#…",
  },
  {
    id: "tidemark",
    name: "Tidemark",
    origin: "https://tidemark.deskdrawer.work",
    devPort: 5174,
    accent: "#…",
  },
  {
    id: "sandglass",
    name: "Sandglass",
    origin: "https://sandglass.deskdrawer.work",
    devPort: 5175,
    accent: "#…",
  },
  {
    id: "sprintdiary",
    name: "Sprint Diary",
    origin: "https://sprintdiary.deskdrawer.work",
    devPort: 5173,
    accent: "#…",
  },
] as const;
export function appForUrl(url: string, opts: { dev: boolean }): App | null;
```

Used for: the `return_to` allowlist, the login page heading ("Sign in to
continue to Tidemark"), the email subject and sender name, and `/api/config`.
Adding an app is one line here. The home app's dev port and the suite's
display name ("Desk Drawer" above) are placeholders for the rename and home
teams to confirm.

## 3. Sequences

`A` = app SPA, `W` = app Worker, `L` = login SPA on accounts, `S` = accounts
Worker, `M` = mailbox.

### 3.1 Email link

```
A   GET /api/me                              -> W -> S.getSession(cookie) = null -> 401
A   location = /api/auth/login?next=/entries/7
W   302 https://accounts.deskdrawer.work/login?return_to=https://tidemark.deskdrawer.work/entries/7
L   GET /api/config?return_to=…              -> { app: Tidemark, google, turnstileSiteKey }
L   POST /api/auth/sign-in/magic-link { email, metadata: { returnTo } }  + X-Turnstile-Token
S     rate limit, Turnstile, validate returnTo -> app = tidemark
S     store hashed token, hashed code, row sign-in-return:<sha256(token)> = { app, returnTo }
S     email "Sign in to Tidemark" from "Tidemark <noreply@mail.deskdrawer.work>"
M   user opens https://accounts.deskdrawer.work/auth/confirm#token=…   (any browser)
L   strips the fragment, shows "Sign in"; no request yet
L   POST /api/auth/confirm-link { token }      (same-origin only)
S     verify + consume token, consume the return row, re-validate
S     Set-Cookie __Secure-deskdrawer.session_token; Domain=deskdrawer.work
S     200 { email, redirect: "https://tidemark.deskdrawer.work/entries/7" }
L   (email differs from the one this browser asked for -> "signed in as …" warning, as today)
L   location.replace(redirect)
A   GET /api/me                              -> W -> S.getSession(cookie) = user -> 200
```

### 3.2 Email code

```
…same up to the email being sent…
L   POST /api/auth/sign-in/email-otp { email, otp }
S     check code (5 tries per code, 15 per address per hour), Set-Cookie as above
L   location.replace(/api/continue?return_to=https://tidemark.deskdrawer.work/entries/7)
S   GET /api/continue: session ok, return_to in registry -> 302 to it
```

### 3.3 Google (when configured)

```
L   POST /api/auth/sign-in/social { provider: "google", returnTo }     (same-origin, rate-limited)
S     validate returnTo; callbackURL = /continue?return_to=…&after=google,
S       errorCallbackURL = /login?return_to=…  (both built here, relative)
S     state row (callbackURL, errorCallbackURL, PKCE verifier) + signed state cookie
S     200 { url: https://accounts.google.com/o/oauth2/v2/auth?…state…&code_challenge=… }
L   location = url
G   user picks an account; 302 https://accounts.deskdrawer.work/api/auth/callback/google?code=…&state=…
S     check state row + cookie, exchange code (PKCE), read Google's userinfo
S     email_verified false -> refuse (email_not_verified), before anything else
S     address outside ALLOWED_EMAIL_DOMAINS -> refuse (domain_restricted)
S     existing user with that email -> link an `accounts` row; else create the user (Google's name)
S     Set-Cookie session; 302 /continue?return_to=<validated again>&after=google
L   handoff page: maybe the passkey offer, then /api/continue -> 302 to the app
S   on any failure: 302 /login?return_to=<validated>&error=<code>
```
### 3.4 Sign-out

```
A   POST /api/auth/sign-out                    (same-origin, app Worker)
W   S.signOut(cookie)  -> deletes the session row, returns the expiring Set-Cookie
W   200 + Set-Cookie …; Domain=deskdrawer.work; Max-Age=0
A   clears its local caches, shows its signed-out landing page
(other apps' open tabs: their next API call gets 401 and they go to the login page)
```

"Sign out on every device" (`revoke-sessions`) has no UI in any app today.
When wanted, it belongs on an account page on the accounts origin, next to
passkey management.

## 4. Behaviour changes worth knowing

- **Sign-out is suite-wide** in a browser. "Sign out of Tidemark only" no
  longer exists.
- **Account switching hits local caches.** Signing out in app A and in as
  someone else leaves app B's React Query cache, service-worker cache and
  drafts from the first person until B notices. Each SPA must remember the
  last user id and clear its local state on boot when it differs. Tidemark
  ("unsaved writing stays on the device") and Sandglass need this most.
- **`ALLOWED_EMAIL_DOMAINS` becomes one suite-wide setting** on the accounts
  Worker (all four are empty today). If one app ever needs its own
  restriction, add `allowedEmailDomains` to its registry entry and have
  `getSession(cookie, appId)` enforce it. The `confirm-link` special case
  that undoes a cross-product sign-in goes away.
- **Planning Poker quick rooms stay anonymous.** The SPA must never redirect
  to login on boot; only the team-route guard and the Sign in button do.
  `AuthService.refresh()` calls `/api/auth/session`, so someone already
  signed in elsewhere shows up signed in on Poker without doing anything.
- **Planning Poker WebSockets.** The upgrade request to
  `/parties/planning-poker/t-…` carries the parent-domain cookie.
  `party/gate.ts` swaps `getAuth(env).api.getSession` for
  `env.ACCOUNTS.getSession(cookie)`; the Durable Object still only sees the
  `USER_ID_HEADER` the Worker sets. The existing Origin check on team rooms
  is now load-bearing (5.2). As today, a socket that is already open
  survives sign-out until it reconnects.

## 5. Security

### 5.1 Who can read or forge the cookie

Only the accounts Worker holds the signing secret and the `sessions` table.
An app Worker sees the raw `Cookie` header (it has to, to forward it) but
cannot verify, mint or look up a session. A bug in an app can leak the
cookies of the people using that app; it cannot create sessions for others.

### 5.2 CSRF now that the apps are same-site

This is caused by the shared domain, not by the cookie scope: once two apps
are subdomains of one registrable domain, `SameSite=Lax` cookies are sent on
requests between them, host-only or not. Defences, all already present and
now mandatory:

- `sameOriginOnly` on every app API rejects `Sec-Fetch-Site: same-site` and
  a foreign `Origin` for non-GET requests. Keep it on every router.
- No CORS headers anywhere, so cross-origin reads fail.
- GET handlers must have no side effects (audit item in M3).
- `gate.ts` rejects a foreign `Origin` on team-room WebSocket upgrades.
- `appAuthRoutes()` sits before `sameOriginOnly` in the apps today (as
  `accountsRoutes()` does); the new routes must apply the same check
  themselves for `sign-out` and `update-user`.
- Add `Origin-Agent-Cluster: ?1` to every app's `_headers`, so
  `document.domain` relaxation can never join two apps.

### 5.3 XSS blast radius

XSS in one app can act as the user in that app, as today. It cannot read the
cookie, and it cannot use the other apps' APIs (5.2). It can set a
`Domain=deskdrawer.work` cookie with a longer `Path` that shadows the real
one, making the victim's requests run under the attacker's own session
(login CSRF). `__Host-` cookies would prevent that and are impossible with a
shared cookie. Mitigation is keeping XSS out: the apps already ship
`script-src 'self'`; after this change they no longer need
`challenges.cloudflare.com` in their CSP at all.

### 5.4 Rules that keep the shared cookie safe

- Every host under `deskdrawer.work` that answers HTTP is one of our
  Workers. No third-party-hosted subdomains (status page, docs, CMS, link
  tracking). Put those on another domain.
- **Resend: turn click and open tracking off.** Tracking rewrites the
  sign-in link, and a tracking CNAME under `deskdrawer.work` would receive
  the session cookie.
- No dangling DNS records. Review the zone whenever a Worker is removed.
- No user-uploaded HTML or scripts served from any subdomain.

### 5.5 Open redirects, login CSRF, enumeration, bots

- Redirects: exact-origin allowlist from the registry, checked at entry, at
  email time and at exit (2.3).
- Login CSRF by emailed link: unchanged protection (confirm page says who
  you became when it isn't who this browser asked for).
- Anti-enumeration, per-address caps, per-IP limiter: unchanged code, now in
  one Worker. The limiter namespace (`1001`) stays, bound only there.
- Turnstile: one widget, hostname `accounts.deskdrawer.work`. Tokens are
  still checked against the request hostname.
- OAuth: PKCE and state are better-auth's; state is stored server-side.
  Google is not added to `trustedProviders`, so linking to an existing
  account needs Google's `email_verified`. `databaseHooks.account.create`
  and `.update` blank the access, refresh and ID tokens, since nothing uses
  them. Scopes: `openid email profile`. Details in 16.10.

## 6. Identity data ownership

The question: every Worker binds the identity D1 database directly. Should
one service own it?

### 6.1 Was sharing wrong?

No. For one team, one repo and one auth package it was a reasonable choice:
the "shared database" rule exists to stop independently deployed services
from coupling through each other's schema, and here one package
(`packages/accounts`) was the only code touching those tables, so the
coupling was already in one place. If nothing else were changing I would
not recommend a rewrite on principle.

Three things change that:

1. A shared cookie means the signing secret would otherwise be copied into
   five Workers. One holder is clearly better.
2. The owner wants a new app to need no secrets and no email code. With
   direct database access a new app still needs the D1 binding, the secret,
   better-auth and the rate limiter.
3. A central Worker now exists anyway, and apps will have a service binding
   to it. The marginal cost of routing the session check through it is
   small.

So: **yes, make the accounts Worker the sole owner, in two steps.** Access
first (apps stop binding the database; part of this plan's main line), then
storage (the identity tables get their own D1 database; later, optional).

### 6.2 Service binding (chosen)

- Latency: a service binding call is dispatched inside Cloudflare, normally
  on the same machine, with no DNS, TLS or public routing. The D1 read that
  dominates today's session check simply moves to the other Worker. Expect
  well under a millisecond of added overhead per request; measure it in M0.
- Cost: as far as I know, calls over service bindings are not billed as
  extra requests; each Worker's CPU time is. Confirm on the current pricing
  page before relying on it.
- Availability: a bad accounts deploy now breaks every app's API, not just
  sign-in. Mitigations: its own CI job that the app deploys wait for, a
  small RPC surface with contract tests, and Workers' gradual deployments if
  wanted.
- Local dev and tests: see sections 9 and 10.

### 6.3 Signed tokens verified locally (rejected)

better-auth 1.7.15 ships a `jwt` plugin: it mints short-lived JWTs from a
session and publishes a JWKS. It needs a `jwks` table (a schema change) and
it is designed for handing a token to another API, not for being the
browser session. Using it as the cookie would mean:

- Revocation lag equal to the token lifetime. The current config turns the
  cookie cache off on purpose so sign-out takes effect immediately; a JWT
  cookie reverses that decision.
- A refresh step (who renews the JWT, and when, in five SPAs).
- Key rotation and JWKS caching in every app.

It saves one in-datacenter call per request. Not worth it.

### 6.4 Hybrid, JWT plus a revocation check (rejected)

If every request still calls the accounts Worker to check revocation, the
JWT has saved nothing. If only some do, the rules for which ones become a
security policy to maintain. Revisit only if measurements show the RPC
hurting, and then the first thing to try is a few seconds of per-isolate
caching inside `requireUser`, not JWTs.

### 6.5 Sprint Diary's foreign keys and the schema

Sprint Diary's database _is_ the identity database (`visualdiary`); three
of its tables have real foreign keys to `users`, and its migrations create
the identity tables.

Step 1 (with central login): Sprint Diary's `users` table becomes a **local
projection**. `requireUser` in Sprint Diary upserts `{ id, name, email }`
from the session into its own `users` table when they differ. Foreign keys
and joins stay exactly as they are. In production this upsert is a no-op
because it is still physically the same row; in local dev and tests, where
the accounts Worker (or its fake) has its own storage, it is what makes the
foreign keys hold. Sprint Diary stops using better-auth and stops reading
`sessions`, `accounts` and `verifications`. During step 1 the accounts
Worker binds `visualdiary` as its identity database, so two Workers share
one database instead of five, and one of them only touches `users`.

Step 2 (later, M7): create a D1 database `accounts`, with migrations in
`apps/accounts/migrations` (a fresh baseline of the four identity tables,
plus passkeys by then). In a short maintenance window copy `users`,
`accounts`, `sessions` and `verifications` across, repoint the accounts
Worker's binding, and drop `sessions`, `accounts` and `verifications` from
`visualdiary` in a Sprint Diary migration. Sprint Diary's `users` projection
stays. Because only one Worker's binding changes, this is low risk once step
1 has been live for a while. It is optional: the benefit is tidiness and
independent backups, not security.

Trade-off of the projection: a name changed in another app shows up in
Sprint Diary when that person next uses Sprint Diary. Acceptable for a team
diary; if not, call `getUsers` when rendering member lists.

### 6.6 Profile data without the database

- The signed-in user's own id, email and name come back from `getSession`.
- Planning Poker's member lists (`store.userNames(ACCOUNTS_DB, ids)`) call
  `env.ACCOUNTS.getUsers(ids)`: names only, capped at 100 ids.
- Sprint Diary joins its projection.
- Tidemark and Sandglass use only the signed-in user.
- Renames go through `updateName`.

### 6.7 User deletion

Account deletion is disabled today (`/delete-user` is in
`DISABLED_AUTH_PATHS`); apps only offer "delete my data in this app". So
nothing has to replace the cascading foreign keys yet. When deletion is
added: the accounts Worker deletes the user and publishes `{ userId }` to a
Cloudflare Queue; each app consumes it and deletes its rows (Sprint Diary by
deleting its projection row, which cascades). A Queue rather than direct RPC
because it retries on its own and the accounts Worker doesn't need bindings
back to every app. Don't build it before the feature exists.

## 7. Email

### 7.1 Inventory

The repo sends exactly one email today: the sign-in email (link + code),
from `sendInBackground` in `packages/accounts/src/server/auth.ts`, through
`sendEmail` in `packages/accounts/src/server/email.ts` (Resend's HTTP API).
There is no other caller. Sprint Diary and Planning Poker invites are links
people copy, not emails. Tidemark's and Sandglass's nudges and reminders
are Web Push. Every app holds `RESEND_API_KEY` and `EMAIL_FROM` only because
every app runs the sign-in code.

### 7.2 After this plan

- Only `apps/accounts` has `RESEND_API_KEY`. The sender address is one var,
  `EMAIL_FROM_ADDRESS=noreply@mail.deskdrawer.work`; the display name comes
  from the registry: `Planning Poker <noreply@mail.deskdrawer.work>`,
  subject `Sign in to Planning Poker`.
- The app is resolved server-side from the validated `return_to` origin
  (2.3). The browser never names the app or supplies text for the email. No
  destination, or an invalid one, means the home app's branding.
- `signInEmail(branding, …)` keeps its shape; `Branding` gains `accent`
  (the button colour). No logos or per-app templates.

### 7.3 Non-auth email later

None exists, so don't build a generic mail service now. When the first one
appears (say, Sprint Diary emailing an invite), add to `AccountsApi`:

```ts
sendEmail(input: { app: AppId; to: string; template: TemplateId; data: Record<string, string> }): Promise<void>;
```

with templates defined in the accounts Worker, not free-form HTML from the
caller. Reasons to route it centrally rather than give that app a Resend
key: one key to rotate, one place for the per-address and per-app send caps
that protect the sender reputation sign-in depends on, and one dev mailbox.
The reason to keep templates central is that a caller-supplied body would
turn any app bug into "send arbitrary mail from our domain".

### 7.4 What disappears from each app

| App            | Secrets removed                                                | Vars removed                                                                   | Bindings removed                   |
| -------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------- |
| sprint-diary   | `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY` | `BETTER_AUTH_URL`, `EMAIL_FROM`, `TURNSTILE_SITE_KEY`, `ALLOWED_EMAIL_DOMAINS` | `AUTH_RATE_LIMITER`                |
| tidemark       | `BETTER_AUTH_SECRET`, `RESEND_API_KEY`                         | same four                                                                      | `AUTH_RATE_LIMITER`, `ACCOUNTS_DB` |
| sandglass      | `BETTER_AUTH_SECRET`, `RESEND_API_KEY`                         | same four                                                                      | `AUTH_RATE_LIMITER`, `ACCOUNTS_DB` |
| planning-poker | `BETTER_AUTH_SECRET`, `RESEND_API_KEY`                         | same four                                                                      | `AUTH_RATE_LIMITER`, `ACCOUNTS_DB` |

Each app gains: var `APP_ORIGIN` (its own origin, replacing
`BETTER_AUTH_URL`), var `ACCOUNTS_URL`, and

```jsonc
"services": [{ "binding": "ACCOUNTS", "service": "accounts", "entrypoint": "AccountsService" }]
```

`ensure-secrets` in `ci.yml` afterwards: sprint-diary and planning-poker
none; tidemark `COACH_KEY_ENCRYPTION_KEY`, `VAPID_PRIVATE_JWK`; sandglass
`VAPID_PRIVATE_JWK`; accounts `BETTER_AUTH_SECRET=random32
RESEND_API_KEY=manual`. Delete the old secrets from the four Workers by hand
after cutover (`wrangler secret delete`); CI never removes secrets.

## 8. Configuration of `apps/accounts`

`wrangler.jsonc`:

```jsonc
{
  "name": "accounts",
  "main": "src/worker/index.ts", // default export (HTTP) + export class AccountsService
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "not_found_handling": "single-page-application", "run_worker_first": ["/api/*"] },
  "routes": [{ "pattern": "accounts.deskdrawer.work", "custom_domain": true }],
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "visualdiary",
      "database_id": "fcbc8639-a269-4da8-929c-e7c33b42534d",
      "migrations_dir": "../sprint-diary/migrations" // until M7
    }
  ],
  "ratelimits": [
    { "name": "AUTH_RATE_LIMITER", "namespace_id": "1001", "simple": { "limit": 20, "period": 60 } }
  ],
  "vars": {
    "BETTER_AUTH_URL": "https://accounts.deskdrawer.work",
    "COOKIE_DOMAIN": "deskdrawer.work",
    "EMAIL_FROM_ADDRESS": "noreply@mail.deskdrawer.work",
    "TURNSTILE_SITE_KEY": "",
    "GOOGLE_CLIENT_ID": "",
    "ALLOWED_EMAIL_DOMAINS": ""
  }
}
```

Secrets: `BETTER_AUTH_SECRET` (generated by CI, new value),
`RESEND_API_KEY`, `TURNSTILE_SECRET_KEY` (optional),
`GOOGLE_CLIENT_SECRET` (optional).

better-auth options that change in `createAccountsAuth`:

```ts
advanced: {
  useSecureCookies: secureCookiesFor(env.BETTER_AUTH_URL),
  cookiePrefix: "deskdrawer",
  ...(env.COOKIE_DOMAIN
    ? { crossSubDomainCookies: { enabled: true, domain: env.COOKIE_DOMAIN } }
    : {}),
},
...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
  ? { socialProviders: { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } } }
  : {}),
onAPIError: { errorURL: `${env.BETTER_AUTH_URL}/login` },
```

The new prefix matters: after the domain rename, browsers will hold
host-only `__Secure-better-auth.session_token` cookies on each app host.
A differently named cookie can never be confused with those.
`/sign-in/social` leaves `DISABLED_AUTH_PATHS` only when Google is
configured.

## 9. Local development

Cookies ignore ports, so every dev server on `localhost` shares one cookie
jar. With `COOKIE_DOMAIN` unset the session cookie is host-only on
`localhost` and behaves like the production parent-domain cookie. No
`/etc/hosts` entries or local TLS are needed.

Ports: sprint-diary 5173, tidemark 5174, sandglass 5175, poker 4200 (Worker
8787), accounts **5176**, home to be confirmed.

Two ways to run an app:

1. **Solo (default).** The app's dev server starts a fake accounts Worker
   beside it (`packages/accounts/testing/fake-accounts-worker.mjs`, plain
   JS, in-memory users and sessions) as an auxiliary Worker: Vite plugin
   `auxiliaryWorkers` for the three React apps, a second `-c` config for
   Poker's `wrangler dev`. `/api/auth/login` redirects to the app's own
   `/api/auth/dev-login`, a server-rendered form from
   `@workspace/accounts/app` (email, optional name) that calls the fake's
   `devSignIn`. The real `AccountsService` has no such method, and the
   route is only mounted when the bound service reports itself as the fake,
   so there is nothing to misconfigure in production.
2. **Suite.** Run `pnpm --filter accounts dev` and set
   `ACCOUNTS_URL=http://localhost:5176` plus `ACCOUNTS_FAKE=0` in the app's
   `.dev.vars`. The app's `ACCOUNTS` binding then resolves to the running
   accounts dev server through the local dev registry. Sign-in emails print
   to the accounts console (or the dev mailbox). Because apps no longer bind
   the identity database, there is no local D1 state to share.

`BETTER_AUTH_SECRET` is needed only in `apps/accounts/.dev.vars`.

## 10. Tests

- `packages/accounts/test` (workerd, as now): existing auth, email-template,
  rate-limit-key and safe-next tests; new: `appForUrl` / return validation
  (wrong scheme, credentials, `//evil`, backslashes, look-alike hosts such
  as `tidemark.deskdrawer.work.evil.com`, unknown subdomain, dev origins
  refused in production); cookie attributes with and without
  `COOKIE_DOMAIN`; the return row is written, consumed once and
  re-validated; Google routes 404 when unconfigured.
- `apps/accounts/test/api`: the sign-in tests that live in
  `apps/sprint-diary/test/api` today (`auth.test.ts`, `email.test.ts`,
  `turnstile.test.ts`, the auth half of `hardening.test.ts`) and
  `apps/tidemark/test/api/auth.test.ts` move here once, instead of existing
  per app. New: `/api/continue` (no session, bad destination, good);
  branding per app in the sent email; `AccountsService` RPC contract
  (`getSession` null for unverified users, renewed cookie relayed, `signOut`
  expires the right cookie, `getUsers` cap); Google callback against a
  stubbed token endpoint, including the unverified-email refusal and
  linking to an existing user.
- App API tests: bind the fake accounts Worker as an auxiliary Worker in
  each `vitest.config.ts`. `test/helpers.ts` gets a session from
  `env.ACCOUNTS.devSignIn(email)` instead of the magic-link round trip.
  Each app keeps: 401 without a session, the `/api/auth/login` redirect
  (own origin, `next` sanitised), sign-out relays the cookie, cross-site
  POST refused. Sprint Diary adds: projection row upserted, foreign keys
  hold. Poker's `worker-tests`: gate accepts/refuses by RPC result and
  quick rooms never call the service.
- A shared contract test runs the same assertions against the fake and the
  real `AccountsService`, so the fake can't drift.
- Playwright: Tidemark and Sandglass helpers sign in through
  `/api/auth/dev-login` (fake). New suite in `apps/accounts/e2e` drives the
  real pages with the dev mailbox: code, link, link opened in a second
  browser context, wrong-account warning, resend, signup with a name. One
  cross-app spec (accounts + Tidemark dev servers): visit a deep link signed
  out, sign in, land on the deep link, sign out, confirm a second app's API
  now answers 401.
- Angular specs for `sign-in.ts`, `confirm.ts`, `turnstile.ts` are deleted
  with the components; `auth.service.spec.ts` and `auth.guard.spec.ts` are
  rewritten around `fetchSession` / `goToLogin`.

## 11. Changes file by file

### `packages/accounts`

| File                                                                    | Change                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/apps.ts` (new)                                                     | Registry, `appForUrl`, `validateReturnTo`. Export `./apps`.                                                                                                                                                                                                                                                                                                                                               |
| `src/service/api.ts` (new)                                              | `AccountsApi` and result types. Export `./service`.                                                                                                                                                                                                                                                                                                                                                       |
| `src/app/index.ts`, `middleware.ts`, `routes.ts` (new)                  | `requireUser` (RPC), `sameOriginOnly`, `appAuthRoutes()`, dev-login page, re-export of errors. Export `./app`.                                                                                                                                                                                                                                                                                            |
| `src/server/errors.ts`, `encoding.ts`                                   | Unchanged; also re-exported from `./app`.                                                                                                                                                                                                                                                                                                                                                                 |
| `src/server/auth.ts`                                                    | Cookie prefix and domain; Google when configured; `Branding` per request from the return row; `sendMagicLink` writes the return row; `before` hook validates `metadata.returnTo`; drop `EMAIL_PROOF_PATHS` assumption that only two paths create users (add the Google callback); account-create hook blanks provider tokens; `AccountsBindings` gains `COOKIE_DOMAIN`, `GOOGLE_*`, `EMAIL_FROM_ADDRESS`. |
| `src/server/routes.ts`                                                  | `confirm-link` returns `redirect`, drops the per-product domain undo; add `/continue` helper and Google routes; `publicAccountsConfig` gains `google` and `app`.                                                                                                                                                                                                                                          |
| `src/server/middleware.ts`                                              | `requireUser` (better-auth flavour) removed; `authRateLimit` stays.                                                                                                                                                                                                                                                                                                                                       |
| `src/server/service.ts` (new)                                           | `createAccountsService(auth)`: the four RPC methods, used by `apps/accounts`.                                                                                                                                                                                                                                                                                                                             |
| `src/server/email.ts`, `email-templates.ts`                             | `EMAIL_FROM_ADDRESS` + display name; `accent`.                                                                                                                                                                                                                                                                                                                                                            |
| `src/client/core.ts`                                                    | Add `fetchSession`, `signOut`, `updateName`, `goToLogin`. Pending-sign-in helpers stay (used by the login SPA).                                                                                                                                                                                                                                                                                           |
| `src/client/index.ts`, `vanilla.ts`                                     | `index.ts` stays for the login SPA; `vanilla.ts` deleted.                                                                                                                                                                                                                                                                                                                                                 |
| `testing/fake-accounts-worker.mjs`, `testing/wrangler.fake.jsonc` (new) | The fake. Export `./testing`.                                                                                                                                                                                                                                                                                                                                                                             |
| `README.md`, `package.json` exports                                     | Updated.                                                                                                                                                                                                                                                                                                                                                                                                  |

### `apps/accounts` (new)

`wrangler.jsonc`, `package.json`, `vite.config.ts` (port 5176),
`public/_headers` (CSP allowing Turnstile; `/auth/confirm` no-store and
no-referrer), `src/worker/index.ts` (Hono app + `AccountsService`),
`src/worker/env.ts`, `src/client/` (login, signup, confirm pages ported from
`apps/tidemark/src/client/pages/AuthPages.tsx` and `useTurnstile.tsx`, plus
the Google button), `test/`, `e2e/`, `.dev.vars.example`, `.dev.vars.e2e`,
`README.md`.

### Each React app (`sprint-diary`, `tidemark`, `sandglass`)

- Delete `src/client/pages/AuthPages.tsx`, `src/client/hooks/useTurnstile.tsx`,
  `src/client/lib/auth-client.ts`, auth CSS, `src/worker/auth.ts`,
  the Turnstile part of `src/worker/routes/config.ts`.
- `src/client/router.tsx`: `/sign-in`, `/sign-up`, `/auth/confirm` become
  redirect stubs. `RequireAuth.tsx`, landing-page buttons, the global 401
  handler in `main.tsx`: `goToLogin(...)`.
- Settings/profile: `signOut()` and `updateName()` from `client/core`; clear
  local state on user change.
- `src/worker/app.ts`, `middleware.ts`, `env.ts`: `appAuthRoutes()`,
  `requireUser` from `./app`, `ACCOUNTS: Service<…>` binding; every
  `@workspace/accounts/server` import becomes `@workspace/accounts/app`.
- `wrangler.jsonc`, `.dev.vars.example`, `.dev.vars.e2e`, `vitest.config.ts`,
  `vite.config.ts` (auxiliary fake), `public/_headers` (drop Turnstile
  hosts, add `Origin-Agent-Cluster`), `package.json` (drop `better-auth`),
  `test/helpers.ts`, `e2e/helpers.ts`, README.
- Sprint Diary only: projection upsert in `middleware.ts`;
  `ProfileDialog.tsx` uses `updateName`; `src/worker/db/schema.ts` keeps
  importing `users` from `@workspace/accounts/schema`; its auth API tests
  move to `apps/accounts`.

### `apps/planning-poker`

- Delete `src/app/auth/sign-in.ts`, `confirm.ts`, `turnstile.ts`,
  `sign-in-fields.ts`, `auth-client.ts` and their specs; `auth-shell.ts` if
  nothing else uses it.
- `auth.service.ts`: `fetchSession`, `signOut`, `updateName`, `goToLogin`;
  no lazy better-auth chunk. `auth.guard.ts`: `goToLogin(state.url)`.
  `app.routes.ts`: stubs for `sign-in` and `auth/confirm`.
- `party/api/auth.ts` deleted; `party/api/app.ts`, `env.ts`, `teams.ts`
  (`getUsers` instead of `store.userNames(ACCOUNTS_DB, …)`), `store.ts`,
  `party/gate.ts` (RPC).
- `wrangler.jsonc`, `.dev.vars.example`, `scripts/dev-setup.mjs` (no secret
  to generate), `package.json` (`dev` passes the fake's config),
  `party/vitest.worker.config.ts`, `worker-tests/helpers.ts`, `CLAUDE.md`,
  README.

### Repo root

- `.github/workflows/ci.yml`: an `accounts` deploy job (migrations not run
  from it until M7; ensure-secrets; deploy) that the app deploy matrix
  `needs`; trimmed secrets per 7.4; `pnpm --filter accounts run e2e`.
- `README.md` "One account, every product": rewritten.
- `scripts/ensure-secrets.ts`: unchanged.

## 12. Milestones

Agents: **A** (accounts package and Worker), **B** (login SPA, then apps),
**C** (apps). Shared files (`pnpm-lock.yaml`, `ci.yml`, root `README.md`,
`packages/accounts/package.json`) belong to A throughout; B and C never run
an install that rewrites the lockfile and ask A for dependency changes.

**M0 — Spikes (A, before anything else; half a day).**
1. Service-binding RPC to a named `WorkerEntrypoint` between two separate
   dev servers (Vite plugin ↔ Vite plugin, and `wrangler dev` ↔ Vite) via
   the dev registry. If it doesn't work, suite mode falls back to running
   the app with the real accounts Worker as an auxiliary Worker and the
   login SPA from a build.
2. An auxiliary plain-JS Worker with an entrypoint in
   `@cloudflare/vitest-plugin` 1.4.12 and in the Vite plugin, including
   Poker's TS 6 build typing the binding from `./service` types only.
3. `crossSubDomainCookies` output: exact `Set-Cookie` strings for sign-in,
   renewal and sign-out, and that relaying them from another host works in
   Chrome, Firefox and Safari. Measure RPC overhead on a deployed pair.

**M1 — Contract (A, serial; everyone waits for this).**
`src/apps.ts`, `src/service/api.ts`, `src/app/*`, `testing/*`, client-core
additions, package exports, with tests. After M1 the app-side API is frozen.

**M2 — Accounts Worker and login pages (parallel).**
- A: `packages/accounts/src/server/*` changes, `apps/accounts/src/worker`,
  wrangler config, API tests, CI job.
- B: `apps/accounts/src/client`, `_headers`, e2e suite. Touches nothing
  under `src/worker` or `packages/`.
- C can start M3 now: apps only need M1 and the fake.

**M3 — Apps (parallel, one directory each, no overlap).**
- C: `apps/tidemark`, then `apps/sandglass` (near-identical auth code).
- B (after M2): `apps/planning-poker`.
- A (after M2): `apps/sprint-diary`, including the projection, and moving
  its auth tests to `apps/accounts`.
- The home app adopts the same contract whenever its team is ready.
- Each app includes the GET side-effect audit and the user-switch cache
  clearing from sections 4 and 5.

**M4 — Integration (A).** Cross-app Playwright spec, lockfile prune, root
README, `packages/accounts/README.md`, CI wiring, rollout checklist run on a
staging pair if one exists.

**M5 — Rollout** (section 13).

**M6 — Google (A or B; any time after M2, independent of M3).** Config
switch, routes, button, hooks, tests, console setup. Only touches
`packages/accounts/src/server`, `apps/accounts`.

**M7 — Identity database split (later, optional; one agent).** Section 6.5
step 2.

**M8 — Passkeys (separate plan).** Section 14.

## 13. Rollout and migration

Existing sessions: the domain rename already orphans every cookie (they
belong to `yehudardevelopment.com` hosts). Central login then orphans the
per-app cookies set on the new hosts in between. So people sign in once
after the rename and once more after their app's cutover, unless the two
ship close together; shipping M5 soon after the rename is the cheapest way
to make that a single sign-in. A cookie-upgrade shim was considered and
dropped: it would put the four old per-app secrets into the accounts Worker
to save one emailed code per person.

The rollout is per app and reversible:

1. Manual setup (below).
2. Deploy `accounts`. Nothing uses it yet. Verify `/login`, an email, the
   confirm page and `/api/continue` to the home URL.
3. Cut over one low-risk app (Sandglass). Old and new apps coexist: old ones
   keep their own cookie and still write to the identity tables through
   better-auth, which is harmless.
4. Cut over the others one at a time; Sprint Diary last (projection).
5. After the last one: `DELETE FROM sessions` on `visualdiary` to drop the
   unreachable per-app sessions (anyone signed in centrally signs in once
   more; or delete only rows older than the first cutover), delete the old
   secrets from the four Workers, remove their Turnstile hostnames.
6. Rollback for an app: redeploy its previous version. Its secrets are still
   there until step 5, so don't run step 5 until everything has been stable
   for a few days.

### Manual steps

Cloudflare:

- DNS/zone `deskdrawer.work` exists (rename work). The `accounts` custom
  domain is created by the first deploy; the CI token already needs
  **Zone → DNS → Edit** on the zone.
- Turnstile: add hostname `accounts.deskdrawer.work` to the existing widget
  (site key `0x4AAAAAAFw-N10SYlcMKbpl`) or create a new one; put the site key
  in `apps/accounts/wrangler.jsonc` and run
  `wrangler secret put TURNSTILE_SECRET_KEY` in `apps/accounts`. Remove the
  app hostnames after step 5.
- `wrangler secret put RESEND_API_KEY` in `apps/accounts` (CI warns until it
  exists). `BETTER_AUTH_SECRET` is generated by CI.
- Review DNS for anything under `deskdrawer.work` that isn't one of these
  Workers (5.4).

Resend:

- `mail.deskdrawer.work` verified (rename work). Turn off click tracking and
  open tracking for the domain.

Google Cloud (M6 only): the console steps are in section 17.1.

## 14. Passkeys

- Ceremonies happen only on the login origin, so there is one place to
  register and one place to sign in, and apps need nothing.
- **rpID `deskdrawer.work`**, expected origin
  `https://accounts.deskdrawer.work` only. The registrable domain as rpID
  keeps passkeys valid if the login pages ever move (to the apex, say) and
  allows an in-app re-authentication step later by adding that origin to
  the expected list. The narrower rpID `accounts.deskdrawer.work` would tie
  every passkey to that hostname for good. With the wide rpID any subdomain
  page can _ask_ for an assertion, but the server rejects assertions whose
  origin isn't on the expected list, so 5.4 is still the control that
  matters.
- Local dev: rpID `localhost`, origin `http://localhost:5176`.
- **Shipped in M8** with `@better-auth/passkey` 1.7.29 (it runs under
  workerd; docs/accounts/passkeys-research.md). The RP ID is the
  `PASSKEY_RP_ID` var in `apps/accounts/wrangler.jsonc`; the expected
  origin is `BETTER_AUTH_URL`'s and nothing else. User verification and
  resident keys are required, attestation is `none`, the signature counter
  is not enforced. The `passkeys` table is migration `0003_passkeys` in
  `apps/sprint-diary/migrations` (it moves with the rest at M7). The
  plugin's own endpoints are unreachable; the accounts Worker wraps them
  under `/api/auth/passkey/*` (packages/accounts/README.md).
- Passkey management (add, rename, remove) needs a signed-in page on the
  accounts origin. That same page is where "sign out everywhere" and linked
  Google accounts would live.
- The login form's email field carries `autocomplete="email webauthn"`,
  so passkey autofill needed no layout change.

## 15. Open questions for the owner

1. The suite's display name in emails and on the login page ("Desk Drawer"
   is a placeholder), and an accent colour per app.
2. Is suite-wide sign-out acceptable? (It is inherent to the shared cookie.)
3. Ship central login close enough to the rename that people sign in once,
   or accept two sign-ins?
4. Should the home app offer `deskdrawer.work/login` as a redirect?

## 16. M0 findings

Run on 2026-12-03 against better-auth 1.7.29, wrangler 4.156.2,
`@cloudflare/vite-plugin` 1.67.0 (miniflare 5.20261101), `@cloudflare/vitest-plugin`
1.4.12, workerd 1.20261101, Chromium 1243 (Playwright 1.63). Nothing was
deployed, so the deployed RPC latency and the Firefox/Safari cookie checks
are still open (16.6).

### 16.1 Owner decisions (section 15)

1. The suite is called **Desk Drawer** (`SUITE_NAME`; the home app's
   registry name). It replaces "Yehudar Development" in the accounts
   package. Accent colours are the tool identity colours from
   `docs/home/design.md` 4.2; the home app uses the brass pull.
2. Suite-wide sign-out is accepted.
3. Central login ships with the domain rename. Nothing is deployed yet, so
   section 13's per-app coexistence is only a safety net, not a phase.
4. The home app redirects `deskdrawer.work/login` to the accounts origin and
   is in the registry as `https://deskdrawer.work`.

### 16.2 Service bindings between dev servers (spike 1)

- **Vite ↔ Vite works** through the dev registry. A call made while the
  other server is still starting fails once with "Network connection lost".
- **`wrangler dev` ↔ Vite does not work out of the box.** wrangler 4.156
  keeps its registry in `~/.config/.wrangler/registry`; the Vite plugin's
  miniflare uses `~/.config/cloudflare/dev-registry/v5`. Each side answers
  `Worker "accounts" not found. Make sure it is running locally.` Setting
  `CLOUDFLARE_DEV_REGISTRY_PATH=$HOME/.config/cloudflare/dev-registry/v5`
  (honoured by both) or `WRANGLER_REGISTRY_PATH` (wrangler only) to that
  directory fixes it; both directions were checked (Poker's `wrangler dev`
  calling an accounts Vite server, and the reverse).
- A missing service fails the RPC call with the "not found" error above.
  `requireUser` and `sessionFor` turn any RPC failure into 503
  `accounts_unavailable`, never into "signed out".
- An auxiliary Worker named `accounts` inside an app's Vite server stays
  local: the Vite plugin registers only its entry Worker, and a local Worker
  wins over a registered one. So every app can run its own fake without
  colliding with other apps or with a running real accounts server.
  `wrangler dev -c app -c fake` (Poker's solo mode) does register both
  Workers, in wrangler's own registry; harmless today, since nothing else
  uses that registry once the path above is set for suite mode.
- Local RPC between two dev processes took 3–8 ms per call. That is the
  local proxy, not a production figure.

**Change to section 9:** the solo/suite switch can't live in `.dev.vars`
(`ACCOUNTS_FAKE=0`): the auxiliary fake is chosen in `vite.config.ts` when
Vite starts, and Vite's config doesn't read `.dev.vars`. Use a process
environment variable read by `vite.config.ts`, e.g. a `dev:suite` script
that sets `ACCOUNTS_MODE=suite` (no auxiliary fake), with `ACCOUNTS_URL` in
`.dev.vars` as before. Poker's `dev:suite` runs `wrangler dev` without the
fake's `-c` and with `CLOUDFLARE_DEV_REGISTRY_PATH` set as above.

### 16.3 The fake as an auxiliary Worker (spike 2)

- vitest-pool-workers 1.4.12: `cloudflareTest({ wrangler: { configPath },
  miniflare: { workers: [fakeAccountsWorker()] } })` works, and the app's
  own wrangler `services` entry (`service: "accounts"`, `entrypoint:
  "AccountsService"`) resolves to it. `packages/accounts`' tests now run
  this way (`test/wrangler.test.jsonc`).
- The Vite plugin (`auxiliaryWorkers: [{ configPath:
  FAKE_ACCOUNTS_WRANGLER_CONFIG }]`) and `wrangler dev -c wrangler.jsonc -c
  <fake config>` both serve the fake's entrypoint to the app's binding.
- A Worker module may export only handlers and entrypoints: exporting a
  string constant from the fake made workerd refuse to start the whole test
  pool.
- An RPC method that throws: `await expect(stub.method()).rejects` leaves
  workerd's RpcPromise unhandled, and vitest reports an unhandled rejection
  (tests still pass). Await it in `try`/`catch` instead. workerd also logs
  the callee's throw as "uncaught exception" locally. So the real
  `AccountsService` should return error results (like `updateName`) and
  throw only on programming errors (`getUsers` over the cap).
- Typing: `Service<typeof AccountsService>` would make every app import the
  class from `apps/accounts`, and workers-types v5's `Service<T>` only
  accepts WorkerEntrypoint-branded types. Apps declare
  `ACCOUNTS: AccountsApi` (from `./service`, types only) instead; every
  method takes and returns plain data, so the stub matches structurally.
  Planning Poker's party build (TypeScript 6.0.3) compiles
  `@workspace/accounts/app` and `./service` used that way. Poker's own
  vitest 4.1.12 worker tests with the auxiliary fake were not run (M3).

### 16.4 `crossSubDomainCookies` in better-auth 1.7.29 (spike 3)

Run in workerd against the identity migrations with `cookiePrefix:
"deskdrawer"`, `useSecureCookies`, `crossSubDomainCookies: { enabled: true,
domain: "deskdrawer.work" }`. The section 8 config is valid as written; the
option only sets `Domain` on every auth cookie (no other behaviour in
1.7.29). The server API option is `returnHeaders: true` (section 2.1 says
"asResponse-style"): `auth.api.getSession({ headers, returnHeaders: true })`
returns `{ headers, response }`.

Production (`https://accounts.deskdrawer.work`):

```
sign-in:  __Secure-deskdrawer.session_token=<token>.<sig>; Max-Age=2592000; Domain=deskdrawer.work; Path=/; HttpOnly; Secure; SameSite=Lax
renewal:  (identical to sign-in: same token, Max-Age restarted)
sign-out: __Secure-deskdrawer.session_token=; Max-Age=0; Domain=deskdrawer.work; Path=/; HttpOnly; Secure; SameSite=Lax
          __Secure-deskdrawer.session_data=; Max-Age=0; Domain=deskdrawer.work; Path=/; HttpOnly; Secure; SameSite=Lax
          __Secure-deskdrawer.dont_remember=; Max-Age=0; Domain=deskdrawer.work; Path=/; HttpOnly; Secure; SameSite=Lax
```

Local dev (`http://localhost:5176`, no `COOKIE_DOMAIN`): the same names
without `__Secure-`, and no `Domain` or `Secure`.

- `getSession` sends a cookie only on renewal (session `updatedAt` older
  than `updateAge`, one day); otherwise none.
- `auth.api.signOut({ headers, returnHeaders: true })` server-side returns
  the same three expiring cookies, with or without a session, and deletes
  the session row. The RPC `signOut` returns all three; apps relay all.

### 16.5 Relaying in Chromium (spike 3, browser half)

A local HTTPS server answering as `deskdrawer.work`, `accounts.`,
`tidemark.` and `sandglass.` (self-signed certificate, host-resolver rules),
driven by Playwright's Chromium:

- The cookie set by `accounts.` on a same-origin `fetch` is stored for
  `.deskdrawer.work` and sent to the apex, both apps and back to `accounts.`.
- The renewal header relayed verbatim by `sandglass.` from its own `fetch`
  response updated the cookie's expiry (600 s → 30 days).
- The sign-out header relayed by `tidemark.` removed the cookie; the next
  request to `sandglass.` carried none.
- `tidemark./api/auth/login` → `accounts./login?return_to=…` and
  `accounts./api/continue` → `tidemark./entries/7` kept the destination.
- **A 302 whose `Location` has no fragment keeps the original fragment**:
  `tidemark./api/auth/confirm#token=abc123` landed on
  `accounts./auth/confirm#token=abc123`. So an app's old `/auth/confirm`
  page can forward with `location.replace("/api/auth/confirm" + hash)` and
  needs no build-time `ACCOUNTS_URL` (16.7).
- A POST from `sandglass.` to `tidemark.` arrived with `Sec-Fetch-Site:
  same-site` and the session cookie: exactly what `sameOriginOnly` refuses.
- On `localhost`, a cookie set by port 5176 was sent to port 5174 (cookies
  ignore ports), as section 9 assumes.

### 16.6 Still open

- RPC overhead on a deployed pair, and the cookie checks in Firefox and
  Safari: on the first deploy (M5), before any app is cut over.
- ~~The home app's dev port~~: settled in M4 as 5172 (dev server) and 5197
  (Playwright); the registry lists both.

### 16.7 The contract as frozen in M1

Changes from sections 2.1, 2.2, 2.4 and 10, all in `packages/accounts`:

- **Registry** (`./apps`): `devPort` became `devPorts` (Tidemark and
  Sandglass also list their Playwright ports, Poker lists 4200 and 8787),
  and each app has `accentText` (≥ 4.5:1 against white, for text and
  white-label buttons) next to `accent` (the mark colour). Also exported:
  `SUITE_NAME`, `HOME_APP`, `appById`, `appForOrigin`, `homeUrl`,
  `RETURN_TO_MAX_LENGTH`, and `validateReturnTo` returning `{ app, url,
  valid }`.
- **RPC** (`./service`): `AccountsApi` gained `kind(): "accounts" | "fake"`,
  which is how `appAuthRoutes()` decides whether to serve the dev sign-in
  form. `updateName` returns `{ ok: true, user } | { ok: false, error:
  "unauthorized" | "invalid_name", message }`. `getUsers` dedupes, leaves
  out unknown ids and rejects more than 100. `FakeAccountsApi` adds
  `devSignIn(email, { name?, renew? })` returning `{ user, setCookie,
  cookie }`; `renew: true` makes every `getSession` return a cookie, to test
  relaying.
- **App routes** (`./app`, `appAuthRoutes()` at `/api/auth`): besides
  `GET /session`, `POST /sign-out`, `POST /update-user` and `GET /login`,
  there are `GET /confirm` (302 to `${ACCOUNTS_URL}/auth/confirm`; the
  browser carries `#token`) and `GET|POST /dev-login` (fake only, 404
  otherwise). With the fake bound, `/login` and `/confirm` go to
  `/dev-login`. If `kind()` fails, the routes behave as for the real
  service.
- **Middleware**: `requireUser` relays renewal cookies on every response
  (including error responses from the app's `onError`) and answers 503
  `accounts_unavailable` when the service fails. `sessionFor(accounts,
  requestOrHeaders)` is the same check outside Hono (Poker's WebSocket
  gate). `loginUrl(env, next, { mode })` and `withSetCookies(response,
  values)` are exported too.
- **Browser** (`./client/core`): `fetchSession()` (throws
  `AccountsRequestError` when it can't tell, status 0 offline), `signOut()`,
  `updateName(name)`, `loginPath(next, { mode })`, `goToLogin(next?, {
  mode })` (defaults to the current page), `forwardConfirmLink()` and
  `noteSignedInUser(id)` (true when another user was last signed in on this
  origin: clear local caches, section 4).
- **Testing** (`./testing`): `fakeAccountsWorker()`,
  `FAKE_ACCOUNTS_WORKER_PATH`, `FAKE_ACCOUNTS_WRANGLER_CONFIG`,
  `ACCOUNTS_SERVICE_BINDING`, `FAKE_COOKIE_NAME`. The fake's cookie is
  `deskdrawer-fake.session_token`, never mistaken for a real one.
- **App tsconfigs** (M3): the React apps' composite projects list the
  package directories they compile, or `tsc -b` fails with TS6307. A worker
  tsconfig using `./app` needs `packages/accounts/src/app`,
  `src/service`, `src/server` (for `errors.ts` and `encoding.ts`) and
  `src/client/safe-next.ts`; `src/client/session.ts` imports nothing outside
  `src/client`, so browser tsconfigs need no change.
- Additive only: `./server`'s `requireUser`, `./client/vanilla` and
  `./client` stay until the last app is cut over (M4), so no app breaks in
  between.

### 16.8 The login origin's HTTP API (M2, frozen for the login SPA)

What the login pages in `apps/accounts/src/client` call. All on the
accounts origin (`https://accounts.deskdrawer.work`, locally
`http://localhost:5176`), same-origin `fetch`, JSON bodies. Every error is
`{ "error": { "code": string, "message": string } }` (the Worker rewrites
better-auth's own `{ code, message }` into this shape); `message` is
written for people and safe to show. A 429 is always
`{ code: "rate_limited" }`.

| Request                                                                                                                | Success                                                                                                                                                                                                           | Errors (status, code)                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/config?return_to=<absolute URL>`                                                                             | 200 `{ turnstileSiteKey: string \| null, google: boolean, app: { id, name, accent, accentText }, returnTo: string }`                                                                                              | none. An invalid or missing `return_to` gives the home app and its URL. A later `passkeys?: boolean` is optional; missing means false.                                         |
| `POST /api/auth/sign-in/magic-link` `{ email, name?, metadata: { returnTo } }`, header `X-Turnstile-Token`             | 200 `{ status: true }`, the same whether or not the address has an account. Sends one email (link + code) branded for `returnTo`'s app.                                                                           | 400 `domain_restricted`; 400 `VALIDATION_ERROR` (bad email); 403 `captcha_failed`; 503 `captcha_unavailable`; 429                                                              |
| `POST /api/auth/sign-in/email-otp` `{ email, otp, name? }` (`name` in sign-up mode; used only when the account is new) | 200 `{ email }` + session cookie. Then `location.replace("/api/continue?return_to=" + encodeURIComponent(returnTo))`.                                                                                             | 400 `INVALID_OTP` (wrong, or used up); 400 `OTP_EXPIRED`; 403 `TOO_MANY_ATTEMPTS`; 400 `domain_restricted`; 429. The login SPA words these (`lib/messages.ts`).                |
| `POST /api/auth/confirm-link` `{ token }` (same-origin only)                                                           | 200 `{ email, redirect }` + session cookie. `redirect` is the validated destination stored with the link (home if none). `location.replace(redirect)` unless `email` differs from the one this browser asked for. | 400 `INVALID_TOKEN` and other link codes, all with the message "This link has already been used or has expired."; 400 `domain_restricted`; 403 `forbidden` (cross-origin); 429 |
| `GET /api/continue?return_to=<absolute URL>` (a navigation, not `fetch`)                                               | 302 to the validated destination when signed in; else 302 to `/login?return_to=…`.                                                                                                                                |                                                                                                                                                                                |
| `GET /api/auth/session`                                                                                                | 200 `{ user: { id, email, name } \| null }`                                                                                                                                                                       |                                                                                                                                                                                |
| `POST /api/auth/sign-out` (same-origin only)                                                                           | 200 `{ ok: true }` + expiring cookies (suite-wide)                                                                                                                                                                | 403 `forbidden`                                                                                                                                                                |
| `POST /api/auth/update-user` `{ name }` (same-origin only)                                                             | 200 `{ user: { id, email, name } }`, the name trimmed. Renames the account in every app.                                                                                                                          | 400 `invalid_name`; 401 `unauthorized`; 403 `forbidden`                                                                                                                        |
| `POST /api/auth/revoke-sessions` (same-origin only)                                                                    | 200 `{ ok: true }`. Ends every session of the account, on every device ("Sign out everywhere"); then call `/sign-out` to expire this browser's cookie.                                                            | 401 `unauthorized`; 403 `forbidden`                                                                                                                                            |
| `GET /api/auth/magic-link/verify?token=…`                                                                              | 302 to `/auth/confirm#token=…` (old-style links)                                                                                                                                                                  |                                                                                                                                                                                |
| `GET /api/auth/dev-mailbox?to=<email>` (local and e2e only)                                                            | 200 `{ to, subject, html, text }`, the last email to that address                                                                                                                                                 | 404 elsewhere, or no email                                                                                                                                                     |

Pages the SPA serves: `/login?return_to=…[&mode=signup]` (with
`mode=signup` it asks for a name and sends it as `name`) and
`/auth/confirm#token=…` (the emailed link; strips the fragment with
`takeLinkToken()`, requests nothing until **Sign in** is pressed). The
login page keeps `{ email, next: returnTo }` with `rememberPendingSignIn()`
for the confirm page; on the accounts origin `next` holds the absolute
`returnTo`, so read it back from storage directly rather than through
`readPendingSignIn()`'s `safeNext`. The Turnstile widget is shown only when
`turnstileSiteKey` is non-null; its hostname is the accounts origin's.

Local dev: `pnpm --filter accounts dev` serves on port 5176 with the
login SPA and this API. Playwright (`.dev.vars.e2e`, `DEV_MAILBOX=1`)
reads emails from the dev mailbox. Valid local destinations are the
registry's `http://localhost:<devPort>` origins (16.7).

### 16.9 M2 notes (the accounts Worker)

- **Where the code is.** The login origin's logic is in
  `packages/accounts/src/central` (`@workspace/accounts/central`): the
  routes of 16.8, `createCentralAuth`, the `AccountsService` methods
  (`createAccountsService`) and the return row (`return-to.ts`). It sits on
  `src/server`, which only gained hooks (`AccountsOptions.central`,
  `confirmLink(c, redirectFor)`, `senderOf`, the email accent). Nothing in
  `src/server` imports `src/apps.ts` or `src/service`, so apps still on
  `./server` keep compiling with their existing `tsconfig.worker.json`
  includes.
- **Identity migrations.** Section 8 is followed as written: the accounts
  Worker binds the existing `visualdiary` database, whose `0000_init`
  mixes identity and Sprint Diary tables, and Sprint Diary's deploy keeps
  applying `apps/sprint-diary/migrations`. A new database now would
  orphan every user id the apps store. The physical move is M7.
- **CI.** `deploy-accounts` runs after `check` and `e2e` and before the
  product matrix (whose service bindings need the entrypoint). It creates
  BETTER_AUTH_SECRET and runs no migrations. As each app is cut over, its
  matrix entry drops `BETTER_AUTH_SECRET` and `RESEND_API_KEY` (Planning
  Poker's has). The e2e job runs `pnpm --filter accounts --if-present run e2e`;
  adding the `e2e` script to `apps/accounts/package.json` turns it on.
- **Bad email.** `POST /api/auth/sign-in/magic-link` with a malformed
  address is 400 `VALIDATION_ERROR` in 1.7.29 (tested), as 16.8 says.
- **Fake as an auxiliary Worker.** `fakeAccountsWorker()` now sets
  `modulesRoot` to its own folder. Without it, a config outside the
  package fails at startup with only "internal error", then "no such named
  entrypoint". Apps can drop their local `modulesRoot` workaround.
- **TS2883.** A composite `tsc -b` that compiles `createAccountsAuth` needs
  `zod` resolvable from the app (a dependency), so the declaration can name
  zod's types. The products had it already; `apps/accounts` lists it for
  this alone.
- **Stale build info.** After changing which files a project includes,
  delete `node_modules/.tmp/*.tsbuildinfo` before trusting a `tsc -b`
  failure. A stale one kept reporting TS2883 after it was fixed.
- **The login origin as a destination.** Its own pages (say `/account`)
  are valid `return_to` targets, branded as the home app, but only on the
  accounts Worker (`AppMatchOptions.loginOrigin`) and never `/api/*`,
  `/login` or `/auth/*`. Apps validating their own redirects don't accept it.
- **Account page endpoints** (16.8): `update-user` and `revoke-sessions`
  joined the API at B's request. `email-otp` already accepted `name`.

### 16.10 M6 notes (Sign in with Google)

- **Switch.** `googleConfigured(env)`: both `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET` set and non-blank (both are secrets). Otherwise
  the provider isn't registered, `/api/config` says `google: false`, and
  every Google route below is 404. Code: `packages/accounts/src/server/google.ts`
  (provider) and `src/central/google.ts` (routes).
- **Routes** (login origin, under `/api/auth`):

  | Request                                                    | Success                                                                                   | Errors                                                              |
  | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
  | `POST /sign-in/social` `{ provider?: "google", returnTo }` | 200 `{ url }` (Google's consent page) + state cookie. Only `returnTo` is read.            | 404 (off, or another provider); 403 `forbidden` (cross-origin); 429 |
  | `GET /callback/google?code&state` (Google's redirect)      | 302 `/continue?return_to=…&after=google` + session cookie                                 | 302 `/login?return_to=…&error=<code>`                               |
  | `GET /google`                                              | 200 `{ account: { email, connectedAt } \| null, fresh }`                                  | 401                                                                 |
  | `POST /google/link` (same-origin; session under a day old) | 200 `{ url }`; Google comes back to `/account?google=connected` or `?google_error=<code>` | 403 `SESSION_NOT_FRESH`; 409 `google_linked`; 401; 429              |
  | `POST /google/unlink` (same-origin)                        | 200 `{ ok: true }`. Email sign-in always remains.                                         | 404 (none linked); 401                                              |

  `<code>` is one of `access_denied` (cancelled on Google's page),
  `email_not_verified`, `domain_restricted`, `google_expired` (state
  missing, mismatched, replayed or started in another browser),
  `google_in_use` (Connect: that Google account signs in to another
  account) and `google_failed`. Nothing from Google's query string is
  passed on.
- **The destination.** Never sent to better-auth by the page: the Worker
  validates `returnTo` and builds the callback URLs, which live only in
  better-auth's server-side state row; better-auth's own `callbackURL`
  parameter can't be supplied by a client. On the way back the Worker reads
  only the path and `error` of better-auth's redirect and validates the
  destination against the registry again before redirecting. A state
  mismatch still lands on `/login` with the validated destination.
- **Linking.** An existing account with the same address is linked only
  when Google says `email_verified` (Google isn't a trusted provider). An
  unverified address is refused the same way whether or not it has an
  account, and before the domain check, so the answer reveals nothing.
  New accounts take Google's name (trimmed, at most 80 characters; from the
  address when Google has none). `ALLOWED_EMAIL_DOMAINS` applies to Google
  sign-ins and sign-ups (better-auth's `validateUserInfo`, with a backstop
  before the session is created). Connect on the account page may link a
  different verified address (`allowDifferentEmails`); linking emails the
  account ("Google sign-in was added…"), except for an account Google just
  created.
- **Stored.** One `accounts` row per linked Google account: `account_id`
  is Google's `sub`, and the new `email` column holds the address Google
  reported (refreshed at each Google sign-in, shown on the account page).
  A unique index on (`provider_id`, `account_id`) keeps one Google identity
  to one user. Tokens are never stored. The profile comes from Google's
  userinfo endpoint with the access token.
- **Tests.** `apps/accounts/test/api/google.test.ts` (workerd) answers the
  Worker's calls to Google with `e2e/fake-google-core.ts`; the Playwright
  suite runs the same fake as a server (`e2e/fake-google.ts`, port 5195)
  that `.dev.vars.e2e` points the Worker at with `GOOGLE_OAUTH_ORIGIN`,
  honoured only when both it and `BETTER_AUTH_URL` are plain-http
  localhost.

## 17. Deploy checklist

The manual steps from section 13, in the order the owner runs them for the
first deploy of central login (which ships with the domain rename, 16.1).
Commands run from the repo root unless a directory is given; `wrangler`
needs a login (`wrangler login`) or `CLOUDFLARE_API_TOKEN` with the scope
in step 1.

1. **Cloudflare API token** (the `CLOUDFLARE_API_TOKEN` secret of the
   GitHub `production` environment). Template "Edit Cloudflare Workers",
   plus **Account → D1 → Edit** and, with the zone resource including
   `deskdrawer.work`, **Zone → DNS → Edit**. The accounts and home custom
   domains (`accounts.deskdrawer.work`, `deskdrawer.work`,
   `www.deskdrawer.work`) are created by their first deploys with it.
   `CLOUDFLARE_ACCOUNT_ID` sits beside it.
2. **Resend.** Add the domain `mail.deskdrawer.work` and create the DNS
   records Resend lists for it (SPF and DKIM `TXT`, the bounce `MX`) in the
   `deskdrawer.work` zone, DNS only (not proxied). Wait for "Verified". In
   the domain's settings turn **click tracking off** and open tracking off
   (5.4: a tracking CNAME under `deskdrawer.work` would receive the session
   cookie, and tracking rewrites the sign-in link). Create an API key with
   sending access limited to that domain.
3. **Turnstile.** On the existing widget (site key
   `0x4AAAAAAFw-N10SYlcMKbpl`), add the hostname `accounts.deskdrawer.work`,
   or create a widget for it. Put its site key in `TURNSTILE_SITE_KEY` in
   `apps/accounts/wrangler.jsonc` (a commit; empty means no Turnstile).
   Keep the old app hostnames until step 10.
4. **Review the zone.** Every host under `deskdrawer.work` that answers HTTP
   must be one of the Workers; no third-party CNAMEs, nothing dangling
   (5.4).
5. **Secrets for the accounts Worker** (in `apps/accounts`). Before its
   first deploy, `wrangler secret put` offers to create the `accounts`
   Worker; accept.
   - `pnpm exec wrangler secret put RESEND_API_KEY` (the key from step 2).
     Sign-in emails fail until it is set.
   - `pnpm exec wrangler secret put TURNSTILE_SECRET_KEY`, if step 3 set a
     site key.
   - `BETTER_AUTH_SECRET` is CI's; don't set it by hand.
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` only with M6 (17.1).
6. **Deploy, accounts first.** Merge to `main`. CI's `deploy-accounts` job
   runs after `check` and `e2e` and before the product matrix, because every
   product's `ACCOUNTS` binding needs the `AccountsService` entrypoint to
   exist. It applies the identity migrations (step 8), creates
   `BETTER_AUTH_SECRET` if missing and warns if `RESEND_API_KEY` is. The matrix then deploys Sprint Diary
   (and the identity migrations), Tidemark, Sandglass, Planning Poker and
   home. Deploying by hand instead: `pnpm --filter accounts run deploy`
   first, then each app's `deploy`.
7. **Check** (13, step 2, and 16.6): `https://accounts.deskdrawer.work/login`
   loads; an email arrives from `noreply@mail.deskdrawer.work` with a link
   and a code; the link opens `/auth/confirm` and signs in; you land on the
   app you came from, and the home page and a second app show you signed
   in; signing out in one app signs you out of all. Then the open items in
   16.6: RPC latency on the deployed pair, and the cookie in Firefox and
   Safari.
8. **Passkeys (M8).** Nothing to set up: the RP ID is a committed var and
   passkeys need no secret. The one rule is the order: the identity
   migration `0003_passkeys` must be applied to `visualdiary` **before**
   the accounts Worker that serves passkeys is deployed, or every passkey
   request fails on the missing table. CI's `deploy-accounts` job now
   applies the identity migrations itself, before its deploy. By hand:
   `pnpm exec wrangler d1 migrations apply DB --remote` in
   `apps/accounts` (the same migrations directory as Sprint Diary's), then
   `pnpm --filter accounts run deploy`. The migration only adds a table,
   so the running version is unaffected. To check: sign in by email,
   accept "Add a passkey", look for the "A passkey was added" email, sign
   out and sign in with the passkey. `PASSKEY_RP_ID` must never change
   once anyone has a passkey: every passkey is bound to it.
9. **Old-domain redirects.** If the old custom domains
   (`sprintdiary.`, `tidemark.`, `sandglass.`, `poker.yehudardevelopment.com`)
   are still attached to the Workers (Workers & Pages → each Worker →
   Settings → Domains & Routes), remove them. Then, in the
   `yehudardevelopment.com` zone, give each old host a proxied DNS record
   (`AAAA` to `100::`) and one Single Redirect rule: when the hostname is
   `<app>.yehudardevelopment.com`, 301 to
   `https://<app>.deskdrawer.work` with the path, preserving the query
   string. Browsers keep a `#token=…` fragment across the redirect, so a
   sign-in link emailed just before the switch still reaches the central
   confirm page.
10. **Delete the old per-app secrets** after a few days of stable running
    (13, step 6: they are what a rollback would need). CI never deletes
    secrets. In each app directory, `pnpm exec wrangler secret delete <NAME>`:

- `apps/sprint-diary`: `BETTER_AUTH_SECRET`, `RESEND_API_KEY`,
  `TURNSTILE_SECRET_KEY`
- `apps/tidemark`, `apps/sandglass`, `apps/planning-poker`:
  `BETTER_AUTH_SECRET`, `RESEND_API_KEY`

Optionally drop the per-app sessions nobody can reach any more, keeping
the central ones: `pnpm exec wrangler d1 execute visualdiary --remote
   --command "DELETE FROM sessions WHERE created_at < <ms>"` in
`apps/sprint-diary`, with `<ms>` the first central deploy's time in
milliseconds since the epoch. Remove the old app hostnames from the
Turnstile widget, and the old `email.yehudardevelopment.com` domain from
Resend once nothing sends from it.
11. **Web Push on the new origins (Tidemark, Sandglass).** Push permission,
the service worker and the installed PWA belong to an origin, so every
user must allow notifications again on `<app>.deskdrawer.work` (and
reinstall the PWA from there). Subscriptions made on the old origin
still exist in the apps' databases and keep receiving pushes, which
the user can no longer manage from the new origin: delete push
subscriptions created before the cutover (or tell users to turn
notifications off on the old origin first), then tell users to
re-enable reminders.

### 17.1 Sign in with Google (M6)

Optional: until both secrets exist, the Google button isn't shown and every
Google route is 404 (16.10).

1. **Migration first.** The identity migration `0004_google_accounts` (a
   column and a unique index on `accounts`) must be applied to
   `visualdiary` before the accounts Worker with Google is deployed. CI's
   `deploy-accounts` applies the identity migrations first; by hand, run
   `pnpm exec wrangler d1 migrations apply DB --remote` in `apps/accounts`,
   then `pnpm --filter accounts run deploy`. It only adds a column and an
   index, so the running version is unaffected.
2. **Google Cloud project.** At `https://console.cloud.google.com/`,
   create a project (say "Desk Drawer") or pick one.
3. **OAuth consent screen** (Google Auth Platform → Branding, Audience and
   Data access; older consoles: APIs & Services → OAuth consent screen).
   User type **External**. App name **Desk Drawer**; user support email and
   developer contact: an address you read. App home page
   `https://deskdrawer.work`, privacy policy
   `https://deskdrawer.work/privacy`. Authorised domain
   **`deskdrawer.work`**. Scopes: only `openid`, `.../auth/userinfo.email`
   and `.../auth/userinfo.profile` (non-sensitive, so no verification
   review). No logo: a logo makes Google ask for brand verification.
4. **OAuth client** (Clients, or Credentials → Create credentials → OAuth
   client ID). Type **Web application**, name "accounts Worker".
   Authorised redirect URI, exactly
   `https://accounts.deskdrawer.work/api/auth/callback/google`. No
   JavaScript origins: it's a redirect flow. For local development, make a
   second client with `http://localhost:5176/api/auth/callback/google` and
   put it in `apps/accounts/.dev.vars`; never add localhost to the
   production client.
5. **Secrets** on the accounts Worker, from the client's page, in
   `apps/accounts`: `pnpm exec wrangler secret put GOOGLE_CLIENT_ID`, then
   `pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET`. Secrets take effect
   without a redeploy; `/api/config` then answers `google: true`.
6. **Publish.** Audience → **Publish app** (status "In production").
   While it is "Testing", only the listed test users can sign in.
7. **Check.** On `https://accounts.deskdrawer.work/login`, "Sign in with
   Google" opens Google's account chooser naming Desk Drawer, then returns
   to the app you came from. The account page's Sign-in methods shows
   "Connected as …" for Google, and Disconnect removes it. Connecting
   Google to an existing account sends that account an email ("Google
   sign-in was added to your Desk Drawer account").
8. **Turning it off.** `pnpm exec wrangler secret delete GOOGLE_CLIENT_SECRET`
   hides the button and 404s the routes; linked accounts stay, and work
   again when the secret is back. To rotate the secret, add a new one in
   Google Cloud, put it, then delete the old one there.
