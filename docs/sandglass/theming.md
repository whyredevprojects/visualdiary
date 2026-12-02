# Sandglass — theming directions (v1)

Companion to [concept.md](concept.md). This is a proposal, not a spec: three directions, one recommendation, and a token sketch for the recommended one. No app code exists yet.

## 0. Ground rules

**The brief.** Tidemark is paper and water: sage, slate, slow fades, "nothing is red, nothing bounces". Sandglass should be the opposite: fired up, something that makes you want to hit nine hours. It is also opened for three seconds several times a day, and its timesheet feeds an official record. So the energy has to sit in a few places and the rest has to stay a plain, fast tool.

**What Web Awesome gives us (checked against 3.15.0, the version Tidemark pins).**

- Free themes: `default`, `awesome`, `shoelace`. Free palettes: `default`, `bright`, `shoelace`. Everything else is Pro and is not used here.
- `webawesome.css` already bundles the default theme and default palette. The Awesome theme imports its fonts from `fonts.bunny.net`, which breaks the repo's `font-src 'self'` CSP, so every direction below builds on **`wa-theme-default`**.
- Role mapping is done with `wa-brand-{hue}` / `wa-success-{hue}` / `wa-warning-{hue}` / `wa-danger-{hue}` classes, or by assigning `--wa-color-brand-*` in the theme file. Tidemark does the latter and tells implementers not to add palette or brand classes; Sandglass should do the same.
- The default theme sets `--wa-color-brand-fill-loud: var(--wa-color-brand-50)` with white text. A bright orange at tint 50 is a brown. All three directions therefore lift loud fills to tint 60 and put dark text on them, which is the pattern the Awesome theme (tint 70 + dark text) and Tidemark's dark scheme already use.
- Scale knobs that do most of the work: `--wa-border-radius-scale`, `--wa-border-width-scale`, `--wa-space-scale`, `--wa-font-size-scale`, `--wa-shadow-{offset-x,offset-y,blur,spread}-scale`, `--wa-transition-{fast,normal,slow}`, `--wa-transition-easing`, `--wa-button-transform-active`.
- Components that matter here: `wa-page` (shell), `wa-progress-ring` (`--size`, `--track-width`, `--indicator-width`, `--track-color`, `--indicator-color`, `--indicator-transition-duration`; parts `track`, `indicator`, `label`), `wa-button`, `wa-tag`, `wa-badge`, `wa-toast`, `wa-drawer` (step-out sheet), `wa-copy-button`, `wa-number-ticker` (stat tiles), `wa-animation`.
- `wa-counter` (experimental, new in 3.15) is **not** suitable for the hero: it counts to a date, while Sandglass's remaining time comes from segments, allowances and pauses, must also drive the tab title, and needs fixed digit cells. The hero clock is an app component. `wa-counter` is fine nowhere in v1.

**Repo conventions to keep (from Tidemark).**

| Thing                 | Tidemark                                                                           | Sandglass                                                     |
| --------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Theme file            | `apps/tidemark/src/client/styles/tidemark-theme.css`                               | `apps/sandglass/src/client/styles/sandglass-theme.css`        |
| Cascade layer         | `@layer wa-theme-overrides`                                                        | same                                                          |
| Scheme selectors      | light `:where(:root), .wa-light, .wa-dark .wa-invert`; dark `.wa-dark, .wa-invert` | same                                                          |
| `<html>` classes      | `wa-theme-default wa-light wa-cloak`, no palette/brand class                       | same                                                          |
| App-level tokens      | `--tm-*`                                                                           | `--sg-*`                                                      |
| Scheme switch         | `public/theme-init.js`, key `tm-scheme`                                            | same script, key `sg-scheme`                                  |
| Fonts                 | `@fontsource-variable/*`, bundled by Vite                                          | same                                                          |
| Icons                 | self-hosted Font Awesome Free via `setIconPath("/icons/fa")`                       | same                                                          |
| Written design system | `docs/tidemark/design-system.md`                                                   | `docs/sandglass/design-system.md`, once a direction is chosen |

**Fonts: what was checked.** The latin files of each candidate were downloaded from npm and inspected for an OpenType `tnum` feature and for digit advance widths.

| Package                                                                                                 | Axes                        | Tabular digits                                               |
| ------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------ |
| `@fontsource-variable/archivo`                                                                          | wght 100–900, wdth 62–125   | yes, by default (digits are equal width without any feature) |
| `@fontsource-variable/saira`                                                                            | wght 100–900, wdth 50–125   | yes, via `font-variant-numeric: tabular-nums`                |
| `@fontsource-variable/inter`                                                                            | wght 100–900, opsz          | yes, via `tabular-nums`                                      |
| `@fontsource-variable/space-grotesk`                                                                    | wght 300–700                | yes, via `tabular-nums`                                      |
| `@fontsource-variable/hanken-grotesk`                                                                   | wght 100–900                | yes, by default                                              |
| `@fontsource/barlow-condensed`                                                                          | static weights              | yes, via `tabular-nums`                                      |
| `@fontsource-variable/martian-mono`                                                                     | wght 100–800, wdth 75–112.5 | yes (monospace)                                              |
| `@fontsource-variable/big-shoulders`, `oswald`, `league-gothic`, `orbitron`, `@fontsource/chakra-petch` | —                           | **no `tnum`**: digits jitter as they tick                    |

