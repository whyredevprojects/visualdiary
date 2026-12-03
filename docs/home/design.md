# Desk Drawer home — design (v1)

The app at the apex `deskdrawer.work`: the home page for the family of small work tools, and (very likely) the one place you sign in for all of them. This is a design document. No app code exists yet. The sign-in architecture is being planned separately; everything in section 3 is written at the UX level and marks what it assumes.

Working name for the app directory: `apps/home`. App-level token prefix: `--dd-*`. Scheme key: `dd-scheme`.

Contents: 1 Concept · 2 Information architecture · 3 Sign-in surfaces · 4 Visual system · 5 Components · 6 Wireframes · 7 Accessibility · 8 Tech recommendation · 9 Open questions

---

## 1. Concept

### The idea

The top drawer of a desk holds the things you reach for without thinking: a timer, a deck of cards, a notebook, a tide table someone gave you. None of them is a system. Each does one job, and you put it back when you're done.

That is what the four products are, so that is the brand: **Desk Drawer is where the small tools are kept.** It promises nothing about a platform or a suite. It is a place, and the home page is that place seen from above: an open drawer with a divided tray, one compartment per tool.

Three things follow from the metaphor, and they shape every page:

1. **The drawer is plain so the tools can be themselves.** Tidemark is paper and water, Sandglass is a furnace door, Planning Poker is bright indigo, Sprint Diary is ink with teal and coral. The home page is manila paper, graphite ink and one brass drawer pull. It owns no hue. The only strong colour on the page is the tools' own.
2. **One key.** A desk drawer has one lock. Sign-in is "the key to the drawer": you unlock once and every tool is open. The sign-in page is the same drawer front, closed, with the pull in the middle.
3. **You open it, take something, close it.** The home page is not somewhere to spend time. Signed-in, it is a launcher that loads fast and gets out of the way. Nothing on it asks for attention.

### How the home page expresses it

- The main object is **the tray**: a recessed panel (darker than the page, inner shadow at the top edge) divided into compartments by thin rules. Each compartment holds one tool: its mark, its name on a label tab, one line of what it does, and a way in.
- A fifth compartment is drawn empty, with a dashed outline and the label "Room for more". It says the family will grow without a "coming soon" banner.
- On first load the tray slides out once (section 4.5). That is the only flourish.
- The sign-in card carries the brass pull at its top edge. The handoff page ("Returning you to Planning Poker…") shows the tool's mark leaving the drawer.
- Copy is short and literal, in the repo's voice: "Small tools for the working day." "One account opens all of them." No exclamation marks, no "suite", no "platform", no "supercharge".

### Alternatives rejected

- **Illustrated wooden desk** (skeuomorphic drawer, wood grain, tools drawn as physical objects). Charming for a week, heavy to build, hard to carry into dark mode, and it would redraw each product's identity in the home page's style instead of showing the product's own.
- **Neutral app launcher** (a grid of rounded icons on white, like a workspace switcher). Cheap, but it has no idea in it, and it makes four deliberately different products look like modules of one enterprise suite, which is the opposite of what they are.

---

## 2. Information architecture

### Routes

| Path            | Who        | What                                                             |
| --------------- | ---------- | ---------------------------------------------------------------- |
| `/`             | everyone   | Home. Signed-out: pitch + tray. Signed-in: your drawer.          |
| `/sign-in`      | signed-out | Central sign-in. Also the "check your inbox" state (same URL).   |
| `/auth/confirm` | anyone     | Where the emailed link lands. One **Sign in** button.            |
| `/continue`     | signed-in  | Handoff interstitial: "Returning you to {tool}…". Usually < 1 s. |
| `/account`      | signed-in  | Profile, sign-in methods, passkeys, sessions, appearance.        |
| `/signed-out`   | anyone     | Confirmation after sign-out (one tool, or everywhere).           |
| `/about`        | everyone   | What this is, who makes it, how the account works.               |
| `/privacy`      | everyone   | Privacy notice. Plain prose.                                     |
| anything else   | everyone   | 404: "Nothing in this compartment."                              |

A signed-in user opening `/sign-in` with no return target is sent to `/`. With a valid return target they go straight to `/continue`.

### Home, signed-out

Top to bottom:

1. **Header.** Wordmark left. Right: `Sign in` (outlined button). No nav links; the page is one screen and a footer.
2. **Hero.** H1 "Small tools for the working day." One sentence under it: "Four of them so far. One account opens all of them." No hero image; the tray is directly below and is the image.
3. **The tray.** Four tool compartments + the empty one. Each tool links to its own subdomain (`Open` → the tool's landing page; the tool decides whether sign-in is needed. Planning Poker's quick rooms need none, and its compartment says so: "No account needed for quick rooms").
4. **One key.** A short three-item strip explaining the account: "No passwords. We email you a link and a code." / "One sign-in. Every tool opens." / "Your data stays in each tool." (Third line is true per the repo README: product data lives in separate databases.) A `Sign in or create an account` button.
5. **Footer.**

### Home, signed-in

1. **Header.** Wordmark left. Right: account button (avatar initial + first name, opens a menu: Account · Appearance · Sign out).
2. **Greeting.** H1 "Your drawer". Under it "Signed in as ada@example.com". No time-of-day greeting; Tidemark owns that register.
3. **The tray.** Same compartments, ordered by most recently opened from here (see below), each with a primary `Open` action. The whole compartment is the link.
4. **Recent activity hooks (only if cheap).**
   - **v1, free:** "Last opened" under each tool's description, e.g. "Opened yesterday". The apex already sees every sign-in handoff and every click on `Open` from this page; store `{tool, at}` per user on those two events. If there is no record, show nothing (not "Never").
   - **v2, optional, depends on the SSO design:** each tool may expose one authenticated endpoint returning a single status line (`{ text: "3:12 left today" }`, max 40 chars) that the home page fetches per compartment and shows in place of "Last opened". Sandglass: time left. Tidemark: "Evening reflection is open". Sprint Diary: "Sprint 14 · day 6". Planning Poker: "2 teams". Each line loads independently; on timeout (1.5 s) or error it silently falls back to "Last opened". Do not build until the cross-origin session story is settled.
5. **Footer.**

There is no dashboard, no feed, no notification bell.

### Footer (every page)

One row on desktop, stacked on mobile:

- Left: small mark + "Desk Drawer" + "Made by Yehudar Development".
- Middle: the four tools as plain text links, each preceded by an 8 px dot in its identity colour.
- Right: About · Privacy · Appearance (System / Light / Dark, a three-way toggle).

### About and Privacy

Both are single-column prose pages (max 62ch) using the long-form type style.

- **About**: what Desk Drawer is (two paragraphs), the four tools with one paragraph each, "How the account works" (no passwords; link + code; 15 minutes; one use; sign out everywhere), contact address.
- **Privacy**: what the account stores (email, name, sign-in methods, sessions), what each tool stores (one short paragraph each, linking to the tool), cookies (session cookie only, no analytics unless added later), email provider, Turnstile, how to delete data. Headings are questions ("What do you store about me?").

---

## 3. Sign-in surfaces

Assumptions, to be confirmed by the architecture work:

- Tools send the browser to the apex with _something_ identifying the tool and where to return. The page never renders a tool name, colour or URL taken from the request. It looks the tool up in a fixed **tool registry** (section 5.1) and shows registry values only. An unknown or malformed return target is treated as "no return target": the page reads "Sign in to Desk Drawer" and lands on `/` afterwards.
- Today's mechanics stay as they are in `packages/accounts`: one email with a link and a 6-digit code, 15 minutes, one use each, confirm page with a button so scanners can't burn the link, anti-enumeration (same answer whether or not the address has an account), Turnstile on the send request.
- Sign-in and sign-up are the same form. There is no separate "Create account" page. A name is asked for after first sign-in, on the handoff page, only if the account has none (optional, skippable).
- Google and passkeys are behind two flags (`google`, `passkeys`). With a flag off, the button is not rendered and the layout closes up. Nothing says "coming soon".

### 3.1 Sign-in page (`/sign-in`)

A single centred card, 400 px max, on the page background. Brass pull detail at the top edge of the card (section 4.7).

Order inside the card:

