"use client";

// Manual encrypted backup/restore to the user's Google Drive (hidden appDataFolder).
// The backup contains only ciphertext records + the password-wrapped keyring, so it is
// readable only with the master password / recovery key.
// OAuth: Google Identity Services token flow, browser-only, no client secret.
// The access token is kept in memory only (never persisted).

import { isKeyring, type Keyring } from "./crypto-service";
import { indexedDBPersistence, type StoredRecord } from "./indexeddb-persistence";
import { planMerge, isValidRecord } from "./sync-merge";
import { KEYRING_META } from "./vault";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
export const BACKUP_APP = "getitdone-backup";
export const BACKUP_VERSION = 1;
const MAX_RECORDS = 200_000;
const GIS_SRC = "https://accounts.google.com/gsi/client";
const FILE_PREFIX = "getitdone-backup-";

export interface BackupPayload {
  app: typeof BACKUP_APP;
  version: number;
  createdAt: number;
  keyring: Keyring | null;
  records: StoredRecord[];
}

export interface BackupInfo {
  id: string;
  name: string;
  createdTime: string;
  size?: string;
}

export interface RestoreResult {
  applied: number;
  skipped: number; // local was newer or identical
  invalid: number;
  keyringImported: boolean;
  keyringDiffers: boolean;
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupError";
  }
}

export function getGoogleClientId(): string | null {
  return process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || null;
}
export function isDriveConfigured(): boolean {
  return getGoogleClientId() !== null;
}

// ---------- pure helpers (testable) ----------

export function buildBackup(records: StoredRecord[], keyring: Keyring | null, now = Date.now()): BackupPayload {
  return { app: BACKUP_APP, version: BACKUP_VERSION, createdAt: now, keyring, records };
}

/** Validate an untrusted parsed JSON value. Throws BackupError if malformed. */
export function parseBackup(value: unknown): BackupPayload {
  const v = value as Partial<BackupPayload> | null;
  if (!v || typeof v !== "object") throw new BackupError("Backup file is not a JSON object");
  if (v.app !== BACKUP_APP) throw new BackupError("Not a GetItDone backup file");
  if (v.version !== BACKUP_VERSION) throw new BackupError(`Unsupported backup version: ${String(v.version)}`);
  if (typeof v.createdAt !== "number") throw new BackupError("Backup is missing its creation time");
  if (!Array.isArray(v.records)) throw new BackupError("Backup has no records list");
  if (v.records.length > MAX_RECORDS) throw new BackupError("Backup has too many records");
  if (v.keyring !== null && v.keyring !== undefined && !isKeyring(v.keyring)) {
    throw new BackupError("Backup keyring is malformed");
  }
  // Refuse files where any record is malformed instead of silently dropping data.
  if (!v.records.every(isValidRecord)) throw new BackupError("Backup contains malformed records");
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    createdAt: v.createdAt,
    keyring: (v.keyring as Keyring | null | undefined) ?? null,
    records: v.records as StoredRecord[],
  };
}

// ---------- Google Identity Services ----------

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken: (o?: { prompt?: string }) => void;
}
interface GoogleGlobal {
  accounts: {
    oauth2: {
      initTokenClient: (c: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback?: (e: { type?: string; message?: string }) => void;
      }) => TokenClient;
    };
  };
}

let token: { value: string; expiresAt: number } | null = null; // memory only
let gisPromise: Promise<GoogleGlobal> | null = null;

