# Sandglass — concept (v1)

## 1. Name

**Sandglass** — `sandglass.yehudardevelopment.com`
Pitch: _Clock in, see how much day you have to work with, and have your biweekly timesheet already filled in._

Why: a ship's watch was timed by a sandglass, which is a stock of time you can see draining. It sits naturally next to Tidemark, and the logo and the home screen are the same picture.

Alternates: **Eight Bells** (the bell that ends a watch), **Dogwatch** (the half-length watch, which is what Friday is).

It is a personal attendance log. It is not a project or task tracker: there are no clients, projects, billable rates or timers per task. The only question it answers is "how many hours was I at work, and where did the rest go?"

## 2. Domain model and rules

### Nouns

| Noun             | What it is                                                                                                                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Work day**     | One local date of work. Holds the day's target (snapshotted from the schedule when the day is created), its type, and a status: not started, working, away, done, needs review.                                                          |
| **Segment**      | One continuous stretch of work: start instant, end instant (empty while clocked in). A day has one or more.                                                                                                                              |
| **Absence**      | The gap between two segments on the same day: start, end, tag, optional note, and how many of its minutes an allowance covered.                                                                                                          |
| **Tag**          | Why you were away: name, colour, icon. Powers "time lost by tag".                                                                                                                                                                        |
| **Allowance**    | A paid absence budget. Default: Lunch, 30 minutes, one use per day.                                                                                                                                                                      |
| **Schedule**     | Per-weekday target hours and expected start time. Mon–Thu 9:00 from 09:00, Fri 4:00 from 09:00, Sat–Sun off.                                                                                                                             |
| **Day override** | A one-off change for a date: holiday, PTO, sick, or a custom target. Carries credited hours (for example PTO = the day's full target).                                                                                                   |
| **Pay period**   | A length (14 days), an anchor date and a payday offset. Every period is derived from those values; nothing is stored per period except "submitted on". Ours: two complete weeks, paid the Thursday after they end (period end + 4 days). |

### Time arithmetic

- **Credited time** = segment time + allowance-covered absence time. This is what the hours in hand subtract and what the timesheet reports.
- **Remaining** = day target − credited time. The hero shows this as the hours **in hand**.
- **Overtime** = credited time beyond the target (remaining below zero). The app calls it **extra**.
- **Lost time** = absence minutes not covered by an allowance. Always attributed to a tag ("Untagged" if none).
- **Shortfall** = what is still remaining when the day is closed. Lost time explains shortfall only if you didn't stay late to make it up, so the two are reported separately.
- **Balance** = sum of (credited − target) over a range. Shown for the week, the pay period and all time.

### Daily or weekly targets: both, with the day in front

The hours in hand are **daily**. That is the goal the user described, and "3:12 in hand today" is something you can act on. A weekly-only stock ("27 hours in hand") tells you nothing at 16:00 on a Tuesday.

The **week balance** sits directly under it as one line: `Week 22:15 of 40:00 · 0:20 ahead`. Friday is not special-cased: its target is 4:00 and the four 9-hour days already carry the difference, so a normal week sums to 40:00 with a balance of zero.

One addition makes the two work together: a **"leave even" time**. When the week balance is not zero, the home screen shows a second finish time: `Yours until 18:05 · even for the week at 18:25`. The daily target never moves (a moving target is demoralising and hard to reason about), but the user can see what it takes to pay back Monday's short day. The pay-period balance appears on the timesheet, where it matters.

### Rules for the tricky cases

| Case                                 | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stepping out**                     | One tap stops the clock at that instant. The tag sheet opens afterwards and is optional; tagging can never delay or block the punch. Untagged absences can be tagged later from the day view.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Lunch**                            | One tap. The countdown keeps running for up to the allowance (30 min) with a lunch sub-timer counting down beside it. At 30:00 the main countdown pauses and the overrun becomes lost time tagged Lunch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Short lunch**                      | Coming back after 20 minutes credits 20, and you are working again, so nothing is lost and nothing is gained. The allowance covers absence; it is not a bonus. Skipping lunch therefore earns no extra credit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Allowance used up**                | A second lunch the same day is an ordinary unpaid absence tagged Lunch. The button says so before you tap.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Done for the day vs stepping out** | Two different buttons while working. If you clock in again after "Done" on the same work day, the gap becomes an absence and you are asked to tag it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Leaving with time remaining**      | Before the scheduled end (expected start + target), "Done for today" with time left asks once, optionally, for a tag ("Left early: appointment"); the shortfall is then attributed to that tag in stats. At or after the scheduled end it asks nothing, whatever the setting: the Undo toast says how it went (`Done for today at 18:10 · 0:42 left. Try again tomorrow.`), with a short line scaled to the shortfall (within 5% "Nice work.", 15% "Solid day.", 30% "Try again tomorrow.", beyond that "Better luck tomorrow."), or "Still 0:20 ahead for the week." / "Still even for the week." when the week balance still covers it. The shortfall still counts in the balance and the hours; it just has no reason tag. |
| **Stepped out and never came back**  | An absence still open when the day rolls over is deleted; the day ends at the step-out time and the tag moves to the shortfall.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Overtime**                         | At zero the countdown flips to a count-up prefixed `+` in a different (not red) colour, labelled "extra". Overtime is added to the week balance. One optional notification at zero. No cap.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Forgotten clock-out**              | Never invent an end time silently. A segment still open at day rollover, or longer than the maximum session (14 h), marks the day **needs review**. Next time the app opens it asks "When did you leave on Tuesday?" with one-tap answers: when the countdown hit zero, the scheduled end, the last time the app was open, or a custom time. Until resolved, the day is provisionally counted up to the moment it hit zero (no phantom overtime) and is flagged on the timesheet.                                                                                                                                                                                                                                             |
| **Forgotten clock-in**               | The clock-in button has a "started earlier" option: at the scheduled start, 15 or 30 minutes ago, or a custom time. Backdated punches are marked as edited.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Edits and corrections**            | Every segment and absence is editable (times, tag, note), and a missed day can be added by hand. Overlaps, end-before-start and future times are refused. Edited or hand-entered rows carry a small "edited" mark and keep their original values, because the timesheet feeds an official record. No edit window; a submitted pay period warns before changing.                                                                                                                                                                                                                                                                                                                                                               |
| **Schedule changes**                 | The target is copied onto the work day when it is created, so changing the schedule never rewrites history.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Time zone**                        | Instants are stored in UTC with the IANA zone in force at the punch. Durations come from instants, so daylight-saving changes cannot add or remove an hour. Wall-clock times display in the zone they were punched in. The stored zone follows Tidemark's rule: if the device zone differs, offer to update, never change silently.                                                                                                                                                                                                                                                                                                                                                                                           |
| **Crossing midnight**                | A work day is the local date of its first clock-in. The day rolls over at 04:00 (same as Tidemark), so work until 01:30 belongs to the previous date. Clocking in after 04:00 starts a new day.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Clock skew and offline**           | The device's time is used for the punch; the server records its own receipt time too, refuses future times, and marks a punch as edited if it arrives more than 10 minutes late. Punches carry a client-generated id so a retried request is applied once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Two devices**                      | State lives on the server. The countdown is always computed from stored timestamps, never from a running counter, so a second device or a reloaded tab shows the same number.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Non-working days**                 | Clocking in on a Saturday works; the target is 0:00, so everything is overtime.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Holidays, PTO, sick**              | A day override sets the type and credited hours. A holiday has target 0; PTO credits the full target, so the week balance stays honest. On the timesheet and in every export these days are **blank** (no hours), because that is what the official log wants; the app's own totals still show them as a labelled row.                                                                                                                                                                                                                                                                                                                                                                                                        |

## 3. Screens

Mobile-first, single column, bottom tab bar: **Now · Timesheet · History · Stats**, with Settings behind the avatar. Installable PWA.

### Now (home)

Purpose: clock in and out in one tap and see how many hours you have in hand.

- **The hours in hand**, very large, `H:MM:SS`, with a ring that starts the day full and drains as the hours are spent (reversed from "fills" on 2 Dec 2026; see theming.md 3.9). The spent part stays as a deep-ember track, and a white-hot dot on the leading edge marks the present. Above it the state in words: "On it since 09:02", "At lunch", "On hold · Errand", "Day well spent" (target met) or "Wrapped for today" (target missed). Vocabulary: time left is **in hand**, time past target is **extra**, paused time is **on hold**.
- **Finish line** under it: `Yours until 18:05` (now + remaining, live), plus `even for the week at 18:25` when the balance isn't zero.
- **Week line**: `Week 22:15 of 40:00 · 0:20 ahead`.
- **Action buttons**, thumb-height, changing with state:
  - Not started: **Clock in** (with "started earlier" beneath it).
  - Working: **Lunch** · **Step out** · **Done for today**.
  - At lunch or away: **Back to work** (full width), with the tag chips and note field for the current absence shown beneath it, still editable.
  - Done: the day's summary and a quiet **Back to work**.
- **Today's timeline**: a horizontal bar from first clock-in to now, work in the brand colour, lunch hatched, absences coloured by tag. Tap a block to edit it.
- **Needs-review banner** when an earlier day has an open punch.
- The browser tab title shows the hours in hand (`3:12 in hand · Sandglass`) for desktop use.
- Every action shows an **Undo** toast for 10 seconds; no confirmation dialogs. The Done toast after the scheduled end, with time still left, adds a one-line verdict (see "Leaving with time remaining").

### Step-out sheet

Opens after the clock has already stopped. A row of tag chips (most-used first), a one-line "Why?" field, and **Save**. Dismissing it leaves the absence untagged. "New tag" is inline.

### Timesheet (pay period)

Purpose: make filling in the official time log a copy job.

- Opens on the **current pay period**; previous/next arrows and a period picker. The period's dates, total credited hours, target and balance are in the header.
- **One row per calendar day** in the period, including days off: date, weekday, **decimal hours** (the column the official log asks for, visually dominant), then first in, last out and unpaid break total as secondary detail, and notes (override type, edited mark, needs-review warning). Week subtotals after each week, period total at the bottom.
- Tap a row to expand its segments and absences; tap again to edit.
- **Format controls** (remembered): hours as `8.75` (default, two decimals) or `8:45`; rounding none / 5 / 6 / 15 minutes; 12 or 24-hour clock. Rounding affects display and export only, never stored data.
- **Getting it out**:
  - **Copy hours** (the primary button): the period's decimal hours, one value per line in date order, blank lines for days off and PTO, so it pastes into a column of per-day boxes.
  - **Copy table**: tab-separated with dates, pastes straight into Excel or Google Sheets cells.
  - Tap any single cell to copy that value.
  - **Download CSV** and a **print view** (which is also the PDF route).
- **Mark as submitted**: stamps the period, greys it slightly, and warns on later edits.
- Unresolved days block nothing but are listed at the top: "2 days need a look before you submit."

### History

Purpose: find and fix any past day.

- A month calendar; each day cell shows credited hours and a small bar against target (full, short, over). Pay-period boundaries are marked on the calendar.
- Below it, a reverse-chronological list of days for the visible month with the same mini timeline as Now.
- **Day view**: timeline, list of segments and absences with tags and notes, totals, **Add segment**, **Add absence**, **Set day type** (holiday, PTO, sick, custom target).
- Jump to date; filter the list by tag or by "needs review" / "edited".

### Stats

Purpose: the numbers. Range switcher at the top: **Week · Pay period · Month · Year · All time**, with previous/next. Content is in section 5.

### Tags

List with colour, icon, use count and total lost time. Create, rename, recolour, reorder, archive (archived tags stay in history and stats but leave the chip row). Merge two tags. Lunch is built in and can be renamed but not deleted. Starter set: Lunch, Errand, Appointment, Family, Personal, Other.

### Settings

Grouped as in section 4: Schedule, Pay period, Allowances, Reminders, Display, Account (sign out, export everything as CSV/JSON, delete my data).

### Onboarding (three steps)

1. **Schedule**: the weekday grid prefilled Mon–Thu 9:00, Fri 4:00.
2. **Pay period**: length (14 days), "When did your current period start?" with a date picker, and payday (default: the Thursday after the period ends). This must be asked: a biweekly cycle has two possible phases and guessing wrong makes the timesheet useless. The header shows "Paid Thu 10 Dec" for each period.
3. **Reminders**: turn on notifications (the browser prompt only after this tap), with Tidemark's iOS "add to Home Screen first" copy.

### PWA, install and reminders

A PWA is the right shape: this app is opened for three seconds, several times a day, mostly on a phone.

- Manifest with **app shortcuts** (long-press the icon): Clock in, Lunch, Step out, Done. Each is a deep link that performs the action and shows the Undo toast.
- Service worker caches the shell so it opens instantly, and queues punches made without a connection.
- **Reminders are worth having**, because the two failures that corrupt the data are forgetting to clock in and forgetting to clock out. All are Web Push, each individually switchable:

| Reminder            | When                                                                            | Default |
| ------------------- | ------------------------------------------------------------------------------- | ------- |
| Forgot to clock in? | 15 min after the scheduled start on a working day with no punch and no override | on      |
| Lunch is over       | when the lunch allowance runs out and you haven't come back                     | on      |
| Still out?          | an absence open for 60 min                                                      | off     |
| Day complete        | when the countdown reaches zero                                                 | on      |
| Still clocked in?   | 60 min past zero, then once more at 21:00                                       | on      |
| Timesheet due       | 16:00 on the last working day of the pay period                                 | on      |

Notifications carry action buttons where the platform supports them ("Clock out now", "Still working"). No streak or guilt messages. Quiet hours and "pause until" (for leave) as in Tidemark.

## 4. Settings and defaults

| Setting                                                | Default                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Target hours per weekday                               | Mon–Thu 9:00, Fri 4:00, Sat–Sun 0:00                                           |
| Expected start per weekday                             | 09:00                                                                          |
| Week starts on                                         | Monday                                                                         |
| Time zone                                              | detected; prompt on change                                                     |
| Day rollover                                           | 04:00                                                                          |
| Maximum session before "needs review"                  | 14 h                                                                           |
| Pay period length                                      | 14 days (also: 7 days, semi-monthly, calendar month)                           |
| Pay period anchor                                      | asked at onboarding (ours: Mon 23 Nov 2026 – Sun 6 Dec 2026 is a period)       |
| Payday                                                 | period end + 4 days (the following Thursday)                                   |
| Lunch allowance                                        | 30 min, 1 use per day, Mon–Thu; one continuous break, not splittable           |
| Allowance applies on short days                        | no (no lunch on Friday; the Lunch button is hidden and stepping out is unpaid) |
| Additional allowances                                  | none (can add, for example "Coffee, 10 min, 2 per day")                        |
| Ask for a reason when leaving before the scheduled end | on                                                                             |
| Hours format                                           | decimal, 2 places (`8.75`); the countdown itself stays `H:MM:SS`               |
| Clock format                                           | 24-hour                                                                        |
| Timesheet rounding                                     | none                                                                           |
| Countdown shows seconds                                | on                                                                             |
| Show "even for the week" time                          | on                                                                             |
| Reminders                                              | per the table in section 3                                                     |
| Quiet hours                                            | 21:30–07:00                                                                    |
| Pause reminders until                                  | off                                                                            |
| Theme                                                  | follow system                                                                  |

## 5. Stats catalogue

Each range shows the same blocks, so the page reads the same at every zoom level.

**Headline tiles**

- **Credited hours vs target** and the **balance** for the range. The core answer.
- **Lost time** total and as a share of target. The second answer.
- **Overtime** total. Shows whether the balance is being held up by long days.
- **Days on target** (n of m working days at zero or better). A plain hit rate, with no streak counter.

**Charts**

- **Hours per day** (bar per day with a target tick; overtime drawn above the tick, shortfall as an empty gap). Shows at a glance which days fell short and which made up for them. In Year and All time this becomes one bar per week.
- **Running balance** (line over the range). Shows whether you drift behind through the week and recover on Thursday, or the reverse.
- **Lost time by tag** (ranked horizontal bars with hours, count and average length). The breakdown the user asked for; the count matters because "12 errands at 10 minutes" and "one 2-hour appointment" are different problems.
- **Lost time by tag over time** (stacked bars per week or month). Shows whether a tag is a habit or a one-off.
- **Day shape** (one thin timeline per day, stacked, aligned to clock time). Shows start times, lunch times and when absences cluster, without any arithmetic.
- **Start and finish times** (dot per day plus the average, against the expected start). Late starts are the main unlabelled source of late finishes.
- **By weekday** (average credited, lost and overtime for Mon…Fri). Shows whether the four long days really cover Friday.
- **Lunch** (average length, share of days taken, number and total of overruns). The allowance is the one place where time is lost by default.
- **Month heat calendar** (cell colour = day's balance). All time view only; the long-range pattern.

**Records (All time)**: longest day, longest unbroken stretch, earliest start, total hours logged, lifetime balance.

## 6. Framework and platform

### Use the Tidemark stack: React 19 + react-router + TanStack Query, Hono, Drizzle, D1

Start `apps/sandglass` as a sibling of `apps/tidemark`. The reasons are specific to this repo:

- **Most of the hard, boring parts already exist in React here.** Tidemark has the sign-in pages against `@workspace/accounts`, the `RequireAuth` shell, the Web Awesome setup and JSX typings, the service worker, Web Push subscription and VAPID sending, the cron-driven nudge sender, the time-zone banner, the 04:00 day-boundary date helpers, offline local drafts with idempotent sync, and the Playwright harness. Sandglass needs every one of them. In any other framework each is a rewrite.
- **One toolchain.** Shared `tsconfig.base.json`, TS 7, Biome, vitest in workerd, the same CI job shape. Planning Poker shows the cost of the alternative: its own TypeScript version and a paragraph in the README explaining why it's different.
- **The app is small and entirely behind sign-in**, so the things other frameworks are best at don't apply.

The alternatives, briefly:

- **Astro**: built for content sites with islands of interactivity. Every Sandglass screen is authenticated and interactive, so it would be one large island with extra routing around it.
- **Qwik**: resumability fixes slow first loads of large public pages. A cached PWA shell already opens instantly, and Qwik has the thinnest ecosystem and no Web Awesome wrappers.
- **Angular**: already the odd one out here, on a separate TypeScript. Nothing in this app needs it.
- **Svelte/SvelteKit or Vue**: the only real contenders. Svelte in particular would give a smaller bundle and a pleasant ticking-countdown component. That gain is a few kilobytes on an app that is cached after first load, bought with a third UI stack and no reuse of Tidemark's auth, push and offline code. Not worth it.

A ticking countdown is not a reason to leave React: one small component re-renders each second and computes from stored timestamps.

Worth doing at the same time: lift Tidemark's push and date helpers into shared packages (`packages/push`, `packages/dates`) rather than copying them, since this is the second consumer.

### Cloudflare primitives

| Primitive                      | Use                                                                                    | Why                                                                                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Worker + static assets**     | Hono API under `/api/*`, SPA fallback for everything else                              | Same as Tidemark.                                                                                                                   |
| **D1 `sandglass`**             | All product data, scoped by user id                                                    | Small relational data with range queries and sums; per-user volume is a few rows a day.                                             |
| **D1 `ACCOUNTS_DB` binding**   | Shared identity via `@workspace/accounts`                                              | The repo convention.                                                                                                                |
| **Cron trigger, every minute** | Find reminders that are due (an indexed "next reminder at" per user) and send Web Push | Tidemark's pattern at a finer interval, because "lunch is over" five minutes late is annoying. A no-op run costs one indexed query. |
| **Rate limiter binding**       | Sign-in throttling in the shared namespace                                             | The repo convention.                                                                                                                |
| **Secrets**                    | `BETTER_AUTH_SECRET`, `VAPID_PRIVATE_JWK` via `scripts/ensure-secrets.ts`              | The repo convention.                                                                                                                |

Not needed: **Durable Objects** (one user, no live collaboration; per-user alarms would give second-exact reminders, which nobody needs, in exchange for a second place where state lives), **KV** (nothing to cache that D1 doesn't already hold), **Queues**, **R2**.

## 7. Scope

**MVP**

- Sign in, onboarding (schedule, pay period, reminders).
- Now: clock in, lunch, step out, back, done; countdown with overtime; finish time; week line; undo; started-earlier.
- Tags with step-out sheet and notes; one lunch allowance.
- Edit and hand-add segments and absences; needs-review flow for forgotten clock-outs.
- Day overrides (holiday, PTO, sick, custom target). Without these the first public holiday breaks the week balance.
- Timesheet for any pay period with copy table, copy hours column, CSV, format and rounding controls.
- History calendar and day view.
- Stats: headline tiles, hours per day, lost time by tag, for week / pay period / month / all time.
- PWA install, app shortcuts, offline punch queue.
- Reminders: forgot to clock in, still clocked in, lunch is over.

**Later**

- The remaining charts (running balance, day shape, start/finish, by weekday, lunch, heat calendar, records).
- Timesheet due and day-complete reminders; notification action buttons.
- Mark period as submitted; print view.
- Multiple allowances; split lunch.
- Tag merge; full data export.
- Holiday calendar import; recurring overrides.
- Custom export templates matching the official form's exact column order.
- Deep links for iOS Shortcuts or an NFC tag at the desk ("tap phone to clock in").
- Optional link to Tidemark (show the day's hours beside the evening reflection).

## 8. Answered

1. **Official time log**: total hours per day only, as a decimal. The timesheet leads with that column and "Copy hours" is the primary action.
2. **Friday lunch**: none. The lunch allowance is Mon–Thu only.
3. **Lunch**: one continuous break, not splittable. Coming back ends it; a second break is ordinary stepping out.
4. **PTO and holidays**: left blank on the official log. Overrides still credit hours internally for the week balance but export as blank.
5. **Pay period**: two complete weeks, paid on the Thursday after they end. Payday Thu 26 Nov 2026 covered Mon 9 – Sun 22 Nov; the current period is Mon 23 Nov – Sun 6 Dec, paid Thu 10 Dec. The week boundary only matters for weekend work, and is a setting (week starts Monday by default; switch to Sunday if the payroll week runs Sun–Sat).
