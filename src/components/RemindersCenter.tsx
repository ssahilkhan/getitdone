"use client";

import { useState, useEffect, useCallback } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { indexedDBPersistence } from "@/lib/indexeddb-persistence";
import { StoredReminder } from "@/lib/indexeddb-persistence";
import { ReminderForm } from "./ReminderForm";
import { canShowNotifications, showNotification } from "@/lib/notifications";

export function RemindersCenter() {
  const { isUnlocked } = useMasterPassword();
  const [reminders, setReminders] = useState<StoredReminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [notificationPermission, setNotificationPermission] = useState<"default" | "granted" | "denied">("default");
  const [editingReminder, setEditingReminder] = useState<StoredReminder | null>(null);

  // Load reminders on mount
  useEffect(() => {
    loadReminders();
    requestNotificationPermissionIfNeeded();
  }, []);

  // Request notification permission if not yet set
  const requestNotificationPermissionIfNeeded = useCallback(async () => {
    if (notificationPermission === "default") {
      const perm = await (async () => {
        if (!("Notification" in window)) return "denied";
        return Notification.requestPermission();
      })();
      setNotificationPermission(perm);
    }
  }, [notificationPermission]);

  const loadReminders = useCallback(async () => {
    try {
      const all = await indexedDBPersistence.getAllReminders();
      setReminders(all);
    } catch (e) {
      console.error("Failed to load reminders:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  // Show notification for a reminder
  const showReminderNotification = useCallback((reminder: StoredReminder) => {
    if (notificationPermission !== "granted") return;

    const dueDate = new Date(reminder.dueDate);
    const minutesUntilDue = (reminder.dueDate - Date.now()) / 60000;

    showNotification(reminder.title, {
      body: minutesUntilDue > 0
        ? `Due in ${Math.round(minutesUntilDue)} minute${Math.round(minutesUntilDue) !== 1 ? "s" : ""}`
        : "Overdue - overdue!",
      icon: "/favicon.ico",
      tag: `reminder-${reminder.id}`,
      requireInteraction: minutesUntilDue > 0 && minutesUntilDue < 30,
    });
  }, [notificationPermission]);

  // Filter reminders by status
  const getUpcoming = useCallback(() => {
    return reminders.filter((r) => !r.isCompleted && !r.isDismissed && r.dueDate > Date.now());
  }, [reminders]);

  const getOverdue = useCallback(() => {
    return reminders.filter((r) => !r.isCompleted && !r.isDismissed && r.dueDate < Date.now());
  }, [reminders]);

  const getCompleted = useCallback(() => {
    return reminders.filter((r) => r.isCompleted);
  }, [reminders]);

  const getDismissed = useCallback(() => {
    return reminders.filter((r) => r.isDismissed);
  }, [reminders]);

  const handleDelete = useCallback(async (reminderId: string) => {
    await indexedDBPersistence.deleteReminder(reminderId);
    loadReminders();
  }, [loadReminders]);

  const handleComplete = useCallback(async (reminderId: string) => {
    await indexedDBPersistence.updateReminder(reminderId, { isCompleted: true });
    loadReminders();
  }, [loadReminders]);

  const handleDismiss = useCallback(async (reminderId: string) => {
    await indexedDBPersistence.updateReminder(reminderId, { isDismissed: true });
    loadReminders();
  }, [loadReminders]);

  const handleEdit = useCallback(async (reminder: StoredReminder) => {
    setEditingReminder(reminder);
  }, []);

  const handleSaveEdit = useCallback(async (editedReminder: Partial<StoredReminder>) => {
    if (!editingReminder) return;

    const reminderId = editingReminder.id;
    await indexedDBPersistence.updateReminder(reminderId, {
      title: editedReminder.title ?? editingReminder.title,
      dueDate: editedReminder.dueDate ?? editingReminder.dueDate,
      isCompleted: editedReminder.isCompleted ?? editingReminder.isCompleted,
      isDismissed: editedReminder.isDismissed ?? editingReminder.isDismissed,
    });
    setEditingReminder(null);
    loadReminders();
  }, [editingReminder, loadReminders]);

  const handleCancelEdit = useCallback(() => {
    setEditingReminder(null);
  }, []);

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 max-w-lg mx-auto">
      <div className="p-6">
        <h2 className="mb-4 text-xl font-bold text-gray-900">
          Reminders
        </h2>

        {loading ? (
          <p className="text-gray-500">Loading reminders...</p>
        ) : reminders.length === 0 ? (
          <p className="text-gray-500 text-center">
            No reminders yet.{" "}
            <button
              onClick={() => {}}
              className="mt-2 text-indigo-600 underline hover:text-indigo-500"
            >
              Add Reminder
            </button>
          </p>
        ) : (
          <div className="space-y-3">
            {/* Upcoming */}
            <div>
              <h3 className="text-sm font-medium text-indigo-600">
                {getUpcoming().length} {getUpcoming().length === 1 ? "Upcoming" : "Upcoming"}
              </h3>
              {getUpcoming().length === 0 ? (
                <p className="text-gray-400 text-xs">None</p>
              ) : (
                <ul className="list-disc pl-4 space-y-1">
                  {getUpcoming().map((r) => (
                    <li key={r.id} className="text-sm text-gray-800">
                      <div className="flex justify-between align-baseline">
                        <span>{r.title}</span>
                        <span className="text-xs text-gray-400">
                          {new Date(r.dueDate).toLocaleDateString()}
                        </span>
                        {editingReminder?.id === r.id && (
                          <button
                            onClick={handleCancelEdit}
                            className="text-xs text-indigo-600 hover underline"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Overdue */}
            <div>
              <h3 className="text-sm font-medium text-red-600">
                {getOverdue().length} {getOverdue().length === 1 ? "Overdue" : "Overdue"}
              </h3>
              {getOverdue().length === 0 ? (
                <p className="text-gray-400 text-xs">None</p>
              ) : (
                <ul className="list-disc pl-4 space-y-1">
                  {getOverdue().map((r) => (
                    <li key={r.id} className="text-sm text-gray-800">
                      <span className="font-medium text-red-600">{r.title}</span>
                      <span className="text-xs text-gray-400">
                        {new Date(r.dueDate).toLocaleDateString()} (overdue)
                      </span>
                      {editingReminder?.id === r.id && (
                        <button
                          onClick={handleCancelEdit}
                          className="text-xs text-indigo-600 hover underline"
                        >
                          Cancel
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Completed */}
            <div>
              <h3 className="text-sm font-medium text-green-600">
                {getCompleted().length} {getCompleted().length === 1 ? "Completed" : "Completed"}
              </h3>
              {getCompleted().length === 0 ? (
                <p className="text-gray-400 text-xs">None</p>
              ) : (
                <ul className="list-disc pl-4 space-y-1">
                  {getCompleted().map((r) => (
                    <li key={r.id} className="text-sm text-gray-800 line-through text-gray-400">
                      {r.title}
                      {editingReminder?.id === r.id && (
                        <button
                          onClick={handleCancelEdit}
                          className="text-xs text-indigo-600 hover underline"
                        >
                          Cancel
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Dismissed */}
            <div>
              <h3 className="text-sm font-medium text-gray-500">
                {getDismissed().length} {getDismissed().length === 1 ? "Dismissed" : "Dismissed"}
              </h3>
              {getDismissed().length === 0 ? (
                <p className="text-gray-400 text-xs">None</p>
              ) : (
                <ul className="list-disc pl-4 space-y-1">
                  {getDismissed().map((r) => (
                    <li key={r.id} className="text-sm text-gray-500 line-through opacity-50">
                      {r.title}
                      {editingReminder?.id === r.id && (
                        <button
                          onClick={handleCancelEdit}
                          className="text-xs text-indigo-600 hover underline"
                        >
                          Cancel
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* Add Reminder Button */}
        {isUnlocked && (
          <div className="mt-4 p-3 rounded-md border-dashed border-indigo-300 cursor-pointer hover:bg-indigo-50 transition-colors">
            <button
              onClick={() => {}}
              className="w-full flex items-center justify-center py-2 text-sm font-medium text-indigo-600"
            >
              + Add Reminder
            </button>
          </div>
        )}

        {/* Edit Reminder Form */}
        {editingReminder && (
          <ReminderForm
            noteId={editingReminder.noteId || null}
            onClose={handleCancelEdit}
            onSave={(reminder) => {
              handleSaveEdit(reminder);
            }}
            suggestion={editingReminder ? {
              title: editingReminder.title,
              dueDate: new Date(editingReminder.dueDate),
            } : undefined}
          />
        )}
      </div>
    </div>
  );
}