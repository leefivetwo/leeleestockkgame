# 裸K交易練習遊戲（獨立公開網站版）

這是由 Meta Muse Space 匯出並轉換為可獨立部署的 **全端公開網站** 版本：已移除原本對 Meta Muse 私有 `@hatch/space-sdk` 的依賴，保留所有原始功能、防偷看架構（台股 48 檔 + 0050 真實歷史日K僅留存在伺服器端）、SQLite 持久化存檔、頭像上傳、K錢商店與排行榜。

## 特色與架構
- **前端**：React 19 + TanStack Query + Recharts + Tailwind CSS 4（Vite 建置）
- **後端**：Bun + `bun:sqlite` + Drizzle ORM（單一 HTTP 服務同時提供 API 與靜態網頁）
- **公開訪客可直接遊玩**：每位訪客的瀏覽器會自動產生獨立玩家識別碼（存於 `localStorage`），免登入即可開局、取暱稱、賺 K錢、買外觀並共用同一個排行榜。
- **防作弊與隱私保護**：
  - 未出現的未來 K 線與真實股票身分不會傳送到前端。
  - 玩家只能存取自己的對局，無法讀取或操作他人對局。
  - `debugKmoney` 除錯功能在公開網站預設關閉（只有設定 `ADMIN_TOKEN` 並帶對應 header 才會啟用）。

## 本機執行

需要安裝 [Bun](https://bun.sh/) (1.2+)：

```bash
bun install
bun run build
bun run start
```

啟動後瀏覽 `http://localhost:3000`（健康檢查：`http://localhost:3000/healthz`）。

### 環境變數
| 變數 | 預設值 | 說明 |
| --- | --- | --- |
| `PORT` | `3000` | 伺服器監聽埠號 |
| `HOST` | `0.0.0.0` | 伺服器監聽位址 |
| `DATA_DIR` | `./data` | SQLite 資料庫與上傳頭像的資料目錄 |
| `DB_PATH` | `$DATA_DIR/luo-k.sqlite` | 自訂 SQLite 檔案路徑 |
| `BLOBS_DIR` | `$DATA_DIR/blobs` | 自訂上傳頭像目錄 |
| `ADMIN_TOKEN` | *(空)* | 選填；設定後只有帶相同 `X-Admin-Token` header 的請求可使用主人除錯功能 |

## 公開部署方式

此專案內含 `Dockerfile`、`railway.json` 與 `render.yaml`，建議使用支援 **Dockerfile + Persistent Volume（掛載 `/data`）** 的平台，這樣重啟或更新後排行榜與玩家存檔才不會遺失：

### 1. Zeabur / Railway / Render（推薦，最省事）
1. 將本資料夾推上你的 GitHub repo（`data/`、`node_modules/` 已被 `.gitignore` 排除）。
2. 在平台匯入該 GitHub repo，選擇以 **Dockerfile** 部署。
3. **掛載持久化磁碟（Volume）到 `/data`**，並設定環境變數 `DATA_DIR=/data`。
4. 取得平台提供的公開網址（可再綁定自己的網域）。

### 2. 自己的 VPS（Docker）
```bash
docker build -t luo-k-game .
docker run -d --name luo-k-game \
  -p 3000:3000 \
  -v luo-k-data:/data \
  --restart unless-stopped \
  luo-k-game
```
再於前面掛 Caddy / Nginx / Cloudflare Tunnel 即可啟用 HTTPS 公開網址。

## 備份
所有玩家資料、對局紀錄與上傳頭像都在 `DATA_DIR`（預設 `./data`，Docker 為 `/data` 磁碟區）內，定期備份該目錄即可。
