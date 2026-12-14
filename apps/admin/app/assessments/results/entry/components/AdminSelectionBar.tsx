"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { workspaceInputClass } from "@school/ui";
import type { SelectionState, SelectorOption, Id } from "@/types";
import {
  buildSelectionQueryParams,
  type SelectionParamKey,
} from "@school/shared/examSelection";

interface AdminSelectionBarProps {
  sessions: SelectorOption[];
  terms: SelectorOption[];
  classes: SelectorOption[];
  subjects: SelectorOption[];
  selection: SelectionState;
  isLoadingSessions?: boolean;
  isLoadingTerms?: boolean;
  isLoadingClasses?: boolean;
  isLoadingSubjects?: boolean;
  onBeforeSelectionChange?: (nextSelection: SelectionState) => boolean;
}

export function AdminSelectionBar({
  sessions,
  terms,
  classes,
  subjects,
  selection,
  isLoadingSessions = false,
  isLoadingTerms = false,
  isLoadingClasses = false,
  isLoadingSubjects = false,
  onBeforeSelectionChange,
}: AdminSelectionBarProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const updateSelection = useCallback(
    (key: string, value: string | null) => {
      const { query, next } = buildSelectionQueryParams(
        searchParams.toString(),
        key as SelectionParamKey,
        value
      );

      const nextSelection: SelectionState = {
        sessionId: next.sessionId as Id<"academicSessions"> | null,
        termId: next.termId as Id<"academicTerms"> | null,
        classId: next.classId as Id<"classes"> | null,
        subjectId: next.subjectId as Id<"subjects"> | null,
      };

      if (onBeforeSelectionChange && !onBeforeSelectionChange(nextSelection)) {
        return;
      }

      router.replace(query ? `?${query}` : "?", { scroll: false });
    },
    [onBeforeSelectionChange, router, searchParams]
  );

  const fields = [
    { key: "sessionId", label: "Session", options: sessions, loading: isLoadingSessions, needs: undefined },
    { key: "termId", label: "Term", options: terms, loading: isLoadingTerms, needs: !selection.sessionId ? "session" : undefined },
    { key: "classId", label: "Class", options: classes, loading: isLoadingClasses, needs: !selection.termId ? "term" : undefined },
    { key: "subjectId", label: "Subject", options: subjects, loading: isLoadingSubjects, needs: !selection.classId ? "class" : undefined },
  ] as const;

  return (
    <div className="space-y-2">
      {fields.map((field) => (
        <label key={field.key} className="block space-y-1 text-xs font-extrabold">
          <span>{field.label}</span>
          <select
            value={selection[field.key] ?? ""}
            onChange={(event) => updateSelection(field.key, event.target.value || null)}
            disabled={Boolean(field.needs) || field.loading}
            className={workspaceInputClass}
          >
            <option value="">
              {field.needs ? `Choose a ${field.needs} first` : field.loading ? "Loading…" : `Choose a ${field.label.toLowerCase()}`}
            </option>
            {field.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
      ))}
    </div>
  );
}
