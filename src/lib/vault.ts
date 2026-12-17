"use client";

// Typed, encrypted item store on top of IndexedDB persistence.
// Every payload is encrypted with the user's session key before it is written,
// and bound (as AAD) to "<kind>|<id>" so rows cannot be swapped.

import type { CryptoSession } from "./crypto-service";
import { indexedDBPersistence, type RecordKind, type StoredRecord } from "./indexeddb-persistence";

export interface NotePayload {
  title: string;
  content: string;
  projectId: string; // "" = no project
  folderId: string; // "" = no folder
  tags: string[];
  createdAt: number;
}

export interface NoteVersionPayload {
  noteId: string;
  title: string;
  content: string;
  savedAt: number;
}

export interface ProjectPayload {
  name: string;
  order: number;
}

export interface FolderPayload {
  name: string;
  projectId: string;
  order: number;
}

export type ReminderStatus = "upcoming" | "completed" | "dismissed";

export interface ReminderPayload {
  noteId: string; // "" = standalone
  title: string;
  dueDate: number;
  status: ReminderStatus;
  /** if set and in the future the reminder is snoozed until then */
  snoozedUntil?: number;
  lastNotified?: number;
  createdAt: number;
}

export interface EmailPayload {
  gmailId: string;
  threadId: string;
  subject: string;
  from: string;
  date: number;
  snippet: string;
  body: string;
  link: string;
  savedAt: number;
}

export interface PayloadByKind {
  note: NotePayload;
  "note-version": NoteVersionPayload;
  project: ProjectPayload;
  folder: FolderPayload;
  reminder: ReminderPayload;
  email: EmailPayload;
}

export type Item<K extends RecordKind> = { id: string; updatedAt: number; data: PayloadByKind[K] };

const ctx = (kind: RecordKind, id: string) => `${kind}|${id}`;

export function newId(): string {
  return crypto.randomUUID();
}

export async function putItem<K extends RecordKind>(
  session: CryptoSession,
  kind: K,
  id: string,
  data: PayloadByKind[K],
  updatedAt: number = Date.now()
): Promise<Item<K>> {
  const enc = await session.encryptJSON(data, ctx(kind, id));
  await indexedDBPersistence.putRecord({ id, kind, enc, updatedAt });
  return { id, updatedAt, data };
}

export async function decryptRecord<K extends RecordKind>(
  session: CryptoSession,
  record: StoredRecord
): Promise<Item<K> | null> {
  if (record.deleted || !record.enc) return null;
  const data = await session.decryptJSON<PayloadByKind[K]>(record.enc, ctx(record.kind, record.id));
  return { id: record.id, updatedAt: record.updatedAt, data };
}

export async function getItem<K extends RecordKind>(
  session: CryptoSession,
  kind: K,
  id: string
): Promise<Item<K> | null> {
  const rec = await indexedDBPersistence.getRecord(id);
  if (!rec || rec.kind !== kind) return null;
  return decryptRecord<K>(session, rec);
}

/** Decrypt every live item of a kind. Items that fail to decrypt are skipped and counted. */
export async function listItems<K extends RecordKind>(
  session: CryptoSession,
  kind: K
): Promise<{ items: Item<K>[]; failed: number }> {
  const records = await indexedDBPersistence.getRecordsByKind(kind);
  const items: Item<K>[] = [];
  let failed = 0;
  for (const rec of records) {
    try {
      const item = await decryptRecord<K>(session, rec);
      if (item) items.push(item);
    } catch {
      failed++;
    }
  }
  return { items, failed };
}

export async function removeItem(kind: RecordKind, id: string): Promise<void> {
  await indexedDBPersistence.deleteRecord(id, kind);
}

// ---------- key ring + small settings ----------

export const KEYRING_META = "keyring";
export const DEVICE_ID_META = "deviceId";
export const VIEW_MODE_META = "viewMode";

export type ViewMode = "card" | "compact" | "timeline";

export async function getViewMode(): Promise<ViewMode> {
  try {
    const v = await indexedDBPersistence.getMeta<ViewMode>(VIEW_MODE_META);
    return v === "compact" || v === "timeline" ? v : "card";
  } catch {
    return "card";
  }
}

export async function setViewMode(view: ViewMode): Promise<void> {
  await indexedDBPersistence.setMeta(VIEW_MODE_META, view);
}
