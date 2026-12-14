"use client";

import { memo } from "react";
import { Boxes, Plus, Search, ChevronRight } from "lucide-react";
import type { BundleRecord } from "../types";
import { countBundleFields } from "../utils";

interface BundleListProps {
  bundles: BundleRecord[];
  selectedId: string | "new";
  onSelect: (id: string | "new") => void;
}

export const BundleList = memo(function BundleList({ bundles, selectedId, onSelect }: BundleListProps) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-3 p-4 border-b border-ui-border bg-ui-surface sticky top-0 z-10">
        <div>
          <h2 className="text-xs font-black uppercase tracking-wider text-ui-fg flex items-center gap-2">
            <Boxes className="w-3.5 h-3.5 text-status-info-fg" />
            Report Add-ons
          </h2>
          <p className="text-[11px] font-medium text-ui-fg-muted">
            {bundles.length} {bundles.length === 1 ? "Add-on" : "Add-ons"} configured
          </p>
        </div>
        <button
          aria-label="Create new bundle"
          className="h-8 px-2.5 bg-ui-accent text-ui-accent-contrast rounded-lg hover:bg-ui-accent transition-all active:scale-95 flex items-center gap-1 text-xs font-bold shadow-xs"
          onClick={() => onSelect("new")}
          type="button"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
        {bundles.map((bundle) => {
          const isSelected = selectedId === bundle._id;
          return (
            <button
              key={bundle._id}
              onClick={() => onSelect(bundle._id)}
              className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                isSelected
                  ? "bg-ui-surface border-status-info-border shadow-sm ring-2 ring-status-info-border"
                  : "bg-ui-surface border-ui-border hover:border-ui-border hover:bg-ui-surface text-ui-fg shadow-2xs"
              }`}
              type="button"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-bold truncate ${
                      isSelected ? "text-status-info-fg" : "text-ui-fg"
                    }`}
                  >
                    {bundle.name || "Untitled Add-on"}
                  </span>
                  {isSelected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-status-info-border shrink-0" />
                  )}
                </div>
                <div className="text-[11px] font-medium text-ui-fg-muted">
                  {bundle.sections.length} {bundle.sections.length === 1 ? "Section" : "Sections"} &bull; {countBundleFields(bundle)} {countBundleFields(bundle) === 1 ? "Field" : "Fields"}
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

        {bundles.length === 0 && (
          <div className="py-20 flex flex-col items-center justify-center text-center px-6">
            <div className="rounded-2xl bg-ui-surface p-4 text-ui-fg-muted shadow-xl ring-1 ring-ui-accent-fg">
              <Search className="h-8 w-8" />
            </div>
            <p className="mt-8 text-xs font-bold text-ui-fg-muted uppercase tracking-[0.2em]">No Bundles Yet</p>
            <p className="mt-2 text-xs font-medium text-ui-fg-muted max-w-[220px]">
              Create custom report card sections for affective traits, psychomotor skills, or attendance.
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
