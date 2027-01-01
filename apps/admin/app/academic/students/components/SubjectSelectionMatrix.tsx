"use client";

import Link from "next/link";
import { workspaceInputClass } from "@school/ui";
import { useStudentListValue } from "../student-list-state";
import { SubjectSelectionDesktopTable } from "./SubjectSelectionDesktopTable";
import { SubjectSelectionMobileEditor } from "./SubjectSelectionMobileEditor";
import type { EnrollmentMatrix } from "./types";

interface SubjectSelectionMatrixProps {
  matrix: EnrollmentMatrix | undefined;
  searchScope: string;
  totalStudents: number;
  totalSubjects: number;
  isIssueVisible: boolean;
  studentsWithNoSubjects: number;
  selectedStudentId?: string | null;
  promotionStudentIds?: string[];
  isPromotionMode?: boolean;
  onSelectStudent?: (studentId: string) => void;
  onTogglePromotionStudent?: (studentId: string) => void;
  onCancelPromotion?: (studentId: string) => void;
  onCancelGraduation?: (studentId: string) => void;
  onViewAttestation?: (studentId: string) => void;
  onOpenSubjectEditor: (studentId: string) => void;
  onToggle: (studentId: string, subjectId: string) => void;
  onSetStudentSubjects: (studentId: string, subjectIds: string[]) => void;
}

export function SubjectSelectionMatrix({
  matrix,
  searchScope,
  totalStudents,
  totalSubjects,
  isIssueVisible,
  studentsWithNoSubjects,
  selectedStudentId,
  promotionStudentIds = [],
  isPromotionMode = false,
  onSelectStudent,
  onTogglePromotionStudent,
  onCancelPromotion,
  onCancelGraduation,
  onViewAttestation,
  onOpenSubjectEditor,
  onToggle,
  onSetStudentSubjects,
}: SubjectSelectionMatrixProps) {
  const [search, setSearch] = useStudentListValue(`assignments:${searchScope}`);
  const query = isPromotionMode ? "" : search.trim().toLowerCase();
  const visibleMatrix = matrix && query ? {
    ...matrix,
    students: matrix.students.filter(student => `${student.studentName} ${student.admissionNumber}`.toLowerCase().includes(query)),
  } : matrix;
  return (
    <section className="space-y-3">
      {totalSubjects === 0 && matrix && matrix.students.length > 0 ? (
        <div className="rounded-2xl border border-ui-border bg-ui-surface-subtle px-4 py-3 text-xs text-ui-fg-muted flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>
            No subjects are currently offered for this class. Add subject offerings in Classes to configure subject enrollments.
          </span>
          <Link
            href="/academic/classes"
            className="text-xs font-bold text-ui-accent-fg hover:text-ui-accent-fg hover:underline shrink-0"
          >
            Configure Classes &rarr;
          </Link>
        </div>
      ) : isIssueVisible && totalSubjects > 0 ? (
        <div className="rounded-2xl border border-status-warning-border bg-status-warning-bg px-4 py-3 text-sm text-status-warning-fg">
          <span className="font-semibold">
            {studentsWithNoSubjects}{" "}
            {studentsWithNoSubjects === 1
              ? "student still needs"
              : "students still need"}{" "}
            at least one subject.
          </span>{" "}
          Review the incomplete students below.
        </div>
      ) : null}

      {matrix && !isPromotionMode && matrix.students.length > 0 && <label className="grid max-w-sm gap-1 text-xs font-extrabold">
        Find in class
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} className={workspaceInputClass}
          placeholder="Name or admission number" />
      </label>}
      <div className="overflow-hidden rounded-xl border border-ui-border bg-ui-surface">
        {!visibleMatrix ? (
          <div role="status" className="p-8 text-center text-sm text-ui-fg-muted">
            Loading subject assignments…
          </div>
        ) : visibleMatrix.students.length === 0 ? (
          <div role="status" className="p-8 text-center text-sm text-ui-fg-muted">
            {query ? "No students match this search." : "No students are in this class yet."}
          </div>
        ) : (
          <>
            <div className="md:hidden">
              <SubjectSelectionMobileEditor
                matrix={visibleMatrix}
                totalSubjects={totalSubjects}
                selectedStudentId={selectedStudentId}
                promotionStudentIds={promotionStudentIds}
                isPromotionMode={isPromotionMode}
                onSelectStudent={onSelectStudent}
                onTogglePromotionStudent={onTogglePromotionStudent}
                onCancelPromotion={onCancelPromotion}
                onCancelGraduation={onCancelGraduation}
                onViewAttestation={onViewAttestation}
                openSubjectEditor={onOpenSubjectEditor}
              />
            </div>
            <div className="hidden md:block">
              <SubjectSelectionDesktopTable
                matrix={visibleMatrix}
                selectedStudentId={selectedStudentId}
                promotionStudentIds={promotionStudentIds}
                isPromotionMode={isPromotionMode}
                onSelectStudent={onSelectStudent}
                onTogglePromotionStudent={onTogglePromotionStudent}
                onCancelPromotion={onCancelPromotion}
                onCancelGraduation={onCancelGraduation}
                onViewAttestation={onViewAttestation}
                onToggle={onToggle}
                onSetStudentSubjects={onSetStudentSubjects}
              />
            </div>
            <div className="border-t border-ui-border bg-ui-surface-subtle p-4 font-medium">
              <p className="text-xs text-ui-fg-muted">
                {query ? `${visibleMatrix.students.length} of ${totalStudents}` : totalStudents} {totalStudents === 1 ? "student" : "students"} · {totalSubjects} {totalSubjects === 1 ? "subject" : "subjects"}
              </p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
