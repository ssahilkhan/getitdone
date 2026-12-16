"use client";

import { useState, useEffect, useCallback } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { gmailService, ensureGmailInitialized } from "@/lib/gmail-service";
import { indexedDBPersistence } from "@/lib/indexeddb-persistence";

interface GmailEmailListProps {
  noteId?: string; // optional: filter emails related to a specific note
}

export function GmailEmailList({ noteId }: GmailEmailListProps = {}) {
  const { isUnlocked } = useMasterPassword();
  const [emails, setEmails] = useState<Array<{
    id: string;
    subject: string;
    sender: string;
    receivedDate: Date;
    snippet: string;
    link: string;
  }>>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "error">("idle");

  // Initialize Gmail service and load emails on mount
  useEffect(() => {
    const init = async () => {
      try {
        await ensureGmailInitialized(
          (await import("@/hooks/use-master-password")).useMasterPassword()
            .mdk as CryptoKey
        );

        // Load emails from IndexedDB
        await loadEmailsFromDB();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to initialize Gmail"
        );
      }
    };

    init();
  }, []);

  // Load emails from IndexedDB
  const loadEmailsFromDB = useCallback(async () => {
    if (!isUnlocked) return;

    try {
      await ensureGmailInitialized(
        (await import("@/hooks/use-master-password")).useMasterPassword()
          .mdk as CryptoKey
      );

      // Get all records and filter for Gmail emails
      const transaction = indexedDBPersistence.db!.transaction(["records"], "readonly");
      const store = transaction.objectStore("records");
      const request = store.getAll();

      // This is simplified - in production we'd use a specific key prefix
      // For now, let's check if we have any Gmail-related records
      // We'll use a more targeted approach later

      // For now, just set placeholder state
      // TODO: Implement proper email record retrieval from IndexedDB
      setEmails([]);
    } catch (e) {
      console.error("Failed to load emails from IndexedDB:", e);
      setError("Failed to load emails");
    }
  }, [isUnlocked]);

  // Sync emails from Gmail
  const handleSync = useCallback(async () => {
    setSyncStatus("syncing");
    setError(null);

    try {
      await ensureGmailInitialized(
        (await import("@/hooks/use-master-password")).useMasterPassword()
          .mdk as CryptoKey
      );

      // Import emails from Gmail
      const result = await gmailService.syncEmails({
        maxEmails: 50,
      });

      // Reload emails from DB
      await loadEmailsFromDB();

      setSyncStatus("idle");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to sync emails"
      );
      setSyncStatus("error");
    }
  }, [loadEmailsFromDB]);

  // Filter emails by search query
  const filteredEmails = useMemo(() => {
    if (!emails) return [];
    const query = searchQuery.toLowerCase().trim();
    return emails.filter((email) =>
      email.subject.toLowerCase().includes(query) ||
      email.sender.toLowerCase().includes(query)
    );
  }, [emails, searchQuery]);

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 max-w-2xl mx-auto mt-6">
      <div className="p-6">
        <h2 className="mb-4 text-xl font-bold text-gray-900">
          {emails ? `Emails (${emails.length})` : "No emails yet"}
        </h2>

        {/* Search and Sync controls */}
        <div className="mb-4 flex flex-col sm:flex-row gap-2">
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className="h-4 w-4 text-gray-500"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8"></circle>
                <path d="M21 21l-4.3-4.3"></path>
              </svg>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search emails..."
                className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus-outline-none"
              />
            </div>
          </div>

          {isConnected ? (
            <button
              onClick={handleSync}
              className="px-4 py-2 border border-indigo-600 bg-indigo-600 text-white font-medium text-sm rounded-md hover:bg-indigo-50 transition-colors"
              disabled={syncStatus === "syncing"}
            >
              {syncStatus === "syncing" ? "Syncing..." : "Sync"}
            </button>
          ) : (
            <span className="text-sm text-gray-500">Connect Gmail first</span>
          )}
        </div>

        {error && (
          <p className="mt-2 text-sm text-red-600">{error}</p>
        )}

        {/* Email list */}
        {syncStatus === "syncing" ? (
          <p className="mt-4 text-gray-500">Syncing emails...</p>
        ) : emails ? (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {filteredEmails.map((email) => (
              <div
                key={email.id}
                className="p-3 rounded-md border cursor-pointer hover:bg-gray-50 transition-colors"
                onClick={() => window.open(email.link, "_blank")}
              >
                <div className="flex justify-between items-start">
                  <h3 className="font-medium text-gray-800 line-clamp-1">
                    {email.subject}
                  </h3>
                  <span className="text-xs text-gray-400">
                    {new Date(email.receivedDate).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-sm text-gray-500 line-clamp-1">
                  From: {email.sender}
                </p>
                <p className="text-xs text-gray-400 line-clamp-1">
                  {email.snippet}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-4 text-gray-500">
            No emails found.{" "}
            {isConnected ? "Sync emails to see your messages." : "Connect Gmail to import emails."}
          </p>
        )}
      </div>
    </div>
  );
}
