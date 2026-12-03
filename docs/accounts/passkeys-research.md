# Passkeys for the shared account system: research

Status: research only, nothing implemented. Written 2026-12-03 against the
repo at `a175f69` (better-auth **1.7.15**, per `packages/accounts/package.json`
and `pnpm-lock.yaml`).

Short answer: use better-auth's own passkey plugin, **`@better-auth/passkey`**,
as a second sign-in method next to the emailed link/code. Set
`rpID: "deskdrawer.work"` from the first passkey ever created, list the exact
origins that may run ceremonies, wrap the sign-in endpoint the same way
`/auth/confirm-link` is wrapped (so the session token never reaches page
scripts), and upgrade the whole better-auth set to ≥ 1.7.16 first (1.7.29 is
current) because 1.7.15's passkey plugin has a published origin/UV bug and the
same security release fixes an email-OTP bug that affects this repo today.

---

## 1. The plugin

### Package and versions

| Thing                 | Fact                                                                                                                                                                                                 | Source                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Package               | `@better-auth/passkey` (server: `@better-auth/passkey`, client: `@better-auth/passkey/client`). Not part of `better-auth/plugins` any more.                                                          | [docs][ba-passkey], package README                                                   |
| Versioning            | Released in lockstep with `better-auth`; peer-depends on `better-auth ^<same version>`, `@better-auth/core`, a pinned `better-call` and `@better-fetch/fetch 1.3.3`. Upgrade the whole set together. | `npm view @better-auth/passkey@1.7.15 peerDependencies`; [Vercel bulletin][bulletin] |
| Version matching ours | `1.7.15` exists, but see the advisory below.                                                                                                                                                         | npm                                                                                  |
| Current 1.7.x         | `1.7.29` (`latest` tag, 2026-11-28); `better-auth@1.7.29` pins `better-call 1.4.6`, so the lockfile's `better-call 1.4.4` moves too.                                                                 | npm                                                                                  |
| WebAuthn library      | `@simplewebauthn/server ^13.3.2` (resolves to 13.3.3) and `@simplewebauthn/browser ^13.3.0`. SimpleWebAuthn 14.x exists but the plugin is on 13.                                                     | npm                                                                                  |

### Advisory: do not ship passkeys on 1.7.15

[GHSA-gv75-j3v8-3crm][ghsa-passkey] (CVE-2026-134320, low): before 1.7.16 the
plugin took the expected WebAuthn origin from the request's `Origin` header
and never enforced user verification even when configured as required. I
confirmed both in the 1.7.15 tarball:

```js
// @better-auth/passkey@1.7.15 dist/index.mjs, verify-authentication
const origin = options?.origin || ctx.headers?.get("origin") || "";
...
requireUserVerification: false
```

1.7.29 replaces this with `getExpectedOrigins()` (explicit `origin` option, else
`baseURL` origin plus exact `trustedOrigins` entries) and
`requireUserVerification: authenticatorSelection?.userVerification === "required"`.
It also binds a registration challenge to a hash of the session token and adds
`sensitiveSessionMiddleware` to the registration endpoints.

The same [November 2026 security release][bulletin] (fixed in 1.7.16) also
contains **GHSA-2f9c-7xj7-gh55 (Email OTP: attempt limit can be raced, codes
loosely bound to addresses)**, which applies to this repo's current sign-in
whether or not passkeys happen. GHSA-fvxx-76fc-893x (revoked sessions stay
valid with cookie cache) doesn't bite us because `cookieCache` is disabled, and
GHSA-48c2-w96j-mv3m (Drizzle adapter, MySQL serial IDs) is MySQL-only. Upgrade
first, as its own change, and re-run the accounts tests (`DISABLED_AUTH_PATHS`
and the `sign-in-otp-${email}` identifier format are pinned to 1.7.15 in
comments in `auth.ts`).

### Server API (1.7.x)

```ts
import { passkey } from "@better-auth/passkey";

passkey({
  rpID: "deskdrawer.work", // default: hostname of baseURL (!)
  rpName: "Deskdrawer", // default: appName
  origin: ["https://deskdrawer.work"], // string | string[]; no trailing slash
  authenticatorSelection: { residentKey: "required", userVerification: "required" },
  registration: {
    requireSession: true, // default; enrol only while signed in
    afterVerification: async ({ ctx, verification, user }) => ({ name }), // label / audit
    extensions: { credProps: true },
  },
  authentication: {
    afterVerification: async ({ ctx, verification, clientData }) => {}, // throw to refuse
  },
  advanced: { webAuthnChallengeCookie: "better-auth-passkey" },
});
```

Endpoints it adds (all under `/api/auth`):

