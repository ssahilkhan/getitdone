"use client";

import { useState } from "react";
import { useGmail } from "@/hooks/use-gmail";
import { isGmailConfigured } from "@/lib/gmail-service";

interface GmailConnectProps {
  onConnect?: () => void;
  onDisconnect?: () => void;
  onSync?: () => void;
}

export function GmailConnect({ onConnect, onDisconnect, onSync }: GmailConnectProps = {}) {
  const { status, syncing, progress, error, lastResult, connect, disconnect, sync } = useGmail();
  const [query, setQuery] = useState("label:inbox");
  const [max, setMax] = useState(25);
  const configured = isGmailConfigured();

  if (!configured) {
    return (
      <div className="bg-white rounded-lg p-4 shadow-sm text-gray-700">
        <h3 className="font-semibold">Gmail</h3>
        <p className="text-sm">Gmail not configured. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID to enable read-only Gmail import.</p>
      </div>
    );
  }

  const connected = status === "connected";
  return (
    <div className="bg-white rounded-lg p-4 shadow-sm space-y-3 text-gray-900">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Gmail (read-only)</h3>
        <span className="text-sm text-gray-600">
          {status === "loading" ? "Checking..." : connected ? "Connected" : status === "expired" ? "Session expired" : "Not connected"}
        </span>
      </div>

      {(status === "disconnected" || status === "expired") && (
        <button
          className="px-3 py-1.5 bg-blue-600 text-white rounded-md"
          onClick={() => { connect(); onConnect?.(); }}
        >
          {status === "expired" ? "Reconnect Gmail" : "Connect Gmail"}
        </button>
      )}

      {connected && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              className="flex-1 min-w-40 px-2 py-1 border rounded-md text-sm"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Gmail search, e.g. label:inbox is:starred"
              aria-label="Gmail search query"
            />
            <input
              type="number" min={1} max={100}
              className="w-20 px-2 py-1 border rounded-md text-sm"
              value={max}
              onChange={(e) => setMax(Number(e.target.value) || 25)}
              aria-label="Max messages"
            />
          </div>
          <div className="flex gap-2">
            <button
              disabled={syncing}
              className="px-3 py-1.5 bg-blue-600 text-white rounded-md disabled:opacity-50"
              onClick={async () => { if (await sync({ query, maxResults: max })) onSync?.(); }}
            >
              {syncing ? "Syncing..." : "Sync now"}
            </button>
            <button
              disabled={syncing}
              className="px-3 py-1.5 border rounded-md"
              onClick={async () => { await disconnect(); onDisconnect?.(); }}
            >
              Disconnect
            </button>
          </div>
          {progress && progress.total > 0 && (
            <p className="text-sm text-gray-600">Processed {progress.done} / {progress.total}</p>
          )}
          {lastResult && !syncing && (
            <p className="text-sm text-gray-600">Saved {lastResult.fetched} new, skipped {lastResult.skipped} already stored.</p>
          )}
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
