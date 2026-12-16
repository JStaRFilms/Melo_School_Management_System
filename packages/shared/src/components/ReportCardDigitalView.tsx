import React from "react";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "../report-authority";
import { resolveGradeColor } from "../exam-recording/grade-policy";
import { deriveSchoolTheme } from "../theme/themeDerivation";
import { getInitials } from "./Avatar";
import { ReportCardSignatures } from "./ReportCardSignatures";
import { isIncompleteCumulativeResult, type ReportCardSheetData } from "./ReportCardSheet";

type ReportCardResult = ReportCardSheetData["results"][number];
const panel = "rounded-xl border border-slate-200 bg-white";
const scoreColumns = [
  { label: "CA1", key: "ca1" },
  { label: "CA2", key: "ca2" },
  { label: "CA3", key: "ca3" },
  { label: "Exam", key: "examScore" },
] as const;
const priorTermColumns = [
  { label: "1st Term", key: "firstTermTotal" },
  { label: "2nd Term", key: "secondTermTotal" },
] as const;

function missingPriorScores(result: ReportCardResult) {
  return (
    result.calculationMode === "cumulative_annual" &&
    Boolean(result.missingHistoricalTerms?.length)
  );
}

function formatNumericScore(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export function ReportCardDigitalView({ reportCard }: { reportCard: ReportCardSheetData }) {
  const { student, summary, gradingPolicy, extras } = reportCard;
  const theme = deriveSchoolTheme(reportCard.theme?.primaryColor, reportCard.theme?.accentColor);
  const cumulative = reportCard.resultCalculationMode === "cumulative_annual";
  const details = [
    { label: "Admission number", value: student.admissionNumber },
    { label: "House", value: student.houseName },
    { label: "Next term begins", value: student.nextTermBegins ? new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(student.nextTermBegins) : null },
  ];
  const comments = [
    { key: "teacher-name", label: "Class teacher", value: reportCard.classTeacherName },
    { key: "teacher-comment", label: "Class teacher comment", value: reportCard.classTeacherComment },
    { key: "authority-comment", label: `${reportCard.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE} comment`, value: reportCard.headTeacherComment },
  ];

  return (
    <article aria-label="Report card results" className="rc-no-print mx-auto w-full min-w-0 max-w-6xl space-y-5 text-slate-900" style={{ ...theme, overflowWrap: "anywhere" }}>
      <header className={panel}>
        <div className="flex items-start gap-3 rounded-t-xl bg-brand-primary p-4 text-brand-primary-contrast sm:p-5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-current text-sm font-bold">
            {reportCard.schoolLogoUrl ? (
              <img src={reportCard.schoolLogoUrl} alt="School logo" className="h-full w-full rounded-lg bg-white p-1 object-contain" />
            ) : <span aria-hidden="true">{getInitials(reportCard.schoolName, "SCH")}</span>}
          </div>
          <div className="min-w-0 space-y-0.5 text-sm">
            <p className="text-base font-bold">{reportCard.schoolName}</p>
            {reportCard.schoolAddress && <p>{reportCard.schoolAddress}</p>}
            {reportCard.schoolContact && <p>{reportCard.schoolContact}</p>}
            {reportCard.schoolMotto && <p className="italic">{reportCard.schoolMotto}</p>}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="flex items-center gap-3">
            {student.photoUrl ? (
              <img src={student.photoUrl} alt={`Photo of ${student.name}`} className="h-14 w-14 shrink-0 rounded-lg object-cover" />
            ) : (
              <span aria-hidden="true" className="grid h-14 w-14 shrink-0 place-items-center rounded-lg bg-brand-primary-surface font-bold text-[var(--school-primary-surface-contrast)]">{getInitials(student.name)}</span>
            )}
            <div className="min-w-0">
              <h2 className="text-lg font-bold sm:text-xl">{student.name}</h2>
              <ul aria-label="Report period and class" className="mt-1 flex flex-wrap gap-1.5 text-xs font-medium text-slate-700">
                {[reportCard.sessionName, reportCard.termName, reportCard.className].map((label, index) => (
                  <li key={index} className="rounded-full bg-slate-100 px-2.5 py-1">{label}</li>
                ))}
              </ul>
            </div>
          </div>
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-t border-slate-200 pt-3 text-sm">
            {details.map(({ label, value }) => (
              <div key={label}>
                <dt className="text-slate-600">{label}</dt>
                <dd className="font-semibold">{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      <dl aria-label="Result summary" className={`${panel} grid grid-cols-3 divide-x divide-slate-200 text-sm`}>
        <div className="p-3 sm:p-4"><dt>Average score</dt><dd className="font-bold tabular-nums">{summary.averageScore?.toFixed(2) ?? "—"}</dd></div>
        <div className="p-3 sm:p-4"><dt>Total score</dt><dd className="font-bold tabular-nums">{summary.totalScore.toFixed(2)}</dd></div>
        <div className="p-3 sm:p-4">
          <dt>Subjects recorded</dt>
          <dd className="font-bold tabular-nums">{summary.recordedSubjects} / {summary.totalSubjects}</dd>
          {summary.pendingSubjects > 0 && <dd className="text-xs font-medium text-amber-800">{summary.pendingSubjects} pending</dd>}
        </div>
      </dl>

      {gradingPolicy?.source === "current" && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700">Uncertified preview</p>
      )}
      {cumulative && reportCard.results.some(missingPriorScores) && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">
          Subjects marked * are missing prior-term scores. Their annual grades are incomplete.
        </p>
      )}

      <SubjectResults reportCard={reportCard} cumulative={cumulative} />

      {gradingPolicy && gradingPolicy.bands.length > 0 && (
        <section className={`${panel} p-4`}>
          <h2 className="mb-2 font-bold">Grading scale</h2>
          <ul className="flex flex-wrap gap-2 text-sm">
            {gradingPolicy.bands.map((band) => (
              <li key={band.gradeLetter} className="rounded-md border border-slate-200 px-2.5 py-1">
                <span className="font-bold" style={{ color: resolveGradeColor(band.gradeLetter, gradingPolicy.bands) }}>{band.gradeLetter}</span>{" "}
                <span className="text-slate-700">{band.minScore}–{band.maxScore} · {band.remark}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {extras && extras.length > 0 && <AdditionalAssessments extras={extras} />}

      <section className={`${panel} p-4`}>
        <h2 className="mb-3 font-bold">Comments</h2>
        <dl className="space-y-3 text-sm">
          {comments.map(({ key, label, value }) => (
            <div key={key}>
              <dt className="font-semibold">{label}</dt>
              <dd className="mt-0.5 whitespace-pre-wrap text-slate-700">{value || "—"}</dd>
            </div>
          ))}
        </dl>
        <ReportCardSignatures report={reportCard} />
      </section>
    </article>
  );
}

function SubjectResults({ reportCard, cumulative }: { reportCard: ReportCardSheetData; cumulative: boolean }) {
  const ac = reportCard.assessmentConfig;
  const maxByKey: Record<string, number> = {
    ca1: ac.ca1Max,
    ca2: ac.ca2Max,
    ca3: ac.ca3Max,
    examScore: ac.examMax,
  };
  const columns = [...scoreColumns, ...(cumulative ? priorTermColumns : [])];
  const totalLabel = cumulative ? "Current Term" : "Total";
  const subjects = reportCard.results.map((result) => {
    const annual = result.calculationMode === "cumulative_annual";
    const missing = cumulative && missingPriorScores(result);
    const incomplete = cumulative && (missing || isIncompleteCumulativeResult(result));
    const hasCurrentMarks = result.isRecorded && !(annual && result.currentTermTotal === null);
    const grade = !result.isRecorded || incomplete ? "—" : result.gradeLetter;
    const rawTotal = cumulative
      ? (annual ? (result.currentTermTotal ?? null) : (hasCurrentMarks ? (result.currentTermTotal ?? result.total) : null))
      : (result.isRecorded ? result.total : null);
    const rawAnnual = annual && !incomplete ? (result.annualAverage ?? result.total) : null;
    const gradeColor =
      grade === "—"
        ? "#64748b"
        : resolveGradeColor(grade, reportCard.gradingPolicy?.bands);
    return {
      result,
      hasCurrentMarks,
      subject: <>{result.subjectName}{missing && <span className="ml-1 text-amber-800">*</span>}</>,
      total: formatNumericScore(rawTotal),
      annualTotal: formatNumericScore(rawAnnual),
      grade: <span className="inline-flex rounded border border-slate-200 bg-white px-1.5 py-0.5 font-bold" style={{ color: gradeColor }}>{grade}</span>,
      remark: incomplete ? (missing ? "Pending prior-term scores" : "Annual grade pending") : !result.isRecorded ? "Not yet recorded" : result.remark,
    };
  });

  return (
    <section className={panel}>
      <h2 className="px-4 py-3 font-bold">Subjects</h2>
      {!subjects.length ? <p className="px-4 pb-4 text-sm text-slate-600">No subjects to display.</p> : <>
        <div className="hidden overflow-x-auto md:block" role="region" aria-label="Subject scores" tabIndex={0}>
          <table className={`w-full border-t border-slate-200 text-left text-sm ${cumulative ? "min-w-[40rem]" : "min-w-[30rem]"}`}>
            <thead className="bg-slate-50 text-xs text-slate-700">
              <tr>
                <th scope="col" className="w-1/4 px-4 py-2">Subject</th>
                {scoreColumns.map(({ label, key }) => (
                  <th key={key} scope="col" className="px-2 py-2 text-center">
                    {label} <span className="font-normal text-slate-500">({maxByKey[key]}%)</span>
                  </th>
                ))}
                <th scope="col" className="px-2 py-2 text-center">{totalLabel}</th>
                {cumulative && priorTermColumns.map(({ label }) => (
                  <th key={label} scope="col" className="px-2 py-2 text-center">{label}</th>
                ))}
                {cumulative && <th scope="col" className="px-2 py-2 text-center">Annual</th>}
                <th scope="col" className="px-2 py-2 text-center">Grade</th>
                <th scope="col" className="w-1/5 px-4 py-2">Remark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {subjects.map(({ result, hasCurrentMarks, subject, total, annualTotal, grade, remark }) => (
                <tr key={result.subjectId} className={!result.isRecorded ? "bg-amber-50" : undefined}>
                  <th scope="row" className="px-4 py-2 text-left font-semibold">{subject}</th>
                  {scoreColumns.map(({ key }) => <td key={key} className="px-2 py-2 text-center tabular-nums">{formatNumericScore(hasCurrentMarks ? result[key] : null)}</td>)}
                  <td className="px-2 py-2 text-center font-semibold tabular-nums">{total}</td>
                  {cumulative && priorTermColumns.map(({ key }) => (
                    <td key={key} className="px-2 py-2 text-center tabular-nums">
                      {result.calculationMode === "cumulative_annual" ? formatNumericScore(result[key]) : "—"}
                    </td>
                  ))}
                  {cumulative && <td className="px-2 py-2 text-center font-semibold tabular-nums">{annualTotal}</td>}
                  <td className="px-2 py-2 text-center">{grade}</td>
                  <td className="px-4 py-2 text-slate-700">{remark}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="space-y-2 px-3 pb-3 md:hidden">
          {subjects.map(({ result, hasCurrentMarks, subject, total, annualTotal, grade, remark }) => (
            <li key={result.subjectId} className={`rounded-lg border border-slate-200 p-3 text-sm ${!result.isRecorded ? "bg-amber-50" : "bg-slate-50"}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="min-w-0 font-bold">{subject}</h3>
                <dl className="flex flex-wrap items-baseline gap-2">
                  <div className="flex items-baseline gap-1">
                    <dt className="text-xs text-slate-600">{cumulative ? "Current term total" : totalLabel}</dt>
                    <dd className="font-bold tabular-nums">{total}</dd>
                  </div>
                  {cumulative && (
                    <div className="flex items-baseline gap-1">
                      <dt className="text-xs text-slate-600">Annual</dt>
                      <dd className="font-bold tabular-nums">{annualTotal}</dd>
                    </div>
                  )}
                  <dt className="sr-only">Grade</dt><dd>{grade}</dd>
                </dl>
              </div>
              <p className="mt-1 text-slate-700">{remark}</p>
              <dl className={`mt-2 grid gap-2 border-t border-slate-200 pt-2 ${cumulative ? "grid-cols-3" : "grid-cols-4"}`}>
                {columns.map(({ key, label }) => {
                  const isPrior = key === "firstTermTotal" || key === "secondTermTotal";
                  const val = isPrior
                    ? (result.calculationMode === "cumulative_annual" ? result[key] : null)
                    : (hasCurrentMarks ? result[key] : null);
                  return (
                    <div key={key}>
                      <dt className="text-xs text-slate-600">
                        {label}{key in maxByKey ? ` (${maxByKey[key]}%)` : ""}
                      </dt>
                      <dd className="font-semibold tabular-nums">{formatNumericScore(val)}</dd>
                    </div>
                  );
                })}
              </dl>
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}

function AdditionalAssessments({ extras }: { extras: NonNullable<ReportCardSheetData["extras"]> }) {
  const name = (value: string) => value.trim().toLowerCase() === "report card extras" ? "" : value.trim();
  return (
    <section className={`${panel} space-y-3 p-4`}>
      <h2 className="font-bold">{(extras.length === 1 && name(extras[0].bundleName)) || "Additional Assessment"}</h2>
      {extras.map((bundle) => (
        <div key={bundle.bundleId}>
          {extras.length > 1 && name(bundle.bundleName) && <h3 className="mb-2 text-sm font-semibold">{name(bundle.bundleName)}</h3>}
          <div className="grid items-start gap-3 md:grid-cols-2">
            {bundle.sections.map((section) => (
              <div key={section.sectionId} className="min-w-0 rounded-lg border border-slate-200 p-3 text-sm">
                <p className="font-semibold">{section.sectionLabel}</p>
                <dl className="mt-2 space-y-2">
                  {section.items.map((item) => (
                    <div key={item.fieldId}>
                      <dt className="text-slate-600">{item.label}</dt>
                      <dd className="whitespace-pre-wrap font-medium">{item.printValue ?? "—"}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
