"use client";

import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { downloadKeyring } from "@/lib/supabase-sync";

const MIN_PASSWORD_LENGTH = 10;

const inputClass =
  "w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500";
const primaryButton =
  "w-full py-2.5 rounded-md bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="max-w-md mx-auto bg-white rounded-lg shadow-sm p-8 space-y-4">
      <h2 className="text-xl font-bold text-gray-900 text-center">{title}</h2>
      {children}
    </div>
  );
}

/** Renders children only when the vault is unlocked; otherwise setup / unlock / recovery. */
export function VaultGate({ children }: { children: ReactNode }) {
  const { status, error, setup, unlock, recover, importKeyring } = useMasterPassword();
  const [checkingServer, setCheckingServer] = useState(true);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recoveryInput, setRecoveryInput] = useState("");
  const [mode, setMode] = useState<"unlock" | "recover">("unlock");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // New device: if this account already has a keyring on the server, use it instead of creating a new one.
  useEffect(() => {
    if (status !== "needs-setup") return;
    let cancelled = false;
    downloadKeyring()
      .then(async ({ keyring }) => {
        if (!cancelled && keyring) await importKeyring(keyring);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setCheckingServer(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status, importKeyring]);

  // After setup the vault is already unlocked, but the user must see the recovery key first.
  if (newRecoveryKey) {
    return (
      <Card title="Save your recovery key">
        <p className="text-sm text-gray-600">
          This key is the only way to get your notes back if you forget your master password. It is shown{" "}
          <strong>once</strong> and is never sent to any server. Store it somewhere safe (password manager or printed).
        </p>
        <code
          className="block break-all rounded-md bg-gray-100 p-3 text-sm font-mono text-gray-900 select-all"
          data-testid="recovery-key"
        >
          {newRecoveryKey}
        </code>
        <button
          type="button"
          className="text-sm text-indigo-600 underline"
          onClick={() => void navigator.clipboard?.writeText(newRecoveryKey)}
        >
          Copy to clipboard
        </button>
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-1" />
          I have saved my recovery key.
        </label>
        <button type="button" className={primaryButton} disabled={!saved} onClick={() => setNewRecoveryKey(null)}>
          Continue
        </button>
      </Card>
    );
  }

  if (status === "unlocked") return <>{children}</>;

  if (status === "loading" || (status === "needs-setup" && checkingServer)) {
    return <p className="text-center text-gray-500 py-12">Opening your encrypted workspace…</p>;
  }

  if (status === "error") {
    return (
      <Card title="Storage unavailable">
        <p className="text-sm text-red-600">{error ?? "This browser cannot open local storage."}</p>
        <p className="text-sm text-gray-600">
          GetItDone stores your encrypted data in IndexedDB. Private/incognito modes or blocked site data can prevent that.
        </p>
      </Card>
    );
  }

  const handleSetup = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setMessage(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setMessage("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const key = await setup(password);
      setNewRecoveryKey(key);
      setSaved(false);
      setPassword("");
      setConfirm("");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Setup failed");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    const ok = await unlock(password);
    setBusy(false);
    if (ok) setPassword("");
    else setMessage("Incorrect master password.");
  };

  const handleRecover = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setMessage(`New password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    setBusy(true);
    const ok = await recover(recoveryInput, password);
    setBusy(false);
    if (ok) {
      setPassword("");
      setRecoveryInput("");
    } else setMessage("That recovery key is not valid for this workspace.");
  };

  if (status === "needs-setup") {
    return (
      <Card title="Create your master password">
        <p className="text-sm text-gray-600">
          Your notes are encrypted on this device with a key protected by this password. We cannot reset it for you —
          you will get a recovery key next.
        </p>
        <form onSubmit={handleSetup} className="space-y-3">
          <label className="block text-sm font-medium text-gray-700">
            Master password
            <input
              type="password"
              autoComplete="new-password"
              className={inputClass}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Confirm password
            <input
              type="password"
              autoComplete="new-password"
              className={inputClass}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </label>
          {message && <p className="text-sm text-red-600">{message}</p>}
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? "Creating…" : "Create encrypted workspace"}
          </button>
        </form>
      </Card>
    );
  }

  // locked
  if (mode === "recover") {
    return (
      <Card title="Recover with recovery key">
        <form onSubmit={handleRecover} className="space-y-3">
          <label className="block text-sm font-medium text-gray-700">
            Recovery key
            <input
              className={`${inputClass} font-mono`}
              value={recoveryInput}
              onChange={(e) => setRecoveryInput(e.target.value)}
              placeholder="xxxxxxxx-xxxxxxxx-…"
              required
            />
          </label>
          <label className="block text-sm font-medium text-gray-700">
            New master password
            <input
              type="password"
              autoComplete="new-password"
              className={inputClass}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {message && <p className="text-sm text-red-600">{message}</p>}
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? "Recovering…" : "Recover and set new password"}
          </button>
        </form>
        <button type="button" className="text-sm text-indigo-600 underline" onClick={() => setMode("unlock")}>
          Back to unlock
        </button>
      </Card>
    );
  }

  return (
    <Card title="Workspace locked">
      <form onSubmit={handleUnlock} className="space-y-3">
        <label className="block text-sm font-medium text-gray-700">
          Master password
          <input
            type="password"
            autoComplete="current-password"
            className={inputClass}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
            required
          />
        </label>
        {message && <p className="text-sm text-red-600">{message}</p>}
        <button type="submit" className={primaryButton} disabled={busy}>
          {busy ? "Unlocking…" : "Unlock"}
        </button>
      </form>
      <button type="button" className="text-sm text-indigo-600 underline" onClick={() => setMode("recover")}>
        Forgot password? Use recovery key
      </button>
    </Card>
  );
}