| Method + path                                | Auth                                     | What it does                                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /passkey/generate-register-options`     | fresh session (`freshSessionMiddleware`) | Options for `navigator.credentials.create`; `excludeCredentials` = the user's existing passkeys; `attestationType: "none"`; random 32-char WebAuthn user handle per registration. |
| `POST /passkey/verify-registration`          | fresh session                            | Verifies and inserts a `passkey` row. Body `{ response, name?, createSession? }`.                                                                                                 |
| `GET /passkey/generate-authenticate-options` | none                                     | Options for `navigator.credentials.get`. With no session, `allowCredentials` is empty (discoverable / usernameless).                                                              |
| `POST /passkey/verify-authentication`        | none                                     | Looks the credential up by id, verifies, updates `counter`, creates a session, sets the cookie, **returns `{ session, user }` in the JSON body (session includes `token`)**.      |
| `GET /passkey/list-user-passkeys`            | session                                  | The user's rows (includes `aaguid`, `backedUp`, `deviceType`, `createdAt`).                                                                                                       |
| `POST /passkey/update-passkey`               | session + ownership                      | Rename.                                                                                                                                                                           |
| `POST /passkey/delete-passkey`               | session + ownership                      | Delete. No freshness check.                                                                                                                                                       |

Challenge handling: each `generate-*` call writes a `verifications` row whose
identifier is a random 32-char token, valid 300 s, and sets that token in a
**signed** cookie (`__Secure-better-auth.better-auth-passkey`, host-only,
SameSite=Lax). `verify-*` reads the cookie and calls
`internalAdapter.consumeVerificationValue`, which atomically deletes the row,
so a challenge can be used once. Expired verification rows are swept by
better-auth on every `findVerificationValue`, which our existing sign-in code
already calls, so abandoned challenges don't accumulate.

Freshness: `freshAge` defaults to 86 400 s (1 day) measured from the session's
`createdAt` (`api/routes/session.mjs`). Our sessions last 30 days, so enrolling
from the account page more than a day after signing in answers
`403 SESSION_NOT_FRESH`. The UI has to handle that (section 3).

Client (`passkeyClient()` from `@better-auth/passkey/client`):

- `client.signIn.passkey({ autoFill?: boolean })`: fetches options,
  `startAuthentication({ optionsJSON, useBrowserAutofill })`, posts the result.
- `client.passkey.addPasskey({ name?, authenticatorAttachment? })`
- `client.passkey.listUserPasskeys()`, `.updatePasskey({ id, name })`,
  `.deletePasskey({ id })`, plus a `listPasskeys` nanostore atom.
- Errors come back as `{ data: null, error }`; `throw: true` is ignored for
  register and sign-in ([docs][ba-passkey]).
- Framework-agnostic, so it works in the React client and in
  `@workspace/accounts/client/vanilla` (Planning Poker's Angular app).
- Exports `getAuthenticatorName(aaguid)` (small AAGUID → "Google Password
  Manager", "1Password", "Windows Hello" … map) for list labels.

### Table

The plugin's schema (identical in 1.7.15 and 1.7.29):

| better-auth field | type               | required        | notes                                                         |
| ----------------- | ------------------ | --------------- | ------------------------------------------------------------- |
| `id`              | string             | yes             |                                                               |
| `name`            | string             | no              | user label                                                    |
| `publicKey`       | string             | yes             | base64 COSE public key                                        |
| `userId`          | string → `user.id` | yes             | indexed                                                       |
| `credentialID`    | string             | yes             | indexed; looked up on every sign-in. Note the capital `ID`.   |
| `counter`         | number             | yes             |                                                               |
| `deviceType`      | string             | yes             | `singleDevice` / `multiDevice`                                |
| `backedUp`        | boolean            | yes             | synced passkey                                                |
| `transports`      | string             | no              | comma-joined                                                  |
| `createdAt`       | date               | no (always set) |                                                               |
| `aaguid`          | string             | no              | authenticator model; all zeros on Apple with attestation none |

There is no `lastUsedAt`, and the WebAuthn user handle is not stored (more on
that in section 3).

### D1 / adapter compatibility

We use the **Drizzle adapter** with `usePlural: true`, not Kysely. better-auth's
CLI (`npx auth migrate`) can't reach D1 anyway, so the table is added the way
every identity table is: a Drizzle `sqliteTable("passkeys", …)` in
`packages/accounts/src/server/schema.ts` whose object keys equal better-auth's
field names (`credentialID`, `publicKey`, …) and whose column names are ours
(`credential_id`, `public_key`, …). Sprint Diary's `src/worker/db/schema.ts`
re-exports the accounts schema, so `pnpm --filter sprint-diary db:generate`
produces the migration in `apps/sprint-diary/migrations` with its snapshot.
Nothing in the plugin uses SQL features D1 lacks: plain `findOne`/`findMany`/
`create`/`update`/`delete`, plus `runWithTransaction` only when
`createSession: true` is passed at registration (we won't).

### Workers runtime

Verified here, not just from docs. A Worker that imports
`@simplewebauthn/server@13.3.3`, generates options, then verifies a registration
(attestation `none`, ES256, built with WebCrypto in the Worker) and an
assertion, ran under `wrangler dev` 4.170 / workerd with compatibility date
2026-10-15:

```
{"reg":true,"deviceType":"multiDevice","backedUp":true,"uv":true,
 "auth":true,"newCounter":0,"authUV":true}
