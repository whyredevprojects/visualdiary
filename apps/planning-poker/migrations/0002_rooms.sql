-- Team rooms (docs/planning-poker/rooms-ux.md, section 8). A room is a permanent place in a
-- team; every session belongs to exactly one room, and a room has at most one live session.
-- Additive: the old Worker keeps running for a moment after this migration (it may still
-- create a team without a room or a session with room_id NULL; 0003 repeats the backfill).

CREATE TABLE team_rooms (
  id TEXT PRIMARY KEY NOT NULL,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  archived_by TEXT
);

-- Name uniqueness among a team's non-archived rooms is checked by the insert/update statements
-- (archived rooms may share names), not by an index.
CREATE INDEX team_rooms_team ON team_rooms (team_id, archived_at);

ALTER TABLE team_sessions ADD COLUMN room_id TEXT REFERENCES team_rooms(id) ON DELETE CASCADE;
CREATE INDEX team_sessions_room ON team_sessions (room_id, closed_at);

-- Backfill. Every step is idempotent.

-- 1. A "General" room for every team that has none (ids in the Worker's lowercase-UUID shape).
INSERT INTO team_rooms (id, team_id, name, created_by, created_at)
SELECT lower(printf('%s-%s-%s-%s-%s', hex(randomblob(4)), hex(randomblob(2)),
         hex(randomblob(2)), hex(randomblob(2)), hex(randomblob(6)))),
       t.id, 'General', t.created_by, t.created_at
FROM teams t
WHERE NOT EXISTS (SELECT 1 FROM team_rooms r WHERE r.team_id = t.id);

-- 2. Sessions without a room go to their team's oldest room.
UPDATE team_sessions SET room_id = (
  SELECT r.id FROM team_rooms r WHERE r.team_id = team_sessions.team_id
  ORDER BY r.archived_at IS NOT NULL, r.created_at, r.id LIMIT 1
)
WHERE room_id IS NULL;

-- 3. At most one live session per room: keep the most recently created open one and end the
-- others "automatically" (closed_by NULL). Each gets a distinct closed_at (now, minus one ms per
-- newer session in the room: a count that doesn't change while this statement runs), so the
-- history's closed_at paging can't skip any of them.
UPDATE team_sessions SET
  closed_by = NULL,
  closed_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000 - (
    SELECT COUNT(*) FROM team_sessions o
    WHERE o.room_id = team_sessions.room_id
      AND (o.created_at > team_sessions.created_at
           OR (o.created_at = team_sessions.created_at AND o.id > team_sessions.id))
  )
WHERE closed_at IS NULL AND room_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM team_sessions o
    WHERE o.room_id = team_sessions.room_id AND o.closed_at IS NULL
      AND (o.created_at > team_sessions.created_at
           OR (o.created_at = team_sessions.created_at AND o.id > team_sessions.id))
  );

-- 4. One live session per room, enforced.
CREATE UNIQUE INDEX team_sessions_one_live ON team_sessions (room_id) WHERE closed_at IS NULL;
