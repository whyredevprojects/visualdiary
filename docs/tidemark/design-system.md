# Tidemark design system (v1)

Foundation: **Web Awesome 3.15.0** (`@awesome.me/webawesome`), default theme, re-tuned palette and tokens in `tidemark-theme.css`. React 19 + Vite, custom elements used directly (`<wa-button>` etc.).

The aim is a quiet, paper-and-water feel: off-white paper, sage, slate, sea glass, a lot of air, soft corners, slow fades. Nothing is red, nothing bounces, the AI is always in the margin.

---

## 0. Setup for the implementer

### Packages

```bash
npm i @awesome.me/webawesome@3.15.0 \
      @fontsource-variable/source-sans-3@5.3.1 \
      @fontsource-variable/newsreader@5.3.0 \
      @fortawesome/fontawesome-free@7.3.1   # only to self-host icon SVGs, see Iconography
```

### Entry imports (`src/main.tsx`)

```ts
import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@awesome.me/webawesome/dist/styles/webawesome.css"; // layers, native, utilities, default theme + palette
import "./styles/tidemark-theme.css";
// then import only the components you use, e.g.
import "@awesome.me/webawesome/dist/components/button/button.js";
```

TypeScript: add `node_modules/@awesome.me/webawesome/dist/custom-elements-jsx.d.ts` to `compilerOptions.types` for typed JSX. Events: native ones work as `onInput`/`onChange`; WA-specific ones (`wa-show`, `wa-after-hide`, `wa-step-change`…) attach via `ref` + `addEventListener`.

### Fonts: self-host, keep CSP strict

Fonts ship from npm via `@fontsource-variable/*`, which Vite bundles into `/assets`. Then no Google Fonts hosts are needed: `font-src 'self'`, `style-src 'self'`. Use the Google Fonts CDN only if self-hosting is impossible; it would add `fonts.googleapis.com` (style-src) and `fonts.gstatic.com` (font-src).

### Icons: self-host too

By default `<wa-icon>` fetches SVGs from `https://ka-f.fontawesome.com/releases/v7.3.0/svgs/...`, which would need a `connect-src`/`img-src` CSP entry. Recommended instead: copy `node_modules/@fortawesome/fontawesome-free/svgs/{solid,regular}` to `public/icons/fa/` at build time (for example with `vite-plugin-static-copy`, only the ~25 icons listed below) and call, **before any component loads**:

```ts
import { setIconPath } from "@awesome.me/webawesome/dist/webawesome.js";
setIconPath("/icons/fa"); // resolves to /icons/fa/{solid|regular}/{name}.svg
```

Web Awesome's own internal icons (close ×, chevrons, check) are bundled inline and need no network.

### Colour scheme: follow the OS, allow an override

Web Awesome switches scheme by class (`wa-light` / `wa-dark` on `<html>`), not by media query. Ship this as `public/theme-init.js` and load it **synchronously in `<head>`** (`<script src="/theme-init.js"></script>`, before the CSS) so there is no flash. Keeping it a file rather than inline lets the CSP stay `script-src 'self'`.

```js
(function () {
  var root = document.documentElement;
  var mq = window.matchMedia("(prefers-color-scheme: dark)");
  var pref = null; // 'light' | 'dark' | null (= system)
  try {
    pref = localStorage.getItem("tm-scheme");
  } catch (e) {}
  function apply() {
    var dark = pref === "dark" || (pref !== "light" && mq.matches);
    root.classList.toggle("wa-dark", dark);
    root.classList.toggle("wa-light", !dark);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0d2729" : "#eef3ef");
  }
  apply();
  mq.addEventListener("change", apply);
  window.tidemarkSetScheme = function (p) {
    // called from Settings
    pref = p === "light" || p === "dark" ? p : null;
    try {
      pref ? localStorage.setItem("tm-scheme", pref) : localStorage.removeItem("tm-scheme");
    } catch (e) {}
    apply();
  };
})();
```

`index.html`:

```html
<html lang="en" class="wa-theme-default wa-light wa-cloak">
<head>
  <meta name="theme-color" content="#eef3ef">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="manifest" href="/manifest.webmanifest">
  <script src="/theme-init.js"></script>
```

