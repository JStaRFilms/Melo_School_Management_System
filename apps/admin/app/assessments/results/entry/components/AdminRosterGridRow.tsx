"use client";

import Link from "next/link";
import { ScoreNumberInput } from "@school/shared/drafts";
import type { ExamInputMode } from "@school/shared";
import { scoreRowPolicy, type SessionScoringPolicy } from "@school/shared/exam-recording";
import { buildReportCardExtrasHref, buildReportCardHref } from "@school/shared";
import type {
  StudentRosterEntry,
  ScoreField,
  DraftScores,
  ValidationErrors,
  Id,
  GradingBandResponse,
} from "@/types";
import { getEffectiveValue, computeDerivedValues } from "@/exam-helpers";
import { humanNameFinalStrict } from "@/human-name";

interface AdminRosterGridRowProps {
  student: StudentRosterEntry;
  examInputMode: ExamInputMode;
  policy?: SessionScoringPolicy;
  showScaledColumn?: boolean;
  showRowLimits?: boolean;
  gradingBands: GradingBandResponse[];
  draftScores: DraftScores;
  validationErrors: ValidationErrors;
  recordError?: string;
  sessionId: string;
  termId: string;
  classId: string;
  isEditable: boolean;
  onScoreChange: (
    studentId: Id<"students">,
    field: ScoreField,
    value: number | null
  ) => void;
}

export function AdminRosterGridRow({
  student,
  examInputMode,
  policy,
  showScaledColumn = examInputMode === "raw60_scaled_to_40",
  showRowLimits = false,
  gradingBands,
  draftScores,
  validationErrors,
  recordError,
  sessionId,
  termId,
  classId,
  isEditable,
  onScoreChange,
}: AdminRosterGridRowProps) {
  const rowPolicy = scoreRowPolicy(examInputMode, policy, student.assessmentRecord);
  const displayStudentName = humanNameFinalStrict(student.studentName);

  const ca1 = getEffectiveValue(student.studentId, "ca1", draftScores, [student]);
  const ca2 = getEffectiveValue(student.studentId, "ca2", draftScores, [student]);
  const ca3 = getEffectiveValue(student.studentId, "ca3", draftScores, [student]);
  const examRaw = getEffectiveValue(
    student.studentId,
    "examRawScore",
    draftScores,
    [student]
  );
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

  const derived = computeDerivedValues(
    ca1,
    ca2,
    ca3,
    examRaw,
    examInputMode,
    gradingBands,
    rowPolicy
  );

  const studentErrors = validationErrors.get(student.studentId) ?? {};
  const rowErrors = [
    ...Object.values(studentErrors).filter((message): message is string => Boolean(message)),
    ...(recordError ? [recordError] : []),
  ];
  const hasRowError = rowErrors.length > 0;

  const renderScoreInput = (field: ScoreField, value: number | null, max: number, isExam = false) => {
    const error = studentErrors[field];

    return (
      <div className="flex flex-col items-center gap-1">
        <ScoreNumberInput
          value={value}
          min={0}
          max={max}
          step="0.01"
          disabled={!isEditable}
          onScoreChange={(next) => onScoreChange(student.studentId, field, next)}
          placeholder="--"
          title={error ?? undefined}
          aria-label={`${displayStudentName} ${field === "examRawScore" ? "exam" : field.toUpperCase()} score out of ${max}`}
          aria-invalid={Boolean(error)}
          className={`score-input ${isExam ? "score-input-exam" : ""} ${error ? "error" : ""} ${
            !isEditable ? "cursor-not-allowed opacity-60" : ""
          }`}
        />
        {showRowLimits && <span className="text-[10px] text-slate-500">/{max}</span>}
      </div>
    );
  };

  return (
    <tr
      id={`student-${student.studentId}`}
      data-row-error={hasRowError ? "true" : undefined}
      className={`group transition-all cursor-pointer ${
        hasRowError ? "score-row-error bg-rose-50/80 hover:bg-rose-50" : "hover:bg-slate-50/50"
      }`}
    >
      <td className="sticky-column pl-6">
        <div className="flex flex-col">
          <span className="font-bold text-slate-950 text-sm tracking-tight">
            {displayStudentName}
          </span>
          {hasRowError && (
            <p role="alert" className="mt-0.5 text-[11px] font-semibold text-rose-700">
              {rowErrors[0]}
            </p>
          )}
          <div className="flex gap-2.5 mt-1 opacity-0 group-hover:opacity-100 transition-opacity">
            {reportCardHref && (
              <Link
                href={reportCardHref}
                className="text-[9px] font-black uppercase tracking-widest text-indigo-600 hover:text-indigo-900"
              >
                Report
              </Link>
            )}
            {reportCardExtrasHref && (
              <Link
                href={reportCardExtrasHref}
                className="text-[9px] font-black uppercase tracking-widest text-emerald-700 hover:text-emerald-900"
              >
                Extras
              </Link>
            )}
          </div>
        </div>
      </td>
      <td className="text-center">{renderScoreInput("ca1", ca1, rowPolicy.ca1Max)}</td>
      <td className="text-center">{renderScoreInput("ca2", ca2, rowPolicy.ca2Max)}</td>
      <td className="text-center">{renderScoreInput("ca3", ca3, rowPolicy.ca3Max)}</td>
      <td className="text-center">
        {renderScoreInput(
          "examRawScore",
          examRaw,
          rowPolicy.examRawMax,
          true
        )}
      </td>
      {showScaledColumn && (
        <td className="text-center font-bold text-indigo-600">
          {derived.examScaledScore !== null
            ? derived.examScaledScore.toFixed(2)
            : "--"}
          {showRowLimits && <span className="block text-[10px]">/{rowPolicy.examContributionMax}</span>}
        </td>
      )}
      <td className="score-total-cell text-center font-black text-white bg-slate-950 border-r border-white/10 tabular-nums">
        {derived.total !== null ? derived.total.toFixed(2) : "--"}
      </td>
      <td className="text-center">
        <span
          className="font-black text-sm" style={{color: derived.gradeColor}}
        >
          {derived.gradeLetter ?? "--"}
        </span>
      </td>
    </tr>
  );
}