1. **Context line** (only with a valid return target): tool chip (mark 20 px + name) and the text "Sign in to continue to **Planning Poker**". Below the card: "Back to Planning Poker" link (returns without signing in; matters for Poker's quick rooms).
2. **Title.** With context: "Sign in". Without: "Sign in to Desk Drawer".
3. **Email field.** Label "Email address". `type="email"`, `inputmode="email"`, `autocomplete="email webauthn"` (this is what enables passkey autofill), `autocapitalize="none"`, `spellcheck="false"`, autofocus on desktop only. Hint: "We'll email you a sign-in link and a code. No password."
4. **Primary button**: `Continue with email` (full width).
5. **Divider**: a rule with "or" centred.
6. **`Sign in with Google`**: full width, outlined, Google "G" mark at left (the official multi-colour SVG, self-hosted, unmodified, 18 px). Label text exactly "Sign in with Google".
7. **`Sign in with a passkey`**: full width, outlined, key icon. Only rendered when `PublicKeyCredential` exists. While the browser sheet is open it reads "Waiting for your passkey…".
8. **Footnote**, small: "New here? The same form creates your account." and "One account for Planning Poker, Tidemark, Sandglass and Sprint Diary."
9. Turnstile widget, when enabled, sits between the email hint and the primary button and reserves its height (65 px) so nothing jumps.

Behaviour:

- **Passkey autofill.** On load, if the browser supports conditional mediation, start a conditional passkey request. The browser then offers passkeys in the email field's autofill list. Choosing one signs in without any other step. The `Sign in with a passkey` button is the explicit path (modal browser sheet). If the explicit attempt is cancelled or no passkey exists, show an inline note under the button: "No passkey was used. You can sign in with email instead." Not an error style. The autofill request is started again after each attempt (after a pause), and not after a network or rate-limit failure. A passkey the server no longer knows says "That passkey isn't linked to an account any more." and is reported to the password manager (`signalUnknownCredential`).
- **Last used.** After a successful sign-in, remember the method (`email` | `google` | `passkey`) in `localStorage`. Next time, that control gets a small "Last used" tag at its right edge. Nothing is reordered.
- **Remembered address.** Prefill the email field with the last address used on this browser (the accounts client already keeps it for 15 minutes for the confirm page; keep a longer-lived, address-only copy for prefill, cleared by "Sign out" → "Forget this address on this device").
- **Submit.** Button shows a spinner and "Sending…", the field is read-only. On success the card swaps to the check-inbox state without a navigation.

### 3.2 Check your inbox (same URL, second state)

1. Context line as above (kept).
2. Title "Check your inbox".
3. Text: "We sent a sign-in link and a 6-digit code to **ada@example.com**. Click the link, or enter the code here." `Change` link after the address returns to state 1 with the address filled in.
4. **Code input** (section 5.4). Label "6-digit code". Hint "It expires in 15 minutes." Submits automatically when the sixth digit is entered; there is also a `Sign in` button for people who paste and press Enter.
5. **Resend**: "Didn't get it? `Send again`". Disabled for 30 s after each send with a visible countdown ("Send again in 24 s"). After a resend: "Sent. The newest code replaces the old one; earlier links still work."
6. Quiet line: "You can close this tab if you use the link. It opens here in a new one."
7. If this tab is still open when the link is confirmed in another tab, this tab notices (poll session on `visibilitychange` and every 5 s while visible) and moves on to the handoff by itself.

Errors in this state (inline, under the code input, `role="alert"`):

| Situation                       | Copy                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| Wrong code                      | "That code didn't match. Check the newest email and try again."                     |
| Too many wrong guesses (5)      | "That code is used up. Send a new one, or use the link in the email."               |
| Code expired                    | "That code has expired. Send a new one."                                            |
| Hourly code lockout for address | "Codes are paused for this address for a while. The link in the email still works." |
| Rate-limited by network         | "Too many attempts from your network. Wait a minute and try again."                 |

### 3.3 Confirm-link page (`/auth/confirm`)

Reached from the email. The page makes no request on load.

**Before the click** (the link may not be the visitor's own, so it shows no address):

- Card. Mark at top. Title "Sign in to Desk Drawer". If the browser that asked is this one and a return target is remembered: "You'll continue to **Tidemark**."
- One primary button: `Sign in`. Autofocused.
- Small text: "This link works once and expires 15 minutes after it was sent."

**After the click:**

- Success, same browser that asked → go to `/continue` (or `/`).
- Success, but a different account than this browser asked for (login CSRF guard, already in `packages/accounts`): no redirect. Title "Check the account". Text "You're now signed in as **eve@example.com**. If that's not your account, sign out." Buttons: `Continue` (primary) and `Sign out`.
- Success on a different device/browser than the one that asked (no pending sign-in remembered): title "You're signed in", text "Signed in as **ada@example.com** on this device. If you started on another device, enter the code from the email there." Button `Open your drawer`.
- Link expired / already used / malformed: title "This link can't be used". Text "It may have expired or been used already." Then the code path in place: email field (prefilled if remembered) + code input + `Sign in`, and `Email me a new link`.
- Address outside the allowed domains (the `ALLOWED_EMAIL_DOMAINS` re-check): "This address can't sign in here." + `Use a different address`.

### 3.4 Handoff (`/continue`)

Shown after any successful sign-in with a return target, and when an already-signed-in user arrives from a tool.

- Centred, no card. The tool's mark at 56 px, the animation in 4.5, and the line "Returning you to **Planning Poker**…".
- If the redirect has not happened after 3 s: show a button `Continue to Planning Poker` and "Taking longer than usual."
- **First sign-in with no name on the account**: before redirecting, the same page asks once: "What should we call you?" one text field (`autocomplete="name"`, max 80), `Continue` and `Skip`. Never shown again.
- **Passkey offer** (flag on, device supports platform authenticators, account has no passkey, not dismissed in the last 90 days, user signed in by email or Google): one extra step on this page: "Sign in faster next time?" "Add a passkey and skip the email." `Add a passkey` / `Not now`. `Not now` is as prominent as the offer; it's a link-button at equal size. Never stacked with the name question: name first on the first visit, passkey offer on a later one.

### 3.5 Signed-out and error states

| State                                    | Page / place           | Title                         | Body and actions                                                                                         |
| ---------------------------------------- | ---------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| Signed out (this device)                 | `/signed-out`          | "You're signed out"           | "You're signed out of Desk Drawer and its tools on this device." `Sign in again` · `Home`                |
| Signed out everywhere                    | `/signed-out`          | "Signed out everywhere"       | "Every session on every device has ended. It can take a moment for open tabs to notice." `Sign in again` |
| Session expired while on `/account`      | redirect to `/sign-in` | "Sign in"                     | Notice strip above the card: "Your session ended. Sign in to carry on."                                  |
| Arrived from a tool with a bad target    | `/sign-in`             | "Sign in to Desk Drawer"      | No tool chip, no warning. After sign-in → `/`.                                                           |
| Google sign-in cancelled                 | `/sign-in`             | —                             | Inline under the Google button: "Google sign-in was cancelled."                                          |
| Google account email not allowed         | `/sign-in`             | —                             | Notice strip (danger tone): "That Google account's address can't sign in here."                          |
| Google email matches an existing account | —                      | —                             | Signs in to that account and links Google to it (Google verifies the address). No extra screen.          |
| Email couldn't be sent                   | `/sign-in`             | —                             | Inline under the field: "Couldn't send the email. Try again."                                            |
| Turnstile failed                         | `/sign-in`             | —                             | "We couldn't check that you're human. Reload and try again."                                             |
| Offline                                  | any form               | —                             | Buttons stay enabled; on submit: "You're offline. Reconnect and try again."                              |
| Cookies blocked                          | `/sign-in`             | —                             | Notice strip: "Sign-in needs cookies. Allow them for deskdrawer.work and reload."                        |
| 404                                      | any                    | "Nothing in this compartment" | `Back to the drawer`                                                                                     |
| 5xx                                      | any                    | "Something jammed"            | "That's on us. Try again in a moment." `Reload`                                                          |

Rules for all of them: say what happened, then what to do; never say whether an address has an account; danger colour only for things the user must fix, never for "expired" or "cancelled".

### 3.6 Account page (`/account`)

Single column, max 640 px, four sections separated by rules, each with an H2 and a one-line description. No tabs.

1. **Profile.** Name (editable inline, `Save` appears on change). Email (read-only, with "This is how you sign in. It can't be changed yet.").
2. **Sign-in methods.** A list of rows, each: icon · method · status · action.
   - **Email link and code** — "ada@example.com" — always on, no action. Tag "Always available".
   - **Google** (flag) — "Connected as ada@gmail.com" + `Disconnect`, or "Not connected" + `Connect`. Disconnect asks for confirmation in a dialog ("You'll still be able to sign in by email.").
   - **Passkeys** (flag) — sub-list, section 3.7.
3. **Sessions.**
   - Line: "You're signed in on this device." If the session list is cheap to show (rows are shared in the identity DB): a list of sessions with device/browser summary, "Last active …", and "This device" tag on the current one. No per-row revoke in v1.
   - `Sign out` (this device, outlined) and `Sign out everywhere` (outlined, danger text). The second opens a dialog: title "Sign out everywhere?", body "This ends every session on every device, in every tool, including this one.", `Cancel` / `Sign out everywhere`.
4. **Appearance.** System · Light · Dark (three-way segmented control). Applies to the home app only; says so: "Each tool keeps its own setting."
5. **Your data.** Not a control. Four links, "Tidemark settings →" etc., and one sentence: "Each tool keeps its own data and has its own export and delete." Account deletion is out of scope for v1 (see open questions); the section ends with "To delete your account, write to {contact address}."

### 3.7 Passkeys list

- Heading row "Passkeys" + `Add a passkey` button. If the browser lacks WebAuthn: button hidden, text "This browser doesn't support passkeys."
- Empty: "No passkeys yet. A passkey signs you in with your fingerprint, face or screen lock, without waiting for an email."
- Each row: key icon · name (defaults to a guess from the authenticator/OS, e.g. "iPhone" or "Chrome on Windows"; editable with a pencil button that turns the name into a field) · "Added 3 Dec 2026 · Last used yesterday" · two plain buttons, `Rename` (turns the name into a field; Enter saves, Escape cancels, focus returns to the button) and `Remove` (danger colour). A tag says "Synced" when the backup flag says so, else "This device only". On a phone the buttons wrap under the text. Plain buttons instead of an overflow menu: two actions don't need a menu, and they stay one tap away.
- Adding needs a sign-in less than a day old. Otherwise `Add a passkey` opens an inline box: "For your security, confirm it's you." with `Email me a code` (Turnstile when on), then the code field; once confirmed, `Add a passkey` works.
- On load the page tells the password manager which passkeys the account still has (`signalAllAcceptedCredentials`, `signalCurrentUserDetails`); after `Remove`, that the passkey is gone. Browsers without the Signal API skip this.
- Remove → dialog: "Remove "iPhone"?" "You won't be able to sign in with it any more. Remove it from your device's password manager too." `Cancel` / `Remove`. Removing the last passkey is allowed because email always works.
- After adding: row appears highlighted for 2 s; toast-less inline confirmation "Passkey added." announced politely.

---

## 4. Visual system

### 4.1 Typography

Self-hosted via Fontsource, bundled by Vite into `/assets`, so `font-src 'self'` holds. No font CDN at runtime. Both packages exist at 5.3.0.

| Role      | Family                                                                                          | Use                                                          |
| --------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Display   | **Bricolage Grotesque Variable** (`@fontsource-variable/bricolage-grotesque`, wght only, latin) | Wordmark, H1, H2, tool names                                 |
| Body / UI | **Hanken Grotesk Variable** (`@fontsource-variable/hanken-grotesk`, latin)                      | Everything else. Digits are tabular by default.              |
| Label     | System mono: `ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace`             | Compartment label tabs, the 6-digit code, tags. No download. |

Fallback stacks: display `"Bricolage Grotesque Variable", ui-sans-serif, system-ui, sans-serif`; body `"Hanken Grotesk Variable", ui-sans-serif, system-ui, sans-serif`. Preload the two latin `woff2` files on `/`. `font-display: swap`.

Why these: Bricolage has slightly odd, hand-cut shapes at large sizes, which gives the plain drawer a voice without a serif (Tidemark owns the serif) and without a condensed industrial face (Sandglass owns that). Hanken is quiet and legible at 16 px. Mono labels are the label-maker strip on each compartment.

Type scale (rem, 16 px root). Mobile first; the two display sizes grow at ≥ 720 px.

| Token             | Size / line-height    | Weight | Family  | Notes                                 |
| ----------------- | --------------------- | ------ | ------- | ------------------------------------- |
| `--dd-text-hero`  | 2.25/1.08 → 3.5/1.04  | 700    | display | letter-spacing −0.02em                |
| `--dd-text-h1`    | 1.75/1.15 → 2.25/1.12 | 700    | display | page titles, card titles on auth: 1.5 |
| `--dd-text-h2`    | 1.25/1.25             | 650    | display | section headings, tool names          |
| `--dd-text-body`  | 1/1.55                | 400    | body    |                                       |
| `--dd-text-long`  | 1.0625/1.7            | 400    | body    | About, Privacy; max 62ch              |
| `--dd-text-small` | 0.875/1.45            | 400    | body    | hints, footnotes; never below this    |
| `--dd-text-label` | 0.75/1.2              | 500    | mono    | uppercase, letter-spacing 0.08em      |
| `--dd-text-code`  | 1.5/1                 | 500    | mono    | code input digits                     |
| action            | 1/1                   | 600    | body    | buttons                               |

### 4.2 Colour tokens

The home page owns neutrals and one metal. Contrast ratios below are WCAG 2 against `paper / tray / card`, computed for these exact values.

**Light ("manila")**

| Token              | Hex       | Use                                                               | Contrast (paper / tray / card) |
| ------------------ | --------- | ----------------------------------------------------------------- | ------------------------------ |
| `--dd-paper`       | `#f6f1e7` | page background, `theme-color`                                    |                                |
| `--dd-tray`        | `#ebe3d3` | drawer interior (recessed), footer band                           |                                |
| `--dd-card`        | `#fffdf8` | raised surfaces: compartments' floor on hover, auth card, dialogs |                                |
| `--dd-line`        | `#d9cfbc` | dividers, compartment rules (decorative)                          |                                |
| `--dd-line-strong` | `#857966` | input and outlined-button borders (needs 3:1)                     | 3.79 / 3.34 / 4.20             |
| `--dd-ink`         | `#1f1b16` | text, primary button fill                                         | 15.2 / 13.4 / 16.8             |
| `--dd-ink-2`       | `#5a5247` | secondary text                                                    | 6.83 / 6.02 / 7.56             |
| `--dd-ink-3`       | `#675d4f` | hints, labels, placeholders                                       | 5.73 / 5.06 / 6.35             |
| `--dd-on-ink`      | `#fffdf8` | text on ink fills                                                 | 16.8 on ink                    |
| `--dd-brass`       | `#b5832a` | drawer pull, wordmark pull, decorative only                       | (not for text)                 |
| `--dd-brass-text`  | `#7d5510` | "Last used" tag text, links on hover underline colour             | 5.87 / 5.18 / 6.50             |
| `--dd-focus`       | `#1f5fbf` | focus ring, text links                                            | 5.41 / 4.77 / 5.99             |
| `--dd-ok`          | `#1e6b45` | success text and icon                                             | 5.75 / 5.07 / 6.37             |
| `--dd-danger`      | `#b3261e` | error text, destructive action text                               | 5.81 / 5.12 / 6.43             |
| `--dd-danger-wash` | `#fbe9e6` | error notice background                                           |                                |
| `--dd-ok-wash`     | `#e6f3ea` | success notice background                                         |                                |

**Dark ("drawer shut")**

| Token              | Hex       | Contrast (paper / tray / card)         |
| ------------------ | --------- | -------------------------------------- |
| `--dd-paper`       | `#17140f` |                                        |
| `--dd-tray`        | `#0f0d09` | (recessed is darker)                   |
| `--dd-card`        | `#231f18` |                                        |
| `--dd-line`        | `#352f25` |                                        |
| `--dd-line-strong` | `#7d7361` | 3.93 / 4.16 / 3.51                     |
| `--dd-ink`         | `#f3ede1` | 15.8 / 16.7 / 14.1                     |
| `--dd-ink-2`       | `#c9c0b0` | 10.2 / 10.8 / 9.10                     |
| `--dd-ink-3`       | `#a39a88` | 6.59 / 6.97 / 5.88                     |
| `--dd-on-ink`      | `#17140f` | primary button is light with dark text |     |
| `--dd-brass`       | `#d9a441` | 8.17 / 8.63 / 7.29                     |
| `--dd-brass-text`  | `#d9a441` | same                                   |
| `--dd-focus`       | `#7fb2f5` | 8.39 / 8.86 / 7.49                     |
| `--dd-ok`          | `#7cc79e` | 9.20 / 9.72 / 8.21                     |
| `--dd-danger`      | `#f2877e` | 7.47 / 7.90 / 6.67                     |
| `--dd-danger-wash` | `#3a1c19` |                                        |
| `--dd-ok-wash`     | `#16301f` |                                        |

The primary button is ink on both schemes (dark fill in light, light fill in dark), the same choice Sprint Diary makes, so that no brand hue competes with the tools.

**Tool identity colours.** Taken from each app's own favicon and theme. `mark` is the colour as the tool uses it (for fills, dots, the tab edge). `text` is a variant safe for text and thin strokes on the home page's surfaces.

| Tool           | Token stem       | `mark` (both schemes) | `text` light                   | `text` dark                    | Source                                                      |
| -------------- | ---------------- | --------------------- | ------------------------------ | ------------------------------ | ----------------------------------------------------------- |
| Planning Poker | `--dd-poker`     | `#4f46e5`             | `#4f46e5` (5.59 / 4.93 / 6.19) | `#a5a0fa` (7.88 / 8.33 / 7.03) | favicon indigo                                              |
| Tidemark       | `--dd-tidemark`  | `#487a5a`             | `#356246` (6.25 / 5.51 / 6.92) | `#8fba9d` (8.46 / 8.95 / 7.56) | Sage 50 / 40 / 70                                           |
| Sandglass      | `--dd-sandglass` | `#f86505`             | `#a83c00` (5.63 / 4.97 / 6.24) | `#ff8f57` (8.15 / 8.61 / 7.28) | Ember 60 / darkened / 70                                    |
| Sprint Diary   | `--dd-sprint`    | `#1f9e8c`             | `#0a6f61` (5.39 / 4.76 / 5.97) | `#4cc4b2` (8.61 / 9.10 / 7.69) | favicon teal (coral `#e2534d` appears only inside its mark) |

Each compartment sets `--dd-tool: <mark>` and `--dd-tool-text: <text>` on itself; everything inside reads those two variables.

### 4.3 How a tool's identity appears on the home page

Four places, and only these:

1. **Its own mark**, unmodified: the tool's `favicon.svg`, copied at build time to `/tools/{id}.svg`, shown at 48 px in the compartment (56 px on the handoff page, 20 px in chips). Three of the four marks carry their own dark rounded square; Planning Poker's is two free-standing cards. To make them sit alike, every mark is placed in a 48 px slot with `border-radius: 12px` and, for Poker only, a `--dd-card` plate behind it with a 1 px `--dd-line` border.
2. **The label tab**: a mono uppercase label at the top-left of the compartment, with a 3 px left edge in `--dd-tool`. Label text is `--dd-ink-2`, not the tool colour.
3. **The compartment floor on hover/focus**: `background: color-mix(in oklab, var(--dd-tool) 8%, var(--dd-card))` and the left edge grows from 3 px to 6 px.
4. **The `Open` arrow** and the footer dot: `--dd-tool-text` / `--dd-tool`.

Not done: tool-coloured buttons, tool-coloured headings, gradients, tinting the whole page when arriving from a tool. On `/sign-in` the tool appears as its mark + name in a neutral chip.

### 4.4 Space, shape, elevation

- **Spacing scale** (4 px base): `--dd-space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 24, `-6` 32, `-7` 48, `-8` 64, `-9` 96.
- **Page gutter** 16 px (< 480), 24 px (≥ 480), 32 px (≥ 960). **Content width** max 1040 px for home, 640 px for account, 62ch for prose, 400 px for auth cards.
- **Section rhythm** on home: `--dd-space-7` between sections on mobile, `--dd-space-8` from 720 px.
- **Radii**: `--dd-radius-s` 6 px (inputs, buttons, tags), `--dd-radius-m` 10 px (compartments, notices), `--dd-radius-l` 16 px (the tray, auth card, dialogs). Pills only for the avatar.
- **Borders**: 1 px. Inputs and outlined buttons use `--dd-line-strong`; everything decorative uses `--dd-line`.
- **Elevation** has two directions:
  - _Recessed_ (the tray): `background: var(--dd-tray); box-shadow: inset 0 2px 0 rgb(0 0 0 / 0.06), inset 0 12px 16px -12px rgb(0 0 0 / 0.18);` (dark scheme: 0.4 and 0.6 alphas). The top inner shadow is the shadow of the desk above the open drawer.
  - _Raised_ (auth card, dialogs, hovered compartment): `box-shadow: 0 1px 0 rgb(0 0 0 / 0.04), 0 8px 24px -12px rgb(0 0 0 / 0.18);` plus the 1 px line.
- **Touch targets**: 44 px minimum height for every control; code cells 48 × 56.

### 4.5 Motion

Tokens: `--dd-dur-fast` 120 ms, `--dd-dur` 200 ms, `--dd-dur-slow` 360 ms, `--dd-ease` `cubic-bezier(0.2, 0.8, 0.2, 1)` (ease-out, no overshoot).

| Moment                                                                             | Motion                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Drawer opens** (home, first view per browser session, keyed in `sessionStorage`) | The tray translates from `translateY(-20px)` and `opacity 0` to rest over 360 ms; its inner top shadow fades in over the same time. Compartments follow with a 40 ms stagger, each `translateY(8px)` → 0 and opacity 0 → 1 over 200 ms. Total under 600 ms. Never replays on back-navigation. |
| Compartment hover / focus                                                          | Floor tint and tab edge over 120 ms. Mark lifts `translateY(-2px)` over 120 ms. The arrow moves 2 px right.                                                                                                                                                                                   |
| Button press                                                                       | `transform: scale(0.98)` over 80 ms.                                                                                                                                                                                                                                                          |
| Sign-in card state change                                                          | Outgoing content fades out 120 ms, incoming fades in 200 ms. Card height animates only if `interpolate-size` is supported; otherwise it snaps.                                                                                                                                                |
| Code cell filled                                                                   | None. Wrong code: the row shifts 4 px left-right twice over 240 ms, with the error text; the text is the message, the shake is optional garnish.                                                                                                                                              |
| **Handoff**                                                                        | The tool mark rises 12 px and fades to 0 over 360 ms after a 400 ms hold, a 2 px `--dd-line` "drawer lip" stays where it was. Loops only if the redirect is slow (once per 1.2 s).                                                                                                            |
| Passkey row added                                                                  | Background from `--dd-ok-wash` to transparent over 2 s.                                                                                                                                                                                                                                       |

`prefers-reduced-motion: reduce`: every transform is removed; opacity changes shorten to 120 ms; the drawer-open and handoff animations do not run; the slow-redirect state shows a static "…" instead of a loop. No parallax, no scroll-linked animation, no infinite animation anywhere.

### 4.6 Iconography

- Self-hosted Font Awesome Free 7 SVGs, the way Tidemark and Sandglass do it: a `scripts/copy-icons.mjs` copies a fixed list into `public/icons/fa/{solid,regular}/` and `setIconPath("/icons/fa")` is called before any component loads.
- **Regular** (outline) style for UI; **solid** only for the filled states (check, warning).
- Icon list for v1 (keep the copy script to exactly these): `regular/envelope`, `solid/key`, `solid/fingerprint`, `solid/arrow-right`, `solid/arrow-up-right-from-square`, `solid/arrow-left`, `solid/check`, `solid/circle-check`, `solid/triangle-exclamation`, `solid/circle-info`, `solid/xmark`, `solid/ellipsis`, `solid/pen`, `solid/trash`, `solid/right-from-bracket`, `regular/user`, `solid/desktop`, `solid/mobile-screen`, `solid/sun`, `solid/moon`, `solid/circle-half-stroke`, `solid/rotate-right`, `solid/wifi` (offline is conveyed in text; the icon is decoration).
- Not from Font Awesome: the **Google "G"** (official asset, own file `/icons/google-g.svg`, never recoloured), the four **tool marks** (`/tools/*.svg`), and the Desk Drawer mark.
- Sizes: 16 px inline with text, 20 px in buttons and rows, 24 px standalone. Icons are decorative (`aria-hidden`) wherever a text label is present; icon-only buttons carry an `aria-label`.

### 4.7 Logo and wordmark

**The mark: an open drawer seen from the front, with four tabs showing.** Buildable as follows.

`viewBox="0 0 64 64"`.

1. Background plate: `<rect width="64" height="64" rx="14" fill="#1f1b16"/>`.
2. Four tabs, standing up out of the drawer, drawn before the drawer front so it overlaps their bottoms. Each is a `rect` 7 wide, `rx="2"`, bottom edge at y = 34, x positions 14, 24, 33, 43 (gaps of 3, 2, 3: the slight irregularity is deliberate), with different heights so they read as different things:
   - x=14, y=20, height 14, fill `#4f46e5` (Planning Poker)
   - x=24, y=16, height 18, fill `#487a5a` (Tidemark)
   - x=33, y=22, height 12, fill `#f86505` (Sandglass)
   - x=43, y=18, height 16, fill `#1f9e8c` (Sprint Diary)
3. Drawer front: `<rect x="9" y="30" width="46" height="22" rx="4" fill="#f6f1e7"/>`.
4. Pull: `<rect x="25" y="39" width="14" height="4" rx="2" fill="#b5832a"/>`.

Variants:

- **Favicon** (`/favicon.svg`): as above. At 16 px the tabs become four coloured ticks above a pale bar, which is still the idea.
- **Monochrome** (for the footer and for print): drop the plate; tabs and drawer front become `currentColor` outlines, `stroke-width="3"`, `fill="none"`, `stroke-linejoin="round"`; the pull is a filled `currentColor` rect.
- **Maskable** (`/icon-maskable.svg`): same art scaled to 70% and centred on a full-bleed `#1f1b16` square with no radius. Export 192, 512, 512-maskable PNGs and a 180 px `apple-touch-icon`, as Tidemark does.
- On the dark scheme the header mark keeps its dark plate but gains a 1 px `--dd-line` border so it doesn't dissolve into the page.

**The wordmark:** "Desk Drawer" in Bricolage Grotesque, two words, title case, `Desk` at weight 400 and `Drawer` at weight 700, letter-spacing −0.01em, word space reduced to 0.18em. Colour `--dd-ink`. Lockup: mark at cap-height × 1.6, 10 px gap, wordmark baseline-aligned to the bottom edge of the drawer front. Header size: mark 28 px, text 1.125rem. Ship the wordmark as live text in the header (it's a link to `/` with accessible name "Desk Drawer, home") and as outlined paths in a separate `wordmark.svg` for use outside the site.

**The pull motif** (used on the auth card and the 404 page): a 56 × 6 px `--dd-brass` bar with 3 px radius, centred, 16 px below the card's top edge, with a 1 px darker bottom edge (`color-mix(in oklab, var(--dd-brass) 70%, black)`). Purely decorative, `aria-hidden`.

---

## 5. Components

Class prefix `dd-`. All are small; none needs a framework-level abstraction beyond a function component.

### 5.1 Tool registry (data, not UI)

One module, `src/shared/tools.ts`, used by both the Worker and the client. It is the only source of tool names, colours and origins on any page.

```ts
type Tool = {
  id: "poker" | "tidemark" | "sandglass" | "sprintdiary";
  name: string; // "Planning Poker"
  label: string; // label-tab text: "CARDS" | "TIDE TABLE" | "TIMER" | "NOTEBOOK"
  blurb: string; // one line, max 60 chars
  note?: string; // "No account needed for quick rooms"
  origin: string; // "https://poker.deskdrawer.work"
  mark: string; // "/tools/poker.svg"
  color: string; // mark colour
  textLight: string;
  textDark: string;
};
```

Copy for v1:

| id            | name           | label        | blurb                                                | note                               |
| ------------- | -------------- | ------------ | ---------------------------------------------------- | ---------------------------------- |
| `poker`       | Planning Poker | `CARDS`      | Estimate together, in real time.                     | No account needed for quick rooms. |
| `tidemark`    | Tidemark       | `TIDE TABLE` | A quiet reflection at each end of the working day.   |                                    |
| `sandglass`   | Sandglass      | `TIMER`      | Clock in, count the day down, timesheet filled in.   |                                    |
| `sprintdiary` | Sprint Diary   | `NOTEBOOK`   | A team sprint diary that becomes your retrospective. |                                    |

### 5.2 Layout and navigation

| Component      | Description                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SiteHeader`   | 56 px tall, page gutter, wordmark left, one action right (`Sign in` or `AccountMenu`). Not sticky. On auth pages: wordmark only, centred.                                                   |
| `SiteFooter`   | Section 2. `--dd-tray` band, top rule.                                                                                                                                                      |
| `AccountMenu`  | Button: 28 px avatar circle (initial, `--dd-ink` fill, `--dd-on-ink` text) + first name (hidden < 480 px) + chevron. Menu items: Account, Appearance submenu or inline three-way, Sign out. |
| `SchemeToggle` | Three-way segmented control: System · Light · Dark, icons + text. A radio group.                                                                                                            |
| `SkipLink`     | "Skip to content", first focusable element, visible on focus.                                                                                                                               |

### 5.3 Home

| Component          | Description                                                                                                                                                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Tray`             | `<ul>` with the recessed style, radius-l, padding 8 px. CSS grid: 1 column < 600 px; 2 columns 600–959; 3 columns ≥ 960 (4 tools + the empty slot = 5 cells; the empty slot spans the remaining cell, and with 3 columns the sixth cell is left as bare tray). Gap 8 px.                                             |
| `Compartment`      | `<li>` containing one `<a>` that fills it. Background `--dd-paper`, radius-m, padding 20 px, min-height 148 px. Layout: label tab (top-left) · mark 48 px (top-right) · name (h2) · blurb · optional note (small, `--dd-ink-3`) · bottom row: status line left (signed-in only), `Open →` right in `--dd-tool-text`. |
| `EmptyCompartment` | `<li aria-hidden="true">`. 1 px dashed `--dd-line-strong` border at 50% opacity, no fill, mono label "ROOM FOR MORE" centred in `--dd-ink-3`. Not focusable.                                                                                                                                                         |
| `KeyStrip`         | Three items, each icon (key, arrow-right, a simple box) + one sentence. Stacked on mobile, 3 columns ≥ 720 px. Followed by the CTA button.                                                                                                                                                                           |

### 5.4 Forms and auth

| Component        | Description                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AuthCard`       | `--dd-card`, raised, radius-l, padding 24 px (32 px ≥ 480), max 400 px, pull motif at top. Contains one `<h1>`.                                                                                                                                                                                                                                                                                                           |
| `ToolChip`       | Inline-flex: mark 20 px + tool name (weight 600). `--dd-paper` fill, 1 px `--dd-line`, radius-s, padding 4/8. Values from the registry only.                                                                                                                                                                                                                                                                              |
| `TextField`      | Label above (weight 600), input 48 px tall, 1 px `--dd-line-strong`, radius-s, `--dd-card` fill; hint below in `--dd-ink-3`; error replaces hint in `--dd-danger` with a triangle icon; `aria-describedby` wires both. Focus: 2 px `--dd-focus` outline, 2 px offset.                                                                                                                                                     |
| `CodeInput`      | **One** real `<input>` (`inputmode="numeric"`, `autocomplete="one-time-code"`, `pattern="\d{6}"`, `maxlength="6"`), styled so its six characters sit in six drawn cells: mono 1.5rem, `letter-spacing` sized to the cell pitch, and a background of six 48 × 56 rounded boxes behind it. One input means paste, SMS/email autofill, screen readers and backspace all behave natively; six separate inputs break all four. |
| `Button`         | 44 px min height, radius-s, weight 600. Variants: `primary` (ink fill), `outlined` (1 px `--dd-line-strong`, transparent), `plain` (text, underlined on hover), `danger-outlined` (text and border-on-hover in `--dd-danger`). Loading state: spinner replaces the leading icon, label changes ("Sending…"), `aria-busy="true"`, stays focusable, ignores clicks.                                                         |
| `ProviderButton` | `outlined` button, full width, leading 18–20 px mark, label left-aligned after the mark, optional trailing `Tag` ("Last used").                                                                                                                                                                                                                                                                                           |
| `OrDivider`      | `<div role="separator">` with a rule either side of "or" in `--dd-ink-3`.                                                                                                                                                                                                                                                                                                                                                 |
| `Notice`         | Inline message strip: icon + text, radius-m, 12/16 padding. Tones: `info` (`--dd-tray`), `ok` (`--dd-ok-wash`), `danger` (`--dd-danger-wash`). `role="status"` for info/ok, `role="alert"` for danger.                                                                                                                                                                                                                    |
| `Tag`            | Mono label style, 2/6 padding, radius-s, 1 px `--dd-line`. "Last used", "This device", "Synced", "Always available".                                                                                                                                                                                                                                                                                                      |
| `ResendControl`  | Text + `plain` button with a countdown; while disabled it is `aria-disabled` (not `disabled`), so it stays in the tab order and reads its remaining time.                                                                                                                                                                                                                                                                 |
| `HandoffStage`   | Section 3.4: mark, animated lift, status text in a live region, late `Continue` button.                                                                                                                                                                                                                                                                                                                                   |

### 5.5 Account

| Component       | Description                                                                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Section`       | `<section aria-labelledby>` with h2 + one-line description, top rule, 32 px vertical padding.                                                                                                  |
| `MethodRow`     | Grid: icon 20 px · title + detail (stacked) · action. On < 480 px the action drops under the text, full width.                                                                                 |
| `PasskeyRow`    | `MethodRow` with inline rename and `Rename`/`Remove` buttons.                                                                                                                                  |
| `SessionRow`    | Device icon · "Chrome on macOS" · "Last active 2 hours ago" · optional `Tag` "This device".                                                                                                    |
| `ConfirmDialog` | Modal dialog, max 420 px, title, one paragraph, two buttons right-aligned (stacked full-width on mobile, destructive action last). Focus starts on `Cancel`. Escape and backdrop click cancel. |
| `InlineEdit`    | Text → field swap with `Save` / `Cancel`; Enter saves, Escape cancels, focus returns to the edit button.                                                                                       |

---

## 6. Wireframes

Mobile first (360 px wide drawn). Desktop differences are listed under each.

### 6.1 Home, signed-out

```
┌──────────────────────────────────────┐
│ [▤] Desk Drawer            [Sign in] │  header 56
├──────────────────────────────────────┤
│                                      │
│ Small tools for                      │  h1, hero
│ the working day.                     │
│                                      │
│ Four of them so far. One account     │  body, ink-2
│ opens all of them.                   │
│                                      │
│ ╔══════════════════════════════════╗ │  tray (recessed)
│ ║┌────────────────────────────────┐║ │
│ ║│▌CARDS                    [mark]│║ │  label tab + mark 48
│ ║│ Planning Poker                 │║ │  h2
│ ║│ Estimate together, in real     │║ │
│ ║│ time.                          │║ │
│ ║│ No account needed for quick    │║ │  note, small
│ ║│ rooms.                         │║ │
│ ║│                        Open →  │║ │
│ ║└────────────────────────────────┘║ │
│ ║┌────────────────────────────────┐║ │
│ ║│▌TIDE TABLE               [mark]│║ │
│ ║│ Tidemark                       │║ │
│ ║│ A quiet reflection at each end │║ │
│ ║│ of the working day.            │║ │
│ ║│                        Open →  │║ │
│ ║└────────────────────────────────┘║ │
│ ║┌────────────────────────────────┐║ │
│ ║│▌TIMER                    [mark]│║ │
│ ║│ Sandglass  …                   │║ │
│ ║└────────────────────────────────┘║ │
│ ║┌────────────────────────────────┐║ │
│ ║│▌NOTEBOOK                 [mark]│║ │
│ ║│ Sprint Diary  …                │║ │
│ ║└────────────────────────────────┘║ │
│ ║┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┐ ║ │
│ ║        ROOM FOR MORE             ║ │  dashed, 72 tall on mobile
│ ║└ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┘ ║ │
│ ╚══════════════════════════════════╝ │
│                                      │
│ One key                              │  h2
│ ⚿  No passwords. We email you a      │
│    link and a code.                  │
│ →  One sign-in. Every tool opens.    │
│ ▢  Your data stays in each tool.     │
│                                      │
│ [ Sign in or create an account     ] │  primary, full width
│                                      │
├──────────────────────────────────────┤
│ [▤] Desk Drawer                      │  footer, tray colour
│ Made by Yehudar Development          │
│ ● Planning Poker   ● Tidemark        │
│ ● Sandglass        ● Sprint Diary    │
│ About · Privacy                      │
│ Appearance  [System|Light|Dark]      │
└──────────────────────────────────────┘
```

Desktop (≥ 960 px): content column 1040 px. Hero text left-aligned, max 16ch for the h1, with 96 px above. Tray is a 3 × 2 grid: row 1 = Poker, Tidemark, Sandglass; row 2 = Sprint Diary, empty compartment, bare tray. "One key" becomes three columns with the button left-aligned beneath, auto width. Footer is one row.

Tablet (600–959): tray 2 columns; the empty compartment takes the sixth cell.

Heading order: h1 hero → h2 (visually hidden) "The tools" → h3 each tool name → h2 "One key". (So tool names are h3 in markup even though they use the h2 type style.)

### 6.2 Home, signed-in

```
┌──────────────────────────────────────┐
│ [▤] Desk Drawer             (A) Ada ▾│
├──────────────────────────────────────┤
│ Your drawer                          │  h1
│ Signed in as ada@example.com         │  small, ink-2
│                                      │
│ ╔══════════════════════════════════╗ │
│ ║┌────────────────────────────────┐║ │
│ ║│▌TIMER                    [mark]│║ │  most recently opened first
│ ║│ Sandglass                      │║ │
│ ║│ Clock in, count the day down…  │║ │
│ ║│ Opened today           Open →  │║ │  status left, action right
│ ║└────────────────────────────────┘║ │
│ ║ … Tidemark · Opened yesterday    ║ │
│ ║ … Planning Poker                 ║ │  no record → no status text
│ ║ … Sprint Diary                   ║ │
│ ║ ┌ ─ ─ ─  ROOM FOR MORE  ─ ─ ─ ┐  ║ │
│ ╚══════════════════════════════════╝ │
├──────────────────────────────────────┤
│ footer                               │
└──────────────────────────────────────┘
```

No "One key" section. Tools never opened keep registry order after the opened ones. Order is computed on the server so the list does not reshuffle after paint.

### 6.3 Sign-in, arriving from a tool

```
┌──────────────────────────────────────┐
│           [▤] Desk Drawer            │  header: wordmark only
│                                      │
│ ┌──────────────────────────────────┐ │
│ │            ▬▬▬▬▬▬▬▬              │ │  brass pull
│ │                                  │ │
│ │ [♠ Planning Poker]               │ │  ToolChip
│ │ Sign in                          │ │  h1
│ │ to continue to Planning Poker.   │ │
│ │                                  │ │
│ │ Email address                    │ │
│ │ ┌──────────────────────────────┐ │ │
│ │ │ ada@example.com              │ │ │
│ │ └──────────────────────────────┘ │ │
│ │ We'll email you a sign-in link   │ │
│ │ and a code. No password.         │ │
│ │                                  │ │
│ │ [     Continue with email      ] │ │  primary
│ │                                  │ │
│ │ ─────────────  or  ───────────── │ │
│ │                                  │ │
│ │ [ G  Sign in with Google       ] │ │  outlined
│ │ [ ⚿ Sign in with a passkey [LU]] │ │  outlined + "Last used" tag (LU)
│ │                                  │ │
│ │ New here? The same form creates  │ │  small
│ │ your account.                    │ │
│ └──────────────────────────────────┘ │
│                                      │
│       ← Back to Planning Poker       │  plain link
│                                      │
│          About · Privacy             │  minimal footer
└──────────────────────────────────────┘
```

Without a tool: no chip, h1 "Sign in to Desk Drawer", no sub-line, no "Back to" link, footnote adds "One account for Planning Poker, Tidemark, Sandglass and Sprint Diary."

Desktop: identical card, centred horizontally, top margin `min(18vh, 160px)`. No side illustration.

Tab order: skip link → wordmark → email → (Turnstile) → Continue → Google → passkey → Back link → footer links.

### 6.4 Check your inbox

```
│ ┌──────────────────────────────────┐ │
│ │            ▬▬▬▬▬▬▬▬              │ │
│ │ [♠ Planning Poker]               │ │
│ │ Check your inbox                 │ │  h1, receives focus
│ │ We sent a sign-in link and a     │ │
│ │ 6-digit code to                  │ │
│ │ ada@example.com.  Change         │ │
│ │                                  │ │
│ │ 6-digit code                     │ │
│ │ ┌───┐┌───┐┌───┐ ┌───┐┌───┐┌───┐  │ │  one input, six cells,
│ │ │ 4 ││ 1 ││ 9 │ │   ││   ││   │  │ │  wider gap after the 3rd
│ │ └───┘└───┘└───┘ └───┘└───┘└───┘  │ │
│ │ It expires in 15 minutes.        │ │
│ │                                  │ │
│ │ [           Sign in            ] │ │
│ │                                  │ │
│ │ Didn't get it? Send again in 24s │ │
│ │                                  │ │
│ │ If you use the link, it opens in │ │  small, ink-3
│ │ a new tab. You can close this    │ │
│ │ one.                             │ │
│ └──────────────────────────────────┘ │
```

### 6.5 Confirm link

```
│ ┌──────────────────────────────────┐ │
│ │            ▬▬▬▬▬▬▬▬              │ │
│ │              [▤]                 │ │  mark 40
│ │     Sign in to Desk Drawer       │ │  h1, centred
│ │  You'll continue to Tidemark.    │ │  only if known
│ │                                  │ │
│ │ [           Sign in            ] │ │  primary, autofocus
│ │                                  │ │
│ │ This link works once and expires │ │
│ │ 15 minutes after it was sent.    │ │
│ └──────────────────────────────────┘ │
```

Failure variant: h1 "This link can't be used", sentence, then email field + code input + `Sign in`, then `Email me a new link` as a plain button.

Wrong-account variant: h1 "Check the account", sentence with the address in bold, `Continue` (primary) and `Sign out` (outlined) side by side (stacked < 360 px).

### 6.6 Handoff

```
┌──────────────────────────────────────┐
│           [▤] Desk Drawer            │
│                                      │
│                                      │
│               [mark]                 │  56 px, lifts and fades
│              ───────                 │  drawer lip, 72 × 2
│                                      │
│   Returning you to Planning Poker…   │  live region
│                                      │
│  (after 3 s)                         │
│   Taking longer than usual.          │
│   [ Continue to Planning Poker ]     │
└──────────────────────────────────────┘
```

Name question variant replaces the status text with: h1 "What should we call you?", one field, `Continue` (primary) and `Skip` (plain). Passkey offer variant: h1 "Sign in faster next time?", one sentence, `Add a passkey` (primary) and `Not now` (outlined, same size), stacked full width so neither label wraps on a phone. "Not now" is remembered per account in this browser for 90 days.

### 6.7 Account

```
┌──────────────────────────────────────┐
│ [▤] Desk Drawer             (A) Ada ▾│
├──────────────────────────────────────┤
│ ← Your drawer                        │
│ Account                              │  h1
│ ──────────────────────────────────── │
│ Profile                              │  h2
│ Name                                 │
│ ┌──────────────────────────────┐     │
│ │ Ada Lovelace                 │     │
│ └──────────────────────────────┘     │
│ Email                                │
│ ada@example.com                      │
│ This is how you sign in. It can't    │
│ be changed yet.                      │
│ ──────────────────────────────────── │
│ Sign-in methods                      │  h2
│ ✉  Email link and code               │
│    ada@example.com [ALWAYS AVAILABLE]│
│ G  Google                            │
│    Not connected                     │
│    [ Connect ]                       │
│                                      │
│ Passkeys              [Add a passkey]│  h3
│ ⚿  iPhone  [SYNCED]              ⋯  │
│    Added 3 Dec 2026 · Last used      │
│    yesterday                         │
│ ⚿  Chrome on Windows             ⋯  │
│    Added 12 Nov 2026 · Never used    │
│ ──────────────────────────────────── │
│ Sessions                             │  h2
│ ▭  Safari on iPhone   [THIS DEVICE]  │
│    Active now                        │
│ ▭  Chrome on Windows                 │
│    Last active 2 days ago            │
│ [ Sign out ]                         │
│ [ Sign out everywhere ]              │  danger-outlined
│ ──────────────────────────────────── │
│ Appearance                           │  h2
│ [ System | Light | Dark ]            │
│ Each tool keeps its own setting.     │
│ ──────────────────────────────────── │
│ Your data                            │  h2
│ Each tool keeps its own data and has │
│ its own export and delete.           │
│ Planning Poker →   Tidemark →        │
│ Sandglass →        Sprint Diary →    │
└──────────────────────────────────────┘
```

Desktop: same single column at 640 px, row actions right-aligned on the row's first line, the two sign-out buttons side by side.

### 6.8 Signed-out, 404, About/Privacy

- **Signed-out**: `AuthCard` without the pull; `circle-check` icon in `--dd-ok`, h1, one sentence, `Sign in again` (primary), `Home` (plain).
- **404**: centred; a single empty dashed compartment 200 × 120 with the mono label "EMPTY"; h1 "Nothing in this compartment"; `Back to the drawer`.
- **About / Privacy**: header, `← Home`, h1, prose at 62ch with h2s, footer. Tool mentions in About use `ToolChip`.

---

## 7. Accessibility

Target: WCAG 2.2 AA.

- **Contrast.** Every text token in 4.2 meets 4.5:1 on all three surfaces it can sit on, in both schemes. Input and outlined-button borders (`--dd-line-strong`) meet 3:1. `--dd-brass` (light) is decorative only. Tool `mark` colours are never used for text; `text` variants are.
- **Colour is never the only signal.** Tools are distinguished by name and mark; errors carry an icon and words; "Last used" and "This device" are text tags.
- **Focus.** A visible 2 px `--dd-focus` outline at 2 px offset on every interactive element, never removed. On a compartment the outline wraps the whole cell. Focus is not obscured by anything (no sticky header).
- **Focus management.** State changes inside the auth card move focus to the new `<h1>` (`tabindex="-1"`). Dialogs trap focus, start on the least destructive action, and return focus to the trigger. After inline rename, focus returns to the edit button. Route changes focus the page `<h1>` and update `document.title` ("Sign in · Desk Drawer").
- **Live regions.** Errors: `role="alert"`. Confirmations ("Sent.", "Passkey added.", "Returning you to…"): `role="status"`. The resend countdown is not live; only its end state ("You can send again") is announced once.
- **Forms.** Every input has a visible `<label>`. Hints and errors are tied with `aria-describedby`; invalid fields set `aria-invalid`. Autocomplete tokens: `email webauthn`, `one-time-code`, `name`. No placeholder-as-label. Validation on submit, not on blur, except the code's digit filter.
- **Accessible authentication (3.3.8).** No cognitive test is required: the link needs no transcription, the code field accepts paste and autofill, passkeys and Google are alternatives. Turnstile runs in managed mode.
- **Target size.** 44 × 44 minimum; overflow menus and the `Change` link included (pad the hit area).
- **Structure.** One `<h1>` per page; landmarks `header`, `main`, `footer`, and `nav` with a label for the footer link groups; a skip link. The tray is a `<ul>`; the empty compartment is `aria-hidden` and not in the tab order.
- **Link names.** A compartment's link name is the tool name plus blurb ("Planning Poker. Estimate together, in real time."); the visible "Open →" is `aria-hidden` so it is not read as a second, vague link. Links that leave the apex do not open new tabs.
- **Motion.** Section 4.5's reduced-motion rules. Nothing flashes. No autoplay loop longer than 5 s except the slow-handoff loop, which stops when the button appears.
- **Zoom and reflow.** No horizontal scroll at 320 px or at 400% zoom. Text sizes in rem. The code input's cells scale with font size.
- **Language and direction.** `lang="en"`. Use logical properties (`margin-inline`, `padding-block`, `inset-inline-start` for the tab edge) so an RTL locale needs no layout rewrite. Dates via `Intl.DateTimeFormat` and `Intl.RelativeTimeFormat`.
- **Timeouts.** The 15-minute expiry is stated up front on every surface that depends on it, and expiry is always recoverable in place (send again) without losing the return target.
- **Without JavaScript.** `/`, `/about` and `/privacy` render their content and links from static HTML (section 8). Sign-in needs JS; its `<noscript>` says so in one sentence.

---

## 8. Tech recommendation

**Build it as `apps/home`: one Cloudflare Worker with static assets, on the same stack as Tidemark and Sandglass (Hono Worker + Vite + React 19 + Web Awesome 3.15.0), with the public pages prerendered to static HTML.**

Why match the existing stack instead of hand-written HTML + a little TS:

- The expensive part of this app is sign-in and account, not the landing page. Tidemark and Sandglass already have that UI in React (`pages/AuthPages.tsx`, `hooks/useTurnstile.tsx`), and `@workspace/accounts/client` is a React client with the pending-sign-in, `safeNext()` and error-message helpers. Starting from those files is days cheaper than rewriting them framework-free, and when sign-in centralises, those copies are deleted from the tools, leaving this as the one maintained version.
- Repo conventions come for free: `theme-init.js` with a scheme key, `copy-icons.mjs`, the `_headers` CSP (`font-src 'self'`, `script-src 'self'` + Turnstile), Vitest in workerd, Playwright e2e, the CI deploy job and `ensure-secrets.ts`.
- Web Awesome is already in three of four apps, and its dialog, dropdown and icon components cover the account page's interaction-heavy parts with accessibility handled.

How to keep it small anyway:

- **Web Awesome, used narrowly.** Import `webawesome.css` (it includes native-element styles, so plain `<button>`, `<input>`, `<a>` pick up the theme) and only these components: `wa-icon`, `wa-dialog`, `wa-dropdown` (+ item), `wa-spinner`, `wa-radio-group`/`wa-radio` for the scheme toggle. Tray, compartments, auth card, code input, notices and tags are plain HTML with `dd-` classes. That is a deliberate exception to the design skill's "don't hand-roll" default: the tray is the brand, and no WA component is a divided drawer.
- **Theme file** `src/client/styles/home-theme.css` in `@layer wa-theme-overrides`, with the same scheme selectors as the other apps (light `:where(:root), .wa-light, .wa-dark .wa-invert`; dark `.wa-dark, .wa-invert`). It defines the `--dd-*` tokens from section 4 and maps Web Awesome's roles onto them: `--wa-color-surface-default: var(--dd-paper)`, `-raised: var(--dd-card)`, `-lowered: var(--dd-tray)`, `--wa-color-text-normal: var(--dd-ink)`, `-quiet: var(--dd-ink-2)`, `--wa-color-focus: var(--dd-focus)`, the brand fill tokens to ink (`--wa-color-brand-fill-loud: var(--dd-ink)`, `--wa-color-brand-on-loud: var(--dd-on-ink)`), `--wa-font-family-body/heading/code` to the three stacks, `--wa-border-radius-scale` so that WA's medium radius lands on 6 px. `<html class="wa-theme-default wa-light">`, no palette or brand class, as in Tidemark.
- **No `wa-cloak` on the public pages.** They contain no custom elements above the fold except `wa-icon`, which reserves its box. Use `wa-cloak` only on `/account`.
- **Prerender `/`, `/about`, `/privacy`, `/sign-in` shell** at build time (a small script that renders the React routes to HTML after `vite build`; no SSR at runtime). The signed-out home then paints with no JS. The Worker decides which home to serve: with a valid session it serves the SPA shell with the user's tool order inlined as JSON; without one it serves the prerendered page. Either way there is no flash of the wrong state.
- **Route-level code splitting**: `/account` and the passkey code (WebAuthn helpers) are lazy chunks. Budget: home ≤ 60 KB JS gzipped and usable with none; fonts ≤ 90 KB total (two latin variable `woff2` files).
- **Data**: no new database for v1. The Worker binds the shared identity DB like every other app. "Last opened" needs one small table (`user_id, tool_id, opened_at`, primary key on the first two); put it in a `home` D1 database of its own rather than the identity DB, following the "product data stays separate" rule in the README.
- **Not a PWA.** No manifest `display: standalone`, no service worker. It's a doorway; installing it would only add a stale cache in front of sign-in. Keep the icons and `theme-color` (`#f6f1e7` light, `#17140f` dark).
- **Headers**: copy Tidemark's `_headers`; keep `/auth/confirm` at `no-referrer`, `no-store`, `noindex`; add the same three to `/continue`. `/sign-in`, `/account`, `/signed-out` are `noindex`. Google sign-in must be a full-page redirect (no Google script on the page), so `script-src` stays as it is.

The lighter alternative (static HTML + CSS + a few hundred lines of TS, no React, no WA) is the right choice only if the architecture work decides sign-in will _not_ live on the apex. In that case the home page is a brochure with four links and should be exactly that.

### Suggested file layout

```
apps/home/
  index.html                      html class="wa-theme-default wa-light"
  public/
    _headers  theme-init.js  favicon.svg  icon-maskable.svg  apple-touch-icon.png
    icons/fa/…                    copied by scripts/copy-icons.mjs
    icons/google-g.svg
    tools/{poker,tidemark,sandglass,sprintdiary}.svg   copied from each app's public/favicon.svg
  scripts/copy-icons.mjs  scripts/prerender.mjs
  src/shared/tools.ts             the registry (5.1)
  src/client/
    main.tsx  router.tsx  wa-setup.ts
    styles/home-theme.css  styles/app.css
    components/{SiteHeader,SiteFooter,Tray,Compartment,AuthCard,CodeInput,ToolChip,Notice,…}.tsx
    pages/{Home,SignIn,Confirm,Continue,Account,SignedOut,About,Privacy,NotFound}.tsx
  src/worker/index.ts             Hono: accounts routes, /api/me, /api/opened, session-aware home
  wrangler.jsonc                  route: deskdrawer.work (custom_domain)
```

---

## 9. Open questions

For the owner or the architecture work; none blocks building the static pages and the visual system.

1. **Return-target contract.** What a tool sends and how it is validated. The design only requires that the apex can map a request to a registry `id` or to nothing.
2. **Cross-tool status lines** (2, v2). Needs a per-tool endpoint and a way for the apex to call it as the user. Skip unless SSO makes it nearly free.
3. **Session list.** Whether user-agent and last-active are stored per session today. If not, the Sessions section shows only the two buttons.
4. **Changing email, deleting the account.** Both are placeholders in v1 (3.6). Deletion has to fan out to four databases.
5. **Sprint Diary's name.** Its `index.html` title and favicon still say "Visual Diary". The home page uses "Sprint Diary" throughout, per the README.
6. **Planning Poker's fonts.** It uses the Web Awesome "Awesome" theme, which `docs/sandglass/theming.md` notes pulls fonts from `fonts.bunny.net`. Not this app's concern, but it is the one place the family breaks the self-hosting rule.
7. **"Made by Yehudar Development"** in the footer: confirm the attribution wording, and the contact address for About/Privacy.
8. **Email branding.** Sign-in emails are currently branded per product. Once sign-in is central they should come from "Desk Drawer" and name the tool being opened ("Sign in to continue to Tidemark"), using the mark from 4.7 and the ink/paper/brass palette. Not specified further here.
