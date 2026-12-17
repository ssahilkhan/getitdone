"use client";

// Local persistence for getitdone (IndexedDB).
//
// This layer stores only opaque data: encrypted blobs plus the minimum plaintext
// needed to sync (id, kind, timestamps, deleted flag). Encryption/decryption is
// done by `vault.ts` before/after calling into here.
//
// Stores
//   records : one row per item (note, project, folder, reminder, email, ...)
//   meta    : small key/value entries (keyring, view mode, sync cursor, ...)
//   outbox  : ids of records changed locally and not yet pushed to the server

import type { EncryptedBlob } from "./crypto-service";

const DB_NAME = "getitdone-db";
const DB_VERSION = 6;

export type RecordKind =
  | "note"
  | "note-version"
  | "project"
  | "folder"
  | "reminder"
  | "email";

export interface StoredRecord {
  id: string;
  kind: RecordKind;
  /** Encrypted JSON payload. Absent for tombstones. */
  enc?: EncryptedBlob;
  /** ms since epoch of the last edit — used for latest-edit-wins conflicts */
  updatedAt: number;
  /** tombstone: record was deleted (kept so deletes can sync) */
  deleted?: boolean;
}

export class IndexedDBError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IndexedDBError";
  }
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new IndexedDBError("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new IndexedDBError("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new IndexedDBError("IndexedDB transaction aborted"));
  });
}

export class IndexedDBPersistence {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly name: string = DB_NAME) {}

  /** Open (once) and return the database. Safe to call repeatedly. */
  private db(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === "undefined") {
      return Promise.reject(new IndexedDBError("IndexedDB is not available in this environment"));
    }
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        // Earlier prototypes used incompatible stores that never held usable
        // data (writes failed), so rebuild from scratch.
        for (const store of Array.from(db.objectStoreNames)) db.deleteObjectStore(store);
        const records = db.createObjectStore("records", { keyPath: "id" });
        records.createIndex("byKind", "kind", { unique: false });
        db.createObjectStore("meta", { keyPath: "key" });
        db.createObjectStore("outbox", { keyPath: "id" });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error ?? new IndexedDBError("Could not open IndexedDB"));
      };
      request.onblocked = () => {
        this.dbPromise = null;
        reject(new IndexedDBError("IndexedDB upgrade blocked by another open tab"));
      };
    });
    return this.dbPromise;
  }

  // ---------- records ----------

  /** Insert or replace a record. `queueSync` adds it to the outbox (default true). */
  async putRecord(record: StoredRecord, queueSync = true): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(["records", "outbox"], "readwrite");
    tx.objectStore("records").put(record);
    if (queueSync) tx.objectStore("outbox").put({ id: record.id, queuedAt: Date.now() });
    await txDone(tx);
  }

  async putRecords(records: StoredRecord[], queueSync = true): Promise<void> {
    if (records.length === 0) return;
    const db = await this.db();
    const tx = db.transaction(["records", "outbox"], "readwrite");
    for (const r of records) {
      tx.objectStore("records").put(r);
      if (queueSync) tx.objectStore("outbox").put({ id: r.id, queuedAt: Date.now() });
    }
    await txDone(tx);
  }

  async getRecord(id: string): Promise<StoredRecord | null> {
    const db = await this.db();
    const row = await reqToPromise(db.transaction("records").objectStore("records").get(id));
    return (row as StoredRecord | undefined) ?? null;
  }

  /** Live (non-deleted) records of one kind. */
  async getRecordsByKind(kind: RecordKind): Promise<StoredRecord[]> {
    const db = await this.db();
    const rows = await reqToPromise(
      db.transaction("records").objectStore("records").index("byKind").getAll(kind)
    );
    return (rows as StoredRecord[]).filter((r) => !r.deleted);
  }

  /** Every record including tombstones (for sync / backup). */
  async getAllRecords(): Promise<StoredRecord[]> {
    const db = await this.db();
    return (await reqToPromise(db.transaction("records").objectStore("records").getAll())) as StoredRecord[];
  }

  /** Delete = replace by a tombstone so the deletion can sync to other devices. */
  async deleteRecord(id: string, kind: RecordKind): Promise<void> {
    await this.putRecord({ id, kind, deleted: true, updatedAt: Date.now() });
  }

  /** Permanently remove a record (used after a tombstone has synced, or on reset). */
  async purgeRecord(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(["records", "outbox"], "readwrite");
    tx.objectStore("records").delete(id);
    tx.objectStore("outbox").delete(id);
    await txDone(tx);
  }

  // ---------- outbox ----------

  async getOutboxIds(): Promise<string[]> {
    const db = await this.db();
    const rows = (await reqToPromise(db.transaction("outbox").objectStore("outbox").getAll())) as {
      id: string;
    }[];
    return rows.map((r) => r.id);
  }

  async clearOutbox(ids?: string[]): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("outbox", "readwrite");
    if (ids) ids.forEach((id) => tx.objectStore("outbox").delete(id));
    else tx.objectStore("outbox").clear();
    await txDone(tx);
  }

  // ---------- meta ----------

  async getMeta<T = unknown>(key: string): Promise<T | null> {
    const db = await this.db();
    const row = (await reqToPromise(db.transaction("meta").objectStore("meta").get(key))) as
      | { key: string; value: T }
      | undefined;
    return row ? row.value : null;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put({ key, value });
    await txDone(tx);
  }

  async deleteMeta(key: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").delete(key);
    await txDone(tx);
  }

  /** Remove everything (sign-out on a shared device / reset). */
  async clearAll(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(["records", "meta", "outbox"], "readwrite");
    tx.objectStore("records").clear();
    tx.objectStore("meta").clear();
    tx.objectStore("outbox").clear();
    await txDone(tx);
  }
}

export const indexedDBPersistence = new IndexedDBPersistence();
