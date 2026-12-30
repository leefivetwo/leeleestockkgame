import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One practice game. The full candle series lives only on the server;
// actions return just the revealed prefix so future bars never reach
// the client (no peeking, no Y-axis leak). Trading state (cash,
// position, pending order, episodes, reviews, equity curve) is kept
// as JSON in state_json and only ever derived from revealed bars.
export const games = sqliteTable("games", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  mode: text("mode", { enum: ["intraday", "swing", "real"] }).notNull(),
  // Hidden market pattern; only revealed to the client once the game ends.
  pattern: text("pattern").notNull(),
  seed: integer("seed").notNull(),
  candlesJson: text("candles_json").notNull(),
  revealed: integer("revealed").notNull(),
  stateJson: text("state_json").notNull().default("{}"),
  finished: integer("finished").notNull().default(0),
  // Who played this game: "owner", "guest", or "peer:<museId>".
  // Null on games from before profiles existed; those count as the owner's.
  playerKey: text("player_key"),
  // When the game finished (for the weekly leaderboard); null while playing
  // and on games finished before this column existed.
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One player's public profile (nickname / avatar color / motto), keyed the
// same way as games.player_key. Stats are always computed from finished
// games, never stored, so the leaderboard can't drift from the record.
export const players = sqliteTable("players", {
  playerKey: text("player_key").primaryKey(),
  nickname: text("nickname").notNull(),
  avatar: text("avatar").notNull().default("amber"),
  // 自訂頭像：圖示（initial = 暱稱首字）、外框樣式、上傳照片的 blob key。
  // 有照片時優先顯示照片，圖示/顏色是沒照片時的樣子。
  avatarIcon: text("avatar_icon").notNull().default("initial"),
  avatarFrame: text("avatar_frame").notNull().default("none"),
  avatarBlobKey: text("avatar_blob_key"),
  // 裝備中的稱號 id（稱號目錄在 actions.ts，解鎖條件伺服器驗證）；
  // null = 不裝備。名次稱號掉名次時暫時不顯示，回到名次自動恢復。
  equippedTitle: text("equipped_title"),
  // v1.1 K錢：餘額獨立欄位（不得為負、與每局模擬本金完全分離），
  // 其餘存檔（流水帳/每日上限/連續天數/擁有物品/裝備/Boss進度/
  // 教學與引導進度/每週任務/限購紀錄）放 save_json，結構見
  // actions.ts 的 PlayerSave；遷移前舊存檔備份在 save_backup_json。
  kmoney: integer("kmoney").notNull().default(0),
  saveJson: text("save_json").notNull().default("{}"),
  saveBackupJson: text("save_backup_json"),
  motto: text("motto").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