function loadGis(): Promise<GoogleGlobal> {
  if (typeof window === "undefined") return Promise.reject(new BackupError("Browser only"));
  const w = window as unknown as { google?: GoogleGlobal };
  if (w.google?.accounts?.oauth2) return Promise.resolve(w.google);
  if (!gisPromise) {
    gisPromise = new Promise<GoogleGlobal>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = GIS_SRC;
      s.async = true;
      s.onload = () =>
        w.google?.accounts?.oauth2 ? resolve(w.google) : reject(new BackupError("Google sign-in failed to load"));
      s.onerror = () => {
        gisPromise = null;
        reject(new BackupError("Could not load Google sign-in (offline?)"));
      };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

/** Interactive consent (must be called from a user gesture). Token is cached in memory only. */
export async function connectDrive(): Promise<void> {
  const clientId = getGoogleClientId();
  if (!clientId) throw new BackupError("Google Drive is not configured (NEXT_PUBLIC_GOOGLE_CLIENT_ID missing)");
  if (token && token.expiresAt > Date.now() + 30_000) return;
  const google = await loadGis();
  const res = await new Promise<TokenResponse>((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: resolve,
      error_callback: (e) => reject(new BackupError(e.message || e.type || "Google sign-in was cancelled")),
    });
    client.requestAccessToken({ prompt: token ? "" : "consent" });
  });
  if (res.error || !res.access_token) {
    throw new BackupError(res.error_description || res.error || "Google did not return an access token");
  }
  token = { value: res.access_token, expiresAt: Date.now() + (res.expires_in ?? 3600) * 1000 };
}

export function disconnectDrive(): void {
  token = null;
}
export function isDriveConnected(): boolean {
  return !!token && token.expiresAt > Date.now();
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  await connectDrive();
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token!.value}` } });
  } catch {
    throw new BackupError("Network error talking to Google Drive");
  }
  if (res.status === 401) {
    token = null;
    throw new BackupError("Google session expired, please try again");
  }
  if (!res.ok) throw new BackupError(`Google Drive error ${res.status}`);
  return res;
}

// ---------- public API ----------

/** Upload an encrypted backup of every local record (incl. tombstones) and the keyring. */
export async function createBackup(): Promise<BackupInfo> {
  const records = await indexedDBPersistence.getAllRecords();
  const stored = await indexedDBPersistence.getMeta<unknown>(KEYRING_META);
  const keyring = isKeyring(stored) ? stored : null;
  const payload = buildBackup(records, keyring);
  const name = `${FILE_PREFIX}${new Date(payload.createdAt).toISOString().replace(/[:.]/g, "-")}.json`;

  const boundary = "gid" + Math.random().toString(36).slice(2);
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name, parents: ["appDataFolder"], mimeType: "application/json" }) +
    `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
    JSON.stringify(payload) +
    `\r\n--${boundary}--`;
  const res = await driveFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,size",
    { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body }
  );
  return (await res.json()) as BackupInfo;
}

/** Newest first. */
export async function listBackups(): Promise<BackupInfo[]> {
  const q = new URLSearchParams({
    spaces: "appDataFolder",
    orderBy: "createdTime desc",
    pageSize: "50",
    fields: "files(id,name,createdTime,size)",
  });
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?${q}`);
  const json = (await res.json()) as { files?: BackupInfo[] };
  return (json.files ?? []).filter((f) => f.name.startsWith(FILE_PREFIX));
}

/**
 * Merge a backup into local storage with the same latest-edit-wins rule as sync:
 * only records newer than the local copy are applied (and queued for sync).
 * An existing local keyring is never replaced.
 */
export async function restoreBackup(fileId: string): Promise<RestoreResult> {
  if (!/^[\w-]+$/.test(fileId)) throw new BackupError("Invalid backup id");
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await res.text());
  } catch {
    throw new BackupError("Backup file is not valid JSON");
  }
  return applyBackup(parsed);
}

/** Validate + merge an already-downloaded payload (exported for tests). */
export async function applyBackup(parsed: unknown): Promise<RestoreResult> {
  const backup = parseBackup(parsed);
  const local = await indexedDBPersistence.getAllRecords();
  const plan = planMerge(local, backup.records);
  await indexedDBPersistence.putRecords(plan.apply, true);

  let keyringImported = false;
  let keyringDiffers = false;
  const existing = await indexedDBPersistence.getMeta<unknown>(KEYRING_META);
  if (backup.keyring) {
    if (!isKeyring(existing)) {
      await indexedDBPersistence.setMeta(KEYRING_META, backup.keyring);
      keyringImported = true;
    } else if (existing.salt !== backup.keyring.salt || existing.recoverySalt !== backup.keyring.recoverySalt) {
      keyringDiffers = true; // possibly a password change since; records may be unreadable if a different vault
    }
  }
  return { applied: plan.apply.length, skipped: plan.skipped, invalid: plan.invalid, keyringImported, keyringDiffers };
}
