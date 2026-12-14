import Image from "next/image";
import { BookOpen, GraduationCap, UserCog, X } from "lucide-react";
import { useEffect, useState } from "react";

import { humanNameFinalStrict } from "@/human-name";
import { getInitials } from "@school/shared";

import type { EnrollmentMatrix } from "./types";

interface SubjectSelectionMobileEditorProps {
  matrix: EnrollmentMatrix;
  totalSubjects: number;
  selectedStudentId?: string | null;
  promotionStudentIds?: string[];
  isPromotionMode?: boolean;
  onSelectStudent?: (studentId: string) => void;
  onTogglePromotionStudent?: (studentId: string) => void;
  onCancelPromotion?: (studentId: string) => void;
  onCancelGraduation?: (studentId: string) => void;
  onViewAttestation?: (studentId: string) => void;
  openUnifiedEditor: (studentId: string, tab: "subjects" | "profile") => void;
}

export function SubjectSelectionMobileEditor({
  matrix,
  totalSubjects,
  selectedStudentId,
  promotionStudentIds = [],
  isPromotionMode = false,
  onTogglePromotionStudent,
  onCancelPromotion,
  onCancelGraduation,
  onViewAttestation,
  openUnifiedEditor,
}: SubjectSelectionMobileEditorProps) {
  const [editorStudentId, setEditorStudentId] = useState<string | null>(
    selectedStudentId ?? matrix.students[0]?._id ?? null
  );

  useEffect(() => {
    if (!matrix.students.length) {
      setEditorStudentId(null);
      return;
    }

    setEditorStudentId((current) => {
      if (selectedStudentId && matrix.students.some((student) => student._id === selectedStudentId)) {
        return selectedStudentId;
      }
      return current && matrix.students.some((student) => student._id === current)
        ? current
        : matrix.students[0]?._id ?? null;
    });
  }, [matrix, selectedStudentId]);

  const promotionStudentIdSet = new Set(promotionStudentIds);

  return (
    <div className="space-y-4 p-2 sm:p-3">
      {matrix.students.map((student) => {
        const selectedCount = student.selectedSubjectIds.length;
        const isActive = editorStudentId === student._id;
        const isSelectedForPromotion = promotionStudentIdSet.has(student._id);

        return (
          <article
            key={student._id}
            className={`rounded-2xl border p-4 shadow-xl transition-all duration-300 ring-1 ${
              isActive
                ? "border-ui-border bg-ui-surface scale-[1.01] shadow-[color:var(--melo-border)] ring-ui-border"
                : "border-ui-border bg-ui-surface backdrop-blur-sm shadow-none ring-ui-border"
            } ${isSelectedForPromotion ? "ring-2 ring-ui-accent-fg" : ""}`}
          >
            <div className="flex items-start gap-4">
              {student.photoUrl ? (
                <Image
                  src={student.photoUrl}
                  alt={student.studentName}
                  width={48}
                  height={48}
                  unoptimized
                  className="h-12 w-12 shrink-0 rounded-xl border border-ui-border object-cover"
                />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-ui-surface-subtle text-xs font-black uppercase tracking-[0.08em] text-ui-fg-muted border border-ui-border">
                  {studentInitials(humanNameFinalStrict(student.studentName))}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-black tracking-tight text-ui-fg">
                      {humanNameFinalStrict(student.studentName)}
                    </p>
                    <p className="mt-1 text-[9px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
                      ID: {student.admissionNumber}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openUnifiedEditor(student._id, "profile")}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-ui-border bg-ui-surface shadow-sm ring-1 ring-ui-border transition-all active:scale-[0.98] hover:border-ui-border hover:bg-ui-surface-subtle cursor-pointer"
                    aria-label="Edit Profile"
                  >
                    <UserCog className="h-4 w-4 text-ui-fg-muted" />
                  </button>
                </div>

                {/* Status Badges */}
                {student.graduationStatus?.isGraduated ? (
                  <div className="mt-2 flex items-center">
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-status-success-bg border border-status-success-border px-2 py-0.5 text-[10px] font-bold text-status-success-fg max-w-full shadow-2xs">
                      <GraduationCap className="h-3.5 w-3.5 text-status-success-fg shrink-0" />
                      <span className="truncate">🎓 Graduated (Alumnus)</span>
                      {onViewAttestation && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onViewAttestation(student._id);
                          }}
                          className="ml-1 text-[9px] font-bold text-status-success-fg hover:text-status-success-fg underline cursor-pointer"
                          title="View Official Letter of Attestation"
                        >
                          Attestation
                        </button>
                      )}
                      {onCancelGraduation && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCancelGraduation(student._id);
                          }}
                          className="ml-1 rounded p-0.5 text-status-success-fg hover:bg-status-success-bg hover:text-status-error-fg transition cursor-pointer shrink-0"
                          title="Cancel graduation"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  </div>
                ) : student.promotionStatus?.isPromoted ? (
                  <div className="mt-2 flex items-center">
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-status-success-bg border border-status-success-border px-2 py-0.5 text-[10px] font-medium text-status-success-fg max-w-full">
                      <GraduationCap className="h-3.5 w-3.5 text-status-success-fg shrink-0" />
                      <span className="truncate">
                        Promoted &rarr;{" "}
                        <strong className="font-bold text-status-success-fg">
                          {student.promotionStatus.targetClassName}
                        </strong>
                        {student.promotionStatus.targetSessionName && (
                          <span className="ml-1 text-status-success-fg font-normal">
                            (
                            {student.promotionStatus.targetSessionName
                              .replace(/ Academic Session/i, "")
                              .replace(/ Session/i, "")}
                            )
                          </span>
                        )}
                      </span>
                      {onCancelPromotion && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCancelPromotion(student._id);
                          }}
                          className="ml-1 rounded p-0.5 text-status-success-fg hover:bg-status-success-bg hover:text-status-error-fg transition cursor-pointer shrink-0"
                          title="Cancel staged promotion"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  </div>
                ) : isPromotionMode ? (
                  <div className="mt-2">
                    <span className="inline-flex items-center rounded-md bg-ui-surface-subtle px-1.5 py-0.5 text-[9px] font-semibold text-ui-fg-muted">
                      Unpromoted
                    </span>
                  </div>
                ) : null}
                
                <div className="mt-5 grid grid-cols-[auto_1fr] gap-2">
                  <button
                    type="button"
                    onClick={() => onTogglePromotionStudent?.(student._id)}
                    className={`h-11 rounded-xl border px-3 text-[10px] font-black uppercase tracking-wider transition-all active:scale-[0.98] ${
                      isSelectedForPromotion
                        ? "border-ui-border bg-[color:var(--melo-nav-selected)] text-ui-accent-fg"
                        : "border-ui-border bg-ui-surface text-ui-fg-muted"
                    }`}
                    aria-pressed={isSelectedForPromotion}
                  >
                    {isSelectedForPromotion ? "Selected" : "Select"}
                  </button>
                  {totalSubjects > 0 ? (
                    <button
                      type="button"
                      onClick={() => openUnifiedEditor(student._id, "subjects")}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-ui-accent px-4 text-xs font-bold text-ui-accent-contrast shadow-lg shadow-[color:var(--melo-border)] transition-all active:scale-[0.98]"
                    >
                      <BookOpen className="h-4 w-4" />
                      <span>Subjects</span>
                      <span className="ml-1 opacity-40 font-black">({selectedCount}/{totalSubjects})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openUnifiedEditor(student._id, "profile")}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-ui-accent px-4 text-xs font-bold text-ui-accent-contrast shadow-lg shadow-[color:var(--melo-border)] transition-all active:scale-[0.98]"
                    >
                      <UserCog className="h-4 w-4" />
                      <span>View Profile</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function studentInitials(name: string) {
  return getInitials(humanNameFinalStrict(name));
}
