"use client";

import { useEffect, useState } from "react";
import type { Folder, Note, NotePatch, NoteVersion, Project, SaveStatus } from "@/hooks/use-notes";

interface Props {
  note: Note;
  projects: Project[];
  folders: Folder[];
  saveStatus: SaveStatus;
  onEdit: (patch: NotePatch) => void;
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
  onDelete: () => void;
  onListVersions: () => Promise<NoteVersion[]>;
  onRestoreVersion: (v: NoteVersion) => void;
  extraActions?: React.ReactNode;
}

const field = "w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500";

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: "",
  saving: "Saving…",
  saved: "Saved (encrypted)",
  error: "Could not save — retrying on next edit",
};

export function NoteEditorPane(p: Props) {
  const { note } = p;
  const [tagInput, setTagInput] = useState("");
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // reset transient UI when switching notes
  useEffect(() => {
    setVersions(null);
    setTagInput("");
    setConfirmDelete(false);
  }, [note.id]);

  const projectFolders = p.folders.filter((f) => f.projectId === note.projectId);

  return (
    <div className="bg-white rounded-lg p-6 shadow-sm space-y-4">
      <label className="block text-sm font-medium text-gray-700">
        Title
        <input
          type="text"
          className={field}
          value={note.title}
          onChange={(e) => p.onEdit({ title: e.target.value })}
          placeholder="Note title"
        />
      </label>

      <label className="block text-sm font-medium text-gray-700">
        Content
        <textarea
          rows={10}
          className={`${field} resize-y`}
          value={note.content}
          onChange={(e) => p.onEdit({ content: e.target.value })}
          placeholder="Write your note…"
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-gray-700">
          Project
          <select
            className={field}
            value={note.projectId}
            onChange={(e) => p.onEdit({ projectId: e.target.value, folderId: "" })}
          >
            <option value="">(No project)</option>
            {p.projects.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-gray-700">
          Folder
          <select
            className={field}
            value={note.folderId}
            disabled={!note.projectId}
            onChange={(e) => p.onEdit({ folderId: e.target.value })}
          >
            <option value="">(No folder)</option>
            {projectFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div>
        <span className="block text-sm font-medium text-gray-700 mb-1">Tags</span>
        <div className="flex flex-wrap gap-2 mb-2">
          {note.tags.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded bg-indigo-100 px-2 py-1 text-xs text-indigo-700">
              #{t}
              <button type="button" aria-label={`Remove tag ${t}`} onClick={() => p.onRemoveTag(t)} className="font-bold">
                ×
              </button>
            </span>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            p.onAddTag(tagInput);
            setTagInput("");
          }}
          className="flex gap-2"
        >
          <input
            className={field}
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="Add a tag and press Enter"
            aria-label="New tag"
          />
          <button type="submit" className="px-3 rounded-md border border-indigo-300 text-indigo-600 text-sm">
            Add
          </button>
        </form>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
        <span className="text-xs text-gray-500 mr-auto" role="status">
          {STATUS_TEXT[p.saveStatus]}
        </span>
        {p.extraActions}
        <button
          type="button"
          className="px-3 py-1.5 rounded-md border border-gray-300 text-sm text-gray-700 hover:bg-gray-50"
          onClick={async () => setVersions(versions ? null : await p.onListVersions())}
        >
          {versions ? "Hide history" : "History"}
        </button>
        {confirmDelete ? (
          <>
            <button
              type="button"
              className="px-3 py-1.5 rounded-md bg-red-600 text-white text-sm"
              onClick={p.onDelete}
            >
              Confirm delete
            </button>
            <button type="button" className="px-3 py-1.5 text-sm text-gray-600" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="px-3 py-1.5 rounded-md border border-red-300 text-red-600 text-sm hover:bg-red-50"
            onClick={() => setConfirmDelete(true)}
          >
            Delete
          </button>
        )}
      </div>

      {versions && (
        <div className="rounded-md border border-gray-200 divide-y divide-gray-100">
          {versions.length === 0 ? (
            <p className="p-3 text-sm text-gray-500">No earlier versions yet.</p>
          ) : (
            versions.map((v) => (
              <div key={v.id} className="flex items-center gap-3 p-3 text-sm">
                <span className="flex-1 truncate">
                  <span className="text-gray-500">{new Date(v.savedAt).toLocaleString()}</span> — {v.title || "Untitled"}
                </span>
                <button
                  type="button"
                  className="text-indigo-600 underline"
                  onClick={() => {
                    p.onRestoreVersion(v);
                    setVersions(null);
                  }}
                >
                  Restore
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
