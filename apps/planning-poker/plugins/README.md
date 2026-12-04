# Voting types for Planning Poker

Each folder here adds one voting type to Planning Poker. A voting type is a single JSON file,
`<id>/kind.json`, that says what people choose between, how the choices are shown, and how the
result is summed up. There is no code in a voting type: the app reads the file and draws the
ballot, the results and the history itself.

This page is written for the person (or coding agent) adding or changing a voting type.

## The rules

A pull request that follows these rules can be merged without a review once the checks pass.
Anything else needs the repository owner.

1. Change files in this folder only: `apps/planning-poker/plugins/`.
2. The folder holds this `README.md` and one folder per voting type. Each of those holds exactly
   one file, `kind.json`. No other files, no subfolders, no symlinks.
3. The folder's name is the voting type's `id`: 2 to 32 characters, lowercase letters, digits
   and dashes, starting with a letter (`triage`, `smaller-than-5`).
4. `kind.json` is UTF-8 JSON of at most 4096 bytes, and must pass the check below. At most 24
   voting types.
5. `points` and `confidence` are the built-in voting types. Their ids are taken.

Two things to keep stable once a voting type is in use, because rooms and their history refer to
them:

- **The `id`.** Renaming the folder makes it a different voting type.
- **Option `value`s.** A value is what gets stored as someone's vote. Change a `label` whenever
  you like, but never reuse a `value` for a different meaning.

## Check your work

From the repository root, with Node 22.18 or newer. Nothing needs to be installed:

```bash
node apps/planning-poker/scripts/check-plugins.ts --check
```

It prints `Plugin kinds: 5 OK (…)`, or one line per problem, for example:

```
✗ plugins/triage/kind.json: options[1].label must be 1 to 40 characters, no outer spaces
✗ plugins/triage/kind.json: the kind has an unknown key "colour"
```

The same command runs on every pull request (the `plugins` check).

To try a voting type in the app (this needs `pnpm install` at the repository root first):

```bash
pnpm --filter planning-poker dev      # then open http://localhost:4200
```

Open a room, press **Labs** above the story name, and pick your voting type. To see how it
behaves with several people, open the same room in a second browser window.

To run the tests that play a round of every voting type in this folder:

```bash
pnpm --filter planning-poker run test:app --watch=false --include src/app/kinds/contract.spec.ts
pnpm --filter planning-poker run e2e   # in a real browser (needs Playwright's Chromium)
```

## Where a voting type shows up

Voting types from this folder are **Labs** voting types. A room sees them only after someone in
it presses **Labs**, and each one carries a "Labs" tag. The owner can promote one to always be
on offer, or switch one off, in the app's own code (`src/app/shared/kind-room.ts`); neither can
be done from this folder.

## A complete example

`triage/kind.json`:

```json
{
  "schema": 1,
  "id": "triage",
  "title": "Triage refinement",
  "prompt": "Does it fit?",
  "options": [
    { "value": "fits", "label": "Fits", "icon": "🟢" },
    { "value": "probably", "label": "Probably", "icon": "🟡" },
    { "value": "no", "label": "Doesn't fit", "icon": "🔴" },
    { "value": "question", "label": "Question", "icon": "❓" }
  ],
  "ballot": "radios",
  "defaultValue": "probably",
  "visibility": "live",
  "results": { "layout": "per-person", "stat": "mode" }
}
```

Everyone picks one of four answers, the answers show next to each name as they are given, and
whoever hasn't answered when the round is revealed counts as "Probably". The result line reads
`🟢 Fits (3 of 5)`.

## Every field

A key that isn't listed here is an error, at every level. "Text" means no leading or trailing
spaces.

### Required

