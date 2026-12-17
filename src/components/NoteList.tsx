"use client";

import type { Folder, Note, Project } from "@/hooks/use-notes";
import type { ViewMode } from "@/lib/vault";

interface Props {
  notes: Note[];
  projects: Project[];
  folders: Folder[];
  view: ViewMode;
  currentNoteId: string | null;
  onSelect: (id: string) => void;
}

const fmt = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "full" });

function Tags({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((t) => (
        <span key={t} className="rounded bg-indigo-50 px-1.5 py-0.5 text-xs text-indigo-600">
          #{t}
        </span>
      ))}
    </span>
  );
}

export function NoteList({ notes, projects, folders, view, currentNoteId, onSelect }: Props) {
  if (notes.length === 0) {
    return <p className="text-gray-500 text-sm">No notes match. Create one with “New note”.</p>;
  }
  const where = (n: Note) =>
    [projects.find((p) => p.id === n.projectId)?.name, folders.find((f) => f.id === n.folderId)?.name]
      .filter(Boolean)
      .join(" / ");
  const active = (n: Note) => (n.id === currentNoteId ? "border-indigo-500 bg-indigo-50" : "border-gray-200 bg-white");

  if (view === "compact") {
    return (
      <ul className="divide-y divide-gray-100 border border-gray-200 rounded-md bg-white">
        {notes.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => onSelect(n.id)}
              className={`w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-gray-50 ${n.id === currentNoteId ? "bg-indigo-50" : ""}`}
            >
              <span className="flex-1 truncate text-sm font-medium text-gray-800">{n.title || "Untitled"}</span>
              <Tags tags={n.tags} />
              <span className="text-xs text-gray-400 whitespace-nowrap">{fmt(n.updatedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  if (view === "timeline") {
    const sorted = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
    const groups: { day: string; items: Note[] }[] = [];
    for (const n of sorted) {
      const d = day(n.updatedAt);
      const last = groups[groups.length - 1];
      if (last && last.day === d) last.items.push(n);
      else groups.push({ day: d, items: [n] });
    }
    return (
      <div className="space-y-5">
        {groups.map((g) => (
          <section key={g.day}>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">{g.day}</h3>
            <ol className="border-l-2 border-indigo-200 pl-4 space-y-2">
              {g.items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(n.id)}
                    className={`w-full text-left rounded-md border p-3 hover:bg-gray-50 ${active(n)}`}
                  >
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-gray-800 truncate">{n.title || "Untitled"}</span>
                      <span className="text-xs text-gray-400 whitespace-nowrap">
                        {new Date(n.updatedAt).toLocaleTimeString(undefined, { timeStyle: "short" })}
                      </span>
                    </div>
                    <p className="text-sm text-gray-500 line-clamp-2">{n.content}</p>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {notes.map((n) => (
        <button
          key={n.id}
          type="button"
          onClick={() => onSelect(n.id)}
          className={`text-left rounded-md border p-4 hover:shadow-sm transition ${active(n)}`}
        >
          <h3 className="font-medium text-gray-800 line-clamp-1">{n.title || "Untitled"}</h3>
          <p className="mt-1 text-sm text-gray-500 line-clamp-3 whitespace-pre-line">{n.content || "Empty note"}</p>
          <div className="mt-2 space-y-1">
            <Tags tags={n.tags} />
            <p className="text-xs text-gray-400">
              {where(n) && <span>{where(n)} · </span>}
              {fmt(n.updatedAt)}
            </p>
          </div>
        </button>
      ))}
    </div>
  );
}
