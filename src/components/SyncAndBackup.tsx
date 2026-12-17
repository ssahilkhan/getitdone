"use client";

import { useState } from "react";
import { useSync } from "@/hooks/use-sync";
import {
  createBackup,
  isDriveConfigured,
  listBackups,
  restoreBackup,
  type BackupInfo,
} from "@/lib/google-drive-backup";

const btn =
  "px-3 py-1.5 rounded-md text-sm bg-blue-600 text-white disabled:opacity-50 disabled:cursor-not-allowed";
const btnAlt =
  "px-3 py-1.5 rounded-md text-sm border border-gray-300 text-gray-800 disabled:opacity-50 disabled:cursor-not-allowed";

function fmt(ts: number | string | null): string {
  if (ts === null) return "never";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? "unknown" : d.toLocaleString();
}

export default function SyncAndBackup() {
  const sync = useSync();
  const driveConfigured = isDriveConfigured();
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [driveMsg, setDriveMsg] = useState<string | null>(null);
  const [driveErr, setDriveErr] = useState<string | null>(null);

  async function drive(label: string, fn: () => Promise<string | void>) {
    setBusy(label);
    setDriveErr(null);
    setDriveMsg(null);
    try {
      const msg = await fn();
      if (msg) setDriveMsg(msg);
    } catch (e) {
      setDriveErr(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  const statusText = !sync.configured
    ? "Sync not configured"
    : !sync.online
      ? "Offline"
      : !sync.signedIn
        ? "Sign in to sync"
        : sync.syncing
          ? "Syncing..."
          : sync.state === "error"
            ? "Sync error"
            : "Online";

  return (
    <section className="bg-white rounded-lg p-4 shadow-sm space-y-4 text-gray-900" aria-label="Sync and backup">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Sync</h3>
          <span className="text-sm text-gray-600" role="status">{statusText}</span>
        </div>
        {!sync.configured ? (
          <p className="text-sm text-gray-600">
            Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.
          </p>
        ) : (
          <>
            <dl className="text-sm text-gray-700 grid grid-cols-2 gap-x-2">
              <dt>Last sync</dt>
              <dd>{fmt(sync.lastSyncAt)}</dd>
              <dt>Pending changes</dt>
              <dd>{sync.pending}</dd>
            </dl>
            {sync.error && <p className="text-sm text-red-600" role="alert">{sync.error}</p>}
            <button
              className={btn}
              disabled={sync.syncing || !sync.online || !sync.signedIn}
              onClick={() => void sync.syncNow()}
            >
              Sync now
            </button>
          </>
        )}
      </div>

      <div className="space-y-2 border-t pt-3">
        <h3 className="font-semibold">Google Drive backup</h3>
        {!driveConfigured ? (
          <p className="text-sm text-gray-600">
            Drive backup not configured. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID to enable encrypted backups.
          </p>
        ) : (
          <>
            <p className="text-sm text-gray-600">
              Backups stay encrypted; only your master password or recovery key can read them.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className={btn}
                disabled={busy !== null || !sync.online}
                onClick={() =>
                  drive("backup", async () => {
                    const b = await createBackup();
                    setBackups(null);
                    return `Backup saved (${b.name}).`;
                  })
                }
              >
                {busy === "backup" ? "Backing up..." : "Back up now"}
              </button>
              <button
                className={btnAlt}
                disabled={busy !== null || !sync.online}
                onClick={() =>
                  drive("list", async () => {
                    const list = await listBackups();
                    setBackups(list);
                    if (list.length === 0) return "No backups found.";
                  })
                }
              >
                {busy === "list" ? "Loading..." : "Restore..."}
              </button>
            </div>
            {backups && backups.length > 0 && (
              <ul className="text-sm divide-y border rounded-md">
                {backups.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-2 p-2">
                    <span>{fmt(b.createdTime)}</span>
                    <button
                      className={btnAlt}
                      disabled={busy !== null}
                      onClick={() =>
                        drive("restore", async () => {
                          const r = await restoreBackup(b.id);
                          return (
                            `Restored ${r.applied} record(s); ${r.skipped} kept (local is newer or same).` +
                            (r.keyringImported ? " Keyring imported; unlock with your master password." : "") +
                            (r.keyringDiffers ? " Warning: backup keyring differs from this device's." : "")
                          );
                        })
                      }
                    >
                      {busy === "restore" ? "Restoring..." : "Restore"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {driveMsg && <p className="text-sm text-green-700" role="status">{driveMsg}</p>}
            {driveErr && <p className="text-sm text-red-600" role="alert">{driveErr}</p>}
          </>
        )}
      </div>
    </section>
  );
}
