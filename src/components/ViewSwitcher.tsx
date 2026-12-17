"use client";

import type { ViewMode } from "@/lib/vault";

const OPTIONS: { value: ViewMode; label: string }[] = [
  { value: "card", label: "Cards" },
  { value: "compact", label: "Compact" },
  { value: "timeline", label: "Timeline" },
];

export function ViewSwitcher({ value, onChange }: { value: ViewMode; onChange: (v: ViewMode) => void }) {
  return (
    <div role="group" aria-label="Note view" className="inline-flex rounded-md border border-gray-300 overflow-hidden">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`px-3 py-1.5 text-sm font-medium ${
            value === o.value ? "bg-indigo-600 text-white" : "bg-white text-gray-600 hover:bg-gray-50"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
