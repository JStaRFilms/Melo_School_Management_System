"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import type { SelectionState, SelectorOption, Id } from "@/lib/types";
import {
  buildSelectionQueryParams,
  type SelectionParamKey,
} from "@school/shared/examSelection";

interface SelectionBarProps {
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

export function SelectionBar({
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
}: SelectionBarProps) {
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

  return (
    <div className="px-3 pb-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Session Selector */}
        <div className="space-y-1.5">
          <label htmlFor="exam-entry-session" className="text-[10px] font-bold editorial-spacing text-ui-fg-muted">
            Session
          </label>
          <select
            id="exam-entry-session"
            value={selection.sessionId ?? ""}
            onChange={(e) =>
              updateSelection("sessionId", e.target.value || null)
            }
            disabled={isLoadingSessions}
            className="w-full h-10 px-3 bg-ui-surface-subtle border border-ui-border rounded-md text-sm font-bold text-ui-fg outline-none focus:border-ui-accent-fg focus:ring-2 focus:ring-ui-accent-fg disabled:opacity-50"
          >
            <option value="">
              {isLoadingSessions ? "Loading..." : "Select Session"}
            </option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        {/* Term Selector */}
        <div className="space-y-1.5">
          <label htmlFor="exam-entry-term" className="text-[10px] font-bold editorial-spacing text-ui-fg-muted">
            Term
          </label>
          <select
            id="exam-entry-term"
            value={selection.termId ?? ""}
            onChange={(e) => updateSelection("termId", e.target.value || null)}
            disabled={!selection.sessionId || isLoadingTerms}
            className="w-full h-10 px-3 bg-ui-surface-subtle border border-ui-border rounded-md text-sm font-bold text-ui-fg outline-none focus:border-ui-accent-fg focus:ring-2 focus:ring-ui-accent-fg disabled:opacity-50"
          >
            <option value="">
              {!selection.sessionId
                ? "Select Session first"
                : isLoadingTerms
                  ? "Loading..."
                  : "Select Term"}
            </option>
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        {/* Class Selector */}
        <div className="space-y-1.5">
          <label htmlFor="exam-entry-class" className="text-[10px] font-bold editorial-spacing text-ui-fg-muted">
            Class
          </label>
          <select
            id="exam-entry-class"
            value={selection.classId ?? ""}
            onChange={(e) => updateSelection("classId", e.target.value || null)}
            disabled={!selection.termId || isLoadingClasses}
            className="w-full h-10 px-3 bg-ui-surface-subtle border border-ui-border rounded-md text-sm font-bold text-ui-fg outline-none focus:border-ui-accent-fg focus:ring-2 focus:ring-ui-accent-fg disabled:opacity-50"
          >
            <option value="">
              {!selection.termId
                ? "Select Term first"
                : isLoadingClasses
                  ? "Loading..."
                  : "Select Class"}
            </option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {/* Subject Selector */}
        <div className="space-y-1.5">
          <label htmlFor="exam-entry-subject" className="text-[10px] font-bold editorial-spacing text-ui-fg-muted">
            Subject
          </label>
          <select
            id="exam-entry-subject"
            value={selection.subjectId ?? ""}
            onChange={(e) =>
              updateSelection("subjectId", e.target.value || null)
            }
            disabled={!selection.classId || isLoadingSubjects}
            className="w-full h-10 px-3 bg-ui-surface-subtle border border-ui-border rounded-md text-sm font-bold text-ui-fg outline-none focus:border-ui-accent-fg focus:ring-2 focus:ring-ui-accent-fg disabled:opacity-50"
          >
            <option value="">
              {!selection.classId
                ? "Select Class first"
                : isLoadingSubjects
                  ? "Loading..."
                  : "Select Subject"}
            </option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