```

It worked both **with and without** `nodejs_compat`. Every app already sets
`nodejs_compat`, so nothing changes in `wrangler.jsonc`. The `@peculiar/x509` →
`tsyringe`/`reflect-metadata` chain that has broken other runtimes loaded
fine. The library's JSR page lists Cloudflare Workers as a supported runtime
([jsr][swa-jsr]); simplewebauthn.dev documents only Node and Deno
([docs][swa-server]). Same test, assertion made on `https://deskdrawer.work`
against a credential registered on `https://tidemark.deskdrawer.work`, both
with `rpID: "deskdrawer.work"`, verified: one parent RP ID covers the apex and
siblings.

Bundle cost: the server package is ~83 kB unpacked plus the `@peculiar/*` ASN.1
stack, all in the Worker. On the browser side `@simplewebauthn/browser` is
small, but load the passkey client lazily (as `client/core` already does for
better-auth) so the sign-in page's first paint doesn't wait for it.

---

## 2. RP ID and origins

### RP ID: `deskdrawer.work`, decided once

- A passkey is cryptographically bound to the RP ID it was created with. The RP
  ID may be the page's host or any parent down to the eTLD+1, so
  `deskdrawer.work` works from `deskdrawer.work`, `poker.deskdrawer.work`,
  `tidemark.deskdrawer.work` and so on. A subdomain RP ID such as
  `tidemark.deskdrawer.work` only works on that host ([web.dev RP ID][rpid]).
- **The plugin's default is the hostname of `baseURL`.** Each product's
  `BETTER_AUTH_URL` is its own subdomain (e.g. `https://tidemark.deskdrawer.work`),
  so leaving `rpID` unset would bind passkeys to one product, and fixing that
  later means every user re-enrols. Set it explicitly from day one and add a
  unit test that fails if it's missing in a production config.
- Changing the RP ID later orphans every passkey. If the apps ever leave
  `deskdrawer.work`, passkeys don't follow; Related Origin Requests could keep
  them usable on the new domain (below).
- Local dev and e2e run on `http://localhost:<port>`: use `rpID: "localhost"`
  (WebAuthn treats localhost as a secure context). So the RP ID comes from
  configuration (`PASSKEY_RP_ID` var in `wrangler.jsonc`, `localhost` in
  `.dev.vars`/`.dev.vars.e2e`) with a startup check that `BETTER_AUTH_URL`'s
  host equals it or ends with `.${rpID}`.
- Consequence of a parent RP ID: any page on any `*.deskdrawer.work` host can
  _ask_ the browser for assertions for our passkeys. The server's exact origin
  list stops those assertions being accepted, but this rules out ever serving
  untrusted or user-supplied content from a `deskdrawer.work` subdomain.

### Related Origin Requests: not needed

ROR (`/.well-known/webauthn` listing allowed origins) exists for one RP ID used
across _different_ registrable domains (eTLD+1s); web.dev says to "use Related
Origin Requests (ROR) for services spanning multiple eTLDs+1"
([RP ID deep dive][rpid], [ROR][ror]). The ROR article itself doesn't say
"subdomains don't need it" in so many words, but subdomains of the RP ID are
already valid under the base WebAuthn rule, and the smoke test above
confirmed it for our case. ROR is supported in Chrome and Safari, not
Firefox as of January 2026 ([ROR][ror]). Only relevant if a product later
lives on a different domain.

### Origin list

The origin check is the line of defence that matters with a shared parent RP
ID. Always pass `origin` explicitly; never rely on the request.

**Centralized sign-in (assumed):** only the accounts origin runs ceremonies.

```ts
rpID: "deskdrawer.work",
origin: ["https://deskdrawer.work"],          // or ["https://accounts.deskdrawer.work"]
```

The products' Workers don't need the plugin at all; they keep consuming
whatever session hand-off the centralization plan defines. The passkey sign-in
endpoint must then complete the same post-sign-in step as the email flow
(redirect back to the product with `?next=`, or the OIDC-style hand-off), so
wire it into the same code path rather than calling the client's default.

