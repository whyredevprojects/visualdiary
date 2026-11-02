-- One arrow per pair of entries, whichever direction it points.
-- Hand-written: drizzle-kit cannot generate expression indexes.
CREATE UNIQUE INDEX `links_pair_unique` ON `links` (min(`from_entry_id`, `to_entry_id`), max(`from_entry_id`, `to_entry_id`));
