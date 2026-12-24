"use client";

import { BookOpenText, Plus, Search, ChevronRight } from "lucide-react";
import { cn } from "@/utils";
import type { InstructionTemplateListItem, InstructionTemplateOutputType } from "../types";
import { instructionTemplateOutputTypeOptions } from "../utils";

interface TemplateListPanelProps {
  templates: InstructionTemplateListItem[];
  summary: {
    total: number;
    active: number;
    defaultCount: number;
    inactive: number;
  };
  selectedTemplateId: string | "new" | null;
  onSelectTemplate: (templateId: string | "new") => void;
  onCreateTemplate: () => void;
  outputType: InstructionTemplateOutputType;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onOutputTypeChange: (outputType: InstructionTemplateOutputType) => void;
  onBrowseTemplates: () => void;
  onImportTemplate: () => void;
  onDuplicateTemplate: (template: InstructionTemplateListItem) => void;
}

export function TemplateListPanel({
  templates,
  summary,
  selectedTemplateId,
  onSelectTemplate,
  onCreateTemplate,
  outputType,
  searchQuery,
  onSearchQueryChange,
  onOutputTypeChange,
  onBrowseTemplates,
  onImportTemplate,
  onDuplicateTemplate,
}: TemplateListPanelProps) {
  return (
    <div className="flex h-full flex-col bg-ui-surface backdrop-blur-md">
      <div className="sticky top-0 z-10 space-y-3 px-4 py-5 lg:px-5">
        <div className="flex items-center justify-between">
          <div className="space-y-0.5">
            <h2 className="text-[10px] font-black uppercase tracking-[0.3em] text-ui-fg-muted">
              Catalog
            </h2>
            <p className="text-base font-black tracking-tight text-ui-fg">
              {summary.total} {outputType.replace(/_/g, " ")}s
            </p>
          </div>
          <button
            onClick={onCreateTemplate}
            className="group flex h-9 w-9 items-center justify-center rounded-xl bg-ui-accent text-ui-accent-contrast shadow-xl shadow-black/20 transition-all hover:bg-ui-accent active:scale-95"
            title="New Template"
            aria-label="New Template"
          >
            <Plus className="h-4 w-4 transition-transform group-hover:rotate-90" />
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted" />
          <input
            aria-label="Search saved templates"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Search catalog..."
            className="h-9 w-full rounded-xl border border-ui-border bg-ui-surface pl-9 pr-3 text-xs font-medium outline-none transition-all focus:bg-ui-surface focus:ring-4 focus:ring-ui-accent-fg"
          />
        </div>

        <div role="group" aria-label="Template options" className="flex flex-wrap gap-2">
          {[
            { label: "Use Melo Template", onClick: onBrowseTemplates },
            { label: "Start From Scratch", onClick: onCreateTemplate },
            { label: "Import Existing Format", onClick: onImportTemplate },
          ].map(({ label, onClick }) => (
            <button type="button" key={label} onClick={onClick} className="min-h-11 rounded-lg border border-ui-border bg-ui-surface px-3 text-xs font-bold text-ui-fg hover:bg-ui-surface-subtle">{label}</button>
          ))}
        </div>
        <div className="flex gap-1 rounded-xl bg-ui-surface-subtle p-1">
          {instructionTemplateOutputTypeOptions.map((option) => (
            <button
              key={option.value}
              onClick={() => onOutputTypeChange(option.value)}
              className={cn(
                "flex-1 rounded-lg px-2 py-1 text-[8px] font-black uppercase tracking-widest transition-all",
                option.value === outputType
                  ? "bg-ui-surface text-ui-fg shadow-sm shadow-black/5"
                  : "text-ui-fg-muted hover:text-ui-fg"
              )}
            >
              {option.label.split(" ")[0]}
            </button>
          ))}
        </div>
      </div>


      <div className="flex-1 space-y-2 overflow-y-auto px-4 pb-6 lg:px-6 knowledge-scrollbar">
        {templates.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-ui-border bg-ui-surface-subtle py-12 text-center">
            <BookOpenText className="h-8 w-8 text-ui-fg-muted" />
            <p className="mt-4 text-[10px] font-black uppercase tracking-widest text-ui-fg-muted">
              {searchQuery ? "No matching templates" : "No saved templates"}
            </p>
            {searchQuery && <button type="button" onClick={() => onSearchQueryChange("")} className="mt-3 text-xs font-bold underline">Clear search</button>}
          </div>
        ) : (
          templates.map((template) => (
            <TemplateListItemCard
              key={template._id}
              template={template}
              isSelected={selectedTemplateId === template._id}
              onSelect={() => onSelectTemplate(template._id)}
              onDuplicate={() => onDuplicateTemplate(template)}
            />
          ))
        )}
      </div>
    </div>
  );
}

