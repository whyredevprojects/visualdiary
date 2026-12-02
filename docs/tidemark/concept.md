# Tidemark — concept and UX spec (v1)

## 1. Name

**Tidemark** — `tidemark.yehudardevelopment.com`
Tagline: _A quiet moment at each end of the working day._

Why: tides come twice a day (morning, evening), the palette is already in the word (sea blue, marsh green), and a tidemark is the line left behind, which is what an entry is.

Runner-ups: **Daymark** (`daymark.`), **Stillpoint** (`stillpoint.`).

## 2. Core concept and principles

Tidemark is a private work journal with a simple shape: a short look back and one intention at each end of the day, plus a wider review each week and month. Two minutes per entry. You choose which of these four are part of your routine; the others stay available but are never pushed at you (§3 "Your routine").

It is:
- **Personal and private.** No teams, sharing, or manager view. Sprint Diary is the team product.
- **About work.** Prompts are about how you work, not how you feel about life.
- **Small.** Three questions. A one-line answer is a complete entry.
- **Forgiving.** No streaks, scores, badges, or "you missed 3 days".

It is not: a therapy or mental-health app, a habit tracker, a to-do list, a mood tracker, or a free-form notes app (jottings exist to feed the day's reflection).

Design principles: one question on screen at a time; nothing is red; the app goes quiet when you do; AI is a margin note, never the main text.

## 3. Reflection model

### Entry types

| Type           | Covers                                                   | One per    |
| -------------- | -------------------------------------------------------- | ---------- |
| Morning        | look back at the last working day, set today's intention | local date |
| Evening        | look back at today, set tomorrow's direction             | local date |
| Weekly review  | Mon–Sun week                                             | ISO week   |
| Monthly review | calendar month                                           | month      |

### Prompts (final copy)

**Evening**
1. What went well today?
2. What didn't go as you'd hoped?
3. What will you do differently tomorrow? _(max 200 chars; becomes tomorrow's suggested intention)_
4. Intention check, shown only if today has an intention: "This morning you set: _{intention}_" with chips **Held to it / Partly / Not today**.
5. How did today feel? Five unnumbered stones, light to dark, labelled at the ends "Rough" and "Good".

**Morning, short form** (an evening entry exists for the last working day)
- Read-only card: "Last night you wrote" with the three answers.
- One field: "Last night you wanted to: _{answer 3}_. Still true for today?" The intention field is prefilled with that answer and editable. Buttons: **Yes, that's today's intention** / edit and **Set intention**.

**Morning, full form** (no evening entry for the last working day)
1. What went well yesterday?
2. What didn't go as you'd hoped?
3. What's one thing you'll do differently today? _(max 200 chars; this is the intention)_

"Yesterday" becomes "on Friday" (or the weekday name) when the previous calendar day was not a working day.

**Weekly review** — shown beneath a collapsed pre-read of the week's entries, intentions, and stones.
1. What went well this week?
2. What was hard, or didn't go as you'd hoped?
3. What pattern do you notice?
4. What will you do differently next week?

**Monthly review** — pre-read is the month's weekly reviews and "do differently" lines.
1. What are you glad about from this month?
2. What weighed on you or held you back?
3. What did you learn about how you work?
4. What will you carry into next month, and what will you leave behind?

### Rules

- **Overlap resolved:** evening owns the look back; morning owns the intention. Morning only asks the look-back questions when the evening was skipped. Reason: nobody should answer the same question twice within 15 hours.
- **One a day is enough.** Morning-only users get the full form each day; evening-only users get everything too. A day counts as "reflected" with either entry.
- **Today's intention is derived:** the morning intention if present, otherwise the previous working day's evening answer 3. It sits at the top of Today all day.
- **Required fields:** none individually. An entry saves when at least one text field is non-empty. Chips and stones are always optional. Reason: a blank-field validation error is the opposite of calm.
- **Limits:** daily text answers 1,000 chars; intention / "do differently" 200; review answers 2,000. The counter appears only in the last 100 characters.
- **Day boundary:** the local day rolls over at 04:00. An entry written at 01:30 belongs to the previous date. The date is fixed at creation using the user's stored IANA time zone.
- **Editing and backfill:** daily entries can be created or edited for the current day and the previous 7 days. Older entries are read-only. Backfilled entries (created after their day ended) carry a small "written later" label. Reason: long enough to fix a missed Friday on Monday, short enough that the journal stays an honest record.
- **Week:** Monday–Sunday. Weekly review opens Friday 12:00 local and stays writable and editable until 14 days after the week ends.
- **Month:** calendar month. Monthly review opens on the last working day of the month at 12:00 and stays writable and editable until the end of the following month.
- **Working days:** default Mon–Fri, configurable. They control nudges and the "yesterday" wording only; you can write on any day.
- **Drafts:** autosaved to the server (debounced) and to local storage while offline. **Done** marks the entry complete. An unfinished draft shows on Today as "Pick up where you left off".

### Your routine

Each of the four reflection points (morning, evening, weekly review, monthly review) is either **part of my routine** (the default for all four) or **only when I choose**. Set under Settings → **Your routine**.

- **Part of the routine:** what Tidemark has always done: a card on Today, nudges if they are on, and a mention in the completion lines.
- **Only when I choose:** Tidemark never prompts for it. No card on Today, no nudge, follow-up or repeat, no mention in completion lines, and the coach is told its absence means nothing. It is still one quiet link away on Today ("Also here when you want it: …"), on the day view and at its URL. Written, it behaves exactly like any other entry: same form, autosave, backfill window and coach slot.
- **Independent of nudges.** A routine point with its nudge off still gets its card. An optional point is never nudged, whatever its nudge switch says; that switch and its time are kept for when it rejoins the routine.
- Any combination is fine, including all four optional. Skipping one review period on Today (§5) stays the one-off tool.
- Reason: some people only ever want the evening, or only the morning. A card or nudge they never use is a small daily reproach, which is the opposite of forgiving.

### Jottings

A jotting is a short, timestamped note made during the day: how it's going, how you're feeling, something that just happened. Jottings are raw material for the evening reflection and the weekly review, not a separate notes surface: no titles, folders, tags or mood dial.

- **Capture:** only on Today, with a quiet **Jot something down** control under the intention (or the `/jot` link, which the installed app offers as a shortcut). Text only, up to 1,000 characters; feelings are welcome as words. Saving never calls the coach.
- **Time:** the device's clock, which the server clamps (never later than its own clock, never before the editing window). The date and "HH:MM" are fixed at creation in the stored time zone, with the same 04:00 rollover as entries.
- **Limits:** 50 a day. Edits within the same 7-day window as entries; delete at any time. Each jotting can be kept from the coach, like an entry.
- **Where they show:** Today (latest three, "Show N earlier"), the day view between morning and evening, read-only above the evening questions ("Earlier today you jotted"), the weekly review's pre-read under their day, Journal search, and the exports.
- **Not reflected:** a day with only jottings is listed in the Journal but doesn't count as reflected. Insights, nudges and going-quiet ignore jottings.
- **Offline:** a jotting saved without a connection is kept on the device under its own id ("Saved on this device. It will sync when you're back online.") and created on the server once, however often the sync is retried.

## 4. Notifications and nudges

### Defaults

| Nudge          | Default time                                | On by default |
| -------------- | ------------------------------------------- | ------------- |
| Morning        | 08:30, working days                         | yes           |
| Evening        | 17:30, working days                         | yes           |
| Weekly review  | Friday 16:00 (last working day of the week) | yes           |
| Monthly review | last working day of month, 16:00            | yes           |
| Follow-up      | 60 min after a morning/evening nudge        | yes           |

Nothing is sent until the user enables notifications on a device.

### Rules

- A nudge is sent only for a reflection that is part of the routine (§3 "Your routine"); an optional one gets no nudge, follow-up or repeat.
- A nudge is skipped if that entry is already done or in draft.
- A review nudge (and its repeat) is not sent for a period the user skipped on Today.
- At most **one** follow-up per nudge, daily entries only. Reviews instead get one repeat on the next working day's morning, folded into the morning nudge.
- If weekly and monthly fall on the same day, only the monthly is sent; the monthly screen links to the weekly.
- On review days the evening nudge is sent as normal; the review nudge replaces nothing.
- **Quiet hours** (default 20:00–07:00): nothing is sent; a follow-up that would land inside them is dropped, not delayed.
- **Going quiet:** after 5 consecutive working days with no entries, follow-ups stop. After 10, one "still here" message is sent and all nudges pause until the user next opens the app. Reason: an ignored reminder that keeps firing teaches people to revoke permission.
- **Time zone:** stored as IANA zone, detected at sign-up. If the device zone differs from the stored one, Today shows a banner: "You seem to be in {zone}. Move your nudges to local time?" with **Update** / **Keep {old zone}**. Never changed silently.
- Times are set in 15-minute steps. The cron runs every 5 minutes and sends to every subscribed device of the user.

### Settings

Per-nudge on/off and time (disabled for a reflection that isn't part of the routine: "Not part of your routine, so no nudge."); working days; follow-up on/off; quiet hours; time zone; per-device list with "Turn off on this device"; **Pause all nudges** for 1 week / until a date (for leave).

### Copy

| Nudge               | Title                    | Body                                                        |
| ------------------- | ------------------------ | ----------------------------------------------------------- |
| Morning             | Good morning             | A minute to set today's intention.                          |
| Morning (full form) | Good morning             | A quick look back at {yesterday}, then one thing for today. |
| Evening             | Winding down             | How did today go? Three short questions.                    |
| Follow-up           | Still here if you'd like | Your {morning/evening} reflection is open. No rush.         |
| Weekly              | The week, looking back   | Your week is ready to review whenever you are.              |
| Monthly             | {Month}, looking back    | A wider look at the month, when you have ten minutes.       |
| Going quiet         | We'll go quiet for now   | Nudges are paused. They start again whenever you come back. |

Clicking opens the matching write screen (`/write/morning`, `/write/evening`, `/review/week/…`, `/review/month/…`), focusing an existing tab if one is open. Signed-out users land there after sign-in.

### When push is unavailable

- **iOS Safari, not installed:** "On iPhone and iPad, nudges need Tidemark on your Home Screen. Tap Share, then Add to Home Screen, open it from there, and turn nudges on."
- **Permission denied:** "Notifications are blocked for Tidemark in this browser. You can allow them in your browser's site settings. Until then, Tidemark will simply be here when you open it."
- **Unsupported browser:** "This browser can't show notifications. Try Tidemark in another browser, or on your phone."
- **Email fallback:** an opt-in email for weekly and monthly reviews only. Reason: a daily email becomes inbox noise; a weekly one doesn't.

## 5. Information architecture and screens

**Navigation.** Mobile: bottom tab bar with four items, **Today · Journal · Insights · Settings**. Desktop: the same four in a left rail; content is a single centred column, max 640px. Write and review screens are full-screen with no tab bar, just a close (×) control.

| Route                    | Purpose                       | Content and states                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                      | Landing, signed-out           | Headline, tagline, three-panel explanation (morning / evening / week and month), a sample entry, privacy line, **Start reflecting** and **Sign in**. Signed-in users redirect to `/today`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/sign-in`, `/sign-up`   | Auth                          | Passwordless: email (and an optional name on sign-up), then one email with a sign-in link and a 6-digit code; click the link or type the code. Banner: "Use your Yehudar Development account — the same one as Sprint Diary." On sign-up: "This account will also work in Sprint Diary." States: email sent ("Check your inbox", code field, "Send a new code", "Use a different email"), wrong or used-up code, invalid/expired link.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/auth/confirm`          | Emailed link                  | Where the sign-in link lands (token in the URL fragment). "Sign in to Tidemark" (no email shown before the click) and one **Sign in** button; nothing is used until it is pressed (link scanners). States: link used or expired (offers the code); signed in as a different account than requested ("If that's not your account, sign out").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/welcome`               | Onboarding                    | See section 8.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/today`                 | Home                          | Date and greeting; today's intention; today's jottings and **Jot something down** (see §3 Jottings); one primary card chosen by time of day among the entries in the routine (morning before 12:00 if not done, evening after 15:00, otherwise whichever is still open); secondary card for the other routine entry; review card when a review window is open and that review is in the routine, with a quiet **Skip** for that one period (see "Skipping a review" below). An optional entry gets no card until it is started (a draft shows as "Pick up where you left off.", a finished one as its done line with **View**); optional points writable now and not done are listed as plain links in one quiet caption at the bottom: "Also here when you want it: Morning reflection · Review of Week 48" (a review only while its window is open; no Skip). **States:** empty first day ("Your first reflection takes about two minutes."); draft ("Pick up where you left off"); morning done ("Intention set. See you this evening.", or "Intention set." when the evening is optional); all routine entries done ("That's today. Rest well."); nothing in the routine today ("Nothing is waiting. Write when you'd like."); non-working day (cards present but muted: "A day off. Write if you'd like."); loading (skeleton cards); error ("Couldn't load today. Try again." with retry). |
| `/write/:type/:date?`    | Write or edit morning/evening | One question per step, large serif prompt, autosizing text area, **Next** / **Back**, step dots, **Done** on the last step. Date defaults to today. Completion screen: one calm line plus the optional AI slot, then **Close**. States: saving indicator ("Saved"), offline ("Saved on this device. It will sync when you're back online."), read-only if older than 7 days, save error with retry that never loses text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/journal`               | Browse                        | Segmented control **Days · Weeks · Months**. Days: a month calendar (dot per reflected day, tinted by stone) above a reverse-chronological timeline of that month, with each day's jotting count ("3 jottings") and days that have only jottings; search box ("Search your journal") across entries and jottings. Weeks/Months: list of reviews with first line. Empty: "Nothing here yet. Your entries will gather here."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/journal/:date`         | Day view                      | Morning and evening entries with the day's jottings between them, intention and outcome, stone, AI note if any. **Edit** within 7 days; **Write this day** if empty and within 7 days (it writes the evening if that is in the routine, else the morning; with neither, two plain buttons); a missing optional entry's "Write the morning/evening" is a small plain link; otherwise "Nothing written this day."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/review/week/:isoWeek`  | Weekly review                 | Pre-read (collapsible: days reflected, intentions with outcomes, each day's "went well" and "didn't go" lines), then the four questions on one scrolling page. States: not yet open ("Opens Friday at noon."), open, done (read view with **Edit**), closed and unwritten ("This week wasn't reviewed."), week with no entries ("No entries this week. You can still write a review.").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/review/month/:yyyy-mm` | Monthly review                | Same pattern; pre-read is the month's weekly reviews and stone trend.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/insights`              | Modest trends                 | Three cards only: **Rhythm** (12-week grid of reflected days, no streak count), **How days felt** (weekly average stone, line), **Intentions** (held / partly / not, last 4 weeks). Below: AI themes slot. Empty until 5 entries: "A few more entries and patterns will start to show." With the evening optional, **How days felt** and **Intentions** are left out while they have no data, rather than reporting an absence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/settings`              | Settings                      | Sections: **Your routine** (four switches, see §3; "Only when you choose." under one that is off), **Nudges** (section 4), **Time and working days**, **AI coach** (key, on/off, remove), **Your data** (export all as Markdown or JSON; delete all Tidemark data), **Account** (email, sign out; note that the account is shared with other Yehudar Development products and deleting Tidemark data does not delete the account).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

**Skipping a review.** Each review card on Today has a quiet **Skip**, named after the card's own period ("Skip the review of Week 48 · 23–29 Nov", "Skip the review of November 2026"); from Monday to Friday morning the weekly card is last week's. It snoozes that one period until the next one: the card leaves Today, its nudge and repeat aren't sent, and the completion lines stop mentioning it. It also covers any older open period of the same kind, so last week's review doesn't take its place. The next period's card and nudge come as normal. The card is replaced by "Skipped the review of Week 48 · 23–29 Nov. The next one opens Friday 4 December." with **Undo**, for that visit only. The date is when the next period's window opens; "The next one opens today at noon." on that morning, and "The next one is already open." once it has. Nothing is deleted: the review stays reachable from its URL and the Journal, and writing it later is fine. To stop being offered reviews altogether, make them optional under Settings → Your routine; their nudges alone can be turned off under Settings → Nudges. The skip is stored on the server (`PUT`/`DELETE /api/reviews/:type/:key/skip`), so it holds on every device.

Judgement call: reviews use one scrolling page, daily entries use steps. Reason: reviews need the pre-read in view while writing; daily entries benefit from a single focus.

Visual direction: off-white paper background, sage green primary, slate blue secondary, warm grey text; serif for prompts, sans for UI; slow fades (200–300ms), no bounces, no confetti; dark mode as deep blue-green. Respect `prefers-reduced-motion`.

## 6. AI touchpoints (high level)

Off until the user adds their own Anthropic key in Settings. Every AI surface is labelled **Coach · AI**, sits in a visually distinct tinted card, and is generated only on request by default (a setting can make it automatic). Reason: it spends the user's money.

1. **After an entry** (completion screen and day view): **Ask the coach for a thought** returns a short note or one question back.
2. **Reviews:** **Summarise my week / month** fills the pre-read with a draft summary; the user still writes their own answers.
3. **Insights:** **Themes** lists recurring patterns across recent entries.

Rules: never blocks saving or navigation; failures show inline as "The coach isn't available right now. Your entry is saved." (invalid key links to Settings); notes can be dismissed or deleted; the coach never writes into the user's own fields. Without a key, the slots are absent, except one dismissible line in Settings and one after the first weekly review: "Want a second perspective? You can add an AI coach in Settings." The Settings section states plainly that entries are sent to Anthropic using the user's key when the coach is used.

## 7. Tone and microcopy

Voice: plain, warm, brief. Second person. Present tense. No exclamation marks, no emoji, no praise for volume ("Great job, 5 days in a row"), no guilt, no clinical language. Missed days are never mentioned unless the user looks. Say what happened and stop.

1. Today, first run: "Your first reflection takes about two minutes."
2. Morning done: "Intention set. See you this evening." ("Intention set." when the evening is optional.)
3. Evening done: "That's today. Rest well."
4. Both done on a Friday: "That's the week's last entry. The review is open when you want it." (Only when the weekly review is part of the routine.)
5. Returning after a gap: "Welcome back. Start from today."
6. Journal empty: "Nothing here yet. Your entries will gather here."
7. Empty day in the past: "Nothing written this day."
8. Draft: "Pick up where you left off."
9. Offline: "Saved on this device. It will sync when you're back online."
10. Weekly review saved: "Week noted. Monday starts fresh."
11. Nudges paused: "Nudges are paused until {date}. Enjoy the time away."
12. Delete confirmation: "This removes every Tidemark entry, jotting and review, permanently. Your account stays."
13. Nothing in the routine today: "Nothing is waiting. Write when you'd like."
14. Optional reflections on Today: "Also here when you want it: …"
15. Settings → Your routine: "Choose which reflections are part of your routine. The others stay here for when you want them. Tidemark won't suggest them or nudge you about them."

## 8. Onboarding (`/welcome`)

Four steps, each skippable, about 60 seconds in total. Progress dots; **Skip for now** on every step.

1. **How it works.** One screen: morning, evening, week, month. **Next**.
2. **Your day.** Working days (Mon–Fri preselected), morning time (08:30), evening time (17:30), detected time zone with **Change**.
3. **Nudges.** "Tidemark can nudge you gently at those times. At most one follow-up, and it goes quiet if you do." **Turn on nudges** triggers the browser prompt (never before this tap). Shows the iOS or denied copy from section 4 where relevant.
4. **AI coach (optional).** One paragraph on what it does and that it uses your own Anthropic key. **Add a key** / **Maybe later**.

Then straight into the first entry, morning or evening by time of day. Existing Yehudar Development accounts signing in for the first time get the same flow, minus account creation.

## 9. Out of scope for v1

Teams or sharing; Sprint Diary data integration; native apps; custom or reorderable prompts; attachments, voice, images; tags and goals/OKR tracking; streaks and gamification; calendar or task integrations; SMS or daily email nudges; quarterly and annual reviews; AI chat as a standalone screen; AI on a platform-paid key; end-to-end encryption; importing from other journals; multi-language.

## 10. Data model sketch

- **User** — shared account (better-auth), not owned by Tidemark.
- **Settings** (1:1 user) — time zone (IANA), working days, day-rollover hour (fixed 04:00 in v1), per-nudge enabled + local time (morning, evening, weekly, monthly), routine flag per reflection point (`morning_routine`, `evening_routine`, `weekly_routine`, `monthly_routine`, default true), follow-up enabled, quiet hours start/end, pause-until date, email-review-nudges flag, onboarding completed at, last active at.
- **Entry** — user, local date, type (morning | evening), form (short | full, morning only), went well, didn't go, do differently / intention, intention outcome (held | partly | not, evening only), feel (1–5, evening only), status (draft | done), backfilled flag, created/updated/completed at. Unique on (user, date, type).
- **Review** — user, period type (week | month), period key (`2026-W49` / `2026-11`), four answers, status, timestamps. Unique on (user, period type, period key).
- **ReviewSkip** (`review_skips`) — user, period type, period key, created at. Primary key (user, period type, period key). A period the user skipped from Today; never creates or changes a Review.
- **Jotting** (`jottings`) — id (client-generated UUID, so offline saves are idempotent), user, local date and "HH:MM" fixed at creation, occurred at (clamped), text (1–1,000 chars), kept-from-the-coach flag, created/updated at. Indexed on (user, date, occurred at). Nothing derived at write time; the coach records which jottings a note used (`coach_note_sources`), so deleting or hiding one removes those notes.
- **PushSubscription** — user, endpoint, keys, device label, created at, last success at, failure count (removed after repeated failures).
- **NudgeLog** — user, kind (morning | evening | weekly | monthly | follow-up | going-quiet), target date or period, sent at, channel (push | email). Used for idempotency, the one-follow-up cap, and going-quiet logic.
- **AiCredential** — user, encrypted Anthropic key, coach enabled, auto-generate flag, last validated at. Belongs with the shared account if other products use it.
- **CoachNote** (hook for the AI design) — user, target (entry | review | insights period), kind (thought | summary | themes), body, model, created at, dismissed at.

Today's intention and all Insights figures are derived from Entry at read time; nothing is denormalised in v1.
