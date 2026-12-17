// Pure merge / validation logic shared by Supabase sync and Drive restore.
// No I/O, no browser APIs: safe to unit-test in node.

import type { StoredRecord, RecordKind } from "./indexeddb-persistence";

export const RECORD_KINDS: readonly RecordKind[] = [
  "note",
  "note-version",
  "project",
  "folder",
  "reminder",
  "email",
];

function isBlob(v: unknown): boolean {
  const b = v as { n?: unknown; c?: unknown; k?: unknown } | null;
  return !!b && typeof b.n === "string" && typeof b.c === "string" && typeof b.k === "string";
}

/** Structural check for a record coming from the server or a backup file. */
export function isValidRecord(v: unknown): v is StoredRecord {
  const r = v as Partial<StoredRecord> | null;
  if (!r || typeof r !== "object") return false;
  if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > 200) return false;
  if (!RECORD_KINDS.includes(r.kind as RecordKind)) return false;
  if (typeof r.updatedAt !== "number" || !Number.isFinite(r.updatedAt) || r.updatedAt < 0) return false;
  if (r.deleted !== undefined && typeof r.deleted !== "boolean") return false;
  if (r.deleted) return r.enc === undefined || isBlob(r.enc);
  return isBlob(r.enc);
}

/**
 * Total order on versions of one record id. Positive when `a` wins over `b`.
 * Latest `updatedAt` wins; ties break deterministically (tombstone first, then
 * lexicographic ciphertext) so every device converges on the same version.
 */
export function compareVersions(a: StoredRecord, b: StoredRecord): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? 1 : -1;
  const ad = a.deleted ? 1 : 0;
  const bd = b.deleted ? 1 : 0;
  if (ad !== bd) return ad > bd ? 1 : -1;
  const ac = `${a.enc?.k ?? ""}|${a.enc?.n ?? ""}|${a.enc?.c ?? ""}`;
  const bc = `${b.enc?.k ?? ""}|${b.enc?.n ?? ""}|${b.enc?.c ?? ""}`;
  if (ac === bc) return 0;
  return ac > bc ? 1 : -1;
}

/** True when `remote` should replace `local` (local may be absent). */
export function shouldApplyRemote(local: StoredRecord | null | undefined, remote: StoredRecord): boolean {
  return !local || compareVersions(remote, local) > 0;
}

export interface MergePlan {
  /** Remote records that must be written locally. */
  apply: StoredRecord[];
  /** Records ignored because local is newer or identical. */
  skipped: number;
  /** Records ignored because malformed. */
  invalid: number;
}

/** Decide which remote records win against the local set. Duplicate ids in `remote` collapse to the best. */
export function planMerge(local: Iterable<StoredRecord>, remote: unknown[]): MergePlan {
  const byId = new Map<string, StoredRecord>();
  for (const l of local) byId.set(l.id, l);
  const best = new Map<string, StoredRecord>();
  let invalid = 0;
  for (const r of remote) {
    if (!isValidRecord(r)) {
      invalid++;
      continue;
    }
    const cur = best.get(r.id);
    if (!cur || compareVersions(r, cur) > 0) best.set(r.id, r);
  }
  const apply: StoredRecord[] = [];
  let skipped = 0;
  for (const r of best.values()) {
    if (shouldApplyRemote(byId.get(r.id), r)) apply.push(r);
    else skipped++;
  }
  return { apply, skipped, invalid };
}

// ---------- server row mapping ----------

export interface ServerRow {
  id: string;
  kind: string;
  enc: unknown;
  updated_at: number | string;
  deleted: boolean;
  synced_at?: number | string;
}

export function toServerRow(r: StoredRecord): Omit<ServerRow, "synced_at"> {
  return { id: r.id, kind: r.kind, enc: r.enc ?? null, updated_at: r.updatedAt, deleted: !!r.deleted };
}

/** Convert a server row to a StoredRecord, or null if malformed. */
export function fromServerRow(row: unknown): StoredRecord | null {
  const r = row as Partial<ServerRow> | null;
  if (!r || typeof r !== "object") return null;
  const updatedAt = Number(r.updated_at);
  const rec: StoredRecord = {
    id: r.id as string,
    kind: r.kind as RecordKind,
    updatedAt,
    ...(r.deleted ? { deleted: true } : {}),
    ...(r.enc ? { enc: r.enc as StoredRecord["enc"] } : {}),
  };
  return isValidRecord(rec) ? rec : null;
}

/** Overlap (ms) applied to the pull cursor to tolerate commit-order races. */
export const CURSOR_OVERLAP_MS = 10_000;

export function nextCursor(prev: number, rows: { synced_at?: number | string }[]): number {
  let max = prev;
  for (const r of rows) {
    const s = Number(r.synced_at);
    if (Number.isFinite(s) && s > max) max = s;
  }
  return max;
}
