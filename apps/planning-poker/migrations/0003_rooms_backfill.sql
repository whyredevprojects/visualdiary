-- Repeats the backfill of 0002_rooms.sql for what the old Worker wrote during that deploy: a team
-- created without a room, or a session created with room_id NULL. Idempotent. The unique index
-- team_sessions_one_live exists by now, so sessions that can't be live in their room are ended
-- before they are moved in.

-- 1. A "General" room for every team that has none.
INSERT INTO team_rooms (id, team_id, name, created_by, created_at)
SELECT lower(printf('%s-%s-%s-%s-%s', hex(randomblob(4)), hex(randomblob(2)),
         hex(randomblob(2)), hex(randomblob(2)), hex(randomblob(6)))),
       t.id, 'General', t.created_by, t.created_at
FROM teams t
WHERE NOT EXISTS (SELECT 1 FROM team_rooms r WHERE r.team_id = t.id);

-- 2. End (closed_by NULL: "ended automatically") every open session without a room that can't
-- become its room's live session: all but the team's most recently created one, and that one
-- too if the room it goes to already has a live session or is archived. Distinct closed_at
-- values (one ms per newer room-less session of the team) keep the history's paging exact.
UPDATE team_sessions SET
  closed_by = NULL,
  closed_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000 - (
    SELECT COUNT(*) FROM team_sessions o
    WHERE o.team_id = team_sessions.team_id AND o.room_id IS NULL
      AND (o.created_at > team_sessions.created_at
           OR (o.created_at = team_sessions.created_at AND o.id > team_sessions.id))
  )
WHERE room_id IS NULL AND closed_at IS NULL
  AND (
    EXISTS (
      SELECT 1 FROM team_sessions o
      WHERE o.team_id = team_sessions.team_id AND o.room_id IS NULL AND o.closed_at IS NULL
        AND (o.created_at > team_sessions.created_at
             OR (o.created_at = team_sessions.created_at AND o.id > team_sessions.id))
    )
    OR EXISTS (
      SELECT 1 FROM team_rooms r
      WHERE r.id = (
          SELECT r2.id FROM team_rooms r2 WHERE r2.team_id = team_sessions.team_id
          ORDER BY r2.archived_at IS NOT NULL, r2.created_at, r2.id LIMIT 1
        )
        AND (r.archived_at IS NOT NULL
             OR EXISTS (SELECT 1 FROM team_sessions l
                        WHERE l.room_id = r.id AND l.closed_at IS NULL))
    )
  );

-- 3. Sessions without a room go to their team's oldest room (an active one when there is one).
UPDATE team_sessions SET room_id = (
  SELECT r.id FROM team_rooms r WHERE r.team_id = team_sessions.team_id
  ORDER BY r.archived_at IS NOT NULL, r.created_at, r.id LIMIT 1
)
WHERE room_id IS NULL;
