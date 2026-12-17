"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMasterPassword } from "./use-master-password";
import {
  getLastSyncAt,
  getPendingCount,
  isSignedIn,
  isSupabaseConfigured,
  syncNow,
  type SyncResult,
  type SyncState,
} from "@/lib/supabase-sync";

export const SYNC_INTERVAL_MS = 60_000;

export interface UseSync {
  state: SyncState | "idle" | "syncing";
  online: boolean;
  signedIn: boolean;
  configured: boolean;
  pending: number;
  lastSyncAt: number | null;
  error: string | null;
  syncing: boolean;
  syncNow: () => Promise<SyncResult | null>;
}

/** Auto-syncs on `online`, every 60s, and on mount while signed in and unlocked. */
export function useSync(): UseSync {
  const { isUnlocked } = useMasterPassword();
  const [state, setState] = useState<UseSync["state"]>("idle");
  const [online, setOnline] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [pending, setPending] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const mounted = useRef(true);
  const configured = isSupabaseConfigured();

  const run = useCallback(async (): Promise<SyncResult | null> => {
    if (!isUnlocked) return null;
    setSyncing(true);
    const res = await syncNow();
    if (!mounted.current) return res;
    setSyncing(false);
    setState(res.state);
    setError(res.error ?? null);
    setPending(res.pending);
    setSignedIn(res.state !== "signed-out" && res.state !== "unconfigured");
    setLastSyncAt(await getLastSyncAt());
    return res;
  }, [isUnlocked]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Passive status (works even when locked).
  useEffect(() => {
    let cancelled = false;
    setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    (async () => {
      const [p, l, s] = await Promise.all([getPendingCount(), getLastSyncAt(), isSignedIn()]);
      if (cancelled) return;
      setPending(p);
      setLastSyncAt(l);
      setSignedIn(s);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const on = () => {
      setOnline(true);
      void run();
    };
    const off = () => {
      setOnline(false);
      setState("offline");
    };
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [run]);

  useEffect(() => {
    if (!isUnlocked) return;
    void run();
    const t = setInterval(() => void run(), SYNC_INTERVAL_MS);
    return () => clearInterval(t);
  }, [isUnlocked, run]);

  return { state, online, signedIn, configured, pending, lastSyncAt, error, syncing, syncNow: run };
}
