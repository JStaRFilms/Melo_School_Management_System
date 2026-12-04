"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import {
  ReportCardBatchNavigator,
  ReportCardBatchPreflight,
  ReportCardDigitalView,
  ReportCardPdfPrintView,
  ReportCardToolbar,
  ReportCardPrintBlockedNotice,
  buildReportCardExtrasHref,
  evaluateReportCardReadiness,
  type ReportCardBatchStudent,
  type ReportCardSheetData,
} from "@school/shared";
import { ReportCardAdminPanel } from "./components/ReportCardAdminPanel";
import { ReportCardLauncher } from "./components/ReportCardLauncher";
import { formatChangedArea } from "./components/certificationLabels";
import { useAuth } from "@/AuthProvider";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import type { ReportCardCertificationState } from "../../../../../packages/convex/functions/academic/reportCardCertificationState";
import { NarrativeReview } from "./components/NarrativeReview";
import { NarrativeClassPrint } from "./components/NarrativeClassPrint";

export default function AdminReportCardPage() {
  return (
    <Suspense fallback={<ReportCardPageFallback message="Loading report card..." />}>
      <SelectedBranchReportCardPage />
    </Suspense>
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
    ? <AdminReportCardPageContent key={schoolId} schoolId={schoolId}
        resetTuple={branch.switched} />
    : <ReportCardPageFallback message="Loading report card workspace..." />;
}

function AdminReportCardPageContent({ schoolId, resetTuple }: { schoolId: Id<"schools">; resetTuple: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const studentId = searchParams.get("studentId");
  const sessionId = searchParams.get("sessionId");
  const termId = searchParams.get("termId");
  const classIdParam = searchParams.get("classId");
  const isPrintClassMode = searchParams.get("printClass") === "1";
  const searchParamsString = searchParams.toString();
  const [clearingTuple, setClearingTuple] = useState(resetTuple);
  const linkedSchoolId = searchParams.get("schoolId");
  const wrongBranch = linkedSchoolId !== null && linkedSchoolId !== schoolId;
  useEffect(() => {
    if (!clearingTuple) return;
    const clean = new URLSearchParams(searchParamsString);
    for (const key of ["schoolId", "studentId", "sessionId", "termId", "classId", "printClass", "returnTo"])
      clean.delete(key);
    if (clean.toString() !== searchParamsString)
      router.replace(`/assessments/report-cards${clean.size ? `?${clean}` : ""}`);
    else setClearingTuple(false);
  }, [clearingTuple, router, searchParamsString]);
  const [printContext, setPrintContext] = useState<string | null>(null);
  const initialPreviewParam = searchParams.get("preview") === "live" ? "live" : "issued";
  const [previewOverride, setPreviewOverride] = useState<{ context: string; mode: "issued" | "live" } | null>(null);

  const inferred = useQuery("functions/academic/narrativeReports:getStaffPeriodReportMode" as never,
    !clearingTuple && !wrongBranch && !classIdParam && studentId && sessionId && termId
      ? { studentId, sessionId, termId } as never : "skip") as { classId: string; mode: "graded" | "narrative" } | null | undefined;
  const selectedClassId = classIdParam ?? inferred?.classId ?? null;
  const explicitMode = useQuery("functions/academic/narrativeReports:getClassMode" as never,
    !clearingTuple && !wrongBranch && classIdParam && sessionId ? { classId: classIdParam, sessionId } as never : "skip") as "graded" | "narrative" | undefined;
  const mode = classIdParam ? explicitMode : inferred?.mode;
  const reportCard = useQuery(
    "functions/academic/reportCards:getStudentReportCard" as never,
    !isPrintClassMode && !clearingTuple && !wrongBranch && studentId && sessionId && termId && selectedClassId && mode === "graded"
      ? ({
          schoolId,
          studentId,
          sessionId,
          termId,
          classId: selectedClassId,
        } as never)
      : ("skip" as never)
  ) as ReportCardSheetData | undefined | null;
  const rawCertificationState = useQuery(
    "functions/academic/reportCards:getStudentReportCardCertificationState" as never,
    !isPrintClassMode && !clearingTuple && !wrongBranch && studentId && sessionId && termId && selectedClassId && mode === "graded"
      ? ({
          schoolId,
          studentId,
          sessionId,
          termId,
          classId: selectedClassId,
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

  const classReportCards = useQuery(
    "functions/academic/reportCards:getClassReportCards" as never,
    !clearingTuple && !wrongBranch && isPrintClassMode && mode === "graded" && sessionId && termId && resolvedClassId
      ? ({ schoolId, classId: resolvedClassId, sessionId, termId } as never)
      : ("skip" as never)
  ) as ReportCardSheetData[] | undefined;
  const reportContext = JSON.stringify([sessionId, termId, resolvedClassId, studentId]);
  const hasLiveDriftPreview = Boolean(
    certificationState?.issued &&
      certificationState.drift === "outdated" &&
      certificationState.livePreview,
  );
  const requestedPreviewMode: "issued" | "live" =
    previewOverride?.context === reportContext
      ? previewOverride.mode
      : initialPreviewParam;
  const activePreviewMode: "issued" | "live" =
    hasLiveDriftPreview && requestedPreviewMode === "live" ? "live" : "issued";
  const displayedReportCard =
    activePreviewMode === "live" && certificationState?.livePreview
      ? certificationState.livePreview
      : reportCard;
  const isSinglePrintBlocked = Boolean(
    activePreviewMode === "live" ||
      (displayedReportCard && evaluateReportCardReadiness(displayedReportCard).isCumulativeBlocked),
  );
  const viewMode = printContext === reportContext && !isSinglePrintBlocked ? "print" : "digital";
  const singleReport = useMemo(() => (reportCard ? [reportCard] : []), [reportCard]);
  const showPrintView = () => {
    if (!isSinglePrintBlocked && reportCard?.student._id === studentId) setPrintContext(reportContext);
  };
  const handlePreviewModeChange = (nextMode: "issued" | "live") => {
    if (nextMode === "live") setPrintContext(null);
    setPreviewOverride({ context: reportContext, mode: nextMode });
  };

  const handleSelectStudent = (nextStudentId: string) => {
    setPrintContext(null);
    const params = new URLSearchParams(searchParamsString);
    params.set("studentId", nextStudentId);
    if (resolvedClassId) params.set("classId", resolvedClassId);
    params.delete("printClass");
    router.replace(`${pathname}?${params.toString()}`);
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

  if (clearingTuple) return <ReportCardPageFallback message="Loading report card workspace..." />;

  if (wrongBranch) return (
    <div role="status" className="p-6 text-slate-700">
      This report belongs to a different branch. Select that branch before opening it.
    </div>
  );

  // Narrative class printing uses issued snapshots, not a graded roster.
  if (isPrintClassMode && classIdParam && sessionId && termId) {
    if (mode === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
    if (mode === "narrative") return <NarrativeClassPrint key={`${schoolId}-${classIdParam}-${sessionId}-${termId}`} classId={classIdParam} sessionId={sessionId} termId={termId} onExit={exitFullClassPrint} />;
  }

  if (!studentId || !sessionId || !termId) {
    return <ReportCardLauncher schoolId={schoolId} />;
  }

  if (!classIdParam && inferred === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (!selectedClassId) return <div className="mx-auto max-w-3xl p-6 text-slate-700">No verified class was found for this period. <Link href="/assessments/report-cards" className="underline">Choose a student and class</Link>.</div>;
  if (mode === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (mode === "narrative") return <NarrativeReview key={`${schoolId}-${studentId}-${sessionId}-${termId}-${selectedClassId}`} studentId={studentId} sessionId={sessionId} termId={termId} classId={selectedClassId} />;
  if (isPrintClassMode) {
    if (classReportCards === undefined) return <ReportCardPageFallback message="Preparing full class batch print..." />;
    if (!classReportCards.length) return (
      <div className="mx-auto max-w-3xl space-y-3 p-6 text-slate-700">
        <p>No students available to print for this class and term.</p>
        <button type="button" onClick={exitFullClassPrint} className="font-semibold underline">Back</button>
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
        {({ selectedReportCards, draftNoticesByStudentId }) => (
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

  if (reportCard === undefined || (reportCard && reportCard.student._id !== studentId)) {
    return <ReportCardPageFallback message="Loading student report card..." />;
  }

  if (reportCard === null) {
    return (
      <div className="mx-auto px-4 py-8 md:px-6" style={{ maxWidth: "210mm" }}>
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-6">
          <h2 className="text-lg font-bold text-amber-900">Report Card Not Found</h2>
          <p className="mt-2 text-sm text-amber-800">
            No report card preview or enrollment record was found for this student.
          </p>
          <div className="mt-4 flex gap-3">
            <a
              href="/assessments/report-cards"
              className="rounded-lg bg-amber-900 px-4 py-2 text-xs font-semibold text-white"
            >
              Select another student
            </a>
            <Link
              href={`/assessments/report-cards/backfill?sessionId=${sessionId}&classId=${resolvedClassId}`}
              className="rounded-lg border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-950"
            >
              Run historical backfill
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const extrasHref = buildReportCardExtrasHref({ studentId, sessionId, termId, classId: resolvedClassId });
  const branchExtrasHref = extrasHref ? `${extrasHref}&schoolId=${encodeURIComponent(schoolId)}` : undefined;
  const baseReturnTo = searchParams.get("returnTo");
  const fallbackBackHref = `/assessments/report-cards?sessionId=${sessionId}&termId=${termId}&classId=${resolvedClassId ?? ""}`;
  const backHref =
    baseReturnTo?.startsWith("/") &&
    !baseReturnTo.startsWith("//") &&
    !baseReturnTo.includes("\\")
      ? baseReturnTo
      : fallbackBackHref;


  return (
    <div className="min-h-full lg:h-full lg:min-h-0 flex flex-col bg-slate-100/60">
      <div className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden lg:min-h-0">
        {/* Sidebar Bucket - Management & Navigation */}
        <aside className="w-full lg:w-[460px] lg:h-full lg:overflow-y-auto border-b lg:border-b-0 lg:border-r border-slate-200/60 bg-white custom-scrollbar flex flex-col lg:order-1 pt-4 sm:pt-6 pb-6 lg:pb-24 shrink-0">
          <div className="space-y-6 lg:space-y-8 px-4 sm:px-5 pb-6 lg:pb-44">
            <div className="space-y-4">
              <ReportCardBatchNavigator
                students={batchStudents ?? []}
                activeStudentId={studentId}
                className={reportCard.className}
                sessionName={reportCard.sessionName}
                termName={reportCard.termName}
                isLoading={Boolean(resolvedClassId) && batchStudents === undefined}
                isPrintingFullClass={isPrintClassMode}
                extrasHref={branchExtrasHref}
                onSelectStudent={handleSelectStudent}
                onPrintFullClass={handlePrintFullClass}
              />
            </div>

            <div className="pt-6 border-t border-slate-100">
              <ReportCardAdminPanel
                schoolId={schoolId}
                studentId={studentId}
                sessionId={sessionId}
                termId={termId}
                reportCard={reportCard}
                certificationState={certificationState}
                previewMode={activePreviewMode}
                onPreviewModeChange={handlePreviewModeChange}
              />
            </div>
          </div>
        </aside>

        {/* Main Content Area - Locked Top Header + Separate Canvas Viewport */}
        <main className="flex-1 min-w-0 min-h-[500px] lg:min-h-0 lg:h-full flex flex-col overflow-hidden lg:order-2 bg-slate-100/70">
          {/* Pinned Top Toolbar */}
          <div className="shrink-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-6 py-2.5 shadow-xs">
            <ReportCardToolbar
              studentName={reportCard.student.name}
              backHref={backHref}
              onPrint={showPrintView}
              hidePrintAction={viewMode === "print"}
              isPrintBlocked={isSinglePrintBlocked}
              viewMode={viewMode}
              onViewModeChange={(mode) => mode === "print" ? showPrintView() : setPrintContext(null)}
            />
          </div>

          <div className="flex-1 min-h-0 overflow-auto custom-scrollbar p-4 sm:p-6 lg:p-8">
            <div className="mx-auto max-w-6xl space-y-4">
              {hasLiveDriftPreview && certificationState?.issued && (
                <div
                  role="status"
                  className="rc-no-print flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 shadow-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1.5 min-w-0">
                    <p className="font-bold text-amber-950">
                      {activePreviewMode === "live"
                        ? `Previewing live draft changes (not yet certified)`
                        : `Live records changed after Rev. ${certificationState.issued.revision} was certified`}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {certificationState.changedAreas.map((area) => (
                        <span
                          key={area}
                          className="rounded-md border border-amber-300/80 bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-amber-950"
                        >
                          {formatChangedArea(area)}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="inline-flex shrink-0 rounded-xl border border-amber-300/80 bg-white p-1 self-start sm:self-center">
                    <button
                      type="button"
                      onClick={() => handlePreviewModeChange("issued")}
                      className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        activePreviewMode === "issued"
                          ? "bg-slate-900 text-white shadow-xs"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      Certified (Rev. {certificationState.issued.revision})
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePreviewModeChange("live")}
                      className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        activePreviewMode === "live"
                          ? "bg-amber-600 text-white shadow-xs"
                          : "text-amber-950 hover:bg-amber-50"
                      }`}
                    >
                      Live preview
                    </button>
                  </div>
                </div>
              )}
              {reportCard.scoringPolicyWarning && activePreviewMode === "issued" && (
                <div className="rc-no-print rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                  {reportCard.scoringPolicyWarning}
                </div>
              )}
              {activePreviewMode === "issued" && isSinglePrintBlocked && <ReportCardPrintBlockedNotice />}
              {viewMode === "digital" && displayedReportCard ? (
                <ReportCardDigitalView reportCard={displayedReportCard} />
              ) : (
                <ReportCardPdfPrintView key={reportContext} reportCards={singleReport} mode="single" allowLayoutControls />
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function ReportCardPageFallback({ message }: { message: string }) {
  return (
    <div className="mx-auto px-4 py-6 md:px-6" style={{ maxWidth: "210mm" }}>
      <div className="text-slate-500">{message}</div>
    </div>
  );
}
