"use client";

import { useState, useCallback, useEffect } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { indexedDBPersistence } from "@/lib/indexeddb-persistence";
import { scanForReminderSuggestions } from "@/lib/reminder-rules";
import { StoredReminder as StoredReminderType } from "@/lib/indexeddb-persistence";

interface ReminderFormProps {
  noteId: string | null;
  onClose: () => void;
  onSave: (reminder: Partial<StoredReminderType>) => void;
  noteTitle?: string;
  noteContent?: string;
  suggestion?: { title: string; dueDate: Date };
}

export function ReminderForm({ noteId, onClose, onSave, noteTitle, noteContent, suggestion }: ReminderFormProps) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState<Date | null>(null);
  const [time, setTime] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const { isUnlocked } = useMasterPassword();

  // Apply suggestion from note text parsing after mount
  useEffect(() => {
    if (suggestion) {
      setTitle(suggestion.title);
      setDate(suggestion.dueDate ? new Date(suggestion.dueDate.getTime()) : null);
      // Extract time portion from dueDate if no separate time was set
      if (!time && suggestion.dueDate) {
        const hour = suggestion.dueDate.getHours();
        const minute = suggestion.dueDate.getMinutes();
        if (hour !== 0 || minute !== 0) {
          const dateEpoch = suggestion.dueDate.getTime() - hour * 60000 - minute * 60000;
          setTime(new Date(dateEpoch));
        }
      }
    }
  }, [suggestion]);

  // Scan note text for potential reminder dates after mount
  useEffect(() => {
    if (noteTitle || noteContent) {
      const suggestions = scanForReminderSuggestions(noteTitle || "", noteContent || "");
      if (suggestions.length > 0) {
        setShowSuggestions(true);
        // Use the first suggestion
        const first = suggestions[0];
        setTitle(first.title);
        setDate(first.dueDate ? new Date(first.dueDate.getTime()) : null);
        // Extract time portion from dueDate if no separate time was set
        if (!time && first.dueDate) {
          const hour = first.dueDate.getHours();
          const minute = first.dueDate.getMinutes();
          if (hour !== 0 || minute !== 0) {
            const dateEpoch = first.dueDate.getTime() - hour * 60000 - minute * 60000;
            setTime(new Date(dateEpoch));
          }
        }
      }
    }
  }, [noteTitle, noteContent]);

  // Calculate due date/time
  const dueDate = date ? new Date(date.getTime() + (time ? time.getTime() : 0)) : null;

  const handleDateChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setDate(e.target.valueAsDate);
  }, []);

  const handleTimeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setTime(e.target.valueAsDate);
  }, []);

  const saveReminder = useCallback(() => {
    if (!title.trim()) return;
    if (!dueDate) return;

    const reminder: Partial<StoredReminder> = {
      id: crypto.randomUUID(),
      noteId: noteId || "",
      title: title.trim(),
      dueDate: dueDate.getTime(),
      isCompleted: false,
      isDismissed: false,
      createdAt: Date.now(),
      lastTriggered: 0,
    };

    onSave(reminder);
    onClose();
  }, [title, dueDate, noteId, onClose, onSave]);

  return (
    <div className="bg-white rounded-lg p-6 shadow-sm max-w-md mx-auto">
      <h2 className="mb-4 text-xl font-bold text-gray-900">
        {noteId ? "Add Reminder to Note" : "Create Standalone Reminder"}
      </h2>

      <div className="space-y-4">
        {/* Suggestion from note text */}
        {showSuggestions && (
          <div className="p-3 rounded-md bg-indigo-50 border border-indigo-200 mb-4">
            <p className="text-sm text-indigo-700">
              I detected a reminder in your note: <span className="font-medium">{title}</span> due on <span className="font-medium">{date ? date.toLocaleDateString() : "unknown"}</span>
            </p>
            <p className="text-xs text-indigo-500 mt-1">
              Add reminder with these details, or edit them below.
            </p>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Reminder Title
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus-outline-none"
            placeholder="Enter reminder title"
            required
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Date
          </label>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={date ? date.toISOString().split("T")[0] : ""}
              onChange={handleDateChange}
              className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus-outline-none"
            />
            <button
              onClick={() => setShowDatePicker(true)}
              className="px-3 py-1.5 text-sm font-medium text-indigo-600 hover:bg-indigo-100 rounded-md"
            >
              Select
            </button>
          </div>
          {showDatePicker && (
            <div className="mt-2">
              <button
                onClick={() => setShowDatePicker(false)}
                className="w-full px-3 py-1.5 text-sm text-gray-500 hover:text-indigo-600"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Time
          </label>
          <div className="flex items-center gap-2">
            <input
              type="time"
              value={time ? time.toLocaleTimeString() : ""}
              onChange={handleTimeChange}
              className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus-outline-none"
            />
            <button
              onClick={() => setShowDatePicker(false)}
              className="px-3 py-1.5 text-sm font-medium text-indigo-600 hover:bg-indigo-100 rounded-md"
            >
              Set
            </button>
          </div>
        </div>

        {!isUnlocked && (
          <p className="text-sm text-gray-500">
            Unlock master password to save reminders
          </p>
        )}
      </div>

      <div className="mt-6 flex gap-2">
        <button
          onClick={onClose}
          className="flex-1 flex items-center justify-center rounded-md px-4 py-2 border border-gray-300 text-gray-600 font-medium text-sm hover:bg-gray-50 transition-colors"
        >
          Cancel
        </button>
        <button
          onClick={saveReminder}
          className="flex-1 flex items-center justify-center rounded-md px-4 py-2 border border-indigo-600 bg-indigo-600 text-white font-medium text-sm hover:bg-indigo-500 transition-colors"
          disabled={!isUnlocked || !title.trim() || !dueDate}
        >
          {saveReminder ? "Save Reminder" : "Saving..."}
        </button>
      </div>
    </div>
  );
}