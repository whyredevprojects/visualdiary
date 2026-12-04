# Planning Poker — custom voting types and team admins (UX spec, v1)

Status: design, ready to build. Scope: `apps/planning-poker`. Builds on voting kinds (`src/app/shared/kind.ts`, schema 1) and team rooms (`rooms-ux.md`). Quick code rooms don't change. `apps/planning-poker/CLAUDE.md` predates voting kinds; section 12 brings it up to date.

Two features. Team admins (section 3) are specified first because custom voting types use the role.

## 1. Concept and terminology

### The idea

A voting type is one JSON file. Today the only way to get one into the app is a pull request to `plugins/`, and then every team gets it behind Labs. This spec adds a second home: a person saves voting types to their own account and switches each one on for the teams they help run. Those teams' rooms offer it in the picker straight away, without a pull request or a deploy. The schema and the check are the same in both places, so the repository becomes the way to promote a type to everyone.

Teams get a middle role, **admin**, so the owner isn't the only person who can do this.

### Decisions in one table

| Question                       | Decision                                                                                                                                     | Why                                                                                                                                                            |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who can save voting types      | Anyone who is owner or admin of at least one team.                                                                                           | Only they can enable one, and it bounds who stores data.                                                                                                       |
| Who can edit or delete one     | Its creator, nobody else.                                                                                                                    | Owner's requirement. No co-editors.                                                                                                                            |
| Who can enable one in a team   | **Its creator only**, in teams where they are owner or admin.                                                                                | Enabling makes the team depend on the creator's later edits. With this rule a type never ends up in a team its creator can't see (teams are 404 to outsiders). |
| Another admin wants that type  | They copy the JSON into their own voting types and enable the copy.                                                                          | A copy is cheap, and it stays put when the original changes.                                                                                                   |
| Who can remove one from a team | Its creator, or any owner or admin of that team.                                                                                             | The team decides what it accepts; the creator can always withdraw.                                                                                             |
| Reference or copy              | A team refers to the saved type (edits reach the team). A room copies the definition when a round starts, as today.                          | Edits are the point of a fast lane; a running round must not change under people.                                                                              |
| Where it is offered            | In the picker of that team's rooms, always. No Labs toggle. Not in quick rooms.                                                              | An admin enabling it is the opt-in. Quick rooms have no team.                                                                                                  |
| Ids                            | A saved type gets its own id, `custom-…`, which is what rooms and history see. The `id` in the JSON only names it among its creator's types. | Collisions with core, plugin or other people's types become impossible instead of checked (section 7).                                                         |
| `next` rules                   | May name only the creator's own other voting types.                                                                                          | The creator's types work like a private plugins folder; nothing depends on someone else's edits.                                                               |
| Creator loses admin in a team  | The type stays enabled there.                                                                                                                | Changing one person's rights shouldn't change what the team's rooms offer.                                                                                     |
| Creator leaves or is removed   | Their types leave that team.                                                                                                                 | A team never depends on a type controlled by someone outside it.                                                                                               |
| Admin role in the schema       | `team_members.is_admin`, an added column. `role` stays `owner` or `member`.                                                                  | Additive, and the single-owner SQL keeps working unchanged (section 3.6).                                                                                      |
| Admins and other admins        | Only the owner promotes, demotes or removes an admin.                                                                                        | No admin can entrench or push out a peer. The owner stays the one accountable person.                                                                          |
| Ownership transfer             | The outgoing owner becomes an admin. Other admins stay admins.                                                                               | Handing over the team shouldn't drop someone to no rights; the new owner can demote in one click.                                                              |

### Words in the UI

| Word                  | Meaning                                                                        |
| --------------------- | ------------------------------------------------------------------------------ |
| **Voting type**       | What a room votes with. Already the UI word (Labs tooltip, plugins README).    |
| **My voting types**   | The types a person has saved. Only they can edit them.                         |
| **Team** (badge)      | A voting type an owner or admin enabled for this team.                         |
| **Labs** (badge)      | A voting type from the repository's `plugins/` folder, as today.               |
| **Enabled in {team}** | The team's rooms offer the type.                                               |
| **Admin**             | A team member who can manage the team, short of deleting it or changing owner. |

### Words in the code

| Thing                         | Name in code                                                            | Notes                                                     |
| ----------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------- |
| A saved voting type           | `CustomKind` (`custom_kinds`, `CustomKindDto`)                          | "Kind" stays the code word, as in `kind.ts`.              |
| The JSON a person saved       | manifest (`KindDef`)                                                    | The word `checkManifest` already uses.                    |
| Its id in rooms and history   | `custom-` + 20 hex characters (`CUSTOM_KIND_ID`), the row's primary key | Matches `KIND_ID`, so `parseKind` accepts it.             |
| The `id` inside the JSON      | manifest id (`custom_kinds.manifest_id`)                                | Unique per creator. `next` rules refer to it.             |
| A type switched on for a team | `TeamKind` (`team_kinds`, `TeamKindDto`)                                | `TeamKindDto.kind` is a `ResolvedKind`, ready for a room. |
| Owner or admin                | "manager": `canManage(role)`, `managerAccess()`                         | Replaces most of today's `isOwner` / `ownerAccess`.       |

## 2. Information architecture

| Route                        | Page             | Notes                                                                |
| ---------------------------- | ---------------- | -------------------------------------------------------------------- |
| `/voting-types`              | My voting types  | New. `signedInGuard`. Reached from the account menu.                 |
| `/voting-types/new`          | Editor, new type | New. `?team=:teamId` enables the type in that team on first save.    |
| `/voting-types/:kindId`      | Editor           | New. Someone else's or a missing id: "Voting type not found" notice. |
| `/team/:teamId`              | Team page        | Gains role badges and member menus (3) and a Voting types block (5). |
| `/team/:teamId/room/:roomId` | Room page        | The picker gains the team's types (6).                               |

```
Landing
├── (account menu) My voting types      list · editor with check and preview · enable in teams
└── Team                                rooms · members (roles) · voting types (enable, remove, view)
    └── Room → Live session             picker: core · team · Labs
```

