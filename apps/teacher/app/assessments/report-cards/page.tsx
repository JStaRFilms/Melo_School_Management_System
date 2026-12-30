"use client";

import dynamic from "next/dynamic";
import { Suspense, useCallback, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import type { Id } from "@school/convex/_generated/dataModel";
import Link from "next/link";
import {
  ReportCardBatchNavigator,
  ReportCardBatchPreflight,
  ReportCardDigitalView,
  ReportCardSignatures,
  ReportCardToolbar,
  ReportCardPrintBlockedNotice,
  buildReportCardExtrasHref,
  evaluateReportCardReadiness,
  type ReportCardBatchStudent,
  type ReportCardSheetData,
} from "@school/shared";
import { MidtermPrint } from "../report-card-workbench/components/MidtermPrint";
import { ResultsSummary } from "../report-card-workbench/components/ResultsSummary";
import { useAuth } from "@/lib/AuthProvider";

const ReportCardPdfPrintView = dynamic(
  () =>
    import("@school/shared/components/ReportCardPdfPrintView").then(
      (mod) => mod.ReportCardPdfPrintView,
    ),
  {
    ssr: false,
    loading: () => <ReportCardPageFallback message="Preparing print view..." />,
  },
);

export default function TeacherReportCardPage() {
  return (
    <Suspense fallback={<ReportCardPageFallback message="Loading report card..." />}>
      <TeacherReportCardPageContent />
    </Suspense>
  );
}

function TeacherReportCardPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const activeSchoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const schoolScopeReady = !selectedSchoolId || Boolean(activeSchoolId);
  const schoolScopeArg = activeSchoolId ? { schoolId: activeSchoolId } : {};
  const studentId = searchParams.get("studentId");
  const sessionId = searchParams.get("sessionId");
  const termId = searchParams.get("termId");
  const releaseKind = searchParams.get("releaseKind") === "midterm_ca" ? "midterm_ca" : "full_term";
  const classIdParam = searchParams.get("classId");
  const isPrintClassMode = searchParams.get("printClass") === "1";
  const searchParamsString = searchParams.toString();
  const [printContext, setPrintContext] = useState<string | null>(null);

  const inferred = useQuery("functions/academic/narrativeReports:getStaffPeriodReportMode" as never,
    schoolScopeReady && !classIdParam && studentId && sessionId && termId
      ? ({ studentId, sessionId, termId, ...schoolScopeArg } as never) : ("skip" as never)
  ) as { classId: string; mode: "graded" | "narrative" } | null | undefined;
  const selectedClassId = classIdParam ?? inferred?.classId ?? null;
  const explicitMode = useQuery("functions/academic/narrativeReports:getClassMode" as never,
    schoolScopeReady && classIdParam && sessionId ? ({ classId: classIdParam, sessionId, ...schoolScopeArg } as never) : ("skip" as never)
  ) as "graded" | "narrative" | undefined;
  const mode = classIdParam ? explicitMode : inferred?.mode;
  const reportCard = useQuery(
    "functions/academic/reportCards:getStudentReportCard" as never,
    !isPrintClassMode && schoolScopeReady && studentId && sessionId && termId && selectedClassId && mode === "graded"
      ? ({
          studentId,
          sessionId,
          termId,
          classId: selectedClassId,
          releaseKind,
          ...schoolScopeArg,
        } as never)
      : ("skip" as never)
  ) as ReportCardSheetData | undefined;
  const resolvedClassId = selectedClassId;
  const extrasHref = buildReportCardExtrasHref({
    studentId,
    sessionId,
    termId,
    classId: resolvedClassId,
  });
  const batchStudents = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    !isPrintClassMode && schoolScopeReady && sessionId && termId && resolvedClassId
      ? ({ classId: resolvedClassId, sessionId, termId, ...schoolScopeArg } as never)
      : ("skip" as never)
  ) as ReportCardBatchStudent[] | undefined;
  const classReportCards = useQuery(
    "functions/academic/reportCards:getClassReportCards" as never,
    schoolScopeReady && isPrintClassMode && mode === "graded" && sessionId && termId && resolvedClassId
      ? ({ classId: resolvedClassId, sessionId, termId, releaseKind, ...schoolScopeArg } as never)
      : ("skip" as never)
  ) as ReportCardSheetData[] | undefined;
  const reportContext = JSON.stringify([activeSchoolId, sessionId, termId, resolvedClassId, studentId, releaseKind]);
  const isSinglePrintBlocked = Boolean(reportCard && evaluateReportCardReadiness(reportCard).isCumulativeBlocked);
  const viewMode = printContext === reportContext && !isSinglePrintBlocked ? "print" : "digital";
  const singleReport = useMemo(() => reportCard ? [reportCard] : [], [reportCard]);
  const showPrintView = () => {
    if (!isSinglePrintBlocked && reportCard?.student._id === studentId) setPrintContext(reportContext);
  };

  const exitFullClassPrint = useCallback(() => {
    const params = new URLSearchParams(searchParamsString);
    params.delete("printClass");
    const nextQuery = params.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname);
  }, [pathname, router, searchParamsString]);

  const handleSelectStudent = (nextStudentId: string) => {
    setPrintContext(null);
    const params = new URLSearchParams(searchParamsString);
    params.set("studentId", nextStudentId);
    if (resolvedClassId) {
      params.set("classId", resolvedClassId);
    }
    params.delete("printClass");
    router.push(`${pathname}?${params.toString()}`);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handlePrintFullClass = () => {
    const params = new URLSearchParams(searchParamsString);
    if (resolvedClassId) {
      params.set("classId", resolvedClassId);
    }
    params.set("printClass", "1");
    router.push(`${pathname}?${params.toString()}`);
  };

  if (!studentId || !sessionId || !termId) {
    return (
      <div className="mx-auto px-4 py-6 md:px-6" style={{ maxWidth: "210mm" }}>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Select a student, session, and term before opening a report card.
        </div>
      </div>
    );
  }

  if (!classIdParam && inferred === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (!selectedClassId) return <div className="mx-auto max-w-3xl p-6 text-slate-700">No verified class was found for this period. <Link href="/assessments/exams/entry" className="underline">Go to subject entry</Link></div>;
  if (mode === undefined) return <ReportCardPageFallback message="Checking reporting mode..." />;
  if (mode === "narrative") return <div className="mx-auto max-w-3xl p-6 text-slate-700">This class uses subject comments. Graded report printing is unavailable. <Link href={`/assessments/exams/entry?sessionId=${sessionId}&termId=${termId}&classId=${selectedClassId}`} className="underline">Open subject comments</Link>.</div>;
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
        key={JSON.stringify([activeSchoolId, sessionId, termId, resolvedClassId])}
        reportCards={classReportCards}
        className={classReportCards[0].className}
        onOpenStudent={handleSelectStudent}
        onBack={exitFullClassPrint}
      >
        {({ selectedReportCards, draftNoticesByStudentId }) => releaseKind === "midterm_ca" ? (
          <MidtermPrint reports={selectedReportCards} draftNotices={draftNoticesByStudentId} />
        ) : (
          <ReportCardPdfPrintView
            sessionKey={JSON.stringify([activeSchoolId, sessionId, termId, resolvedClassId])}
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
    return (
      <div className="mx-auto px-4 py-6 md:px-6" style={{ maxWidth: "210mm" }}>
        <div className="text-slate-500">Loading report card...</div>
      </div>
    );
  }


  return (
    <>
      <ReportCardBatchNavigator
        students={batchStudents ?? []}
        activeStudentId={studentId}
        className={reportCard.className}
        sessionName={reportCard.sessionName}
        termName={reportCard.termName}
        isLoading={Boolean(resolvedClassId) && batchStudents === undefined}
        isPrintingFullClass={isPrintClassMode}
        extrasHref={selectedSchoolId ? undefined : extrasHref}
        onSelectStudent={handleSelectStudent}
        onPrintFullClass={handlePrintFullClass}
      />
      {reportCard.scoringPolicyWarning && <div className="rc-no-print rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{reportCard.scoringPolicyWarning}</div>}
      <ReportCardToolbar
        onPrint={showPrintView}
        hidePrintAction={viewMode === "print"}
        isPrintBlocked={isSinglePrintBlocked}
        viewMode={viewMode}
        onViewModeChange={(mode) => mode === "print" ? showPrintView() : setPrintContext(null)}
        studentName={reportCard.student.name}
        backHref="/assessments/exams/entry"
      />
      {isSinglePrintBlocked && <ReportCardPrintBlockedNotice />}
      {viewMode === "digital" ? (
        reportCard.excludesFinalExam ? <>
          <ResultsSummary reportCard={reportCard} />
          <p className="break-words p-3 text-sm text-ui-fg"><strong>{reportCard.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE}:</strong> {reportCard.headTeacherComment || "—"}</p>
          <ReportCardSignatures report={reportCard} />
        </> : <ReportCardDigitalView reportCard={reportCard} />
      ) : reportCard.excludesFinalExam ? (
        <MidtermPrint reports={singleReport} />
      ) : (
        <ReportCardPdfPrintView key={reportContext} reportCards={singleReport} mode="single" allowLayoutControls />
      )}
    </>
  );
}

function ReportCardPageFallback({ message }: { message: string }) {
  return (
    <div className="mx-auto px-4 py-6 md:px-6" style={{ maxWidth: "210mm" }}>
      <div className="text-slate-500">{message}</div>
    </div>
  );
}
