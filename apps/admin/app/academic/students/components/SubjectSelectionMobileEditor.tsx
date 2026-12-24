import Image from "next/image";
import { BookOpen, GraduationCap, UserCog, X } from "lucide-react";
import { workspaceControlClass } from "@school/ui";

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
  openSubjectEditor: (studentId: string) => void;
}

export function SubjectSelectionMobileEditor({
  matrix,
  totalSubjects,
  selectedStudentId,
  promotionStudentIds = [],
  isPromotionMode = false,
  onSelectStudent,
  onTogglePromotionStudent,
  onCancelPromotion,
  onCancelGraduation,
  onViewAttestation,
  openSubjectEditor,
}: SubjectSelectionMobileEditorProps) {
  const promotionStudentIdSet = new Set(promotionStudentIds);

  return (
    <div className="divide-y divide-ui-border">
      {matrix.students.map((student) => {
        const selectedCount = student.selectedSubjectIds.length;
        const isActive = selectedStudentId === student._id;
        const isSelectedForPromotion = promotionStudentIdSet.has(student._id);

        return (
          <article
            key={student._id}
            className={`p-3 sm:p-4 ${isActive || isSelectedForPromotion ? "bg-[color:var(--melo-nav-selected)]" : "bg-ui-surface"}`}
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
                    <button type="button" className="min-h-11 break-words text-left text-sm font-bold text-ui-accent-fg underline underline-offset-2 [overflow-wrap:anywhere]"
                      onClick={() => onSelectStudent?.(student._id)}>{humanNameFinalStrict(student.studentName)}</button>
                    <p className="mt-1 text-[9px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
                      ID: {student.admissionNumber}
                    </p>
                  </div>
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
                
                <div className="mt-3 flex flex-wrap gap-2">
                  {isPromotionMode && <button
                    type="button"
                    onClick={() => onTogglePromotionStudent?.(student._id)}
                    className={workspaceControlClass}
                    aria-pressed={isSelectedForPromotion}
                  >
                    {isSelectedForPromotion ? "Selected" : "Select"}
                  </button>}
                  {totalSubjects > 0 ? (
                    <button
                      type="button"
                      onClick={() => openSubjectEditor(student._id)}
                      className={workspaceControlClass}
                      aria-label={`Edit subjects for ${student.studentName}, ${selectedCount} of ${totalSubjects} selected`}
                    >
                      <BookOpen className="size-4" aria-hidden="true" />
                      Subjects ({selectedCount}/{totalSubjects})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectStudent?.(student._id)}
                      className={workspaceControlClass}
                    >
                      <UserCog className="size-4" aria-hidden="true" />
                      View profile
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
