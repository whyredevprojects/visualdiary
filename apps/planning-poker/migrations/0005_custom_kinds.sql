-- Saved voting types and which voting types each team has on (docs/planning-poker/
-- custom-kinds-ux.md, section 11). Additive: the old Worker doesn't know these tables.
-- Times are Unix epoch milliseconds.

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

-- A team's choices, as overrides of the defaults: a built-in voting type (core or plugins/) is
-- on unless a row says enabled = 0; a saved type is off unless a row says enabled = 1. A saved
-- type's row exists once its creator first turned it on in the team (added_by), and stays when
-- it is turned off, so any owner or admin can turn it back on. kind_id has no foreign key
-- (built-in ids have no row anywhere); deleting a saved type deletes its rows in the same batch.
CREATE TABLE team_kind_settings (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  kind_id TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  added_by TEXT,                       -- saved types: the creator who first turned it on here
  changed_by TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, kind_id)
);
CREATE INDEX team_kind_settings_kind ON team_kind_settings (kind_id);