**Per-app sign-in (if centralization doesn't happen):** every Worker adds the
plugin with the same `rpID` and **its own origin only**:

```ts
rpID: env.PASSKEY_RP_ID,                        // "deskdrawer.work"
origin: [new URL(env.BETTER_AUTH_URL).origin],  // e.g. https://poker.deskdrawer.work
```

A passkey made on Tidemark then also signs in on Poker (shared RP ID, shared
`passkeys` table in the identity DB), and each Worker only accepts assertions
made on its own page. Listing every sibling origin on every Worker would also
work cryptographically (the challenge cookie is host-only, so cross-origin
replay already fails), but there's no reason to widen it. Costs of per-app:
four copies of the plugin and its routes, four places to rate-limit, and one
`ALLOWED_EMAIL_DOMAINS` check per product (below).

Whichever it is, don't use `trustedOrigins` wildcards to cover subdomains: the
1.7.29 code deliberately ignores wildcard entries for passkey origins, and the
bulletin says to set `origin` explicitly when a wildcard in
`baseURL.allowedHosts` covers the RP ID.

---

## 3. UX

### Passkeys are a second method, email stays the root

Every account starts from an email address, so email sign-in stays. Passkeys
are a faster way back in. That also means passkeys **add no phishing
resistance to the account as a whole** while email sign-in remains open; they
improve speed and convenience and reduce emails sent. That's the right trade
for these products. Don't market it as "more secure".

### Enrolment

1. **Post-sign-in prompt.** After a successful email sign-in, on a browser that
   supports it (`PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`
   or `getClientCapabilities()`), show a one-time interstitial: "Sign in faster
   next time with a passkey" → **Create passkey** / **Not now**. The session is
   seconds old, so it's fresh. Remember "Not now" per browser (localStorage) and
   per account (e.g. don't re-ask for 30 days).
   Chrome's automatic "conditional create" upgrade doesn't help here: it's
   allowed only right after a _password_ sign-in ([Chrome][cond-create]).
2. **Account page → "Passkeys" section** in each product's account/settings
   page (or the central accounts page): list, **Add a passkey**, rename,
   delete. If the session is older than `freshAge`, `generate-register-options`
   answers `403 SESSION_NOT_FRESH`; respond with "For your security, confirm it's
   you" → the existing email code flow (inline, the code input already exists) →
   retry. Don't raise `freshAge` to dodge this: a stolen session that can add a
   passkey gets long-term access.
3. Leave `authenticatorAttachment` unset so people can choose a phone, a
   password manager or a security key ([web.dev management][pk-mgmt]).
   `excludeCredentials` (sent by the plugin) stops a second passkey from the same
   provider for the same account; the client maps that error to
   `PREVIOUSLY_REGISTERED` ("This device already has a passkey for your account").

### Sign-in page

- **Conditional mediation (autofill)** on the existing email field: change
  `autocomplete="email"` to `autocomplete="email webauthn"` (`webauthn` must be
  the last token) and, on mount, if
  `PublicKeyCredential.isConditionalMediationAvailable?.()` resolves true, call
  `client.signIn.passkey({ autoFill: true })`. The request waits until the user
  picks a passkey from the autofill dropdown; typing an email and pressing
  Continue keeps working as today ([web.dev autofill][autofill], [better-auth][ba-passkey]).
  Some browsers only show the passkey after the user focuses the field.
- **Explicit button**: "Sign in with a passkey" below the email form for
  people whose passkey is on another device (the browser's modal offers the
  QR / hybrid flow) or whose browser lacks autofill. `@simplewebauthn/browser`
  aborts the pending conditional request when the modal one starts (its
  `WebAuthnAbortService`); restart autofill if the modal is cancelled. Each
  `generate-authenticate-options` call replaces the challenge cookie, which is
  why only one ceremony may be in flight.
- **Discoverable credentials / usernameless:** with no session the plugin
  sends an empty `allowCredentials`, which needs resident keys. Set
  `residentKey: "required"` (default is `preferred`); a non-discoverable
  credential could never be used from our sign-in page because we never look
  passkeys up by email (see section 4).
- On `PASSKEY_NOT_FOUND` (passkey deleted on the server but still in the
  user's manager): show "That passkey is no longer linked to an account. Sign
  in with your email instead", and where available call
  `PublicKeyCredential.signalUnknownCredential({ rpId, credentialId })` so the
  provider removes it ([Chrome Signal API][signal]; Chrome/Edge 132+, Safari 26,
  not Firefox). `signalAllAcceptedCredentials`/`signalCurrentUserDetails` need
  the WebAuthn user handle, which the plugin generates randomly per
  registration and doesn't store, so those two aren't usable without a
  schema extension.
- **Cancelled / failed ceremony** (`AUTH_CANCELLED`, `NotAllowedError`): no
  error banner for a cancel; just leave the email form ready.
- After passkey sign-in, the same "Signed in as {email}" + `safeNext()`
  redirect as the email flow.

### Managing passkeys

List each passkey with: label (`name` ‖ `getAuthenticatorName(aaguid)` ‖
"Passkey"), "Synced" when `backedUp`, created date, last-used date (we add the
column), Rename, Delete ([web.dev management][pk-mgmt]). Deleting the last
passkey needs no special warning here, because email sign-in remains. Tell
users deleting it from the list doesn't remove it from their password
manager (or call the Signal API on delete where supported).

### Recovery, multiple devices

- Lost device / lost passkey → sign in by email → add a new passkey, delete
  the old one. No separate recovery flow needed, which is one upside of email
  staying primary.
- Multiple devices: synced passkeys (iCloud Keychain, Google Password Manager,
  1Password …) cover most of them; otherwise use the QR/hybrid flow, or sign
  in by email on the new device and add a passkey there.
- "Sign out everywhere" ends sessions, not passkeys; that's correct. Deleting a
  user cascades to `passkeys` via the foreign key.
- Notify by email when a passkey is added ("A passkey was added to your
  account on {product}. If this wasn't you, sign in and remove it."). That's
  the main defence against a hijacked session planting a passkey. Send it from
  `registration.afterVerification` with the existing `sendInBackground`.

### Browser support (Dec 2026)

| Capability                                                | Support                                                                                                                                                                                                    |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebAuthn + passkeys                                       | All current browsers.                                                                                                                                                                                      |
| Conditional mediation (`isConditionalMediationAvailable`) | Chrome/Edge 108+, Safari 16+ (iOS 16+), Firefox 119+ (Firefox Android 161), Samsung Internet 21+; ~95.8 % global usage ([caniuse][ciu-cond]). Firefox behaviour still varies by OS; always feature-detect. |
| Signal API                                                | Chrome/Edge 132+, Safari 26, not Firefox ([Chrome][signal], [caniuse][ciu-signal]).                                                                                                                        |
| Related Origin Requests                                   | Chrome, Safari; not Firefox ([web.dev][ror]). Not needed.                                                                                                                                                  |
| Conditional create                                        | Chrome desktop/Android, Safari; password sign-ins only ([Chrome][cond-create]). Not applicable.                                                                                                            |

Support also depends on the passkey provider, not just the browser.

---

## 4. Security

- **User verification.** Set `authenticatorSelection.userVerification: "required"`.
  On ≥ 1.7.16 the plugin then sends `"required"` in both ceremonies and
  verifies the UV flag. On 1.7.15 it can't be enforced (hard-coded
  `requireUserVerification: false`): another reason to upgrade. As belt and
  braces, `authentication.afterVerification` can throw unless
  `verification.authenticationInfo.userVerified`. Requiring UV costs little: platform
  passkeys and password managers always do it; the only things that can't are
  old PIN-less U2F keys, which aren't discoverable anyway.
- **Attestation `none`.** Hard-coded by the plugin; right for a consumer-style
  product (no prompts, privacy-preserving). Consequence: Apple reports a zero
  AAGUID, so labels fall back to user-given names.
- **Counter.** The plugin stores `newCounter` after each sign-in;
  SimpleWebAuthn rejects an assertion whose counter is > 0 and not greater
  than the stored one. Synced passkeys and Touch ID always report 0, so clone
  detection effectively never applies; don't build anything on it
  ([SimpleWebAuthn][swa-server]). The update isn't atomic, but replay is
  already blocked by single-use challenges.
- **Challenge storage.** Random challenge, 5 min TTL, stored in `verifications`
  keyed by a random token in a signed, host-only, `Secure`, SameSite=Lax
  cookie, consumed atomically. Good as is. On 1.7.29 registration challenges
  are also tied to a hash of the session token.
- **Session token exposure.** `verify-authentication` returns `{ session, user }`,
  and `session.token` is the bearer value. `/auth/confirm-link` was written
  so page scripts never see it. Do the same: don't forward
  `/passkey/verify-authentication`; add our own
  `POST /auth/passkey/sign-in` that is same-origin only (copy
  `confirm-link`'s `Origin`/`Sec-Fetch-Site` checks), calls
  `auth.api.verifyPasskeyAuthentication({ body, headers, asResponse: true })`,
  and returns only `{ status: true, email }` plus the `Set-Cookie` headers.
  The browser half then calls `startAuthentication` itself (or posts via
  `fetchOptions` to our path) instead of `client.signIn.passkey`.
- **Email-domain allowlist.** Passkey sign-in bypasses `hooks.before` (it only
  watches `SIGN_IN_PATHS`) and doesn't go through `confirm-link`'s
  `ALLOWED_EMAIL_DOMAINS` re-check. Accounts are shared, so a passkey made on
  an open-signup product could sign in to a restricted one. In the wrapper
  route (or a `hooks.after` on the passkey path, using `ctx.context.newSession`),
  re-check `isEmailAllowed(user.email, domains)` and, if outside, delete the
  new session and answer 400 without the cookie, the same way `confirm-link`
  does. With centralized sign-in this moves to wherever the hand-off to a
  product is decided.
- **Verified email.** Every user created by link/code has
  `emailVerified = true`, and `requireUser` checks it anyway, so a passkey on a
  legacy unverified account yields a useless session. Fine as is.
- **Turnstile.** Not on passkey endpoints. Turnstile protects the one request
  that costs us something and reveals nothing (sending email). A passkey
  ceremony sends nothing, needs a private key to succeed, and a Turnstile
  widget would delay autofill sign-in. Keep Turnstile on
  `/sign-in/magic-link` only.
- **Anti-enumeration.** Discoverable sign-in never takes an email address, so
  it can't reveal whether an account exists. Keep it that way: **never** add
  an "enter email → we look up your passkeys (`allowCredentials`)" step; that
  would be an enumeration oracle (and pointless with resident keys). The only
  user-specific `allowCredentials` the plugin builds is for a caller who
  already has a session. `PASSKEY_NOT_FOUND` reveals only that a credential the
  caller holds isn't registered, which is fine.
- **Rate limiting.** `accountsRoutes()` throttles `POST /sign-in/*` only. Each
  `GET /passkey/generate-authenticate-options` writes a D1 row without auth, so
  put `authRateLimit` (per IP, /64 for IPv6) on it and on the sign-in POST.
  Registration endpoints require a fresh session; a generous per-IP limit is
  enough. better-auth's own limiter stays off (isolate memory).
- **CSRF.** The new POSTs are JSON from our own origin; better-auth's origin
  check plus `sameOriginOnly`-style checks on the wrapper cover it.
  Registration and deletion are session-gated and SameSite=Lax.
- **Delete without freshness.** `delete-passkey` needs only a session. Low
  impact (email still works) and acceptable; could be gated with
  `freshSessionMiddleware` via a wrapper if wanted.
- **Hijacked session → planted passkey.** Mitigated by the freshness gate, the
  "passkey added" email, and the visible list.

---

## 5. Testing

**Unit tests (`packages/accounts`, workerd via `@cloudflare/vitest-plugin`):**

- Config: `passkeyOptions(env)` returns `rpID` from `PASSKEY_RP_ID`, origin
  derived from `BETTER_AUTH_URL` (or the central accounts URL), throws when
  `BETTER_AUTH_URL`'s host isn't the RP ID or a subdomain of it, throws when the
  RP ID is unset on an https origin, `userVerification: "required"`,
  `residentKey: "required"`.
- `DISABLED_AUTH_PATHS` / routes: `/passkey/verify-authentication` and
  `/passkey/verify-registration` with `createSession` aren't reachable directly;
  only the wrapper is.
- Full ceremony without a browser: SimpleWebAuthn verification runs in
  workerd (checked above), so a ~60-line software authenticator in the test
  (WebCrypto P-256 key, CBOR `none` attestation via `@levischuck/tiny-cbor`,
  which `@simplewebauthn/server` already depends on, authenticatorData with
  UP|UV|AT flags) can drive `auth.handler` against local D1: register with a
  fresh session, sign in with the wrapper route (assert body has no `token`,
  `Set-Cookie` present), wrong origin → 400, UV flag clear → 400, unknown
  credential → `PASSKEY_NOT_FOUND`, replayed challenge → `CHALLENGE_NOT_FOUND`,
  restricted domain → 400 and no cookie, stale session → `SESSION_NOT_FRESH`.
  Carry the challenge cookie between requests by hand.

**End-to-end (Playwright, already used by Tidemark and Sandglass, on 1.63.0):**

- Playwright 1.61+ has a built-in virtual authenticator:
  `await context.credentials.install()` before the page touches
  `navigator.credentials`, then `context.credentials.get({ rpId })` to inspect
  what the page registered, `.create(rpId, …)` to seed one, `.delete(id)`
  ([Playwright Credentials][pw-cred]). Credentials it creates are discoverable.
- Flow: sign in by email via the dev mailbox (`DEV_MAILBOX=1`, as today) →
  accept the post-sign-in prompt → passkey appears in the account list →
  sign out → sign in with the button → land on `next` → rename/delete.
  Autofill: focus the email field and pick the passkey (may need the CDP
  route below for the autofill UI).
- For things the Playwright API doesn't expose (toggling user verification,
  automatic presence simulation, backup flags), the Chromium CDP `WebAuthn`
  domain (`WebAuthn.enable`, `WebAuthn.addVirtualAuthenticator` with
  `protocol: "ctap2"`, `transport: "internal"`, `hasResidentKey: true`,
  `hasUserVerification: true`, `isUserVerified`) via `context.newCDPSession(page)`
  still works, Chromium only ([CDP WebAuthn][cdp]).
- e2e runs on `http://localhost:5199` etc., so the e2e vars set
  `PASSKEY_RP_ID=localhost`.

---

## 6. Implementation outline

Assumes sign-in is centralized on one origin (written as
`https://deskdrawer.work`; substitute `accounts.deskdrawer.work` if that's the
choice; the RP ID stays `deskdrawer.work` either way). "Per-app" notes say what
changes if each product keeps its own sign-in.

### Step 0: upgrade better-auth (separate PR)

`better-auth`, `@better-auth/*` → `1.7.29` (≥ 1.7.16 minimum) in
`packages/accounts/package.json`; re-check the names in `DISABLED_AUTH_PATHS`
and the `sign-in-otp-` identifier comment against the new version; run
`pnpm check` and the e2e suites.

### Step 1: migration (identity DB, `apps/sprint-diary/migrations`)

Add the Drizzle table (step 2) and run `pnpm --filter sprint-diary db:generate`
so `meta/` stays consistent; the generated SQL should come out as below. If
hand-editing, keep the `--> statement-breakpoint` separators.

```sql
-- 0003_passkeys.sql
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`public_key` text NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`counter` integer NOT NULL,
	`device_type` text NOT NULL,
	`backed_up` integer NOT NULL,
	`transports` text,
	`aaguid` text,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `passkeys_credential_id_unique` ON `passkeys` (`credential_id`);
--> statement-breakpoint
CREATE INDEX `passkeys_user_idx` ON `passkeys` (`user_id`);
```

`credential_id` is unique (the plugin only indexes it; uniqueness also
closes a double-registration race). `last_used_at` is ours, not the plugin's.
The plugin never writes it, and it's nullable.

### Step 2: `packages/accounts`

- `package.json`: add `@better-auth/passkey` (same version as `better-auth`).
- `src/server/schema.ts`: add

  ```ts
  export const passkeys = sqliteTable("passkeys", {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull().unique(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: integer("backed_up", { mode: "boolean" }).notNull(),
    transports: text("transports"),
    aaguid: text("aaguid"),
    createdAt: authTimestamp("created_at"),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  }, (t) => [index("passkeys_user_idx").on(t.userId)]);
  ```

- `src/server/auth.ts`:
  - `AccountsBindings`: `PASSKEY_RP_ID?: string` (and, for centralized, the
    accounts origin if it isn't `BETTER_AUTH_URL`).
  - `export function passkeyOptions(env)`: validates and returns
    `{ rpID, rpName: "Deskdrawer", origin: [accountsOrigin],
    authenticatorSelection: { residentKey: "required", userVerification: "required" } }`.
  - In `createAccountsAuth`, add `passkey({ ...passkeyOptions(env),
    registration: { afterVerification }, authentication: { afterVerification } })`
    only when the instance serves sign-in (centralized: the accounts Worker
    only; an `AccountsOptions.passkeys: boolean` flag).
    - `registration.afterVerification`: return a default `name` from
      `getAuthenticatorName(aaguid)` when the client sent none; queue the
      "passkey added" email via `sendInBackground`.
    - `authentication.afterVerification`: throw unless
      `verification.authenticationInfo.userVerified`; update `last_used_at` for
      `clientData.id` (Drizzle, `waitUntil`).
  - `DISABLED_AUTH_PATHS`: add `/passkey/verify-authentication` (only reached
    via `auth.api` from the wrapper; `disabledPaths` doesn't affect `auth.api`)
    if the handler is ever mounted directly.
- `src/server/routes.ts` (`accountsRoutes()`):
  - `.get("/passkey/generate-authenticate-options", authRateLimit, forward)`
  - `.post("/passkey/sign-in", authRateLimit, sameOrigin, handler)`: calls
    `auth.api.verifyPasskeyAuthentication({ body, headers, asResponse: true })`,
    re-checks `ALLOWED_EMAIL_DOMAINS` (delete session + 400 if outside), returns
    `{ status: true, email }` + cookies, `Cache-Control: no-store`. Map
    `PASSKEY_NOT_FOUND` / `AUTHENTICATION_FAILED` / `CHALLENGE_NOT_FOUND` to one
    generic 400 plus a machine code for the UI.
  - `.get("/passkey/generate-register-options", forward)`,
    `.post("/passkey/verify-registration", forward)` (reject a body with
    `createSession`), `.get("/passkey/list-user-passkeys", forward)`,
    `.post("/passkey/update-passkey", forward)`,
    `.post("/passkey/delete-passkey", forward)`.
- `src/client/*`: add `passkeyClient()` to `createAccountsClient()` (React and
  vanilla). In `client/core.ts` (no better-auth import), add
  `signInWithPasskey({ autoFill, signal })` that fetches options,
  dynamically imports `@simplewebauthn/browser`'s `startAuthentication`, posts
  to `/api/auth/passkey/sign-in`, and returns `{ email } | { error: code }`;
  `passkeyErrorMessage(code)`; `passkeyLabel(pk)` (name ‖ AAGUID name ‖
  "Passkey"); `canUsePasskeyAutofill()`; `signalUnknownPasskey(credentialId)`.
- `README.md` (package) and root `README.md`: document passkeys, the RP ID
  decision, and the domain re-check.
- Tests: section 5.

Per-app variant: every product passes `passkeys: true`, and
`passkeyOptions(env)` returns `origin: [new URL(env.BETTER_AUTH_URL).origin]`.
Same RP ID, same table, so one passkey works everywhere.

### Step 3: configuration

- Accounts Worker `wrangler.jsonc` `vars`: `"PASSKEY_RP_ID": "deskdrawer.work"`;
  `.dev.vars`/`.dev.vars.e2e`: `PASSKEY_RP_ID=localhost`. No new secrets, no
  compatibility-flag change (`nodejs_compat` is already on and isn't required).
- Per-app: same var in all four `wrangler.jsonc` files.

### Step 4: UI touchpoints

Centralized: all in the accounts app. Per-app: the same changes in Sprint
Diary, Tidemark and Sandglass (`src/client/pages/AuthPages.tsx`) and Planning
Poker (`src/app/auth/sign-in.ts`, Angular).

1. **Sign-in page**: `autocomplete="email webauthn"` on the email input; start
   conditional sign-in on mount (abort on unmount/submit); a secondary
   **Sign in with a passkey** button; quiet handling of cancel; the
   not-found message + `signalUnknownCredential`; then the existing
   `safeNext()` redirect or hand-off.
2. **Post-sign-in interstitial** (after the email confirm page and after code
   sign-in, not after passkey sign-in): offer to create a passkey, with "Not
   now" remembered.
3. **Account page → Passkeys**: list (label, Synced, created, last used),
   Add, Rename, Delete; on `SESSION_NOT_FRESH`, inline email-code re-auth then
   retry; explain that deleting here doesn't remove it from the password
   manager.
4. **Email template**: "A passkey was added to your account" (in
   `email-templates.ts`, branded like the sign-in email).
5. **Confirm page / code page**: unchanged.

### Open questions for the centralization plan

- Which origin hosts sign-in (apex vs `accounts.`): sets `origin`, not `rpID`.
- How the session reaches a product after central sign-in: passkey sign-in
  has to end in the same hand-off as email sign-in.
- Where `ALLOWED_EMAIL_DOMAINS` is enforced once sign-in is central (per
  product at hand-off is the only place that knows the product's rule).

---

## Sources

- better-auth passkey plugin docs: <https://better-auth.com/docs/plugins/passkey> [ba-passkey]
- Package source read from npm tarballs `@better-auth/passkey@1.7.15` and `@1.7.29`, `better-auth@1.7.15` (`dist/index.mjs`, `dist/client.mjs`, `api/routes/session.mjs`, `db/internal-adapter.mjs`)
- Better Auth November 2026 security release (Vercel): <https://vercel.com/kb/bulletin/better-auth-november-2026-security-release> [bulletin]
- GHSA-gv75-j3v8-3crm: <https://www.wiz.io/vulnerability-database/cve/ghsa-gv75-j3v8-3crm>, <https://www.vulncheck.com/advisories/better-auth-passkey-before-1.7.16-improper-origin-and-user-verification-enforcement> [ghsa-passkey]
- SimpleWebAuthn server docs: <https://simplewebauthn.dev/docs/packages/server> [swa-server]
- SimpleWebAuthn on JSR (lists Cloudflare Workers): <https://jsr.io/@simplewebauthn/server@13.3.2> [swa-jsr]
- web.dev, RP ID deep dive: <https://web.dev/articles/webauthn-rp-id> [rpid]
- web.dev, Related Origin Requests: <https://web.dev/articles/webauthn-related-origin-requests> [ror]
- web.dev, passkey form autofill: <https://web.dev/articles/passkey-form-autofill> [autofill]
- web.dev, passkey management UI: <https://web.dev/articles/passkey-management> [pk-mgmt]
- Chrome, Signal API: <https://developer.chrome.com/docs/identity/webauthn-signal-api> [signal]
- Chrome, Conditional Create: <https://developer.chrome.com/docs/identity/webauthn-conditional-create> [cond-create]
- caniuse, `isConditionalMediationAvailable`: <https://caniuse.com/mdn-api_publickeycredential_isconditionalmediationavailable_static> [ciu-cond]
- caniuse, `signalUnknownCredential`: <https://caniuse.com/mdn-api_publickeycredential_signalunknowncredential_static> [ciu-signal]
- Playwright `Credentials` (virtual authenticator, 1.61+): <https://playwright.dev/docs/api/class-credentials> [pw-cred]
- Chrome DevTools Protocol, WebAuthn domain: <https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/> [cdp]

[ba-passkey]: https://better-auth.com/docs/plugins/passkey
[bulletin]: https://vercel.com/kb/bulletin/better-auth-november-2026-security-release
[ghsa-passkey]: https://www.wiz.io/vulnerability-database/cve/ghsa-gv75-j3v8-3crm
[swa-server]: https://simplewebauthn.dev/docs/packages/server
[swa-jsr]: https://jsr.io/@simplewebauthn/server@13.3.2
[rpid]: https://web.dev/articles/webauthn-rp-id
[ror]: https://web.dev/articles/webauthn-related-origin-requests
[autofill]: https://web.dev/articles/passkey-form-autofill
[pk-mgmt]: https://web.dev/articles/passkey-management
[signal]: https://developer.chrome.com/docs/identity/webauthn-signal-api
[cond-create]: https://developer.chrome.com/docs/identity/webauthn-conditional-create
[ciu-cond]: https://caniuse.com/mdn-api_publickeycredential_isconditionalmediationavailable_static
[ciu-signal]: https://caniuse.com/mdn-api_publickeycredential_signalunknowncredential_static
[pw-cred]: https://playwright.dev/docs/api/class-credentials
[cdp]: https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/
