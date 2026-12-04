-- Team admins (docs/planning-poker/custom-kinds-ux.md, section 3.6): 'admin' becomes a value of
-- team_members.role. SQLite can't change a CHECK constraint in place, so the table is rebuilt.
--
-- NOT additive: a one-off exception, decided by the owner while the app had no users. The old
-- Worker keeps working on the rebuilt table (it only writes 'owner' and 'member'), and no row is
-- 'admin' until the new Worker makes one; requests that hit the table while it is being swapped
-- may fail for a moment. Nothing references team_members, so no foreign key points at the table
-- being dropped; its own reference to teams is recreated as it was.

PRAGMA defer_foreign_keys = on;

CREATE TABLE team_members_new (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);

INSERT INTO team_members_new (team_id, user_id, role, joined_at)
SELECT team_id, user_id, role, joined_at FROM team_members;

DROP TABLE team_members;
ALTER TABLE team_members_new RENAME TO team_members;

-- "Your teams" for a user (as in 0001).
CREATE INDEX team_members_user ON team_members (user_id);

PRAGMA defer_foreign_keys = off;
