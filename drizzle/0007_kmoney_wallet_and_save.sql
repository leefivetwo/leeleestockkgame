ALTER TABLE players ADD COLUMN kmoney integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN save_json text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN save_backup_json text;