All new pages are lazy routes and load `teamElements()`; the editor also loads `roomElements()` for the preview, plus `wa-textarea` and `wa-switch` from a new side-effect file for this route. Nothing here may grow the initial bundle: the account menu item is a plain link.

## 3. Team admins

### 3.1 Roles

Every team has exactly one owner, as today. Any number of the other members can be admins. `TeamRole` becomes `"owner" | "admin" | "member"`.

An admin can do everything the owner can, except: delete the team, transfer ownership, and make, unmake or remove admins. The owner can never be removed or demoted by anyone; the only way out of the role is to make someone else the owner. This is the owner's proposed split with one adjustment: admin management is owner-only (question 1).

### 3.2 Endpoints and their new permission

Checked against `party/api/teams.ts`: these are all the `ownerAccess` call sites, the `role !== "owner"` check in the room `PATCH`, and the owner branch of `leave`.

| Endpoint                                             | Today                                 | New                                                                                          |
| ---------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------- |
| `PATCH /teams/:id {name}`                            | owner                                 | owner, admin                                                                                 |
| `DELETE /teams/:id`                                  | owner                                 | owner                                                                                        |
| `POST /teams/:id/invite`, `DELETE /teams/:id/invite` | owner                                 | owner, admin                                                                                 |
| `POST /teams/:id/leave`                              | anyone; the owner only as last member | unchanged. An admin leaves like a member.                                                    |
| `DELETE /teams/:id/members/:userId`                  | owner; target is a plain member       | owner: any other member or admin. Admin: plain members only (403 for an admin or the owner). |
| `POST /teams/:id/members/:userId/make-owner`         | owner                                 | owner. Target may be a member or an admin. The caller becomes an admin.                      |
| `POST /teams/:id/members/:userId/make-admin`         | —                                     | **new**, owner. Returns `TeamDetailDto`. Idempotent.                                         |
| `POST /teams/:id/members/:userId/remove-admin`       | —                                     | **new**, owner. Returns `TeamDetailDto`. Idempotent.                                         |
| `PATCH /teams/:id/rooms/:roomId {archived}`          | owner                                 | owner, admin                                                                                 |
| `DELETE /teams/:id/rooms/:roomId`                    | owner                                 | owner, admin                                                                                 |
| Everything else (rooms, sessions, `GET`s)            | member                                | unchanged                                                                                    |

403 messages: "Only the team's owner or an admin can do that" for manager actions; "Only the team owner can do that" for deleting the team, make-owner, make-admin, remove-admin and removing an admin. Non-members still get 404, and so does a `:userId` that isn't in the team. make-admin and remove-admin answer 409 when the target is the owner.

### 3.3 Promoting and demoting

The Members list replaces its two per-row buttons with a `⋯` row menu (`wa-dropdown`, like the room menu), because the owner now has up to three actions per person.

| Viewer | Row is a member                  | Row is an admin                    | Row is the owner |
| ------ | -------------------------------- | ---------------------------------- | ---------------- |
| Owner  | Make admin · Make owner · Remove | Remove admin · Make owner · Remove | no menu          |
| Admin  | Remove                           | no menu                            | no menu          |
| Member | no menu                          | no menu                            | no menu          |

- **Make admin** asks once: "Make Priya an admin? Admins can rename the team, replace the invite link, remove members, archive and delete rooms, and add their own voting types. They can't delete the team, change its owner or manage other admins." Confirm label: "Make admin".
- **Remove admin** has no confirm. It is reversible and nothing else changes: the voting types they enabled stay (section 8).
- **Make owner** keeps its confirm with new text: "They'll be able to delete the team and manage its admins. You'll stay in the team as an admin."
- **Remove** keeps its confirm. If the person has voting types enabled in the team, it adds: "Their 2 voting types (Triage, T-shirt sizes) leave this team. Copy them first if the team wants to keep them."
- **Leave team** adds the same for your own: "Your 2 voting types (Triage, T-shirt sizes) leave this team with you."

Items a viewer can't use are hidden, not disabled, as everywhere else.

### 3.4 How roles show

```
▾ Members (7)
  Dana K. (you)   [Owner]        Joined 3 Nov
  Priya S.        [Admin]        Joined 4 Nov                    ⋯
  Sam T.          [Admin]        Joined 9 Nov                    ⋯
  Lee W.                         Joined 12 Nov                   ⋯
```

- Order: owner, then admins, then members, each by join date.
- Badges: `Owner` as today (`wa-badge variant="brand" appearance="outlined"`), `Admin` the same with `variant="neutral"`. Plain members have none.
- Team page meta line: "7 members · you're the owner / an admin / a member". Landing "Your teams" rows show `Owner` or `Admin`.
- Every `isOwner()` in the client that guards a manager action becomes `canManage()`: the team `⋯` menu's Rename, "Create a new link" in the Invite dialog, and Archive, Unarchive and Delete in `RoomMenuComponent` (its input is renamed). Delete team stays owner-only.

### 3.5 Ownership transfer

One batch, as today, with one more column per statement: the new owner's row gets `role = 'owner', is_admin = 0`; the old owner's row gets `role = 'member', is_admin = 1`. Other admins are untouched. The old owner can then leave like anyone else. People who join by invite are plain members.

### 3.6 Schema: `is_admin` column, not a table rebuild

`team_members.role` has `CHECK (role IN ('owner', 'member'))`. SQLite can't alter a CHECK, so a third role value means rebuilding the table (create, copy, drop, rename, re-index).

|                                                      | `is_admin` column                                                                                                  | Rebuild with `role = 'admin'`                                                                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Additive                                             | Yes: one `ADD COLUMN` with a default.                                                                              | No: drops and recreates the membership table.                                                                                                    |
| Old Worker in the deploy window, or after a rollback | Ignores the column. Admins are plain members to it: they can leave, be removed, be made owner. Fails closed.       | Its SQL says `role = 'member'` for "not the owner". An admin can't leave, can't be removed and can't be made owner until the new Worker is back. |
| Race-safe SQL                                        | `transferOwnership`, `deleteTeam` and `removeMember` keep their conditions. `role` still means "the owner or not". | Every `role = 'member'` has to be re-read and split into "not the owner" and "plain member".                                                     |
| Risk of the migration itself                         | None to speak of.                                                                                                  | A mistake loses every membership.                                                                                                                |
| Cost                                                 | Two columns carry one idea, and `owner` + `is_admin = 1` can exist.                                                | One column.                                                                                                                                      |

