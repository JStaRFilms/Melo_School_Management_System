"use client";
import {
  getUserFacingErrorMessage,
  InvoicePaymentInstructions,
  ReportCardDigitalView,
  ReportCardToolbar,
  ReportScoringPrintWarning,
  type ReportCardSheetData,
} from "@school/shared";
import { resolveGradeColor } from "@school/shared/exam-recording";
import { usePortalBootstrap } from "@/PortalBootstrapContext";

import type {
PortalBillingData,
PortalBillingInvoice,
PortalHistoryItem,
PortalNotificationItem,
PortalWorkspaceData,
PortalWorkspaceMode,
} from "@/portal-types";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { buildPortalHref, formatDate, formatMoney, formatScore, getGreeting } from "./format";
import { NarrativeReport } from "./NarrativeReport";
import { MidtermHistory, PublishedResults } from "./PublishedResults";
import { ReleasedTermReports } from "./ReleasedTermReports";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { useResultView } from "./useResultView";
import { InvoiceAddOns, PageHeader, StatusBadge, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { OldestFirstCheckoutReview } from "./OldestFirstCheckoutReview";
import { ProfileCorrections } from "./ProfileCorrections";
import { OptionalContributions } from "./OptionalContributions";
import { PortalInvoiceCheckoutCard, type PortalCheckoutOptions } from "./PortalInvoiceCheckoutCard";
import { useAction, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { ArrowRight,ChevronRight } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname,useRouter,useSearchParams } from "next/navigation";
import { useEffect,useMemo,useRef,useState } from "react";

const ReportCardPdfPrintView = dynamic(
  () =>
    import("@school/shared/components/ReportCardPdfPrintView").then(
      (mod) => mod.ReportCardPdfPrintView
    ),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        className="mx-auto max-w-4xl rounded-xl border border-ui-border bg-ui-surface p-6 text-sm text-ui-fg-muted"
      >
        Preparing printable report view…
      </div>
    ),
  }
);

const PORTAL_HISTORY_QUERY_LIMIT = 8;
const EVENTS_BUCKET_MS = 300_000;

function getEventsBucket(timestamp: number) {
  return Math.floor(timestamp / EVENTS_BUCKET_MS) * EVENTS_BUCKET_MS;
}

function selectedResultMessage(state: PortalWorkspaceData["selectedResultState"]) {
  if (state === "revoked") {
    return "Results for this term are currently under review by the school.";
  }
  return state === "withheld"
    ? "Results for this term have not been published."
    : "No report card is available for this enrollment.";
}

function isResultReminder(notice: PortalNotificationItem) {
  return notice.id.startsWith("result-reminder-");
}

function visibleNotifications(workspace: PortalWorkspaceData) {
  const selectedReportAvailable = selectedIssuedReport(workspace) || workspace.selectedNarrativeReport;
  return workspace.notifications.filter((notice) => {
    if (isResultReminder(notice)) {
      return workspace.history.some(item => item.issued && item.href === notice.href);
    }
    if (notice.id.startsWith("report-available-")) {
      return workspace.history.some(item => item.issued && item.mode === "graded" && item.href === notice.href);
    }
    return selectedReportAvailable || !notice.href?.startsWith("/report-cards");
  });
}

function selectedIssuedReport(workspace: PortalWorkspaceData) {
  const card = workspace.selectedReportCard;
  const selectedHistory = workspace.history.find((item) =>
    item.sessionId === workspace.selectedSessionId && item.termId === workspace.selectedTermId);
  return workspace.selectedReportMode === "graded" && workspace.selectedResultState === "released" && card &&
    workspace.selectedStudentId === card.student._id &&
    workspace.selectedSessionId !== null && workspace.selectedTermId !== null &&
    (!selectedHistory || (selectedHistory.mode === "graded" && selectedHistory.sessionName === card.sessionName &&
      selectedHistory.termName === card.termName && selectedHistory.classId === card.classId))
    ? card : null;
}

function buildQueryArgs(
  studentId: string | null,
  sessionId: string | null,
  termId: string | null,
  historyLimit: number
) {
  const args: {
    studentId?: Id<"students"> | null;
    sessionId?: Id<"academicSessions"> | null;
    termId?: Id<"academicTerms"> | null;
    historyLimit: number;
    resultKind: "end_of_term";
  } = { historyLimit, resultKind: "end_of_term" };

  if (studentId) {
    args.studentId = studentId as Id<"students">;
  }
  if (sessionId) {
    args.sessionId = sessionId as Id<"academicSessions">;
  }
  if (termId) {
    args.termId = termId as Id<"academicTerms">;
  }

  return args;
}

