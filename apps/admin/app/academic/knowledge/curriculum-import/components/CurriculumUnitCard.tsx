"use client";

import { Check, CheckCircle2, Clock, FileSearch, Pencil, X, AlertTriangle } from "lucide-react";
import type { CurriculumUnit } from "./types";
import { visibleCurriculumSubtopics } from "./curriculumUnitPresentation";

interface Props {
  unit: CurriculumUnit;
  busy: boolean;
  isEditing?: boolean;
  isChecked?: boolean;
  onToggleCheck?: (unitId: string, checked: boolean) => void;
  onEdit: (unit: CurriculumUnit) => void;
  onReject: (unit: CurriculumUnit) => void;
  onApprove: (unit: CurriculumUnit) => void;
}

export function CurriculumUnitCard({
  unit,
  busy,
  isEditing,
  isChecked,
  onToggleCheck,
  onEdit,
  onReject,
  onApprove,
}: Props) {
  const warnings = [...unit.validationWarnings, ...unit.duplicateWarnings];
  const subtopics = visibleCurriculumSubtopics(unit.subtopics, unit.learningObjectives);
  const isApproved = unit.reviewStatus === "approved";
  const isRejected = unit.reviewStatus === "rejected";

  return (
    <article
      className={`rounded-xl border transition-all p-4 space-y-3 ${
        isEditing
          ? "border-status-info-border bg-status-info-bg ring-1 ring-status-info-border"
          : isChecked
          ? "border-status-info-border bg-status-info-bg shadow-2xs"
          : isApproved
          ? "border-status-success-border bg-status-success-bg"
          : isRejected
          ? "border-status-error-border bg-status-error-bg opacity-75"
          : "border-ui-border bg-ui-surface hover:border-ui-border hover:shadow-2xs"
      }`}
    >
      {/* Top Header: Checkbox + Week Badge + Match % + Review Status */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {onToggleCheck && (
            <input
              type="checkbox"
              checked={isChecked || false}
              onChange={(e) => onToggleCheck(unit._id, e.target.checked)}
              disabled={busy || isApproved}
              className="h-4 w-4 rounded border-ui-border text-status-info-fg focus:ring-status-info-border cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
              title={isApproved ? "Unit is already approved" : "Select for bulk action"}
            />
          )}

          <span className="inline-flex items-center px-2 py-0.5 rounded bg-ui-surface-subtle text-ui-fg text-[10px] font-black uppercase tracking-wider">
            {unit.weekNumber ? `Week ${unit.weekNumber}` : "Unscheduled"}
          </span>

          <span className="text-[10px] font-semibold text-ui-fg-muted">
            {Math.round(unit.confidence * 100)}% Match
          </span>
        </div>

        <div>
          {isApproved ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-success-bg text-status-success-fg border border-status-success-border text-[9px] font-black uppercase tracking-wider">
              <CheckCircle2 className="w-2.5 h-2.5 text-status-success-fg" />
              <span>Approved</span>
            </span>
          ) : isRejected ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-error-bg text-status-error-fg border border-status-error-border text-[9px] font-black uppercase tracking-wider">
              <X className="w-2.5 h-2.5 text-status-error-fg" />
              <span>Rejected</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-warning-bg text-status-warning-fg border border-status-warning-border text-[9px] font-black uppercase tracking-wider">
              <Clock className="w-2.5 h-2.5 text-status-warning-fg" />
              <span>Proposed</span>
            </span>
          )}
        </div>
      </div>

      {/* Main Title & Subtopics */}
      <div className="space-y-1">
        <h3 className="text-sm font-black text-ui-fg tracking-tight leading-snug">
          {unit.title}
        </h3>

        {subtopics.length > 0 && (
          <p className="text-xs text-ui-fg-muted leading-normal">
            <span className="font-semibold text-ui-fg-muted text-[10px] uppercase tracking-wider mr-1">Subtopics:</span>
            {subtopics.join(" · ")}
          </p>
        )}
      </div>

      {/* Learning Objectives */}
      <div className="text-xs space-y-0.5">
        <span className="text-[10px] font-black uppercase tracking-wider text-ui-fg-muted block">
          Learning Objectives
        </span>
        <ul className="space-y-0.5 text-ui-fg font-medium pl-0.5">
          {unit.learningObjectives.map((obj, i) => (
            <li key={i} className="flex items-start gap-1.5 leading-relaxed text-xs">
              <span className="text-ui-fg-muted font-bold select-none">•</span>
              <span>{obj}</span>
            </li>
          ))}
        </ul>
      </div>

      {unit.suggestedDuration && (
        <p className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
          Suggested Duration: <span className="text-ui-fg">{unit.suggestedDuration}</span>
        </p>
      )}

      {/* Source Evidence Excerpt */}
      {unit.supportingExcerpt && (
        <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-2.5 space-y-0.5 text-xs">
          <div className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-ui-fg-muted">
            <FileSearch className="h-3 w-3 text-status-info-fg shrink-0" />
            <span>Source Reference · Pages {unit.sourcePages.join(", ")}</span>
          </div>
          <p className="italic leading-relaxed text-ui-fg-muted pl-4">
            &ldquo;{unit.supportingExcerpt}&rdquo;
          </p>
        </div>
      )}

      {/* Validation Warnings */}
      {warnings.length > 0 && (
        <div className="rounded-lg border border-status-warning-border bg-status-warning-bg p-2 flex items-start gap-1.5 text-xs font-semibold text-status-warning-fg">
          <AlertTriangle className="w-3.5 h-3.5 text-status-warning-fg shrink-0 mt-0.5" />
          <span>{warnings.join(" ")}</span>
        </div>
      )}

      {/* Action Buttons */}
      {!isApproved && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-ui-border">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onEdit(unit)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-ui-border bg-ui-surface text-ui-fg-muted hover:bg-ui-surface-subtle text-[11px] font-bold transition-all cursor-pointer disabled:opacity-50"
            >
              <Pencil className="h-3 w-3 text-ui-fg-muted" />
              <span>Edit</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onReject(unit)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-status-error-border bg-status-error-bg text-status-error-fg hover:bg-status-error-bg text-[11px] font-bold transition-all cursor-pointer disabled:opacity-50"
            >
              <X className="h-3 w-3 text-status-error-fg" />
              <span>Reject</span>
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => onApprove(unit)}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-status-success-bg text-status-success-fg hover:bg-status-success-bg text-[11px] font-black uppercase tracking-wider transition-all shadow-2xs cursor-pointer disabled:opacity-50"
          >
            <Check className="h-3 w-3" />
            <span>Approve Topic</span>
          </button>
        </div>
      )}
    </article>
  );
}
