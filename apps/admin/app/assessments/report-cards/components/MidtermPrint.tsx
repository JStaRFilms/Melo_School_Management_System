"use client";

import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import { ReportCardSignatures, type ReportCardSheetData } from "@school/shared";
import { workspacePrimaryClass } from "@school/ui";
import { ReportResults } from "./ReportResults";

export function MidtermPrint({ reports, draftNotices }: { reports: ReportCardSheetData[]; draftNotices?: Record<string, string[]> }) {
  return <div data-midterm-print className="space-y-4 print:space-y-0">
    <style>{`@media print {
      body:has([data-midterm-print]) .rc-no-print { display: none !important; }
      body:has([data-midterm-print]) :is(.workspace-print-root, .workspace-print-pane, .workspace-print-scroll, .workspace-print-content) {
        display: block !important; height: auto !important; min-height: 0 !important;
        overflow: visible !important; margin: 0 !important; padding: 0 !important;
        border: 0 !important; background: white !important; color: black !important;
      }
    }`}</style>
    <button type="button" className={`${workspacePrimaryClass} rc-no-print print:hidden`} onClick={() => window.print()}>Print {reports.length === 1 ? "report" : "reports"}</button>
    {reports.map(report => <article key={report.student._id} className="space-y-3 rounded-xl border border-ui-border bg-ui-surface p-4 text-ui-fg print:break-after-page print:border-0 print:bg-white print:p-0 print:text-black print:[&_*]:!border-black print:[&_*]:!bg-white print:[&_*]:!text-black print:last:break-after-auto">
      <header className="space-y-1">
        <p className="font-bold">{report.schoolName}</p>
        <h1 className="text-xl font-bold">{report.reportTitle ?? "Midterm / CA Progress Report"}</h1>
        <p className="text-sm font-semibold">Excludes final exam</p>
        {report.reportSubtitle && <p>{report.reportSubtitle}</p>}
        <p>{report.student.displayName || report.student.name} · {report.student.admissionNumber}</p>
        <p className="text-sm">{report.className} · {report.termName} · {report.sessionName}</p>
        {!report.certifiedAt && <p className="font-bold">Draft — not certified{draftNotices?.[report.student._id]?.length ? `: ${draftNotices[report.student._id].join("; ")}` : ""}</p>}
      </header>
      <ReportResults reportCard={report} expanded onToggle={() => {}} />
      {report.classTeacherComment && <p><strong>Class teacher:</strong> {report.classTeacherComment}</p>}
      <p className="break-words"><strong>{report.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE}:</strong> {report.headTeacherComment || "—"}</p>
      <ReportCardSignatures report={report} />
    </article>)}
  </div>;
}
