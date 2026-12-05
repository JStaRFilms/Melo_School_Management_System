"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import {
  ReportCardBatchNavigator,
  ReportCardBatchPrintStackV2,
  ReportCardPdfPrintView,
  ReportScoringPrintWarning,
  buildReportCardExtrasHref,
  type ReportCardBatchStudent,
  type ReportCardSheetData,
} from "@school/shared";
import { ArrowLeft } from "lucide-react";
import { workspaceContentClass, workspaceControlClass } from "@school/ui";
import { LearnerReportReview } from "./components/LearnerReportReview";
import "./report-review.css";
import { ReportCardLauncher } from "./components/ReportCardLauncher";
import { useAuth } from "@/AuthProvider";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { NarrativeReview } from "./components/NarrativeReview";
import { NarrativeClassPrint } from "./components/NarrativeClassPrint";

export default function AdminReportCardPage() {
  return (
    <Suspense fallback={<ReportCardPageFallback message="Loading report card..." />}>
      <SelectedBranchReportCardPage />
    </Suspense>
  );
}

function hasIncompleteCumulativeResults(reportCard: ReportCardSheetData) {
  return (
    reportCard.resultCalculationMode === "cumulative_annual" &&
    reportCard.results.some(
      (result) =>
        result.calculationMode === "cumulative_annual" &&
        result.isCumulativeComplete === false
    )
  );
}

function SelectedBranchReportCardPage() {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready"
    ? workspaceAccess.branch.schoolId as Id<"schools"> : null;
  const [branch, setBranch] = useState<{ schoolId: Id<"schools"> | null; switched: boolean }>({ schoolId: null, switched: false });
  // Remount on a branch change, even if workspace access briefly enters loading.
  if (schoolId && branch.schoolId !== schoolId)
    setBranch({ schoolId, switched: branch.schoolId !== null || branch.switched });
  return schoolId
    ? <AdminReportCardPageContent key={schoolId} schoolId={schoolId} resetTuple={branch.switched}
        branchName={workspaceAccess?.state === "ready" ? workspaceAccess.branch.name : ""}
        canEnterScores={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities?.includes("academic.assessments.enter")}
        canManageGrading={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities?.includes("academic.grading_bands.manage")}
        canAdjustScores={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities?.includes("academic.assessments.adjust")} />
    : <ReportCardPageFallback message="Loading report card workspace..." />;
}