Whatever font is chosen, the hero renders each digit in its own fixed-width cell so nothing shifts when a 1 becomes an 8. The fonts without `tnum` are ruled out for the timesheet and are only usable in the hero with that cell layout.

---

## 1. Three directions

### A. Forge

**Mood:** a furnace door. Coal-dark iron, one molten orange, and the day is a stock of hours in hand that you spend.

Sand and fire make glass, so the name already contains this theme. The idea that organises everything: **charge is a number.** `charge = remaining ÷ target`, from 1 down to 0 (`--sg-charge`, which replaces `--sg-heat`). The ring starts the day full and bright and spends down; the part already spent stays behind as a deep-ember forged track (`--sg-ring-spent`), because spent time became work. A white-hot dot (`--sg-ring-edge`) rides the leading edge, the point where the present is being spent. The glow is at full strength whenever you are working, white-hot in the last half hour, and the ring closes whole at zero.

**Palette**

| Role       | Name       | Key hex                         | WA mapping                                         |
| ---------- | ---------- | ------------------------------- | -------------------------------------------------- |
| Brand      | Ember      | `#f86505` (tint 60)             | orange slot retuned; `--wa-color-brand-*` → orange |
| Hot accent | Spark      | `#f7c309` (tint 80)             | yellow slot retuned; also `warning`                |
| Overtime   | Blue flame | `#47bff2` (70), `#036590` (40)  | blue slot retuned; also the focus ring             |
| Neutral    | Iron       | `#17120f` (05) … `#f7f1ee` (95) | gray slot retuned, warm; `neutral` in both schemes |
| Success    | Temper     | `#13905f` (50)                  | green slot retuned                                 |
| Danger     | Slag       | `#d73337` (50)                  | red slot retuned; delete-data flow only            |

**Light and dark.** Follows the system like Tidemark. Dark is coal `#17120f` with raised panels at `#27201d`. Light is bone `#fbf8f4` with white cards and near-black warm text: a daylight workshop, deliberately plain. In light mode the Now hero is still a dark panel (`class="wa-dark"` on the hero container; WA scheme classes work on any subtree), because a glow needs a dark ground. That panel is the furnace door, and it is the only dark thing on a light screen.

**Typography.** One family: **Archivo Variable** with its width axis. Hero digits at `wdth` 62–70, weight 800. Headings at `wdth` 85, weight 700. Body at `wdth` 100, weight 400. Its digits are tabular everywhere without a feature flag, so every time in the app lines up, including the timesheet.

**Shape.** `--wa-border-radius-scale: 0.75` (s 2px, m 4.5px, l 9px): machined, not pebbly. 1px borders. Shadows short and hard (`--wa-shadow-blur-scale: 0.5`, `--wa-shadow-spread-scale: 0`). The only soft light on screen is the ring's glow.

**Motion.** Fast and decisive: 80 / 140 / 220 ms, an ease-out with no overshoot for the system, and a pressed button that visibly gives (`--wa-button-transform-active: scale(0.96)`). The ring drains continuously, and the leading-edge dot pulses on `--sg-pulse` (1800 ms), the only infinite animation outside the last 30 minutes. Entering working swells the glow once over `--sg-ignite` (600 ms). One slow "breathing" glow exists and only in the last 30 minutes.

**Hero states**

| State       | Ring                                                                                                           | Digits                                         | Words                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| Working     | Drains in ember over a forged track; white-hot dot pulses on the leading edge; steady glow                     | `3:12:40`, near-white `#f7f1ee`, colons steady | "On it since 09:02"                                         |
| Lunch       | Main ring keeps draining (lunch is credited); a hatched spark-yellow inner arc drains the 30 minutes; glow off | unchanged; lunch sub-timer `18:22` in spark    | "At lunch · 18:22 of 30:00 still counts"                    |
| Stepped out | Ring goes iron grey `#a09893` and stops, no dot, no glow: the stock is on hold, cool iron                      | frozen, dimmed to `#b8afaa`, pause icon        | "On hold · Errand" with the tag chip in its colour          |
| Last 30 min | Ember shifts to spark yellow; glow breathes on a 2.4 s cycle                                                   | digits take the ring colour                    | "Last stretch · finish strong", "Yours until 18:05" in bold |
| Spent       | One 160 ms white-hot flash, ring snaps closed into one whole forged ring, 16 sparks fall for under a second    | `0:00:00` stamps down, then starts counting up | "Nine hours. Well spent." ("Day well spent" when done)      |
| Overtime    | Full ring turns blue flame, steady, no pulse                                                                   | `+0:12:40` in `#89d7f9`                        | "Extra time · banked for the week"                          |

**What not to do.** No flame illustrations, flame icons or flickering backgrounds. No orange text on the timesheet. No red anywhere in the hero. No glow outside the hero. Do not make the stepped-out state look like a warning: it is cooled metal, not an error.

---

### B. Game Clock

