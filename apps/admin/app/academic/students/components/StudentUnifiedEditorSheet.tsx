"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, Check, Info, UserCog, Users } from "lucide-react";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { lifecycleButton } from "@/components/lifecycle/LifecycleContextFields";
import { StudentProfileEditor } from "./StudentProfileEditor";
import type { EnrollmentMatrix, ClassSummary, EnrollmentNotice } from "./types";

interface StudentUnifiedEditorSheetProps {
  activeStudent: EnrollmentMatrix["students"][number] | null;
  subjects: EnrollmentMatrix["subjects"];
  totalSubjects: number;
  isOpen: boolean;
  onClose: () => void;
  onToggle: (studentId: string, subjectId: string) => void;
  onSetStudentSubjects: (studentId: string, subjectIds: string[]) => void;
  classes: ClassSummary[];
  onNotice: (notice: EnrollmentNotice) => void;
  onStudentArchived?: (studentId: string) => void;
  onViewAttestation?: (studentId: string) => void;
  initialTab?: "subjects" | "profile" | "family";
  canEditSubjects?: boolean;
  subjectsOnly?: boolean;
  profileSummary?: ReactNode;
}

export function StudentUnifiedEditorSheet({
  activeStudent,
  subjects,
  totalSubjects,
  isOpen,
  onClose,
  onToggle,
  onSetStudentSubjects,
  classes,
  onNotice,
  onStudentArchived,
  onViewAttestation,
  initialTab = "profile",
  canEditSubjects = false,
  subjectsOnly = false,
  profileSummary,
}: StudentUnifiedEditorSheetProps) {
  const [tab, setTab] = useState<"subjects" | "profile" | "family">(initialTab);
  useEffect(() => {
    if (isOpen) setTab(initialTab);
  }, [isOpen, initialTab]);

  return (
    <AdminSheet
      isOpen={isOpen && Boolean(activeStudent)}
      onClose={onClose}
      title={activeStudent?.studentName ?? "Student profile"}
      description={
        activeStudent
          ? `Admission number ${activeStudent.admissionNumber}`
          : undefined
      }
    >
      {activeStudent && (
        <div className="space-y-4">
          {!subjectsOnly && <div
            className="grid grid-cols-3 gap-1 rounded-xl bg-ui-surface-subtle p-1"
            aria-label="Student editor sections"
          >
            {(
              [
                { value: "profile", label: "profile", icon: UserCog },
                { value: "family", label: "family", icon: Users },
                { value: "subjects", label: "subjects", icon: BookOpen },
              ] as const
            ).map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={tab === value}
                className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold capitalize transition cursor-pointer ${
                  tab === value
                    ? "bg-ui-surface text-ui-fg shadow-2xs"
                    : "text-ui-fg-muted hover:text-ui-fg"
                }`}
                onClick={() => setTab(value)}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>}

          {tab === "subjects" && canEditSubjects ? (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-3">
                <p className="text-xs text-ui-fg-muted">
                  {activeStudent.selectedSubjectIds.length} of {totalSubjects} subjects selected
                </p>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  className={`${lifecycleButton} flex-1`}
                  onClick={() =>
                    onSetStudentSubjects(
                      activeStudent._id,
                      subjects.map((s) => s._id),
                    )
                  }
                >
                  Select all
                </button>
                <button
                  type="button"
                  className={`${lifecycleButton} flex-1`}
                  onClick={() => onSetStudentSubjects(activeStudent._id, [])}
                >
                  Clear selection
                </button>
              </div>

              <div className="grid gap-2">
                {subjects.map((subject) => {
                  const isSelected = activeStudent.selectedSubjectIds.includes(
                    subject._id,
                  );
                  return (
                    <label
                      key={subject._id}
                      className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition ${
                        isSelected
                          ? "border-brand-primary/40 bg-brand-primary/5"
                          : "border-ui-border bg-ui-surface hover:border-ui-border"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-ui-border text-brand-primary focus:ring-brand-primary"
                          checked={isSelected}
                          onChange={() => onToggle(activeStudent._id, subject._id)}
                        />
                        <span className="font-medium text-ui-fg">
                          {subject.name}
                        </span>
                      </span>
                      {isSelected && (
                        <Check
                          className="h-4 w-4 text-brand-primary"
                          aria-hidden="true"
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          ) : subjectsOnly ? (
            tab === "subjects" ? <p className="text-sm text-ui-fg-muted">This student’s subjects can’t be edited in the selected class and session.</p> : profileSummary
          ) : (
            <div className="space-y-4">
              {tab === "subjects" && (
                <div className="flex items-start gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg-muted">
                  <Info
                    className="mt-0.5 h-4 w-4 shrink-0 text-ui-fg-muted"
                    aria-hidden="true"
                  />
                  <p className="leading-relaxed">
                    Subject editing requires the selected student&apos;s active class and session roster. Inactive students review placement and permitted actions below.
                  </p>
                </div>
              )}
              <StudentProfileEditor
                studentId={activeStudent._id}
                classes={classes}
                onNotice={onNotice}
                onStudentArchived={onStudentArchived}
                onViewAttestation={onViewAttestation}
                variant="sheet"
                activeTab={tab === "family" ? "family" : "profile"}
                onTabChange={setTab}
              />
            </div>
          )}
        </div>
      )}
    </AdminSheet>
  );
}
