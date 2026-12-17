"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import { ReportCardSignatures, type ReportCardSheetData } from "@school/shared";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { formatScore } from "./format";

export function ReleasedTermReports({ studentId, sessionId, termId, preferredKind, renderFullTerm, empty }: {
  studentId: Id<"students">;
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
  preferredKind: ReportReleaseKind;
  renderFullTerm: (report: ReportCardSheetData) => ReactNode;
  empty: ReactNode;
}) {
  const reports = useQuery(api.functions.portalResultViews.getReleasedTermReportCards, { studentId, sessionId, termId });
  const [picked, setPicked] = useState<ReportReleaseKind>(preferredKind);
  if (!reports) return <p role="status" className="text-sm text-ui-fg-muted">Loading released reports…</p>;
  const midtermCa = reports.midtermCa?.student._id === studentId ? reports.midtermCa : null;
  const fullTerm = reports.fullTerm?.student._id === studentId ? reports.fullTerm : null;
  if (!midtermCa && !fullTerm) return empty;
  const showMidterm = Boolean(midtermCa && (!fullTerm || picked === "midterm_ca"));
  return <div className="space-y-4">
    {midtermCa && fullTerm && <div role="group" aria-label="Released reports for this term" className="rc-no-print flex flex-wrap gap-2 print:hidden">
      <button type="button" className={showMidterm ? workspacePrimaryClass : workspaceControlClass} aria-pressed={showMidterm} onClick={() => setPicked("midterm_ca")}>Midterm / CA Progress Report</button>
      <button type="button" className={!showMidterm ? workspacePrimaryClass : workspaceControlClass} aria-pressed={!showMidterm} onClick={() => setPicked("full_term")}>Full-Term Report Card</button>
    </div>}
    {showMidterm && midtermCa ? <MidtermReport report={midtermCa} /> : fullTerm && <>
      <h2 className="rc-no-print text-lg font-bold print:hidden">Full-Term Report Card</h2>
      {renderFullTerm(fullTerm)}
    </>}
  </div>;
}

function MidtermReport({ report }: { report: ReportCardSheetData }) {
  const scaled = report.midtermGradingMode === "scaled_100";
  const slots = report.includedCaSlots ?? [];
  return <>
    {report.scoringPolicyWarning && <p role="status" className="rc-no-print rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg print:hidden">{report.scoringPolicyWarning}</p>}
    <button type="button" className={`${workspacePrimaryClass} rc-no-print print:hidden`} onClick={() => window.print()}>Print midterm report</button>
    <style>{`@media print {
      body:has([data-midterm-print]) .rc-no-print { display: none !important; }
      body:has([data-midterm-print]) :is(.workspace-print-root, .workspace-print-pane, .workspace-print-scroll, .workspace-print-content) {
        display: block !important; height: auto !important; min-height: 0 !important;
        overflow: visible !important; margin: 0 !important; padding: 0 !important;
        border: 0 !important; background: white !important; color: black !important;
      }
    }`}</style>
    <article data-midterm-print className="space-y-4 rounded-xl border border-ui-border bg-ui-surface p-4 text-ui-fg sm:p-6 print:border-0 print:bg-white print:p-0 print:text-black print:[&_*]:!border-black print:[&_*]:!bg-white print:[&_*]:!text-black">
      <header className="space-y-1">
        <p className="text-sm font-bold">{report.schoolName}</p>
        <h2 className="text-xl font-bold">{report.reportTitle ?? "Midterm / CA Progress Report"}</h2>
        {report.excludesFinalExam && <p className="text-sm font-semibold">Excludes final exam</p>}
        {report.reportSubtitle && <p>{report.reportSubtitle}</p>}
        <p>{report.student.displayName || report.student.name} · {report.student.admissionNumber}</p>
        <p className="text-sm text-ui-fg-muted">{report.className} · {report.termName} · {report.sessionName}</p>
      </header>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full text-sm">
          <thead className="border-y border-ui-border bg-ui-surface-subtle text-ui-fg-muted"><tr>
            <th scope="col" className="p-2 text-left">Subject</th>
            {slots.map(slot => <th scope="col" className="p-2 text-right" key={slot}>{slot.toUpperCase()}</th>)}
            <th scope="col" className="p-2 text-right">CA total</th>
            {scaled && <><th scope="col" className="p-2 text-right">Percentage</th><th scope="col" className="p-2 text-right">Grade</th></>}
          </tr></thead>
          <tbody>{report.results.map(row => <tr key={row.subjectId} className="border-b border-ui-border print:break-inside-avoid">
            <th scope="row" className="p-2 text-left">{row.subjectName}</th>
            {slots.map(slot => <td key={slot} className="p-2 text-right tabular-nums">{row[slot] == null ? "—" : formatScore(row[slot])}</td>)}
            <td className="whitespace-nowrap p-2 text-right tabular-nums">{!row.isRecorded || row.caEarned == null || row.caMax == null ? "—" : `${formatScore(row.caEarned)} / ${formatScore(row.caMax)}`}</td>
            {scaled && <><td className="p-2 text-right tabular-nums">{row.scaledPercentage == null ? "—" : `${formatScore(row.scaledPercentage)}%`}</td><td className="p-2 text-right">{row.gradeLetter || "—"}</td></>}
          </tr>)}</tbody>
        </table>
      </div>
      {report.classTeacherComment && <p><strong>Class teacher:</strong> {report.classTeacherComment}</p>}
      <p className="break-words"><strong>{report.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE}:</strong> {report.headTeacherComment || "—"}</p>
      <ReportCardSignatures report={report} />
    </article>
  </>;
}