export function PortalWorkspaceContent({ mode }: { mode: PortalWorkspaceMode }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initializePortalPayment = useAction(api.functions.billing.initializePortalOnlinePayment);

  const bootstrap = usePortalBootstrap();
  const studentId = searchParams.get("studentId");
  const sessionId = searchParams.get("sessionId");
  const termId = searchParams.get("termId");
  const resultKind = searchParams.get("resultKind");
  const unsupportedKind = resultKind !== null && resultKind !== "end_of_term";
  const showEvents = !unsupportedKind && (mode === "dashboard" || mode === "notifications");
  const [eventsNow, setEventsNow] = useState<number>(() => getEventsBucket(Date.now()));
  useEffect(() => {
    if (!showEvents) return;
    const currentBucket = getEventsBucket(Date.now());
    if (currentBucket !== eventsNow) {
      setEventsNow(currentBucket);
      return;
    }
    const nextBoundary = currentBucket + EVENTS_BUCKET_MS;
    const delayMs = Math.max(1_000, nextBoundary - Date.now());
    const timeout = window.setTimeout(() => {
      setEventsNow(getEventsBucket(Date.now()));
    }, delayMs);
    return () => window.clearTimeout(timeout);
  }, [showEvents, eventsNow]);
  const [pendingSelection, setPendingSelection] = useState<{ from: string; to: string } | null>(null);
  const [billingNotice, setBillingNotice] = useState<{ message: string; reference?: string; studentId: string } | null>(null);
  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const paymentInitializingRef = useRef(false);

  const workspaceData = useQuery(
    api.functions.portal.getWorkspaceData,
    unsupportedKind ? "skip" : {
      ...buildQueryArgs(studentId, sessionId, termId, PORTAL_HISTORY_QUERY_LIMIT),
      ...(mode === "billing" ? { omitAcademicContent: true as const } : {}),
    }
  );
  const workspace = workspaceData as PortalWorkspaceData | undefined;
  const billing = useQuery(
    api.functions.portal.getBillingData,
    mode === "billing" && !unsupportedKind
      ? { studentId: studentId ? (studentId as Id<"students">) : null }
      : "skip"
  ) as PortalBillingData | undefined;

  const selectionKey = searchParams.toString();
  const selectionPending = pendingSelection !== null && pendingSelection.from === selectionKey && pendingSelection.to !== selectionKey;
  const matchesSelection = workspace !== undefined &&
    (!studentId || workspace.selectedStudentId === studentId) &&
    (!sessionId || workspace.selectedSessionId === sessionId) &&
    (!termId || workspace.selectedTermId === termId);
  const bootstrapStudentId =
    bootstrap && (!studentId || bootstrap.selectedStudentId === studentId)
      ? bootstrap.selectedStudentId
      : null;
  const eventStudentId = !selectionPending
    ? (bootstrapStudentId ?? (matchesSelection ? workspaceData?.selectedStudentId ?? null : null))
    : null;
  const events = useQuery(api.functions.portal.listUpcomingEvents,
    showEvents && eventStudentId ? { studentId: eventStudentId, now: eventsNow } : "skip");

  useEffect(() => {
    if (pendingSelection && pendingSelection.from !== selectionKey) setPendingSelection(null);
  }, [pendingSelection, selectionKey]);

  useEffect(() => {
    if (workspace?.school?.name && matchesSelection && !selectionPending) {
      document.title = `${workspace.school.name} · Portal`;
    }
  }, [workspace?.school?.name, matchesSelection, selectionPending]);

  if (unsupportedKind) return <p role="alert">This result kind is not supported.</p>;
  if (workspace === undefined || selectionPending || !matchesSelection) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <p role="status" className="text-base text-ui-fg-muted">Loading results...</p>
        <div className="animate-pulse space-y-6">
          <div className="h-5 w-48 rounded bg-ui-surface-subtle" />
          <div className="h-8 w-72 rounded bg-ui-surface-subtle" />
          <div className="h-32 rounded-2xl bg-ui-surface-subtle" />
          <div className="h-48 rounded-2xl bg-ui-surface-subtle" />
        </div>
      </div>
    );
  }

  const resolvedStudentId = workspace.selectedStudentId;
  const selectedStudent = workspace.selectedStudent;

  const handleSelectStudent = (nextStudentId: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("studentId", nextStudentId);
    params.delete("sessionId");
    params.delete("termId");
    params.delete("resultKind");
    params.delete("releaseKind");
    setPendingSelection({ from: selectionKey, to: params.toString() });
    router.replace(params.toString() ? `${pathname}?${params.toString()}` : pathname);
  };

  const handleSelectHistoryItem = (item: PortalHistoryItem) => {
    const params = new URLSearchParams(searchParams.toString());
    const nextStudentId = resolvedStudentId ?? workspace.students[0]?.studentId ?? null;

    if (nextStudentId) {
      params.set("studentId", nextStudentId);
    } else {
      params.delete("studentId");
    }

    params.set("sessionId", item.sessionId);
    params.set("termId", item.termId);
    params.delete("releaseKind");
    params.set("resultKind", item.mode === "needs_review" ? "end_of_term" : item.resultKind ?? "end_of_term");
    setPendingSelection({ from: selectionKey, to: params.toString() });
    router.replace(`${pathname}?${params.toString()}`);
  };

  const handleStartPortalPayment = async (
    invoice: PortalBillingInvoice,
    options: PortalCheckoutOptions,
  ) => {
    if (paymentInitializingRef.current || payingInvoiceId !== null) {
      return;
    }

    paymentInitializingRef.current = true;
    try {
      setBillingNotice(null);
      setPayingInvoiceId(invoice.invoiceId);
      const callbackUrl = `${window.location.origin}/payments/paystack/return?studentId=${encodeURIComponent(invoice.studentId)}`;
      const result = await initializePortalPayment({
        invoiceId: invoice.invoiceId as Id<"studentInvoices">,
        ...options,
        callbackUrl,
      });

      if (!result.authorizationUrl) {
        throw new Error("Paystack did not return a checkout URL.");
      }

      window.location.href = result.authorizationUrl;
    } catch (error) {
      paymentInitializingRef.current = false;
      const rawMessage = error instanceof Error ? error.message : "";
      const data = error instanceof ConvexError ? error.data : null;
      const reference = data && typeof data === "object" && "code" in data && data.code === "CHECK_ORIGINAL_PAYMENT" &&
        "reference" in data && typeof data.reference === "string" ? data.reference : undefined;
      setBillingNotice({ studentId: invoice.studentId, reference, message: rawMessage.includes("QUOTE_CHANGED")
        ? "Your payment breakdown or balance changed. Review the updated quote before paying."
        : getUserFacingErrorMessage(error, "Unable to start online payment.") });
      setPayingInvoiceId(null);
    }
  };

  /* Report cards get their own full-bleed layout */
  if (mode === "report-cards") {
    return (
      <PortalReportCardLayout
        workspace={workspace}
        preferredKind={searchParams.get("releaseKind") === "midterm_ca" ? "midterm_ca" : "full_term"}

        onSelectHistoryItem={handleSelectHistoryItem}
        onSelectStudent={handleSelectStudent}
      />
    );
  }

  const notificationWorkspace = events?.length ? {
    ...workspace,
    notifications: [...workspace.notifications.filter(notice => notice.id !== "portal-intro"), ...events],
  } : workspace;

  /* All other modes share the greeting bar + mode-specific body */
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-10">
      {/* ── Greeting Bar ── */}
      <PortalGreetingBar
        mode={mode}
        workspace={workspace}
        selectedStudent={selectedStudent}
        onSelectStudent={handleSelectStudent}
      />

      {/* ── Mode-Specific Content ── */}
      <div className="mt-8">
        {mode === "dashboard" && (
          <DashboardView
            workspace={notificationWorkspace}
            onSelectHistoryItem={handleSelectHistoryItem}
          />
        )}
        {mode === "results" && (
          <ResultsView
            workspace={workspace}
            onSelectHistoryItem={handleSelectHistoryItem}
          />
        )}
        {mode === "notifications" && <NotificationsView workspace={notificationWorkspace} />}
        {mode === "billing" && <div className="space-y-5">
          <BillingView workspace={workspace} billing={billing} billingNotice={billingNotice}
            payingInvoiceId={payingInvoiceId} onPayNow={handleStartPortalPayment} />
          {workspace.viewer.role === "parent" && billing?.selectedStudentId === resolvedStudentId && resolvedStudentId &&
            <OptionalContributions key={`${workspace.viewer.userId}:${workspace.school.id}:${resolvedStudentId}`}
              studentId={resolvedStudentId as Id<"students">} />}
        </div>}
      </div>
    </div>
  );
}

