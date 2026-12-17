"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import { listItems, newId, putItem, removeItem, type ReminderPayload } from "@/lib/vault";
import { canShowNotifications, showNotification } from "@/lib/notifications";

export interface Reminder extends ReminderPayload {
  id: string;
  updatedAt: number;
}

export type ReminderState = "upcoming" | "overdue" | "completed" | "dismissed" | "snoozed";

export interface ReminderInput {
  title: string;
  dueDate: number;
  noteId?: string;
}

export const POLL_INTERVAL_MS = 30_000;
const CHANGED_EVENT = "getitdone:reminders-changed";

/** Derived display state. "snoozed" is an upcoming reminder whose snooze is still active. */
export function getReminderState(r: ReminderPayload, now: number = Date.now()): ReminderState {
  if (r.status === "completed") return "completed";
  if (r.status === "dismissed") return "dismissed";
  if (r.snoozedUntil && r.snoozedUntil > now) return "snoozed";
  return effectiveDue(r) <= now ? "overdue" : "upcoming";
}

/** When the reminder is next due (snooze extends it). */
export function effectiveDue(r: ReminderPayload): number {
  return Math.max(r.dueDate, r.snoozedUntil ?? 0);
}

export function snoozeTime(kind: "10min" | "1hour" | "tomorrow", now = new Date()): number {
  if (kind === "10min") return now.getTime() + 10 * 60_000;
  if (kind === "1hour") return now.getTime() + 60 * 60_000;
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

/**
 * Encrypted reminders store + due-notification poller.
 * Pass `{ poll: false }` for secondary instances (e.g. inside a form) so only one
 * instance fires notifications. Instances sync with each other via a window event.
 */
export function useReminders(options: { poll?: boolean } = {}) {
  const { poll = true } = options;
  const { isUnlocked, session } = useMasterPassword();
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(false);
  const remindersRef = useRef<Reminder[]>([]);
  remindersRef.current = reminders;
  const instanceRef = useRef(Math.random());

  const refresh = useCallback(async () => {
    if (!isUnlocked || !session) {
      setReminders([]);
      return;
    }
    setLoading(true);
    try {
      const { items } = await listItems(session, "reminder");
      setReminders(items.map((i) => ({ ...i.data, id: i.id, updatedAt: i.updatedAt })));
    } finally {
      setLoading(false);
    }
  }, [isUnlocked, session]);

  const notifyChanged = useCallback(() => {
    window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: instanceRef.current }));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Clear decrypted data when locked
  useEffect(() => {
    if (!isUnlocked) setReminders([]);
  }, [isUnlocked]);

  useEffect(() => {
    const onChanged = (e: Event) => {
      if ((e as CustomEvent).detail !== instanceRef.current) void refresh();
    };
    window.addEventListener(CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CHANGED_EVENT, onChanged);
  }, [refresh]);

  const save = useCallback(
    async (id: string, data: ReminderPayload) => {
      if (!session) throw new Error("Vault is locked");
      const item = await putItem(session, "reminder", id, data);
      const next: Reminder = { ...item.data, id, updatedAt: item.updatedAt };
      setReminders((prev) => (prev.some((r) => r.id === id) ? prev.map((r) => (r.id === id ? next : r)) : [...prev, next]));
      notifyChanged();
      return next;
    },
    [session, notifyChanged]
  );

  const create = useCallback(
    (input: ReminderInput) =>
      save(newId(), {
        noteId: input.noteId ?? "",
        title: input.title.trim() || "Reminder",
        dueDate: input.dueDate,
        status: "upcoming",
        createdAt: Date.now(),
      }),
    [save]
  );

  const mutate = useCallback(
    async (id: string, patch: (r: Reminder) => Partial<ReminderPayload>) => {
      const cur = remindersRef.current.find((r) => r.id === id);
      if (!cur) throw new Error("Reminder not found");
      const { id: _id, updatedAt: _u, ...payload } = cur;
      void _id;
      void _u;
      const merged = { ...payload, ...patch(cur) } as ReminderPayload;
      // drop undefined keys so they are not serialised as stale values
      (Object.keys(merged) as (keyof ReminderPayload)[]).forEach((k) => merged[k] === undefined && delete merged[k]);
      return save(id, merged);
    },
    [save]
  );

  const update = useCallback(
    (id: string, changes: Partial<ReminderInput>) =>
      mutate(id, (r) => ({
        ...(changes.title !== undefined ? { title: changes.title.trim() || r.title } : {}),
        ...(changes.noteId !== undefined ? { noteId: changes.noteId } : {}),
        ...(changes.dueDate !== undefined
          ? { dueDate: changes.dueDate, snoozedUntil: undefined, lastNotified: undefined, status: "upcoming" as const }
          : {}),
      })),
    [mutate]
  );

  const complete = useCallback((id: string) => mutate(id, () => ({ status: "completed" })), [mutate]);
  const dismiss = useCallback((id: string) => mutate(id, () => ({ status: "dismissed" })), [mutate]);
  const snooze = useCallback(
    (id: string, until: number) => mutate(id, () => ({ status: "upcoming", snoozedUntil: until, lastNotified: undefined })),
    [mutate]
  );
  const remove = useCallback(
    async (id: string) => {
      await removeItem("reminder", id);
      setReminders((prev) => prev.filter((r) => r.id !== id));
      notifyChanged();
    },
    [notifyChanged]
  );

  // Poller: fire one browser notification per due reminder
  useEffect(() => {
    if (!poll || !isUnlocked || !session) return;
    let busy = false;
    const tick = async () => {
      if (busy || !canShowNotifications()) return;
      busy = true;
      try {
        const now = Date.now();
        for (const r of remindersRef.current) {
          if (r.status !== "upcoming") continue;
          if (r.snoozedUntil && r.snoozedUntil > now) continue;
          const due = effectiveDue(r);
          if (due > now) continue;
          if (r.lastNotified && r.lastNotified >= due) continue;
          showNotification(r.title, {
            body: `Due ${new Date(due).toLocaleString()}`,
            tag: `reminder-${r.id}`,
          });
          await mutate(r.id, () => ({ lastNotified: now }));
        }
      } catch (e) {
        console.error("Reminder poll failed", e);
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [poll, isUnlocked, session, mutate, reminders.length]);

  return useMemo(
    () => ({ reminders, loading, create, update, complete, dismiss, snooze, remove, refresh }),
    [reminders, loading, create, update, complete, dismiss, snooze, remove, refresh]
  );
}