`wa-cloak` hides the page for up to 2 s until custom elements are defined (Web Awesome's FOUCE utility). Do not add `wa-palette-*` or `wa-brand-*` classes; the theme file supplies both. The optional Settings control is a three-way **Appearance: System · Light · Dark** (`wa-radio-group`, button appearance) in the Account section.

### PWA manifest colours

```json
{
  "name": "Tidemark",
  "short_name": "Tidemark",
  "theme_color": "#eef3ef",
  "background_color": "#f8f6f0",
  "display": "standalone",
  "icons": [
    { "src": "/favicon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any" },
    { "src": "/icon-maskable.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "maskable" },
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    {
      "src": "/icon-512-maskable.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "maskable"
    }
  ]
}
```

Export PNGs from the SVGs too (192, 512, 512-maskable, and a 180 px `apple-touch-icon` from the maskable art); iOS ignores SVG icons. The manifest holds one colour pair, so dark mode only changes the in-browser `theme-color` (via the script above).

### Agent skills and llms.txt (found in the package)

Web Awesome publishes official AI material, and 3.15.0 ships it inside the npm package:

- `node_modules/@awesome.me/webawesome/dist/skills/webawesome/SKILL.md`: component reference (per-component docs in `references/components/*.md`, plus `choosing-components.md`, `form-controls.md`, `frameworks/react.md`, `tokens/`).
- `node_modules/@awesome.me/webawesome/dist/skills/webawesome-design/SKILL.md`: layout, theming and composition (`references/theming.md`, `your-design-system.md`, `layouts-page.md`, `patterns.md`).
- Install them for agents with `npx skills add ./node_modules/@awesome.me/webawesome/dist/skills/webawesome` and `npx skills add ./node_modules/@awesome.me/webawesome/dist/skills/webawesome-design`.
- Docs: https://webawesome.com/llms.txt (200, plain text, v3.15.0), https://webawesome.com/docs/ai/ and https://webawesome.com/docs/ai/agent-skills. (`llms-full.txt` returns 404.)

The design skill recommends keeping a short `DESIGN.md` in the repo. Section 10 below is written to be pasted in as that file.

---

## 1. Palette

Each hue has 11 tints (95 lightest to 05 darkest), all generated in OKLCH on one lightness ladder. Tint 50 is the key tint and carries white text at AA. Hues are re-tuned in place inside Web Awesome's own slots, so every component picks them up.

| WA slot        | Tidemark name | Role                           | 95        | 90        | 80        | 70        | 60        | **50**    | 40        | 30        | 20        | 10        | 05        |
| -------------- | ------------- | ------------------------------ | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- |
| green          | Sage          | **brand** (primary), monthly   | `#eaf6ee` | `#d7ebdc` | `#b2d2bc` | `#8fba9d` | `#6d9e7e` | `#487a5a` | `#356246` | `#274f36` | `#1b3a27` | `#112719` | `#0a1b11` |
| blue           | Slate         | secondary, evening, focus ring | `#ebf4fd` | `#d7e7f6` | `#b3cce4` | `#92b2d1` | `#7095b8` | `#4c7194` | `#395a79` | `#2b4862` | `#1e354a` | `#132332` | `#0c1824` |
| cyan           | Sea glass     | **success**, weekly            | `#e7f6f5` | `#d2ebe8` | `#a9d2cf` | `#83bab6` | `#5e9e9a` | `#357a76` | `#22625f` | `#174f4c` | `#0e3b38` | `#082725` | `#051b1a` |
| yellow         | Sand          | **warning**, morning           | `#faf1e5` | `#f1e2cd` | `#dcc5a3` | `#c7a97c` | `#ac8b56` | `#88672f` | `#6e511d` | `#594012` | `#432f0b` | `#2d1f06` | `#201503` |
| red            | Clay          | **danger** (destructive only)  | `#ffeeeb` | `#fcdcd6` | `#edbcb1` | `#db9c8f` | `#c17c6e` | `#9d574a` | `#804337` | `#68342a` | `#4f251d` | `#361812` | `#27100b` |
| purple         | Heather       | Coach · AI                     | `#f4f1fa` | `#e7e1f2` | `#ccc4de` | `#b2a7c9` | `#9689af` | `#72658b` | `#5b5071` | `#493f5c` | `#362e45` | `#241e2e` | `#191521` |
| gray           | Driftwood     | **neutral**, light scheme      | `#f5f2ea` | `#e8e4dc` | `#ccc8c1` | `#b1ada6` | `#949089` | `#716d66` | `#5a5650` | `#49443f` | `#36322d` | `#25211c` | `#1a1612` |
| `--tm-night-*` | Night water   | **neutral**, dark scheme       | `#e5f7f6` | `#d7e9e9` | `#bacdce` | `#9fb2b4` | `#819597` | `#5e7175` | `#475b5f` | `#35494e` | `#22363c` | `#10252b` | `#051a21` |

Two neutrals: warm driftwood grey for paper in daylight, blue-green night water after dark. `.wa-dark` maps `--wa-color-neutral-*` onto the night scale, so every surface, border and text token follows.

### Scheme assignments

| Token                                           | Light                                                    | Dark                                                   |
| ----------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| Page background (`--tm-page-bg`)                | gradient `#eef3ef` (mist) → `#f8f6f0` (paper) over 22rem | gradient `#0d2729` (dusk water) → `#061921` over 26rem |
| `--wa-color-surface-default`                    | `#f8f7f2`                                                | `#051a21` (night-05)                                   |
| `--wa-color-surface-raised` (cards, dialogs)    | `#fdfcf9`                                                | `#10252b` (night-10)                                   |
| `--wa-color-surface-lowered` (wells, skeletons) | `#f5f2ea`                                                | `#031217`                                              |
| `--wa-color-surface-border`                     | driftwood-90 `#e8e4dc`                                   | night-20 `#22363c`                                     |
| `--wa-color-text-normal`                        | driftwood-10 `#25211c`                                   | night-95 `#e5f7f6`                                     |
| `--wa-color-text-quiet`                         | driftwood-40 `#5a5650`                                   | night-70 `#9fb2b4`                                     |
| `--wa-color-text-link`                          | sage-40 `#356246`                                        | sage-70 `#8fba9d`                                      |
| `--wa-color-focus`                              | slate-50 `#4c7194`                                       | slate-70 `#92b2d1`                                     |
| Brand loud fill / text on it                    | sage-50 `#487a5a` / white                                | sage-70 `#8fba9d` / sage-05 `#0a1b11`                  |

In dark mode all loud fills (brand, success, warning, danger) lift to tint 70 with tint-05 text. That is gentler at night than white on a mid-tone, and it has more contrast.

### App-level colour tokens (`--tm-*`)

| Group                            | Tokens                              | Light                                                           | Dark                                                                 |
| -------------------------------- | ----------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------- |
| Mood stones 1 "Rough" → 5 "Good" | `--tm-mood-1…5`                     | `#c7e6dd` `#a1c8b8` `#7aa791` `#568769` `#346842` (pale → deep) | `#29433c` `#406456` `#598670` `#76a98a` `#96cda3` (faint → luminous) |
| Stone outline                    | `--tm-mood-outline`                 | neutral-50                                                      | neutral-50                                                           |
| Morning                          | `--tm-morning-fill / -border / -on` | sand 95 / 80 / 40                                               | sand 10 / 30 / 80                                                    |
| Evening                          | `--tm-evening-*`                    | slate 95 / 80 / 40                                              | slate 10 / 30 / 80                                                   |
| Weekly                           | `--tm-weekly-*`                     | sea glass 95 / 80 / 40                                          | sea glass 10 / 30 / 80                                               |
| Monthly                          | `--tm-monthly-*`                    | sage 95 / 80 / 40                                               | sage 10 / 30 / 80                                                    |
| Coach · AI                       | `--tm-coach-fill / -border / -on`   | heather 95 / 80 / 30                                            | heather 10 / 30 / 80                                                 |

The stone ramp is one sea-glass-to-sage hue. In both schemes the "Good" end has the most presence against the surface: in the dark it is the brightest stone, not the darkest, which would disappear. Stones always carry a 1px `--tm-mood-outline` ring, so the palest stone still has a 3:1 boundary. The ramp never carries meaning alone: the end labels "Rough" and "Good" are always visible, and each radio has an accessible name ("1 of 5, Rough" … "5 of 5, Good").

Rules: use semantic tokens (`--wa-color-brand-*`, `--wa-color-surface-*`, `--wa-color-text-*`, `--tm-*`) in app CSS, never hex. **Danger (clay) appears only on the delete-data flow.** Errors elsewhere (save failed, couldn't load) use `neutral` or `warning`, in keeping with "nothing is red".

---

## 2. Typography

| Role                                      | Family                                           | Token                                               |
| ----------------------------------------- | ------------------------------------------------ | --------------------------------------------------- |
| UI, body, headings                        | **Source Sans 3** (variable, humanist sans)      | `--wa-font-family-body`, `--wa-font-family-heading` |
| Prompts, quoted answers, landing headline | **Newsreader** (variable, optical size + italic) | `--wa-font-family-longform`, `--tm-font-prompt`     |

Base size scale `--wa-font-size-scale: 1.0625` makes the body 17px. Resulting WA steps (rounded to whole px):

| Token                        | px                    | Use                                                    |
| ---------------------------- | --------------------- | ------------------------------------------------------ |
| `--wa-font-size-2xs`         | 12                    | step-dot labels, "written later" tag                   |
| `--wa-font-size-xs`          | 13                    | character counter, captions                            |
| `--wa-font-size-s`           | 15                    | hints, meta, card dates, tab bar labels                |
| `--wa-font-size-m`           | 17                    | body, inputs, buttons                                  |
| `--tm-answer-size`           | 19                    | text inside reflection textareas                       |
| `--wa-font-size-l`           | 22                    | card titles, section headings (sans 600)               |
| `--wa-font-size-xl`          | 28                    | screen titles ("Today", "Journal")                     |
| `--tm-prompt-size`           | 24 → 34 (fluid clamp) | write-screen question, Newsreader 420, line-height 1.3 |
| `--wa-font-size-2xl` / `3xl` | 35 / 44               | landing headline (Newsreader)                          |

Weights: 400 body, 600 headings and actions. Intentions are quoted in Newsreader italic ("This morning you set: _…_"). Use WA text utilities (`wa-heading-l`, `wa-body-s`, `wa-caption-s`) where they fit; set `font-family: var(--tm-font-prompt)` with a `.tm-prompt` class for prompts. Line length is kept at or under 65ch by `--tm-write-max: 36rem`.

## 3. Spacing, layout tokens

`--wa-space-scale: 1.125` (a little more air than WA's default):

| 3xs  | 2xs | xs  | s    | m   | l   | xl  | 2xl | 3xl | 4xl   |
| ---- | --- | --- | ---- | --- | --- | --- | --- | --- | ----- |
| 2.25 | 4.5 | 9   | 13.5 | 18  | 27  | 36  | 45  | 54  | 72 px |

Rhythm: `m` inside components, `l` between cards, `xl`/`2xl` between sections, `3xl`+ above a write-screen prompt. Layout uses WA utilities (`wa-stack`, `wa-cluster`, `wa-split`, `wa-flank`, `wa-grid`, `wa-gap-*`), not hand-rolled flex.

| Token                | Value                                | Use                         |
| -------------------- | ------------------------------------ | --------------------------- |
| `--tm-content-max`   | 40rem (640px)                        | main column, centred        |
| `--tm-write-max`     | 36rem                                | write/review column         |
| `--tm-rail-width`    | 15rem                                | desktop side rail (≥ 960px) |
| `--tm-tabbar-height` | 4rem + `env(safe-area-inset-bottom)` | mobile tab bar              |
| `--tm-stone-size`    | 2.75rem (44px)                       | mood stone touch target     |

Breakpoints (mobile-first): **< 600px** phone (16px side gutter: `max(1rem, env(safe-area-inset-left/right))`); **600–959px** tablet (gutter `--wa-space-xl`, still bottom tab bar); **≥ 960px** desktop (side rail, content centred in the remaining width).

## 4. Radii and elevation

`--wa-border-radius-scale: 1.5` gives s 4.5px (tags, dots), m 9px (inputs, buttons), l 18px (cards, dialogs, callouts). Stones, chips and the segmented control use `--wa-border-radius-pill`.

Elevation is mist, not drop shadow: shadow colour is slate-10 at 9% (light) or black 45% (dark), with offsets ×1.5, blur ×4, spread −1.

| Level | Token                       | Use                                    |
| ----- | --------------------------- | -------------------------------------- |
| 0     | none, `surface-border` only | entry cards in lists, journal timeline |
| 1     | `--wa-shadow-s`             | primary Today card, tab bar            |
| 2     | `--wa-shadow-m`             | dropdowns, toasts                      |
| 3     | `--wa-shadow-l`             | dialogs                                |

Most things are flat. One raised card per screen at most.

## 5. Motion

| Token                                  | Value                                                       |
| -------------------------------------- | ----------------------------------------------------------- |
| `--wa-transition-fast / normal / slow` | 120 / 220 / 300ms                                           |
| `--wa-transition-easing`, `--tm-ease`  | `cubic-bezier(0.33, 0, 0.2, 1)` (settles, never overshoots) |
| `--tm-fade`                            | 280ms: step-to-step and screen cross-fades                  |
| `--tm-rise`                            | 0.375rem: a new step drifts up this far while it fades in   |

No bounce, spring, confetti, shimmer loops or count-ups. Skeletons use `effect="pulse"` (slow opacity), never `sheen`. Completion screens fade in their single line and nothing else.

`prefers-reduced-motion: reduce` sets all WA transitions to 0ms, removes the button press scale, sets `--tm-rise: 0` and shortens `--tm-fade` to 120ms (opacity only). Skeleton `effect` becomes `none` (do this in JSX via `matchMedia`).

## 6. Iconography

`<wa-icon>` with Font Awesome Free 7, self-hosted (see Setup). Use `variant="regular"` (outline) where the icon has one, as it is lighter. Icons are decorative next to text (`aria-hidden` is the default when no `label` is set); icon-only buttons need `label`.

| Meaning              | Icon                             | Markup                                                                        |
| -------------------- | -------------------------------- | ----------------------------------------------------------------------------- |
| Morning              | `sun`                            | `<wa-icon name="sun" variant="regular">`                                      |
| Evening              | `moon`                           | `<wa-icon name="moon" variant="regular">`                                     |
| Week                 | `calendar-week`                  | `<wa-icon name="calendar-week">` (solid only)                                 |
| Month                | `calendar`                       | `<wa-icon name="calendar" variant="regular">`                                 |
| Today (tab)          | `house`                          | `variant="regular"`                                                           |
| Journal              | `book-open`                      | solid only                                                                    |
| Insights             | `chart-line`                     | solid only                                                                    |
| Settings             | `gear`                           | solid only                                                                    |
| Coach · AI           | `feather`                        | solid only (a margin note, not a robot)                                       |
| Notification / nudge | `bell` (`bell-slash` for paused) | `variant="regular"`                                                           |
| Close write screen   | `xmark`                          | `<wa-button appearance="plain" size="l"><wa-icon name="xmark" label="Close">` |
| Back / Next          | `arrow-left` / `arrow-right`     | inside buttons, `slot="start"` / `slot="end"`                                 |
| Saved                | `check`                          | quiet text colour                                                             |
| Offline / syncing    | `cloud-arrow-up`                 |                                                                               |
| Search               | `magnifying-glass`               | `slot="start"` of `wa-input`                                                  |
| Edit                 | `pen`                            |                                                                               |
| Jotting              | `pen-to-square`                  | `variant="regular"`; neutral, no type accent (not an entry type)              |
| Retry                | `rotate-right`                   |                                                                               |
| Magic link sent      | `envelope`                       | `variant="regular"`                                                           |
| Empty journal        | `water`                          | solid, 2rem, `text-quiet`                                                     |

Icon colour follows text (`currentColor`). Entry-type icons take `--tm-<type>-on`. Size 1em next to text; 1.25rem in the tab bar and rail.

## 7. Component usage rules

| Need                                                                                                                | Component and settings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Primary action** (Next, Done, Set intention, Start reflecting, Turn on nudges)                                    | `<wa-button variant="brand" appearance="accent" size="l">`. One per view; full width on phones in write screens (`style="width:100%"` or inside `wa-stack`).                                                                                                                                                                                                                                                                                                                                                                                       |
| **Secondary action** (Back, Skip for now, Maybe later, Keep {old zone})                                             | `<wa-button variant="neutral" appearance="plain">`. Use `appearance="outlined"` when it sits alone or on a tinted card.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Tertiary or inline (Edit, Change, Ask the coach for a thought)                                                      | `<wa-button variant="brand" appearance="plain" size="s">` with icon in `slot="start"`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Destructive (Delete all Tidemark data)                                                                              | `<wa-button variant="danger" appearance="outlined">` opens a `<wa-dialog>`. Inside, the confirm button is `variant="danger" appearance="accent"` and Cancel is `variant="neutral" appearance="plain"`, with Cancel focused first.                                                                                                                                                                                                                                                                                                                  |
| **Reflection answer**                                                                                               | `<wa-textarea resize="auto" rows="3" maxlength="1000                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 200 | 2000" appearance="outlined">`. The prompt is the visible `<h1 class="tm-prompt">`and the textarea gets`label`set to the same text, hidden with`wa-visually-hidden`on a slotted label, so it is labelled once. Set`font-size: var(--tm-answer-size)`via`::part(textarea)`. Character count: add `with-count`only when within 100 chars of`maxlength`(toggle the attribute in React). Never`required`. |
| Short text (intention edit, search, email)                                                                          | `<wa-input>` with `label`; search uses `type="search"` and a `magnifying-glass` icon in `slot="start"`. API keys use `type="password"`.                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Entry card** (Today morning/evening, journal timeline, day view)                                                  | `<wa-card appearance="outlined">`. Header slot: type icon + type name in `--tm-<type>-on`, date in `text-quiet`. A 3px top border in `--tm-<type>-border` marks the type. The primary Today card is `appearance="filled-outlined"` with `--wa-shadow-s`. Muted (non-working day) cards use `appearance="plain"` with quiet text, not reduced opacity.                                                                                                                                                                                              |
| Review card (Today)                                                                                                 | Same card, weekly or monthly accent; a plain neutral `s` **Skip** (`forward`) beside the type label.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Coach · AI note**                                                                                                 | `<wa-card appearance="filled" class="tm-coach">`: background `--tm-coach-fill`, border `--tm-coach-border`, header "Coach · AI" with `feather` icon in `--tm-coach-on`, `wa-body-s`, then a plain dismiss `xmark` button with `label="Dismiss note"`. Always below the user's own text, never inside it.                                                                                                                                                                                                                                           |
| **Nudges and inline notices** (time-zone banner, push unavailable, iOS install, paused, coach unavailable, offline) | `<wa-callout variant="neutral" appearance="filled" size="s">` with an icon in `slot="icon"` (`bell`, `cloud-arrow-up`, `feather`). Time-zone banner: `variant="brand"`, actions in a `wa-cluster`. Save error: `variant="warning"` with a Retry button. Never `danger`.                                                                                                                                                                                                                                                                            |
| Transient confirmation ("Saved", "Week noted.")                                                                     | Inline quiet text next to the action, with `aria-live="polite"`. No toasts for saves. `<wa-toast>` (bottom-center, 4s) only for things away from the cursor, such as "Exported".                                                                                                                                                                                                                                                                                                                                                                   |
| **Dialogs**                                                                                                         | `<wa-dialog label="…">` for delete confirmation, removing the AI key, and changing time zone. Not `light-dismiss` for destructive dialogs. Footer actions right-aligned (`wa-cluster` with `justify-content: end`), primary last.                                                                                                                                                                                                                                                                                                                  |
| On/off settings                                                                                                     | `<wa-switch>` with the label as text, hint below (per-nudge, follow-up, coach on/off, weekly email).                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Times                                                                                                               | `<wa-time-input>` if its 15-minute step works, otherwise `<wa-select>` with 15-minute options. Working days: `<wa-checkbox-group>` laid out horizontally. Time zone: `<wa-select with-clear>`.                                                                                                                                                                                                                                                                                                                                                     |
| **Segmented control** (Journal Days · Weeks · Months; Appearance)                                                   | `<wa-radio-group orientation="horizontal">` with `<wa-radio appearance="button">`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Intention check chips (Held to it / Partly / Not today)                                                             | Same radio-group pattern, size `s`. Deselectable (a click on the checked chip clears it), since chips are optional.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Mood stones**                                                                                                     | `<wa-radio-group orientation="horizontal" label="How did today feel?">` with five `<wa-radio value="1…5">`. Style `::part(control)` as a `--tm-stone-size` pebble filled `--tm-mood-n`, with a `--tm-mood-outline` ring. The checked state is a 3px ring in `--wa-color-text-normal` plus a scale of 1.08 (none under reduced motion). "Rough" and "Good" labels sit under the ends.                                                                                                                                                               |
| Pre-read (reviews)                                                                                                  | `<wa-details appearance="filled" summary="Your week">`, collapsed by default on phones, open by default on ≥ 960px.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Jotting composer**                                                                                                | `<wa-dialog label="Jot something down" class="tm-jot-dialog">` (not light-dismiss; pinned to the top on phones so the keyboard never covers Save). `<wa-textarea resize="auto" rows="4" maxlength="1000">` labelled "Your jotting" (hidden), Newsreader at `--tm-answer-size`; "Keep from the coach" `wa-switch size="s"` only when a coach is set up; footer Cancel (plain) + Save (brand accent), and Delete (plain, `trash-can`) at the far start when editing. Cmd/Ctrl+Enter saves. Delete confirms in the same dialog, Cancel focused first. |
| **Jotting row**                                                                                                     | `<ol class="tm-jot-list">` of `tm-jot-row` grids (`4rem 1fr auto`): `<time>` in `wa-caption-m` quiet tabular figures, the text in Newsreader (`.tm-clamp-3` on Today only), a quiet meta line ("Kept from the coach", "On this device"), and one icon-only plain button labelled "Edit jotting from 14:05" (`pen`) or, once read-only, "Delete jotting from 14:05" (`trash-can`). Rows are divided by 1px `--wa-color-surface-border`; no card.                                                                                                    |
| Step dots (write screens, onboarding)                                                                               | A small app component, not `wa-stepper` (which is labelled and heavier). Dots are 8px `--wa-border-radius-circle`: done = brand-60, current = brand-50 at 20px wide (pill), upcoming = neutral-80. Visually hidden "Question 2 of 3".                                                                                                                                                                                                                                                                                                              |
| Loading                                                                                                             | `<wa-skeleton effect="pulse">` shaped like the cards. `<wa-spinner>` only inside a button while it submits.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Navigation                                                                                                          | Mobile: fixed bottom bar, four `<a>` items (icon above `wa-caption-s` label), current item in `--wa-color-brand-on-quiet` on `--wa-color-brand-fill-quiet` pill, `aria-current="page"`. Desktop: the same four links in a left rail. One nav component renders both. `<wa-page>` is optional; if used, put nav in `slot="navigation"`.                                                                                                                                                                                                             |

Focus: every interactive element shows WA's 3px slate ring (`--wa-focus-ring`) with 2px offset, so the ring sits on the surface (≥ 4.7:1) and stays visible next to sage fills. Do not remove `outline`. Custom elements (stones, dots-as-buttons, nav links) reuse `outline: var(--wa-focus-ring); outline-offset: var(--wa-focus-ring-offset)`.

## 8. Screens (wireframes)

Shared shell. **Phone**: content column with 16px gutters, bottom tab bar (Today · Journal · Insights · Settings), page gradient behind everything. **≥ 960px**: 15rem left rail (wordmark at top, four links, nothing else), content centred at 640px max in the remaining width. Write and review screens have **no tab bar and no rail**: just a top row with the type label on the left and a close × on the right.

**Landing `/`** (signed out, no shell). Top: small mark + "Tidemark", **Sign in** plain button on the right. Hero: Newsreader 3xl headline "A quiet moment at each end of the working day.", one line of body, **Start reflecting** (brand accent, l) + **Sign in** (plain). Three panels (`wa-grid`, one column on phones, three columns ≥ 960px): morning (`sun`, sand), evening (`moon`, slate), week and month (`calendar-week`, sea glass), each a plain card with 2 lines. Sample entry: one evening card rendered read-only with three short answers and a stone. Privacy line in quiet text: "Private by default. No teams, no sharing." Footer with links.

**Sign-in / sign-up** (historical: since central login these pages belong to the accounts Worker, `apps/accounts`, and Tidemark's `/sign-in`, `/sign-up` and `/auth/confirm` only redirect there). Single centred card (max 26rem) on the gradient. Top `wa-callout variant="neutral"`: "Use your Desk Drawer account, the same one as every Desk Drawer tool." No passwords: email `wa-input` (plus an optional "Your name" on sign-up), **Email me a sign-in link** (brand accent, full width). One email carries a link and a 6-digit code. States replace the form body in place: email sent ("Check your inbox", `envelope` icon, "We sent a link and a 6-digit code to …. Click the link, or enter the code here.", a numeric code `wa-input` with `autocomplete="one-time-code"` that signs in on the sixth digit, **Sign in**, then plain buttons "Send a new code" and "Use a different email"); expired/invalid link (neutral callout above the email field); wrong or used-up code (an announced line below the field, not a red banner). **Confirm page** `/auth/confirm` (where the emailed link lands): same card, "Sign in to Tidemark" (no email: the link may not be yours) and one **Sign in** button (brand, full width); nothing happens until it's pressed. If the link was used or expired: neutral callout "This link has already been used or has expired." plus email and code fields and **Sign in with the code**; footer link "Email me a new link". If the link signed in a different account than this browser asked for: "You're now signed in as {email}. If that's not your account, sign out." with **Sign out** (brand) and "Continue as {email}" (outlined).

**Onboarding `/welcome`**. Full-screen, no shell, write-screen layout. Step dots top centre, **Skip for now** plain top right. Each step: Newsreader title, ≤ 2 short paragraphs, controls, primary button at the bottom (sticky on phones, above the safe area). Step 1: four rows (icon + one line) for morning/evening/week/month. Step 2: working days checkbox group, two time pickers, time zone with **Change**. Step 3: one paragraph + **Turn on nudges**; iOS or denied copy appears as a neutral callout after the tap. Step 4: coach paragraph, **Add a key** (outlined) / **Maybe later** (plain). Then it goes straight to the first write screen.

**Today `/today`**. Phone, top to bottom: date in `wa-caption-s` quiet ("Monday 30 November"), greeting as `wa-heading-xl` ("Good morning"). Intention strip: a lowered surface with sand left border, "Today's intention" caption and the intention in Newsreader italic (hidden if none). The **primary card** (raised, filled-outlined) has the type icon, title ("Evening reflection"), one line ("Three short questions."), and a brand **Start** or **Pick up where you left off**. The **secondary card** (outlined, smaller) is for the other entry. A **review card** appears when a window is open, with a plain **Skip** (`forward` icon, accessible name "Skip the review of {card title}", e.g. "Skip the review of Week 48 · 23–29 Nov") opposite its type label. Skipping is not optimistic: once saved, the card is replaced by a focused `tm-done-line` (not a live region; taking focus announces it) "Skipped the review of Week 48 · 23–29 Nov. The next one opens Friday 4 December." (or "…opens today at noon." / "…is already open.") with a plain **Undo**, which brings the card back and focuses its **Skip**. Failures toast "Couldn't skip that just now." / "Couldn't undo that just now." and leave things as they were. Optional callouts (time zone, paused) sit above the cards. Jottings sit between the intention strip and the cards: a "Jotted today" caption, the latest three rows (a plain "Show 2 earlier" above them when there are more), then an outlined neutral **Jot something down** button (`pen-to-square`) with the quiet "Saved" status beside it. At 50 jottings the button gives way to a quiet line. Desktop: same single column. States: first day (primary card body "Your first reflection takes about two minutes."); draft ("Pick up where you left off." + **Continue**); morning done (card collapses to a single line "Intention set. See you this evening." with check); both done ("That's today. Rest well.", no buttons, lots of space); non-working day (plain cards, quiet text "A day off. Write if you'd like."); loading (two skeleton cards + one skeleton line for the intention); error (neutral callout "Couldn't load today. Try again." + **Try again**). Optional reflection points (Settings → Your routine) get no card and no Skip: a finished one keeps its done line, a draft shows as a secondary card, and the rest are listed in one `.tm-also` caption at the bottom, "Also here when you want it: Evening reflection · Review of Week 48", as plain links (not a live region). With nothing in the routine, the cards give way to one quiet line, "Nothing is waiting. Write when you'd like."

**Write `/write/:type/:date?`**. Full-screen. Top row: type icon + label ("Evening · Mon 30 Nov") left, close × right. A centred column (`--tm-write-max`) starts about 20vh down: step dots, the prompt in `--tm-prompt-size` Newsreader, the textarea (autosizing, no visible label, generous `l` padding), then the button row (Back plain left, Next / Done brand right). On phones the button row is pinned above the keyboard/safe area. Step 4 shows the intention chips; step 5 the stones. Save status sits under the textarea, right-aligned, quiet, `aria-live`: "Saved" / "Saved on this device. It will sync when you're back online." Save error: warning callout with Retry; the text stays in the field. Read-only (older than 7 days): answers rendered as text, a quiet line "Entries older than a week are kept as written.", no buttons but Close. Completion: the column cross-fades to a single line ("That's today. Rest well."), the optional coach slot (plain button **Ask the coach for a thought**, then the coach card), and **Close**. Morning short form: a read-only "Last night you wrote" card (evening accent, the three answers in `wa-body-s`), then the prefilled intention input and the two buttons. Evening with jottings: a filled `wa-details` "Earlier today you jotted" (or "That day you jotted") above the step dots, open on ≥ 960px and collapsed on phones, listing time + text in `wa-body-s` with no actions.

**Journal `/journal`**. Title, then a segmented control (Days · Weeks · Months), then search `wa-input`. Days view: month header with prev/next plain icon buttons, 7-column calendar grid (`wa-grid` with `--min-column-size: 0`; cells 40–44px). Each reflected day shows an 8px dot filled `--tm-mood-n` (or neutral-60 when no stone), and today has a brand ring. Below: reverse-chronological timeline of entry cards (outlined, flat) grouped by date, each date ending with a quiet `pen-to-square` link "3 jottings" to the day (days with only jottings are listed too; their calendar dot stays empty). On ≥ 960px the calendar and timeline stay stacked in the 640px column (no side-by-side, to keep it calm). Weeks/Months views list review cards with period and first line. Empty: "Nothing here yet. Your entries will gather here." centred, quiet, with a single 2rem `water` icon. Loading: skeleton calendar + 3 skeleton cards. Search ("Search your journal") lists entry cards and jotting cards ("Jotting · Tue 1 Dec · 14:05", text clamped to 3 lines, linking to the day); count "One result" / "N results"; no results: "Nothing in your journal mentions “…”."

**Day view `/journal/:date`**. Date title, morning card, a "Jottings" caption with the day's jotting rows (unclamped, each with its edit or delete button; footnote "Jottings older than a week are kept as written. You can still delete them." once read-only), evening card (intention + outcome chip + stone as a single pebble + label), coach note card if any. **Edit** (plain, `pen`) within 7 days; **Write this day** (brand) if empty and within 7 days; otherwise "Nothing written this day." "Written later" is a `wa-tag size="s" appearance="filled" variant="neutral"`.

**Weekly / Monthly review**. Full-screen, write layout but one scrolling page in the `--tm-write-max` column. Top: period title in Newsreader ("Week 49 · 30 Nov–6 Dec"). `wa-details` pre-read: days reflected as 7 small stones, intentions with outcome chips, then "Day by day" grouped by date (went-well / didn't-go lines, then up to five jottings as quiet time + text, and "{n} more that day" linking to the day); for months, the weekly reviews' first lines and a tiny stone trend. If the coach is on: **Summarise my week** (plain brand) fills a coach card at the top of the pre-read. Then the four questions, each a Newsreader `l`-size prompt over an autosizing textarea, `2xl` apart. Sticky footer on phones: save status + **Done**. States: not yet open ("Opens Friday at noon.", centred, `bell` icon); done (read view, answers as prose, **Edit** plain); closed and unwritten ("This week wasn't reviewed."); no entries ("No entries this week. You can still write a review.") shown as a neutral callout above the questions. After first weekly review without a key: one dismissible plain line "Want a second perspective? You can add an AI coach in Settings."

**Insights `/insights`**. Title, then three outlined cards stacked (a two-column `wa-grid` at ≥ 960px is fine for the first two). **Rhythm**: 12 columns × 7 rows of 10px squares, reflected = sage-50 (dark: sage-70), not = neutral-90, no numbers or streaks. **How days felt**: a single line of weekly average stone over 12 weeks, sea-glass-50 stroke (dark: 70), stone-coloured points, y-axis labelled only "Rough"/"Good". **Intentions**: a horizontal stacked bar for the last 4 weeks, held = sage-50, partly = sand-60 (dark: sand-70), not = neutral-60, with a text legend and counts. Below: **Themes** coach card or the **Find themes** plain button. Empty (< 5 entries): one quiet line "A few more entries and patterns will start to show." and nothing else. Use the `dataviz` approach of direct labels plus a hidden data table for screen readers.

**Settings `/settings`**. Title, then sections as headed groups (`wa-heading-m`) separated by `wa-divider` with `2xl` space, not cards. **Your routine** (first): a short intro and four switches (Morning reflection, Evening reflection, Weekly review, Monthly review), with the hint "Only when you choose." under one that is off. **Nudges**: an optional point's row is disabled with the hint "Not part of your routine, so no nudge."; rows of label + time + switch, follow-up switch, quiet hours, **Pause all nudges** (outlined, opens a dialog with "1 week" / "until a date"), devices list with "Turn off on this device" plain buttons, and the push-unavailable callout where relevant. **Time and working days.** **AI coach**: plain statement that entries go to Anthropic with your key, key `wa-input type="password"`, switch, **Remove key** (plain, confirmation dialog). **Your data**: Export Markdown / JSON (outlined), then **Delete all Tidemark data** (danger outlined) with the dialog copy "This removes every Tidemark entry, jotting and review, permanently. Your account stays." **Account**: email (with a line saying you sign in with a link or code sent there), sign out, note about the shared account, Appearance segmented control. Desktop: same single column.

## 9. States: shared patterns

| State                | Pattern                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty                | One sentence of spec copy, centred, `text-quiet`, `3xl` vertical padding, optional single icon. No illustrations with characters, no CTA unless the spec names one. |
| Loading              | Skeletons shaped like the real content, `effect="pulse"` (none under reduced motion). Show only after 300ms to avoid flicker. Never a full-page spinner.            |
| Error                | `wa-callout variant="neutral"` (or `warning` for save failures): what happened, then a **Try again** button. User text is never cleared. Never `danger`, never red. |
| Offline              | Quiet inline status "Saved on this device. It will sync when you're back online." with `cloud-arrow-up`. No blocking banner.                                        |
| Coach failure        | Inline in the coach slot: "The coach isn't available right now. Your entry is saved." Invalid key links to Settings.                                                |
| Disabled / read-only | Text rendered as text, not as greyed-out inputs.                                                                                                                    |

## 10. DESIGN.md for the repo (paste as-is)

```markdown
# Design system: Tidemark

**Foundation.** Web Awesome 3.15.0 via npm. Theme `wa-theme-default`; palette and roles overridden in
`src/styles/tidemark-theme.css` (no wa-palette/wa-brand classes). Scheme: `wa-light`/`wa-dark` on <html>
set by `public/theme-init.js` (follows OS, Settings can override). Fonts: Source Sans 3 + Newsreader via
@fontsource-variable. Icons: Font Awesome Free, self-hosted with setIconPath('/icons/fa').
**Theme layer.** All --wa-* and --tm-* declarations live in tidemark-theme.css. Add there, never elsewhere.
**Layout.** Single centred column (--tm-content-max). Bottom tab bar < 960px, side rail >= 960px.
Write/review screens have no nav. Use wa-stack / wa-cluster / wa-grid.
**Conventions.** Primary: variant="brand" (accent), one per view. Secondary: appearance="plain".
Entry cards: wa-card outlined + --tm-<type>-* accent. Coach: wa-card.tm-coach with --tm-coach-*.
Notices: wa-callout neutral/brand/warning. Destructive: danger outlined -> wa-dialog.
**Don't.** No red/danger outside delete-data. No toasts for saves. No streaks, counts or badges.
No hex in app CSS. No bounce/scale animations; respect prefers-reduced-motion.
```

## 11. Contrast (WCAG 2.2 AA)

Computed with a standalone Node script (relative luminance, WCAG formula) from the exact hex values in `tidemark-theme.css`. Text needs 4.5:1. Non-text (input borders, focus ring, stone boundaries) needs 3:1. **All 92 pairs pass.** The lowest text pair is 4.80:1 (light: placeholder, driftwood-50 on surface-default), and the lowest in dark is 5.68:1 (placeholder, night-60). The script is `/tmp/claude-0/-home-user-visualdiary/a720e0c6-a29c-58e2-9443-1a3391e5430a/scratchpad/tools/palette.mjs` (run `node palette.mjs <outDir>`; it writes palette.json and contrast.json).

| Theme | Pair (foreground on background)                          | FG        | BG        | Ratio | Needs | Result |
| ----- | -------------------------------------------------------- | --------- | --------- | ----- | ----- | ------ |
| light | text-normal (neutral-10) on surface-default              | `#25211c` | `#f8f7f2` | 14.91 | 4.5:1 | pass   |
| light | text-quiet (neutral-40) on surface-default               | `#5a5650` | `#f8f7f2` | 6.79  | 4.5:1 | pass   |
| light | text-link (brand-40) on surface-default                  | `#356246` | `#f8f7f2` | 6.55  | 4.5:1 | pass   |
| light | text-normal (neutral-10) on surface-raised               | `#25211c` | `#fdfcf9` | 15.59 | 4.5:1 | pass   |
| light | text-quiet (neutral-40) on surface-raised                | `#5a5650` | `#fdfcf9` | 7.10  | 4.5:1 | pass   |
| light | text-link (brand-40) on surface-raised                   | `#356246` | `#fdfcf9` | 6.85  | 4.5:1 | pass   |
| light | text-normal (neutral-10) on surface-lowered              | `#25211c` | `#f5f2ea` | 14.30 | 4.5:1 | pass   |
| light | text-quiet (neutral-40) on surface-lowered               | `#5a5650` | `#f5f2ea` | 6.51  | 4.5:1 | pass   |
| light | text-link (brand-40) on surface-lowered                  | `#356246` | `#f5f2ea` | 6.28  | 4.5:1 | pass   |
| light | text-normal (neutral-10) on page-top                     | `#25211c` | `#eef3ef` | 14.24 | 4.5:1 | pass   |
| light | text-quiet (neutral-40) on page-top                      | `#5a5650` | `#eef3ef` | 6.49  | 4.5:1 | pass   |
| light | text-link (brand-40) on page-top                         | `#356246` | `#eef3ef` | 6.26  | 4.5:1 | pass   |
| light | placeholder (neutral-50) on surface-default              | `#716d66` | `#f8f7f2` | 4.80  | 4.5:1 | pass   |
| light | form border (neutral-50) on surface-default              | `#716d66` | `#f8f7f2` | 4.80  | 3:1   | pass   |
| light | focus ring (slate-50) on surface-default                 | `#4c7194` | `#f8f7f2` | 4.78  | 3:1   | pass   |
| light | brand-on-loud (white) on brand-fill-loud                 | `#ffffff` | `#487a5a` | 4.99  | 4.5:1 | pass   |
| light | brand-on-quiet (40) on brand-fill-quiet (95)             | `#356246` | `#eaf6ee` | 6.33  | 4.5:1 | pass   |
| light | brand-on-normal (30) on brand-fill-normal (90)           | `#274f36` | `#d7ebdc` | 7.44  | 4.5:1 | pass   |
| light | success-on-loud (white) on success-fill-loud             | `#ffffff` | `#357a76` | 5.00  | 4.5:1 | pass   |
| light | success-on-quiet (40) on success-fill-quiet (95)         | `#22625f` | `#e7f6f5` | 6.34  | 4.5:1 | pass   |
| light | success-on-normal (30) on success-fill-normal (90)       | `#174f4c` | `#d2ebe8` | 7.43  | 4.5:1 | pass   |
| light | warning-on-loud (white) on warning-fill-loud             | `#ffffff` | `#88672f` | 5.21  | 4.5:1 | pass   |
| light | warning-on-quiet (40) on warning-fill-quiet (95)         | `#6e511d` | `#faf1e5` | 6.57  | 4.5:1 | pass   |
| light | warning-on-normal (30) on warning-fill-normal (90)       | `#594012` | `#f1e2cd` | 7.61  | 4.5:1 | pass   |
| light | danger-on-loud (white) on danger-fill-loud               | `#ffffff` | `#9d574a` | 5.39  | 4.5:1 | pass   |
| light | danger-on-quiet (40) on danger-fill-quiet (95)           | `#804337` | `#ffeeeb` | 6.73  | 4.5:1 | pass   |
| light | danger-on-normal (30) on danger-fill-normal (90)         | `#68342a` | `#fcdcd6` | 7.74  | 4.5:1 | pass   |
| light | neutral-on-loud (white) on neutral-fill-loud             | `#ffffff` | `#36322d` | 12.72 | 4.5:1 | pass   |
| light | neutral-on-quiet (40) on neutral-fill-quiet (95)         | `#5a5650` | `#f5f2ea` | 6.51  | 4.5:1 | pass   |
| light | neutral-on-normal (30) on neutral-fill-normal (90)       | `#49443f` | `#e8e4dc` | 7.59  | 4.5:1 | pass   |
| light | coach-on (heather-30) on coach-fill (heather-95)         | `#493f5c` | `#f4f1fa` | 8.75  | 4.5:1 | pass   |
| light | text-normal on coach-fill                                | `#25211c` | `#f4f1fa` | 14.33 | 4.5:1 | pass   |
| light | morning-on (yellow-40) on morning-fill (95)              | `#6e511d` | `#faf1e5` | 6.57  | 4.5:1 | pass   |
| light | morning-on (yellow-40) on surface-raised                 | `#6e511d` | `#fdfcf9` | 7.16  | 4.5:1 | pass   |
| light | evening-on (blue-40) on evening-fill (95)                | `#395a79` | `#ebf4fd` | 6.49  | 4.5:1 | pass   |
| light | evening-on (blue-40) on surface-raised                   | `#395a79` | `#fdfcf9` | 7.03  | 4.5:1 | pass   |
| light | weekly-on (cyan-40) on weekly-fill (95)                  | `#22625f` | `#e7f6f5` | 6.34  | 4.5:1 | pass   |
| light | weekly-on (cyan-40) on surface-raised                    | `#22625f` | `#fdfcf9` | 6.87  | 4.5:1 | pass   |
| light | monthly-on (green-40) on monthly-fill (95)               | `#356246` | `#eaf6ee` | 6.33  | 4.5:1 | pass   |
| light | monthly-on (green-40) on surface-raised                  | `#356246` | `#fdfcf9` | 6.85  | 4.5:1 | pass   |
| light | stone outline (neutral-50) on surface-raised             | `#716d66` | `#fdfcf9` | 5.02  | 3:1   | pass   |
| light | stone 5 on surface-raised                                | `#346842` | `#fdfcf9` | 6.39  | 3:1   | pass   |
| dark  | text-normal (neutral-95) on surface-default              | `#e5f7f6` | `#051a21` | 16.13 | 4.5:1 | pass   |
| dark  | text-quiet (neutral-70) on surface-default               | `#9fb2b4` | `#051a21` | 8.08  | 4.5:1 | pass   |
| dark  | text-link (brand-70) on surface-default                  | `#8fba9d` | `#051a21` | 8.23  | 4.5:1 | pass   |
| dark  | text-normal (neutral-95) on surface-raised               | `#e5f7f6` | `#10252b` | 14.35 | 4.5:1 | pass   |
| dark  | text-quiet (neutral-70) on surface-raised                | `#9fb2b4` | `#10252b` | 7.19  | 4.5:1 | pass   |
| dark  | text-link (brand-70) on surface-raised                   | `#8fba9d` | `#10252b` | 7.32  | 4.5:1 | pass   |
| dark  | text-normal (neutral-95) on surface-lowered              | `#e5f7f6` | `#031217` | 17.20 | 4.5:1 | pass   |
| dark  | text-quiet (neutral-70) on surface-lowered               | `#9fb2b4` | `#031217` | 8.62  | 4.5:1 | pass   |
| dark  | text-link (brand-70) on surface-lowered                  | `#8fba9d` | `#031217` | 8.78  | 4.5:1 | pass   |
| dark  | text-normal (neutral-95) on page-top                     | `#e5f7f6` | `#0d2729` | 14.16 | 4.5:1 | pass   |
| dark  | text-quiet (neutral-70) on page-top                      | `#9fb2b4` | `#0d2729` | 7.09  | 4.5:1 | pass   |
| dark  | text-link (brand-70) on page-top                         | `#8fba9d` | `#0d2729` | 7.23  | 4.5:1 | pass   |
| dark  | placeholder (neutral-60) on surface-default              | `#819597` | `#051a21` | 5.68  | 4.5:1 | pass   |
| dark  | form border (neutral-50) on surface-default              | `#5e7175` | `#051a21` | 3.48  | 3:1   | pass   |
| dark  | focus ring (slate-70) on surface-default                 | `#92b2d1` | `#051a21` | 8.09  | 3:1   | pass   |
| dark  | brand-on-loud (05) on brand-fill-loud (70)               | `#0a1b11` | `#8fba9d` | 8.22  | 4.5:1 | pass   |
| dark  | brand-on-quiet (70) on brand-fill-quiet (10)             | `#8fba9d` | `#112719` | 7.29  | 4.5:1 | pass   |
| dark  | brand-on-normal (80) on brand-fill-normal (20)           | `#b2d2bc` | `#1b3a27` | 7.64  | 4.5:1 | pass   |
| dark  | success-on-loud (05) on success-fill-loud (70)           | `#051b1a` | `#83bab6` | 8.20  | 4.5:1 | pass   |
| dark  | success-on-quiet (70) on success-fill-quiet (10)         | `#83bab6` | `#082725` | 7.28  | 4.5:1 | pass   |
| dark  | success-on-normal (80) on success-fill-normal (20)       | `#a9d2cf` | `#0e3b38` | 7.53  | 4.5:1 | pass   |
| dark  | warning-on-loud (05) on warning-fill-loud (70)           | `#201503` | `#c7a97c` | 8.03  | 4.5:1 | pass   |
| dark  | warning-on-quiet (70) on warning-fill-quiet (10)         | `#c7a97c` | `#2d1f06` | 7.17  | 4.5:1 | pass   |
| dark  | warning-on-normal (80) on warning-fill-normal (20)       | `#dcc5a3` | `#432f0b` | 7.61  | 4.5:1 | pass   |
| dark  | danger-on-loud (05) on danger-fill-loud (70)             | `#27100b` | `#db9c8f` | 7.86  | 4.5:1 | pass   |
| dark  | danger-on-quiet (70) on danger-fill-quiet (10)           | `#db9c8f` | `#361812` | 7.07  | 4.5:1 | pass   |
| dark  | danger-on-normal (80) on danger-fill-normal (20)         | `#edbcb1` | `#4f251d` | 7.70  | 4.5:1 | pass   |
| dark  | neutral-on-loud (05) on neutral-fill-loud (90)           | `#051a21` | `#d7e9e9` | 14.22 | 4.5:1 | pass   |
| dark  | neutral-on-quiet (70) on neutral-fill-quiet (10)         | `#9fb2b4` | `#10252b` | 7.19  | 4.5:1 | pass   |
| dark  | neutral-on-normal (80) on neutral-fill-normal (20)       | `#bacdce` | `#22363c` | 7.65  | 4.5:1 | pass   |
| dark  | coach-on (heather-80) on coach-fill (heather-10)         | `#ccc4de` | `#241e2e` | 9.63  | 4.5:1 | pass   |
| dark  | text-normal on coach-fill                                | `#e5f7f6` | `#241e2e` | 14.59 | 4.5:1 | pass   |
| dark  | morning-on (yellow-80) on morning-fill (10)              | `#dcc5a3` | `#2d1f06` | 9.59  | 4.5:1 | pass   |
| dark  | morning-on (yellow-80) on surface-raised                 | `#dcc5a3` | `#10252b` | 9.50  | 4.5:1 | pass   |
| dark  | evening-on (blue-80) on evening-fill (10)                | `#b3cce4` | `#132332` | 9.64  | 4.5:1 | pass   |
| dark  | evening-on (blue-80) on surface-raised                   | `#b3cce4` | `#10252b` | 9.59  | 4.5:1 | pass   |
| dark  | weekly-on (cyan-80) on weekly-fill (10)                  | `#a9d2cf` | `#082725` | 9.65  | 4.5:1 | pass   |
| dark  | weekly-on (cyan-80) on surface-raised                    | `#a9d2cf` | `#10252b` | 9.69  | 4.5:1 | pass   |
| dark  | monthly-on (green-80) on monthly-fill (10)               | `#b2d2bc` | `#112719` | 9.67  | 4.5:1 | pass   |
| dark  | monthly-on (green-80) on surface-raised                  | `#b2d2bc` | `#10252b` | 9.71  | 4.5:1 | pass   |
| dark  | stone outline (neutral-50) on surface-raised             | `#5e7175` | `#10252b` | 3.10  | 3:1   | pass   |
| dark  | stone 5 on surface-raised                                | `#96cda3` | `#10252b` | 8.75  | 3:1   | pass   |
| light | chart: rhythm cell, held bar (sage-50) on surface-raised | `#487a5a` | `#fdfcf9` | 4.87  | 3:1   | pass   |
| light | chart: partly bar (sand-60) on surface-raised            | `#ac8b56` | `#fdfcf9` | 3.11  | 3:1   | pass   |
| light | chart: not-today bar (neutral-60) on surface-raised      | `#949089` | `#fdfcf9` | 3.10  | 3:1   | pass   |
| light | chart: feel line (sea glass-50) on surface-raised        | `#357a76` | `#fdfcf9` | 4.88  | 3:1   | pass   |
| dark  | chart: rhythm cell, held bar (sage-70) on surface-raised | `#8fba9d` | `#10252b` | 7.32  | 3:1   | pass   |
| dark  | chart: partly bar (sand-70) on surface-raised            | `#c7a97c` | `#10252b` | 7.11  | 3:1   | pass   |
| dark  | chart: not-today bar (neutral-60) on surface-raised      | `#819597` | `#10252b` | 5.05  | 3:1   | pass   |
| dark  | chart: feel line (sea glass-70) on surface-raised        | `#83bab6` | `#10252b` | 7.31  | 3:1   | pass   |

Notes: "-on-quiet on fill-quiet" is the pairing used by quiet callouts and tags; "-on-normal on fill-normal" by filled buttons; "-on-loud on fill-loud" by accent buttons. The focus ring is drawn 2px outside the control, so it is measured against the surface it sits on, not against the button fill. Hover states mix 10–20% toward the opposite lightness (Web Awesome's default). These were not measured, so spot-check accent-button hover in the browser. Do not use sage-60 for anything that needs 3:1 on the light card surface (it measures 2.99:1); charts use tint 50 in light and 70 in dark.