**Mood:** a stadium scoreboard and a broadcast lower-third. Black, white, one signal red, LED amber digits. The day is a match and you are winning it.

**Palette**

| Role    | Name          | Key hex                                | WA mapping                            |
| ------- | ------------- | -------------------------------------- | ------------------------------------- |
| Brand   | Signal        | `#dc3146` (default palette red-50)     | `wa-brand-red`; no retune needed      |
| Digits  | LED amber     | `#fac22b` (default yellow-80) on black | yellow slot, app token for the digits |
| Neutral | Pitch / Chalk | `#101219` (default gray-05), `#ffffff` | default gray, unchanged               |
| Success | Go            | `#00ac49` (default green-60)           | default                               |
| Danger  | —             | must move off red: `wa-danger-pink`    | because brand is red                  |

**Light and dark.** Light-first, which is unusual for a hype look and good for a timesheet: white page, black type, thick black rules. Dark mode inverts to black with white rules. The scoreboard panel is black in both.

**Typography.** **Saira Variable** at `wdth` 50–62, weight 800, uppercase, for digits and labels (it has `tnum`). **Inter Variable** for body and tables with `tabular-nums` on.

**Shape.** `--wa-border-radius-scale: 0` (square). `--wa-border-width-scale: 2`. No blur at all: `--wa-shadow-blur-scale: 0` with `--wa-shadow-offset-x-scale: 1` gives hard offset block shadows. A diagonal "jersey stripe" on the hero edge is an extension, not a WA token.

**Motion.** Digit cells flip like a split-flap board. State changes wipe in from the side like a broadcast graphic. The day is split into four quarters of 2:15, shown as ticks on a horizontal bar rather than a ring.

**Hero states**

| State       | Look                                                                                                                             |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Working     | Amber digits on black, "Q2" marker, quarter bar filling in white                                                                 |
| Lunch       | "HALF-TIME" banner, a second small clock runs the 30 minutes                                                                     |
| Stepped out | "TIME-OUT · ERRAND", digits hold and dim to 60%                                                                                  |
| Last 30 min | "FINAL 30", digits switch from amber to signal red, bar segments blink once per minute                                           |
| Hit zero    | Full-panel inverse flash, "FINAL", the horn (one vibration)                                                                      |
| Overtime    | "OT +0:12:40" in amber. In sport, overtime is a neutral or exciting word, which is the best semantic fit of the three directions |

**What not to do.** Do not let the clock read as a deadline: a shot clock running down in red is pressure, and this app is for someone who has no boss watching the timer. Do not uppercase the timesheet. Red as brand means red can no longer mean "delete", and it puts red on the countdown in exactly the state (last 30 minutes) where the brief says the user should feel good. That last point is why this direction loses.

---

### C. Overdrive

**Mood:** an arcade cabinet at midnight. Hot magenta, electric cyan, indigo-black, everything glows.

**Palette**

| Role     | Name      | Key hex                                         | WA mapping                                              |
| -------- | --------- | ----------------------------------------------- | ------------------------------------------------------- |
| Brand    | Magenta   | `#e38ef8` (bright palette pink-70)              | `wa-palette-bright wa-brand-pink`                       |
| Accent   | Cyan      | `#51dcee` (bright cyan-80)                      | cyan slot; app token for the ring trail                 |
| Overtime | Lime-gold | `#ffbf18` (bright yellow-80)                    | yellow slot                                             |
| Neutral  | Night     | `#0a1127` (bright gray-05), `#131c38` (gray-10) | bright palette gray is already indigo-tinted, unchanged |

**Light and dark.** Dark is the identity. A light scheme has to exist (the setting is "follow system") and it is the weak point: magenta and cyan at glowing lightness fail contrast on white, so light mode drops to deep violet text on lavender and loses most of the character.

**Typography.** **Martian Mono Variable** at `wdth` 75 for digits (monospace, so tabular by construction). **Space Grotesk Variable** for body with `tabular-nums`. Orbitron and Chakra Petch look the part but have no `tnum`.

**Shape.** `--wa-border-radius-scale: 2` with pill buttons. Borders are 1px in a lighter tint of the fill (a neon tube edge). Shadows become coloured glows (`--wa-color-shadow` set to a brand mix, `--wa-shadow-blur-scale: 4`, `--wa-shadow-offset-y-scale: 0`).

**Motion.** Digits roll like an odometer. The ring has a cyan comet at its leading edge. A combo meter counts unbroken minutes.

**Hero states**

| State       | Look                                                                |
| ----------- | ------------------------------------------------------------------- |
| Working     | Magenta ring, cyan comet head, digits white with a magenta glow     |
| Lunch       | "PAUSE" card slides over, cyan 30-minute bar drains                 |
| Stepped out | Ring desaturates, faint scanlines, "CONTINUE?" with the Back button |
| Last 30 min | "FINAL STAGE": ring hue sweeps magenta to cyan, comet speeds up     |
| Hit zero    | "STAGE CLEAR", radial burst, score-style tally of the day           |
| Overtime    | "BONUS ROUND +0:12:40" in lime-gold                                 |