**Recommendation: `is_admin`.** The rule that pays for it: `is_admin` means nothing on the owner's row. The API role is derived in one place, `CASE WHEN role = 'owner' THEN 'owner' WHEN is_admin = 1 THEN 'admin' ELSE 'member' END`, and the transfer statements write both columns. No cross-column CHECK: the old Worker's `make-owner` on an admin would trip it during a deploy.

Statements that change (all stay single conditional statements or one batch):

- "Caller is a manager" replaces "caller is the owner" inside `archiveRoom`, `unarchiveRoom` and `deleteRoom`: `AND (role = 'owner' OR is_admin = 1)`.
- `removeMember` by a manager: the existing `DELETE … AND role = 'member'`, with the caller condition `c.role = 'owner' OR (c.is_admin = 1 AND team_members.is_admin = 0)`. A concurrent promotion of the target or demotion of the caller makes it a no-op, and the route re-reads to choose 403, 404 or 409 as it does today.
- `removeMember` for leaving, `deleteTeam`, `addMemberByInvite`: unchanged.
- New `setAdmin`: `UPDATE team_members SET is_admin = ?4 WHERE team_id = ?1 AND user_id = ?2 AND role = 'member' AND EXISTS (caller ?3 has role = 'owner')`.
- `members` orders by `role = 'owner' DESC, is_admin DESC, joined_at`.

## 4. My voting types

Reached from the account menu ("My voting types", shown to every signed-in person) and from the team page. Everything is stored on the server; there is no new local data to clear in `auth/local-data.ts`.

### 4.1 List

```
← Your teams                                              (account menu)

My voting types                                  [ + New voting type ]
4 of 20 · only you can edit these

┌──────────────────────────────────────────────────────────────────┐
│ Triage refinement                                              ⋯ │
│ Payments team, Ops · edited 2 Dec                                │
├──────────────────────────────────────────────────────────────────┤
│ Smaller / Planning combo                                       ⋯ │
│ Payments team · 3 stages · edited 28 Nov                         │
├──────────────────────────────────────────────────────────────────┤
│ Smaller than 5                                                 ⋯ │
│ Not enabled in a team · a stage of Smaller / Planning combo      │
├──────────────────────────────────────────────────────────────────┤
│ Risk poll  [Needs fixing]                                      ⋯ │
│ Payments team (hidden there until fixed) · edited 3 Nov          │
└──────────────────────────────────────────────────────────────────┘
```

- The row is a link to the editor. Order: by title, case-insensitive.
- Row menu: Edit, Enable in teams…, Duplicate, Copy JSON, Delete.
- **Duplicate** opens the editor on a copy with `-copy` added to the `id`. **Copy JSON** puts the canonical text on the clipboard (two-space indent): that text is the `kind.json` for a pull request.
- **Delete** confirms and names the teams: "Delete Triage refinement? It's enabled in Payments team and Ops and disappears from their rooms. Rounds already running keep their copy. This can't be undone."
- At 20 types, New and Duplicate are disabled with "Delete a voting type to add another".

Empty and ineligible states:

- **No types yet, owner or admin somewhere:** "A voting type is what a room votes with: a deck, a poll, a yes/no question. Save your own here and enable them for your teams." with `New voting type`.
- **Not owner or admin of any team, no types:** "Voting types are created by team owners and admins. Create a team, or ask your team's owner to make you an admin." with a link to Your teams. No New button.
- **Not owner or admin of any team, has types** (the role was lost): the list works; New and Duplicate are disabled with "Creating voting types needs an owner or admin role in a team. You can still edit and delete these."

### 4.2 Editor

```
← My voting types

Triage refinement                               [ Teams (2) ]  [ Save ]
Enabled in Payments team and Ops. Saving changes it there from the next round.

┌ JSON ──────────────────────────────┐  ┌ Preview ───────────────────┐
│ {                                  │  │ Does it fit?               │
│   "schema": 1,                     │  │ ( ) 🟢 Fits                │
│   "id": "triage",                  │  │ (•) 🟡 Probably            │
│   "title": "Triage refinement",    │  │ ( ) 🔴 Doesn't fit         │
│   "prompt": "Does it fit?",        │  │ ( ) ❓ Question            │
│   …                                │  │ No answer counts as        │
│                                    │  │ “🟡 Probably”.             │
│                                    │  │                            │
│                                    │  │ [ Reveal ]                 │
└────────────────────────────────────┘  └────────────────────────────┘
[ Format ]  [ Start from ▾ ]   1.1 of 4 KB

✗ 2 problems
  • options[1].label must be 1 to 40 characters, no outer spaces
  • the kind has an unknown key "colour"
```

The flow is: paste the JSON, read the problems, try the preview, Save, choose teams.

- **JSON.** A `wa-textarea` in a monospace font, spellcheck off. New types start empty with the placeholder "Paste the JSON for a voting type". On paste, a surrounding Markdown code fence is stripped, since the text usually comes from an AI assistant. `Format` re-indents valid JSON. `Start from` fills the editor with Point voting or any Labs type as a starting point; like Duplicate, it adds `-copy` to an `id` that is reserved or already one of yours.
- **Getting the JSON.** Under an empty editor: "Describe the voting type to Claude with the `voting-kind` skill, or give any assistant the instructions." with `Copy instructions for an AI assistant`, which copies the text of `kind-skill/SKILL.md` (the build copies it into `public/`).
- **Title.** The page heading is the manifest's `title` once it parses, else "New voting type".
- **Two columns** above 900 px, stacked below (JSON, problems, preview).
- **Save** is enabled when the text is valid and differs from what is saved. It stores the type and stays on the page with "Saved". The first save of a new type replaces the URL with `/voting-types/:kindId` and opens the Teams dialog (4.5).
- **Leaving with unsaved changes** asks "Discard your changes?" (also on tab close).
- **In-use line.** When the type is enabled anywhere, the line under the heading says where and that saving changes it there from the next round.

