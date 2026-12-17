"use client";

import { useCallback, useEffect, useState } from "react";
import { useMasterPassword } from "./use-master-password";
import {
  disconnectGmail, getGmailStatus, GmailAuthError, startGmailAuth, syncGmail,
  type GmailStatus, type SyncResult,
} from "@/lib/gmail-service";

export function useGmail() {
  const { session } = useMasterPassword();
  const [status, setStatus] = useState<GmailStatus | "loading">("loading");
  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);

  const refreshStatus = useCallback(async () => {
    if (!session) return;
    try {
      setStatus(await getGmailStatus(session));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to read Gmail status");
    }
  }, [session]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const connect = useCallback(() => {
    setError(null);
    try { startGmailAuth(); } catch (e) { setError(e instanceof Error ? e.message : "Could not start Gmail sign-in"); }
  }, []);

  const disconnect = useCallback(async () => {
    await disconnectGmail(session);
    setStatus("disconnected");
    setLastResult(null);
  }, [session]);

  const sync = useCallback(async (opts: { query?: string; maxResults?: number } = {}) => {
    if (!session) return null;
    setSyncing(true);
    setError(null);
    setProgress({ done: 0, total: 0 });
    try {
      const r = await syncGmail(session, { ...opts, onProgress: (done, total) => setProgress({ done, total }) });
      setLastResult(r);
      window.dispatchEvent(new CustomEvent("gmail-synced"));
      return r;
    } catch (e) {
      if (e instanceof GmailAuthError) setStatus("expired");
      setError(e instanceof Error ? e.message : "Sync failed");
      return null;
    } finally {
      setSyncing(false);
      setProgress(null);
    }
  }, [session]);

  return { status, syncing, progress, error, lastResult, connect, disconnect, sync, refreshStatus };
}
