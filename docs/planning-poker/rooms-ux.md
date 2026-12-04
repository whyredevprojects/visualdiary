# Planning Poker — team rooms (UX spec, v1)

Status: design, ready to build. Scope: `apps/planning-poker`. Nothing here changes quick code rooms (`/room/:code`).

## 1. Concept and terminology

### The idea

A team estimates in a few recurring settings: per project, per product owner, per ceremony. Each of those gets a **room**: a permanent place inside the team with a link that never changes. You open the room when the meeting starts and wait. When anyone starts a session, everyone in the room is in it. When the session ends, everyone is back in the room, and the session joins the room's history.

The room link is the only link anyone needs. It goes in the calendar invite once and works for every meeting after that.

### Decisions in one table

| Question                         | Decision                                                                                     | Why                                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Rooms vs. loose sessions         | Rooms **replace** loose sessions. Every session belongs to exactly one room.                 | One model. A second, room-less kind of session would need its own list, its own history and its own explanation.     |
| "I just want a quick session"    | Every team is created with a room called **General**. Starting a session there is one click. | That is the "+" button, without a separate concept.                                                                  |
| Existing sessions                | Moved into each team's General room by the migration (section 8).                            | Nothing is lost and no one has to sort anything.                                                                     |
| Concurrent sessions in a room    | **One live session per room.**                                                               | "Go to the room and you are in the meeting" only works if there is one meeting. Two parallel meetings are two rooms. |
| Who starts and ends sessions     | Any team member.                                                                             | Same as today (any member can create, close and reopen).                                                             |
| Arriving while a session is live | You go straight into it.                                                                     | The room is the meeting.                                                                                             |
| Session ends                     | Everyone returns to the room lobby.                                                          | The next session (or the next item batch) starts from the same place.                                                |
| Forgotten sessions               | A live session ends by itself once the room has been empty for 30 minutes.                   | People close tabs, they don't press End. A room stuck "live" would never show its lobby again.                       |
| Lobby presence                   | Yes: the lobby shows who is waiting.                                                         | "Is everyone here?" is the reason to wait.                                                                           |
| Room URL                         | `/team/:teamId/room/:roomId` (UUID). The URL does not change when a session starts or ends.  | Survives renames; one bookmark.                                                                                      |

### Words in the UI

| Word                     | Meaning                                                                                                           | Replaces                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------ |
| **Room**                 | A permanent place in a team.                                                                                      | —                        |
| **Lobby**                | The room while no session is live. Used sparingly ("Back in the lobby"); the page is titled with the room's name. | —                        |
| **Session**              | One sitting of estimation in a room. Live, then ended.                                                            | —                        |
| **Live**                 | A session that is running.                                                                                        | "Open"                   |
| **Start / End / Resume** | Session verbs.                                                                                                    | "Start / Close / Reopen" |
| **Quick room**           | The anonymous code room on the landing page. Unchanged.                                                           | —                        |

"Room" already means the quick room on the landing page. That's fine for people: the landing page always says "Quick room", and inside a team a room is always a team room. The two never appear on the same screen without the qualifier.

### Words in the code

The code needs more care, because "team room" is taken today by things that are really about sessions.

| Thing                                             | Name in code                                                                                 | Notes                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| The new entity                                    | `TeamRoom` (`team_rooms`, `TeamRoomDto`, `roomId`)                                           | Matches the UI word.                                                                                            |
| The session page component                        | `TeamSessionViewComponent` (`team-session-view.ts`)                                          | Rename of today's `TeamRoomComponent` / `team-room.ts`.                                                         |
| The session's Durable Object name `t-{sessionId}` | "session channel": `sessionChannelName()`, `SESSION_CHANNEL_PATTERN`, `sessionIdOfChannel()` | Renames of `teamRoomName`, `TEAM_ROOM_PATTERN`, `teamSessionIdOf`. `TeamSessionDto.roomName` becomes `channel`. |
| The room's realtime Durable Object `r-{roomId}`   | "lobby": class `RoomLobby`, `lobbyChannelName()`, `LOBBY_CHANNEL_PATTERN`, `LobbyService`    | New.                                                                                                            |
| Quick rooms                                       | unchanged (`src/app/room/`, `RoomService`, `anonymousRoomName`)                              | `RoomService` and `RoomViewComponent` keep their names: they are the poker table, used by both.                 |

Rule of thumb for reviewers: **room** = D1 entity, **channel** = a Durable Object instance name, **lobby** = the room's channel, **session** = one sitting and its poker table.