### 4.3 The live check

The text is checked 200 ms after the last keystroke, with the same functions the Worker runs on save (section 7.2). What `checkManifest` reports is shown word for word, so a problem reads the same here, in the Worker's answer and in `check-plugins.ts`.

| State    | Below the editor                                                      | Preview                     | Save     |
| -------- | --------------------------------------------------------------------- | --------------------------- | -------- |
| Empty    | nothing                                                               | "The preview appears here." | disabled |
| Not JSON | "✗ Not valid JSON: {the parser's message}"                            | last valid version, dimmed  | disabled |
| Problems | "✗ N problems" and the list, one per line, in a `role="alert"` region | last valid version, dimmed  | disabled |
| Valid    | "✓ Valid · radios · 4 options · most chosen answer"                   | live                        | enabled  |

Problems from the set rules are worded for this page: `"id": you already have a voting type with the id "triage" (Triage refinement)`, `next[0].kind names "smaller-than-5", which is not one of your voting types. Save that one first.`, and `Saving this would break "Smaller / Planning combo": its "next" rules would chain more than 3 voting types.` If the server refuses a save the client thought was valid (another tab changed something), its problems show in the same list.

### 4.4 Preview

One component, `KindPreviewComponent`, used by the editor and by the team page's View dialog. It renders the real `KindSettingsComponent`, `BallotComponent` and `OptionResultsComponent` by providing a small in-memory stand-in for `RoomService` on the component (the shape of `src/testing/room-service-stub.ts`, as shipping code). No Yjs, no socket.

