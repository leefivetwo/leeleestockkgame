CREATE TABLE games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL,
  pattern TEXT NOT NULL,
  seed INTEGER NOT NULL,
  candles_json TEXT NOT NULL,
  revealed INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
DROP TABLE entries;