## 2. Information architecture

### Routes

| Route                              | Page      | Notes                                                                                                                                                                                                 |
| ---------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                | Landing   | Teams panel shows "1 live" instead of "1 open session".                                                                                                                                               |
| `/team/:teamId`                    | Team page | Redesigned around the room list (section 3).                                                                                                                                                          |
| `/team/:teamId/room/:roomId`       | Room page | Lobby or live session, by the room's state. New.                                                                                                                                                      |
| `/team/:teamId/session/:sessionId` | Redirect  | Live session: replace with its room URL. Ended: replace with the room URL plus `?session=:sessionId`, which scrolls to and highlights that row in the history. Keeps old links and bookmarks working. |
| `/room/:code`, `/join/:token`      | unchanged |                                                                                                                                                                                                       |

All team routes keep `signedInGuard`. The room page loads `roomElements()` and `teamElements()` like the session page does today.

### Hierarchy

```
Landing
└── Team                       rooms list · members · invite
    └── Room                   one URL, two states
        ├── Lobby              who's here · Start session · history
        └── Live session       the poker table (RoomViewComponent)
```

## 3. Team page

Today the page is three equal cards (Sessions, Invite link, Members). The member list and the invite link are used rarely; the sessions are why people come. The redesign makes rooms the page and moves the rest out of the way.

```
← Your teams                                              (account menu)

Payments team                                  [ Invite ]  [ ⋯ ]
7 members · you're the owner

┌──────────────────────────────────────────────────────────────────┐
│ ● LIVE NOW                                                       │
│ Checkout — "Sprint 42 refinement" · 5 people            [ Join ] │
└──────────────────────────────────────────────────────────────────┘

Rooms                                                  [ + New room ]
┌──────────────────────────────────────────────────────────────────┐
│ Checkout          ● Live · 5 people                            › │
├──────────────────────────────────────────────────────────────────┤
│ General           2 waiting                                    › │
├──────────────────────────────────────────────────────────────────┤
│ Ledger (Priya)    Last session 2 Dec · 14 sessions             › │
├──────────────────────────────────────────────────────────────────┤
│ Onboarding        No sessions yet                              › │
└──────────────────────────────────────────────────────────────────┘

▸ Members (7)
▸ Archived rooms (2)
```

- **Header.** Team name and the meta line as today. `Invite` opens a dialog with the invite link, the copy button and (owner) "Create a new link": the current Invite card, moved. The `⋯` menu (`wa-dropdown`) holds Rename team (owner), Leave team, Delete team (owner). The confirm dialogs and their rules are unchanged.
- **Live now.** One line per live session, only when there is one. It is the fastest path for someone who opened the team instead of the room. `Join` is a link to the room.
- **Rooms.** Each row is one link to the room; the whole row is the target. Order is alphabetical (case-insensitive) and does not change with activity, so a room is always in the same place. Status text, first match wins:
  1. `● Live · N people` (brand colour dot)
  2. `N waiting` (someone is in the lobby)
  3. `Last session {date} · N sessions`
  4. `No sessions yet`
- **Row menu.** A `⋯` button at the end of each row: Copy link, Rename, Archive (owner), Delete (owner). The same menu is on the room page.
- **New room.** Opens a small dialog: one field, "Room name", placeholder "e.g. Checkout, or Priya's backlog", Create. On success the new row appears; no navigation (people usually create several, then share links).
- **Members.** A `wa-details`, closed by default, with the current list and its owner actions.
- **Archived rooms.** A `wa-details`, shown only when there are any. Rows link to the room (read-only history). Owner gets Unarchive in the row menu.
- **Refresh.** The page keeps its 30-second poll (`REFRESH_MS`) for counts and live state. No socket on this page in v1.

### Empty states

- **No rooms** (every room was deleted or archived): a centred block in place of the list. "No rooms yet. A room is a permanent place for one kind of estimation: a project, a product owner, a ceremony." with `Create a room`.
- **New team**: has General already, so the page is never blank. Under the list, shown until the team has a second room: "Add a room for each project or product owner. Each one keeps its own link and history."

### Landing panel

`TeamSummaryDto.openSessionCount` becomes `liveSessionCount`; the row reads "7 members · 1 live".

Later: list each team's rooms on the landing page for one-click entry.

## 4. Room page

One component, `TeamRoomPageComponent`, at one URL. What it shows is a function of the room's state, which comes from the lobby socket (section 9) with the REST detail as first paint and fallback.

