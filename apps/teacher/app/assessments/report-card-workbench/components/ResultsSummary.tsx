"use client";
import { resolveGradeColor } from "@school/shared/exam-recording";

import { useState } from "react";
import type { ReportCardSheetData } from "@school/shared";
import { WorkspacePanel } from "@school/ui";


function fmtScore(v: number | null) {
  if (v === null) return "-";
  return v.toFixed(2);
}

function isIncompleteCumulativeResult(
  result: ReportCardSheetData["results"][number]
) {
  return (
    result.calculationMode === "cumulative_annual" &&
    result.isCumulativeComplete === false
  );
}

function gradeDisplay(result: ReportCardSheetData["results"][number]) {
  return isIncompleteCumulativeResult(result) ? "—" : result.gradeLetter;
}

export function ResultsSummary({
  reportCard,
}: {
  reportCard: ReportCardSheetData;
}) {
  const ac = reportCard.assessmentConfig;
  const { results, summary } = reportCard;
  const [isExpanded, setIsExpanded] = useState(false);
  const isCumulativeAnnual = reportCard.resultCalculationMode === "cumulative_annual";
  if (reportCard.excludesFinalExam) {
    const slots = reportCard.includedCaSlots ?? [];
    const scaled = reportCard.midtermGradingMode === "scaled_100";
    return <WorkspacePanel title={reportCard.reportTitle ?? "Midterm / CA Progress Report"} description="Excludes final exam">
      {reportCard.reportSubtitle && <p className="p-3 text-sm text-ui-fg-muted">{reportCard.reportSubtitle}</p>}
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full text-sm">
          <thead className="border-b border-ui-border bg-ui-surface-subtle text-ui-fg-muted"><tr>
            <th scope="col" className="p-2 text-left">Subject</th>
            {slots.map(slot => <th scope="col" className="p-2 text-right" key={slot}>{slot.toUpperCase()}</th>)}
            <th scope="col" className="p-2 text-right">CA total</th>
            {scaled && <><th scope="col" className="p-2 text-right">Percentage</th><th scope="col" className="p-2 text-right">Grade</th></>}
          </tr></thead>
          <tbody>{results.map(row => <tr key={row.subjectId} className="border-b border-ui-border print:break-inside-avoid">
            <th scope="row" className="p-2 text-left">{row.subjectName}{!row.isRecorded && <span className="block text-xs text-status-warning-fg">Scores missing</span>}</th>
            {slots.map(slot => <td key={slot} className="p-2 text-right tabular-nums">{fmtScore(row[slot])}</td>)}
            <td className="whitespace-nowrap p-2 text-right tabular-nums">{row.isRecorded ? `${fmtScore(row.caEarned ?? null)} / ${fmtScore(row.caMax ?? null)}` : "—"}</td>
            {scaled && <><td className="p-2 text-right">{row.scaledPercentage == null ? "—" : `${fmtScore(row.scaledPercentage)}%`}</td><td className="p-2 text-right">{row.gradeLetter || "—"}</td></>}
          </tr>)}</tbody>
        </table>
      </div>
    </WorkspacePanel>;
  }

  return (
    <div className="bg-ui-surface border border-ui-border rounded-xl overflow-hidden shadow-sm group">
      {/* ---- Accordion pill ---- */}
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full px-5 py-4 cursor-pointer flex items-center justify-between outline-none hover:bg-ui-surface-subtle focus-visible:ring-2 focus-visible:ring-ui-accent-fg transition-colors border-none"
      >
        <div className="flex items-center gap-4">
          <svg
            className={`text-ui-fg-muted transition-transform duration-200 ${isExpanded ? "rotate-90" : "rotate-0"}`}
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span className="text-xs font-bold uppercase tracking-widest text-ui-fg-muted group-hover:text-ui-fg transition-colors">
            Results
          </span>
        </div>
        <div className="text-[11px] font-semibold text-ui-fg">
          {isCumulativeAnnual ? "Sheet Avg:" : "Avg:"}{" "}
          <span className="font-bold">
            {summary.averageScore !== null
              ? Number(summary.averageScore).toFixed(2)
              : "-"}
          </span>{" "}
          &nbsp;&nbsp; {isCumulativeAnnual ? "Sheet Total:" : "Total:"}{" "}
          <span className="font-bold">
            {summary.totalScore.toFixed(2)}
          </span>
        </div>
      </button>

      {/* ---- Scrollable table (Collapsible) ---- */}
      {isExpanded ? (
        <div className="border-t border-ui-border bg-ui-surface">
          {isCumulativeAnnual ? (
            <div className="border-b border-status-success-border bg-status-success-bg px-4 py-2 text-[11px] font-semibold text-status-success-fg">
              Annual cumulative view: 1st + 2nd + 3rd term totals determine the annual average.
            </div>
          ) : null}
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-ui-border bg-ui-surface-subtle">
                  <th className="sticky left-0 z-10 bg-ui-surface-subtle px-4 py-2 text-left font-bold uppercase tracking-wide text-ui-fg-muted">
                    Subject
                  </th>
                  {isCumulativeAnnual ? (
                    <>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg-muted">
                        1st Term
                      </th>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg-muted">
                        2nd Term
                      </th>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg-muted">
                        3rd Term
                      </th>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg">
                        Annual Avg
                      </th>
                    </>
                  ) : (
                    <>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg-muted">
                        CA1
                        <span className="hidden sm:inline"> ({ac.ca1Max})</span>
                      </th>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg-muted">
                        CA2
                        <span className="hidden sm:inline"> ({ac.ca2Max})</span>
                      </th>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg-muted">
                        CA3
                        <span className="hidden sm:inline"> ({ac.ca3Max})</span>
                      </th>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg-muted">
                        Exam
                        <span className="hidden sm:inline"> ({ac.examMax})</span>
                      </th>
                      <th className="whitespace-nowrap px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg">
                        Total
                      </th>
                    </>
                  )}
                  <th className="px-2 py-2 text-center font-bold uppercase tracking-wide text-ui-fg">
                    Grd
                  </th>
                </tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr
                    key={r.subjectId}
                    className={
                      !r.isRecorded
                        ? "bg-status-warning-bg"
                        : i % 2 === 0
                          ? "bg-ui-surface"
                          : "bg-ui-surface-subtle"
                    }
                  >
                    <td className="sticky left-0 z-10 bg-inherit px-4 py-2 font-semibold text-ui-fg flex items-center gap-2">
                      {r.subjectName}
                      {isCumulativeAnnual &&
                        (r.calculationMode === "cumulative_annual" && r.missingHistoricalTerms && r.missingHistoricalTerms.length > 0 ? (
                          <span className="min-w-fit rounded-full bg-status-error-bg px-1.5 py-0.5 text-[9px] font-bold text-status-error-fg uppercase tracking-wider">
                            Incomplete
                          </span>
                        ) : r.calculationMode !== "cumulative_annual" ? (
                          <span className="min-w-fit rounded-full bg-ui-surface-subtle px-1.5 py-0.5 text-[9px] font-bold text-ui-fg-muted uppercase tracking-wider">
                            Standalone
                          </span>
                        ) : null)}
                    </td>
                    {isCumulativeAnnual ? (
                      <>
                        <td className="px-2 py-2 text-center tabular-nums text-ui-fg-muted">
                          {r.calculationMode === "cumulative_annual" ? fmtScore(r.firstTermTotal ?? null) : "-"}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-ui-fg-muted">
                          {r.calculationMode === "cumulative_annual" ? fmtScore(r.secondTermTotal ?? null) : "-"}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-ui-fg-muted">
                          {r.calculationMode === "cumulative_annual" ? fmtScore(r.currentTermTotal ?? null) : fmtScore(r.total)}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums font-bold text-ui-fg">
                          {r.calculationMode === "cumulative_annual" ? fmtScore(r.annualAverage ?? null) : fmtScore(r.total)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-2 py-2 text-center tabular-nums text-ui-fg-muted">
                          {fmtScore(r.ca1)}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-ui-fg-muted">
                          {fmtScore(r.ca2)}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-ui-fg-muted">
                          {fmtScore(r.ca3)}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-ui-fg-muted">
                          {fmtScore(r.examScore)}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums font-bold text-ui-fg">
                          {fmtScore(r.total)}
                        </td>
                      </>
                    )}
                    <td
                      className="px-2 py-2 text-center font-bold" style={{color: isIncompleteCumulativeResult(r) ? "var(--melo-fg-muted)" : resolveGradeColor(r.gradeLetter, reportCard.gradingPolicy?.bands ?? [])}}
                    >
                      {gradeDisplay(r)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          
          {/* ---- Footer: recorded count ---- */}
          {summary.pendingSubjects > 0 ? (
            <div className="bg-ui-surface-subtle border-t border-ui-border px-4 py-2 text-[11px] font-bold tracking-widest uppercase text-status-warning-fg">
              {summary.pendingSubjects} subject
              {summary.pendingSubjects === 1 ? "" : "s"} not yet recorded
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
