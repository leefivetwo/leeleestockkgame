import { Database } from "bun:sqlite";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Actions } from "./actions";
import * as schema from "./schema";
import type { BlobStore, Ctx, Viewer } from "./sdk";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), "data"));
const DB_PATH = path.resolve(process.env.DB_PATH || path.join(DATA_DIR, "luo-k.sqlite"));
const BLOBS_DIR = path.resolve(process.env.BLOBS_DIR || path.join(DATA_DIR, "blobs"));
const CLIENT_DIST = path.resolve(process.env.CLIENT_DIST || path.join(process.cwd(), "client", "dist"));
const ADMIN_TOKEN = process.env.ADMIN_TOKEN?.trim() || "";

await mkdir(DATA_DIR, { recursive: true });
await mkdir(BLOBS_DIR, { recursive: true });

// Ensure parent directory exists if DB_PATH was overridden outside DATA_DIR
await mkdir(path.dirname(DB_PATH), { recursive: true });

const sqlite = new Database(DB_PATH, { create: true });
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec("PRAGMA foreign_keys = ON;");
sqlite.exec("PRAGMA busy_timeout = 5000;");

// Idempotent schema matching drizzle/0001..0007 final state
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mode TEXT NOT NULL,
    pattern TEXT NOT NULL,
    seed INTEGER NOT NULL,
    candles_json TEXT NOT NULL,
    revealed INTEGER NOT NULL,
    state_json TEXT NOT NULL DEFAULT '{}',
    finished INTEGER NOT NULL DEFAULT 0,
    player_key TEXT,
    finished_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_games_player_key ON games(player_key);
  CREATE INDEX IF NOT EXISTS idx_games_finished ON games(finished);

  CREATE TABLE IF NOT EXISTS players (
    player_key TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT 'amber',
    avatar_icon TEXT NOT NULL DEFAULT 'initial',
    avatar_frame TEXT NOT NULL DEFAULT 'none',
    avatar_blob_key TEXT,
    equipped_title TEXT,
    kmoney INTEGER NOT NULL DEFAULT 0,
    save_json TEXT NOT NULL DEFAULT '{}',
    save_backup_json TEXT,
    motto TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

const db = drizzle(sqlite, { schema });

function safeBlobPath(key: string): string | null {
  if (!key || key.includes("\0") || key.startsWith("/") || key.includes("\\")) return null;
  const normalized = path.posix.normalize(key);
  if (normalized.startsWith("..") || normalized.includes("/../")) return null;
  if (!/^[a-zA-Z0-9._/-]+$/.test(normalized)) return null;
  const resolved = path.resolve(BLOBS_DIR, normalized);
  if (!resolved.startsWith(BLOBS_DIR + path.sep)) return null;
  return resolved;
}

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".map": "application/json",
};

const blobs: BlobStore = {
  async put(key, bytes) {
    const filePath = safeBlobPath(key);
    if (!filePath) throw new Error("Invalid blob key");
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, bytes);
  },
  async getUrl(key) {
    return `/api/blobs/${key.split("/").map(encodeURIComponent).join("/")}`;
  },
  async delete(key) {
    const filePath = safeBlobPath(key);
    if (!filePath) return;
    try {
      await unlink(filePath);
    } catch {
      // Ignore missing blob files
    }
  },
};

function resolveViewer(req: Request): Viewer {
  const adminHeader = req.headers.get("x-admin-token")?.trim() || "";
  if (ADMIN_TOKEN && adminHeader && adminHeader === ADMIN_TOKEN) {
    return { source: "local", isOwner: true };
  }

  const rawPlayerId = req.headers.get("x-player-id")?.trim() || "";
  if (/^[a-zA-Z0-9_-]{16,64}$/.test(rawPlayerId)) {
    return {
      source: "peer",
      museId: rawPlayerId,
      name: "交易玩家",
      isOwner: false,
    };
  }

  // Fallback for unauthenticated read-only probes without a player ID header
  return { source: "cloudflare", isOwner: false };
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function securityHeaders(): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
  };
}

