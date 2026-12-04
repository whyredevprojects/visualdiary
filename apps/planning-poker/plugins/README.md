# Voting types for Planning Poker

Each folder here adds one voting type to Planning Poker. A voting type is a single JSON file,
`<id>/kind.json`, that says what people choose between, how the choices are shown, and how the
result is summed up. There is no code in a voting type: the app reads the file and draws the
ballot, the results and the history itself.

## Try it in your own team first

You don't need a pull request to use a voting type in your own teams. In Planning Poker, open
the account menu, then **My voting types**, then **New voting type**. Paste the JSON: the editor
runs the same check as below and shows a preview. Save it and turn it on for the teams where
you're the owner or an admin; their rooms offer it straight away, and your later edits reach
them from the next round. Open a pull request here when the voting type should be available to
every team (**Copy JSON** in My voting types gives the file).

## What goes in a `kind.json`

**Everything a `kind.json` may contain is described in
[`../kind-skill/SKILL.md`](../kind-skill/SKILL.md)**: every field, the limits, worked examples,
and what a voting type can't do. It is written so you can hand it to an AI assistant as it is
("read this, then give me the JSON for …"), also to one that can't see this repository.

## The rules

A pull request that follows these rules can be merged by its author once the checks pass.
Anything else waits for the repository owner's review.

1. Change files in this folder only: `apps/planning-poker/plugins/`.
2. The folder holds this `README.md` and one folder per voting type. Each of those holds exactly
   one file, `kind.json`. No other files, no subfolders, no symlinks.
3. The folder's name is the voting type's `id`: 2 to 32 characters, lowercase letters, digits
   and dashes, starting with a letter (`triage`, `smaller-than-5`). `points` and `confidence` are
   the built-in voting types; their ids are taken. Names starting with `custom-` are taken too:
   the app gives that prefix to voting types people save in My voting types.
4. `kind.json` must pass the check below.

Two things to keep stable once a voting type is in use, because rooms and their history refer to
them:

- **The `id`.** Renaming the folder makes it a different voting type.
- **Option `value`s.** A value is what gets stored as someone's vote. Change a `label` whenever
  you like, but never reuse a `value` for a different meaning.

## Check your work

From the repository root, with Node 22.18 or newer. Nothing needs to be installed:

```bash
node apps/planning-poker/scripts/check-plugins.ts
```

It prints `Plugin kinds: 5 OK (…)`, or one line per problem, for example:

```
✗ plugins/triage/kind.json: options[1].label must be 1 to 40 characters, no outer spaces
✗ plugins/triage/kind.json: the kind has an unknown key "colour"
```

The same check runs on every pull request (the `plugins` check).

## Try it

This needs `pnpm install` at the repository root once.

```bash
pnpm --filter planning-poker dev      # then open http://localhost:4200
```

Open a quick room, press **Labs** above the story name, and pick your voting type. To see how it
behaves with several people, open the same room in a second browser window.

The tests that play a round of every voting type in this folder:

```bash
pnpm --filter planning-poker run test:app --watch=false --include src/app/kinds/contract.spec.ts
pnpm --filter planning-poker run e2e   # in a real browser (needs Playwright's Chromium)
```

## Where a voting type shows up

In a quick room, voting types from this folder are **Labs** voting types: the room sees them only
after someone in it presses **Labs**, and each one carries a "Labs" tag. In a team room they are
built-in voting types, on by default; the team's owner and admins can turn each one off for
their team. The owner can promote one to always be on offer in quick rooms, or switch one off
everywhere, in the app's own code (`src/app/shared/kind-room.ts`); neither can be done from this
folder.

## When an idea doesn't fit

A voting type is one answer per person per round, picked from a list. It can't bring its own
code, HTML, styles or images, and it can't change the room around the ballot. If what you have
in mind needs more, don't work around it here: open an issue for the owner describing the voting
type. New abilities are added to the app once and then become available to every voting type in
this folder.

## The voting types in this folder

| Folder               | What it shows                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `planning-poker-100` | A deck with a "?" card and an optional ticket link; average and confetti.                                             |
| `smaller-than-5`     | Options with weights and a default answer.                                                                            |
| `triage`             | Icons, answers visible as they are given, the most chosen option as the result.                                       |
| `poll`               | A question and options typed in by the room, results per option, an optional anonymous round.                         |
| `smaller-or-poker`   | Two stages: a first question that closes by itself and isn't recorded, then `smaller-than-5` or `planning-poker-100`. |
