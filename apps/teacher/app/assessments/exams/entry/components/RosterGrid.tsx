"use client";

import { gradeBadgeColors } from "@school/shared/theme";
import { GradeBadge } from "@school/ui";
import Link from "next/link";
import { ScoreNumberInput } from "@school/shared/drafts";
import type { ExamInputMode } from "@school/shared";
import { scoreRowPolicy, scoreRosterHasScaledColumn, type SessionScoringPolicy } from "@school/shared/exam-recording";
import { buildReportCardExtrasHref, buildReportCardHref } from "@school/shared";
import type {
  StudentRosterEntry,
  ScoreField,
  DraftScores,
  ValidationErrors,
  Id,
  GradingBandResponse,
} from "@/lib/types";
import { RosterGridRow } from "./RosterGridRow";
import { ExamModeIndicator } from "./ExamModeIndicator";
import {
  getEffectiveValue,
  computeDerivedValues,
} from "@/lib/exam-helpers";

interface RosterGridProps {
  roster: StudentRosterEntry[];
  examInputMode: ExamInputMode;
  policy?: SessionScoringPolicy;
  gradingBands: GradingBandResponse[];
  draftScores: DraftScores;
  validationErrors: ValidationErrors;
  recordErrors?: Map<Id<"students">, string>;
  sessionId?: string;
  termId?: string;
  classId?: string;
  isEditable?: boolean;
  onScoreChange: (
    studentId: Id<"students">,
    field: ScoreField,
    value: number | null
  ) => void;
}

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export function RosterGrid({
  roster,
  examInputMode,
  policy,
  gradingBands,
  draftScores,
  validationErrors,
  recordErrors,
  sessionId = "",
  termId = "",
  classId = "",
  isEditable = true,
  onScoreChange,
}: RosterGridProps) {
  const showScaledColumn = scoreRosterHasScaledColumn(examInputMode, policy, roster);
  const sheetWeights = scoreRowPolicy(examInputMode, policy);
  const mixedLegacy = roster.some(row => {
    const weights = scoreRowPolicy(examInputMode, policy, row.assessmentRecord);
    return weights.examRawMax !== sheetWeights.examRawMax || weights.ca1Max !== sheetWeights.ca1Max ||
      weights.ca2Max !== sheetWeights.ca2Max || weights.ca3Max !== sheetWeights.ca3Max ||
      weights.examContributionMax !== sheetWeights.examContributionMax;
  });
  return (
    <div className="space-y-4 md:space-y-6">
      {/* Header row - exact match from desktop mockup */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-black text-ui-fg">
            Score Entry
          </h2>
          <p className="text-ui-fg-muted font-medium font-body italic text-sm">
            {mixedLegacy ? "Legacy rows have different maxima. Check the limit shown on each row." : policy ? `Exam raw /${policy.examRawMax} contributes /${policy.examContributionMax} to the total.` : examInputMode === "raw40"
              ? "Direct entry into final exam contribution. No scaling column."
              : "Input out of 60; system displays read-only /40 contribution for total calculation."}
          </p>
        </div>
        {!policy && !mixedLegacy && <ExamModeIndicator examInputMode={examInputMode} />}
      </div>

      <div className="space-y-2 md:hidden">
        {roster.map((student) => {
          const rowPolicy = scoreRowPolicy(examInputMode, policy, student.assessmentRecord);
          const rowExamMax = rowPolicy.examRawMax;
          const ca1 = getEffectiveValue(student.studentId, "ca1", draftScores, [
            student,
          ]);
          const ca2 = getEffectiveValue(student.studentId, "ca2", draftScores, [
            student,
          ]);
          const ca3 = getEffectiveValue(student.studentId, "ca3", draftScores, [
            student,
          ]);
          const examRaw = getEffectiveValue(
            student.studentId,
            "examRawScore",
            draftScores,
            [student]
          );
          const derived = computeDerivedValues(
            ca1,
            ca2,
            ca3,
            examRaw,
            examInputMode,
            gradingBands,
            rowPolicy
          );
          const studentErrors =
            validationErrors.get(student.studentId) ?? {};
          const reportCardHref = buildReportCardHref({
            studentId: student.studentId,
            sessionId,
            termId,
            classId,
          });
          const reportCardExtrasHref = buildReportCardExtrasHref({
            studentId: student.studentId,
            sessionId,
            termId,
            classId,
          });

          const nameId = `score-mobile-${student.studentId}-name`;
          const fields = [
            { field: "ca1", label: "CA 1", value: ca1, max: rowPolicy.ca1Max },
            { field: "ca2", label: "CA 2", value: ca2, max: rowPolicy.ca2Max },
            { field: "ca3", label: "CA 3", value: ca3, max: rowPolicy.ca3Max },
            { field: "examRawScore", label: "Exam", value: examRaw, max: rowExamMax },
          ] as const;

          return (
            <div
              key={student.studentId}
              role="group"
              aria-labelledby={nameId}
              className="student-card space-y-2 p-2.5 focus-within:bg-ui-surface-subtle"
            >
              <div className="flex items-center justify-between">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-ui-surface-subtle text-xs font-black text-ui-fg-muted">
                    {getInitials(student.studentName)}
                  </div>
                  <div className="min-w-0">
                    <h3 id={nameId} className="break-words text-sm font-bold leading-snug text-ui-fg">
                      {student.studentName}
                    </h3>
                    {reportCardHref ? (
                      <Link
                        href={reportCardHref}
                        className="mt-1 inline-flex text-[10px] font-bold uppercase tracking-[0.12em] text-ui-accent-fg"
                      >
                        View Report Card
                      </Link>
                    ) : null}
                    {reportCardExtrasHref ? (
                      <Link
                        href={reportCardExtrasHref}
                        className="ml-3 mt-1 inline-flex text-[10px] font-bold uppercase tracking-[0.12em] text-status-success-fg"
                      >
                        Edit Report Card
                      </Link>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {fields.map(({ field, label, value, max }) => {
                  const isExam = field === "examRawScore";
                  const id = `mobile-${student.studentId}-${isExam ? "exam" : field}`;
                  const error = studentErrors[field];
                  return (
                    <div key={field} className="min-w-0">
                      <label htmlFor={id} className={`mb-1 block text-xs font-bold ${isExam ? "text-status-warning-fg" : "text-ui-fg-muted"}`}>
                        {label} /{max}
                      </label>
                      <ScoreNumberInput
                        id={id}
                        value={value}
                        min={0}
                        max={max}
                        step="0.01"
                        disabled={!isEditable}
                        onScoreChange={(next) => onScoreChange(student.studentId, field, next)}
                        placeholder="--"
                        aria-invalid={Boolean(error)}
                        aria-describedby={error ? `${id}-error` : undefined}
                        title={error}
                        className={`score-input-mobile ${isExam ? "bg-status-warning-bg border-status-warning-border" : ""} ${error ? "error" : ""}`}
                      />
                      {error && <span id={`${id}-error`} className="sr-only">{error}</span>}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold text-ui-fg-muted">
                <span>Total /100: <strong className="text-ui-fg tabular-nums">{derived.total?.toFixed(2) ?? "--"}</strong></span>
                <span>Grade: <GradeBadge letter={derived.gradeLetter} colors={gradeBadgeColors(derived.gradeColor)} /></span>
                {rowPolicy.examRawMax !== rowPolicy.examContributionMax && (
                  <span>Scaled exam /{rowPolicy.examContributionMax}: <strong className="text-ui-accent-fg tabular-nums">{derived.examScaledScore?.toFixed(2) ?? "--"}</strong></span>
                )}
                {derived.remark && <span>{derived.remark}</span>}
              </div>
            </div>
          );
        })}
      </div>

      {/* ============ DESKTOP: Table layout (exact match from desktop mockup) ============ */}
      <div className="hidden md:block roster-grid-wrapper custom-scrollbar">
        <table className="w-full border-separate border-spacing-0 roster-table">
          <thead>
            <tr>
              <th className="sticky-column">Student Profile</th>
              <th>
                CA1 <span className="text-ui-fg-muted font-normal">{mixedLegacy ? "/row limit" : `/${policy?.ca1Max ?? 20}`}</span>
              </th>
              <th>
                CA2 <span className="text-ui-fg-muted font-normal">{mixedLegacy ? "/row limit" : `/${policy?.ca2Max ?? 20}`}</span>
              </th>
              <th>
                CA3 <span className="text-ui-fg-muted font-normal">{mixedLegacy ? "/row limit" : `/${policy?.ca3Max ?? 20}`}</span>
              </th>
              <th
                className="bg-status-warning-bg text-status-warning-fg"
              >Exam <span className="font-normal">{mixedLegacy ? "/row limit" : `/${policy?.examRawMax ?? (examInputMode === "raw40" ? 40 : 60)}`}</span>
              </th>
              {showScaledColumn && (
                <th className="bg-ui-surface-subtle text-ui-accent-fg">
                  Scaled{" "}
                  <span className="text-ui-accent-fg font-normal">{mixedLegacy ? "/row limit" : `/${policy?.examContributionMax ?? 40}`}</span>
                </th>
              )}
              <th>
                Total{" "}
                <span className="text-ui-accent-fg font-normal">/100</span>
              </th>
              <th>Grade</th>
              <th>Remark</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ui-border">
            {roster.map((student) => (
              <RosterGridRow
                key={student.studentId}
                student={student}
                examInputMode={examInputMode}
                gradingBands={gradingBands}
                policy={policy}
                showScaledColumn={showScaledColumn}
                showRowLimits={mixedLegacy}
                draftScores={draftScores}
                validationErrors={validationErrors}
                recordError={recordErrors?.get(student.studentId)}
                sessionId={sessionId}
                termId={termId}
                classId={classId}
                isEditable={isEditable}
                onScoreChange={onScoreChange}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