- Three voters: **You**, **Ana** (answers the first option) and **Ben** (doesn't answer, so `defaultValue` and "no answer" are visible).
- The settings form works; the ballot waits for required settings exactly as in a room.
- `Reveal` shows the per-person answers, the per-option rows for `per-option` layouts, and the result line from the real `summarize`. `New round` resets. With `"visibility": "live"`, answers show as they are given. Ticking an `anonymous` checkbox hides the names.
- With `closeWhen`, the round also closes by itself once all three have answered, as the server would close it; `Answer for Ben` makes that reachable.
- With `next` rules, the result names the stage that follows ("Next: Smaller than 5") as a link that previews that stage, with `← Stage 1`.
- No confetti in the preview; a line says "🎉 Everyone agrees" instead.

### 4.5 Enable in teams

A dialog, opened by `Teams` in the editor, by "Enable in teams…" in the list, and automatically after the first save.

```
┌ Enable “Triage refinement” in teams ─────────────────────────────┐
│ Everyone in an enabled team can pick it in that team's rooms.    │
│                                                                  │
│ Payments team        owner                               [ on  ] │
│ Ops                  admin                               [ on  ] │
│ Platform             admin                               [ off ] │
│                                                                  │
│ Only teams where you're the owner or an admin are listed.        │
│                                                        [ Done ]  │
└──────────────────────────────────────────────────────────────────┘
```

- One `wa-switch` per team where the person is owner or admin, by name. Each switch applies at once (one request), shows its loading state, and reverts with an inline message on failure: "Platform already has 12 voting types. Remove one on its team page."
- A team where the type is enabled but the person is now only a member is listed with the note "you're a member here: you can turn it off, but not back on", and turning it off asks first.
- A type that needs fixing can be turned off anywhere but not on.
- No eligible team: "You're not the owner or an admin of a team right now."

## 5. Team page: Voting types

A third `wa-details`, between Members and Archived rooms, visible to every member.

```
▾ Voting types (3)
  Triage refinement              by Dana K.            [ View ]  ⋯
  T-shirt sizes                  by you                [ View ]  ⋯
  Risk poll  [Unavailable]       by Priya S.           [ View ]  ⋯

  [ Add one of mine ▾ ]    My voting types →
  3 of 12 · Everyone in the team can pick these in any room.
```

- **View** (everyone) opens a dialog with the preview (4.4) and the JSON, read-only, including the JSON of any stages its `next` rules lead to. Buttons: `Copy JSON` and, for anyone who can create types, `Copy to my voting types`, which opens the editor on a copy. The preview and `roomElements()` load when View is first opened, not with the team page.
- **Row menu** (owner and admins, and the creator on their own rows): `Edit` (own rows, a link to the editor) and `Remove from team`.
  - Removing someone else's type asks: "Remove Triage refinement from Payments team? Only Dana can add it back."
  - Removing your own is immediate. If you're no longer an admin here it asks: "You can't add it back yourself."
- **Add one of mine** (owner and admins): a dropdown of the caller's own valid types that aren't enabled here. With none to offer it becomes the link "Create a voting type", to `/voting-types/new?team=:teamId`.
- **Unavailable** marks a type that no longer passes the check (section 8). Its creator sees "Needs fixing" with a link to the editor.
- Members see the list and View, without the menu or the Add control.
- Empty: "No voting types of the team's own yet." Owners and admins also get the Add control.
- The data rides on the team page's existing 30-second poll (`TeamDetailDto.kinds`: summaries only, no definitions).

## 6. The room picker

Team sessions only. `TeamRoomPageComponent` loads the team's types and passes them through `TeamSessionViewComponent` to a new `RoomViewComponent` input, `teamKinds`. Quick rooms pass nothing and look as they do today.

```
[ Point voting | Confidence check ]  [ Planning Poker ]  [ T-shirt sizes ·Team ]
[ Triage refinement ·Team ]  [ Poll ·Labs ]  [ Triage ·Labs ]                   ⚗ Labs
```

Order, left to right:

1. **Core:** Point voting and Confidence check, the segmented pair. No badge.
2. **Promoted plugin types** (`PROMOTED_KINDS`). No badge, as today.
3. **Team types**, by title. Badge **Team** (`wa-badge variant="brand" appearance="outlined" pill`). The button's `title` says "By Dana K. · only in this team".
4. **Labs types**, only while Labs is on. Badge **Labs** (`variant="warning"`, as today).
5. The **Labs** toggle, at the end, as today.

The team's own types come before Labs because the team chose them; Labs is for trying things out. Team types need no toggle and are disabled under the same conditions as plugin types (a confidence check in progress). All of them stay `role="radio"` in the existing group, and the badge text is part of the button's accessible name.

Rules the engineer needs:

- **A round keeps its copy.** Picking a team type writes its resolved definition into the room doc, exactly like a Labs type, plus a new `session` key `kindRev` (the type's `rev` from the API). Nothing else reads the team list while a round runs.
- **New Round takes the latest version.** If the picked kind is a team type and the client's list has a higher `rev` than the doc's `kindRev`, `newRound()` writes the newer definition and `rev` in the same transaction (`RoomViewComponent` hands the list to `RoomService` for this). Picking the same type again does the same (today `playKind` returns early on an equal id). A client with a stale list never has a higher `rev`, so it can't downgrade the room.
- **Loading the list.** `GET /teams/:id/kinds` when the room page opens, each time a session becomes live, and when the tab becomes visible (at most once a minute). A failed load keeps the previous list. So an edit reaches a room when someone refocuses the tab and presses New Round. Later: push list changes through the lobby socket.
- **Removed while picked.** If the picked kind has a `custom-` id and isn't in the team's list any more, the picker still shows it, from the doc's copy, with a neutral **Removed** badge and the `title` "No longer enabled for this team. It stays until the room picks another type." It can't be picked again once the room moves on.
- **Labs off** must leave a picked team type alone. Today `toggleLabs` resets every picked kind that isn't promoted; it should reset only Labs kinds.
- **Not enforced by the Durable Object.** As with Labs, the room doc accepts any valid kind a client writes. The team list decides what the picker offers and nothing more, in line with the app's stance on anonymity.
- **Same title twice** in one picker: see section 8.

Later: fold the team and Labs types into a menu when the row wraps past two lines.

## 7. Rules

### 7.1 Two ids

- The **manifest id** is the `id` in the JSON (`triage`). It must be unique among its creator's types and is what their `next` rules name. It may not be `points`, `confidence`, or start with `custom-`. It may equal a plugin's id (someone tweaking `triage` keeps the name): the two never meet in a room.
- The **kind id** is generated on first save: `custom-` plus 20 hex characters. It is the row's key, the id in API paths, and the `id` of the `ResolvedKind` a room gets (stages inlined by `next` carry their own). History entries record it as `kindId`.

`scripts/check-plugins.ts` refuses plugin folders whose name starts with `custom-`, through a `CUSTOM_KIND_PREFIX` constant in `kind.ts`. With that, a saved type can't collide with a core kind, with a plugin kind present or future, or with another person's type in the same team, and no lookup is needed to prove it. The kill switch still works: a `custom-…` id can go into `DISABLED_KINDS`.

### 7.2 One check path

1. `JSON.parse`.
2. `checkManifest`: strict, the call `check-plugins.ts` makes for a `kind.json`.
3. The set rules, against the creator's other types (below).
4. `resolveKind`: the stages its `next` rules name are inlined.
5. Every manifest id in the result is replaced by that type's kind id.
6. `parseKind`: the result has to be something a room accepts.

- **Editor:** all of it, live, for the messages and the preview.
- **Worker on save:** all of it again; it is the authority. It stores the checked kind re-serialised, never the submitted text (as `check-plugins.ts` does).
- **Worker on read** (a team's list): all of it again with the running code. A type that fails is left out of the list and flagged, never rewritten.
- **Room:** `parseKind` on what is in the doc, as today.

The **set rules** treat a person's types as their own plugins folder: the manifest id isn't reserved or already used by another of their types, every `next` names one of their types, and every chain resolves within `KIND_LIMITS.depth`. They are the rules `check-plugins.ts` applies to `plugins/`; move them into `kind.ts` as one function (`checkKindSet`) used by the script, the Worker and the editor. It returns findings, not sentences, so the script keeps its own wording: its output must not change (`party/plugins-check.spec.ts` pins it). A save is refused only for problems it introduces, to the saved type or to another type that names it.

### 7.3 `next`

A `next` rule names another of the creator's own types by manifest id. Stages are inlined when a team's list is built, so a stage doesn't have to be enabled in the team and doesn't count toward the team's cap; enable only the first stage unless the others should be pickable on their own. Later stages have to be saved first. To chain into a Labs type, copy it into My voting types.

### 7.4 Caps

| Cap                         | Value                        | Enforced                                                                 |
| --------------------------- | ---------------------------- | ------------------------------------------------------------------------ |
| Voting types per person     | 20 (`LIMITS.kindsPerPerson`) | In the insert statement. 409 `kind_limit`.                               |
| Types enabled per team      | 12 (`LIMITS.kindsPerTeam`)   | In the insert statement. 409 `kind_limit`.                               |
| Size of one manifest        | `KIND_LIMITS.bytes` (4096)   | On the canonical text (two-space indent), which is what Copy JSON gives. |
| Size with stages inlined    | 16 KiB                       | On save and on read. Bounds what goes into a room doc.                   |
| Request body                | 32 KiB                       | Before parsing.                                                          |
| Everything in `KIND_LIMITS` | unchanged                    | By `checkManifest`.                                                      |

Types that need fixing count toward both caps. The two new caps live in `LIMITS` (`team-api.ts`), not in `KIND_LIMITS`, whose entries the skill's Limits table must list (`SKILL-05`).

## 8. Edge cases

| Case                                                                | Rule                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The creator stops being owner or admin of a team where it's enabled | It stays enabled. The creator can still edit it and can remove it from that team, but can't enable it there again or enable others. Any owner or admin can remove it, or copy it first to keep a version they control (question 2).                                                                                                                                                                                             |
| The creator is no longer owner or admin of any team                 | They keep their types: edit, delete, turn off. They can't create or duplicate (403 `not_eligible`).                                                                                                                                                                                                                                                                                                                             |
| The creator leaves or is removed from a team                        | Their types are removed from that team in the same batch as the membership. The Remove and Leave confirms say so. Their types and their other teams are untouched.                                                                                                                                                                                                                                                              |
| The creator rejoins                                                 | Nothing is enabled. They start as a plain member.                                                                                                                                                                                                                                                                                                                                                                               |
| The creator edits a type that's in use                              | Saved for every team at once. Rounds in progress keep their copy; a room takes the new version at its next New Round (section 6). An edit that fails the check can't be saved, so an edit can't break a team.                                                                                                                                                                                                                   |
| The creator deletes a type that's in use                            | The confirm names the teams. It leaves every team's list. A room that has it picked keeps playing its copy, shown as Removed, until it picks something else. History entries keep their title and labels.                                                                                                                                                                                                                       |
| Deleting a type another of their types names in `next`              | Refused, 409 `kind_in_use`: "Smaller / Planning combo uses this as a next stage. Change that first."                                                                                                                                                                                                                                                                                                                            |
| Id rename (the `id` in the JSON)                                    | Allowed. Rooms, teams and history use the kind id, so nothing is orphaned. Refused only if the new id is taken or reserved, or another of their types still names the old one in `next`.                                                                                                                                                                                                                                        |
| Name clashes (titles)                                               | Never blocked: titles are free text and may change. The editor warns "You already have a voting type called Triage". When two buttons in one picker would read the same, the team ones add the creator's name: "Triage · Dana K.".                                                                                                                                                                                              |
| The creator's account is deleted                                    | Account deletion is off today (`docs/accounts/central-login-plan.md`, 6.7). When its queue message arrives, delete the person's `custom_kinds` rows with their memberships; the cascade clears every team. Until then a missing name shows as "a former member".                                                                                                                                                                |
| A team is deleted                                                   | Its `team_kinds` rows cascade. The types stay with their creators.                                                                                                                                                                                                                                                                                                                                                              |
| A type is invalid after a schema change                             | Kept as it is. Every read checks with the running code; a type that fails is left out of pickers, shown as Unavailable on team pages and Needs fixing to its creator, with the current problems in the editor. Its team rows stay, so fixing it brings it back everywhere. It can't be newly enabled meanwhile (409 `invalid_kind`). A room that has it picked falls back to point voting, as for any kind a client can't read. |
| A stage is edited                                                   | The `rev` of every type that inlines it goes up, so rooms take the change at New Round.                                                                                                                                                                                                                                                                                                                                         |
| Team at 12, person at 20                                            | The switch or the Add control shows the 409's message; New is disabled with its hint.                                                                                                                                                                                                                                                                                                                                           |
| The same person saves from two tabs                                 | Last save wins. There is one editor per type by definition.                                                                                                                                                                                                                                                                                                                                                                     |
| Labs is turned off while a team type is picked                      | The room stays on it.                                                                                                                                                                                                                                                                                                                                                                                                           |
| Someone turns the same type on and off quickly, or twice            | Enable and remove are idempotent (204 either way).                                                                                                                                                                                                                                                                                                                                                                              |
| The accounts service is down                                        | 503 as for other team reads; the picker keeps its previous list.                                                                                                                                                                                                                                                                                                                                                                |
| A harmful type                                                      | Types are text only, rendered through Angular's escaped bindings, and visible to invited team members. A team owner or admin removes it; the repository owner can add its id to `DISABLED_KINDS` or delete the row in D1.                                                                                                                                                                                                       |

Accessibility: problem lists are `role="alert"` and are announced when they change, not on every keystroke (the 200 ms debounce). Switches in the Teams dialog are labelled with the team's name. Badges are text, never colour alone.

## 9. The plugins lane and the skill

|                 | Team voting type                                       | Plugin in `plugins/`                                             |
| --------------- | ------------------------------------------------------ | ---------------------------------------------------------------- |
| For             | Trying an idea with your own teams, today              | Sharing a proven type with every team                            |
| Gets there by   | Paste, Save, enable                                    | Pull request, checks, deploy                                     |
| Who sees it     | Teams its creator enabled, always in the picker        | Every room, behind Labs until the owner promotes it              |
| Checked by      | The same `checkManifest` and set rules, in the Worker  | The same, in `check-plugins.ts`, plus the contract and e2e specs |
| Changed by      | Its creator, any time                                  | Another pull request                                             |
| Switched off by | Its creator, a team's owner or admin, `DISABLED_KINDS` | `DISABLED_KINDS`                                                 |

**Promoting.** Copy JSON in My voting types gives the file. Save it as `plugins/<manifest id>/kind.json`, with its stages, and open a pull request; the rules in `docs/plugins-merge-safety.md` apply unchanged. There is no link between the two copies: after the merge the creator removes the team copy, or both show in the picker (one Team, one Labs).

**Changes to `kind-skill/SKILL.md`** (keep `party/kind-skill.spec.ts` green: examples stay valid manifests, and the Limits table still lists every `KIND_LIMITS` entry):

1. **"Your job", step 3.** The answer becomes: the complete JSON in one `json` block first, then how to use it, in this order:
   - "**In your own teams, now.** In Planning Poker open the account menu, then My voting types, then New voting type. Paste the JSON, check the preview, Save, and choose the teams to enable it in. You need to be the owner or an admin of a team. You can change it any time."
   - "**For every team.** Open a pull request that adds it as `apps/planning-poker/plugins/<id>/kind.json`."
     Lead with the first route. Give the second in full only when the person asks for the type to be in the repository or available to everyone.
2. **"Check, try, merge"** keeps its content under a heading for the repository route, after a new short section for the app route (the editor shows the same problems as the check, and the preview replaces running the app locally).
3. **"The file"** gains the two homes: in the app the `id` only has to be unique among your own voting types; in the repository it is the folder's name. In both, `points`, `confidence` and ids starting with `custom-` are taken.
4. **"A `next` rule"**: `kind` is "the `id` of another kind in the same place: your own voting types in the app, the plugins folder in the repository".
5. **Stages:** "An idea with stages needs one JSON per stage. In the app, save the later stages first and enable only the first one."
6. **After the Limits table**, one sentence: "In the app a person can save 20 voting types and a team can have 12 enabled."

`plugins/README.md` gets a short "Try it in your own team first" section pointing at My voting types, and the `custom-` prefix joins rule 3. `docs/plugins-merge-safety.md` E5 notes that saved types pass the same check in the Worker.

## 10. API

All under `/api`, same conventions: JSON, errors as `{ error: { code, message, fields? } }`, 401 signed out, 404 for a team you're not in or a voting type that isn't yours, 403 for a member who lacks the role, same-origin writes, GETs without side effects. A new router `kindRoutes` is mounted at `/api/kinds` (its own prefix, as `app.ts` requires). Types go in `src/app/shared/team-api.ts`.

```ts
type TeamRole = "owner" | "admin" | "member";
const canManage = (role: TeamRole): boolean => role !== "member";

/** A saved voting type's id: also a valid `KIND_ID`. */
const CUSTOM_KIND_ID = /^custom-[0-9a-f]{20}$/;

/** One of my voting types. */
interface CustomKindDto {
  /** `custom-…`: the kind's id in rooms and history. */
  id: string;
  /** As stored: the checked manifest. `unknown` because it may no longer pass. */
  manifest: unknown;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Why it can't be used right now (the running code's check), or null. */
  problems: string[] | null;
  /** Teams it is enabled in. All are teams the caller is in. */
  teams: { id: string; name: string }[];
}
interface MyKindsDto {
  kinds: CustomKindDto[];
  /** Owner or admin of at least one team, and under the cap. */
  canCreate: boolean;
}

/** What a team's rooms can pick. */
interface TeamKindDto {
  /** Resolved; its id and its stages' ids are `custom-…`. */
  kind: ResolvedKind;
  /** The newest `updatedAt` of the type and the stages it inlines. */
  rev: number;
  createdBy: string;
  createdByName: string | null;
}
/** In `TeamDetailDto.kinds`, for the team page. */
interface TeamKindSummaryDto {
  id: string;
  title: string;
  createdBy: string;
  createdByName: string | null;
  enabledAt: number;
  /** False: it needs fixing and isn't offered in rooms. */
  usable: boolean;
}
/** For the View dialog: the saved manifests, this type's and its stages'. */
interface TeamKindViewDto {
  id: string;
  manifest: unknown;
  stages: unknown[];
  createdBy: string;
  createdByName: string | null;
  updatedAt: number;
}
```

| Endpoint                          | Who                                               | Result                                                                                                                                    |
| --------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /kinds`                      | any user                                          | `MyKindsDto`, by title                                                                                                                    |
| `POST /kinds {manifest}`          | owner or admin of any team                        | 201 `CustomKindDto`; 400 `invalid_kind` (`fields.manifest`: the problems, one per line); 403 `not_eligible`; 409 `kind_limit`, `id_taken` |
| `GET /kinds/:kindId`              | creator                                           | `CustomKindDto`                                                                                                                           |
| `PUT /kinds/:kindId {manifest}`   | creator                                           | `CustomKindDto`; 400 `invalid_kind`; 409 `id_taken`                                                                                       |
| `DELETE /kinds/:kindId`           | creator                                           | 204; 409 `kind_in_use`                                                                                                                    |
| `GET /teams/:id`                  | member                                            | `TeamDetailDto`, now with `kinds: TeamKindSummaryDto[]` (by title) and three-valued roles                                                 |
| `GET /teams/:id/kinds`            | member                                            | `{ kinds: TeamKindDto[] }`: usable types only, by title                                                                                   |
| `GET /teams/:id/kinds/:kindId`    | member                                            | `TeamKindViewDto`; 404 if it isn't enabled in this team                                                                                   |
| `PUT /teams/:id/kinds/:kindId`    | the type's creator, if owner or admin of the team | 204, also when already enabled; 404 if the type isn't the caller's; 403 for a plain member; 409 `kind_limit`, `invalid_kind`              |
| `DELETE /teams/:id/kinds/:kindId` | the type's creator, or the team's owner or admin  | 204, also when it wasn't enabled; 403 for anyone else in the team                                                                         |
| Member and room endpoints         |                                                   | as in section 3.2                                                                                                                         |

Error codes join `team-api.ts` as `KIND_ERROR_CODES`: `invalid_kind`, `kind_limit`, `id_taken`, `kind_in_use`, `not_eligible`. A `:kindId` that doesn't match `CUSTOM_KIND_ID` is 404 without a query, like the other path ids.

As it will read in `CLAUDE.md`'s Team API list:

- `GET /kinds` (my voting types), `POST /kinds {manifest}` → 201 (owner or admin of any team; 400 `invalid_kind`, 403 `not_eligible`, 409 `kind_limit` | `id_taken`)
- `GET /kinds/:kindId`, `PUT /kinds/:kindId {manifest}`, `DELETE /kinds/:kindId` (creator only, else 404; delete 409 `kind_in_use`)
- `GET /teams/:id/kinds` (resolved, for the room picker), `GET /teams/:id/kinds/:kindId` (any member)
- `PUT /teams/:id/kinds/:kindId` (the type's creator, as owner or admin; 409 `kind_limit` | `invalid_kind`); `DELETE …` (the creator, or the team's owner or admin)
- `POST /teams/:id/members/:userId/make-admin`, `…/remove-admin` (owner). Owner-only now: delete team, make-owner, these two, and removing an admin; the other former owner-only actions take owner or admin

Building a team's list (`GET /teams/:id/kinds`, and the summaries in `GET /teams/:id`): one query for the team's rows joined to their types, then the check path of 7.2 per type. A creator's other types are fetched only when one of their enabled types has `next`.

## 11. Data model and migrations

Two migrations, both additive. The features ship separately, admins first.

```sql
-- 0004_team_admins.sql
ALTER TABLE team_members
  ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1));
```

```sql
-- 0005_custom_kinds.sql
-- A voting type someone saved. Only created_by edits or deletes it.
CREATE TABLE custom_kinds (
  id TEXT PRIMARY KEY NOT NULL,        -- 'custom-' + 20 hex: also the kind's id in rooms
  created_by TEXT NOT NULL,            -- account id (no foreign key, as elsewhere)
  manifest_id TEXT NOT NULL,           -- the "id" inside the JSON
  manifest TEXT NOT NULL,              -- the checked kind, re-serialised
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (created_by, manifest_id)     -- also the index for "my voting types"
);

-- A voting type switched on for a team.
CREATE TABLE team_kinds (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  kind_id TEXT NOT NULL REFERENCES custom_kinds(id) ON DELETE CASCADE,
  enabled_by TEXT NOT NULL,
  enabled_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, kind_id)
);
CREATE INDEX team_kinds_kind ON team_kinds (kind_id);
```

Titles are read from the manifest; there is no title column to keep in step.

### Statements that carry the rules

In the style of `store.ts`: the condition lives in the statement, so a concurrent role change can't slip between a check and a write.

- **Create:** `INSERT INTO custom_kinds … SELECT … WHERE EXISTS (a team_members row of the caller with role = 'owner' OR is_admin = 1) AND (SELECT COUNT(*) FROM custom_kinds WHERE created_by = ?) < :limit`. A unique-index failure is 409 `id_taken`.
- **Enable:** `INSERT INTO team_kinds … SELECT … FROM custom_kinds k WHERE k.id = ? AND k.created_by = :caller AND EXISTS (the caller is a manager of the team) AND (SELECT COUNT(*) FROM team_kinds WHERE team_id = ?) < :limit ON CONFLICT DO NOTHING`. The route checks first that the type passes today's check (409 `invalid_kind`).
- **Remove from a team:** `DELETE FROM team_kinds WHERE team_id = ? AND kind_id = ? AND (the caller is a manager of the team OR the caller created the kind)`.
- **A team's list** joins the creator's membership: `JOIN team_members cm ON cm.team_id = tk.team_id AND cm.user_id = k.created_by`. A row whose creator isn't in the team is never served, whatever else happened.
- **Leaving and removal:** in the same batch as the member delete, after it: `DELETE FROM team_kinds WHERE team_id = ?1 AND kind_id IN (SELECT id FROM custom_kinds WHERE created_by = ?2) AND NOT EXISTS (SELECT 1 FROM team_members WHERE team_id = ?1 AND user_id = ?2)`. It only acts once the membership is gone.
- **Joining:** `addMemberByInvite` runs that same statement first, in one batch with the insert, so nobody joins with types already enabled.

### The deploy window

The old Worker keeps running for a moment after each migration.

- **0004.** It ignores `is_admin`. No admin exists until the new Worker makes one. An old isolate that then meets an admin treats them as a member: manager actions get 403, and leaving, removing and make-owner work. Its make-owner leaves the old owner a plain member and may leave `is_admin = 1` on the new owner's row; both are harmless (3.6).
- **0005.** It doesn't know the tables. If it removes a member who has types enabled, their `team_kinds` rows stay behind: the list's join hides them and the join-time delete clears them.
- **New client, old Worker:** the `/kinds` endpoints answer 404 for those seconds. The picker shows core and Labs; My voting types shows its load error with Try again.

### Deleting

Deleting a type or a team cascades to `team_kinds`. Room docs that hold a copy of a deleted type keep it.

## 12. Implementation order

1. **Admin role.** `0004`, the `store.ts` statements of 3.6, `managerAccess`, the two new endpoints, `TeamRole` and `canManage`, member list menus and badges, `RoomMenuComponent`, the landing badge. Worker tests: every row of 3.2 for each role, and the races (promote during remove, transfer to an admin). Ships on its own.
2. **Contract for custom types** (one person, small, before the packages): `CUSTOM_KIND_PREFIX` in `kind.ts` and its refusal in `check-plugins.ts`; `checkKindSet` moved out of the script; the DTOs, `LIMITS` and `KIND_ERROR_CODES` of sections 7 and 10; `KIND_REV_KEY` in `kind-room.ts`; `TeamApiService` method signatures and the test stub.
3. **Package A, data and API:** `0005`, the store functions and statements of section 11, `kindRoutes`, the team kind routes, `TeamDetailDto.kinds`, the cleanup on leave, remove and join. Worker tests: permissions per endpoint, caps, the creator-must-be-a-member join, a stored manifest that no longer passes.
4. **Package B, room picker:** the `teamKinds` input and its loading on the room page, order and badges, `kindRev` and the New Round upgrade, the Labs-off fix, the Removed state. Extends `kind-picker.spec.ts` and `room.service.kinds.spec.ts`.
5. **Package C, My voting types:** the routes, list, editor with the live check, `KindPreviewComponent` with its stand-in room, the Teams dialog, the account menu link, the copy of `SKILL.md` into `public/`.
6. **Team page block** (section 5) and the new confirm texts for Remove and Leave. Needs A and the preview from C.
7. **Words:** `kind-skill/SKILL.md` and `plugins/README.md` per section 9; `docs/plugins-merge-safety.md` E5; `apps/planning-poker/CLAUDE.md` (voting kinds, roles, the new endpoints and files).
8. **Integration**, two browsers and two accounts under `pnpm run dev`: paste, fix a problem, preview, save, enable; pick it in a room; edit and press New Round; remove it while it's picked; remove its creator from the team; make an admin and repeat the enable as them.

B and C build against the stub once step 2 is merged; A can run in parallel with both.

## 13. Open questions for the owner

1. **Admins and other admins.** Your split lets admins do everything but delete the team, transfer it, or touch the owner. This spec also keeps making, unmaking and removing admins for the owner alone. Is that right, or should admins manage each other?
2. **What a team keeps when its creator's role changes.** Spec: a demoted creator's types stay enabled and they can still edit them; when they leave or are removed, their types leave the team. Alternatives are removing the types on demotion too, or freezing a copy for the team when the creator goes.
3. **After a transfer, the old owner becomes an admin** (today: a member). Good, or should they drop to member?
4. **Caps:** 20 voting types per person and 12 enabled per team. Right sizes?
5. **Quick rooms.** Custom types are for team rooms only. Should a signed-in person also get their own types in a quick room?
