-- Teams, their members, their invite link and their planning sessions.
-- Users live in the shared identity database (ACCOUNTS_DB), so user ids here
-- are plain text with no foreign key; every query is scoped by membership.
-- Times are Unix epoch milliseconds.

CREATE TABLE teams (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE team_members (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);

-- "Your teams" for a user.
CREATE INDEX team_members_user ON team_members (user_id);

-- One reusable invite link per team. The token is stored as is (it is a
-- revocable capability, and every member can copy the link at any time);
-- regenerating replaces the row, so the old link stops working.
CREATE TABLE team_invites (
  team_id TEXT PRIMARY KEY NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- A planning session (one room) of a team. Open while closed_at is NULL.
CREATE TABLE team_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT
);

CREATE INDEX team_sessions_team ON team_sessions (team_id, closed_at);
