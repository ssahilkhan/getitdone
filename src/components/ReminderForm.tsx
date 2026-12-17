"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { scanForReminderSuggestions } from "@/lib/reminder-rules";
import { useReminders, type Reminder } from "@/hooks/use-reminders";

export interface ReminderFormProps {
  /** Link the reminder to this note ("" / undefined = standalone) */
  noteId?: string;
  noteTitle?: string;
  noteContent?: string;
  /** Pass an existing reminder to edit it */
  initial?: Reminder;
  onClose: () => void;
  /** Called after the reminder was encrypted and saved */
  onSaved?: (reminder: Reminder) => void;
}

const pad = (n: number) => String(n).padStart(2, "0");
const toDateInput = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const toTimeInput = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function ReminderForm({ noteId, noteTitle, noteContent, initial, onClose, onSaved }: ReminderFormProps) {
  const uid = useId();
  const { create, update } = useReminders({ poll: false });
  const defaultDue = initial?.dueDate ?? Date.now() + 60 * 60_000;
  const [title, setTitle] = useState(initial?.title ?? noteTitle ?? "");
  const [date, setDate] = useState(toDateInput(defaultDue));
  const [time, setTime] = useState(toTimeInput(defaultDue));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const suggestions = useMemo(
    () => (initial ? [] : scanForReminderSuggestions(noteTitle ?? "", noteContent ?? "")),
    [initial, noteTitle, noteContent]
  );

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const applySuggestion = (s: (typeof suggestions)[number]) => {
    setTitle(s.title);
    setDate(toDateInput(s.dueDate.getTime()));
    setTime(toTimeInput(s.dueDate.getTime()));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const [y, m, d] = date.split("-").map(Number);
    const [hh, mm] = time.split(":").map(Number);
    const due = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0).getTime();
    if (!title.trim()) return setError("Please enter a title.");
    if (!date || Number.isNaN(due)) return setError("Please choose a valid date and time.");
    setError(null);
    setSaving(true);
    try {
      const saved = initial
        ? await update(initial.id, { title, dueDate: due })
        : await create({ title, dueDate: due, noteId });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save reminder.");
    } finally {
      setSaving(false);
    }
  };

  const input =
    "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="presentation">
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-heading`}
        className="w-full max-w-md space-y-4 rounded-lg bg-white p-6 shadow-xl"
      >
        <h2 id={`${uid}-heading`} className="text-lg font-semibold text-gray-900">
          {initial ? "Edit reminder" : "New reminder"}
        </h2>

        {suggestions.length > 0 && (
          <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3" aria-label="Detected dates">
            <p className="mb-2 text-xs font-medium text-indigo-800">Dates found in this note. Pick one to confirm:</p>
            <ul className="space-y-1">
              {suggestions.map((s, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => applySuggestion(s)}
                    className="w-full rounded px-2 py-1 text-left text-sm text-indigo-900 hover:bg-indigo-100"
                  >
                    <span className="font-medium">{s.dueDate.toLocaleString()}</span>
                    <span className="block truncate text-xs text-indigo-700">&ldquo;{s.snippet}&rdquo;</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <label htmlFor={`${uid}-title`} className="mb-1 block text-sm font-medium text-gray-700">
            Title
          </label>
          <input id={`${uid}-title`} className={input} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${uid}-date`} className="mb-1 block text-sm font-medium text-gray-700">
              Due date
            </label>
            <input id={`${uid}-date`} type="date" className={input} value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div>
            <label htmlFor={`${uid}-time`} className="mb-1 block text-sm font-medium text-gray-700">
              Time
            </label>
            <input id={`${uid}-time`} type="time" className={input} value={time} onChange={(e) => setTime(e.target.value)} required />
          </div>
        </div>

        {(initial?.noteId || noteId) && <p className="text-xs text-gray-500">Linked to the current note.</p>}
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving ? "Saving..." : initial ? "Save changes" : "Create reminder"}
          </button>
        </div>
      </form>
    </div>
  );
}