| Room state                   | View                                                                     |
| ---------------------------- | ------------------------------------------------------------------------ |
| loading                      | spinner                                                                  |
| no live session              | **Lobby**                                                                |
| live session                 | **Session**                                                              |
| archived                     | **Archived** (history only)                                              |
| not found / not a member     | notice card, "Your teams" (same wording pattern as today's session page) |
| removed from team while here | notice card "You left this team"                                         |

### 4.1 Lobby

```
← Payments team                                  [ Copy link ]  [ ⋯ ]

                          Checkout
                 Waiting for a session to start

          (DK) Dana K.   (PS) Priya S.   (ME) You
                       3 people here

      ┌────────────────────────────────────────────────┐
      │ Session name (optional)                        │
      │ [ Checkout · 4 Dec                          ]  │
      │                                                │
      │              [ ▶ Start session ]               │
      │ Everyone in the room joins when you start.     │
      └────────────────────────────────────────────────┘

History
┌──────────────────────────────────────────────────────────────────┐
│ Sprint 42 refinement                                  [ Resume ] │
│ 2 Dec, 14:05 · 48 min · started by Dana                          │
├──────────────────────────────────────────────────────────────────┤
│ Checkout · 25 Nov                                     [ Resume ] │
│ 25 Nov, 14:02 · 1 h 10 min · started by Priya                    │
└──────────────────────────────────────────────────────────────────┘
                         [ Show more ]
```

- **Presence.** Everyone connected to the room, by account name, you last and labelled "You". One entry per person however many tabs they have. Initials in a circle plus the name (`wa-avatar` with `initials`; add it to `web-awesome-teams.ts`). Above 12 people show the first 11 and "+N more". Alone: "You're the first one here."
- **Start.** The name field is prefilled with `{Room name} · {day month}` in the viewer's locale and selected on focus, so Enter starts a session with a sensible name and typing replaces it. Any member can start. While the request runs the button shows its loading state; the view changes when the lobby state arrives, not when the request returns, so the person who starts sees the same transition as everyone else.
- **Copy link.** Copies the room URL. Tooltip: "This link always opens this room."
- **The move into a session.** When the state changes to live while you are in the lobby:
  1. The lobby card is replaced by "**Dana started Sprint 42 refinement.** Joining…" for about 1.2 seconds (a fade; with `prefers-reduced-motion`, no animation, same text and delay).
  2. The session view takes over. Focus moves to the session heading; a polite live region announces "Session started by Dana".
  3. If the tab is in the background, `document.title` becomes "● Session started · Checkout" until the tab is focused.
     There is no "join?" prompt and no cancel. Being in the room is the consent. The delay exists so the screen doesn't change under someone's cursor without a word of explanation.
- **Arriving when a session is live.** No transition and no lobby: straight to the session view.
- **After a session ends**, the lobby shows a dismissible line above the Start card for the rest of the visit: "**Sprint 42 refinement** ended by Dana. It's in the history below." The ended session is the first history row.

Later: browser notification or sound when a session starts in a background tab.

### 4.2 Session

```
← Payments team                    Checkout        [ End session ]

┌──────────────────────────────────────────────────────────────────┐
│  (RoomViewComponent, unchanged)                                  │
│  heading = "Checkout"   sessionLabel = "Sprint 42 refinement"    │
│  kind picker · story · cards · participants · history            │
└──────────────────────────────────────────────────────────────────┘
```

- The poker table is today's `RoomViewComponent` connected to the session channel, with `heading` = room name and `sessionLabel` = session name.
- **End session** (any member) asks first, because it now moves other people: "End this session for everyone? All 5 people go back to the Checkout lobby. You can resume it later from the history." Confirm label: "End session".
- **Leaving without ending** is the back link (to the team page) or closing the tab. There is no "back to lobby" while a session is live, because the lobby would send you straight back in. People who want to watch without voting use the existing observer toggle.
- **Session ends** (someone pressed End, or it ended by itself): the view returns to the lobby with the line described above. No "This session was closed" dead-end card any more.

### 4.3 History

Part of the lobby (and all there is in an archived room).

- Ended sessions of this room, most recently ended first, 20 per page, `Show more` loads the next page. There is no cap: everything the database has is reachable.
- Row: name; start date and time; duration (`ended − started`, rounded to minutes); "started by {name}" or "a former member". If it ended by itself: "ended automatically".
- **Resume** makes that session the room's live session again, with its votes and history intact, and moves everyone in the room into it. It is disabled with the tooltip "End the live session first" while a session is live, and absent in archived rooms.
- **Retention.** Today nothing is ever deleted: session rows stay in D1 until the team is deleted, and each session's Yjs snapshot stays in its Durable Object. Only the team page's list is capped (20 most recently closed). This spec keeps "forever" and removes the cap by paging. If a retention period is introduced later, the history footer says so: "Sessions are kept for N months."

Later: a read-only results view of an ended session (needs the session Durable Object to hand its history to the API); item counts on history rows; rename or delete a single session.

### 4.4 Archived room

Room name with an "Archived" badge, the line "This room is archived. Its history is kept." and the history list without Resume. The owner sees `Unarchive`. No lobby socket, no presence.

## 5. Flows

**Recurring meeting.** Priya's refinement invite links to the Ledger room. At 14:00 four people open it and see each other in the lobby. Priya presses Start. All five screens say "Priya started Ledger · 4 Dec. Joining…" and show the table. Sam arrives at 14:06 and lands at the table directly. At 14:50 Priya presses End, confirms, and everyone is in the lobby with the session at the top of the history.

**Two people press Start at once.** The server creates one session. The other request gets that session back (`started: false`) and both people join it. Nobody sees an error. The second person's typed name is dropped; the session can be told apart by its start time.

**Everyone wanders off.** Nobody pressed End. Thirty minutes after the last person leaves the room, the session ends itself. Next week the room opens to its lobby. If someone comes back within the thirty minutes they land in the session, which is right for a break.

**Lunch-length break.** The session ended itself. Anyone presses Resume on the top history row; everyone in the room is moved back in, with the morning's rounds intact.

**New room.** Any member: New room, name, Create, row menu, Copy link, paste into the calendar invite.

**Quick one-off.** Open General, press Enter in the Start card.

## 6. Permissions

Existing roles are `owner` (exactly one per team) and `member`. Today: any member starts, closes and reopens sessions and can copy the invite link; only the owner renames or deletes the team, replaces the invite link, removes members and transfers ownership. Rooms follow the same line: everyday actions for everyone, structure and destruction for the owner.

| Action                                | Member | Owner |
| ------------------------------------- | ------ | ----- |
| Open a room, see presence and history | yes    | yes   |
| Start, end, resume a session          | yes    | yes   |
| Create a room                         | yes    | yes   |
| Rename a room                         | yes    | yes   |
| Archive / unarchive a room            | no     | yes   |
| Delete a room (and its sessions)      | no     | yes   |

Members see owner-only menu items hidden, not disabled. A member's direct API call gets 403, a non-member's 404, as everywhere else in the API.

### Room management rules

- **Name:** 1–40 characters, trimmed, inner whitespace collapsed (same as `nameField`). Unique among the team's non-archived rooms, case-insensitive; a clash is a 409 with a field error "There's already a room called Checkout".
- **Limit:** 30 non-archived rooms per team. At the limit, New room is disabled with "Archive a room to add another".
- **Rename:** dialog like Rename team. The URL doesn't change. People in the room see the new name on the next lobby state.
- **Archive:** confirm "Archive Checkout? It leaves the room list. Its history is kept and you can unarchive it any time." If a session is live the confirm adds "The live session will end." People in the room see the archived view.
- **Unarchive:** no confirm. If the name now clashes with an active room, 409 with "Rename the other Checkout first".
- **Delete:** confirm with the count: "Delete Checkout and its 14 sessions? This can't be undone." Danger button "Delete room". People in the room get the not-found notice. Offered for archived rooms too.
- **Ordering:** alphabetical. Later: manual ordering or pinning, if teams with many rooms ask.
- General is an ordinary room after creation: it can be renamed, archived or deleted.

## 7. API changes

All under `/api`, same conventions (401 / 404 / 403, same-origin writes, GETs without side effects). Types go in `src/app/shared/team-api.ts`.

```ts
interface TeamRoomDto {
  id: string;
  teamId: string;
  name: string;
  createdAt: number;
  archivedAt: number | null;
  /** The live session, or null (lobby). */
  liveSession: TeamSessionDto | null;
  /** Distinct people connected to the room right now (lobby or session); null if unavailable. */
  present: number | null;
  sessionCount: number; // ended sessions
  lastSessionAt: number | null; // latest closedAt
}

interface TeamSessionDto {
  /* as today, plus: */ roomId: string;
  channel: string /* was roomName */;
}

interface TeamDetailDto {
  /* id, name, createdAt, role, members, invite as today */
  rooms: TeamRoomDto[]; // non-archived, by name
  archivedRooms: TeamRoomDto[]; // by name; liveSession always null
  /* openSessions, closedSessions: removed */
}

interface TeamRoomDetailDto {
  team: { id: string; name: string };
  role: TeamRole;
  room: TeamRoomDto;
  history: SessionPageDto; // first page
}
interface SessionPageDto {
  sessions: TeamSessionDto[];
  nextBefore: number | null;
}
interface StartSessionResponse {
  session: TeamSessionDto;
  started: boolean;
}
```

| Endpoint                                            | Who                                 | Result                                                                                                  |
| --------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /teams/:id`                                    | member                              | `TeamDetailDto` with rooms                                                                              |
| `POST /teams`                                       | any user                            | as today; also creates the General room                                                                 |
| `POST /teams/:id/rooms {name}`                      | member                              | 201 `TeamRoomDto`; 409 `name_taken`, 409 `room_limit`                                                   |
| `GET /teams/:id/rooms/:roomId`                      | member                              | `TeamRoomDetailDto`                                                                                     |
| `PATCH /teams/:id/rooms/:roomId {name?, archived?}` | member (`name`), owner (`archived`) | `TeamRoomDto`                                                                                           |
| `DELETE /teams/:id/rooms/:roomId`                   | owner                               | 204                                                                                                     |
| `GET /teams/:id/rooms/:roomId/sessions?before=`     | member                              | `SessionPageDto` (20, by `closedAt` desc)                                                               |
| `POST /teams/:id/rooms/:roomId/sessions {name?}`    | member                              | 201 `started: true`, or 200 `started: false` with the session that is already live; 409 `room_archived` |
| `GET /teams/:id/sessions/:sid`                      | member                              | as today plus `room: {id, name}` (the redirect route needs it)                                          |
| `POST /teams/:id/sessions/:sid/close`               | member                              | as today, then notifies the lobby                                                                       |
| `POST /teams/:id/sessions/:sid/reopen`              | member                              | as today; 409 `room_busy` if the room has another live session, 409 `room_archived`                     |
| `POST /teams/:id/sessions`                          | —                                   | 410 `gone`, message "Reload the page" (stale tabs)                                                      |

An empty or missing session name gets the server default `{room name}` (the client normally sends the prefilled, localised one).

## 8. Data model and migration

New migration `migrations/0002_rooms.sql`. Additive, as the deploy requires.

```sql
CREATE TABLE team_rooms (
  id TEXT PRIMARY KEY NOT NULL,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  archived_by TEXT
);
CREATE INDEX team_rooms_team ON team_rooms (team_id, archived_at);

ALTER TABLE team_sessions ADD COLUMN room_id TEXT REFERENCES team_rooms(id) ON DELETE CASCADE;
CREATE INDEX team_sessions_room ON team_sessions (room_id, closed_at);
```

Name uniqueness is checked in the insert/update statement (conditional on `NOT EXISTS`, like the other race-sensitive writes in `store.ts`), not by an index, because archived rooms may share names.

### Moving existing sessions

In the same migration, in this order:

1. **A General room for every team that has no room.** `created_by` = the team's `created_by`, `created_at` = the team's. Ids must match `ID_PATTERN`; in SQL: `lower(printf('%s-%s-%s-%s-%s', hex(randomblob(4)), hex(randomblob(2)), hex(randomblob(2)), hex(randomblob(2)), hex(randomblob(6))))`.
2. **Every session with `room_id IS NULL` goes to its team's oldest room.**
3. **At most one live session per room.** Teams may have several open loose sessions today (nothing ever closes them). In each room keep the most recently created open session live and close the others with `closed_at` = migration time and `closed_by` = NULL, which the UI shows as "ended automatically". They stay in the history and can be resumed.
4. `CREATE UNIQUE INDEX team_sessions_one_live ON team_sessions (room_id) WHERE closed_at IS NULL;`

Every step is written to be idempotent (`WHERE NOT EXISTS`, `WHERE room_id IS NULL`).

After this migration the kept live sessions will end themselves 30 minutes after their room is next left empty; a room nobody opens stays "Live · 0 people" on the team page until someone opens it. Acceptable for v1; the team page shows "Live · nobody here" in that case rather than "0 people".

### The deploy window

The old Worker keeps running for a moment after the migration. It can create a team without a room, or a session with `room_id` NULL. The new code therefore:

- shows the "No rooms" empty state for a team without rooms (needed anyway);
- leaves sessions with `room_id` NULL out of every query;
- ships `0003_rooms_backfill.sql` in the following deploy, repeating steps 1–3.

The old Worker's "reopen" can also hit the unique index and answer 500 during those seconds. Accepted.

### Deleting

Deleting a room cascades to its sessions in D1. The sessions' Durable Object snapshots are left behind, as they already are when a team is deleted. Later: an RPC that clears a session channel's storage.

## 9. Realtime design

### What exists

One Durable Object class, `PlanningPoker` (a `YServer`), one instance per session, named `t-{sessionId}`, reached at `/parties/planning-poker/t-{sessionId}` through `party/gate.ts` (same-origin, signed in, team member, session open). The Worker talks to it by RPC after D1 writes (`disconnect`, `participantCount`). D1 is the source of truth; the Durable Object re-checks D1 in `onConnect`.

### What is added: one lobby per room

A second Durable Object class, **`RoomLobby`**, extending partyserver's plain `Server` (no Yjs), one instance per room, named `r-{roomId}`.

- **Binding:** `RoomLobby` in `wrangler.jsonc`, with a `v2` migration (`new_sqlite_classes: ["RoomLobby"]`). partyserver routes it as party `room-lobby`, so the URL is `/parties/room-lobby/r-{roomId}`.
- **Gate:** `gatePartyRequest` accepts that second party/name shape and applies the same checks as for a session channel, with "room exists, belongs to a team the user is in, and is not archived" in place of "session is open". It sets `x-pp-user-id` and also `x-pp-user-name` (the account name from the session it already fetched, URI-encoded; client copies stripped), and replaces `_pk` as it does today.
- **Hibernation on.** The lobby holds idle sockets for minutes at a time and keeps nothing in memory that it can't rebuild: each connection's `{userId, name}` lives in connection state, the live session is read from D1.
- **The client keeps the lobby socket open for as long as the room page is open, in the lobby and during a session.** The page's view is then a function of one thing, the lobby state, and "session ended, back to the lobby" needs no special path. During a session the page holds two sockets: lobby (`r-…`) and session channel (`t-…`).

### Protocol

Server to client, JSON text frames. One message type, always the full state (it is small):

```ts
interface LobbyState {
  type: "state";
  room: { id: string; name: string };
  /** The live session to be in, or null: show the lobby. */
  session: {
    id: string;
    name: string;
    channel: string;
    startedBy: string;
    startedByName: string | null;
    startedAt: number;
  } | null;
  /** Set on the first state after a session ended, and kept until the next one starts. */
  lastEnded: { id: string; name: string; endedByName: string | null; auto: boolean } | null;
  /** Distinct people connected, by name; at most 50. */
  present: { userId: string; name: string }[];
  presentCount: number;
}
```

Sent to a connection when it opens, and to everyone when presence changes (debounced about 250 ms), when the session starts or ends, and when the room is renamed. The client derives the transition itself: `session` went from null to set while the lobby was showing means "play the joining transition". Client to server: nothing.

Close codes (in `CLOSE_CODES`): existing `removed` 4403 and `unauthorized` 4401, plus new `roomGone` 4404 for archived or deleted rooms. The client stops reconnecting on these and asks the API what happened, as the session page does today.

### How the lobby learns things

The Worker tells it, after the D1 write, by RPC, with the same retry pattern as `disconnectRooms`:

| D1 change (in `party/api/teams.ts`) | Then                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| session started or resumed          | `lobby.refresh()`                                                                                 |
| session ended                       | `disconnect` on the session channel (as today), then `lobby.refresh()`                            |
| room renamed                        | `lobby.refresh()`                                                                                 |
| room archived or deleted            | end the live session if any, then `lobby.disconnect(null, roomGone)`                              |
| member left or removed              | `lobby.disconnect(userId, removed)` for each of the team's rooms, as well as the session channels |
| team deleted                        | `lobby.disconnect(null, roomGone)` for each room                                                  |

`refresh()` carries no payload: the lobby reads the room and its live session from D1 and broadcasts. A missed or reordered RPC can therefore never leave the lobby with wrong data, only late data. Two things bound "late":

- the lobby also re-reads D1 whenever a connection opens, and broadcasts if what it finds differs from what it last sent;
- the room page re-fetches `GET …/rooms/:roomId` every 30 seconds and on socket reconnect, and treats that as lobby state if the socket hasn't said otherwise. Worst case, people are moved 30 seconds late.

Like the session channel, the lobby re-checks access in D1 inside `onConnect` after registering the socket, to close the race with a removal whose RPC already ran.

### Ending forgotten sessions

The lobby owns this, because it is the one place that knows whether anyone is at the room (everyone on the room page has a lobby socket), and it has no other use for its alarm.

- When the last connection closes and D1 says a session is live, set the alarm for 30 minutes later. When someone connects, clear it.
- On alarm: if there are still no connections and the same session is still live, close it in D1 (`closed_by` NULL), call `disconnect` on its session channel for completeness, done. Nobody is there to notify.

### Counts on the team page

`TeamRoomDto.present` comes from an RPC `lobby.presentCount()` per non-archived room, replacing today's `participantCounts` over session channels. Same failure rule: null when a lobby doesn't answer.

### Client

`LobbyService` (`src/app/services/lobby.service.ts`, provided on the room page): `connect(roomId)`, `disconnect()`, signals `state: LobbyState | null`, `status: "connecting" | "open" | "reconnecting"`, `ended: "removed" | "gone" | "unauthorized" | null`. It uses `partysocket` (already installed as a dependency of `y-partyserver`; add it to `package.json`). `RoomService` is untouched: the session view calls `connectTo(session.channel, accountName)` when `state.session` is set and `disconnect()` when it clears.

## 10. Edge cases

| Case                                                                       | Behaviour                                                                                                                                                                     |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lobby socket can't connect (offline, 503)                                  | Room page works from REST: lobby or session by the 30-second poll. A quiet line under the presence area: "Reconnecting… you may join a few seconds late." Presence shows "—". |
| Lobby says live, session channel refuses (ended a moment ago)              | Stay on "Joining…" up to 5 seconds, re-fetch the room; show whatever it says.                                                                                                 |
| Session channel closes with `sessionClosed` before the lobby state arrives | Show the lobby immediately; the lobby state confirms.                                                                                                                         |
| Start pressed while a session became live                                  | 200 with `started: false`; join it.                                                                                                                                           |
| Resume pressed while another session is live                               | 409 `room_busy`: "A session is already running in this room." The button was disabled anyway; this covers the race.                                                           |
| Same person in two tabs                                                    | One presence entry. Both tabs move together.                                                                                                                                  |
| Removed from the team while in a room                                      | Both sockets close with 4403; "You left this team" notice.                                                                                                                    |
| Room archived or deleted while people are in it                            | Live session ends; lobby closes with 4404; page re-fetches and shows the archived view or the not-found notice.                                                               |
| Room renamed while people are in it                                        | Heading updates on the next state.                                                                                                                                            |
| Signed out while waiting                                                   | 4401 or a 401 on the poll: `auth.signIn(router.url)`, returning to the same room.                                                                                             |
| Old `/team/…/session/…` link to a deleted session                          | "Session not found" notice with a link to the team.                                                                                                                           |
| Team has no rooms                                                          | Empty state on the team page (section 3).                                                                                                                                     |
| Background tab when a session starts                                       | Joins anyway; the title shows "● Session started".                                                                                                                            |
| Very long names                                                            | Room name ellipsised to one line in rows and headings; full name in `title`.                                                                                                  |
| Narrow screens                                                             | Team page rows stack name over status; header buttons collapse `Invite` into the `⋯` menu below 480 px. Lobby is a single centred column already.                             |

Accessibility: the room row is one link with an accessible name including its status ("Checkout, live, 5 people"). The live dot is never the only signal; the word "Live" is always there. Presence changes are not announced (too noisy); session start and end are, through a polite live region. The joining transition moves focus once, to the session heading.

## 11. Implementation breakdown

### Step 0: contract and renames (one person, first, small)

Merged before the packages start, so they don't collide.

1. Renames from section 1: `team-room.ts` → `team-session-view.ts` (`TeamSessionViewComponent`), `teamRoomName` → `sessionChannelName`, `TEAM_ROOM_PATTERN` → `SESSION_CHANNEL_PATTERN`, `teamSessionIdOf` → `sessionIdOfChannel`, DTO field `roomName` → `channel`. No behaviour change.
2. `src/app/shared/team-api.ts`: the DTOs and endpoints of section 7, `LOBBY_PARTY = "room-lobby"`, `LOBBY_CHANNEL_PATTERN`, `lobbyChannelName()`, `CLOSE_CODES.roomGone`, `LIMITS.roomNameMax = 40`, `LIMITS.roomsPerTeam = 30`, `LIMITS.sessionsPerPage = 20`.
3. `src/app/shared/lobby-protocol.ts`: `LobbyState` and a parser.
4. Signatures only, bodies throwing "not implemented":
   - `party/api/store.ts`: `lobbyAccess(db, roomId, userId)` → `{ teamId, member, archived, room: {id, name}, liveSession: SessionRow | null } | null`; `endSessionIfLive(db, sessionId, userId | null, now)` → boolean.
   - `party/api/rooms.ts`: `refreshLobby(env, roomId)`, `disconnectLobbies(env, roomIds, userId | null, code)`, `lobbyPresentCounts(env, roomIds)` → `Map<string, number | null>`.
   - `src/app/services/lobby.service.ts`: the class with its signals, and `src/testing/lobby-service-stub.ts`.

### Package A: data and API

Owns `migrations/`, `party/api/store.ts`, `party/api/teams.ts`, `party/worker-tests/teams.test.ts`.

1. `0002_rooms.sql` with the backfill (section 8); a worker test that seeds pre-migration data shapes (several open sessions in one team) is worth the effort here.
2. Store functions for rooms, paged history, conditional start (one live per room), `lobbyAccess`, `endSessionIfLive`; General room in `createTeam`.
3. Routes of section 7, with permissions of section 6; `teamDetail` returns rooms with `lobbyPresentCounts`.
4. Calls into `rooms.ts` after each write, per the table in section 9.
5. `0003_rooms_backfill.sql` for the following deploy.

Consumes from B: the three `rooms.ts` functions (stubbed until B lands). Provides to B: `lobbyAccess`, `endSessionIfLive`. Provides to C: the HTTP API.

### Package B: realtime

Owns `party/lobby.ts` (new), `party/gate.ts`, `party/worker.ts` (export), `wrangler.jsonc`, `party/api/rooms.ts`, `party/api/env.ts`, `src/app/services/lobby.service.ts`, `party/worker-tests/rooms.test.ts`.

1. `RoomLobby` Durable Object: connect with D1 re-check, presence from connection state, `refresh()`, `disconnect()`, `presentCount()`, the 30-minute alarm.
2. Gate: second party, `x-pp-user-name`.
3. `rooms.ts`: the three lobby functions with retries.
4. `LobbyService` on `partysocket`, with reconnect, close-code handling and the stub kept in step.
5. Tests: gate refusals for the lobby; start/end broadcasts; removal closes the socket; alarm ends an abandoned session and not an occupied one.

Consumes from A: `lobbyAccess`, `endSessionIfLive` (until A lands, B tests against a fake D1 row set or its own minimal implementation behind the same signature). Provides to C: `LobbyService`.

### Package C: frontend

Owns `src/app/teams/`, `src/app/app.routes.ts`, `src/app/services/team-api.service.ts`, `src/testing/team-api-stub.ts`, `src/app/shared/web-awesome-teams.ts`.

1. `TeamApiService` methods and the stub for the new endpoints.
2. Team page redesign (section 3): header with Invite dialog and menu, Live now, rooms list with row menu, New room / Rename dialogs, Members and Archived rooms as `wa-details`.
3. `TeamRoomPageComponent` (section 4): state machine over `LobbyService.state` plus the REST poll; lobby view; joining transition; session view wrapping `TeamSessionViewComponent` (which loses its own loading/closed/reopen states and its Close button's wording); archived view; history with paging and Resume.
4. Session redirect route.
5. Teams panel wording; register `wa-avatar`, `wa-details`, `wa-tooltip` if not already loaded.

Consumes: the HTTP API (A) through the stub, `LobbyService` (B) through its stub. Can be built and unit-tested entirely against stubs.

### Integration (everyone, last)

Run the three flows of section 5 with two browsers and two accounts under `pnpm run dev`: start from the lobby, arrive late, end; simultaneous Start; remove a member while they wait. Then check the migration against a copy of production data.

## 12. Questions for the product owner

1. **Retention.** Sessions are kept forever today, and this spec keeps that. Is there a period after which ended sessions should be deleted?
2. **Auto-end after 30 minutes empty.** Right length? Longer survives lunch without a Resume click; shorter frees the lobby sooner.
3. **Who creates rooms.** The spec lets any member create and rename rooms (owner archives and deletes). Should creation be owner-only?
