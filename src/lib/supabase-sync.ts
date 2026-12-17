"use client";

// Cross-device sync of ENCRYPTED records through Supabase.
// Only ciphertext (`enc`) and the password-wrapped keyring leave the device.
// Schema + RLS + conditional upsert RPCs: supabase/schema.sql (proposed, not applied).

import type { SupabaseClient } from "@supabase/supabase-js";
import { isKeyring, type Keyring } from "./crypto-service";
import { indexedDBPersistence } from "./indexeddb-persistence";
import {
  CURSOR_OVERLAP_MS,
  fromServerRow,
  nextCursor,
  planMerge,
  toServerRow,
} from "./sync-merge";

export const SYNC_CURSOR_META = "sync-cursor";
export const LAST_SYNC_META = "last-sync-at";
const PUSH_BATCH = 200;
const PULL_PAGE = 500;

export type SyncState =
  | "unconfigured" // Supabase env missing
  | "signed-out"
  | "offline"
  | "ok"
  | "error";

export interface SyncResult {
  state: SyncState;
  pushed: number;
  pulled: number; // remote records applied locally
  pending: number; // outbox size after sync
  error?: string;
}

export function isSupabaseConfigured(): boolean {
  return !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
}

async function getClient(): Promise<SupabaseClient | null> {
  if (typeof window === "undefined" || !isSupabaseConfigured()) return null;
  const mod = await import("./supabase-client");
  return mod.supabase as unknown as SupabaseClient;
}

async function getUserId(client: SupabaseClient): Promise<string | null> {
  try {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export async function getPendingCount(): Promise<number> {
  try {
    return (await indexedDBPersistence.getOutboxIds()).length;
  } catch {
    return 0;
  }
}

export async function getLastSyncAt(): Promise<number | null> {
  try {
    return await indexedDBPersistence.getMeta<number>(LAST_SYNC_META);
  } catch {
    return null;
  }
}

let inFlight: Promise<SyncResult> | null = null;

/** Run one push+pull cycle. Concurrent calls share the same run. Never throws. */
export function syncNow(): Promise<SyncResult> {
  if (!inFlight) {
    inFlight = runSync().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function runSync(): Promise<SyncResult> {
  const base: SyncResult = { state: "ok", pushed: 0, pulled: 0, pending: 0 };
  try {
    base.pending = await getPendingCount();
    const client = await getClient();
    if (!client) return { ...base, state: "unconfigured" };
    if (isOffline()) return { ...base, state: "offline" };
    const uid = await getUserId(client);
    if (!uid) return { ...base, state: isOffline() ? "offline" : "signed-out" };

    // ---- push ----
    const outbox = await indexedDBPersistence.getOutboxIds();
    if (outbox.length > 0) {
      const all = new Map((await indexedDBPersistence.getAllRecords()).map((r) => [r.id, r]));
      for (let i = 0; i < outbox.length; i += PUSH_BATCH) {
        const ids = outbox.slice(i, i + PUSH_BATCH);
        const rows = ids.map((id) => all.get(id)).filter((r): r is NonNullable<typeof r> => !!r).map(toServerRow);
        if (rows.length > 0) {
          // Server only overwrites rows whose updated_at <= incoming (see push_records).
          const { error } = await client.rpc("push_records", { rows });
          if (error) throw new Error(error.message);
        }
        // Rejected (stale) rows are fixed by the pull below, which brings the newer server version.
        // Only dequeue ids not edited again while the push was in flight.
        const settled: string[] = [];
        for (const id of ids) {
          const sent = all.get(id);
          const now = await indexedDBPersistence.getRecord(id);
          if (!sent || (now && now.updatedAt === sent.updatedAt)) settled.push(id);
        }
        await indexedDBPersistence.clearOutbox(settled);
        base.pushed += rows.length;
      }
    }

    // ---- pull ----
    const prev = (await indexedDBPersistence.getMeta<number>(SYNC_CURSOR_META)) ?? 0;
    const from = Math.max(0, prev - CURSOR_OVERLAP_MS);
    let cursor = prev;
    for (let offset = 0; ; offset += PULL_PAGE) {
      const { data, error } = await client
        .from("records")
        .select("id,kind,enc,updated_at,deleted,synced_at")
        .gt("synced_at", from)
        .order("synced_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + PULL_PAGE - 1);
      if (error) throw new Error(error.message);
      const rows = data ?? [];
      const remote = rows.map(fromServerRow).filter((r) => r !== null);
      const local = await indexedDBPersistence.getAllRecords();
      const plan = planMerge(local, remote);
      if (plan.apply.length > 0) {
        await indexedDBPersistence.putRecords(plan.apply, false);
        // A newer remote version supersedes any queued local edit for the same id.
        await indexedDBPersistence.clearOutbox(plan.apply.map((r) => r.id));
        base.pulled += plan.apply.length;
      }
      cursor = nextCursor(cursor, rows);
      if (rows.length < PULL_PAGE) break;
    }
    await indexedDBPersistence.setMeta(SYNC_CURSOR_META, cursor);
    await indexedDBPersistence.setMeta(LAST_SYNC_META, Date.now());
    base.pending = await getPendingCount();
    return base;
  } catch (e) {
    // Network failures leave the outbox for rows not yet confirmed untouched.
    const offline = isOffline() || (e instanceof TypeError && /fetch|network/i.test(e.message));
    return {
      ...base,
      state: offline ? "offline" : "error",
      pending: await getPendingCount(),
      error: e instanceof Error ? e.message : "Sync failed",
    };
  }
}

// ---------- keyring (new-device bootstrap) ----------

/** Upload the (already password/recovery-wrapped) keyring. Returns an error message or null. */
export async function uploadKeyring(keyring: Keyring): Promise<string | null> {
  const client = await getClient();
  if (!client) return "Supabase is not configured";
  if (!(await getUserId(client))) return "Not signed in";
  if (!isKeyring(keyring)) return "Invalid keyring";
  const { error } = await client.rpc("push_keyring", { k: keyring, ts: keyring.updatedAt });
  return error ? error.message : null;
}

/** Fetch the wrapped keyring for the signed-in user; null if none (or not available). */
export async function downloadKeyring(): Promise<{ keyring: Keyring | null; error?: string }> {
  const client = await getClient();
  if (!client) return { keyring: null, error: "Supabase is not configured" };
  const uid = await getUserId(client);
  if (!uid) return { keyring: null, error: "Not signed in" };
  const { data, error } = await client.from("keyrings").select("keyring").eq("user_id", uid).maybeSingle();
  if (error) return { keyring: null, error: error.message };
  if (!data) return { keyring: null };
  return isKeyring(data.keyring) ? { keyring: data.keyring } : { keyring: null, error: "Server keyring is malformed" };
}

export async function isSignedIn(): Promise<boolean> {
  const client = await getClient();
  return !!client && !!(await getUserId(client));
}
