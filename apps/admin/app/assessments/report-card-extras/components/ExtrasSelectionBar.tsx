"use client";

import { useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { workspaceInputClass } from "@school/ui";
import type { ExtrasSelection, SelectorOption } from "./types";

export function ExtrasSelectionBar({
  selection,
  schoolId,
  sessions,
  terms,
  classes,
  students,
  isLoadingSessions,
  isLoadingTerms,
  isLoadingClasses,
  isLoadingStudents,
  confirmSelectionChange,
}: {
  selection: ExtrasSelection;
  schoolId: string;
  sessions: SelectorOption[];
  terms: SelectorOption[];
  classes: SelectorOption[];
  students: SelectorOption[];
  isLoadingSessions?: boolean;
  isLoadingTerms?: boolean;
  isLoadingClasses?: boolean;
  isLoadingStudents?: boolean;
  confirmSelectionChange: () => boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const updateSelection = useCallback(
    (key: keyof ExtrasSelection, value: string | null) => {
      if (!confirmSelectionChange()) return;
      const params = new URLSearchParams(searchParams.toString());
      params.set("schoolId", schoolId);
      if (value) params.set(key, value);
      else params.delete(key);

      if (key === "sessionId") {
        params.delete("termId");
        params.delete("classId");
        params.delete("studentId");
      } else if (key === "termId") {
        params.delete("classId");
        params.delete("studentId");
      } else if (key === "classId") {
        params.delete("studentId");
      }

      const query = params.toString();
      router.replace(query ? `?${query}` : "?", { scroll: false });
    },
    [confirmSelectionChange, router, searchParams, schoolId]
  );

  return (
    <fieldset className="grid min-w-0 gap-3 rounded-xl border border-ui-border bg-ui-surface p-3 sm:grid-cols-2 lg:grid-cols-4">
      <legend className="sr-only">Choose a student for report fields</legend>
      <SelectField
        label="Session"
        value={selection.sessionId}
        onChange={(value) => updateSelection("sessionId", value || null)}
        disabled={isLoadingSessions}
        placeholder={isLoadingSessions ? "Loading sessions…" : "Select a session"}
        options={sessions}
      />
      <SelectField
        label="Term"
        value={selection.termId}
        onChange={(value) => updateSelection("termId", value || null)}
        disabled={!selection.sessionId || isLoadingTerms}
        placeholder={!selection.sessionId ? "Choose a session first" : isLoadingTerms ? "Loading terms…" : "Select a term"}
        options={terms}
      />
      <SelectField
        label="Class"
        value={selection.classId}
        onChange={(value) => updateSelection("classId", value || null)}
        disabled={!selection.termId || isLoadingClasses}
        placeholder={!selection.termId ? "Choose a term first" : isLoadingClasses ? "Loading classes…" : "Select a class"}
        options={classes}
      />
      <SelectField
        label="Student"
        value={selection.studentId}
        onChange={(value) => updateSelection("studentId", value || null)}
        disabled={!selection.classId || isLoadingStudents}
        placeholder={!selection.classId ? "Choose a class first" : isLoadingStudents ? "Loading students…" : "Select a student"}
        options={students}
      />
    </fieldset>
  );
}

function SelectField({ label, value, onChange, disabled, placeholder, options }: {
  label: string;
  value: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder: string;
  options: SelectorOption[];
}) {
  return (
    <label className="grid min-w-0 gap-1 text-xs font-bold text-ui-fg">
      {label}
      <select value={value ?? ""} onChange={(event) => onChange(event.target.value)} disabled={disabled} className={workspaceInputClass}>
        <option value="">{placeholder}</option>
        {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </label>
  );
}