async function handleAction(req: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: "無效的請求格式" }, 400, securityHeaders());
  }

  if (!payload || typeof payload !== "object") {
    return jsonResponse({ error: "請求內容格式錯誤" }, 400, securityHeaders());
  }

  const { action, args } = payload as { action?: unknown; args?: unknown };
  if (typeof action !== "string" || !Object.prototype.hasOwnProperty.call(Actions, action)) {
    return jsonResponse({ error: "找不到這個操作" }, 404, securityHeaders());
  }

  const def = Actions[action as keyof typeof Actions];
  const parsed = def.request.safeParse(args ?? {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return jsonResponse(
      { error: firstIssue?.message || "輸入資料格式不正確" },
      400,
      securityHeaders(),
    );
  }

  let shouldInvalidate = false;
  const ctx: Ctx = {
    viewer: resolveViewer(req),
    db: () => db as any,
    blobs,
    invalidateQueries() {
      shouldInvalidate = true;
    },
  };

  try {
    const result = await def.handler(ctx, parsed.data as any);
    const headers: Record<string, string> = { ...securityHeaders() };
    if (shouldInvalidate) headers["X-Invalidate-Queries"] = "1";
    return jsonResponse(result, 200, headers);
  } catch (err) {
    const message = err instanceof Error ? err.message : "伺服器處理失敗，請稍後再試";
    return jsonResponse({ error: message }, 400, securityHeaders());
  }
}

async function handleBlob(pathname: string): Promise<Response> {
  const rawKey = pathname
    .slice("/api/blobs/".length)
    .split("/")
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return "";
      }
    })
    .join("/");

  const filePath = safeBlobPath(rawKey);
  if (!filePath) {
    return new Response("Not Found", { status: 404, headers: securityHeaders() });
  }

  try {
    const data = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || "application/octet-stream";
    return new Response(data, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
        ...securityHeaders(),
      },
    });
  } catch {
    return new Response("Not Found", { status: 404, headers: securityHeaders() });
  }
}

async function handleStatic(pathname: string): Promise<Response> {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const normalized = path.posix.normalize(rel);
  if (normalized.startsWith("..") || normalized.includes("\0")) {
    return new Response("Forbidden", { status: 403, headers: securityHeaders() });
  }

  const candidate = path.resolve(CLIENT_DIST, normalized);
  if (!candidate.startsWith(CLIENT_DIST + path.sep) && candidate !== CLIENT_DIST) {
    return new Response("Forbidden", { status: 403, headers: securityHeaders() });
  }

  const file = Bun.file(candidate);
  if (await file.exists()) {
    const ext = path.extname(candidate).toLowerCase();
    const isAsset = normalized.startsWith("assets/");
    return new Response(file, {
      status: 200,
      headers: {
        "Content-Type": MIME_BY_EXT[ext] || file.type || "application/octet-stream",
        "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
        ...securityHeaders(),
      },
    });
  }

  // SPA fallback for non-file routes
  const indexFile = Bun.file(path.join(CLIENT_DIST, "index.html"));
  if (await indexFile.exists()) {
    return new Response(indexFile, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
        ...securityHeaders(),
      },
    });
  }

  return new Response("Client build not found. Run `bun run build` first.", {
    status: 500,
    headers: securityHeaders(),
  });
}

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  maxRequestBodySize: 2 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    if (pathname === "/healthz") {
      return jsonResponse({ ok: true, time: new Date().toISOString() }, 200, securityHeaders());
    }

    if ((pathname === "/actions" || pathname === "/api/actions") && req.method === "POST") {
      return handleAction(req);
    }

    if (pathname.startsWith("/api/blobs/") && (req.method === "GET" || req.method === "HEAD")) {
      return handleBlob(pathname);
    }

    if (req.method === "GET" || req.method === "HEAD") {
      return handleStatic(pathname);
    }

    return new Response("Method Not Allowed", { status: 405, headers: securityHeaders() });
  },
});

console.log(`裸K交易練習遊戲 server listening at http://${server.hostname}:${server.port}`);
console.log(`SQLite DB: ${DB_PATH}`);
console.log(`Blobs dir: ${BLOBS_DIR}`);
console.log(`Static dir: ${CLIENT_DIST}`);