function TemplateListItemCard({
  template,
  isSelected,
  onSelect,
  onDuplicate,
}: {
  template: InstructionTemplateListItem;
  isSelected: boolean;
  onSelect: () => void;
  onDuplicate: () => void;
}) {
  return (
    <div className="relative">
    <button
      onClick={onSelect}
      className={cn(
        "group relative w-full overflow-hidden rounded-2xl border p-4 text-left transition-all duration-300",
        isSelected
          ? "border-ui-accent-fg bg-ui-accent text-ui-accent-contrast shadow-2xl shadow-black/20"
          : "border-ui-border bg-ui-surface hover:border-ui-border hover:shadow-lg hover:shadow-black/40"
      )}
    >
      <div className="relative z-10 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className={cn(
              "truncate text-sm font-black uppercase tracking-tight",
              isSelected ? "text-ui-accent-contrast" : "text-ui-fg"
            )}>
              {template.title}
            </h3>
            <p className={cn(
              "truncate text-[10px] font-bold uppercase tracking-widest",
              isSelected ? "text-ui-accent-contrast" : "text-ui-fg-muted"
            )}>
              {template.applicabilityLabel}
            </p>
          </div>
          <div className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors",
            isSelected ? "bg-white/10 text-ui-accent-contrast" : "bg-ui-surface-subtle text-ui-fg-muted group-hover:bg-ui-surface-subtle group-hover:text-ui-fg-muted"
          )}>
            <ChevronRight className={cn("h-4 w-4 transition-transform group-hover:translate-x-0.5", isSelected ? "text-ui-accent-contrast" : "text-ui-fg-muted")} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className={cn(
              "text-[9px] font-black uppercase tracking-widest",
              isSelected ? "text-ui-accent-contrast" : "text-ui-fg-muted"
            )}>
              {template.sectionCount} Sections
            </span>
            <div className={cn("h-1 w-1 rounded-full", isSelected ? "bg-white/20" : "bg-ui-surface-subtle")} />
            <span className={cn(
              "text-[9px] font-black uppercase tracking-widest",
              isSelected ? "text-ui-accent-contrast" : "text-ui-fg-muted"
            )}>
              {template.requiredSectionCount} Required
            </span>
          </div>

          <span className={cn(
            "rounded-lg px-2 py-1 text-[8px] font-black uppercase tracking-widest transition-colors",
            template.isActive
              ? isSelected ? "bg-status-success-bg text-status-success-fg" : "bg-status-success-bg text-status-success-fg"
              : isSelected ? "bg-white/5 text-ui-accent-contrast" : "bg-ui-surface-subtle text-ui-fg-muted"
          )}>
            {template.isActive ? "Active" : "Inactive"}
          </span>
        </div>
      </div>

      {isSelected && (
        <div className="absolute -bottom-4 -right-4 h-24 w-24 rounded-full bg-white/5 blur-2xl" />
      )}
    </button>
    <button type="button" onClick={onDuplicate} className="mt-1 rounded-lg border border-ui-border bg-ui-surface px-3 py-1 text-[10px] font-bold" aria-label={`Duplicate ${template.title}`}>Duplicate</button>
    </div>
  );
}
