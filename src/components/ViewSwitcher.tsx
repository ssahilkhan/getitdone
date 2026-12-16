"use client";

import { useState, useEffect, useCallback } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { indexedDBPersistence } from "@/lib/indexeddb-persistence";

interface ViewMode {
  view: "card" | "compact" | "timeline";
}

const USE_VIEW_SWITCHER_KEY = "getitdone-last-view";

export function useLastViewMode(): [ViewMode, (view: ViewMode) => void] {
  const { isUnlocked } = useMasterPassword();

  // Initialize from IndexedDB or default to "card"
  const [viewMode, setViewMode] = useState<ViewMode>({ view: "card" });

  useEffect(() => {
    if (!isUnlocked) {
      // When locked, reset to default
      setViewMode({ view: "card" });
      return;
    }

    // Load last view mode from IndexedDB
    const loadViewMode = async () => {
      try {
        const stored = await indexedDBPersistence.getViewMode();
        setViewMode({ view: stored });
      } catch (err) {
        console.error("Failed to load view mode:", err);
        setViewMode({ view: "card" });
      }
    };

    loadViewMode();
  }, [isUnlocked]);

  // Save view mode to IndexedDB when it changes
  useEffect(() => {
    if (isUnlocked) {
      indexedDBPersistence.setViewMode(viewMode.view).catch((e) =>
        console.error("Failed to save view mode:", e)
      );
    }
  }, [viewMode, isUnlocked]);

  const setView = useCallback((view: ViewMode) => {
    setViewMode(view);
  }, [setViewMode]);

  return [viewMode, setView];
}

export function ViewSwitcher() {
  const [viewMode, setViewMode] = useLastViewMode();
  const { isUnlocked } = useMasterPassword();

  const handleViewChange = useCallback(
    (view: "card" | "compact" | "timeline") => {
      setViewMode({ view });
    },
    [setViewMode]
  );

  return (
    <div className="bg-white rounded-lg p-3 mb-4 shadow-sm">
      <div className="flex gap-1">
        <button
          onClick={() => handleViewChange("card")}
          className={
            viewMode.view === "card"
              ? "flex-1 flex items-center justify-center rounded-md bg-indigo-100 px-2 py-1.5 text-xs font-medium text-indigo-600"
              : "flex-1 flex items-center justify-center rounded-md border border-indigo-300 px-2 py-1.5 text-xs font-medium text-indigo-600 hover:bg-indigo-100"
          }
          aria-label="Card view"
        >
          "Card"
        </button>
        <button
          onClick={() => handleViewChange("compact")}
          className={
            viewMode.view === "compact"
              ? "flex-1 flex items-center justify-center rounded-md bg-indigo-100 px-2 py-1.5 text-xs font-medium text-indigo-600"
              : "flex-1 flex items-center justify-center rounded-md border border-indigo-300 px-2 py-1.5 text-xs font-medium text-indigo-600 hover:bg-indigo-100"
          }
          aria-label="Compact list view"
        >
          "List"
        </button>
        <button
          onClick={() => handleViewChange("timeline")}
          className={
            viewMode.view === "timeline"
              ? "flex-1 flex items-center justify-center rounded-md bg-indigo-100 px-2 py-1.5 text-xs font-medium text-indigo-600"
              : "flex-1 flex items-center justify-center rounded-md border border-indigo-300 px-2 py-1.5 text-xs font-medium text-indigo-600 hover:bg-indigo-100"
          }
          aria-label="Timeline view"
        >
          "Time"
        </button>
      </div>
      <p className="text-xs text-gray-500 mt-1">
        {viewMode.view === "card"
          ? "Card view shows notes as visual cards"
          : viewMode.view === "compact"
            ? "Compact list shows dense rows for quick scanning"
            : "Timeline view organizes notes chronologically"}
      </p>
    </div>
  );
}