import { useState, type ReactNode } from "react";
import Link from "next/link";
import { FileText, Printer } from "lucide-react";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import { ReportCardSignatures, type ReportCardSheetData } from "@school/shared";
import type { Id } from "@school/convex/_generated/dataModel";
import type { ReportCardCertificationState } from "../../../../../../packages/convex/functions/academic/reportCardCertificationState";
import { StatusBadge, workspaceControlClass, workspaceIdentityLinkClass } from "@school/ui";
import { ReportResults } from "./ReportResults";
import { ReportCardAdminPanel } from "./ReportCardAdminPanel";
import { CertifyReportCard } from "./CertifyReportCard";
import { StudentQuickDrawer } from "../../../admin/records/StudentQuickDrawer";

const panel = "min-w-0 space-y-2 rounded-[14px] border border-ui-border bg-ui-surface p-3.5";
const heading = "text-base font-extrabold leading-tight tracking-tight";

export function LearnerReportReview({ reportCard, issuedReport = reportCard, schoolId, branchName, sessionId, termId, extrasHref, canEnterScores, canManageGrading, canAdjustScores,
  certificationState, previewMode = "issued", onPreviewModeChange,
  showCaBreakdown, onToggleCaBreakdown, previewAction, onPrintClass, onNextStudent, reportHref }: {
  reportCard: ReportCardSheetData; issuedReport?: ReportCardSheetData; schoolId: Id<"schools">; branchName: string; sessionId: string; termId: string;
  extrasHref?: string; canEnterScores: boolean; canManageGrading: boolean; canAdjustScores: boolean;
  certificationState?: ReportCardCertificationState | null; previewMode?: "issued" | "live"; onPreviewModeChange?: (mode: "issued" | "live") => void;
  showCaBreakdown: boolean; onToggleCaBreakdown: () => void; previewAction: ReactNode;
  onPrintClass?: () => void; onNextStudent?: () => void; reportHref: string;
}) {
  const { student } = reportCard;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const midterm = reportCard.excludesFinalExam === true;
  const isCertified = Boolean(issuedReport.certifiedAt || certificationState?.issued);
  const canEditComments =
    canEnterScores &&
    (!isCertified || Boolean(certificationState?.canSaveDraftComments && certificationState.livePreview));
  const editorProps = { schoolId, studentId: student._id, sessionId, termId, reportCard: issuedReport, certificationState, previewMode, onPreviewModeChange };
  return <div className="space-y-3 pb-3.5">
    <header className="flex flex-wrap items-end justify-between gap-2 pt-1">
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-ui-fg-muted sm:text-xs">{[branchName || reportCard.schoolName, reportCard.className, reportCard.termName, reportCard.sessionName].filter(Boolean).join(" · ")}</p>
        {midterm && <div className="text-sm font-bold">{reportCard.reportTitle ?? "Midterm / CA Progress Report"} · Excludes final exam{reportCard.reportSubtitle && <p className="font-normal text-ui-fg-muted">{reportCard.reportSubtitle}</p>}</div>}
        <h1 className="mt-0.5 break-words text-[26px] font-extrabold leading-tight tracking-[-.045em] sm:text-[34px]">
          <button type="button" aria-haspopup="dialog" className={`${workspaceIdentityLinkClass} min-h-11 text-left`}
            onClick={event => { event.currentTarget.focus(); setDrawerOpen(true); }}>{student.displayName || student.name}</button>
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="font-[family-name:var(--melo-font-mono)] text-xs font-semibold text-ui-fg-muted">{student.admissionNumber}</span>
          <StatusBadge label={previewMode === "live" ? "Updated draft" : isCertified ? "Certified" : "Not certified"} tone={previewMode === "live" ? "warning" : isCertified ? "success" : "neutral"} borderStyle={previewMode === "live" ? "dashed" : "solid"} className="!rounded-md !px-1.5 !py-0 !text-[11px]" />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {onPrintClass && <button type="button" className={workspaceControlClass} onClick={onPrintClass}><Printer aria-hidden="true" size={14} />Print class batch</button>}
        {previewAction}
      </div>
    </header>
    {drawerOpen && <StudentQuickDrawer context="reports" contextClassName={reportCard.className} schoolId={schoolId} studentId={student._id as Id<"students">}
      initialPeriod={{ sessionId, termId, classId: reportCard.classId }} onClose={() => setDrawerOpen(false)}
      report={{ href: reportHref, releaseKind: midterm ? "midterm_ca" : undefined, onOpen: () => setDrawerOpen(false) }} />}
    {reportCard.scoringPolicyWarning && <p role="status" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">{reportCard.scoringPolicyWarning}</p>}
    <div className="grid items-start gap-3 min-[1080px]:grid-cols-[minmax(0,1.9fr)_minmax(250px,1fr)]">
      <div className="order-2 min-w-0 min-[1080px]:order-none">
        <ReportResults reportCard={reportCard} expanded={showCaBreakdown} onToggle={onToggleCaBreakdown} />
        <ReportCardSignatures report={reportCard} />
      </div>
      <div className="contents min-[1080px]:block min-[1080px]:space-y-3">
        <section className={`${panel} order-1`} aria-label="Comments">
          <h2 className={heading}>Comments</h2>
          <dl className="divide-y divide-ui-border text-sm leading-relaxed">
            {([
              ["class-teacher", "Class teacher", reportCard.classTeacherComment, reportCard.classTeacherName],
              ["authority", reportCard.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE, reportCard.headTeacherComment, reportCard.headTeacherName],
            ] as const).map(([key, role, comment, name]) => <div key={key} className="py-2 first:pt-0 last:pb-0">
              <dt className="text-[11px] font-bold text-ui-fg-muted">{role}{name && <> · {name}</>}</dt>
              <dd className="whitespace-pre-wrap break-words">{comment || "No comment recorded."}</dd>
            </div>)}
          </dl>
          {canEditComments && <details>
            <summary className="min-h-11 cursor-pointer py-3 text-xs font-extrabold text-ui-accent-fg">Edit comments</summary>
            <ReportCardAdminPanel {...editorProps} canEditComments canManageGrading={false} />
          </details>}
        </section>
        <div className="order-3 min-w-0 space-y-3">
          <ReportDetails reportCard={reportCard} />
          <CertifyReportCard key={student._id} schoolId={schoolId} sessionId={sessionId} termId={termId} reportCard={issuedReport}
            branchName={branchName} onNextStudent={onNextStudent}
            canEnterScores={canEnterScores} canManageGrading={canManageGrading} canAdjustScores={canAdjustScores}
            certificationState={certificationState} previewMode={previewMode} onPreviewModeChange={onPreviewModeChange} />
          {canAdjustScores && reportCard.results.some(row => row.calculationMode === "cumulative_annual" && row.isCumulativeComplete === false) && <div className="flex flex-wrap gap-2">
            <Link className={workspaceControlClass} href={`/assessments/report-cards/backfill?${new URLSearchParams({ sessionId, classId: reportCard.classId })}`}>Historical backfill</Link>
            <Link className={workspaceControlClass} href={`/assessments/report-cards/manual-adjustments?${new URLSearchParams({ sessionId, termId, classId: reportCard.classId, studentId: student._id })}`}>Manual adjustments</Link>
          </div>}
          {((extrasHref && canEnterScores && !isCertified) || canManageGrading) && <details className="rounded-[14px] border border-ui-border bg-ui-surface px-3.5">
            <summary className="min-h-11 cursor-pointer py-3 text-xs font-extrabold text-ui-accent-fg">Report settings</summary>
            <div className="space-y-3 pb-3.5">
              {extrasHref && canEnterScores && !isCertified && <Link href={extrasHref} className={workspaceControlClass}><FileText aria-hidden="true" size={14} />Edit report extras</Link>}
              {canManageGrading && <ReportCardAdminPanel {...editorProps} canEditComments={false} canManageGrading />}
            </div>
          </details>}
        </div>
      </div>
    </div>
  </div>;
}

function ReportDetails({ reportCard }: { reportCard: ReportCardSheetData }) {
  const { student } = reportCard;
  const sections = reportCard.extras?.flatMap(bundle => bundle.sections.map(section => ({ ...section, key: `${bundle.bundleId}:${section.sectionId}` }))) ?? [];
  const nextTerm = student.nextTermBegins ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(student.nextTermBegins) : null;
  const isAttendance = (label: string) => /^(attendance|days? (present|absent|open(?:ed)?)|times? (present|absent|school open(?:ed)?)|school days|punctuality)\b/i.test(label.trim());
  const attendance = sections.flatMap(section => section.items.filter(item => isAttendance(item.label) && item.printValue));
  const detailGroups = sections.map(section => ({ ...section, items: section.items.filter(item => !attendance.includes(item)) })).filter(section => section.items.length);
  return <section className={panel} aria-label="Attendance and report details">
    <h2 className={heading}>Attendance and report details</h2>
    {(nextTerm || attendance.length > 0) && <dl className="space-y-1.5 text-xs">
      {attendance.map(item => <DetailRow key={item.fieldId} label={item.label} value={item.printValue} />)}
      {nextTerm && <DetailRow label="Next term begins" value={nextTerm} />}
    </dl>}
    {detailGroups.length > 0 && <details className={nextTerm || attendance.length ? "border-t border-ui-border" : ""}>
      <summary className="min-h-11 cursor-pointer py-3 text-xs font-extrabold text-ui-accent-fg">Other report details</summary>
      <div className="space-y-3">{detailGroups.map(section => <div key={section.key}>
        {section.sectionLabel && <h3 className="mb-1 text-[11px] font-extrabold text-ui-fg-muted">{section.sectionLabel}</h3>}
        <dl className="space-y-1.5 text-xs">{section.items.map(item => <DetailRow key={item.fieldId} label={item.label} value={item.printValue} />)}</dl>
      </div>)}</div>
    </details>}
    {!nextTerm && !attendance.length && !detailGroups.length && <p className="text-xs text-ui-fg-muted">No attendance or other report details recorded.</p>}
  </section>;
}

function DetailRow({ label, value }: { label: string; value: string | null }) {
  return <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-start gap-2">
    <dt className="break-words text-ui-fg-muted">{label}</dt>
    <dd className="max-w-[15ch] whitespace-pre-wrap break-words text-right font-extrabold tabular-nums">{value || "–"}</dd>
  </div>;
}