**What not to do.** No XP, levels, combos-as-score or streaks: the concept rules out streak counters and guilt mechanics, and this look pulls hard toward them. No glow on the timesheet. The honest problem is wear: a "STAGE CLEAR" is delightful on day three and tiresome on day sixty, and the light scheme is a compromise from the start.

---

## 2. Recommendation: Forge

1. **It has a variable, not just a volume.** Charge maps to the hours in hand. That gives a rule for where energy goes and how much, and it scales down to nothing without looking broken: at 08:55 the app is cold iron and correct. Game Clock and Overdrive are loud all the time or not at all.
2. **It is the true opposite of Tidemark, not just a louder sibling.** Fire against water, coal against paper, hard edges against pebbles, 140 ms against 220 ms, one condensed grotesque against a serif. The two apps still share the shell, the tab bar and the WA default theme, so they read as one family.
3. **Orange is not red.** The brief says overtime is not bad, and the concept says the overtime colour must not be red. Ember orange for progress and blue flame for overtime are also the safest pair there is for colour-blind users. Game Clock puts red on the clock; Overdrive's magenta and cyan are fine but its light mode is not.
4. **The timesheet survives.** Forge's light scheme is bone, black and one orange accent, and Archivo's digits are tabular by default. Nothing about the theme has to be switched off to make the table copy-friendly.
5. **It ages well.** Glowing metal is a material, not a joke. Five opens a day for a year will not wear it out the way "STAGE CLEAR" will.

Worth stealing from the others: Game Clock's word for overtime ("OT" is a compact label for the tab title and the timesheet note column) and its digit-cell discipline.

---

## 3. Forge in detail

### 3.1 Setup

```html
<html lang="en" class="wa-theme-default wa-light wa-cloak">
```

```ts
// apps/sandglass/src/client/main.tsx
import "./wa-setup";
import "@fontsource-variable/archivo/wdth.css"; // wght + wdth axes, family "Archivo Variable"
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/sandglass-theme.css";
import "./styles/app.css";
```

The latin file with both axes is about 90 KB. One font request for the whole app.

### 3.2 Palette

Generated in OKLCH on Web Awesome's own lightness ladder, so the library's contrast rule (a tint difference of 50 is at least 4.5:1) keeps holding.

| WA slot | Name                                | 95        | 90        | 80        | 70        | **60**    | 50        | 40        | 30        | 20        | 10        | 05        |
| ------- | ----------------------------------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- |
| orange  | Ember (brand)                       | `#feefe7` | `#ffddca` | `#ffb893` | `#ff8f57` | `#f86505` | `#cb4901` | `#a23100` | `#812000` | `#5e1808` | `#3f0f08` | `#270704` |
| yellow  | Spark (warning, last 30 min, lunch) | `#fff3c7` | `#ffe38b` | `#f7c309` | `#dda808` | `#c49009` | `#a16f00` | `#805301` | `#653e00` | `#4c2b01` | `#341a00` | `#200e01` |
| blue    | Blue flame (overtime, focus)        | `#e3f6fe` | `#c3ecfe` | `#89d7f9` | `#47bff2` | `#0ca7e0` | `#0784b6` | `#036590` | `#034d72` | `#013856` | `#02243a` | `#011526` |
| green   | Temper (success)                    | `#e3f9ec` | `#caefda` | `#9adcb8` | `#65c897` | `#30b47b` | `#13905f` | `#0b6f49` | `#085637` | `#053f27` | `#032919` | `#00190c` |
| red     | Slag (danger)                       | `#ffeeec` | `#fedbd7` | `#feb5ae` | `#fe8b83` | `#f95f5b` | `#d73337` | `#a92227` | `#831a1d` | `#601314` | `#400c0c` | `#280505` |
| gray    | Iron (neutral)                      | `#f7f1ee` | `#e9e3e0` | `#d1c9c4` | `#b8afaa` | `#a09893` | `#807873` | `#645c58` | `#4d4642` | `#39322f` | `#27201d` | `#17120f` |

Cyan, indigo, purple and pink stay as the default palette ships them; the theme does not use them for roles.

### 3.3 Token sketch

A sketch of `sandglass-theme.css`. Ramp declarations are abbreviated; the table above is the source.

