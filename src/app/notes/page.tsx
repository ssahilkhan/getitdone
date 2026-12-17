"use client";

import { useEffect, useState } from "react";
import { indexedDBPersistence } from "@/lib/indexeddb-persistence";
import { useMasterPassword } from "@/hooks/use-master-password";
import useNotes from "@/components/NotesEditor";
import { RemindersCenter } from "@/components/RemindersCenter";
import { GmailEmailList } from "@/components/GmailEmailList";

export default function NotesPage() {
  const { isUnlocked } = useMasterPassword();
  const {
    notes,
    currentNoteId,
    isDirty,
    saveStatus,
    noteTabs,
    createNote,
    editNote,
    deleteNote,
    selectNote,
    saveNote,
    getCurrentNote,
    setProjectFilter,
    setFolderFilter,
    setTagFilter,
    allTags,
    selectedProjectFilter,
    selectedFolderFilter,
    selectedTagFilter,
    loadProjects,
    shouldAutoLock,
  } = useNotes();

  const [viewMode, setViewMode] = useState<"card" | "compact" | "timeline">("card");
  const [showReminderForm, setShowReminderForm] = useState(false);

  useEffect(() => {
    // Load projects on mount (when unlocked)
    if (isUnlocked) {
      loadProjects();
    }

    const autoLockInterval = setInterval(() => {
      // Poll shouldAutoLock periodically
      if (shouldAutoLock()) {
        // Auto-lock managed by hook state
      }
    }, 60000);

    return () => clearInterval(autoLockInterval);
  }, [isUnlocked, loadProjects, shouldAutoLock]);

  // Load reminders for current note
  useEffect(() => {
    if (isUnlocked && currentNoteId) {
      indexedDBPersistence.getRemindersForNote(currentNoteId).then((reminders) => {
        // Reminders are already loaded into RemindersCenter via its own effect
      }).catch((e) => {
        console.error("Failed to load reminders for note:", e);
      });
    }
  }, [isUnlocked, currentNoteId]);

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto flex items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="text-xl font-bold text-indigo-600">getitdone</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-600">
              Welcome, {(navigator as any).user?.email || "User"}
            </span>
            {isUnlocked && (
              <button
                onClick={() => {}}
                className="hidden sm:flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-indigo-600 underline hover:text-indigo-500"
              >
                Logout
              </button>
            )}
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto py-6 px-6">
        <h1 className="mb-6 text-3xl font-bold text-gray-900">
          Notes
        </h1>

        {isUnlocked ? (
          <div className="space-y-4">
            {/* Filter Controls */}
            <div className="bg-white rounded-lg p-3 mb-4 shadow-sm">
              <div className="flex gap-2 overflow-x-auto">
                {/* Project Filter Pill */}
                <button
                  key="all-projects"
                  onClick={() => setProjectFilter(null)}
                  className={
                    selectedProjectFilter === null
                      ? "inline-flex items-center rounded-md bg-white px-3 py-1.5 text-sm font-medium text-indigo-600 border border-indigo-600"
                      : "inline-flex items-center rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-50"
                  }
                >
                  All Projects
                </button>

                {/* Folder Filter Pill */}
                <button
                  key="all-folders"
                  onClick={() => setFolderFilter(null)}
                  className={
                    selectedFolderFilter === null
                      ? "inline-flex items-center rounded-md bg-white px-3 py-1.5 text-sm font-medium text-indigo-600 border border-indigo-600"
                      : "inline-flex items-center rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-50"
                  }
                >
                  All Folders
                </button>

                {/* Tag Filter Pill */}
                <button
                  key="all-tags"
                  onClick={() => setTagFilter(null)}
                  className={
                    selectedTagFilter === null
                      ? "inline-flex items-center rounded-md bg-white px-3 py-1.5 text-sm font-medium text-indigo-600 border border-indigo-600"
                      : "inline-flex items-center rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-50"
                  }
                >
                  All Tags
                </button>
              </div>
            </div>

            {/* Projects/Folders/Filters State Display */}
            {selectedProjectFilter || selectedFolderFilter || selectedTagFilter && (
              <div className="mb-4 p-3 rounded-md border" style={{
                borderColor: selectedProjectFilter ? "indigo-500" : selectedFolderFilter ? "indigo-500" : "indigo-500",
                background: selectedProjectFilter ? "#eef2ff" : selectedFolderFilter ? "#eef2ff" : "#f3f4f6",
              }}>
                <p className="text-sm text-gray-600">
                  {selectedProjectFilter
                    ? `Project: ${decodeURIComponent(selectedProjectFilter)}`
                    : selectedFolderFilter
                      ? `Folder`
                      : `Tag: ${selectedTagFilter}`}
                </p>
              </div>
            )}

            {/* Note Tabs */}
            <div className="bg-white rounded-lg p-3 mb-4 shadow-sm">
              <div className="flex gap-2 overflow-x-auto">
                {noteTabs.map((tab) => {
                  const isSelected = currentNoteId === tab.id;
                  const hasProject = tab.projectId ? ` (Project ${tab.projectId.slice(-4)})` : "";
                  const hasFolder = tab.folderId ? ` in Folder ${tab.folderId.slice(-4)}` : "";

                  return (
                    <button
                      key={tab.id}
                      onClick={() => selectNote(tab.id)}
                      className={
                        isSelected
                          ? "inline-flex items-center rounded-md bg-indigo-100 px-3 py-1.5 text-sm font-medium text-indigo-600"
                          : "inline-flex items-center rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-50"
                      }
                    >
                      {tab.title}{hasProject}{hasFolder}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Note Editor Area */}
            <div className="bg-white rounded-lg p-6 shadow-sm min-h-[350px]">
              {currentNoteId ? (
                <div>
                  {/* Note Title Input */}
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Title
                    </label>
                    <input
                      type="text"
                      value={getCurrentNote()?.title || ""}
                      onChange={(e) => {
                        if (isUnlocked && currentNoteId) {
                          editNote({ title: e.target.value });
                        }
                      }}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus-outline-none"
                      placeholder="Enter note title"
                    />
                  </div>

                  {/* Note Content Editor */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Content
                    </label>
                    <textarea
                      rows={8}
                      value={getCurrentNote()?.content || ""}
                      onChange={(e) => {
                        if (isUnlocked && currentNoteId) {
                          editNote({ content: e.target.value });
                        }
                      }}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus-outline-none resize-none"
                      placeholder="Write your note here..."
                    />
                  </div>

                  {/* Project/Folder/Tag Selection */}
                  {currentNoteId && (
                    <div className="mt-4 space-y-3">
                      {/* Project Selector */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Project
                        </label>
                        <select
                          onChange={(e) => {
                            if (isUnlocked && currentNoteId) {
                              editNote({ projectId: e.target.value });
                            }
                          }}
                          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus-outline-none"
                        >
                          <option value="">(No Project)</option>
{notes.length > 0 &&
                              notes.some((n) => n.projectId)
                                ? notes
                                    .filter((n) => n.projectId)
                                    .map((n) => n.projectId)
                                    .forEach((pid) => {
                                      const option = document.createElement("option");
                                      option.value = pid;
                                      option.text = notes.find((nn) => nn.projectId === pid)?.title.slice(0, 20) || "Project";
                                      ;(document.querySelector("select") as HTMLSelectElement).add(option);
                                    })
                                : null}
                        </select>
                      </div>

                      {/* Tag Input */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Tags
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {allTags.map((tag) => {
                            const isSelected = (note.tagNames || []).includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => {
                                  if (isUnlocked && currentNoteId) {
                                    editNote({ addTag: tag });
                                  }
                                }}
                                className={
                                  isSelected
                                    ? "inline-flex items-center rounded-md bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-600"
                                    : "inline-flex items-center rounded-md border border-indigo-300 px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-100"
                                }
                              />
                            )
                          })}
                        </div>
                        <input
                          type="text"
                          onChange={(e) => {
                            if (isUnlocked && currentNoteId) {
                              const newTag = e.target.value.trim();
                              if (newTag) {
                                editNote({ addTag: newTag });
                                e.target.value = "";
                              }
                            }
                          }}
                          className="w-full px-3 py-2 border border-indigo-300 rounded-md focus:ring-indigo-500 focus-outline-none text-sm py-1"
                          placeholder="Add new tag..."
                        />
                      </div>
                    </div>
                  )} else {
                    <p className="text-gray-500">
                      <strong>Create your first note</strong>{" "}(click + below)
                    </p>
                  }

                  {/* Save Status */}
                  {saveStatus !== "idle" && (
                    <div className="mt-3 p-3 rounded-md" style={{ background: saveStatus === "saved" ? "#d1e7dd" : "#f8d7da" }}>
                      <span className="text-sm">
                        {saveStatus === "saved"
                          ? "Saved"
                          : saveStatus === "error"
                            ? "Error saving"
                            : "Saving..."}
                      </span>
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="mt-4 flex gap-2">
                    <button
                      onClick={() => createNote()}
                      className="flex-1 flex items-center justify-center rounded-md px-4 py-2 border border-indigo-600 bg-indigo-600 text-white font-medium text-sm hover:bg-indigo-500 transition-colors">
                      + New Note
                    </button>
                    {currentNoteId && (
                      <button
                        onClick={() => deleteNote()}
                        className="flex-1 flex items-center justify-center rounded-md px-4 py-2 border border-red-400 bg-red-100 text-red-600 font-medium text-sm hover:bg-red-200 transition-colors"
                        aria-label="Delete note"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-gray-500">
                  <strong>Create your first note</strong>{" "}(click + below)
                </p>
              )}

              {/* Save Status */}
              {saveStatus !== "idle" && (
                <div className="mt-3 p-3 rounded-md" style={{ background: saveStatus === "saved" ? "#d1e7dd" : "#f8d7da" }}>
                  <span className="text-sm">
                    {saveStatus === "saved"
                      ? "Saved"
                      : saveStatus === "error"
                        ? "Error saving"
                        : "Saving..."}
                  </span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="mt-4 flex gap-2">
                <button
                  onClick={() => createNote()}
                  className="flex-1 flex items-center justify-center rounded-md px-4 py-2 border border-indigo-600 bg-indigo-600 text-white font-medium text-sm hover:bg-indigo-500 transition-colors">
                  + New Note
                </button>
                {currentNoteId && (
                  <button
                    onClick={() => deleteNote()}
                    className="flex-1 flex items-center justify-center rounded-md px-4 py-2 border border-red-400 bg-red-100 text-red-600 font-medium text-sm hover:bg-red-200 transition-colors"
                    aria-label="Delete note"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>

            {/* Notes List Area - shows all notes in current view */}
            <div className="mt-6 bg-white rounded-lg p-6 shadow-sm">
              <h2 className="text-lg font-medium text-gray-900 mb-4">
                {noteTabs.length === 0
                  ? "No notes yet"
                  : `Your Notes (${noteTabs.length})`}
              </h2>

              {noteTabs.length === 0 ? (
                <p className="text-gray-500">
                  Create your first note using the button above.
                </p>
              ) : (
                <div className="space-y-3" id="notes-list">
                  {noteTabs.map((tab) => {
                    const filteredNote = notes.find((n) => n.id === tab.id);
                    if (!filteredNote) return null;

                    // Apply filters
                    const projectMatches = !setProjectFilter || filteredNote.projectId === setProjectFilter;
                    const folderMatches = !setFolderFilter || filteredNote.folderId === setFolderFilter;
                    const tagMatches = !setTagFilter || (filteredNote.tagNames || []).includes(setTagFilter);

                    if (!projectMatches || !folderMatches || !tagMatches) {
                      return null;
                    }

                    // Render note based on current view mode
                    const viewClass = viewMode;

                    return (
                      <div
                        key={tab.id}
                        className={`p-4 rounded-md border cursor-pointer hover:bg-gray-50 transition-colors ${viewClass}-view`}
                        onClick={() => selectNote(tab.id)}
                      >
                        <h3 className="font-medium text-gray-800 line-clamp-2">
                          {filteredNote.title}
                        </h3>
                        <p className="text-sm text-gray-500 line-clamp-1 mt-1">
                          {filteredNote.content?.slice(0, 100)}{"..."}
                        </p>
                        <div className="text-xs text-gray-400 mt-1">
                          {filteredNote.projectId ? `Project: ${filteredNote.projectId}` : ""}
                          {filteredNote.folderId ? ` | Folder: ${filteredNote.folderId}` : ""}
                          {filteredNote.tagNames?.length
                            ? ` | Tags: ${filteredNote.tagNames.join(", ")}`
                            : ""}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Reminders Center */}
            <RemindersCenter />

            {/* Reminder Form - appears when adding reminder from notes */}
            {isUnlocked && currentNoteId && (
              <ReminderForm
                noteId={currentNoteId}
                onClose={() => setShowReminderForm(false)}
                onSave={(reminder) => {
                  setShowReminderForm(false);
                  // Save reminder to IndexedDB
                  indexedDBPersistence.setReminder(reminder as StoredReminder).then(() => {
                    loadReminders();
                  }).catch((e) => {
                    console.error("Failed to save reminder:", e);
                  });
                }}
                noteTitle={getCurrentNote()?.title || ""}
                noteContent={getCurrentNote()?.content || ""}
              />
            )}

            {/* Gmail Integration */}
            <GmailConnect
              onConnect={() => {}}
              onDisconnect={() => {}}
              onSync={() => {}}
            />

            {/* Gmail Email List - shows imported emails */}
            <GmailEmailList />
          </div>
        ) : (
          <div className="bg-white rounded-lg p-8 shadow-sm text-center">
            <h2 className="mb-4 text-2xl font-bold text-gray-900">
              Locked
            </h2>
            <p className="text-gray-600">
              Please unlock your master password to access and create notes.
            </p>
            <button
              onClick={() => {}}
              className="mt-3 inline-flex items-center justify-center rounded-md px-4 py-2 border border-indigo-600 bg-indigo-600 text-white font-medium text-sm hover:bg-indigo-500 transition-colors">
              Unlock Master Password
            </button>
          </div>
        )}
      </main>
    </div>
  );
}