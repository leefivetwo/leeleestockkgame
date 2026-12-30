ALTER TABLE games ADD COLUMN player_key TEXT;
--> statement-breakpoint
ALTER TABLE games ADD COLUMN finished_at INTEGER;
--> statement-breakpoint
CREATE TABLE players (
  player_key TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT 'amber',
  motto TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
