ALTER TABLE players ADD COLUMN avatar_icon TEXT NOT NULL DEFAULT 'initial';
--> statement-breakpoint
ALTER TABLE players ADD COLUMN avatar_frame TEXT NOT NULL DEFAULT 'none';
--> statement-breakpoint
ALTER TABLE players ADD COLUMN avatar_blob_key TEXT;
