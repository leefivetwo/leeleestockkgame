ALTER TABLE games ADD COLUMN state_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN finished INTEGER NOT NULL DEFAULT 0;