```css
@layer wa-theme-overrides {
  /* 1. Palette and scheme-independent tokens */
  :where(:root),
  .wa-light,
  .wa-dark,
  .wa-invert {
    /* Ember */
    --wa-color-orange-95: #feefe7; /* … 90 to 10 from the table … */
    --wa-color-orange-60: #f86505;
    --wa-color-orange-05: #270704;
    --wa-color-orange: var(--wa-color-orange-60);
    --wa-color-orange-key: 60; /* key >= 60, so --wa-color-orange-on resolves dark */
    /* Spark, Blue flame, Temper, Slag, Iron: same shape */
    --wa-color-yellow-key: 80;
    --wa-color-blue-key: 70;
    --wa-color-green-key: 50;
    --wa-color-red-key: 50;
    --wa-color-gray-key: 40;

    /* Roles. Equivalent to class="wa-brand-orange" (success/warning/danger/neutral
       already default to green/yellow/red/gray); written out to match Tidemark. */
    --wa-color-brand-95: var(--wa-color-orange-95); /* … through -05 … */
    --wa-color-brand: var(--wa-color-orange);
    --wa-color-brand-on: var(--wa-color-orange-on);

    /* Type: one family, three widths */
    --wa-font-family-body: "Archivo Variable", ui-sans-serif, system-ui, sans-serif;
    --wa-font-family-heading: var(--wa-font-family-body);
    --wa-font-family-code: ui-monospace, "SF Mono", Menlo, monospace;
    --wa-font-size-scale: 1; /* 16px: a tool, not a reading app */
    --wa-font-weight-heading: 700;
    --wa-font-weight-action: 700;
    --wa-line-height-normal: 1.5;

    /* Space: WA default. Density over air. */
    --wa-space-scale: 1;

    /* Shape: machined */
    --wa-border-radius-scale: 0.75;
    --wa-panel-border-radius: var(--wa-border-radius-l);
    --wa-form-control-border-radius: var(--wa-border-radius-m);

    /* Elevation: short and hard */
    --wa-shadow-offset-y-scale: 1;
    --wa-shadow-blur-scale: 0.5;
    --wa-shadow-spread-scale: 0;

    /* Motion: quick, lands without overshoot */
    --wa-transition-easing: cubic-bezier(0.2, 0.8, 0.2, 1);
    --wa-transition-fast: 80ms;
    --wa-transition-normal: 140ms;
    --wa-transition-slow: 220ms;
    --wa-button-transform-active: scale(0.96);

    /* Focus: blue flame, so the ring shows against ember buttons */
    --wa-focus-ring-width: 0.1875rem;
    --wa-focus-ring-offset: 0.125rem;

    --wa-form-control-border-color: var(--wa-color-neutral-50); /* >= 3:1 on both surfaces */

    /* ---- App-level tokens (extensions; Web Awesome has no word for these) ---- */
    --sg-charge: 1; /* 0..1, hours in hand / target, set inline by the hero */
    --sg-font-display-width: 66; /* font-variation-settings "wdth" for hero digits */
    --sg-font-heading-width: 85;
    --sg-digit-size: clamp(3.5rem, 19vw, 6.5rem);
    --sg-ring-size: min(78vw, 20rem);
    --sg-ring-width: 0.875rem;
    --sg-content-max: 40rem;
    --sg-tabbar-height: 4rem;
    --sg-ease-strike: cubic-bezier(0.3, 1.6, 0.5, 1); /* overshoot: zero moment only */
    --sg-strike: 1200ms; /* total length of the zero celebration */
    --sg-breathe: 2400ms; /* last-30-minutes glow cycle */
    --sg-pulse: 1800ms; /* leading-edge pulse */
    --sg-ignite: 600ms; /* glow swell on entering working */
  }

  /* 2. Light scheme: daylight workshop */
  :where(:root),
  .wa-light,
  .wa-dark .wa-invert {
    --wa-color-surface-default: #fbf8f4;
    --wa-color-surface-raised: #ffffff;
    --wa-color-surface-lowered: var(--wa-color-neutral-95);
    --wa-color-surface-border: var(--wa-color-neutral-90);
    --wa-color-text-normal: var(--wa-color-neutral-10);
    --wa-color-text-quiet: var(--wa-color-neutral-40);
    --wa-color-text-link: var(--wa-color-brand-40);
    --wa-color-focus: var(--wa-color-blue-50);
    --wa-color-shadow: color-mix(in oklab, var(--wa-color-neutral-05) 18%, transparent);

    /* Bright orange carries dark text, never white (white on ember-60 is 3.1:1) */
    --wa-color-brand-fill-loud: var(--wa-color-brand-60);
    --wa-color-brand-on-loud: var(--wa-color-brand-05);
    --wa-color-brand-border-loud: var(--wa-color-brand-50);
    /* Same rule for success, warning and danger: fill-loud at 60, on-loud at 05.
       White on temper-50 is only 4.1:1. */

    --sg-ring-spent: var(--wa-color-brand-90); /* spent track */
    --sg-over: var(--wa-color-blue-40); /* overtime text and bars */
    --sg-over-fill: var(--wa-color-blue-50);
    --sg-work: var(--wa-color-brand-50); /* timeline and chart fill for credited time */
    --sg-theme-color: #fbf8f4;
  }

  /* 3. Dark scheme: coal */
  .wa-dark,
  .wa-invert {
    --wa-color-surface-default: var(--wa-color-neutral-05);
    --wa-color-surface-raised: var(--wa-color-neutral-10);
    --wa-color-surface-lowered: #0f0b09;
    --wa-color-surface-border: var(--wa-color-neutral-20);
    --wa-color-text-normal: var(--wa-color-neutral-95);
    --wa-color-text-quiet: var(--wa-color-neutral-70);
    --wa-color-text-link: var(--wa-color-brand-70);
    --wa-color-focus: var(--wa-color-blue-70);
    --wa-color-shadow: color-mix(in oklab, #000 55%, transparent);

    --wa-color-brand-fill-loud: var(--wa-color-brand-60);
    --wa-color-brand-on-loud: var(--wa-color-brand-05);
    --wa-color-brand-border-loud: var(--wa-color-brand-70);
    --wa-color-brand-on-normal: var(--wa-color-brand-80);
    --wa-color-brand-on-quiet: var(--wa-color-brand-70);
    --wa-color-neutral-on-quiet: var(--wa-color-neutral-70);
    /* success / warning / danger: lift loud fills to 70 with 05 text, as Tidemark does */

    --sg-ring-spent: var(--wa-color-brand-20); /* the hero is always dark, so this shows */
    --sg-over: var(--wa-color-blue-80);
    --sg-over-fill: var(--wa-color-blue-70);
    --sg-work: var(--wa-color-brand-60);
    --sg-theme-color: #17120f;
  }

  /* 4. Charge: the hero is always dark, in both schemes (class="sg-hero wa-dark") */
  .sg-hero {
    --sg-ring-color: var(--wa-color-brand-60);
    --sg-ring-track: var(--sg-ring-spent);
    --sg-ring-edge: var(--wa-color-yellow-90); /* the leading-edge dot */
    --sg-glow: 0 0 var(--wa-space-m) color-mix(in oklab, var(--sg-ring-color) 55%, transparent);
  }
  .sg-hero[data-state="ready"] {
    --sg-ring-color: var(--wa-color-brand-50);
    --sg-glow: none;
  }
  .sg-hero[data-state="final"] {
    --sg-ring-color: var(--wa-color-yellow-80);
    --sg-ring-edge: var(--wa-color-neutral-95);
  }
  .sg-hero[data-state="away"] {
    --sg-ring-color: var(--wa-color-neutral-60);
    --sg-ring-track: var(--wa-color-neutral-20);
    --sg-glow: none;
  }
  .sg-hero[data-state="lunch"] {
    --sg-glow: none;
  }
  .sg-hero[data-state="over"] {
    --sg-ring-color: var(--wa-color-blue-70);
  }

  @media (prefers-reduced-motion: reduce) {
    :where(:root),
    .wa-light,
    .wa-dark,
    .wa-invert {
      --wa-transition-fast: 0ms;
      --wa-transition-normal: 0ms;
      --wa-transition-slow: 0ms;
      --wa-button-transform-active: none;
      --sg-strike: 0ms;
      --sg-breathe: 0ms;
      --sg-pulse: 0ms;
      --sg-ignite: 0ms;
    }
  }
}
```