/* ─── Greeting Bar ─────────────────────────────────────────── */

function PortalGreetingBar({
  mode,
  workspace,
  selectedStudent,
  onSelectStudent,
}: {
  mode: PortalWorkspaceMode;
  workspace: PortalWorkspaceData;
  selectedStudent: PortalWorkspaceData["selectedStudent"];
  onSelectStudent: (studentId: string) => void;
}) {
  const viewerFirstName = workspace.viewer.name.split(" ")[0];
  const title = mode === "notifications" ? "School updates" : mode === "billing" ? "Fees & payments" : mode === "results" ? "Result history" : selectedStudent?.name ?? "No child linked";
  const description = selectedStudent && [mode !== "dashboard" ? selectedStudent.name : null, selectedStudent.className, selectedStudent.admissionNumber, selectedStudent.schoolName].filter(Boolean).join(" · ");

  return (
    <div className="space-y-4">
      <PageHeader tone="first-bell" title={title} description={description ?? undefined}
        eyebrow={mode === "dashboard" ? `${getGreeting()}, ${viewerFirstName}` : "Family portal"} />
      {workspace.students.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {workspace.students.map((student) => (
              <button
                key={student.studentId}
                type="button"
                onClick={() => onSelectStudent(student.studentId)}
                aria-pressed={student.isActive}
                className={student.isActive ? workspacePrimaryClass : workspaceControlClass}
              >
                <span>{student.name.split(" ")[0]}</span>
                <span className="ml-1 text-[10px] opacity-80">
                  · {student.schoolName} · {student.enrollmentState === "active" ? "Current" : "History"}
                </span>
              </button>
            ))}
          </div>
      )}

      {(workspace.activeSession || workspace.activeTerm) && (
        <p className="text-xs font-medium text-ui-fg-muted">
          {workspace.activeSession?.name}
          {workspace.activeSession && workspace.activeTerm && " · "}
          {workspace.activeTerm?.name}
          {" · "}
          {workspace.school.name}
        </p>
      )}
    </div>
  );
}

function HistoricalReviewNotice() {
  return <p role="status" className="rounded-xl border border-ui-border bg-ui-surface p-4 text-sm text-ui-fg">Historical report needs school review.</p>;
}

/* ─── Dashboard View ───────────────────────────────────────── */

