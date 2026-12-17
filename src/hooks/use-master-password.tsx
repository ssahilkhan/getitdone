"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  changeMasterPassword,
  createKeyring,
  generateDeviceId,
  isKeyring,
  recoverKeyring,
  unlockKeyring,
  WrongPasswordError,
  type CryptoSession,
  type Keyring,
} from "@/lib/crypto-service";
import { indexedDBPersistence } from "@/lib/indexeddb-persistence";
import { DEVICE_ID_META, KEYRING_META } from "@/lib/vault";
import { uploadKeyring } from "@/lib/supabase-sync";

export const AUTO_LOCK_MS = 15 * 60 * 1000;

export type VaultStatus = "loading" | "needs-setup" | "locked" | "unlocked" | "error";

interface MasterPasswordContextValue {
  status: VaultStatus;
  isUnlocked: boolean;
  error: string | null;
  session: CryptoSession | null;
  deviceId: string;
  keyring: Keyring | null;
  /** First-time setup. Resolves with the recovery key to show to the user once. */
  setup: (masterPassword: string) => Promise<string>;
  unlock: (masterPassword: string) => Promise<boolean>;
  recover: (recoveryKey: string, newMasterPassword: string) => Promise<boolean>;
  changePassword: (current: string, next: string) => Promise<boolean>;
  /** Install a keyring downloaded from the server (new device). */
  importKeyring: (keyring: Keyring) => Promise<void>;
  lock: () => void;
}

const MasterPasswordContext = createContext<MasterPasswordContextValue | null>(null);

async function loadDeviceId(): Promise<string> {
  const existing = await indexedDBPersistence.getMeta<string>(DEVICE_ID_META);
  if (existing) return existing;
  const id = generateDeviceId();
  await indexedDBPersistence.setMeta(DEVICE_ID_META, id);
  return id;
}

export function MasterPasswordProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<VaultStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<CryptoSession | null>(null);
  const [keyring, setKeyring] = useState<Keyring | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const lastActivity = useRef(Date.now());

  // Load device id + keyring on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const id = await loadDeviceId();
        const stored = await indexedDBPersistence.getMeta<Keyring>(KEYRING_META);
        if (cancelled) return;
        setDeviceId(id);
        if (isKeyring(stored)) {
          setKeyring(stored);
          setStatus("locked");
        } else {
          setStatus("needs-setup");
        }
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Could not open local storage");
        setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const lock = useCallback(() => {
    setSession(null);
    setStatus((s) => (s === "unlocked" ? "locked" : s));
  }, []);

  // Auto-lock after inactivity
  useEffect(() => {
    if (status !== "unlocked") return;
    lastActivity.current = Date.now();
    const touch = () => {
      lastActivity.current = Date.now();
    };
    const events = ["mousemove", "keydown", "click", "touchstart", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivity.current > AUTO_LOCK_MS) lock();
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      window.clearInterval(timer);
    };
  }, [status, lock]);

  const persistKeyring = useCallback(async (next: Keyring) => {
    await indexedDBPersistence.setMeta(KEYRING_META, next);
    setKeyring(next);
    // Best effort: the wrapped keyring is safe to store server-side and lets new devices sign in.
    void uploadKeyring(next).catch(() => undefined);
  }, []);

  const setup = useCallback(
    async (masterPassword: string) => {
      const result = await createKeyring(masterPassword, deviceId);
      await persistKeyring(result.keyring);
      setSession(result.session);
      setStatus("unlocked");
      return result.recoveryKey;
    },
    [deviceId, persistKeyring]
  );

  const unlock = useCallback(
    async (masterPassword: string) => {
      if (!keyring) return false;
      try {
        const s = await unlockKeyring(keyring, masterPassword, deviceId);
        setSession(s);
        setStatus("unlocked");
        setError(null);
        void uploadKeyring(keyring).catch(() => undefined);
        return true;
      } catch (e) {
        if (!(e instanceof WrongPasswordError)) console.error("Unlock failed:", e);
        return false;
      }
    },
    [keyring, deviceId]
  );

  const recover = useCallback(
    async (recoveryKey: string, newMasterPassword: string) => {
      if (!keyring) return false;
      try {
        const result = await recoverKeyring(keyring, recoveryKey, newMasterPassword, deviceId);
        await persistKeyring(result.keyring);
        setSession(result.session);
        setStatus("unlocked");
        return true;
      } catch (e) {
        if (!(e instanceof WrongPasswordError)) console.error("Recovery failed:", e);
        return false;
      }
    },
    [keyring, deviceId, persistKeyring]
  );

  const changePassword = useCallback(
    async (current: string, next: string) => {
      if (!keyring) return false;
      try {
        await persistKeyring(await changeMasterPassword(keyring, current, next));
        return true;
      } catch {
        return false;
      }
    },
    [keyring, persistKeyring]
  );

  const importKeyring = useCallback(
    async (next: Keyring) => {
      await persistKeyring(next);
      setSession(null);
      setStatus("locked");
    },
    [persistKeyring]
  );

  const value = useMemo<MasterPasswordContextValue>(
    () => ({
      status,
      isUnlocked: status === "unlocked",
      error,
      session,
      deviceId,
      keyring,
      setup,
      unlock,
      recover,
      changePassword,
      importKeyring,
      lock,
    }),
    [status, error, session, deviceId, keyring, setup, unlock, recover, changePassword, importKeyring, lock]
  );

  return <MasterPasswordContext.Provider value={value}>{children}</MasterPasswordContext.Provider>;
}

export function useMasterPassword(): MasterPasswordContextValue {
  const ctx = useContext(MasterPasswordContext);
  if (!ctx) throw new Error("useMasterPassword must be used inside <MasterPasswordProvider>");
  return ctx;
}
