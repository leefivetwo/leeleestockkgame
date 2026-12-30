import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { z } from "zod";

export { z };

export type Viewer =
  | {
      source: "peer";
      museId: string;
      name?: string;
      isOwner?: false;
    }
  | {
      source: "local";
      isOwner?: boolean;
      onBehalfOf?: { museId: string; name?: string };
    }
  | {
      source: "cloudflare";
      isOwner: boolean;
    };

export interface BlobStore {
  put(key: string, bytes: Uint8Array, options?: { contentType?: string }): Promise<void>;
  getUrl(key: string): Promise<string>;
  delete(key: string): Promise<void>;
}

export interface Ctx {
  viewer?: Viewer;
  db<TSchema extends Record<string, unknown> = Record<string, unknown>>(): BunSQLiteDatabase<TSchema>;
  blobs: BlobStore;
  invalidateQueries(): void;
}

export interface ActionDefinition<
  TReq extends z.ZodTypeAny = z.ZodTypeAny,
  TRes extends z.ZodTypeAny = z.ZodTypeAny,
> {
  description?: string;
  request: TReq;
  response: TRes;
  handler: (ctx: Ctx, args: z.infer<TReq>) => Promise<z.infer<TRes>> | z.infer<TRes>;
}

export type ActionsModule = Record<string, ActionDefinition<any, any>>;

export function defineAction<TReq extends z.ZodTypeAny, TRes extends z.ZodTypeAny>(
  def: ActionDefinition<TReq, TRes>,
): ActionDefinition<TReq, TRes> {
  return def;
}
