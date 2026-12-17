"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import {
  getViewMode,
  listItems,
  newId,
  putItem,
  removeItem,
  setViewMode as persistViewMode,
  type FolderPayload,
  type Item,
  type NotePayload,
  type NoteVersionPayload,
  type ProjectPayload,
  type ViewMode,
} from "@/lib/vault";

export const AUTOSAVE_DELAY_MS = 1000;
export const MAX_VERSIONS_PER_NOTE = 20;

export type SaveStatus = "idle" | "saving" | "saved" | "error";

export interface Note extends NotePayload {
  id: string;
  updatedAt: number;
}
export interface Project extends ProjectPayload {
  id: string;
}
export interface Folder extends FolderPayload {
  id: string;
}
export interface NoteVersion extends NoteVersionPayload {
  id: string;
}

export type NotePatch = Partial<Pick<NotePayload, "title" | "content" | "projectId" | "folderId" | "tags">>;

export interface NoteFilters {
  projectId: string | null;
  folderId: string | null;
  tag: string | null;
  search: string;
}

const toNote = (i: Item<"note">): Note => ({ ...i.data, id: i.id, updatedAt: i.updatedAt });

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#/, "").toLowerCase().slice(0, 40);
}

/** Pure filter used by the UI and tests: project / folder / tag / free-text search. */
export function filterNotes(notes: Note[], f: NoteFilters): Note[] {
  const q = f.search.trim().toLowerCase();
  return notes.filter((n) => {
    if (f.projectId && n.projectId !== f.projectId) return false;
    if (f.folderId && n.folderId !== f.folderId) return false;
    if (f.tag && !n.tags.includes(f.tag)) return false;
    if (q) {
      const hay = `${n.title}\n${n.content}\n${n.tags.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function useNotes() {
  const { session, isUnlocked } = useMasterPassword();

  const [notes, setNotes] = useState<Note[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [undecryptable, setUndecryptable] = useState(0);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [currentNoteId, setCurrentNoteId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [viewMode, setViewModeState] = useState<ViewMode>("card");
  const [filters, setFilters] = useState<NoteFilters>({ projectId: null, folderId: null, tag: null, search: "" });

  // Pending (not yet persisted) edits per note id
  const pending = useRef(new Map<string, NotePatch>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const notesRef = useRef<Note[]>([]);
  notesRef.current = notes;
  const sessionRef = useRef(session);
  if (session) sessionRef.current = session;

  // ---------- load ----------
  const reload = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [n, p, f] = await Promise.all([
        listItems(session, "note"),
        listItems(session, "project"),
        listItems(session, "folder"),
      ]);
      setNotes(n.items.map(toNote).sort((a, b) => b.updatedAt - a.updatedAt));
      setProjects(p.items.map((i) => ({ ...i.data, id: i.id })).sort((a, b) => a.order - b.order));
      setFolders(f.items.map((i) => ({ ...i.data, id: i.id })).sort((a, b) => a.order - b.order));
      setUndecryptable(n.failed + p.failed + f.failed);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load notes");
    } finally {
      setLoading(false);
    }
  }, [session]);

  // ---------- persistence of a single note ----------
  const persistNote = useCallback(async (id: string) => {
    const s = sessionRef.current;
    const patch = pending.current.get(id);
    const base = notesRef.current.find((n) => n.id === id);
    if (!s || !patch || !base) return;
    pending.current.delete(id);
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);

    const next: NotePayload = {
      title: base.title,
      content: base.content,
      projectId: base.projectId,
      folderId: base.folderId,
      tags: base.tags,
      createdAt: base.createdAt,
      ...patch,
    };
    setSaveStatus("saving");
    try {
      const saved = await putItem(s, "note", id, next);
      if (patch.title !== undefined || patch.content !== undefined) {
        await snapshotVersion(s, id, next);
      }
      setNotes((cur) => cur.map((n) => (n.id === id ? { ...toNote(saved) } : n)));
      setSaveStatus("saved");
    } catch (e) {
      console.error("Failed to save note:", e);
      // keep the edit so it can be retried
      pending.current.set(id, { ...patch, ...(pending.current.get(id) ?? {}) });
      setSaveStatus("error");
    }
  }, []);

  const flush = useCallback(async () => {
    await Promise.all(Array.from(pending.current.keys()).map((id) => persistNote(id)));
  }, [persistNote]);

  // Best-effort flush when the tab is hidden or closed, and when the vault locks
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush as () => void);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush as () => void);
    };
  }, [flush]);

  useEffect(() => {
    if (isUnlocked && session) {
      void reload();
      void getViewMode().then(setViewModeState);
      return;
    }
    // Locked: write any pending edit (using the last session), then drop all
    // decrypted data and the key reference from memory.
    void flush().finally(() => {
      sessionRef.current = null;
      pending.current.clear();
      timers.current.forEach(clearTimeout);
      timers.current.clear();
      setNotes([]);
      setProjects([]);
      setFolders([]);
      setOpenIds([]);
      setCurrentNoteId(null);
      setSaveStatus("idle");
    });
  }, [isUnlocked, session, reload, flush]);

  // ---------- note actions ----------
  const createNote = useCallback(
    async (init?: Partial<Pick<NotePayload, "projectId" | "folderId" | "tags" | "title" | "content">>) => {
      if (!session) return null;
      const id = newId();
      const now = Date.now();
      const data: NotePayload = {
        title: init?.title ?? "Untitled note",
        content: init?.content ?? "",
        projectId: init?.projectId ?? filters.projectId ?? "",
        folderId: init?.folderId ?? filters.folderId ?? "",
        tags: init?.tags ?? (filters.tag ? [filters.tag] : []),
        createdAt: now,
      };
      const saved = await putItem(session, "note", id, data, now);
      setNotes((cur) => [toNote(saved), ...cur]);
      setOpenIds((cur) => [...cur, id]);
      setCurrentNoteId(id);
      return id;
    },
    [session, filters.projectId, filters.folderId, filters.tag]
  );

  const editNote = useCallback(
    (id: string, patch: NotePatch) => {
      const cleaned: NotePatch = { ...patch };
      if (cleaned.tags) cleaned.tags = Array.from(new Set(cleaned.tags.map(normalizeTag).filter(Boolean)));
      pending.current.set(id, { ...(pending.current.get(id) ?? {}), ...cleaned });
      // optimistic UI update
      setNotes((cur) => cur.map((n) => (n.id === id ? { ...n, ...cleaned } : n)));
      setSaveStatus("saving");
      const prev = timers.current.get(id);
      if (prev) clearTimeout(prev);
      timers.current.set(
        id,
        setTimeout(() => void persistNote(id), AUTOSAVE_DELAY_MS)
      );
    },
    [persistNote]
  );

  const deleteNote = useCallback(
    async (id: string) => {
      const t = timers.current.get(id);
      if (t) clearTimeout(t);
      timers.current.delete(id);
      pending.current.delete(id);
      await removeItem("note", id);
      setNotes((cur) => cur.filter((n) => n.id !== id));
      setOpenIds((cur) => cur.filter((x) => x !== id));
      setCurrentNoteId((cur) => (cur === id ? null : cur));
    },
    []
  );

  const selectNote = useCallback((id: string) => {
    setOpenIds((cur) => (cur.includes(id) ? cur : [...cur, id]));
    setCurrentNoteId(id);
  }, []);

  const closeTab = useCallback(
    async (id: string) => {
      await persistNote(id);
      setOpenIds((cur) => {
        const next = cur.filter((x) => x !== id);
        setCurrentNoteId((c) => (c === id ? next[next.length - 1] ?? null : c));
        return next;
      });
    },
    [persistNote]
  );

  const addTag = useCallback(
    (id: string, tag: string) => {
      const n = notesRef.current.find((x) => x.id === id);
      const t = normalizeTag(tag);
      if (!n || !t || n.tags.includes(t)) return;
      editNote(id, { tags: [...n.tags, t] });
    },
    [editNote]
  );

  const removeTag = useCallback(
    (id: string, tag: string) => {
      const n = notesRef.current.find((x) => x.id === id);
      if (n) editNote(id, { tags: n.tags.filter((t) => t !== tag) });
    },
    [editNote]
  );

  const moveNote = useCallback(
    (id: string, projectId: string, folderId: string) => editNote(id, { projectId, folderId }),
    [editNote]
  );

  // ---------- version history ----------
  const listVersions = useCallback(
    async (noteId: string): Promise<NoteVersion[]> => {
      if (!session) return [];
      const { items } = await listItems(session, "note-version");
      return items
        .filter((i) => i.data.noteId === noteId)
        .map((i) => ({ ...i.data, id: i.id }))
        .sort((a, b) => b.savedAt - a.savedAt);
    },
    [session]
  );

  const restoreVersion = useCallback(
    async (noteId: string, version: NoteVersion) => {
      await persistNote(noteId);
      editNote(noteId, { title: version.title, content: version.content });
      await persistNote(noteId);
    },
    [editNote, persistNote]
  );

  // ---------- projects & folders ----------
  const createProject = useCallback(
    async (name: string) => {
      if (!session || !name.trim()) return null;
      const id = newId();
      const order = projects.length;
      await putItem(session, "project", id, { name: name.trim(), order });
      setProjects((cur) => [...cur, { id, name: name.trim(), order }]);
      return id;
    },
    [session, projects.length]
  );

  const renameProject = useCallback(
    async (id: string, name: string) => {
      if (!session || !name.trim()) return;
      const p = projects.find((x) => x.id === id);
      if (!p) return;
      await putItem(session, "project", id, { name: name.trim(), order: p.order });
      setProjects((cur) => cur.map((x) => (x.id === id ? { ...x, name: name.trim() } : x)));
    },
    [session, projects]
  );

  const deleteProject = useCallback(
    async (id: string) => {
      await flush();
      // notes in the project (and its folders) move to the root; nothing is lost
      const projectFolders = folders.filter((f) => f.projectId === id).map((f) => f.id);
      for (const n of notesRef.current) {
        if (n.projectId === id || projectFolders.includes(n.folderId)) {
          editNote(n.id, { projectId: n.projectId === id ? "" : n.projectId, folderId: projectFolders.includes(n.folderId) ? "" : n.folderId });
        }
      }
      for (const fid of projectFolders) await removeItem("folder", fid);
      await removeItem("project", id);
      setFolders((cur) => cur.filter((f) => f.projectId !== id));
      setProjects((cur) => cur.filter((p) => p.id !== id));
      setFilters((f) => (f.projectId === id ? { ...f, projectId: null, folderId: null } : f));
    },
    [flush, folders, editNote]
  );

  const createFolder = useCallback(
    async (projectId: string, name: string) => {
      if (!session || !name.trim()) return null;
      const id = newId();
      const order = folders.filter((f) => f.projectId === projectId).length;
      await putItem(session, "folder", id, { name: name.trim(), projectId, order });
      setFolders((cur) => [...cur, { id, name: name.trim(), projectId, order }]);
      return id;
    },
    [session, folders]
  );

  const deleteFolder = useCallback(
    async (id: string) => {
      for (const n of notesRef.current) if (n.folderId === id) editNote(n.id, { folderId: "" });
      await removeItem("folder", id);
      setFolders((cur) => cur.filter((f) => f.id !== id));
      setFilters((f) => (f.folderId === id ? { ...f, folderId: null } : f));
    },
    [editNote]
  );

  // ---------- filters & view ----------
  const setProjectFilter = useCallback(
    (projectId: string | null) => setFilters((f) => ({ ...f, projectId, folderId: null })),
    []
  );
  const setFolderFilter = useCallback((folderId: string | null) => setFilters((f) => ({ ...f, folderId })), []);
  const setTagFilter = useCallback((tag: string | null) => setFilters((f) => ({ ...f, tag })), []);
  const setSearch = useCallback((search: string) => setFilters((f) => ({ ...f, search })), []);

  const setViewMode = useCallback((view: ViewMode) => {
    setViewModeState(view);
    void persistViewMode(view);
  }, []);

  const filteredNotes = useMemo(() => filterNotes(notes, filters), [notes, filters]);
  const allTags = useMemo(() => Array.from(new Set(notes.flatMap((n) => n.tags))).sort(), [notes]);
  const currentNote = useMemo(() => notes.find((n) => n.id === currentNoteId) ?? null, [notes, currentNoteId]);
  const openNotes = useMemo(
    () => openIds.map((id) => notes.find((n) => n.id === id)).filter((n): n is Note => !!n),
    [openIds, notes]
  );

  return {
    // data
    notes,
    filteredNotes,
    projects,
    folders,
    allTags,
    openNotes,
    currentNote,
    currentNoteId,
    loading,
    loadError,
    undecryptable,
    saveStatus,
    viewMode,
    filters,
    // note actions
    createNote,
    editNote,
    deleteNote,
    selectNote,
    closeTab,
    addTag,
    removeTag,
    moveNote,
    flush,
    reload,
    listVersions,
    restoreVersion,
    // organisation
    createProject,
    renameProject,
    deleteProject,
    createFolder,
    deleteFolder,
    // filters / view
    setProjectFilter,
    setFolderFilter,
    setTagFilter,
    setSearch,
    setViewMode,
  };
}

/** Save a history snapshot (skips if identical to the newest) and prune old ones. */
async function snapshotVersion(
  session: NonNullable<ReturnType<typeof useMasterPassword>["session"]>,
  noteId: string,
  note: NotePayload
): Promise<void> {
  const { items } = await listItems(session, "note-version");
  const mine = items.filter((i) => i.data.noteId === noteId).sort((a, b) => b.data.savedAt - a.data.savedAt);
  const latest = mine[0];
  if (latest && latest.data.title === note.title && latest.data.content === note.content) return;
  await putItem(session, "note-version", newId(), {
    noteId,
    title: note.title,
    content: note.content,
    savedAt: Date.now(),
  });
  for (const old of mine.slice(MAX_VERSIONS_PER_NOTE - 1)) await removeItem("note-version", old.id);
}