function DashboardView({
  workspace,
  onSelectHistoryItem,
}: {
  workspace: PortalWorkspaceData;
  onSelectHistoryItem: (item: PortalHistoryItem) => void;
}) {
  const reportCard = selectedIssuedReport(workspace);
  const summary = reportCard?.summary;
  const studentFirstName = workspace.selectedStudent?.name.split(" ")[0] ?? "Your child";
  const notifications = visibleNotifications(workspace);
  const hasReminder = notifications.some(isResultReminder);
  const [correctionTarget, setCorrectionTarget] = useState<"own" | "child" | null>(null);

  return (
    <div className="flex flex-col gap-6">
      {/* ── Term Snapshot ── */}
      <section className="space-y-4 rounded-xl border border-ui-border bg-ui-surface p-4 sm:p-5">
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
          <div>
            <h2 className="text-lg font-bold text-ui-fg">Term snapshot</h2>
            {workspace.selectedReportNeedsReview ? (
              <div className="mt-2"><HistoricalReviewNotice /></div>
            ) : workspace.selectedReportMode === "narrative" ? (
              <p className="mt-2 text-sm text-ui-fg-muted">{workspace.selectedNarrativeReport ? "Progress report available." : "Report not ready. The school has not published this term's progress report yet."}</p>
            ) : summary ? (
              <p className="mt-2 text-[15px] leading-relaxed text-ui-fg-muted">
                {studentFirstName} scored an average of{" "}
                <span className="font-bold text-ui-fg">{formatScore(summary.averageScore)}%</span>
                {" "}across{" "}
                <span className="font-bold text-ui-fg">{summary.recordedSubjects}</span>
                {" "}subjects
                {reportCard ? ` in ${reportCard.termName}` : ""}.

              </p>
            ) : (
              <p className="mt-2 text-sm text-ui-fg-muted">
                {selectedResultMessage(workspace.selectedResultState)}
              </p>
            )}
          </div>
          {(reportCard || workspace.selectedNarrativeReport) && (
            <Link
              href={buildPortalHref("/report-cards", {
                studentId: workspace.selectedStudentId,
                sessionId: workspace.selectedSessionId,
                termId: workspace.selectedTermId,
              })}
              className={`${workspacePrimaryClass} shrink-0`}
            >
              Full report
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>

        {/* Mini subject table */}
        {reportCard && reportCard.results.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-ui-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ui-border bg-ui-surface-subtle">
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-ui-fg-muted">Subject</th>
                  <th className="px-4 py-2.5 text-right text-xs font-semibold text-ui-fg-muted">Score</th>
                  <th className="px-4 py-2.5 text-right text-xs font-semibold text-ui-fg-muted">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ui-border">
                {reportCard.results.slice(0, 5).map((result) => (
                  <tr key={result.subjectId} className="hover:bg-ui-surface-subtle transition-colors">
                    <td className="px-4 py-2.5 font-medium text-ui-fg">{result.subjectName}</td>
                    <td className="px-4 py-2.5 text-right font-bold text-ui-fg tabular-nums">{formatScore(result.total)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold" style={{color: resolveGradeColor(result.gradeLetter, reportCard.gradingPolicy?.bands ?? [])}}>{result.gradeLetter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {reportCard.results.length > 5 && (
              <div className="border-t border-ui-border px-4 py-2 text-center">
                <Link
                  href={buildPortalHref("/report-cards", {
                    studentId: workspace.selectedStudentId,
                    sessionId: workspace.selectedSessionId,
                    termId: workspace.selectedTermId,
                  })}
                  className="text-xs font-semibold text-ui-fg-muted hover:text-ui-fg transition-colors cursor-pointer"
                >
                  +{reportCard.results.length - 5} more subjects →
                </Link>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── Bottom Two-Column ── */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* Recent Results */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-ui-fg">Recent reports</h2>
            <Link
              href={buildPortalHref("/results", { studentId: workspace.selectedStudentId })}
              className="text-sm font-semibold text-ui-fg-muted hover:text-ui-fg transition-colors cursor-pointer"
            >
              See all →
            </Link>
          </div>
          <div className="space-y-1">
            {workspace.history.slice(0, 3).map((item) => (
              <button
                key={`${item.sessionId}-${item.termId}`}
                type="button"
                onClick={() => onSelectHistoryItem(item)}
                className="group flex w-full items-center justify-between rounded-lg px-3 py-3 text-left transition-colors hover:bg-ui-surface-subtle cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ui-surface-subtle text-xs font-bold text-ui-fg-muted tabular-nums">
                    {item.mode === "needs_review" ? "?" : item.mode === "narrative" ? (item.issued ? "✓" : "·") : formatScore(item.averageScore)}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ui-fg">{item.termName}</p>
                    <p className="text-xs text-ui-fg-muted">{item.sessionName}{item.mode === "needs_review" ? " · Needs school review" : item.mode === "narrative" ? ` · ${item.issued ? "Report available" : "Report not ready"}` : ""}</p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-ui-fg-muted group-hover:text-ui-fg transition-colors" />
              </button>
            ))}
            {workspace.history.length === 0 && (
              <p className="py-4 text-sm text-ui-fg-muted text-center">No published results yet.</p>
            )}
          </div>
        </section>

        {/* Updates */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-ui-fg">Updates</h2>
            {(hasReminder || notifications.length > 3) && (
              <Link href={buildPortalHref("/notifications", { studentId: workspace.selectedStudentId })}
                className="inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-ui-accent-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">
                {hasReminder ? <StatusBadge label="Report reminder" tone="warning" /> : "See all →"}
              </Link>
            )}
          </div>
          <div className="space-y-3">
            {notifications.slice(0, 3).map((n) => (
              <NotificationRow key={n.id} notification={n} />
            ))}
            {notifications.length === 0 && (
              <p className="py-4 text-sm text-ui-fg-muted text-center">No updates yet.</p>
            )}
          </div>
        </section>
      </div>
      {workspace.viewer.role === "parent" && <section aria-label="Parent and child profile" className="border-t border-ui-border pt-4">
        <h2 className="text-lg font-extrabold">Profiles</h2>
        <p className="mt-2 text-sm text-ui-fg-muted">{workspace.viewer.name} · {workspace.selectedStudent?.name ?? "No child selected"}</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button className="text-sm font-semibold underline" onClick={() => setCorrectionTarget(correctionTarget === "own" ? null : "own")}>Correct my details</button>
          {workspace.selectedStudent?.enrollmentState === "active" && <button className="text-sm font-semibold underline" onClick={() => setCorrectionTarget(correctionTarget === "child" ? null : "child")}>Correct this child&apos;s profile</button>}
        </div>
        {correctionTarget && <ProfileCorrections key={`${workspace.viewer.userId}:${workspace.school.id}:${workspace.selectedStudentId}:${correctionTarget}`} schoolId={workspace.school.id as Id<"schools">} studentId={correctionTarget === "child" && workspace.selectedStudentId ? workspace.selectedStudentId as Id<"students"> : undefined} />}
      </section>}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────── */
/*  Report Card Layout (PRESERVED — approved in prior session) */
/* ──────────────────────────────────────────────────────────── */

export function PortalReportCardLayout({
  workspace,
  onSelectHistoryItem,
  onSelectStudent,
  preferredKind = "full_term",
}: {
  workspace: PortalWorkspaceData;
  onSelectHistoryItem: (item: PortalHistoryItem) => void;
  onSelectStudent: (studentId: string) => void;
  preferredKind?: ReportReleaseKind;
}) {
  const { selectedStudentId, selectedSessionId, selectedTermId, selectedReportMode } = workspace;
  const schoolId = workspace.school?.id;
  const period = schoolId && selectedStudentId && selectedSessionId && selectedTermId ? {
    schoolId: schoolId as Id<"schools">,
    studentId: selectedStudentId as Id<"students">,
    sessionId: selectedSessionId as Id<"academicSessions">,
    termId: selectedTermId as Id<"academicTerms">,
  } : null;
  const recordExport = useResultView(period && selectedReportMode === "narrative" && workspace.selectedNarrativeReport &&
    !workspace.selectedReportNeedsReview && workspace.selectedResultState === "released" ? { ...period, reportKind: "narrative" } : null);

  return (
    <div className="portal-report-layout lg:h-full lg:min-h-0 lg:overflow-hidden print:h-auto print:overflow-visible flex flex-col bg-ui-surface-subtle">
      <div className="portal-report-shell flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden print:block print:overflow-visible">
        {/* Sidebar Bucket - Management & Navigation */}
        <aside className="portal-report-sidebar print:hidden lg:w-[460px] lg:h-full lg:overflow-y-auto border-r border-ui-border bg-ui-surface custom-scrollbar flex flex-col lg:order-1 pt-6 pb-10">
          <div className="space-y-8">
            <div className="space-y-6 px-5">
              <div>
                <PageHeader tone="first-bell" eyebrow="Family portal" title="Report cards" />
                <p className="mt-1 text-sm text-ui-fg-muted">
                  Select a child and term to view their academic records.
                </p>
              </div>

              {workspace.students.length > 1 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-ui-fg-muted">
                    Select Child
                  </p>
                  <div className="grid gap-2">
                    {workspace.students.map((student) => (
                      <button
                        key={student.studentId}
                        onClick={() => onSelectStudent(student.studentId)}
                        aria-pressed={student.isActive}
                        className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition text-sm ${
                          student.isActive
                            ? "border-ui-border bg-ui-surface-subtle font-bold text-ui-fg shadow-sm"
                            : "border-ui-border bg-ui-surface font-medium text-ui-fg-muted hover:border-ui-border"
                        }`}
                      >
                        <span>
                          <span className="block">{student.name}</span>
                          <span className="mt-0.5 block text-xs font-medium text-ui-fg-muted">
                            {student.schoolName} · {student.className} · {student.enrollmentState === "active" ? "Current enrollment" : "Historical enrollment"}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-ui-fg-muted">
                  Full-term and narrative reports
                </p>
                <div className="grid gap-2">
                  {workspace.history.slice(0, 6).map((item) => {
                    const isActive =
                      item.sessionId === workspace.selectedSessionId &&
                      item.termId === workspace.selectedTermId;

                    return (
                      <button
                        key={`${item.sessionId}-${item.termId}`}
                        onClick={() => onSelectHistoryItem(item)}
                        className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition text-sm ${
                          isActive
                            ? "border-ui-border bg-ui-surface-subtle shadow-sm"
                            : "border-ui-border bg-ui-surface hover:border-ui-border"
                        }`}
                      >
                        <div>
                          <p className={`font-bold ${isActive ? "text-ui-fg" : "text-ui-fg"}`}>
                            {item.sessionName} · {item.termName}
                          </p>
                          <p className="mt-0.5 text-xs text-ui-fg-muted">
                            {item.mode === "needs_review" ? item.note : item.className}
                          </p>
                        </div>
                        <span className={`rounded-xl px-2.5 py-1 text-[11px] font-extrabold ${
                          isActive ? "bg-ui-surface-subtle text-ui-fg" : "bg-ui-surface-subtle text-ui-fg-muted"
                        }`}>
                          {item.mode === "needs_review" ? "Needs school review" : item.mode === "narrative" ? (item.issued ? "Report available" : "Not ready") : formatScore(item.averageScore)}
                        </span>
                      </button>
                    );
                  })}
                  {workspace.history.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle p-4 text-center text-sm text-ui-fg-muted">
                      No full-term or narrative reports published yet.
                    </div>
                  )}
                </div>
              </div>
              {selectedStudentId && selectedSessionId && <MidtermHistory studentId={selectedStudentId as Id<"students">} sessionId={selectedSessionId as Id<"academicSessions">} />}
            </div>
          </div>
        </aside>

        {/* Main Content Bucket - The Report Card Sheet */}
        <section aria-label="Report preview" className="portal-report-preview flex-1 min-w-0 lg:h-full lg:overflow-y-auto custom-scrollbar p-3.5 sm:p-5 lg:p-8 lg:order-2">
          <div className="mx-auto animate-in fade-in slide-in-from-bottom-4 duration-700 pb-20 print:pb-0">
            {workspace.selectedReportMode === "narrative" && !workspace.selectedReportNeedsReview ? (
              workspace.selectedNarrativeReport ? <>
                <div className="rc-no-print mx-auto mb-4 flex justify-end print:hidden" style={{ maxWidth: "210mm" }}><button type="button" className={workspacePrimaryClass} onClick={() => { recordExport(); window.print(); }}>Print issued report</button></div>
                <NarrativeReport report={workspace.selectedNarrativeReport} />
              </> : <div className="mx-auto rounded-xl border border-ui-border bg-ui-surface p-6 text-ui-fg" style={{ maxWidth: "210mm" }}><h2 className="font-bold">Report not ready</h2><p className="mt-2">The school has not published this term&apos;s progress report yet.</p></div>
            ) : selectedStudentId && selectedSessionId && selectedTermId ? (
              <ReleasedTermReports
                key={`${selectedStudentId}:${selectedSessionId}:${selectedTermId}:${preferredKind}`}
                studentId={selectedStudentId as Id<"students">}
                sessionId={selectedSessionId as Id<"academicSessions">}
                termId={selectedTermId as Id<"academicTerms">}
                preferredKind={preferredKind}
                renderFullTerm={report => <IssuedReportCard reportCard={report} receipt={period ? { ...period, reportKind: "graded" } : null} backHref={buildPortalHref("/results", { studentId: selectedStudentId })} />}
                empty={workspace.selectedReportNeedsReview ? <HistoricalReviewNotice /> : <p className="p-4 text-ui-fg">{selectedResultMessage(workspace.selectedResultState)}</p>}
              />
            ) : (
              <div className="mx-auto px-4 py-6 md:px-6" style={{ maxWidth: "210mm" }}>
                <div className="rounded-2xl border border-ui-border bg-ui-surface p-4 text-base text-ui-fg">
                  {selectedResultMessage(workspace.selectedResultState)}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function IssuedReportCard({ reportCard, backHref, receipt }: { reportCard: ReportCardSheetData; backHref: string; receipt: Parameters<typeof useResultView>[0] }) {
  const onExport = useResultView(receipt);
  const [viewMode, setViewMode] = useState<"digital" | "print">("digital");
  const [printWarning, setPrintWarning] = useState(false);
  const reportCards = useMemo(() => [reportCard], [reportCard]);
  const changeView = (mode: "digital" | "print") => {
    if (mode === "print" && reportCard.scoringPolicyWarning) setPrintWarning(true);
    else setViewMode(mode);
  };

  return (
    <>
      {reportCard.scoringPolicyWarning && <p className="rc-no-print mx-auto mb-3 max-w-6xl rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg" role="status">The school updated scoring settings after this report was issued. This copy has not changed. Contact the school if you need confirmation of updated results.</p>}
      <div className="rc-no-print mb-4 rounded-xl border border-ui-border bg-ui-surface px-2 [&_h1]:!text-ui-fg [&_p]:!text-ui-fg-muted">
        <ReportCardToolbar
          studentName={reportCard.student.name}
          backHref={backHref}
          viewMode={viewMode}
          onViewModeChange={changeView}
          onPrint={() => changeView("print")}
          hidePrintAction={viewMode === "print"}
        />
      </div>
      {printWarning && reportCard.scoringPolicyWarning && (
        <ReportScoringPrintWarning
          message="The school updated scoring settings after this report was issued. This copy has not changed."
          action="preview"
          onCancel={() => setPrintWarning(false)}
          onContinue={() => { setPrintWarning(false); setViewMode("print"); }}
        />
      )}
      {viewMode === "digital" ? (
        <ReportCardDigitalView reportCard={reportCard} />
      ) : (
        <ReportCardPdfPrintView reportCards={reportCards} mode="single" allowLayoutControls={false} onExport={onExport} />
      )}
    </>
  );
}

/* ─── Results View ─────────────────────────────────────────── */

function ResultsView({ workspace }: { workspace: PortalWorkspaceData; onSelectHistoryItem: (item: PortalHistoryItem) => void }) {
  const issued = selectedIssuedReport(workspace) || workspace.selectedNarrativeReport;
  return <div className="space-y-4">
    {workspace.selectedReportNeedsReview ? <HistoricalReviewNotice /> : !issued && <p className="text-sm text-ui-fg-muted">{workspace.selectedReportMode === "narrative" ? "Report not ready." : selectedResultMessage(workspace.selectedResultState)}</p>}
    {issued && <Link className="inline-flex rounded-lg bg-ui-accent px-4 py-2 text-sm text-ui-accent-contrast" href={buildPortalHref("/report-cards", { studentId: workspace.selectedStudentId, sessionId: workspace.selectedSessionId, termId: workspace.selectedTermId, resultKind: "end_of_term" })}>{workspace.selectedNarrativeReport ? "Open progress report" : "Open report card"}</Link>}
    {workspace.selectedStudentId ? <PublishedResults key={workspace.selectedStudentId} studentId={workspace.selectedStudentId as Id<"students">} initialSessionId={workspace.selectedSessionId as Id<"academicSessions"> | null} /> : <p>Select a child to see published reports.</p>}
  </div>;
}
/* ─── Billing View ─────────────────────────────────────────── */

function BillingView({
  workspace,
  billing,
  billingNotice,
  payingInvoiceId,
  onPayNow,
}: {
  workspace: PortalWorkspaceData;
  billing: PortalBillingData | undefined;
  billingNotice: { message: string; reference?: string; studentId: string } | null;
  payingInvoiceId: string | null;
  onPayNow: (
    invoice: PortalBillingInvoice,
    options: PortalCheckoutOptions,
  ) => Promise<void>;
}) {
  const [reviewInvoiceId, setReviewInvoiceId] = useState<string>();
  const [savingAddOns, setSavingAddOns] = useState(false);
  const toggleAddOn = useMutation(api.functions.portal.togglePortalInvoiceOptionalItem);
  if (billing === undefined) {
    return (
      <div className="animate-pulse space-y-6">
        <div className="h-8 w-48 rounded bg-ui-surface-subtle" />
        <div className="h-40 rounded-2xl bg-ui-surface-subtle" />
      </div>
    );
  }

  const activeBills = billing.invoices.filter(invoice => invoice.status !== "cancelled" && invoice.status !== "draft");
  const summaryCurrency = activeBills[0]?.currency ?? billing.settings.defaultCurrency;
  let discountCents = 0;
  let waiverCents = 0;
  for (const invoice of activeBills) {
    if (invoice.currency !== summaryCurrency) continue;
    discountCents += Math.round(invoice.discountAmount * 100);
    waiverCents += Math.round(invoice.waiverAmount * 100);
  }
  const savingsLabel = discountCents > 0 ? (waiverCents > 0 ? "discounts and waivers" : "discounts") : "waivers";
  const studentName = workspace.selectedStudent?.name ?? "your child";
  const reviewInvoice = billing.settings.oldestFirstReviewAvailable ? billing.invoices.find(invoice => invoice.invoiceId === reviewInvoiceId &&
    invoice.studentId === billing.selectedStudentId && invoice.balanceDue > 0) : undefined;

  return (
    <div className="space-y-8">
      <WorkspacePanel title="Fee summary" compact>
        <p className="px-4 py-3 text-sm text-ui-fg-muted sm:px-5">
          {billing.studentSummary.outstandingBalance > 0 ? (
            <>
              {studentName} has{" "}
              <span className="font-bold text-status-warning-fg">
                {formatMoney(billing.studentSummary.outstandingBalance, summaryCurrency)}
              </span>{" "}
              outstanding across {billing.studentSummary.invoiceCount} invoice
              {billing.studentSummary.invoiceCount !== 1 ? "s" : ""}.
            </>
          ) : (
            <>
              <span className="font-semibold text-status-success-fg">No outstanding balance</span> for {studentName}.
            </>
          )}
          {billing.studentSummary.totalPaid > 0 && <> {formatMoney(billing.studentSummary.totalPaid, summaryCurrency)} paid so far.</>}
          {discountCents + waiverCents > 0 && <> {formatMoney((discountCents + waiverCents) / 100, summaryCurrency)} in {savingsLabel} applied.</>}
        </p>
      </WorkspacePanel>

      {billingNotice?.studentId === billing.selectedStudentId && billingNotice && (
        <div role="status" className="rounded-xl border border-[var(--melo-status-error-border)] bg-[var(--melo-status-error-bg)] px-4 py-3 text-sm font-medium text-[var(--melo-status-error-fg)]">
          <p>{billingNotice.message}</p>
          {billingNotice.reference && <Link className="inline-flex min-h-11 items-center underline" href={buildPortalHref("/payments/paystack/return", { reference: billingNotice.reference, studentId: billingNotice.studentId })}>Check original payment</Link>}
        </div>
      )}

      {reviewInvoice && <OldestFirstCheckoutReview key={reviewInvoice.invoiceId}
        invoiceId={reviewInvoice.invoiceId as Id<"studentInvoices">} currency={reviewInvoice.currency} busy={payingInvoiceId !== null || savingAddOns}
        onClose={() => setReviewInvoiceId(undefined)} onPay={async options => { setReviewInvoiceId(undefined); await onPayNow(reviewInvoice, options); }} />}
      {/* Invoices */}
      {billing.invoices.length > 0 ? (
        <section aria-labelledby="portal-bills-title" className="space-y-4">
          <h2 id="portal-bills-title" className="text-lg font-extrabold">Bills</h2>
          {billing.invoices.map((invoice) => {
            const open = ["issued", "overdue", "partially_paid"].includes(invoice.status);
            const canChangeAddOns = open && workspace.viewer.role === "parent";
            const requiredItems = invoice.lineItems.filter(item => !item.isOptional);
            const addOns = invoice.lineItems.filter(item => item.isOptional && (canChangeAddOns || item.isSelected));
            const payable = invoice.balanceDue > 0 && open;
            const canReview = payable && billing.settings.oldestFirstReviewAvailable;
            const canStartReview = canReview && billing.settings.oldestFirstRequired &&
              billing.settings.allowOnlinePayments && billing.settings.preferredProvider === "paystack";
            const showDirectCheckout = payable && invoice.canPayOnline && !billing.settings.oldestFirstRequired;
            const hasOnlineAction = canStartReview || showDirectCheckout;
            return <div key={invoice.invoiceId} className="overflow-hidden rounded-xl border border-ui-border">
              {/* Invoice header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-ui-border bg-ui-surface-subtle px-4 py-4 sm:px-5">
                <div>
                  <h3 className="text-base font-bold text-ui-fg">{invoice.feePlanName}</h3>
                  <p className="mt-0.5 text-xs text-ui-fg-muted">
                    {invoice.invoiceNumber}{invoice.status !== "cancelled" && ` · Due ${formatDate(invoice.dueDate)}`}
                  </p>
                </div>
                {invoice.status === "paid" ? <StatusBadge paymentStatus="paid" />
                  : invoice.status === "partially_paid" ? <StatusBadge paymentStatus="part_paid" />
                  : invoice.status === "overdue" ? <StatusBadge paymentStatus="unpaid" label="Overdue" />
                  : invoice.status === "issued" && invoice.balanceDue > 0 ? <StatusBadge paymentStatus="unpaid" label="Issued" />
                  : <StatusBadge label={{ cancelled: "Cancelled", draft: "Draft", issued: "Issued", waived: "Waived" }[invoice.status]} />}
              </div>

              {/* Line items — receipt style */}
              {requiredItems.length > 0 && (
                <div className="divide-y divide-ui-border px-5">
                  {requiredItems.map((item) => (
                    <div key={item.id} className="flex items-center justify-between py-3 text-sm">
                      <span className="text-ui-fg-muted">{item.label}</span>
                      <span className="font-semibold text-ui-fg tabular-nums">
                        {formatMoney(item.amount, invoice.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {addOns.length > 0 && <div className="border-t border-ui-border px-5 py-3">
                <InvoiceAddOns items={addOns.map(item => ({
                  id: item.id, label: item.label, price: formatMoney(item.amount, invoice.currency), selected: item.isSelected,
                  blockedReason: item.amount < 0 ? "This add-on can’t be changed here."
                    : item.isSelected && Math.round(item.amount * 100) > Math.round(invoice.balanceDue * 100)
                      ? (invoice.amountPaid > 0 ? "Removing this would make the bill less than the amount already paid."
                        : "Removing this would make the bill less than its discounts and waivers.") : undefined,
                }))} disabled={payingInvoiceId !== null || savingAddOns} onChange={canChangeAddOns ? async (lineItemId, isSelected) => {
                  setSavingAddOns(true);
                  try {
                    await toggleAddOn({ invoiceId: invoice.invoiceId as Id<"studentInvoices">, lineItemId, isSelected });
                  } catch (error) {
                    return getUserFacingErrorMessage(error, "The add-on change wasn’t confirmed. Check this bill before trying again.");
                  } finally {
                    setSavingAddOns(false);
                  }
                } : undefined} />
              </div>}

              {/* Totals */}
              <div className="border-t border-ui-border bg-ui-surface-subtle px-5 py-4 space-y-2">
                {(invoice.discountAmount > 0 || invoice.waiverAmount > 0) && <>
                  <div className="flex justify-between text-sm">
                    <span className="text-ui-fg-muted">Subtotal</span>
                    <span className="font-semibold tabular-nums">{formatMoney(invoice.subtotal, invoice.currency)}</span>
                  </div>
                  {([["Discount", invoice.discountAmount], ["Waiver", invoice.waiverAmount]] as const).map(([label, amount]) => amount > 0 && (
                    <div className="flex justify-between text-sm" key={label}>
                      <span className="text-ui-fg-muted">{label}</span>
                      <span className="font-semibold text-status-success-fg tabular-nums">−{formatMoney(amount, invoice.currency)}</span>
                    </div>
                  ))}
                </>}
                <div className="flex justify-between text-sm">
                  <span className="text-ui-fg-muted">Total</span>
                  <span className="font-bold text-ui-fg tabular-nums">
                    {formatMoney(invoice.totalAmount, invoice.currency)}
                  </span>
                </div>
                {invoice.amountPaid > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-ui-fg-muted">Paid</span>
                    <span className="font-semibold text-status-success-fg tabular-nums">
                      −{formatMoney(invoice.amountPaid, invoice.currency)}
                    </span>
                  </div>
                )}
                {invoice.status === "cancelled" ? <p className="border-t border-dashed border-[var(--melo-border)] pt-2 text-sm text-[var(--melo-fg-muted)]">
                  The school cancelled this bill. You do not need to pay it.
                </p> : <div className="flex justify-between text-[15px] pt-2 border-t border-dashed border-ui-border">
                  <span className="font-semibold text-ui-fg">Balance due</span>
                  <span className="font-bold text-ui-fg tabular-nums">
                    {formatMoney(invoice.balanceDue, invoice.currency)}
                  </span>
                </div>}
              </div>

              {showDirectCheckout && (
                <PortalInvoiceCheckoutCard
                  invoice={invoice}
                  allowPartialPayments={billing.settings.allowPartialPayments !== false}
                  isPaying={payingInvoiceId === invoice.invoiceId}
                  disabled={payingInvoiceId !== null || savingAddOns}
                  onPayNow={onPayNow}
                />
              )}
              {canReview && (
                <div className="px-4 py-3 sm:px-5">
                  <button className={canStartReview ? `${workspacePrimaryClass} w-full sm:w-auto sm:min-w-32` : workspaceControlClass}
                    type="button" disabled={payingInvoiceId !== null || savingAddOns} onClick={() => setReviewInvoiceId(invoice.invoiceId)}>
                    {canStartReview ? (payingInvoiceId === invoice.invoiceId ? "Opening Paystack…" : "Pay now") : "View unpaid fees"}
                  </button>
                </div>
              )}
              {payable && (!hasOnlineAction || invoice.paymentInstructions) && (
                <div className="px-4 pb-3 sm:px-5">
                  <InvoicePaymentInstructions instructions={invoice.paymentInstructions} reference={invoice.invoiceNumber} payable={payable}
                    presentation={hasOnlineAction ? "disclosure" : "inline"} />
                </div>
              )}
            </div>;
          })}
        </section>
      ) : (
        <div className="rounded-2xl border border-dashed border-ui-border py-12 text-center text-sm text-ui-fg-muted">
          No invoices for {studentName} right now.
        </div>
      )}

      {/* Payment history */}
      {billing.payments.length > 0 && (
        <WorkspacePanel title="Payment history" compact>
          <ul className="divide-y divide-ui-border border-t border-ui-border">
            {billing.payments.map((payment) => {
              const isSplit = payment.routingMode === "mode_b_split";
              const billCount = isSplit ? payment.allocationSplit?.length ?? 0 : 0;
              const serviceFee = isSplit ? payment.portalServiceFeeKobo ?? 0 : 0;
              const method = payment.provider && payment.provider !== "manual" ? payment.provider : payment.paymentMethod;
              const methodLabel = method.replaceAll("_", " ").replace(/^\w/, initial => initial.toUpperCase());
              return (
                <li key={payment.paymentId} className="px-4 py-3 sm:px-5">
                  <div className="grid grid-cols-2 items-start gap-2 text-sm sm:gap-4">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <p className="font-bold text-ui-fg">
                        {billCount > 0 ? `${billCount} ${billCount === 1 ? "bill" : "bills"}` : payment.invoiceNumber}
                      </p>
                      <p className="mt-1 text-xs text-ui-fg-muted tabular-nums">
                        {formatDate(payment.receivedAt)} · {methodLabel}
                      </p>
                    </div>
                    <div className="min-w-0 text-right [overflow-wrap:anywhere]">
                      <p className="font-bold text-status-success-fg tabular-nums">{formatMoney(payment.amountApplied, summaryCurrency)}</p>
                      <p className="mt-1 text-xs text-ui-fg-muted">Applied to school fees</p>
                    </div>
                  </div>
                  {serviceFee > 0 && (
                    <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ui-fg-muted">
                      <div className="flex flex-wrap gap-x-1">
                        <dt>Paid:</dt>
                        <dd className="font-semibold text-ui-fg tabular-nums">
                          {formatMoney((payment.grossAmountKobo ?? Math.round(payment.amountApplied * 100) + serviceFee) / 100, summaryCurrency)}
                        </dd>
                      </div>
                      <div className="flex flex-wrap gap-x-1">
                        <dt>Portal service fee:</dt>
                        <dd className="font-semibold text-ui-fg tabular-nums">{formatMoney(serviceFee / 100, summaryCurrency)}</dd>
                      </div>
                    </dl>
                  )}
                  {billCount > 0 && (
                    <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-ui-accent-fg underline underline-offset-2"
                      href={buildPortalHref("/payments/paystack/return", { reference: payment.reference, studentId: billing.selectedStudentId })}>
                      View itemized receipt
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </WorkspacePanel>
      )}
    </div>
  );
}

/* ─── Notifications View ───────────────────────────────────── */

function NotificationsView({ workspace }: { workspace: PortalWorkspaceData }) {
  return (
    <WorkspacePanel title="Recent notices" compact>
      {visibleNotifications(workspace).length > 0 ? (
        <div className="divide-y divide-ui-border px-2.5 min-[721px]:px-[15px]">
          {visibleNotifications(workspace).map((n) => (
            <NotificationRow key={n.id} notification={n} />
          ))}
        </div>
      ) : (
        <p className="px-4 pb-4 text-sm text-ui-fg-muted">No school updates yet.</p>
      )}
    </WorkspacePanel>
  );
}

/* ─── Shared: Notification Row ─────────────────────────────── */

function NotificationRow({ notification }: { notification: PortalNotificationItem }) {
  const dotColor = {
    info: "bg-status-info-border",
    success: "bg-status-success-border",
    warning: "bg-status-warning-border",
  } as const;

  const content = (
    <div className="group flex items-start gap-3 rounded-lg px-3 py-3 transition-colors hover:bg-ui-surface-subtle">
      <div aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dotColor[notification.tone]}`} />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ui-fg">{notification.title}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-ui-fg-muted">{notification.body}</p>
      </div>
      {notification.href && (
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-ui-fg-muted group-hover:text-ui-fg transition-colors" />
      )}
    </div>
  );

  if (!notification.href) {
    return content;
  }

  return (
    <Link href={notification.href} className="block cursor-pointer">
      {content}
    </Link>
  );
}
