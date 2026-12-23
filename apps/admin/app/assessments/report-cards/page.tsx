"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import {
  ReportCardBatchNavigator,
  ReportCardBatchPreflight,
  buildReportCardExtrasHref,
  evaluateReportCardReadiness,
  type ReportCardBatchStudent,
  type ReportCardSheetData,
} from "@school/shared";
const ReportCardPdfPrintView = dynamic(
  () =>
    import("@school/shared/components/ReportCardPdfPrintView").then(
      (mod) => mod.ReportCardPdfPrintView,
    ),
  {
    ssr: false,
    loading: () => (
      <p role="status" className="p-3 text-sm text-ui-fg-muted">
        Preparing printable report view…
      </p>
    ),
  },
);
import { ArrowLeft } from "lucide-react";
import { workspaceContentClass, workspaceControlClass } from "@school/ui";
import { LearnerReportReview } from "./components/LearnerReportReview";
import { ClassWorkspaceContext, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { ReportTypeSelect, useReportType } from "./components/ReportTypeSelect";
import { MidtermPrint } from "./components/MidtermPrint";
import { ReportCardLauncher } from "./components/ReportCardLauncher";
import { formatChangedArea } from "./components/certificationLabels";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { useAdminFeatures } from "@/AdminWorkspaceFrame";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import type { ReportCardCertificationState } from "../../../../../packages/convex/functions/academic/reportCardCertificationState";
import { NarrativeReview } from "./components/NarrativeReview";
import { NarrativeClassPrint } from "./components/NarrativeClassPrint";
import "./report-review.css";

export default function AdminReportCardPage() {
  return (
    <Suspense fallback={<ReportCardPageFallback message="Loading report card..." />}>
      <SelectedBranchReportCardPage />
    </Suspense>
  );
}

function SelectedBranchReportCardPage() {
  const { workspaceAccess } = useAuth();
  const features = useAdminFeatures();
  const { activeBranchId: schoolId } = useActiveBranch();
  const [branch, setBranch] = useState<{ schoolId: Id<"schools"> | null; switched: boolean }>({ schoolId: null, switched: false });
  // Remount on a branch change, even if workspace access briefly enters loading.
  if (schoolId && branch.schoolId !== schoolId)
    setBranch({ schoolId, switched: branch.schoolId !== null || branch.switched });
  return schoolId
    ? <AdminReportCardPageContent key={schoolId} schoolId={schoolId} resetTuple={branch.switched}
        branchName={workspaceAccess?.state === "ready" ? workspaceAccess.branch.name : ""}
        canEnterScores={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities?.includes("academic.assessments.enter")}
        canManageGrading={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities?.includes("academic.grading_bands.manage")}
        canAdjustScores={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities?.includes("academic.assessments.adjust")}
        canCertify={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities?.includes("academic.report_cards.publish_final") && features?.bulkCertification === true} />
    : <ReportCardPageFallback message="Loading report card workspace..." />;
}

function AdminReportCardPageContent({ schoolId, resetTuple, branchName, canEnterScores = false, canManageGrading = false, canAdjustScores = false, canCertify }:  {
  schoolId: Id<"schools">; resetTuple: boolean; branchName: string;
  canEnterScores?: boolean; canManageGrading?: boolean; canAdjustScores?: boolean; canCertify?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { releaseKind } = useReportType();
  const studentId = searchParams.get("studentId");
  const sessionId = searchParams.get("sessionId");
  const termId = searchParams.get("termId");
  const classIdParam = searchParams.get("classId");
  const isPrintClassMode = searchParams.get("printClass") === "1";
  const isPrintable = searchParams.get("view") === "print";
  const searchParamsString = searchParams.toString();
  const [clearingTuple, setClearingTuple] = useState(resetTuple);
  const linkedSchoolId = searchParams.get("schoolId");
  const wrongBranch = linkedSchoolId !== null && linkedSchoolId !== schoolId;
  useEffect(() => {
    if (!clearingTuple || wrongBranch) return;
    const clean = new URLSearchParams(searchParamsString);
    for (const key of ["schoolId", "studentId", "sessionId", "termId", "classId", "printClass", "view", "preview", "returnTo"])
      clean.delete(key);
    if (clean.toString() !== searchParamsString)
      router.replace(`/assessments/report-cards${clean.size ? `?${clean}` : ""}`);
    else setClearingTuple(false);
  }, [clearingTuple, router, searchParamsString, wrongBranch]);

  const [showCaBreakdown, setShowCaBreakdown] = useState(false);
  const previewFocus = useRef<HTMLButtonElement>(null);
  const focusAfterToggle = useRef(false);
  const initialPreviewParam = searchParams.get("preview") === "live" ? "live" : "issued";
  const [previewOverride, setPreviewOverride] = useState<{ context: string; mode: "issued" | "live" } | null>(null);
  useLayoutEffect(() => {
    if (!focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    previewFocus.current?.focus();
  }, [isPrintable]);

  const inferred = useQuery("functions/academic/narrativeReports:getStaffPeriodReportMode" as never,
    !clearingTuple && !wrongBranch && !classIdParam && studentId && sessionId && termId
      ? { schoolId, studentId, sessionId, termId } as never : "skip") as { classId: string; mode: "graded" | "narrative" } | null | undefined;
  const selectedClassId = classIdParam ?? inferred?.classId ?? null;
  const explicitMode = useQuery("functions/academic/narrativeReports:getClassMode" as never,
    !clearingTuple && !wrongBranch && (studentId || isPrintClassMode) && classIdParam && sessionId ? { schoolId, classId: classIdParam, sessionId } as never : "skip") as "graded" | "narrative" | undefined;
  const mode = classIdParam ? explicitMode : inferred?.mode;
  const queriedReport = useQuery(
    "functions/academic/reportCards:getStudentReportCard" as never,
    !isPrintClassMode && !clearingTuple && !wrongBranch && studentId && sessionId && termId && selectedClassId && mode === "graded"
      ? ({
          schoolId,
          studentId,
          sessionId,
          termId,
          classId: selectedClassId,
          releaseKind,
        } as never)
      : ("skip" as never)
  ) as ReportCardSheetData | undefined | null;
  const reportCard = queriedReport === null ? null : queriedReport?.student._id === studentId ? queriedReport : undefined;
  const rawCertificationState = useQuery(
    "functions/academic/reportCards:getStudentReportCardCertificationState" as never,
    !isPrintClassMode && !clearingTuple && !wrongBranch && studentId && sessionId && termId && selectedClassId && mode === "graded"
      ? ({
          schoolId,
          studentId,
          sessionId,
          termId,
          classId: selectedClassId,
          releaseKind,
        } as never)
      : ("skip" as never)
  ) as unknown;
  const certificationState: ReportCardCertificationState | null =
    rawCertificationState &&
    typeof rawCertificationState === "object" &&
    "drift" in rawCertificationState
      ? (rawCertificationState as ReportCardCertificationState)
      : null;
  const resolvedClassId = selectedClassId;

  const batchStudents = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    !isPrintClassMode && !clearingTuple && !wrongBranch && mode === "graded" && sessionId && termId && resolvedClassId
      ? ({ schoolId, classId: resolvedClassId, sessionId, termId } as never)
      : ("skip" as never)
  ) as ReportCardBatchStudent[] | undefined;

  const activeBatchIndex = batchStudents?.findIndex(student => student.studentId === studentId) ?? -1;
  const nextBatchStudent = activeBatchIndex >= 0 ? batchStudents?.[activeBatchIndex + 1] : undefined;

  const classReportCards = useQuery(
    "functions/academic/reportCards:getClassReportCards" as never,
    !clearingTuple && !wrongBranch && isPrintClassMode && mode === "graded" && sessionId && termId && resolvedClassId
      ? ({ schoolId, classId: resolvedClassId, sessionId, termId, releaseKind } as never)
      : ("skip" as never)
  ) as ReportCardSheetData[] | undefined;

  const batchContext = `${sessionId}:${termId}:${resolvedClassId}:${studentId}:${releaseKind}`;
  const hasLiveDriftPreview = Boolean(
    certificationState?.issued &&
      certificationState.drift === "outdated" &&
      certificationState.livePreview,
  );
  const requestedPreviewMode: "issued" | "live" =
    previewOverride?.context === batchContext
      ? previewOverride.mode
      : initialPreviewParam;
  const activePreviewMode: "issued" | "live" =
    hasLiveDriftPreview && requestedPreviewMode === "live" ? "live" : "issued";
  const displayedReportCard =
    activePreviewMode === "live" && certificationState?.livePreview
      ? certificationState.livePreview
      : reportCard;
  const singleReport = useMemo(() => (reportCard ? [reportCard] : []), [reportCard]);

  const handleSelectStudent = (nextStudentId: string) => {
    const params = new URLSearchParams(searchParamsString);
    params.set("studentId", nextStudentId);
    // Explicitly retain the resolved class for links that originally omitted classId.
    if (resolvedClassId) params.set("classId", resolvedClassId);
    params.delete("printClass");
    params.delete("preview");
    router.replace(`${pathname}?${params}`, { scroll: false });
    if (typeof document !== "undefined") document.querySelector(".workspace-print-scroll")?.scrollTo?.(0, 0);
  };

  const handlePrintFullClass = () => {
    const params = new URLSearchParams(searchParamsString);
    params.set("printClass", "1");
    router.replace(`${pathname}?${params.toString()}`);
  };

  const exitFullClassPrint = useCallback(() => {
    const params = new URLSearchParams(searchParamsString);
    params.delete("printClass");
    const nextQuery = params.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname);
  }, [pathname, router, searchParamsString]);

  const handlePreviewModeChange = (nextMode: "issued" | "live") => {
    if (nextMode === "live" && isPrintable) {
      const params = new URLSearchParams(searchParamsString);
      params.delete("view");
      router.replace(`${pathname}?${params}`, { scroll: false });
    }
    setPreviewOverride({ context: batchContext, mode: nextMode });
    if (nextMode === "live") document.querySelector(".workspace-print-scroll")?.scrollTo?.(0, 0);
  };

  if (wrongBranch) return <div className={workspaceContentClass}><UnavailableClassSelection href={pathname} /></div>;

  if (clearingTuple) return <ReportCardPageFallback message="Loading report card workspace..." />;

  // Narrative class printing uses issued snapshots, not a graded roster.
  if (isPrintClassMode && classIdParam && sessionId && termId) {
    if (mode === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
    if (mode === "narrative") return <NarrativeClassPrint schoolId={schoolId} key={`${schoolId}-${classIdParam}-${sessionId}-${termId}`} classId={classIdParam} sessionId={sessionId} termId={termId} onExit={exitFullClassPrint} />;
  }

  if (!studentId || !sessionId || !termId) {
    return <ReportCardLauncher schoolId={schoolId} branchName={branchName} canCertify={canCertify} />;
  }

  if (!classIdParam && inferred === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (!selectedClassId) return <div className={`${workspaceContentClass} text-sm text-ui-fg-muted`}>No verified class was found for this period. <Link href="/assessments/report-cards" className={`${workspaceControlClass} justify-self-start`}>Choose a class</Link></div>;
  if (mode === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (mode === "narrative") return <NarrativeReview schoolId={schoolId} key={`${schoolId}-${studentId}-${sessionId}-${termId}-${selectedClassId}`} studentId={studentId} sessionId={sessionId} termId={termId} classId={selectedClassId} />;

  if (isPrintClassMode) {
    if (classReportCards === undefined) return <ReportCardPageFallback message="Preparing full class batch print..." />;
    if (!classReportCards.length) return (
      <div className={`${workspaceContentClass} text-ui-fg-muted`}>
        <p>No students available to print for this class and term.</p>
        <button type="button" onClick={exitFullClassPrint} className={`${workspaceControlClass} justify-self-start`}>Back</button>
      </div>
    );
    return (
      <ReportCardBatchPreflight
        key={JSON.stringify([sessionId, termId, resolvedClassId])}
        reportCards={classReportCards}
        className={classReportCards[0].className}
        backfillHref={`/assessments/report-cards/backfill?sessionId=${sessionId}&classId=${resolvedClassId}`}
        onOpenStudent={handleSelectStudent}
        onBack={exitFullClassPrint}
      >
        {({ selectedReportCards, draftNoticesByStudentId }) => releaseKind === "midterm_ca" ? (
          <MidtermPrint reports={selectedReportCards} draftNotices={draftNoticesByStudentId} />
        ) : (
          <ReportCardPdfPrintView
            sessionKey={JSON.stringify([schoolId, sessionId, termId, resolvedClassId])}
            reportCards={selectedReportCards}
            draftNoticesByStudentId={draftNoticesByStudentId}
            mode="batch"
            allowLayoutControls
          />
        )}
      </ReportCardBatchPreflight>
    );
  }

  const extrasHref = buildReportCardExtrasHref({ studentId, sessionId, termId, classId: resolvedClassId });
  const branchExtrasHref = extrasHref ? `${extrasHref}&schoolId=${encodeURIComponent(schoolId)}` : undefined;
  const reviewParams = new URLSearchParams(searchParamsString);
  for (const [key, value] of Object.entries({ schoolId, studentId, classId: resolvedClassId ?? selectedClassId, sessionId, termId, releaseKind })) reviewParams.set(key, value);
  reviewParams.delete("view");
  const baseReturnTo = searchParams.get("returnTo");
  const fallbackBackHref = `/assessments/report-cards?${new URLSearchParams({ schoolId, sessionId, termId, classId: selectedClassId, releaseKind })}`;
  const backHref =
    baseReturnTo?.startsWith("/") &&
    !baseReturnTo.startsWith("//") &&
    !baseReturnTo.includes("\\")
      ? baseReturnTo
      : fallbackBackHref;

  const blocked = Boolean(
    activePreviewMode === "live" ||
      (displayedReportCard && evaluateReportCardReadiness(displayedReportCard).isCumulativeBlocked),
  );
  const togglePreview = () => {
    focusAfterToggle.current = true;
    const params = new URLSearchParams(searchParamsString);
    if (isPrintable) params.delete("view"); else params.set("view", "print");
    router.replace(`${pathname}?${params}`, { scroll: false });
    document.querySelector(".workspace-print-scroll")?.scrollTo?.(0, 0);
  };

  return <div data-full-screen-report className={`${workspaceContentClass} min-[721px]:pt-0`}>
    <header className="rc-no-print sticky top-0 z-30 grid grid-cols-[auto_1fr] items-center gap-2 border-b border-ui-border bg-ui-bg pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] min-[1050px]:grid-cols-[1fr_auto_1fr]">
      {isPrintable ? <h1 className="text-sm font-extrabold">Printable preview</h1>
        : <Link href={backHref} className={`${workspaceControlClass} justify-self-start whitespace-nowrap`}>
          <ArrowLeft aria-hidden="true" size={15} />Back to roster
        </Link>}
      <p className="hidden text-center text-xs font-bold text-ui-fg-muted min-[1050px]:block">
        {isPrintable ? reportCard?.student.displayName || reportCard?.student.name : `Report review${reportCard?.className ? ` · ${reportCard.className}` : ""}`}
      </p>
      <div className="col-span-2 row-start-2 min-w-0 min-[670px]:col-span-1 min-[670px]:row-auto min-[670px]:justify-self-end">
        <ReportCardBatchNavigator compact students={batchStudents ?? []} activeStudentId={studentId}
          className={reportCard?.className ?? ""} sessionName={reportCard?.sessionName ?? ""} termName={reportCard?.termName ?? ""}
          isLoading={batchStudents === undefined} onSelectStudent={handleSelectStudent}
          trailingAction={isPrintable && <button ref={previewFocus} type="button" onClick={togglePreview} className={`${workspaceControlClass} whitespace-nowrap`}>Back to review</button>} />
      </div>
    </header>
    {!isPrintable && <ReportTypeSelect />}
    {!isPrintable && reportCard && <ClassWorkspaceContext selection={{ schoolId, classId: selectedClassId, sessionId, termId }}
      className={reportCard.className} termName={reportCard.termName} sessionName={reportCard.sessionName} />}
    {reportCard === undefined ? <p role="status" className="rc-no-print p-3 text-sm text-ui-fg-muted">Loading student report card…</p>
      : reportCard === null ? <div className="rc-no-print rounded-lg border border-ui-border bg-ui-surface p-4 text-sm">
        <h1 className="font-extrabold">Report card not found</h1>
        <p className="text-ui-fg-muted">No report card or enrollment record was found for this student and term.</p>
        {canAdjustScores && <Link className={`${workspaceControlClass} mt-2`} href={`/assessments/report-cards/backfill?sessionId=${sessionId}&classId=${resolvedClassId}`}>Open historical backfill</Link>}
      </div>
      : <>
        {hasLiveDriftPreview && certificationState?.issued && (
          <div
            role="status"
            className="rc-no-print flex flex-col gap-3 rounded-[14px] border border-status-warning-border bg-status-warning-bg p-3.5 text-sm text-status-warning-fg sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-1.5 min-w-0">
              <p className="font-bold">
                {activePreviewMode === "live"
                  ? "Previewing live draft changes (not yet certified)"
                  : `Live records changed after Rev. ${certificationState.issued.revision} was certified`}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {certificationState.changedAreas.map((area) => (
                  <span
                    key={area}
                    className="rounded-md border border-status-warning-border bg-ui-surface px-2 py-0.5 text-[11px] font-semibold text-ui-fg"
                  >
                    {formatChangedArea(area)}
                  </span>
                ))}
              </div>
            </div>
            <div className="inline-flex shrink-0 gap-1 rounded-xl border border-ui-border bg-ui-surface p-1 self-start sm:self-center">
              <button
                type="button"
                onClick={() => handlePreviewModeChange("issued")}
                className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  activePreviewMode === "issued"
                    ? "bg-ui-accent text-ui-accent-contrast"
                    : "text-ui-fg-muted hover:bg-ui-surface-subtle"
                }`}
              >
                Certified (Rev. {certificationState.issued.revision})
              </button>
              <button
                type="button"
                onClick={() => handlePreviewModeChange("live")}
                className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  activePreviewMode === "live"
                    ? "bg-status-warning-fg text-ui-surface"
                    : "text-ui-fg-muted hover:bg-ui-surface-subtle"
                }`}
              >
                Live preview
              </button>
            </div>
          </div>
        )}
        <div hidden={isPrintable} className="rc-no-print min-w-0">
          <LearnerReportReview key={batchContext} reportCard={displayedReportCard ?? reportCard} issuedReport={reportCard} schoolId={schoolId} branchName={branchName}
            reportHref={`${pathname}?${reviewParams}`}
            sessionId={sessionId} termId={termId} extrasHref={branchExtrasHref} canEnterScores={canEnterScores} canManageGrading={canManageGrading} canAdjustScores={canAdjustScores}
            certificationState={certificationState} previewMode={activePreviewMode} onPreviewModeChange={handlePreviewModeChange}
            showCaBreakdown={showCaBreakdown} onToggleCaBreakdown={() => setShowCaBreakdown(value => !value)}
            previewAction={<button ref={!isPrintable ? previewFocus : undefined} type="button" className={workspaceControlClass} onClick={togglePreview}>Printable preview</button>}
            onPrintClass={batchStudents?.length ? handlePrintFullClass : undefined}
            onNextStudent={nextBatchStudent ? () => handleSelectStudent(nextBatchStudent.studentId) : undefined} />
        </div>
        {isPrintable && <div className="min-w-0 space-y-3">
          {reportCard.scoringPolicyWarning && activePreviewMode === "issued" && <p className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">{reportCard.scoringPolicyWarning}</p>}
          {blocked ? <p role="status" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">{activePreviewMode === "live" ? "Switch to the certified copy to print. The updated draft hasn’t been certified." : "Printing is blocked until missing prior-term scores are entered and annual averages are complete."}</p>
            : releaseKind === "midterm_ca" ? <MidtermPrint reports={singleReport} />
            : <ReportCardPdfPrintView key={batchContext} reportCards={singleReport} mode="single" allowLayoutControls />}
        </div>}
      </>}
  </div>;
}

function ReportCardPageFallback({ message }: { message: string }) {
  return (
    <p role="status" className={`${workspaceContentClass} text-sm text-ui-fg-muted`}>{message}</p>
  );
}
