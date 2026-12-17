"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { listItems, removeItem, type Item } from "@/lib/vault";

interface GmailEmailListProps {
  /** unused placeholder kept for compatibility with older callers */
  noteId?: string;
}

export function GmailEmailList(_props: GmailEmailListProps = {}) {
  const { session, isUnlocked } = useMasterPassword();
  const [emails, setEmails] = useState<Item<"email">[]>([]);
  const [failed, setFailed] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const { items, failed } = await listItems(session, "email");
      items.sort((a, b) => b.data.date - a.data.date);
      setEmails(items);
      setFailed(failed);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load emails");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
    const onSynced = () => void load();
    window.addEventListener("gmail-synced", onSynced);
    return () => window.removeEventListener("gmail-synced", onSynced);
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return emails;
    return emails.filter(({ data: d }) =>
      [d.subject, d.from, d.snippet, d.body].some((s) => s.toLowerCase().includes(q))
    );
  }, [emails, search]);

  if (!isUnlocked) return null;

  return (
    <div className="bg-white rounded-lg p-4 shadow-sm space-y-3 text-gray-900">
      <h3 className="font-semibold">Saved emails ({emails.length})</h3>
      <input
        className="w-full px-2 py-1 border rounded-md text-sm"
        placeholder="Search saved emails"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Search saved emails"
      />
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {failed > 0 && <p className="text-sm text-amber-600">{failed} email(s) could not be decrypted.</p>}
      {loading && <p className="text-sm text-gray-500">Loading...</p>}
      {!loading && filtered.length === 0 && <p className="text-sm text-gray-500">No saved emails.</p>}
      <ul className="divide-y">
        {filtered.map(({ id, data: d }) => (
          <li key={id} className="py-2">
            <button className="text-left w-full" onClick={() => setOpenId(openId === id ? null : id)}>
              <div className="font-medium truncate">{d.subject}</div>
              <div className="text-xs text-gray-500 truncate">
                {d.from} - {new Date(d.date).toLocaleString()}
              </div>
              {openId !== id && <div className="text-sm text-gray-600 truncate">{d.snippet}</div>}
            </button>
            {openId === id && (
              <pre className="mt-2 whitespace-pre-wrap text-sm text-gray-800 max-h-80 overflow-auto">{d.body || d.snippet}</pre>
            )}
            <div className="mt-1 flex gap-3 text-sm">
              <a className="text-blue-600 underline" href={d.link} target="_blank" rel="noopener noreferrer">Open in Gmail</a>
              <button
                className="text-red-600"
                onClick={async () => {
                  await removeItem("email", id);
                  setEmails((prev) => prev.filter((e) => e.id !== id));
                }}
              >
                Delete local copy
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