function AdminReportCardPageContent({ schoolId, resetTuple, branchName, canEnterScores = false, canManageGrading = false, canAdjustScores = false }: {
  schoolId: Id<"schools">; resetTuple: boolean; branchName: string;
  canEnterScores?: boolean; canManageGrading?: boolean; canAdjustScores?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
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
    if (!clearingTuple) return;
    const clean = new URLSearchParams(searchParamsString);
    for (const key of ["schoolId", "studentId", "sessionId", "termId", "classId", "printClass", "view", "returnTo"])
      clean.delete(key);
    if (clean.toString() !== searchParamsString)
      router.replace(`/assessments/report-cards${clean.size ? `?${clean}` : ""}`);
    else setClearingTuple(false);
  }, [clearingTuple, router, searchParamsString]);
  const hasTriggeredClassPrintRef = useRef(false);
  const [printWarning, setPrintWarning] = useState<
    { context: string; message: string } | null
  >(null);
  const printTimeoutRef = useRef<number | null>(null);
  const printedBatchRef = useRef<string | null>(null);
  const [showCaBreakdown, setShowCaBreakdown] = useState(false);
  const previewFocus = useRef<HTMLButtonElement>(null);
  const focusAfterToggle = useRef(false);
  useLayoutEffect(() => {
    if (!focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    previewFocus.current?.focus();
  }, [isPrintable]);

  const inferred = useQuery("functions/academic/narrativeReports:getStaffPeriodReportMode" as never,
    !clearingTuple && !wrongBranch && !classIdParam && studentId && sessionId && termId
      ? { studentId, sessionId, termId } as never : "skip") as { classId: string; mode: "graded" | "narrative" } | null | undefined;
  const selectedClassId = classIdParam ?? inferred?.classId ?? null;
  const explicitMode = useQuery("functions/academic/narrativeReports:getClassMode" as never,
    !clearingTuple && !wrongBranch && classIdParam && sessionId ? { classId: classIdParam, sessionId } as never : "skip") as "graded" | "narrative" | undefined;
  const mode = classIdParam ? explicitMode : inferred?.mode;
  const queriedReport = useQuery(
    "functions/academic/reportCards:getStudentReportCard" as never,
    !clearingTuple && !wrongBranch && studentId && sessionId && termId && selectedClassId && mode === "graded"
      ? ({
          schoolId,
          studentId,
          sessionId,
          termId,
          classId: selectedClassId,
        } as never)
      : ("skip" as never)
  ) as ReportCardSheetData | undefined | null;
  const reportCard = queriedReport === null ? null : queriedReport?.student._id === studentId ? queriedReport : undefined;
  const singleReport = useMemo(() => reportCard ? [reportCard] : [], [reportCard]);
  const resolvedClassId = selectedClassId;

  const batchStudents = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    !clearingTuple && !wrongBranch && mode === "graded" && sessionId && termId && resolvedClassId
      ? ({ schoolId, classId: resolvedClassId, sessionId, termId } as never)
      : ("skip" as never)
  ) as ReportCardBatchStudent[] | undefined;

  const classReportCards = useQuery(
    "functions/academic/reportCards:getClassReportCards" as never,
    !clearingTuple && !wrongBranch && isPrintClassMode && mode === "graded" && sessionId && termId && resolvedClassId
      ? ({ schoolId, classId: resolvedClassId, sessionId, termId } as never)
      : ("skip" as never)
  ) as ReportCardSheetData[] | undefined;
  const blockedClassPrintCount =
    classReportCards?.filter(hasIncompleteCumulativeResults).length ?? 0;
  const isClassPrintBlocked = blockedClassPrintCount > 0;
  const batchWarning = classReportCards?.find(card => card.scoringPolicyWarning)?.scoringPolicyWarning ?? null;
  const batchContext = `${sessionId}:${termId}:${resolvedClassId}:${studentId}`;
  const batchPrintStateRef = useRef({ context: batchContext, ready: false });
  const isBatchReady = isPrintClassMode && !isClassPrintBlocked && Boolean(classReportCards && reportCard?.student._id === studentId);
  useLayoutEffect(() => {
    batchPrintStateRef.current = { context: batchContext, ready: isBatchReady };
  }, [batchContext, isBatchReady]);
  const scheduleBatchPrint = useCallback((expectedContext: string) => {
    if (printTimeoutRef.current !== null) window.clearTimeout(printTimeoutRef.current);
    printTimeoutRef.current = window.setTimeout(() => {
      printTimeoutRef.current = null;
      if (batchPrintStateRef.current.context !== expectedContext || !batchPrintStateRef.current.ready) return;
      printedBatchRef.current = expectedContext;
      window.print();
    }, 250);
  }, []);
  const handleSelectStudent = (nextStudentId: string) => {
    setPrintWarning(null);
    const params = new URLSearchParams(searchParamsString);
    params.set("studentId", nextStudentId);
    // Explicitly retain the resolved class for links that originally omitted classId.
    if (resolvedClassId) params.set("classId", resolvedClassId);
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

  const handleBatchReady = useCallback(() => {
    if (isClassPrintBlocked || hasTriggeredClassPrintRef.current) return;
    hasTriggeredClassPrintRef.current = true;
    if (batchWarning) {
      setPrintWarning({ context: batchContext, message: batchWarning });
      return;
    }
    scheduleBatchPrint(batchContext);
  }, [isClassPrintBlocked, batchWarning, batchContext, scheduleBatchPrint, setPrintWarning]);

  useEffect(() => {
    hasTriggeredClassPrintRef.current = false;
    printedBatchRef.current = null;
    setPrintWarning(null);
    return () => {
      if (printTimeoutRef.current !== null) window.clearTimeout(printTimeoutRef.current);
      printTimeoutRef.current = null;
    };
  }, [isPrintClassMode, batchContext]);

  useEffect(() => {
    if (!isPrintClassMode) return;
    const handleAfterPrint = () => {
      if (printedBatchRef.current !== batchContext) return;
      printedBatchRef.current = null;
      exitFullClassPrint();
    };
    window.addEventListener("afterprint", handleAfterPrint);
    return () => window.removeEventListener("afterprint", handleAfterPrint);
  }, [exitFullClassPrint, isPrintClassMode, batchContext]);

  if (clearingTuple) return <ReportCardPageFallback message="Loading report card workspace..." />;

  if (wrongBranch) return (
    <div role="status" className="p-6 text-sm text-ui-fg-muted">
      This report belongs to a different branch. <Link href="/assessments/report-cards" className={workspaceControlClass}>Back to report cards</Link>
    </div>
  );

  // Narrative class printing uses issued snapshots, not a graded roster.
  if (isPrintClassMode && classIdParam && sessionId && termId) {
    if (mode === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
    if (mode === "narrative") return <NarrativeClassPrint key={`${schoolId}-${classIdParam}-${sessionId}-${termId}`} classId={classIdParam} sessionId={sessionId} termId={termId} onExit={exitFullClassPrint} />;
  }

  if (!studentId || !sessionId || !termId) {
    return <ReportCardLauncher schoolId={schoolId} branchName={branchName} />;
  }

  if (!classIdParam && inferred === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (!selectedClassId) return <div className={`${workspaceContentClass} text-sm text-ui-fg-muted`}>No verified class was found for this period. <Link href="/assessments/report-cards" className={`${workspaceControlClass} justify-self-start`}>Choose a class</Link></div>;
  if (mode === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (mode === "narrative") return <NarrativeReview key={`${schoolId}-${studentId}-${sessionId}-${termId}-${selectedClassId}`} studentId={studentId} sessionId={sessionId} termId={termId} classId={selectedClassId} />;
  const extrasHref = buildReportCardExtrasHref({ studentId, sessionId, termId, classId: resolvedClassId });
  const branchExtrasHref = extrasHref ? `${extrasHref}&schoolId=${encodeURIComponent(schoolId)}` : undefined;
  const baseReturnTo = searchParams.get("returnTo");
  const fallbackBackHref = `/assessments/report-cards?${new URLSearchParams({ schoolId, sessionId, termId, classId: selectedClassId })}`;
  const backHref =
    baseReturnTo?.startsWith("/") &&
    !baseReturnTo.startsWith("//") &&
    !baseReturnTo.includes("\\")
      ? baseReturnTo
      : fallbackBackHref;

  if (isPrintClassMode) {
    return (
      <>
        {printWarning?.context === batchContext && (
          <ReportScoringPrintWarning
            message={printWarning.message}
            onCancel={() => { setPrintWarning(null); exitFullClassPrint(); }}
            onContinue={() => {
              setPrintWarning(null);
              if (batchPrintStateRef.current.context === batchContext && batchPrintStateRef.current.ready) {
                scheduleBatchPrint(batchContext);
              }
            }}
          />
        )}
        {reportCard === null ? (
          <div className={`${workspaceContentClass} text-sm`} role="status">The starting report is unavailable. <Link className={`${workspaceControlClass} justify-self-start`} href={backHref}>Back to roster</Link></div>
        ) : classReportCards === undefined || !reportCard ? (
          <ReportCardPageFallback message="Preparing full class batch print..." />
        ) : classReportCards.length === 0 ? (
          <div className="mx-auto px-4 py-8 md:px-6" style={{ maxWidth: "210mm" }}>
            <div className="rounded-lg border border-ui-border bg-ui-surface p-6">
              <h2 className="text-lg font-extrabold">No students available to print</h2>
              <p className="mt-2 text-sm text-ui-fg-muted">
                This class does not contain students with generated report cards for this term.
              </p>
              <button
                type="button"
                onClick={exitFullClassPrint}
                className={`${workspaceControlClass} mt-2`}
              >
                Go back
              </button>
            </div>
          </div>
        ) : isClassPrintBlocked ? (
          <div className="rc-no-print mx-auto px-4 py-8 md:px-6" style={{ maxWidth: "210mm" }}>
            <div className="rounded-lg border border-status-warning-border bg-status-warning-bg p-6 text-sm text-status-warning-fg">
              <p>
                Full-class print is blocked for {blockedClassPrintCount} report card{blockedClassPrintCount === 1 ? "" : "s"} until missing prior-term totals are entered.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={workspaceControlClass} onClick={exitFullClassPrint}>Back to review</button>
                {canAdjustScores && <Link href={`/assessments/report-cards/backfill?sessionId=${sessionId}&classId=${resolvedClassId}`} className={workspaceControlClass}>Open historical backfill</Link>}
              </div>
            </div>
          </div>
        ) : (
          <ReportCardBatchPrintStackV2
            reportCards={classReportCards}
            backHref={backHref}
            onReady={handleBatchReady}
          />
        )}
      </>
    );
  }

  const blocked = reportCard ? hasIncompleteCumulativeResults(reportCard) : false;
  const togglePreview = () => {
    focusAfterToggle.current = true;
    setPrintWarning(null);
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
    {reportCard === undefined ? <p role="status" className="rc-no-print p-3 text-sm text-ui-fg-muted">Loading student report card…</p>
      : reportCard === null ? <div className="rc-no-print rounded-lg border border-ui-border bg-ui-surface p-4 text-sm">
        <h1 className="font-extrabold">Report card not found</h1>
        <p className="text-ui-fg-muted">No report card or enrollment record was found for this student and term.</p>
        {canAdjustScores && <Link className={`${workspaceControlClass} mt-2`} href={`/assessments/report-cards/backfill?sessionId=${sessionId}&classId=${resolvedClassId}`}>Open historical backfill</Link>}
      </div>
      : <>
        <div hidden={isPrintable} className="rc-no-print min-w-0">
          <LearnerReportReview key={batchContext} reportCard={reportCard} schoolId={schoolId} branchName={branchName}
            sessionId={sessionId} termId={termId} extrasHref={branchExtrasHref} canEnterScores={canEnterScores} canManageGrading={canManageGrading} canAdjustScores={canAdjustScores}
            showCaBreakdown={showCaBreakdown} onToggleCaBreakdown={() => setShowCaBreakdown(value => !value)}
            previewAction={<button ref={!isPrintable ? previewFocus : undefined} type="button" className={workspaceControlClass} onClick={togglePreview}>Printable preview</button>}
            onPrintClass={batchStudents?.length ? handlePrintFullClass : undefined} />
        </div>
        {isPrintable && <div className="min-w-0 space-y-3">
          {reportCard.scoringPolicyWarning && <p className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">{reportCard.scoringPolicyWarning}</p>}
          {blocked ? <p role="status" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">Printing is blocked until missing prior-term scores are entered and annual averages are complete.</p>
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