The ring is a `wa-progress-ring` fed through its documented properties: `--size: var(--sg-ring-size)`, `--track-width` and `--indicator-width: var(--sg-ring-width)`, `--track-color: var(--sg-ring-track)`, `--indicator-color: var(--sg-ring-color)`, `--indicator-transition-duration: var(--wa-transition-slow)`. The glow goes on `::part(indicator)` as a `drop-shadow` filter. The ring takes one stroke colour, not a gradient, which is why each state is a single colour. The leading edge is a separate dot (`.sg-now-edge`) rotated by `--sg-charge`.

**The ring drains; so does the number.** The concept allows "a ring or sand-level that drains", and the ring is the stock of hours in hand: full at clock-in, spent down to nothing. The spent part is not dark: it stays as the deep-ember `--sg-ring-spent` track, so time spent reads as work made. (This reverses the earlier "ring fills" decision, 2 Dec 2026.)

### 3.4 Where the heat goes

The rule for implementers is a **heat budget** (the glow is constant while working, no longer scaled by progress):

- One loud brand fill per screen. On Now it is the primary action button; the ring does not count because it is a stroke.
- Glow, the leading-edge pulse, and any animation longer than `--wa-transition-slow` exist only inside `.sg-hero`.
- Everywhere else, ember appears as a 2–3px accent or as chart fill, never as a background.

| Area                                            | Temperature | Treatment                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Now: hero                                       | hot         | Dark panel, ring, 66-width weight-800 digits, steady glow, pulsing leading-edge dot                                                                                                                                                                                                                    |
| Now: action buttons                             | warm        | Large `wa-button`s. Clock in and Back to work are `variant="brand"`; Lunch and Step out are `appearance="outlined"` neutral; Done for today is neutral `appearance="filled"`. Dark text on ember                                                                                                       |
| Now: finish line, week line                     | cool        | Plain text, `--wa-color-text-normal` and `-quiet`; the "ahead / behind" figure is the only bold part                                                                                                                                                                                                   |
| Now: timeline                                   | warm        | Work in `--sg-work`, lunch hatched spark, absences in tag colours                                                                                                                                                                                                                                      |
| Step-out sheet (`wa-drawer placement="bottom"`) | cool        | Neutral surface, tag chips carry their own colour, Save is the one brand button                                                                                                                                                                                                                        |
| Timesheet                                       | cold        | White or coal surface, 1px iron rules, body-width Archivo 400, totals at 700. Ember appears once: a left border on today's row. Overtime is a `+` and the word, coloured `--sg-over`. Copy actions are `wa-copy-button` and neutral `wa-button`s. The print view forces the light scheme and no colour |
| History                                         | cool        | Calendar cells use the same small bar as the timesheet; today has the ember border                                                                                                                                                                                                                     |
| Stats                                           | warm        | Tiles are neutral cards with heading-width numerals; charts use the palette in 3.6. `wa-number-ticker` may count the four headline tiles up once per visit                                                                                                                                             |
| Tags, Settings, onboarding                      | cold        | Stock WA forms. `--wa-form-control-activated-color` already follows brand, so switches and radios are ember without extra work                                                                                                                                                                         |
| Sign-in                                         | warm        | The icon, the name, one brand button                                                                                                                                                                                                                                                                   |

