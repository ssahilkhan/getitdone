"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMasterPassword } from "@/hooks/use-master-password";
import { completeAuthFromHash } from "@/lib/gmail-service";

export default function GmailCallbackPage() {
  const router = useRouter();
  const { session, isUnlocked, unlock, status } = useMasterPassword();
  const [error, setError] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!session || started.current) return;
    started.current = true;
    completeAuthFromHash(session, window.location.hash)
      .then(() => {
        window.history.replaceState(null, "", window.location.pathname);
        router.replace("/notes");
      })
      .catch((e) => {
        window.history.replaceState(null, "", window.location.pathname);
        setError(e instanceof Error ? e.message : "Failed to connect Gmail");
      });
  }, [session, router]);

  return (
    <main className="min-h-screen flex items-center justify-center p-8 bg-gray-950 text-white">
      <div className="max-w-md w-full space-y-4 p-8 bg-gray-900 rounded-lg">
        <h1 className="text-xl font-bold">Connecting Gmail</h1>
        {error ? (
          <>
            <p className="text-red-400">{error}</p>
            <a className="underline text-blue-400" href="/notes">Back to notes</a>
          </>
        ) : !isUnlocked && status !== "loading" ? (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setPwError(null);
              const ok = await unlock(pw);
              if (!ok) setPwError("Incorrect master password");
            }}
          >
            <p className="text-gray-300">Unlock your vault to finish saving the Gmail connection (encrypted).</p>
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="Master password"
              className="w-full px-4 py-2 bg-gray-800 border border-gray-600 rounded-md"
            />
            {pwError && <p className="text-red-400 text-sm">{pwError}</p>}
            <button type="submit" className="px-4 py-2 bg-blue-600 rounded-md">Unlock</button>
          </form>
        ) : (
          <p className="text-gray-300">Finishing up...</p>
        )}
      </div>
    </main>
  );
}
