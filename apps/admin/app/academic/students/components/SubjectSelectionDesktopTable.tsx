import Image from "next/image";
import Link from "next/link";
import { ChevronLeft, ChevronRight, GraduationCap, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { humanNameFinalStrict } from "@/human-name";
import { getInitials } from "@school/shared";
import { workspaceControlClass } from "@school/ui";

import type { EnrollmentMatrix } from "./types";

interface SubjectSelectionDesktopTableProps {
  matrix: EnrollmentMatrix;
  selectedStudentId?: string | null;
  promotionStudentIds?: string[];
  isPromotionMode?: boolean;
  onSelectStudent?: (studentId: string) => void;
  onTogglePromotionStudent?: (studentId: string) => void;
  onCancelPromotion?: (studentId: string) => void;
  onCancelGraduation?: (studentId: string) => void;
  onViewAttestation?: (studentId: string) => void;
  onToggle: (studentId: string, subjectId: string) => void;
  onSetStudentSubjects: (studentId: string, subjectIds: string[]) => void;
}

export function SubjectSelectionDesktopTable({
  matrix,
  selectedStudentId,
  promotionStudentIds = [],
  isPromotionMode = false,
  onSelectStudent,
  onTogglePromotionStudent,
  onCancelPromotion,
  onCancelGraduation,
  onViewAttestation,
  onToggle,
  onSetStudentSubjects,
}: SubjectSelectionDesktopTableProps) {
  const allSubjectIds = matrix.subjects.map((subject) => subject._id);
  const promotionStudentIdSet = new Set(promotionStudentIds);
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const scrollId = useId();
  const [edges, setEdges] = useState({ previous: false, next: false });

  function updateEdges() {
    const element = scroller.current;
    if (!element) return;
    const previous = element.scrollLeft > 1;
    const next = element.scrollWidth - element.clientWidth - element.scrollLeft > 1;
    setEdges(current => current.previous === previous && current.next === next ? current : { previous, next });
  }

  useEffect(() => {
    updateEdges();
    if (!scroller.current || !table.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(scroller.current);
    observer.observe(table.current);
    return () => observer.disconnect();
  }, []);

  function scrollSubjects(direction: -1 | 1) {
    const element = scroller.current;
    if (!element) return;
    const pinnedWidth = table.current?.rows[0]?.cells[0]?.offsetWidth ?? 0;
    element.scrollBy({ left: direction * Math.max(64, element.clientWidth - pinnedWidth - 64) });
  }

  return (
    <>
      {(edges.previous || edges.next) && <div className="flex flex-wrap items-center justify-end gap-1 border-b border-ui-border px-3 py-1.5">
        <button type="button" aria-controls={scrollId} aria-disabled={!edges.previous}
          className={`${workspaceControlClass} aria-disabled:opacity-50`} onClick={() => { if (edges.previous) scrollSubjects(-1); }}>
          <ChevronLeft className="size-4" aria-hidden="true" /> Previous subjects
        </button>
        <button type="button" aria-controls={scrollId} aria-disabled={!edges.next}
          className={`${workspaceControlClass} aria-disabled:opacity-50`} onClick={() => { if (edges.next) scrollSubjects(1); }}>
          Next subjects <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </div>}
      <div ref={scroller} id={scrollId} onScroll={updateEdges} className="scrollbar-hide relative overflow-x-auto">
      <table ref={table} className="w-full border-separate border-spacing-0">
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-30 min-w-[210px] w-[270px] border-b border-r border-ui-border bg-ui-surface-subtle px-4 py-3 text-left text-xs font-bold text-ui-fg">
              Student
            </th>
            {matrix.subjects.length === 0 ? (
              <th scope="col" className="border-b border-ui-border bg-ui-surface-subtle p-3 text-left text-xs font-bold text-ui-fg">
                Subjects
              </th>
            ) : (
              matrix.subjects.map((subject) => (
                <th
                  key={subject._id}
                  scope="col"
                  className="min-w-[64px] border-b border-ui-border bg-ui-surface-subtle p-3 text-center text-xs font-bold text-ui-fg"
                >
                  {subject.name}
                </th>
              ))
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-ui-border">
          {matrix.students.map((student) => {
            const isSelectedForPromotion = promotionStudentIdSet.has(student._id);

            return (
              <tr
                key={student._id}
                className={`transition-colors hover:bg-ui-surface-subtle ${
                  selectedStudentId === student._id ? "bg-[color:var(--melo-nav-selected)]" : ""
                } ${isSelectedForPromotion ? "bg-[color:var(--melo-nav-selected)] ring-1 ring-inset ring-ui-accent-fg" : ""}`}
              >
                <td className={`sticky left-0 z-20 min-w-[210px] border-r border-ui-border p-3 ${selectedStudentId === student._id ? "bg-[color:var(--melo-nav-selected)]" : "bg-ui-surface"}`}>
                  <div className="flex items-start gap-3">
                    {/* Checkbox */}
                    <div className="pt-1 shrink-0">
                      <input
                        type="checkbox"
                        checked={isSelectedForPromotion}
                        onChange={() => onTogglePromotionStudent?.(student._id)}
                        className="h-4 w-4 rounded border-ui-border text-ui-accent-fg focus:ring-ui-accent-fg cursor-pointer"
                        aria-label={`Select ${student.studentName} for promotion`}
                      />
                    </div>

                    {/* Avatar */}
                    {student.photoUrl ? (
                      <Image
                        src={student.photoUrl}
                        alt={student.studentName}
                        width={36}
                        height={36}
                        unoptimized
                        className="h-9 w-9 shrink-0 rounded-xl border border-ui-border object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ui-surface-subtle border border-ui-border text-[10px] font-bold text-ui-fg-muted">
                        {studentInitials(humanNameFinalStrict(student.studentName))}
                      </div>
                    )}

                    {/* Identity & Actions Container */}
                    <div className="min-w-0 flex-1 space-y-1">
                      {/* Top Row: Name + All/Clear quick pills */}
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectStudent?.(student._id)}
                          className="min-w-0 flex-1 truncate text-left group cursor-pointer"
                        >
                          <p className="truncate text-sm font-bold text-ui-accent-fg underline decoration-ui-border underline-offset-2 group-hover:decoration-current">
                            {humanNameFinalStrict(student.studentName)}
                          </p>
                          <p className="truncate text-[10px] font-semibold text-ui-fg-muted">
                            {student.admissionNumber}
                          </p>
                        </button>

                        {/* Compact inline All / Clear subject pills */}
                        {matrix.subjects.length > 0 ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onSetStudentSubjects(student._id, allSubjectIds)
                              }
                              disabled={
                                student.selectedSubjectIds.length ===
                                matrix.subjects.length
                              }
                              className="rounded-md border border-ui-border bg-ui-surface-subtle px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-ui-fg-muted transition hover:border-ui-border hover:bg-ui-surface disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              title={`Select all subjects for ${student.studentName}`}
                            >
                              All
                            </button>
                            <button
                              type="button"
                              onClick={() => onSetStudentSubjects(student._id, [])}
                              disabled={student.selectedSubjectIds.length === 0}
                              className="rounded-md border border-ui-border bg-ui-surface-subtle px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-ui-fg-muted transition hover:border-ui-border hover:bg-ui-surface hover:text-ui-fg disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              title={`Clear subjects for ${student.studentName}`}
                            >
                              Clear
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {/* Bottom Row: Promotion Badge or Status */}
                      {student.graduationStatus?.isGraduated ? (
                        <div className="flex items-center pt-0.5">
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-status-success-bg border border-status-success-border px-2 py-0.5 text-[10px] font-bold text-status-success-fg max-w-full shadow-2xs">
                            <GraduationCap className="h-3.5 w-3.5 text-status-success-fg shrink-0" />
                            <span className="truncate">
                              🎓 Graduated (Alumnus)
                            </span>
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
                        <div className="flex items-center pt-0.5">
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
                        <div className="pt-0.5">
                          <span className="inline-flex items-center rounded-md bg-ui-surface-subtle px-1.5 py-0.5 text-[9px] font-semibold text-ui-fg-muted">
                            Unpromoted
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </td>
                {matrix.subjects.length === 0 ? (
                  <td className="border-b border-ui-border p-3.5 text-xs text-ui-fg-muted bg-ui-surface">
                    <div className="flex items-center gap-2">
                      <span>No subjects offered for this class yet.</span>
                      <Link
                        href="/academic/classes"
                        className="inline-flex items-center font-bold text-ui-accent-fg hover:text-ui-accent-fg hover:underline"
                      >
                        Assign subjects in Classes &rarr;
                      </Link>
                    </div>
                  </td>
                ) : (
                  matrix.subjects.map((subject) => {
                    const isSelected = student.selectedSubjectIds.includes(subject._id);

                    return (
                      <td
                        key={`${student._id}-${subject._id}`}
                        className="border-b border-ui-border p-3 text-center"
                      >
                        <button
                          type="button"
                          onClick={() => onToggle(student._id, subject._id)}
                          className={`relative inline-flex h-5 w-5 rounded border-[2px] transition-all cursor-pointer ${
                            isSelected
                              ? "border-ui-accent-fg bg-ui-accent shadow-xs"
                              : "border-ui-border hover:border-ui-accent-fg bg-ui-surface"
                          }`}
                          aria-label={`${isSelected ? "Remove" : "Add"} ${subject.name} for ${student.studentName}`}
                        >
                          {isSelected ? (
                            <svg
                              className="absolute inset-0 m-auto text-ui-accent-contrast"
                              width="10"
                              height="5"
                              viewBox="0 0 10 5"
                              fill="none"
                            >
                              <path
                                d="M1 1L4 4L9 1"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          ) : null}
                        </button>
                      </td>
                    );
                  })
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </>
  );
}

function studentInitials(name: string) {
  return getInitials(humanNameFinalStrict(name));
}