Copy follows the same split. The hero may be terse and physical ("Clock in", "3:12 in hand", "Nine hours. Well spent."). The timesheet and settings are written like Tidemark's: plain sentences, no exclamation marks.

### 3.5 Celebration moments

Three, in ascending size. All are sparks from the same particle system (small ember-to-spark dots that fall under gravity and fade); there is no confetti, no mascot and no sound by default.

| Moment              | Trigger                                                                    | What happens                                                                                                                                                                                 | Length                          |
| ------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **The strike**      | Remaining reaches zero while the app is open and the user is working       | 160 ms white-hot flash of the ring only, ring snaps closed whole, 16 sparks, digits stamp with `--sg-ease-strike`, one short vibration where supported, line reads "Nine hours. Well spent." | 1.2 s                           |
| **Week even**       | Week balance first reaches zero or better with the week's target met       | The strike, then the week line is underlined by a spark-gold bar that sweeps left to right and stays as a `wa-badge` "Week even"                                                             | 1.8 s                           |
| **Period complete** | Pay-period credited reaches target; shown on the Timesheet tab, not on Now | The period header gets a stamped hallmark ("80:00 · complete") that presses in once; "Mark as submitted" becomes the brand button                                                            | 0.8 s, on first view of the tab |

Restraint rules:

1. Each fires **once per day, week or period**, recorded on the server so a second device or a reload does not replay it.
2. If the app was closed at the moment, nothing replays later. The state is simply shown as done, with "Full day by 18:00".
3. Never over a sheet, dialog or toast; if one is open, skip the animation and keep the end state.
4. Nothing celebrates overtime, and there are no overtime milestones. The blue ring is calm on purpose: the app should not egg anyone on past their hours.
5. Nothing negative is animated. A short day shows a part-spent ring and a number, with "not used" for the hours that were left. No streaks, as the concept already says.
6. A "Celebrations" switch in Settings → Display turns all three into their static end states. Reduced motion does the same automatically.
7. Clock-in gets a small acknowledgement, not a celebration: the glow swells once over `--sg-ignite` (600 ms) as the leading-edge dot lights.

### 3.6 Chart and tag colours

**Fixed meanings** (never reassigned, never given to a tag):

| Meaning                    | Colour                                | Second channel                                                             |
| -------------------------- | ------------------------------------- | -------------------------------------------------------------------------- |
| Credited work              | `--sg-work` (ember 50 light, 60 dark) | solid fill                                                                 |
| Overtime                   | `--sg-over-fill` (blue flame)         | drawn above the target tick; `+` prefix in labels                          |
| Target                     | `--wa-color-text-normal`              | a tick or line, not a fill                                                 |
| Shortfall                  | no fill                               | an outlined empty gap up to the tick. It is absence of work, not a red bar |
| Lunch allowance (credited) | spark                                 | diagonal hatch                                                             |
| Untagged                   | `--wa-color-neutral-50`               | dashed outline                                                             |

**Tag colours.** The six starter tags get a fixed set chosen for hue and lightness spread. Tags avoid the orange band entirely so an absence can never be mistaken for work.

| Tag                | Light scheme | Dark scheme |
| ------------------ | ------------ | ----------- |
| Lunch (gold)       | `#614900`    | `#ecbd3a`   |
| Errand (teal)      | `#005a52`    | `#72f8e8`   |
| Appointment (blue) | `#005bb3`    | `#2b7ad6`   |
| Family (magenta)   | `#db5fa1`    | `#f779ba`   |
| Personal (violet)  | `#a17adf`    | `#ceb5ff`   |
| Other (grey)       | `#756d69`    | `#817874`   |

These are app tokens (`--sg-tag-1` … `--sg-tag-6`), defined per scheme. Checked together with the work colour under simulated protanopia, deuteranopia and tritanopia: the closest pair in any simulation is 7.9 (light) and 9.8 (dark) in OKLab ΔE × 100, and every colour is at least 3:1 against its surface. That is distinguishable but not generous, so colour is never the only channel:

- Every tag has an icon, and the chip always shows icon and name.
- Bars in "Lost time by tag" are labelled directly on the bar; there is no legend to match against.
- Stacked charts show the top five tags and fold the rest into "Other" grey.
- Timeline blocks get a 1px surface-coloured gap between them.
- The tag editor offers these swatches (a `wa-color-picker` with fixed `swatches`), not a free colour wheel. Adding more than six tag colours needs the same check run again; do not eyeball it.
- Blue flame sits close to the blue and teal tags under simulation (about 3 ΔE at worst). Overtime and tag colours must not share a chart: overtime appears in "Hours per day" and "By weekday", tag colours appear in the timeline and the lost-time charts. "By weekday" uses ember (credited), hatched grey (lost) and blue flame (overtime).

