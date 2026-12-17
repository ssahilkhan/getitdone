"use client";

import { useEffect, useMemo, useState } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { effectiveDue, getReminderState, snoozeTime, useReminders, type Reminder } from "@/hooks/use-reminders";
import { ReminderForm } from "@/components/ReminderForm";
import {
  getNotificationPermissionStatus,
  isNotificationSupported,
  requestNotificationPermission,
} from "@/lib/notifications";

export interface RemindersCenterProps {
  /** Called when the user clicks "Open note" on a linked reminder */
  onOpenNote?: (noteId: string) => void;
  /** Optional lookup so linked reminders can show the note title */
  getNoteTitle?: (noteId: string) => string | undefined;
}

const btn = "rounded px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50";

export function RemindersCenter({ onOpenNote, getNoteTitle }: RemindersCenterProps) {
  const { isUnlocked } = useMasterPassword();
  const { reminders, loading, complete, dismiss, snooze, remove } = useReminders();
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [creating, setCreating] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");

  useEffect(() => {
    setPerm(isNotificationSupported() ? getNotificationPermissionStatus() : "unsupported");
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const groups = useMemo(() => {
    const g = { overdue: [] as Reminder[], upcoming: [] as Reminder[], completed: [] as Reminder[], dismissed: [] as Reminder[] };
    for (const r of reminders) {
      const s = getReminderState(r, now);
      if (s === "overdue") g.overdue.push(r);
      else if (s === "completed") g.completed.push(r);
      else if (s === "dismissed") g.dismissed.push(r);
      else g.upcoming.push(r);
    }
    g.overdue.sort((a, b) => effectiveDue(a) - effectiveDue(b));
    g.upcoming.sort((a, b) => effectiveDue(a) - effectiveDue(b));
    g.completed.sort((a, b) => b.updatedAt - a.updatedAt);
    g.dismissed.sort((a, b) => b.updatedAt - a.updatedAt);
    return g;
  }, [reminders, now]);

  if (!isUnlocked) {
    return <p className="p-4 text-sm text-gray-500">Unlock your vault to see reminders.</p>;
  }

  const section = (label: string, items: Reminder[], tone: string, active: boolean) =>
    items.length === 0 ? null : (
      <section aria-label={label} className="mb-4">
        <h3 className={`mb-2 text-xs font-semibold uppercase tracking-wide ${tone}`}>
          {label} ({items.length})
        </h3>
        <ul className="space-y-2">
          {items.map((r) => {
            const state = getReminderState(r, now);
            return (
              <li key={r.id} className="rounded-md border border-gray-200 bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className={`truncate text-sm font-medium ${active ? "text-gray-900" : "text-gray-500 line-through"}`}>{r.title}</p>
                    <p className="text-xs text-gray-500">
                      {new Date(effectiveDue(r)).toLocaleString()}
                      {r.snoozedUntil && r.snoozedUntil > now ? " (snoozed)" : ""}
                      {r.noteId && (
                        <>
                          {" · "}
                          {onOpenNote ? (
                            <button type="button" className="text-indigo-600 hover:underline" onClick={() => onOpenNote(r.noteId)}>
                              {getNoteTitle?.(r.noteId) || "Open note"}
                            </button>
                          ) : (
                            <span>{getNoteTitle?.(r.noteId) || "Linked note"}</span>
                          )}
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(state === "upcoming" || state === "overdue" || state === "snoozed") && (
                    <>
                      <button type="button" className={btn} onClick={() => void complete(r.id)}>Complete</button>
                      <button type="button" className={btn} onClick={() => void snooze(r.id, snoozeTime("10min"))}>Snooze 10 min</button>
                      <button type="button" className={btn} onClick={() => void snooze(r.id, snoozeTime("1hour"))}>Snooze 1 hour</button>
                      <button type="button" className={btn} onClick={() => void snooze(r.id, snoozeTime("tomorrow"))}>Snooze tomorrow</button>
                      <button type="button" className={btn} onClick={() => void dismiss(r.id)}>Dismiss</button>
                      <button type="button" className={btn} onClick={() => setEditing(r)}>Edit</button>
                    </>
                  )}
                  <button type="button" className="rounded px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50" onClick={() => void remove(r.id)}>
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    );

  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-semibold text-gray-900">Reminders</h2>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
        >
          New reminder
        </button>
      </div>

      {perm === "default" && (
        <button
          type="button"
          className="mb-3 text-xs text-indigo-700 underline"
          onClick={async () => setPerm(await requestNotificationPermission())}
        >
          Enable browser notifications
        </button>
      )}
      {perm === "denied" && <p className="mb-3 text-xs text-gray-500">Browser notifications are blocked; reminders will only show here.</p>}
      {perm === "unsupported" && <p className="mb-3 text-xs text-gray-500">This browser does not support notifications.</p>}

      {loading && reminders.length === 0 && <p className="text-sm text-gray-500">Loading...</p>}
      {!loading && reminders.length === 0 && <p className="text-sm text-gray-500">No reminders yet.</p>}

      {section("Overdue", groups.overdue, "text-red-600", true)}
      {section("Upcoming", groups.upcoming, "text-indigo-600", true)}
      {section("Completed", groups.completed, "text-green-600", false)}
      {section("Dismissed", groups.dismissed, "text-gray-500", false)}

      {(creating || editing) && (
        <ReminderForm
          initial={editing ?? undefined}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
