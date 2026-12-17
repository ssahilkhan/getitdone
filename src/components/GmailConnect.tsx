"use client";

import { useState, useEffect, useCallback } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { gmailService } from "@/lib/gmail-service";
import { ensureGmailInitialized } from "@/lib/gmail-service";
import { StoredEmailRecord } from "@/lib/gmail-service";
import { indexedDBPersistence } from "@/lib/indexeddb-persistence";

interface GmailConnectProps {
  onConnect?: () => void;
  onDisconnect?: () => void;
  onSync?: () => Promise<void>;
}

export function GmailConnect({ onConnect, onDisconnect, onSync }: GmailConnectProps) {
  const { isUnlocked } = useMasterPassword();
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>("");

  // Check connection status on mount
  useEffect(() => {
    checkConnectionStatus();
  }, []);

  // Check if Gmail is connected
  const checkConnectionStatus = useCallback(async () => {
    try {
      await ensureGmailInitialized(
        (await import("@/hooks/use-master-password")).useMasterPassword()
          .mdk as CryptoKey
      );

      const creds = await gmailService.getCredentials();
      setIsConnected(!!creds);
    } catch (e) {
      setIsConnected(false);
      console.error("Failed to check Gmail connection:", e);
    }
  }, []);

  // Connect to Gmail
  const handleConnect = useCallback(async () => {
    setIsLoading(true);
    setStatusMessage("Opening Gmail authorization...");

    try {
      await gmailService.startGmailOAuth(
        async (credentials) => {
          // Store credentials and initialize
          await gmailService.setMDK(
            (await import("@/hooks/use-master-password")).useMasterPassword()
              .mdk as CryptoKey
          );
          await gmailService.storeCredentials(credentials);
          setIsConnected(true);
          setStatusMessage("Gmail connected successfully!");
          onConnect?.();
        },
        (error) => {
          setStatusMessage(`Authorization failed: ${error}`);
          setIsLoading(false);
        }
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Unknown error during connection"
      );
      setIsLoading(false);
    }
  }, [onConnect]);

  // Disconnect Gmail
  const handleDisconnect = useCallback(async () => {
    setIsLoading(true);
    setStatusMessage("Disconnecting Gmail...");

    try {
      // Clear credentials from IndexedDB
      if (gmailService.getCredentials()) {
        // Remove the credentials record
        const db = await gmailService.waitUntilReady();
        const transaction = db.transaction(["records"], "readwrite");
        transaction.objectStore("records").delete("gmail-credentials");
      }

      setIsConnected(false);
      setIsLoading(false);
      setStatusMessage("Gmail disconnected");
      onDisconnect?.();
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Error during disconnection"
      );
      setIsLoading(false);
    }
  }, [onDisconnect]);

  // Sync Gmail emails
  const handleSync = useCallback(async () => {
    setIsLoading(true);
    setStatusMessage("Syncing Gmail emails...");

    try {
      const result = await gmailService.syncEmails({
        maxEmails: 20,
      });

      setStatusMessage(
        `Sync complete: ${result.imported} imported, ${result.skippedDuplicates} duplicates skipped`
      );
      onSync?.();
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Sync failed"
      );
    } finally {
      setIsLoading(false);
    }
  }, [onSync]);

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 max-w-lg mx-auto mt-6">
      <div className="p-6">
        <h2 className="mb-4 text-xl font-bold text-gray-900">
          {isConnected ? "Gmail Connected" : "Gmail Integration"}
        </h2>

        {isLoading ? (
          <p className="text-gray-500">Loading...</p>
        ) : isConnected ? (
          <div className="space-y-4">
            <p className="text-gray-600 text-sm">
              Gmail is connected. Click below to sync emails from your inbox.
            </p>

            <div className="flex gap-2">
              <button
                onClick={handleSync}
                className="flex-1 flex items-center justify-center py-2 border border-indigo-600 bg-indigo-600 text-white font-medium text-sm rounded-md hover:bg-indigo-50 transition-colors"
              >
                Sync Emails
              </button>
            </div>

            <p className="text-xs text-gray-500">
              {result?.imported ? `${result.imported} emails imported` : ""}
              {result?.skippedDuplicates ? `, ${result.skippedDuplicates} duplicates skipped` : ""}
            </p>
          </div>
        ) : (
          <div>
            <p className="text-gray-600 text-sm mb-4">
              Connect your Gmail account to import and sync emails. All email
              content is encrypted and stored locally.
            </p>

            <button
              onClick={handleConnect}
              className="w-full flex items-center justify-center py-2 border border-indigo-600 bg-indigo-600 text-white font-medium text-sm rounded-md hover:bg-indigo-50 transition-colors"
              disabled={!isUnlocked}
            >
              {isUnlocked ? "Connect Gmail" : "Unlock master password first"}
            </button>

            {statusMessage && (
              <p className={`mt-3 text-sm ${statusMessage.includes("success") ? "text-green-600" : "text-red-600"}`}>
                {statusMessage}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
