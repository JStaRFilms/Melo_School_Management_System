"use client";

import type { KeyboardEvent } from "react";
import { FileText, Clock, User, CheckCircle2, MoreVertical } from "lucide-react";
import { TeacherLibraryMaterial } from "../types";
import { badgeTone, formatTimestamp } from "../constants";
import { cn } from "@/lib/utils";

interface MaterialCardProps {
  material: TeacherLibraryMaterial;
  isSelected: boolean;
  isSelectedAsSource: boolean;
  onSelect: () => void;
  onInspect: (trigger: HTMLElement) => void;
  isSelectionMode?: boolean;
  className?: string;
}

export function MaterialCard({
  material,
  isSelected,
  isSelectedAsSource,
  onSelect,
  onInspect,
  isSelectionMode = false,
  className,
}: MaterialCardProps) {
  const handlePrimaryAction = (trigger: HTMLElement) => {
    if (isSelectionMode) {
      onSelect();
      return;
    }

    onInspect(trigger);
  };

  const handlePrimaryKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handlePrimaryAction(event.currentTarget);
    }
  };

  return (
    <article
      id={`material-${material._id}`}
      role="button"
      tabIndex={0}
      aria-label={isSelectionMode ? undefined : `Preview ${material.title}`}
      aria-pressed={isSelectionMode ? isSelectedAsSource : isSelected}
      onClick={(event) => handlePrimaryAction(event.currentTarget)}
      onKeyDown={handlePrimaryKeyDown}
      className={cn(
        "group relative flex min-w-0 cursor-pointer flex-col gap-3 rounded-xl border p-3.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg",
        isSelectedAsSource
          ? "border-status-success-border bg-status-success-bg"
          : isSelected
            ? "border-ui-accent-fg bg-ui-surface ring-2 ring-ui-accent-fg/20"
            : "border-ui-border bg-ui-surface hover:bg-ui-surface-subtle",
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors",
            isSelectedAsSource
              ? "border-status-success-border bg-ui-surface text-status-success-fg"
              : isSelected
                ? "border-ui-accent bg-ui-accent text-ui-accent-contrast"
                : "border-ui-border bg-ui-surface-subtle text-ui-fg-muted"
          )}>
            {isSelectedAsSource ? (
              <CheckCircle2 className="h-5 w-5" />
            ) : (
              <FileText className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0 space-y-0">
            <h4 className="truncate font-display text-sm font-bold tracking-tight text-ui-fg">
              {material.title}
            </h4>
            <p className="truncate text-xs text-ui-fg-muted">
              {material.subjectName || material.subjectCode} · {material.level}
            </p>
          </div>
        </div>

        {isSelectionMode ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onInspect(e.currentTarget);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-ui-border bg-ui-surface px-2 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle lg:h-8 lg:min-h-0 lg:w-8 lg:border-0 lg:bg-transparent lg:p-0 lg:text-ui-fg-muted lg:hover:bg-ui-surface-subtle lg:hover:text-ui-fg"
            aria-label={`Preview ${material.title}`}
          >
            <span className="lg:hidden">Preview</span>
            <MoreVertical aria-hidden="true" className="hidden h-4 w-4 lg:block" />
          </button>
        ) : (
          <span aria-hidden="true" className="shrink-0 self-center text-xs font-semibold text-ui-accent-fg lg:hidden">Preview</span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <span className={cn(
          "inline-flex h-5 items-center rounded-md border px-1.5 text-[11px] font-semibold capitalize",
          badgeTone("visibility", material.visibility)
        )}>
          {material.visibility.replaceAll("_", " ")}
        </span>
        <span className={cn(
          "inline-flex h-5 items-center rounded-md border px-1.5 text-[11px] font-semibold capitalize",
          badgeTone("processing", material.processingStatus)
        )}>
          {material.processingStatus.replaceAll("_", " ")}
        </span>
      </div>

      <div className="mt-1 flex items-center justify-between border-t border-ui-border pt-2.5">
        <div className="flex items-center gap-1.5 text-xs text-ui-fg-muted">
          <Clock aria-hidden="true" className="h-3 w-3" />
          {formatTimestamp(material.createdAt)}
        </div>
        <div className="flex items-center gap-1.5 text-xs text-ui-fg-muted">
          <User aria-hidden="true" className="h-3 w-3" />
          {material.ownerName.split(" ")[0]}
        </div>
      </div>
    </article>
  );
}
