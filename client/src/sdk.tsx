import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

export const spaceQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const PLAYER_ID_KEY = "luo_k_player_id";

function generatePlayerId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `p_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let out = "p_";
  for (let i = 0; i < 32; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function getOrCreatePlayerId(): string {
  if (typeof window === "undefined") return "p_ssr_placeholder_00000000";
  try {
    const existing = window.localStorage.getItem(PLAYER_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{16,64}$/.test(existing)) {
      return existing;
    }
    const created = generatePlayerId();
    window.localStorage.setItem(PLAYER_ID_KEY, created);
    return created;
  } catch {
    return generatePlayerId();
  }
}

type ActionDefLike = {
  handler: (ctx: any, args: any) => any;
};

type ActionsLike = Record<string, ActionDefLike>;

export type ApiRequest<
  TClient,
  TName extends keyof TClient,
> = TClient[TName] extends (args: infer TArgs) => any ? TArgs : never;

export type ApiResponse<
  TClient,
  TName extends keyof TClient,
> = TClient[TName] extends (args: any) => Promise<infer TRes> ? TRes : never;

export type ActionClient<TActions extends ActionsLike> = {
  [K in keyof TActions]: (
    args: Parameters<TActions[K]["handler"]>[1],
  ) => Promise<Awaited<ReturnType<TActions[K]["handler"]>>>;
};

export function createActionClient<TActions extends ActionsLike>(
  endpoint = "./actions",
): ActionClient<TActions> {
  return new Proxy({} as ActionClient<TActions>, {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      return async (args: unknown) => {
        const playerId = getOrCreatePlayerId();
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Player-Id": playerId,
          },
          body: JSON.stringify({ action: prop, args: args ?? {} }),
        });

        let data: unknown = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }

        if (!res.ok) {
          const message =
            data && typeof data === "object" && "error" in data && typeof (data as any).error === "string"
              ? (data as any).error
              : `請求失敗（${res.status}）`;
          throw new Error(message);
        }

        if (res.headers.get("X-Invalidate-Queries") === "1") {
          void spaceQueryClient.invalidateQueries();
        }

        return data;
      };
    },
  });
}

export function OneScreen({
  maxWidth = "1600px",
  className = "",
  children,
}: {
  maxWidth?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`mx-auto flex h-dvh w-full flex-col overflow-hidden ${className}`}
      style={{ maxWidth }}
    >
      {children}
    </div>
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
