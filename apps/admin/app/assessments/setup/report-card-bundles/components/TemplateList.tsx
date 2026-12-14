"use client";

import { memo } from "react";
import { Layers, Plus, Search, ChevronRight } from "lucide-react";
import type { ScaleTemplateRecord } from "../types";

interface TemplateListProps {
  templates: ScaleTemplateRecord[];
  selectedId: string | "new";
  onSelect: (id: string | "new") => void;
}

export const TemplateList = memo(function TemplateList({ templates, selectedId, onSelect }: TemplateListProps) {
  return (
    <div className="flex flex-col h-full bg-ui-surface-subtle">
      <div className="flex items-center justify-between gap-3 p-4 border-b border-ui-border bg-ui-surface sticky top-0 z-10">
        <div>
          <h2 className="text-xs font-black uppercase tracking-wider text-ui-fg flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-status-info-fg" />
            Rating Scales
          </h2>
          <p className="text-[11px] font-medium text-ui-fg-muted">
            {templates.length} {templates.length === 1 ? "Scale" : "Scales"} configured
          </p>
        </div>
        <button
          onClick={() => onSelect("new")}
          className="h-8 px-2.5 bg-ui-accent text-ui-accent-contrast rounded-lg hover:bg-ui-accent transition-all active:scale-95 flex items-center gap-1 text-xs font-bold shadow-xs"
          title="Create new rating scale"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
        {templates.map((template) => {
          const isSelected = selectedId === template._id;
          return (
            <button
              key={template._id}
              onClick={() => onSelect(template._id)}
              className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                isSelected
                  ? "bg-ui-surface border-status-info-border shadow-sm ring-2 ring-status-info-border"
                  : "bg-ui-surface border-ui-border hover:border-ui-border hover:bg-ui-surface text-ui-fg shadow-2xs"
              }`}
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-bold truncate ${
                      isSelected ? "text-status-info-fg" : "text-ui-fg"
                    }`}
                  >
                    {template.name || "Untitled Scale"}
                  </span>
                  {isSelected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-status-info-border shrink-0" />
                  )}
                </div>
                <div className="text-[11px] font-medium text-ui-fg-muted">
                  {template.options.length} rating {template.options.length === 1 ? "level" : "levels"}
                </div>
              </div>

              <ChevronRight
                className={`w-4 h-4 shrink-0 transition-transform ${
                  isSelected ? "text-status-info-fg translate-x-0.5" : "text-ui-fg-muted"
                }`}
              />
            </button>
          );
        })}

        {templates.length === 0 && (
          <div className="py-20 flex flex-col items-center justify-center text-center px-6">
            <div className="rounded-2xl bg-ui-surface p-4 text-ui-fg-muted shadow-xl ring-1 ring-ui-accent-fg">
              <Search className="h-8 w-8" />
            </div>
            <p className="mt-8 text-xs font-bold text-ui-fg-muted uppercase tracking-[0.2em]">No Rating Scales</p>
            <p className="mt-2 text-xs font-medium text-ui-fg-muted max-w-[220px]">
              Create reusable rating scales like 1–5 ratings or A–E grades to use across bundles.
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