**Other charts.** Running balance is one neutral line over a zero baseline, with the area above tinted `--wa-color-brand-fill-quiet` and the area below hatched grey: position says ahead or behind, colour only reinforces it. The month heat calendar is a single ember ramp from pale (short) to full (on target), switching to blue flame with a corner dot for days over target.

### 3.7 Accessibility

**Contrast (WCAG 2.2 AA), measured on the proposed values.**

| Pair                                                            | Ratio                                                      |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| Body text iron-10 on bone `#fbf8f4`                             | 15.1                                                       |
| Quiet text iron-40 on bone                                      | 6.2                                                        |
| Body text iron-95 on coal `#17120f`                             | 16.6                                                       |
| Quiet text iron-70 on coal / on raised                          | 8.6 / 7.4                                                  |
| Button label ember-05 on ember-60                               | 6.1                                                        |
| White on ember-60 (not used)                                    | 3.1, fails for text                                        |
| White on temper-50 (not used; success fills take dark text too) | 4.1, fails for text                                        |
| Link ember-40 on bone                                           | 6.7                                                        |
| Hero ring ember-60 on coal                                      | 6.1                                                        |
| Hero digits in spark-80 on coal (last 30 min)                   | 11.3                                                       |
| Overtime digits blue-80 on coal                                 | 11.6                                                       |
| Overtime text blue-40 on bone                                   | 6.1                                                        |
| Focus ring blue-50 on bone / blue-70 on coal                    | 4.0 / 8.9                                                  |
| Form control border iron-50 on bone / on coal                   | 4.1 / 4.3                                                  |
| Surface border iron-20 on coal                                  | 1.5, decorative only; never the sole boundary of a control |

**Not relying on red, or on colour.** Red (slag) appears on exactly one flow, deleting data. Overtime is blue, prefixed `+` and labelled "extra". Stepped out is grey, has a pause icon and says so in words. Each hero state is announced by the text line above the digits, so the ring colour is always redundant.

**Motion.** With `prefers-reduced-motion: reduce`: WA transitions go to 0 ms, the button press scale is removed, the breathing glow is a steady glow, sparks and the flash are not rendered, and the ring jumps instead of sweeping (`--indicator-transition-duration: 0ms`), and the leading-edge dot stays but stops pulsing (`--sg-pulse: 0ms`, no ignite). The digits still tick, because that is information; the existing "Show seconds on the clock" setting lets a user stop even that. The flash is a single 160 ms event, well under any flashing threshold, and is confined to the ring.

**Screen readers.** The hero digits are `role="timer"` and not a live region, and the region is labelled "Today's hours". A separate polite live region speaks state changes only: clocked in, at lunch, last 30 minutes in hand, full day spent, extra time started. The ring gets a `label` ("6 hours 12 minutes of 9 hours in hand").

**Touch and focus.** Action buttons are `size="l"` (`xl` for Clock in) and at least 44px tall with the tab bar clear of the home indicator (`env(safe-area-inset-bottom)`). The focus ring is blue so it stays visible on ember fills and on the dark hero.

### 3.8 PWA icon and splash

**Icon.** A sandglass drawn as two triangles meeting at a point, on coal `#17120f`. The upper bulb is an empty iron-grey outline with one falling grain. The lower bulb is filled with a vertical gradient from spark `#f7c309` at the neck to ember `#f86505` at the base: the sand has become molten glass. No flame shape. It is the home screen's ring-and-heat idea in a single mark, and beside Tidemark's icon it reads as the same family in the opposite temperature.

- `favicon.svg`, `icon-maskable.svg` (art inside the central 80% safe zone, coal to the edges), PNG exports at 192, 512, 512-maskable and a 180px `apple-touch-icon`, as Tidemark ships.
- A monochrome variant (ember on transparent) for the notification badge.
- Shortcut icons for Clock in, Lunch, Step out and Done: 96px, single ember glyph on coal (play, utensils, door, flag).

**Manifest colours.** `background_color` and `theme_color` are both `#17120f`. The app opens onto the dark hero in either scheme, so a coal splash never flashes white, and the generated Android splash is simply the icon on coal. In the browser, `theme-init.js` sets `<meta name="theme-color">` to `#fbf8f4` for the light scheme and `#17120f` for dark, as Tidemark does with its pair.

### 3.9 Open points

1. **Hero always dark in light mode.** Accepted (2 Dec 2026); the alternative is a bone hero with no glow, which loses most of the effect. Worth one look on a real phone in daylight before committing.
2. **Ring fills versus drains.** Reversed 2 Dec 2026 at the user's request: the ring drains. It is the hours in hand, and the spent part stays as a forged track. (Previously: fills, approved 2 Dec 2026.)
3. **Vibration at zero.** Works on Android only and is off by default if the "Day complete" notification is already on, to avoid a double buzz.
4. **More than six tag colours.** Needs the colour-blind check extended, or a decision that extra tags reuse colours and rely on icons.
