"use client";

import { Check, X } from "lucide-react";

import { humanNameFinalStrict } from "@/human-name";

import type { EnrollmentMatrix } from "./types";

interface StudentSubjectEditorSheetProps {
  activeStudent: EnrollmentMatrix["students"][number] | null;
  subjects: EnrollmentMatrix["subjects"];
  totalSubjects: number;
  isOpen: boolean;
  onClose: () => void;
  onOpenProfile?: (studentId: string) => void;
  onToggle: (studentId: string, subjectId: string) => void;
  onSetStudentSubjects: (studentId: string, subjectIds: string[]) => void;
}

export function StudentSubjectEditorSheet({
  activeStudent,
  subjects,
  totalSubjects,
  isOpen,
  onClose,
  onOpenProfile,
  onToggle,
  onSetStudentSubjects,
}: StudentSubjectEditorSheetProps) {
  if (!isOpen || !activeStudent) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-40 md:hidden">
      <button
        type="button"
        onClick={onClose}
        className="absolute inset-0 bg-[color:var(--melo-scrim)]"
        aria-label="Close subject editor"
      />
      <section className="absolute inset-x-0 bottom-0 top-[10vh] overflow-hidden rounded-t-[28px] border border-ui-border bg-ui-surface shadow-2xl">
        <div className="flex h-full flex-col">
          <div className="border-b border-ui-border bg-ui-surface px-4 pb-4 pt-3">
            <div className="mx-auto mb-3 h-1.5 w-14 rounded-full bg-ui-surface-subtle" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-ui-fg-muted">
                  Subject Editor
                </p>
                <h3 className="mt-1 truncate text-lg font-semibold text-ui-fg">
                  {humanNameFinalStrict(activeStudent.studentName)}
                </h3>
                <p className="mt-1 text-xs font-bold uppercase tracking-[0.12em] text-ui-fg-muted">
                  {activeStudent.admissionNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-10 w-10 items-center justify-center rounded-2xl border border-ui-border bg-ui-surface-subtle text-ui-fg-muted"
                aria-label="Close subject editor"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-sm text-ui-fg-muted">
                Tap a subject to add or remove it. Changes save instantly.
              </p>
              <span className="shrink-0 rounded-full bg-[color:var(--melo-nav-selected)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-ui-accent-fg">
                {activeStudent.selectedSubjectIds.length}/{totalSubjects}
              </span>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() =>
                  onSetStudentSubjects(
                    activeStudent._id,
                    subjects.map((subject) => subject._id)
                  )
                }
                disabled={
                  activeStudent.selectedSubjectIds.length === subjects.length
                }
                className="inline-flex h-11 flex-1 items-center justify-center rounded-2xl bg-ui-accent px-4 text-sm font-bold text-ui-accent-contrast shadow-lg shadow-[color:var(--melo-border)] disabled:cursor-not-allowed disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted disabled:shadow-none"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => onSetStudentSubjects(activeStudent._id, [])}
                disabled={activeStudent.selectedSubjectIds.length === 0}
                className="inline-flex h-11 flex-1 items-center justify-center rounded-2xl border border-ui-border bg-ui-surface px-4 text-sm font-semibold text-ui-fg disabled:cursor-not-allowed disabled:border-ui-border disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
              >
                Clear All
              </button>
            </div>
            {onOpenProfile ? (
              <button
                type="button"
                onClick={() => onOpenProfile(activeStudent._id)}
                className="mt-3 inline-flex h-10 items-center justify-center rounded-2xl border border-ui-border bg-ui-surface-subtle px-4 text-sm font-semibold text-ui-fg"
              >
                Edit Full Profile
              </button>
            ) : null}
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto bg-ui-surface-subtle p-4">
            {subjects.map((subject) => {
              const isSelected = activeStudent.selectedSubjectIds.includes(
                subject._id
              );

              return (
                <button
                  key={subject._id}
                  type="button"
                  onClick={() => onToggle(activeStudent._id, subject._id)}
                  className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition ${
                    isSelected
                      ? "border-ui-border bg-[color:var(--melo-nav-selected)] text-ui-accent-fg"
                      : "border-ui-border bg-ui-surface text-ui-fg"
                  }`}
                  aria-pressed={isSelected}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${
                      isSelected
                        ? "border-ui-accent-fg bg-ui-accent text-ui-accent-contrast"
                        : "border-ui-border bg-ui-surface-subtle text-ui-fg-muted"
                    }`}
                  >
                    <Check className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{subject.name}</p>
                    <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.12em] text-ui-fg-muted">
                      {subject.code}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
