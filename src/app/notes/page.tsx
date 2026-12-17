"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase-client";
import { useMasterPassword } from "@/hooks/use-master-password";
import { useNotes } from "@/hooks/use-notes";
import { VaultGate } from "@/components/VaultGate";
import { ViewSwitcher } from "@/components/ViewSwitcher";
import { NoteList } from "@/components/NoteList";
import { NoteEditorPane } from "@/components/NoteEditorPane";
import { RemindersCenter } from "@/components/RemindersCenter";
import { ReminderForm } from "@/components/ReminderForm";
import { GmailConnect } from "@/components/GmailConnect";
import { GmailEmailList } from "@/components/GmailEmailList";
import SyncAndBackup from "@/components/SyncAndBackup";

const pill = (active: boolean) =>
  `inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium border whitespace-nowrap ${
    active
      ? "bg-indigo-600 border-indigo-600 text-white"
      : "bg-white border-gray-300 text-gray-600 hover:bg-gray-50"
  }`;

function Workspace() {
  const notes = useNotes();
  const [newProject, setNewProject] = useState("");
  const [newFolder, setNewFolder] = useState("");
  const [showReminderForm, setShowReminderForm] = useState(false);
  const { filters } = notes;
  const folderOptions = notes.folders.filter((f) => f.projectId === filters.projectId);

  return (
    <div className="space-y-4">
      {notes.loadError && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{notes.loadError}</p>}
      {notes.undecryptable > 0 && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          {notes.undecryptable} item(s) could not be decrypted with this key and were skipped.
        </p>
      )}

      {/* toolbar */}
      <div className="bg-white rounded-lg p-3 shadow-sm flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={filters.search}
          onChange={(e) => notes.setSearch(e.target.value)}
          placeholder="Search notes…"
          aria-label="Search notes"
          className="flex-1 min-w-[12rem] px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <ViewSwitcher value={notes.viewMode} onChange={notes.setViewMode} />
        <button
          type="button"
          onClick={() => void notes.createNote()}
          className="px-4 py-2 rounded-md bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-500"
        >
          + New note
        </button>
      </div>

      {/* projects / folders / tags */}
      <div className="bg-white rounded-lg p-3 shadow-sm space-y-3">
        <div className="flex gap-2 overflow-x-auto items-center">
          <span className="text-xs uppercase text-gray-400 w-16 shrink-0">Projects</span>
          <button type="button" className={pill(filters.projectId === null)} onClick={() => notes.setProjectFilter(null)}>
            All
          </button>
          {notes.projects.map((p) => (
            <span key={p.id} className="inline-flex items-center gap-1">
              <button type="button" className={pill(filters.projectId === p.id)} onClick={() => notes.setProjectFilter(p.id)}>
                {p.name}
              </button>
              {filters.projectId === p.id && (
                <button
                  type="button"
                  aria-label={`Delete project ${p.name}`}
                  title="Delete project (notes move to the root)"
                  className="text-gray-400 hover:text-red-600 px-1"
                  onClick={() => {
                    if (window.confirm(`Delete project “${p.name}”? Its notes are kept and moved out of the project.`))
                      void notes.deleteProject(p.id);
                  }}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          <form
            className="inline-flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              void notes.createProject(newProject).then(() => setNewProject(""));
            }}
          >
            <input
              value={newProject}
              onChange={(e) => setNewProject(e.target.value)}
              placeholder="New project"
              aria-label="New project name"
              className="px-2 py-1 border border-gray-300 rounded-md text-sm w-32"
            />
          </form>
        </div>

        {filters.projectId && (
          <div className="flex gap-2 overflow-x-auto items-center">
            <span className="text-xs uppercase text-gray-400 w-16 shrink-0">Folders</span>
            <button type="button" className={pill(filters.folderId === null)} onClick={() => notes.setFolderFilter(null)}>
              All
            </button>
            {folderOptions.map((f) => (
              <span key={f.id} className="inline-flex items-center gap-1">
                <button type="button" className={pill(filters.folderId === f.id)} onClick={() => notes.setFolderFilter(f.id)}>
                  {f.name}
                </button>
                {filters.folderId === f.id && (
                  <button
                    type="button"
                    aria-label={`Delete folder ${f.name}`}
                    className="text-gray-400 hover:text-red-600 px-1"
                    onClick={() => {
                      if (window.confirm(`Delete folder “${f.name}”? Its notes are kept.`)) void notes.deleteFolder(f.id);
                    }}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            <form
              className="inline-flex gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (filters.projectId) void notes.createFolder(filters.projectId, newFolder).then(() => setNewFolder(""));
              }}
            >
              <input
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                placeholder="New folder"
                aria-label="New folder name"
                className="px-2 py-1 border border-gray-300 rounded-md text-sm w-32"
              />
            </form>
          </div>
        )}

        {notes.allTags.length > 0 && (
          <div className="flex gap-2 overflow-x-auto items-center">
            <span className="text-xs uppercase text-gray-400 w-16 shrink-0">Tags</span>
            <button type="button" className={pill(filters.tag === null)} onClick={() => notes.setTagFilter(null)}>
              All
            </button>
            {notes.allTags.map((t) => (
              <button key={t} type="button" className={pill(filters.tag === t)} onClick={() => notes.setTagFilter(filters.tag === t ? null : t)}>
                #{t}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* open note tabs */}
      {notes.openNotes.length > 0 && (
        <div role="tablist" aria-label="Open notes" className="flex gap-2 overflow-x-auto">
          {notes.openNotes.map((n) => (
            <span
              key={n.id}
              className={`inline-flex items-center rounded-md border text-sm ${
                n.id === notes.currentNoteId ? "bg-indigo-100 border-indigo-300 text-indigo-700" : "bg-white border-gray-300 text-gray-600"
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={n.id === notes.currentNoteId}
                className="px-3 py-1.5 max-w-[12rem] truncate"
                onClick={() => notes.selectNote(n.id)}
              >
                {n.title || "Untitled"}
              </button>
              <button type="button" aria-label={`Close ${n.title || "note"}`} className="pr-2 text-gray-400 hover:text-gray-700" onClick={() => void notes.closeTab(n.id)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {/* editor */}
      {notes.currentNote && (
        <NoteEditorPane
          note={notes.currentNote}
          projects={notes.projects}
          folders={notes.folders}
          saveStatus={notes.saveStatus}
          onEdit={(patch) => notes.editNote(notes.currentNote!.id, patch)}
          onAddTag={(t) => notes.addTag(notes.currentNote!.id, t)}
          onRemoveTag={(t) => notes.removeTag(notes.currentNote!.id, t)}
          onDelete={() => void notes.deleteNote(notes.currentNote!.id)}
          onListVersions={() => notes.listVersions(notes.currentNote!.id)}
          onRestoreVersion={(v) => void notes.restoreVersion(notes.currentNote!.id, v)}
          extraActions={
            <button
              type="button"
              className="px-3 py-1.5 rounded-md border border-indigo-300 text-indigo-600 text-sm hover:bg-indigo-50"
              onClick={() => setShowReminderForm(true)}
            >
              Add reminder
            </button>
          }
        />
      )}

      {showReminderForm && notes.currentNote && (
        <ReminderForm
          noteId={notes.currentNote.id}
          noteTitle={notes.currentNote.title}
          noteContent={notes.currentNote.content}
          onClose={() => setShowReminderForm(false)}
        />
      )}

      {/* list */}
      <section className="bg-white rounded-lg p-4 shadow-sm">
        <h2 className="text-lg font-medium text-gray-900 mb-3">
          {notes.loading
            ? "Loading…"
            : `Your notes (${notes.filteredNotes.length}${notes.filteredNotes.length !== notes.notes.length ? ` of ${notes.notes.length}` : ""})`}
        </h2>
        <NoteList
          notes={notes.filteredNotes}
          projects={notes.projects}
          folders={notes.folders}
          view={notes.viewMode}
          currentNoteId={notes.currentNoteId}
          onSelect={notes.selectNote}
        />
      </section>

      <RemindersCenter
        onOpenNote={notes.selectNote}
        getNoteTitle={(id) => notes.notes.find((n) => n.id === id)?.title}
      />

      <SyncAndBackup />

      <GmailConnect />
      <GmailEmailList />
    </div>
  );
}

export default function NotesPage() {
  const router = useRouter();
  const { lock, isUnlocked } = useMasterPassword();
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return;
      if (!data.user) router.replace("/login");
      else setEmail(data.user.email ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [router]);

  const logout = async () => {
    lock();
    await supabase.auth.signOut();
    router.replace("/login");
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-6xl mx-auto flex items-center justify-between px-6 py-4">
          <span className="text-xl font-bold text-indigo-600">getitdone</span>
          <div className="flex items-center gap-4 text-sm">
            {email && <span className="text-gray-600 hidden sm:inline">{email}</span>}
            {isUnlocked && (
              <button type="button" onClick={lock} className="text-gray-600 underline hover:text-gray-900">
                Lock
              </button>
            )}
            <button type="button" onClick={() => void logout()} className="text-indigo-600 underline hover:text-indigo-500">
              Log out
            </button>
          </div>
        </div>
      </nav>
      <main className="max-w-6xl mx-auto py-6 px-4 sm:px-6 space-y-4">
        <h1 className="text-3xl font-bold text-gray-900">Notes</h1>
        <VaultGate>
          <Workspace />
        </VaultGate>
      </main>
    </div>
  );
}