| Key          | Value                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| `schema`     | `1`                                                                                                   |
| `id`         | The folder's name (rule 3).                                                                           |
| `title`      | Text, 1 to 40 characters. The name on the button and in the history.                                  |
| `prompt`     | Text, up to 120 characters, shown above the ballot. May be `""`. See [placeholders](#the-prompt).     |
| `options`    | What people choose between: a list of 2 to 24 [options](#options), or `{ "fromSetting": "<key>" }`.    |
| `ballot`     | `"cards"` (a deck; for labels of a few characters) or `"radios"` (a list; for anything longer).       |
| `visibility` | `"hidden"`: votes show when the round is revealed. `"live"`: they show as they are given.             |
| `results`    | How the round is summed up: see [results](#results).                                                  |

### Optional

| Key             | Value                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `settings`      | 1 to 6 [fields](#settings) the room fills in for a round (a question, a ticket link, the options of a poll).                           |
| `reclickClears` | `true`: choosing your chosen card again takes the vote back. Cards only.                                                               |
| `defaultValue`  | An option's `value`. Counted, when the round is revealed, for everyone present who hasn't chosen. Needs a fixed list of options.       |
| `anonymous`     | `{ "whenSetting": "<key>" }`, naming a `checkbox` setting. While it is ticked, nobody sees who chose what. Needs `"visibility": "hidden"`. |
| `closeWhen`     | `"all-answered"`: the round closes by itself once everyone present has chosen. Left out: someone presses Reveal.                       |
| `record`        | `false`: the round is not added to the voting history.                                                                                 |
| `next`          | What to play after the round closed by itself: see [stages](#stages).                                                                  |

### Options

```json
{ "value": "lt5", "label": "<5", "icon": "🙂", "weight": 3 }
```

| Key      | Value                                                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------------- |
| `value`  | Text, 1 to 40 characters, unique in the file. What is stored; people never see it.                          |
| `label`  | Text, 1 to 40 characters. What people see.                                                                  |
| `icon`   | Optional. One emoji, shown before the label.                                                                |
| `weight` | Optional. A number: what the option counts as in an average. Leave it out for "?", "not sure" and the like. |

### Results

```json
"results": { "layout": "per-person", "stat": "mean", "celebrate": "unanimous" }
```

| Key         | Value                                                                                                                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout`    | `"per-person"`: each person's answer next to their name. `"per-option"`: also a row per option with its count and voters.                                                                                                          |
| `stat`      | `"mean"`: the average of the chosen options' weights, `Avg: 5.3` (options without a weight are left out; at least one option needs a weight). `"mode"`: the most chosen option, `🟢 Fits (3 of 5)` or a tie. `"none"`: `5 votes`. |
| `celebrate` | Optional. `"unanimous"`: confetti when at least two people voted and all agree. With weights, options without one don't count either way.                                                                                          |

### Settings

Fields the room fills in above the ballot. Anyone in the room can edit them until the round is
revealed; New Round clears them.

```json
"settings": [
  { "key": "question", "label": "Question", "type": "text" },
  { "key": "ticket", "label": "Ticket URL", "type": "url", "optional": true, "placeholder": "https://…" },
  { "key": "options", "label": "Option", "type": "list", "min": 2, "max": 10 },
  { "key": "anonymous", "label": "Anonymous", "type": "checkbox" }
]
```

| Key           | Value                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `key`         | A short camelCase name, unique in the file (`question`, `ticketUrl`).                                        |
| `label`       | Text, 1 to 40 characters.                                                                                    |
| `type`        | `"text"`, `"url"`, `"list"` or `"checkbox"`.                                                                 |
| `optional`    | `text` and `url` only. Without `true`, nobody can vote until the field is filled in.                         |
| `placeholder` | `text` and `url` only. Text, 1 to 40 characters.                                                             |
| `min`, `max`  | `list` only, both required. Whole numbers, 1 ≤ `min` ≤ `max` ≤ 24. Voting starts once `min` items are filled in. |

What the app does with them:

- A `list` is a column of short text inputs. With `"options": { "fromSetting": "<key>" }` the
  people in the room type the options themselves. If an option is edited or removed during the
  round, votes for it stop counting.
- A `url` holds a link to a ticket. It is saved with the round and shown as a link in the history
  (http and https links only).
- The first `text` setting names the round in the history when the story name is empty.
- A `checkbox` does nothing by itself. Name it in `anonymous.whenSetting` to let the room choose
  an anonymous round.

### The prompt

`{key}` in the prompt stands for what the room typed into the `text` setting `key`:

```json
"prompt": "{question}"
```

### Stages

A voting type that closes by itself can hand over to another voting type from this folder. The
rules are tried in order and the first that matches decides:

```json
"closeWhen": "all-answered",
"record": false,
"next": [
  { "when": { "all": "lt5" }, "kind": "smaller-than-5" },
  { "kind": "planning-poker-100" }
]
```

- `when` is `{ "all": "<value>" }` (everyone chose it), `{ "any": "<value>" }` (at least one
  person did), or left out (always).
- `kind` is the `id` of another folder here. Built-in voting types can't be named.
- 1 to 4 rules, and only together with `"closeWhen": "all-answered"`. If no rule matches, the
  round is revealed as usual.
- A chain may be at most three voting types long, and may not loop.

The room stays on the voting type that was picked; the next stage shows its own prompt, options
and results. New Round starts again at the first stage.

## What a voting type can't do

One answer per person per round, picked from a list. A voting type can't bring its own code,
HTML, styles, images or links, can't change the room around the ballot (the header, the
participants, the timer, the action bar), and can't read or write anything outside its round.

If what you have in mind doesn't fit, don't work around it here: open an issue for the owner
describing the voting type. New abilities are added to the app once and then become available to
every voting type in this folder.

## The voting types in this folder

| Folder               | What it shows                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `planning-poker-100` | A deck with a "?" card and an optional ticket link; average and confetti.                                             |
| `smaller-than-5`     | Options with weights and a default answer.                                                                            |
| `triage`             | Icons, answers visible as they are given, the most chosen option as the result.                                       |
| `poll`               | A question and options typed in by the room, results per option, an optional anonymous round.                         |
| `smaller-or-poker`   | Two stages: a first question that closes by itself and isn't recorded, then `smaller-than-5` or `planning-poker-100`. |
