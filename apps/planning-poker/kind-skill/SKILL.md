---

name: voting-kind
description: Writes the kind.json for a Planning Poker voting type. Use when someone describes a new voting type, voting kind, estimation game or poll idea for Planning Poker and wants the JSON for it ("give me the JSON for idea X"), or wants an existing kind.json changed, checked or explained.
---

# Planning Poker voting types (schema 1)

A voting type (a "kind") is one JSON file. Planning Poker draws the ballot, the results and the
history from that file; a kind has no code of its own. This page is the whole contract. You
don't need the repository to write a kind.

## Your job

1. Turn the idea into **one** `kind.json`. Ask a question only when two readings would give
   different files and neither is the obvious default. Otherwise decide, and say what you assumed
   in a line or two.
2. Use only the keys and values on this page. The check refuses everything else, so never invent
   a field. If the idea needs something listed under [What a kind can't do](#what-a-kind-cant-do),
   say so plainly: give the closest kind that does work, say what it leaves out, and name the
   missing part as a **core change request** for the app's owner.
3. Answer with:
   - the path: `apps/planning-poker/plugins/<id>/kind.json`;
   - the complete file in one `json` block;
   - how to check and try it (next section), in two or three lines.

   An idea with stages needs one file per stage that doesn't exist yet. Every other idea is
   exactly one file.

### Check, try, merge

- **Check**, from the repository root (Node 22.18 or newer, nothing to install):
  `node apps/planning-poker/scripts/check-plugins.ts`. It prints `Plugin kinds: N OK (…)` or one
  line per problem. The same check runs on every pull request.
- **Try**: `pnpm install` once, then `pnpm --filter planning-poker dev`. Open
  http://localhost:4200, open a room, press **Labs** and pick the voting type. New voting types
  only show in rooms that turned Labs on.
- **Merge**: a pull request that changes nothing but `kind.json` files under
  `apps/planning-poker/plugins/` (and that folder's `README.md`) can be merged by its author once
  the checks pass. If it touches any other file it waits for the owner's review, so put nothing
  else in it.

## The file

- One folder per kind, holding only `kind.json`. The folder's name is the kind's `id`.
- `id` matches `^[a-z][a-z0-9-]{1,31}$`. `points` and `confidence` are taken.
- UTF-8 JSON. The file's size and the number of kinds are capped: see [Limits](#limits).
- Once a kind is in use, never change its `id` and never give an option `value` a new meaning.
  Titles, labels, icons and prompts may change freely.

## Fields

A key that isn't listed is an error, at every level. "Text" is a string with no space at its
start or end; how long it may be is under [Limits](#limits).

### The kind

| Key             |          | Value                                                                                                                                                                                                                                |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `schema`        | required | `1`                                                                                                                                                                                                                                  |
| `id`            | required | The folder's name.                                                                                                                                                                                                                   |
| `title`         | required | Text. The name on the picker and in the history.                                                                                                                                                                                     |
| `prompt`        | required | Text, may be `""`. Shown above the ballot. `{key}` is replaced by what the room typed into the `text` setting `key`.                                                                                                                 |
| `options`       | required | What people choose between: a list of [options](#an-option), or `{ "fromSetting": "<key>" }` to use what the room typed into the `list` setting `key`.                                                                               |
| `ballot`        | required | `"cards"`: a deck, for labels of a few characters. `"radios"`: a list, for anything longer.                                                                                                                                          |
| `visibility`    | required | `"hidden"`: answers show when the round is revealed. `"live"`: each answer shows next to its voter's name as soon as it is given.                                                                                                    |
| `results`       | required | An object: see [results](#results).                                                                                                                                                                                                  |
| `settings`      | optional | A list of [settings](#a-setting): what the room fills in for a round. Default: none.                                                                                                                                                 |
| `reclickClears` | optional | `true`: choosing your chosen card again takes the answer back. Cards only. Default: `false`.                                                                                                                                         |
| `defaultValue`  | optional | The `value` of one of the listed options. When the round is revealed, everyone present who hasn't answered counts as this. Not with `fromSetting`. Default: they don't count.                                                        |
| `anonymous`     | optional | `{ "whenSetting": "<key>" }`, naming a `checkbox` setting. While it is ticked nobody is shown who chose what: not in the results and not in the history, which keep only the counts. Needs `"visibility": "hidden"`. Default: never. |
| `closeWhen`     | optional | `"all-answered"`: the round closes by itself once everyone present has answered. Default: someone presses Reveal.                                                                                                                    |
| `record`        | optional | `false`: the round isn't saved to the history. Default: it is.                                                                                                                                                                       |
| `next`          | optional | A list of [rules](#a-next-rule) for what to play after the round closed by itself. Needs `closeWhen`. Default: none.                                                                                                                 |

### An option

A listed kind has at least 2 options.

| Key      |          | Value                                                                                            |
| -------- | -------- | ------------------------------------------------------------------------------------------------ |
| `value`  | required | Text, unique in the kind. The stored answer; nobody sees it. Short and stable: `"fits"`, `"5"`.  |
| `label`  | required | Text. What people see.                                                                           |
| `icon`   | optional | One emoji, shown before the label.                                                               |
| `weight` | optional | A number: what the option is worth in an average. Leave it out for "?", "not sure" and the like. |

### Results

| Key         |          | Value                                                                                                                                                                                                                                                                                 |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout`    | required | `"per-person"`: each answer next to its voter. `"per-option"`: that, plus a row per option with its count and its voters.                                                                                                                                                             |
| `stat`      | required | The result line. `"mean"`: the average of the chosen options' `weight`, as `Avg: 5.3`; options without a weight are skipped, and at least one listed option must have one. `"mode"`: the most chosen option, as `🟢 Fits (3 of 5)` or `Tie: A, B (2 each)`. `"none"`: only `5 votes`. |
| `celebrate` | optional | `"unanimous"`: confetti when at least two people answered and all agree. In a kind with weights, answers without a weight are ignored for this. Default: no confetti.                                                                                                                 |

### A setting

Settings are a small form above the ballot. Anyone in the room can fill it in until the round is
revealed; New Round empties it.

| Key           |                       | Value                                                                                                            |
| ------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `key`         | required              | A camelCase name matching `^[a-z][a-zA-Z0-9]{0,23}$`, unique in the kind.                                        |
| `label`       | required              | Text.                                                                                                            |
| `type`        | required              | `"text"`, `"url"`, `"list"` or `"checkbox"`.                                                                     |
| `optional`    | `text`, `url`         | `true`: may stay empty. Default: nobody can answer until it is filled in.                                        |
| `placeholder` | `text`, `url`         | Text shown in the empty field.                                                                                   |
| `min`, `max`  | `list`, both required | Whole numbers, 1 ≤ `min` ≤ `max` ≤ the `options` limit. Nobody can answer until `min` different items are typed. |

- `text`: use it in the prompt as `{key}`. The first one also names the round in the history
  when the room gave no story name.
- `url`: a link to a ticket (http or https), saved with the round and shown in the history.
- `list`: short texts, one per line of the form. Use it as `options.fromSetting`. Typed options
  have no icon and no weight, so the `stat` is `"mode"` or `"none"`. If an option is edited or
  removed during the round, answers for it stop counting.
- `checkbox`: use it as `anonymous.whenSetting`. It has no other effect.

### A `next` rule

| Key    |          | Value                                                                                                                                                                                             |
| ------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind` | required | The `id` of another kind in the plugins folder. Not `points` or `confidence`.                                                                                                                     |
| `when` | optional | `{ "all": "<value>" }`: everyone answered that. `{ "any": "<value>" }`: at least one person did. `<value>` is the `value` of one of this kind's listed options. Default: the rule always matches. |

The rules are tried in order when the round closes by itself, and the first that matches decides.
The room then plays that kind as the next stage: the answers are cleared, and its prompt, options
and results take over. The voting type that was picked stays picked, and New Round starts again
at the first stage. If no rule matches, the round is revealed as usual. A chain may not loop.

### Limits

| Limit      | Value | What it caps                                                                     |
| ---------- | ----- | -------------------------------------------------------------------------------- |
| `title`    | 40    | Characters in `title`.                                                           |
| `prompt`   | 120   | Characters in `prompt`.                                                          |
| `options`  | 24    | Options in a kind, listed or typed.                                              |
| `value`    | 40    | Characters in an option's `value`, and in an option typed into a `list` setting. |
| `label`    | 40    | Characters in any `label` or `placeholder`.                                      |
| `icon`     | 8     | Characters in `icon`: room for one emoji.                                        |
| `settings` | 6     | Settings in a kind.                                                              |
| `text`     | 200   | Characters the room can type into a `text` or `url` setting.                     |
| `rules`    | 4     | Rules in `next`.                                                                 |
| `depth`    | 3     | Kinds in a chain of `next` rules, the first stage included.                      |
| `bytes`    | 4096  | Size of a `kind.json`.                                                           |
| `kinds`    | 24    | Kinds in the plugins folder.                                                     |

## How a round goes

- Everyone picks one option, and can change it until the round closes. Observers don't answer
  and aren't waited for.
- The round closes when someone presses Reveal, or by itself with `closeWhen`. Then the answers
  and the result line show, and the round is saved to the history unless `record` is `false`.
- New Round clears the answers and the settings.
- The room around the ballot is the same for every kind: header, story name, participants, the
  room's timer, Reveal and New Round.

## From idea to fields

| The idea says…                                    | Write                                                           |
| ------------------------------------------------- | --------------------------------------------------------------- |
| Estimate with numbers, show the average           | Options with a `weight`; `"stat": "mean"`                       |
| A "?" or "not sure" that stays out of the average | An option without `weight`                                      |
| Show the most popular answer                      | `"stat": "mode"`                                                |
| A deck of cards                                   | `"ballot": "cards"`, usually with `"reclickClears": true`       |
| Longer answers, or answers with an emoji          | `"ballot": "radios"`; `icon` on the options                     |
| Answers stay secret until the reveal              | `"visibility": "hidden"`                                        |
| Everyone sees the answers as they come in         | `"visibility": "live"`                                          |
| Saying nothing counts as X                        | `"defaultValue": "<X's value>"`                                 |
| The host types the question                       | A `text` setting; `"prompt": "{key}"`                           |
| The host types the options                        | A `list` setting; `"options": { "fromSetting": "<key>" }`       |
| A link to the ticket                              | A `url` setting with `"optional": true`                         |
| An anonymous vote, as a choice per round          | A `checkbox` setting; `"anonymous": { "whenSetting": "<key>" }` |
| Counts per option                                 | `"layout": "per-option"`                                        |
| Confetti when everyone agrees                     | `"celebrate": "unanimous"`                                      |
| It ends by itself once everyone has answered      | `"closeWhen": "all-answered"`                                   |
| A warm-up question that isn't kept                | `"record": false`                                               |
| A first question decides which vote follows       | `"closeWhen": "all-answered"` and `next`, one kind per stage    |
| A scale from 1 to 5 (or 1 to 10)                  | One option per step, each with a `weight`                       |

## What a kind can't do

Schema 1 is one answer per person, picked from a list. It has no way to express:

- **More than one answer per person**: multi-select, ranking, spreading dots or points.
- **Answers that aren't a pick from a list**: free text, a typed number, a slider.
- **Its own look or code**: images, colours, layouts, HTML, CSS, scripts, links in options.
- **Time**: a deadline, closing after N seconds, a countdown of its own. (The room has a timer
  people start by hand; a kind can't set it or react to it.)
- **Other rules for closing or counting**: a quorum or majority, a median or any other formula,
  votes that weigh more for some people, results only some people see.
- **Roles**: a host with special rights, settings only one person may edit, a vote for some
  people only.
- **More than one question in a round**, or a next stage that uses the answers of the one before.
  `next` only chooses which kind follows.
- **Anything outside the round**: reading or writing tickets, calling other systems, changing
  the room's own texts and buttons.

When an idea needs one of these, don't bend a field to fake it. Write the closest kind that is
honest about what it does (a slider becomes a handful of options; a ranking becomes a vote for the
single favourite), say what was lost, and describe the missing ability in one or two sentences as
a core change request. The owner adds abilities to the app; once added, every kind can use them.

## Examples

Each of these is a complete, valid `kind.json`.

**Fixed options with icons, answers visible as they come in, a default answer**
(`apps/planning-poker/plugins/triage/kind.json`):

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

**The room types the question and the options; counts per option; anonymous if the room wants**
(`apps/planning-poker/plugins/poll/kind.json`):

```json
{
  "schema": 1,
  "id": "poll",
  "title": "Poll",
  "prompt": "{question}",
  "settings": [
    { "key": "question", "label": "Question", "type": "text" },
    { "key": "options", "label": "Option", "type": "list", "min": 2, "max": 10 },
    { "key": "anonymous", "label": "Anonymous", "type": "checkbox" }
  ],
  "options": { "fromSetting": "options" },
  "ballot": "radios",
  "visibility": "hidden",
  "anonymous": { "whenSetting": "anonymous" },
  "results": { "layout": "per-option", "stat": "mode" }
}
```

**Two stages: a first question that closes by itself, isn't saved, and decides what follows**
(`apps/planning-poker/plugins/smaller-or-poker/kind.json`; `smaller-than-5` and
`planning-poker-100` are two more kinds in the folder, the second is the last example):

```json
{
  "schema": 1,
  "id": "smaller-or-poker",
  "title": "Smaller / Planning Combo",
  "prompt": "Is it smaller than a 5?",
  "options": [{ "value": "unsure", "label": "Not sure" }, { "value": "lt5", "label": "<5" }],
  "ballot": "radios",
  "visibility": "hidden",
  "results": { "layout": "per-person", "stat": "none" },
  "closeWhen": "all-answered",
  "record": false,
  "next": [{ "when": { "all": "lt5" }, "kind": "smaller-than-5" }, { "kind": "planning-poker-100" }]
}
```

**A deck with weights: the average, a "?" that stays out of it, confetti on agreement, an
optional ticket link** (`apps/planning-poker/plugins/planning-poker-100/kind.json`):

```json
{
  "schema": 1,
  "id": "planning-poker-100",
  "title": "Planning Poker",
  "prompt": "",
  "settings": [
    {
      "key": "ticket",
      "label": "Ticket URL",
      "type": "url",
      "optional": true,
      "placeholder": "https://…"
    }
  ],
  "options": [
    { "value": "?", "label": "?" },
    { "value": "1", "label": "1", "weight": 1 },
    { "value": "2", "label": "2", "weight": 2 },
    { "value": "3", "label": "3", "weight": 3 },
    { "value": "5", "label": "5", "weight": 5 },
    { "value": "8", "label": "8", "weight": 8 },
    { "value": "13", "label": "13", "weight": 13 },
    { "value": "21", "label": "21", "weight": 21 },
    { "value": "34", "label": "34", "weight": 34 },
    { "value": "55", "label": "55", "weight": 55 },
    { "value": "100", "label": "100", "weight": 100 }
  ],
  "ballot": "cards",
  "reclickClears": true,
  "visibility": "hidden",
  "results": { "layout": "per-person", "stat": "mean", "celebrate": "unanimous" }
}
```
