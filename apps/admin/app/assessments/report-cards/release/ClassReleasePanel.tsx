"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { appToast } from "@school/shared/toast";
import type { ReportCardBatchStudent } from "@school/shared";
import { StatusBadge, WorkspacePanel, WorkspacePriority, workspaceControlClass, workspaceIdentityLinkClass, workspacePrimaryClass } from "@school/ui";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Mail,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { formatChangedArea } from "../components/certificationLabels";
import { BulkCertification, certificationDisclosure } from "../components/BulkCertification";
import { HistoricalRecoveryPanel, type RecoveryPermissions } from "./HistoricalRecoveryPanel";
import { PublishWaveDialog, ReleaseWaveHistory, usePartialReleasePreview, waveStatuses, type PartialReleasePreview } from "./PartialRelease";
import {
  formatDateTimeInTimezone,
  parseWallClockInTimezone,
  suggestNextReleaseInput,
  utcDateString,
} from "@/commsSchedule";

const confirmation =
  "I reviewed this roster and understand that releasing it makes these reports visible to families.";
const restoreConfirmation =
  "I reviewed this student and want to restore them to the class release roster.";
const revokeConfirmation =
  "I understand that revoking this release hides these reports from families and cancels unsent parent emails.";

type Selection = { sessionId: string; termId: string; classId: string };
type Context = {
  school: string;
  session: string;
  term: string;
  klass: string;
  canRelease: boolean;
  canCancelScheduled?: boolean;
  canCertify?: boolean;
  canReviewWaves?: boolean;
  canExclude: boolean;
  canReleaseIndividual?: boolean;
  releasesPaused?: boolean;
  schoolTimezone?: string;
  defaultReleaseTime?: string;
  canRevokeRelease?: boolean;
  canSendParentEmails?: boolean;
};
type Release = {
  releasedAt: number;
  releasedByName?: string;
  eligibleCount: number;
  certifiedCount: number;
  excludedCount: number;
};
const button = workspaceControlClass;
type Readiness = FunctionReturnType<typeof api.functions.academic.resultPublication.getClassReadiness>;
type ReviewProps = { schoolId: Id<"schools">; selection: Selection; context: Context; releaseKind?: ReportReleaseKind; onSwitchToMidterm?: () => void };
type WorkspaceRoster = {
  students: ReportCardBatchStudent[];
  matches: (name: string, number: string) => boolean;
  studentHref: (studentId: string) => string;
  onOpenStudent: (id: string, href: string) => void;
  toolbar: ReactNode;
  bulkCertification: ReactNode;
};

function releaseArgs(schoolId: Id<"schools">, selection: Selection, releaseKind: ReportReleaseKind = "full_term") {
  return {
    schoolId,
    sessionId: selection.sessionId as Id<"academicSessions">,
    termId: selection.termId as Id<"academicTerms">,
    classId: selection.classId as Id<"classes">,
    releaseKind,
  };
}

type FilterTab = "all" | "attention" | "outdated" | "certified" | "excluded" | "published" | "ready_to_publish" | "pending";

const primaryButton = workspacePrimaryClass;
const secondaryButton = workspaceControlClass;
const amberLinkButton = `${workspaceControlClass} border-dashed !border-status-warning-border !text-status-warning-fg`;
const subtleLinkButton = workspaceControlClass;
const dangerButton = `${workspaceControlClass} !border-status-error-border !bg-status-error-bg !text-status-error-fg`;

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ReviewDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    previousFocus.current = document.activeElement as HTMLElement;
    ref.current?.querySelector<HTMLElement>("h2")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key !== "Tab" || !ref.current) return;
      const elements = [
        ...ref.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]",
        ),
      ];
      if (!elements.length) {
        event.preventDefault();
        return;
      }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          document.activeElement === ref.current.querySelector("h2") ||
          !ref.current.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !ref.current.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("keydown", keydown);
      previousFocus.current?.focus();
    };
  }, []);
  return (
    <div
      className="rc-no-print fixed inset-0 z-50 flex items-end justify-center bg-[color:var(--melo-scrim)] p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="presentation"
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="release-dialog-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-ui-border bg-ui-surface p-5 text-ui-fg shadow-2xl space-y-4 sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id="release-dialog-title"
            tabIndex={-1}
            className="text-lg font-bold tracking-tight text-ui-fg outline-none sm:text-xl"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ui-fg-muted transition hover:bg-ui-surface-subtle hover:text-ui-fg focus-visible:outline-2 focus-visible:outline-ui-accent-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ClassReleasePanel({ historical, ...props }: ReviewProps & {
  historical?: { published: boolean; permissions: RecoveryPermissions };
}) {
  const [recoveryRelease, setRecoveryRelease] = useState<{ count: number; observed: boolean } | null>(null);
  const args = releaseArgs(props.schoolId, props.selection, props.releaseKind);
  const closed = props.releaseKind !== "midterm_ca" ? historical : undefined;
  const readiness = useQuery(api.functions.academic.resultPublication.getClassReadiness, closed && !closed.published ? "skip" : args);
  if (closed?.published && recoveryRelease && !recoveryRelease.observed) {
    setRecoveryRelease({ ...recoveryRelease, observed: true });
  } else if (closed && !closed.published && recoveryRelease?.observed) {
    setRecoveryRelease(null);
  }
  if (closed && !closed.published && (!recoveryRelease || recoveryRelease.observed)) {
    const { schoolId, sessionId, termId, classId } = args;
    return <HistoricalRecoveryPanel scope={{ schoolId, sessionId, termId, classId }} permissions={closed.permissions}
      context={`${props.context.klass} · ${props.context.term} · ${props.context.session}`} releasesPaused={!!props.context.releasesPaused}
      onReleased={count => setRecoveryRelease({ count, observed: false })} />;
  }
  return <>
    {closed && recoveryRelease && <WorkspacePanel title="Class released" compact
      action={<StatusBadge label="Released" tone="success" />}>
      <p role="status" className="px-3 pb-3 text-sm text-ui-fg-muted">
        {recoveryRelease.count} {recoveryRelease.count === 1 ? "report" : "reports"} released to families. No emails were sent.
      </p>
    </WorkspacePanel>}
    {(!closed || closed.published) && (props.context.canReviewWaves
      ? <ActiveClassRelease {...props} readiness={readiness} />
      : <ClassReleaseReview {...props} readiness={readiness} />)}
  </>;
}

const noSelectedStudents: Id<"students">[] = [];

function ActiveClassRelease(props: ReviewProps & { readiness: Readiness | undefined }) {
  const { readiness } = props;
  const [refresh, setRefresh] = useState(false);
  const canPreview = readiness && (readiness.released?.releaseMode === "partial" || (
    !readiness.released && readiness.activePublication?.status !== "scheduled" &&
    readiness.rows.some(row => row.status === "certified") && readiness.rows.some(row => row.status === "blocked")
  ));
  const preview = usePartialReleasePreview(canPreview ? {
    ...releaseArgs(props.schoolId, props.selection, props.releaseKind),
    // Omitted and empty selections both read the roster. Swap subscriptions to request a fresh read.
    ...(refresh ? { studentIds: noSelectedStudents } : {}),
  } : null);
  return <ClassReleaseReview {...props} wavePreview={preview instanceof Error ? null : preview} onRefreshWaves={() => setRefresh(value => !value)} />;
}

export function ClassReleaseReview({
  schoolId,
  selection,
  context,
  readiness,
  workspace,
  releaseKind = "full_term",
  onSwitchToMidterm,
  wavePreview,
  onRefreshWaves,
}: ReviewProps & { readiness: Readiness | undefined; workspace?: WorkspaceRoster; wavePreview?: PartialReleasePreview | null; onRefreshWaves?: () => void }) {
  const args = releaseArgs(schoolId, selection, releaseKind);
  const coverage = releaseKind === "full_term" ? readiness?.examCoverageSummary : null;
  const incompleteExams = coverage?.status === "partial" || coverage?.status === "none_entered";
  const reportType = releaseKind === "midterm_ca" ? "Midterm / CA Progress Report (Excludes Final Exam)" : "Full-Term Report Card";
  const acknowledgement = incompleteExams ? "I reviewed the roster and understand that this Full-Term release includes blank exam scores and will be visible to families." : confirmation;
  const release = useMutation(api.functions.academic.resultPublication.releaseClassResults);
  const cancelScheduled = useMutation(
    api.functions.academic.resultPublication.cancelScheduledClassRelease,
  );
  const revokeRelease = useMutation(
    api.functions.academic.resultPublication.revokeClassRelease,
  );
  const exclude = useMutation(api.functions.academic.resultPublication.excludeStudent);
  const restore = useMutation(api.functions.academic.resultPublication.restoreExcludedStudent);
  const releaseStudent = useMutation(api.functions.academic.resultPublication.releaseExcludedStudent);

  const schoolTimezone = context.schoolTimezone || "Africa/Lagos";
  const defaultReleaseTime = context.defaultReleaseTime || "08:00";
  const canSendParentEmails = releaseKind === "full_term" && (context.canSendParentEmails ?? true);
  const canRevoke = Boolean(context.canRevokeRelease || readiness?.canRevokeRelease);

  const [dialog, setDialog] = useState<"release" | "exclude" | "restore" | "revoke" | "individual" | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [openedExclusionId, setOpenedExclusionId] =
    useState<Id<"classResultExclusions"> | null>(null);
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const [releaseMode, setReleaseMode] = useState<"immediate" | "cooldown" | "scheduled">(
    "immediate",
  );
  const [scheduledDateTime, setScheduledDateTime] = useState("");
  const [notifyParents, setNotifyParents] = useState(canSendParentEmails);
  const [showMissingParents, setShowMissingParents] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [staleKey, setStaleKey] = useState<string | null>(null);
  const [savedRelease, setSavedRelease] = useState<Release | null>(null);
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  const [clearedKey, setClearedKey] = useState<string | null>(null);
  const [notifyFamily, setNotifyFamily] = useState(false);
  const individualReview = useQuery(api.functions.academic.resultPublication.getIndividualReleaseReview,
    dialog === "individual" && openedExclusionId && context.canReleaseIndividual
      ? { ...args, exclusionId: openedExclusionId } : "skip");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [chosenReports, setChosenReports] = useState<Id<"students">[]>([]);
  const [waveSelection, setWaveSelection] = useState<Id<"students">[]>();
  const [confirmedWave, setConfirmedWave] = useState<{ waveNumber: number; releasedAt: number }>();
  const releasedHeading = useRef<HTMLHeadingElement>(null);

  const certifiedStudentIds = useMemo(
    () =>
      (readiness?.rows ?? [])
        .filter((row) => row.status === "certified")
        .map((row) => row.studentId as Id<"students">),
    [readiness?.rows],
  );
  const previewUtcDate = useMemo(() => utcDateString(), []);
  const rawEmailPreview = useQuery(
    api.functions.academic.comms.previewParentEmailAudience,
    dialog === "release" && notifyParents && canSendParentEmails && certifiedStudentIds.length > 0
      ? {
          schoolId,
          scope: { kind: "students", studentIds: certifiedStudentIds },
          utcDate: previewUtcDate,
        }
      : "skip",
  );
  const emailPreview =
    rawEmailPreview && typeof rawEmailPreview.uniqueEmailCount === "number"
      ? rawEmailPreview
      : null;

  const close = () => {
    if (!pending) {
      setDialog(null);
      setOpenedExclusionId(null);
      setChecked(false);
      setError("");
      setReason("");
      setShowMissingParents(false);
    }
  };

  const reviewIdentity = readiness ? JSON.stringify([
    readiness.reviewKey,
    coverage?.status,
    coverage?.subjects.map(subject => [subject.subjectId, subject.examsEnteredCount, subject.examsBlankCount]),
  ]) : null;
  const reviewChanged = dialog === "release" && !!readiness && openedKey !== reviewIdentity;
  const staleReviewMessage = coverage ? "The release details changed. Close this window and review them before releasing." : "The roster changed. Close this window and review the updated list before releasing.";
  const staleReview =
    reviewChanged || (!!readiness && !!staleKey && readiness.reviewKey === staleKey);
  const current = readiness && !staleReview;

  useEffect(() => {
    if (reviewChanged) setChecked(false);
  }, [reviewChanged]);

  const [hadLoadedRelease, setHadLoadedRelease] = useState(false);
  useEffect(() => {
    if (readiness?.released) {
      setHadLoadedRelease(true);
      setSavedRelease(null);
    } else if (
      readiness?.latestRevokedRelease ||
      readiness?.activePublication?.status === "scheduled"
    ) {
      setSavedRelease(null);
    }
  }, [readiness?.released, readiness?.latestRevokedRelease, readiness?.activePublication?.status]);

  const released =
    readiness?.released ??
    (!hadLoadedRelease &&
    !readiness?.latestRevokedRelease &&
    !readiness?.activePublication
      ? savedRelease
      : null);
  const scheduledPublication =
    !released && readiness?.activePublication?.status === "scheduled"
      ? readiness.activePublication
      : null;
  const latestBlockedScheduled =
    !released && !scheduledPublication ? readiness?.latestBlockedScheduledRelease ?? null : null;
  const latestRevoked =
    !released && !scheduledPublication ? readiness?.latestRevokedRelease ?? null : null;
  const rows = useMemo(() => readiness?.rows ?? [], [readiness?.rows]);
  const partialRelease = readiness?.released?.releaseMode === "partial" || wavePreview?.publication?.releaseMode === "partial";
  // Frozen readiness carries exclusions, individual releases and report revision metadata.
  // The live wave preview additionally supplies the unpublished roster.
  const readyReports = wavePreview?.rows.filter(row => row.state === "ready_to_publish").map(row => row.studentId) ?? [];
  const chosenReady = readyReports.filter(id => chosenReports.includes(id));
  const canPublishWave = Boolean(context.canRelease && !context.releasesPaused && !scheduledPublication && wavePreview &&
    !wavePreview.unavailableReason && (!released || partialRelease));
  const waveObserved = !!confirmedWave && wavePreview?.waves.some(wave => wave.waveNumber === confirmedWave.waveNumber && wave.releasedAt === confirmedWave.releasedAt);
  const awaitingWave = readiness?.latestRevokedRelease || waveObserved ? undefined : confirmedWave;
  useEffect(() => {
    if (waveObserved || readiness?.latestRevokedRelease) setConfirmedWave(undefined);
  }, [waveObserved, readiness?.latestRevokedRelease]);
  const blocked = rows.filter((r) => r.status === "blocked").length;
  const preReleaseOutdatedCount = rows.filter(
    (r) => r.status === "blocked" && r.reasonCode === "certification_outdated",
  ).length;
  const postReleaseOutdatedCount = released
    ? rows.filter((r) => r.liveDrift === "outdated").length
    : 0;
  const outdatedCount = released ? postReleaseOutdatedCount : preReleaseOutdatedCount;
  const amendedCount = released
    ? rows.filter((r) => (r.amendmentCount ?? 0) > 0).length
    : 0;

  const eligibleCount = released?.eligibleCount ?? readiness?.eligibleCount ?? 0;
  const certifiedCount = readiness?.certifiedCount ?? released?.certifiedCount ?? 0;
  const excludedCount = released?.excludedCount ?? readiness?.excludedCount ?? 0;
  const missingCount = released ? 0 : Math.max(0, eligibleCount - certifiedCount);
  const selected = rows.find((r) => r.studentId === studentId);
  const contextLabel = `${context.school} / ${context.klass} / ${context.session} / ${context.term} · ${reportType}`;
  const examCoverage = coverage && <div role="status" className={`space-y-2 rounded-xl border p-3 text-sm ${incompleteExams ? "border-dashed border-status-warning-border bg-status-warning-bg text-status-warning-fg" : "border-ui-border bg-ui-surface text-ui-fg"}`}>
    <p className="font-bold">{context.klass}: {coverage.status === "none_entered" ? "Exams haven’t been entered yet" : coverage.status === "partial" ? "Some exams are blank" : "All exams entered"} ({coverage.examsEnteredCount} of {coverage.totalExams})</p>
    <ul className="list-disc pl-5">{coverage.subjects.map(subject => <li key={subject.subjectId}>{subject.subjectName}: {subject.examsEnteredCount} of {subject.totalStudents} entered, {subject.examsBlankCount} blank</li>)}</ul>
    {incompleteExams && !released && <div className="flex flex-wrap gap-2">
      {onSwitchToMidterm && <button type="button" className={workspaceControlClass} onClick={onSwitchToMidterm}>Switch to Midterm / CA Report</button>}
      <Link href={`/assessments/results/entry?${new URLSearchParams(selection)}`} className={workspaceControlClass}>Open Score Entry</Link>
    </div>}
  </div>;
  const reviewHref = (id: string, previewLive = false) => {
    const query = new URLSearchParams({ ...selection, studentId: id, schoolId, releaseKind });
    if (previewLive) query.set("preview", "live");
    return `/assessments/report-cards?${query}`;
  };

  const needsAdmin = (code: string | null) =>
    code !== null &&
    code !== "not_certified" &&
    code !== "enrollment_status" &&
    code !== "certification_outdated" &&
    code !== "freshness_unverified";

  const [showClassStatus, setShowClassStatus] = useState(false);
  const classStatusId = useId();
  const frozenRows = new Map(rows.map(row => [row.studentId, row]));
  const waveRows = new Map(wavePreview?.rows.map(row => [row.studentId, row]));
  const roster = [...new Set([...waveRows.keys(), ...frozenRows.keys()])].map(id => ({
    row: frozenRows.get(id), waveRow: waveRows.get(id),
  }));
  const query = searchQuery.trim().toLowerCase();
  const filteredRows = roster.filter(({ row, waveRow }) => {
    const student = waveRow ?? row;
    if (!student || (query && !student.name.toLowerCase().includes(query) && !student.admissionNumber.toLowerCase().includes(query))) return false;
    if (wavePreview) return !["published", "ready_to_publish", "pending", "excluded"].includes(filterTab) ||
      (waveRow?.state ?? (row?.status === "certified" ? "published" : "excluded")) === filterTab;
    if (filterTab === "published" || filterTab === "ready_to_publish" || filterTab === "pending") return true;
    if (filterTab === "certified" || filterTab === "excluded") return row?.status === filterTab;
    if (filterTab === "outdated") return released ? row?.liveDrift === "outdated" : row?.reasonCode === "certification_outdated";
    if (filterTab === "attention") return row?.status === "blocked" || (Boolean(released) && row?.liveDrift === "outdated");
    return true;
  });

  function waveCheckbox(student: { studentId: Id<"students">; name: string }) {
    return <label className="inline-flex min-h-11 min-w-8 shrink-0 cursor-pointer items-center justify-center">
      <input type="checkbox" className="size-4 accent-ui-accent" aria-label={`Select ${student.name} for this wave`}
        checked={chosenReady.includes(student.studentId)} disabled={!!awaitingWave}
        onChange={event => setChosenReports(event.target.checked ? [...chosenReady, student.studentId] : chosenReady.filter(id => id !== student.studentId))} />
    </label>;
  }

  if (workspace) {
    const order = new Map(workspace.students.map((student, index) => [student.studentId, index]));
    const roster = [...rows].sort((a, b) =>
      (order.get(a.studentId) ?? order.size) - (order.get(b.studentId) ?? order.size) || a.name.localeCompare(b.name) || a.admissionNumber.localeCompare(b.admissionNumber));
    const workspaceRows = roster.filter(row => workspace.matches(row.name, row.admissionNumber));
    const firstReview = roster.find(row => (released ? row.liveDrift === "outdated" : row.status === "blocked") &&
      (order.has(row.studentId) || row.status === "certified"));
    const canReleaseNow = Boolean(readiness?.ready && current && !context.releasesPaused);
    const visibilityLabel = partialRelease ? "Published in waves" : released ? "Released to families" : scheduledPublication ? "Release scheduled" : canReleaseNow ? "Ready to release" : "Not released";
    const releaseButton = context.canRelease && !released && !scheduledPublication && <button type="button" className={workspacePrimaryClass} disabled={!!context.releasesPaused || !context.canRelease || !readiness?.ready || !readiness.reviewKey || !current || pending} onClick={() => { setOpenedKey(reviewIdentity); setChecked(false); setError(""); setDialog("release"); }}>Review release</button>;
    const statusContent = <div role="status" className="space-y-1"><h3 ref={releasedHeading} tabIndex={released ? -1 : undefined} className="font-extrabold">{visibilityLabel}</h3>
      <p className="text-xs text-ui-fg-muted">{partialRelease ? "Only reports already published are visible to families." : released ? "The released roster is frozen. Later changes require a reviewed amendment." : "This class release is not visible to families yet."}</p>
      {partialRelease && <Link className={workspaceControlClass} href={`/assessments/report-cards/release?${new URLSearchParams({ schoolId, ...selection, releaseKind })}`}>Open class release and wave history</Link>}</div>;
    return <section className="grid items-start gap-3 min-[1080px]:grid-cols-[minmax(0,1fr)_270px]" aria-label="Class release readiness">
      <div className="flex items-center justify-between gap-2 min-[1080px]:hidden">
        <div className="text-xs"><p className="font-extrabold">{visibilityLabel}</p>
          {readiness && <p className="text-ui-fg-muted">{partialRelease ? `${certifiedCount} published in waves` : `${certifiedCount} of ${eligibleCount} certified`}{(released ? outdatedCount : blocked) > 0 ? ` · ${released ? outdatedCount : blocked} need review` : ""}</p>}
        </div>
        <button type="button" className={workspaceControlClass} aria-expanded={showClassStatus} aria-controls={classStatusId} onClick={() => setShowClassStatus(value => !value)}>Class status</button>
      </div>
      {readiness && <div className="order-2 min-[1080px]:order-none"><WorkspacePanel compact headingTone="hero" eyebrow="Class roster" title="Student reports"
        action={<span className="shrink-0 text-xs font-bold">{roster.length} {roster.length === 1 ? "student" : "students"}</span>}>
        {workspace.toolbar}
        {!workspaceRows.length ? <p role="status" className="p-3.5 text-sm text-ui-fg-muted">{roster.length ? "No students match your search." : "No students found for this class and term."}</p> : <>
          <div aria-hidden="true" className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(80px,.9fr)] gap-2 bg-ui-surface-subtle px-2.5 py-2 text-xs font-extrabold min-[860px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(102px,.9fr)] min-[860px]:px-3.5"><span>Student</span><span>Report status</span><span className="hidden min-[860px]:inline">Reason</span><span>Report</span></div>
          <ul className="divide-y divide-ui-border border-t border-ui-border">{workspaceRows.map(row => {
            const archived = row.exclusionSource === "archived_before_term";
            const excluded = row.status === "excluded";
            const certified = row.status === "certified";
            const canReview = order.has(row.studentId) || certified;
            const href = row.liveDrift === "outdated" ? reviewHref(row.studentId, true) : workspace.studentHref(row.studentId);
            const outdated = row.liveDrift === "outdated" || row.reasonCode === "certification_outdated";
            return <li key={row.studentId} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(80px,.9fr)] items-center gap-x-2 gap-y-1 px-2.5 py-2 text-xs min-[860px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(102px,.9fr)] min-[860px]:px-3.5">
              <div className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="hidden size-8 shrink-0 place-items-center rounded-lg bg-ui-surface-subtle text-[10px] font-extrabold min-[860px]:grid">{getInitials(row.name)}</span><div className="min-w-0 break-words">{canReview ? <button type="button" aria-haspopup="dialog" className={`${workspaceIdentityLinkClass} min-h-11 text-left font-extrabold`}
                onClick={event => { event.currentTarget.focus(); workspace.onOpenStudent(row.studentId, href); }}>{row.name}</button> : <strong className="font-extrabold">{row.name}</strong>}<span className="block text-[11px] text-ui-fg-muted">{row.admissionNumber}</span>{row.reason && <span className="block text-[11px] text-ui-fg-muted min-[860px]:hidden">{row.reason}</span>}</div></div>
              <div className="min-w-0"><StatusBadge label={outdated ? "Needs re-certification" : certified ? partialRelease ? "Published" : "Certified" : archived ? "Archived before term" : excluded ? "Excluded" : row.reasonCode === "not_certified" ? "Needs certification" : "Needs attention"} tone={certified && !outdated ? "success" : excluded ? "neutral" : "warning"} borderStyle={certified && !outdated ? "solid" : excluded ? "dotted" : "dashed"} className="max-w-full !whitespace-normal !px-1.5 !text-[10px] [overflow-wrap:anywhere]" /></div>
              <div className={`col-span-3 row-start-2 break-words text-ui-fg-muted min-[860px]:col-span-1 min-[860px]:row-auto ${excluded || (row.status === "blocked" && needsAdmin(row.reasonCode)) ? "" : "hidden min-[860px]:block"}`}><span className="hidden min-[860px]:inline">{row.reason ?? "—"}</span>{archived ? <span className="block">{row.archivedAt === null ? "Archive date unavailable." : `Archived ${new Date(row.archivedAt).toLocaleString()}.`} {row.termStartDate === null ? "Term start date unavailable." : `This term began ${new Date(row.termStartDate).toLocaleString()}.`}</span> : excluded && <span className="block">Approved by {row.approvedByName || "Staff member"}</span>}
                {row.status === "blocked" && needsAdmin(row.reasonCode) && <span className="block">{context.canExclude && row.canExclude ? "Review this student before excluding them from this release." : "Contact your school administrator for review"}</span>}
              </div>
              <div className="col-start-3 row-start-1 flex min-w-0 flex-wrap gap-1.5 empty:hidden min-[860px]:col-start-4 min-[860px]:flex-col min-[860px]:items-start">
                {canReview && <Link className={`${button} !px-1.5 text-center min-[860px]:!px-3`} href={href} aria-label={`Open report for ${row.name}`}>Open report</Link>}
                {context.canExclude && !released && row.canExclude && <button type="button" className={button} onClick={() => { setStudentId(row.studentId); setReason(""); setChecked(false); setError(""); setDialog("exclude"); }}>Exclude student</button>}
                {context.canExclude && !released && row.canRestore && row.activeExclusionId && <button type="button" className={button} onClick={() => { setStudentId(row.studentId); setOpenedExclusionId(row.activeExclusionId); setReason(""); setChecked(false); setError(""); setDialog("restore"); }}>Undo exclusion</button>}
              </div>
            </li>;
          })}</ul>
        </>}
        {readiness.excludedCount > 0 && <p className="border-t border-ui-border px-3.5 py-2.5 text-[11px] text-ui-fg-muted">Excluded and archived students aren’t counted as eligible.</p>}
      </WorkspacePanel></div>}
      {readiness && <aside id={classStatusId} aria-label="Class status" className={`${showClassStatus ? "block" : "hidden"} space-y-3 min-[1080px]:block`}>
        {(!released || outdatedCount > 0) && <WorkspacePriority compact label="Next step"
          title={released ? "Review updated reports" : !current ? "Review the updated roster" : blocked === 1 && firstReview?.reasonCode === "not_certified" ? "Certify the remaining report" : blocked ? "Review reports that need attention" : scheduledPublication ? "Release scheduled" : readiness.ready ? "All eligible reports are certified" : "Review enrollment"}
          description={released ? `${outdatedCount} ${outdatedCount === 1 ? "report has" : "reports have"} changed since certification.` : blocked ? `${blocked} ${blocked === 1 ? "report needs" : "reports need"} attention before ${context.klass} can be released.` : `${certifiedCount} of ${eligibleCount} eligible reports certified.`}
          action={firstReview ? <Link href={reviewHref(firstReview.studentId, firstReview.liveDrift === "outdated" || firstReview.reasonCode === "certification_outdated")} className={`${workspacePrimaryClass} !bg-[color:var(--melo-lime)] !text-[color:var(--melo-hero)]`}><ArrowRight aria-hidden="true" size={14} />Review {firstReview.name}’s report</Link> : undefined}
        />}
        <WorkspacePanel compact title="Class release"><div className="space-y-2 px-3.5 pb-3.5 text-sm">
          {statusContent}{releaseButton}
          {context.releasesPaused && !released && <p role="status" className="text-xs text-status-warning-fg">New class releases are paused for this school.</p>}
        </div></WorkspacePanel>
        {(!partialRelease || workspace.bulkCertification) && <WorkspacePanel compact title="Certification" description={partialRelease ? undefined : `${certifiedCount} of ${eligibleCount} certified`}>
          {!partialRelease && <dl className="grid grid-cols-2 border-t border-ui-border text-xs">
            {[["Eligible", eligibleCount], ["Certified", certifiedCount], ["Missing certification", missingCount], ["Excluded", excludedCount]].map(([label, count], index) => <div key={label} className={`px-3.5 py-2.5 ${index % 2 ? "border-l border-ui-border" : ""} ${index > 1 ? "border-t border-ui-border" : ""}`}>
              <dt className="font-semibold text-ui-fg-muted">{label}</dt><dd className="text-2xl font-extrabold tabular-nums">{count}</dd>
            </div>)}
          </dl>}
          {workspace.bulkCertification && <div className="space-y-2 border-t border-ui-border p-3.5 text-xs text-ui-fg-muted"><p>{certificationDisclosure}</p>{workspace.bulkCertification}</div>}
        </WorkspacePanel>}
        {examCoverage && <details className="rounded-[14px] border border-ui-border bg-ui-surface px-3.5" open={incompleteExams || undefined}>
          <summary className="min-h-11 cursor-pointer py-3 text-xs font-extrabold">{incompleteExams ? "Exam scores need attention" : "Exam score coverage"}</summary>
          <div className="pb-3">{examCoverage}</div>
        </details>}
      </aside>}
      {dialog === "exclude" && selected && <ReviewDialog title="Exclude student?" onClose={close}><p>{selected.name} ({selected.admissionNumber}) from {contextLabel}</p><p>This student will not receive this class release, even if a report is certified. You can undo this exclusion before the class is released. The decision is recorded for review.</p>
        <label className="block font-semibold">Reason<textarea className="mt-2 block min-h-11 w-full rounded border border-ui-border bg-ui-surface p-2 text-ui-fg" value={reason} onChange={e => setReason(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "exclusion-error" : undefined} rows={4} /></label>
        {error && <p id="exclusion-error" role="alert" className="text-status-error-fg">{error}</p>}
        <div className="flex flex-wrap gap-3"><button type="button" className={button} onClick={close} disabled={pending}>Cancel</button><button type="button" className={button} disabled={pending || reason.trim().length < 10 || reason.trim().length > 500} onClick={async () => { setPending(true); setError(""); try { await exclude({ ...args, studentId: selected.studentId as Id<"students">, reason: reason.trim() }); setDialog(null); setReason(""); appToast.success("Exclusion recorded. Review the updated roster."); } catch (e) { setError(e instanceof Error ? e.message : "Exclusion failed."); } finally { setPending(false); } }}>Confirm exclusion</button></div></ReviewDialog>}
      {dialog === "restore" && selected && openedExclusionId && <ReviewDialog title="Undo student exclusion?" onClose={close}><p>{selected.name} ({selected.admissionNumber}) in {contextLabel}</p><p>Restoring this student returns them to the class release roster. They must still meet all certification and enrollment checks before this class can be released. Both the original exclusion and this reversal remain in the audit history.</p>
        {selected.status === "excluded" && selected.reason && <p className="rounded-lg bg-ui-surface-subtle p-3 text-sm"><span className="font-semibold">Original exclusion reason: </span>{selected.reason}</p>}
        {selected.activeExclusionId !== openedExclusionId && <p role="alert" className="text-status-error-fg">This exclusion changed. Close this window and review the updated roster before restoring.</p>}
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="accent-ui-accent" checked={checked} onChange={e => setChecked(e.target.checked)} />{restoreConfirmation}</label>
        <label className="block font-semibold">Reason<textarea className="mt-2 block min-h-11 w-full rounded border border-ui-border bg-ui-surface p-2 text-ui-fg" value={reason} onChange={e => setReason(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "restore-error" : undefined} rows={4} /></label>
        {error && <p id="restore-error" role="alert" className="text-status-error-fg">{error}</p>}
        <div className="flex flex-wrap gap-3"><button type="button" className={button} onClick={close} disabled={pending}>Cancel</button><button type="button" className={button} disabled={pending || !checked || selected.activeExclusionId !== openedExclusionId || reason.trim().length < 10 || reason.trim().length > 500} onClick={async () => { setPending(true); setError(""); try { await restore({ ...args, studentId: selected.studentId as Id<"students">, exclusionId: openedExclusionId, reason: reason.trim(), confirmation: restoreConfirmation }); setDialog(null); setOpenedExclusionId(null); setChecked(false); setReason(""); appToast.success("Exclusion undone. Review the updated roster."); } catch (e) { setError(e instanceof Error ? e.message : "Restoration failed."); } finally { setPending(false); } }}>{pending ? "Restoring student..." : "Confirm restoration"}</button></div></ReviewDialog>}
      {dialog === "release" && readiness && <ReviewDialog title="Release class results?" onClose={close}><p>{contextLabel}</p><p>{readiness.eligibleCount} eligible, {readiness.certifiedCount} certified, {readiness.excludedCount} excluded.</p><p>Families of the eligible students will be able to see their certified reports. Excluded students will not receive this release. The released roster is frozen. Later admissions or corrections need a separate reviewed process.</p>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="accent-ui-accent" checked={checked} onChange={e => setChecked(e.target.checked)} />{acknowledgement}</label>
        {staleReview && <p role="alert" className="text-status-error-fg">{staleReviewMessage}</p>}
        {error && <p role="alert" className="text-status-error-fg">{error}</p>}
        <div className="flex flex-wrap gap-3"><button type="button" className={button} disabled={pending} onClick={close}>Cancel</button><button type="button" className={workspacePrimaryClass} disabled={!!context.releasesPaused || !context.canRelease || !checked || !current || !readiness.ready || !readiness.reviewKey || pending} onClick={async () => { if (!readiness.reviewKey) return; setPending(true); setError(""); try { const result = await release({ ...args, reviewedKey: readiness.reviewKey, confirmation, ...(incompleteExams ? { acknowledgeIncompleteExams: true } : {}) }); setSavedRelease(result); setDialog(null); appToast.success("Released to families."); window.setTimeout(() => releasedHeading.current?.focus(), 0); } catch (e) { const message = e instanceof Error ? e.message : "Release failed."; if (/roster changed|not ready|different review/i.test(message)) { setStaleKey(readiness.reviewKey); setChecked(false); } else setError(message); } finally { setPending(false); } }}>{pending ? "Releasing results..." : "Release class results"}</button></div></ReviewDialog>}
    </section>;
  }

  const legacyTabs: Array<{ id: FilterTab; label: string; count: number; show: boolean }> = [
    { id: "all", label: "All students", count: rows.length, show: true },
    {
      id: "attention",
      label: "Needs attention",
      count: released ? postReleaseOutdatedCount : blocked,
      show: released ? postReleaseOutdatedCount > 0 : blocked > 0,
    },
    {
      id: "outdated",
      label: "Changed after certification",
      count: outdatedCount,
      show: outdatedCount > 0,
    },
    {
      id: "certified",
      label: "Certified students",
      count: rows.filter((r) => r.status === "certified").length,
      show: rows.length > 0,
    },
    {
      id: "excluded",
      label: "Excluded students",
      count: excludedCount,
      show: excludedCount > 0,
    },
  ];

  const tabs = wavePreview ? [
    { id: "all" as const, label: "All students", count: roster.length, show: true },
    ...(["published", "ready_to_publish", "pending", "excluded"] as const).map(id => ({
      id, label: waveStatuses[id].label, count: wavePreview.rows.filter(row => row.state === id).length, show: true,
    })),
  ] : legacyTabs;
  const activeTab = tabs.some(tab => tab.show && tab.id === filterTab) ? filterTab : "all";
  const hasRoster = !!readiness && !scheduledPublication;
  const reasonLength = reason.trim().length;

  return (
    <section className="space-y-4" aria-label="Class release readiness">
      {examCoverage}
      {released && amendedCount > 0 && <StatusBadge label={`${amendedCount} amended after release`} tone="info" />}

      <div className={`grid items-start gap-4 ${hasRoster ? "min-[1080px]:grid-cols-[minmax(0,3fr)_minmax(265px,2fr)]" : ""}`}>
      <div className={hasRoster ? "min-w-0 space-y-4 min-[1080px]:col-start-2 min-[1080px]:row-start-1" : "min-w-0 space-y-4"}>
      <WorkspacePanel compact title="Readiness and release">
        <div className="space-y-4 px-3.5 pb-3.5">
          <div className="space-y-3">
            <div role="status" aria-live="polite" className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                {readiness && <StatusBadge label={partialRelease ? "Release in waves" : released ? "Published" : scheduledPublication
                  ? scheduledPublication.cooldownEndsAt ? "Cooldown" : "Scheduled" : readiness?.ready && current ? "Ready" : "In review"}
                  tone={partialRelease || scheduledPublication ? "info" : released || readiness?.ready && current ? "success" : "warning"}
                  borderStyle={scheduledPublication || !released && !readiness.ready ? "dashed" : "solid"} />}
                <h2
                  ref={releasedHeading}
                  tabIndex={released ? -1 : undefined}
                  className="text-xl font-extrabold tracking-tight text-ui-fg outline-none sm:text-2xl"
                >
                  {!readiness ? "Checking release status…" : partialRelease ? "Published in waves" : released
                    ? "Released to families"
                    : scheduledPublication
                      ? "Scheduled for release"
                      : readiness?.ready && current
                        ? "Ready to release"
                        : "Not published"}
                </h2>
              </div>

              {readiness && <p className="text-sm leading-relaxed text-ui-fg-muted">
                {partialRelease ? "Only published reports are visible to families. Pending reports stay private until published in a later wave." : released
                  ? `Original release: ${new Date(released.releasedAt).toLocaleString()} by ${released.releasedByName || "Staff member"}. The released roster is frozen.`
                  : scheduledPublication
                    ? `Scheduled to go live ${formatDateTimeInTimezone(
                        scheduledPublication.scheduledFor ?? scheduledPublication.releasedAt,
                        schoolTimezone,
                      )}. Reports stay private until then. Melo checks for changes before publishing.`
                    : "Families cannot see these results until this class is released."}
              </p>}
            </div>

            {released && canRevoke && (
              <div className="flex flex-col items-stretch gap-2 lg:items-end shrink-0">
                <button
                  type="button"
                  className={dangerButton}
                  disabled={pending}
                  onClick={() => {
                    setReason("");
                    setChecked(false);
                    setError("");
                    setDialog("revoke");
                  }}
                >
                  <ShieldAlert className="h-4 w-4" />
                  <span>Recall / revoke release</span>
                </button>
              </div>
            )}

            {scheduledPublication && (context.canCancelScheduled ?? context.canRelease) && (
              <div className="flex flex-col items-stretch gap-2 lg:items-end shrink-0">
                <button
                  type="button"
                  className={dangerButton}
                  disabled={pending}
                  onClick={async () => {
                    setPending(true);
                    setError("");
                    try {
                      await cancelScheduled(args);
                      appToast.success("Scheduled release cancelled. Families were not notified.");
                    } catch (e) {
                      setError(
                        e instanceof Error ? e.message : "Could not cancel scheduled release.",
                      );
                    } finally {
                      setPending(false);
                    }
                  }}
                >
                  <X className="h-4 w-4" />
                  <span>{pending ? "Cancelling..." : "Cancel scheduled release"}</span>
                </button>
              </div>
            )}

            {(context.canRelease || context.releasesPaused) && !released && !partialRelease && !scheduledPublication && (
              <div className="flex flex-col items-stretch gap-2 lg:items-end shrink-0">
                <button
                  type="button"
                  className={primaryButton}
                  disabled={
                    !!context.releasesPaused ||
                    !context.canRelease ||
                    !readiness?.ready ||
                    !readiness.reviewKey ||
                    !current ||
                    pending
                  }
                  onClick={() => {
                    setOpenedKey(reviewIdentity);
                    setReleaseMode("immediate");
                    setScheduledDateTime(
                      suggestNextReleaseInput(schoolTimezone, defaultReleaseTime),
                    );
                    setNotifyParents(canSendParentEmails);
                    setShowMissingParents(false);
                    setChecked(false);
                    setError("");
                    setDialog("release");
                  }}
                >
                  <Send className="h-4 w-4" />
                  <span>Review release</span>
                </button>
                {(context.releasesPaused || !readiness?.ready || !current) && (
                  <p role="status" className="text-xs font-medium text-ui-fg-muted lg:text-right">
                    {context.releasesPaused
                      ? "New class releases are paused for this school."
                      : !readiness
                        ? "Loading readiness..."
                        : !current
                          ? "The roster changed. Review the updated list before releasing."
                          : blocked
                            ? `${blocked} ${blocked === 1 ? "student needs" : "students need"} attention.`
                            : "Roster needs review."}
                  </p>
                )}
              </div>
            )}
          </div>

          {wavePreview ? <div className="space-y-3">
            <dl className="grid grid-cols-2 gap-2 text-xs">
              {([
                ["Published", wavePreview.counts.publishedCount], ["Ready to publish", wavePreview.counts.readyCount],
                ["Pending", wavePreview.counts.pendingCount], ["Excluded", wavePreview.counts.excludedCount],
              ] as const).map(([label, count]) => <div key={label} className="rounded-lg border border-ui-border bg-ui-surface-subtle p-2.5">
                <dt className="text-ui-fg-muted">{label}</dt><dd className="text-lg font-extrabold tabular-nums">{count}</dd>
              </div>)}
            </dl>
            <p className="text-xs text-ui-fg-muted">Unselected reports stay private. Only exclusions already recorded for this release are excluded.</p>
            {wavePreview.unavailableReason ? <p role="status" className="text-xs text-ui-fg-muted">{wavePreview.unavailableReason}</p> :
              canPublishWave && <button type="button" className={`${workspacePrimaryClass} ${hasRoster ? "hidden min-[1080px]:inline-flex" : ""}`} disabled={!chosenReady.length || !!awaitingWave}
                onClick={() => setWaveSelection(chosenReady)}>Review selected reports ({chosenReady.length})</button>}
          </div> : partialRelease ? <p role="status" className="text-sm text-ui-fg-muted">{!context.canReviewWaves
            ? "Only the frozen roster is available for this period."
            : wavePreview === null ? "Couldn’t load the wave roster or history. Refresh this page to try again." : "Loading the wave roster and history…"}</p>
          : readiness ? (
            <dl className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3.5">
                <dt className="text-xs font-semibold text-ui-fg-muted">Eligible</dt>
                <dd className="mt-1 text-2xl font-extrabold tracking-tight text-ui-fg">
                  {eligibleCount}
                </dd>
              </div>
              <div className="rounded-xl border border-status-success-border bg-status-success-bg p-3.5">
                <dt className="text-xs font-semibold text-status-success-fg">Certified</dt>
                <dd className="mt-1 text-2xl font-extrabold tracking-tight text-status-success-fg">
                  {certifiedCount}
                </dd>
              </div>
              <div
                className={`rounded-xl border p-3.5 ${
                  missingCount > 0
                    ? "border-status-warning-border bg-status-warning-bg"
                    : "border-ui-border bg-ui-surface-subtle"
                }`}
              >
                <dt
                  className={`text-xs font-semibold ${
                    missingCount > 0 ? "text-status-warning-fg" : "text-ui-fg-muted"
                  }`}
                >
                  Missing certification
                </dt>
                <dd
                  className={`mt-1 text-2xl font-extrabold tracking-tight ${
                    missingCount > 0 ? "text-status-warning-fg" : "text-ui-fg"
                  }`}
                >
                  {missingCount}
                </dd>
              </div>
              <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3.5">
                <dt className="text-xs font-semibold text-ui-fg-muted">{released ? "Excluded at release" : "Excluded"}</dt>
                <dd className="mt-1 text-2xl font-extrabold tracking-tight text-ui-fg">
                  {excludedCount}
                </dd>
              </div>
            </dl>
          ) : (
            <p role="status" className="text-sm font-medium text-ui-fg-muted">
              Loading readiness...
            </p>
          )}

          {!partialRelease && wavePreview === null && <p role="alert" className="text-xs text-status-error-fg">Couldn’t check which reports can be published in a wave. Refresh this page to try again.</p>}
          {awaitingWave && <p role="status" className="text-xs text-ui-fg-muted">Wave {awaitingWave.waveNumber} was published. {wavePreview === null ? "Refresh this page to see the updated roster." : "Updating the roster…"}</p>}

          {/* Scheduled release details banner */}
          {scheduledPublication && (
            <div
              role="status"
              className="flex flex-col gap-3 rounded-xl border border-status-info-border bg-status-info-bg p-4 text-sm text-status-info-fg sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-3">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-status-info-fg" />
                <div className="space-y-1">
                  <p className="font-bold">
                    {scheduledPublication.cooldownEndsAt
                      ? "10-minute cancelable cooldown active"
                      : "Scheduled release pending go-live"}
                  </p>
                  <p className="text-xs leading-relaxed text-status-info-fg">
                    Scheduled for{" "}
                    <span className="font-semibold">
                      {formatDateTimeInTimezone(
                        scheduledPublication.scheduledFor ?? scheduledPublication.releasedAt,
                        schoolTimezone,
                      )}
                    </span>{" "}
                    ({schoolTimezone}).{" "}
                    {scheduledPublication.notifyParentsOnRelease
                      ? "Parent email notifications will queue automatically at go-live."
                      : "Parent email notifications are turned off for this release."}
                  </p>
                </div>
              </div>
              <Link
                href="/admin/settings#communications"
                className="shrink-0 text-xs font-bold text-status-info-fg underline underline-offset-2 hover:text-status-info-fg"
              >
                Configure email &amp; timezone settings
              </Link>
            </div>
          )}

          {/* Auto-release blocked alert */}
          {latestBlockedScheduled?.autoReleaseBlockedReason && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-xl border border-status-error-border bg-status-error-bg p-3.5 text-sm text-status-error-fg"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-error-fg" />
              <div className="space-y-0.5">
                <p className="font-bold">Scheduled release was halted before go-live</p>
                <p className="text-xs leading-relaxed text-status-error-fg">
                  {latestBlockedScheduled.autoReleaseBlockedReason} No parent emails were sent and
                  results remain hidden from families.
                </p>
              </div>
            </div>
          )}

          {/* Previous revocation alert */}
          {latestRevoked && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-status-warning-border bg-status-warning-bg p-3.5 text-sm text-status-warning-fg"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-fg" />
              <div className="space-y-0.5">
                <p className="font-bold">Previous release was recalled</p>
                <p className="text-xs leading-relaxed text-status-warning-fg">
                  {latestRevoked.revocationReason
                    ? `Reason: ${latestRevoked.revocationReason}. `
                    : ""}
                  Reports are hidden from families while you make corrections and re-release.
                </p>
              </div>
            </div>
          )}

          {/* Outdated certifications callout */}
          {readiness && outdatedCount > 0 && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-status-warning-border bg-status-warning-bg p-3.5 text-sm text-status-warning-fg"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-fg" />
              <div className="space-y-0.5">
                <p className="font-bold">
                  {released
                    ? `${outdatedCount} released ${outdatedCount === 1 ? "report has" : "reports have"} newer live changes`
                    : `${outdatedCount} certified ${outdatedCount === 1 ? "report changed" : "reports changed"} after certification`}
                </p>
                <p className="text-xs leading-relaxed text-status-warning-fg">
                  {released
                    ? "Families still see the last certified copy. Open each flagged student to review the updated preview and publish a replacement revision."
                    : "Score, comment, or policy changes do not update a certified copy automatically. Open each flagged student below to review and re-certify before releasing."}
                </p>
              </div>
            </div>
          )}
        </div>
      </WorkspacePanel>
      {context.canCertify && <WorkspacePanel compact title="Certification">
        <div className="space-y-2 px-3.5 pb-3.5 text-xs text-ui-fg-muted">
          <p>{certificationDisclosure}</p>
          <BulkCertification scope={args} context={contextLabel} />
        </div>
      </WorkspacePanel>}
      {wavePreview && <ReleaseWaveHistory waves={wavePreview.waves} timeZone={schoolTimezone} />}
      </div>

      {/* Roster Section */}
      {hasRoster && (
        <div className="min-w-0 min-[1080px]:col-start-1 min-[1080px]:row-start-1">
        <WorkspacePanel compact title="Student reports" action={<span className="text-xs font-semibold text-ui-fg-muted">{roster.length} {roster.length === 1 ? "student" : "students"}</span>}>
          <div className="space-y-3 border-b border-ui-border px-3.5 pb-3.5">
            <div className="flex justify-end">
              {roster.length > 0 && (
                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ui-fg-muted"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by name or admission number"
                    aria-label="Filter roster"
                    className="h-10 w-full rounded-xl border border-ui-border bg-ui-surface-subtle pl-9 pr-3 text-sm text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface"
                  />
                </div>
              )}
            </div>

            {roster.length > 0 && (
              <div
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label="Filter students by status"
              >
                {tabs
                  .filter((t) => t.show)
                  .map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFilterTab(tab.id)}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                          active
                            ? "bg-ui-accent text-ui-accent-contrast shadow-xs"
                            : "bg-ui-surface-subtle text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg"
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                            active
                              ? "bg-ui-accent text-ui-accent-contrast"
                              : "bg-ui-surface text-ui-fg-muted"
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
              </div>
            )}
            {canPublishWave && readyReports.length > 0 && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <button type="button" className={workspaceControlClass} disabled={!!awaitingWave}
                onClick={() => setChosenReports(chosenReady.length === readyReports.length ? [] : readyReports)}>
                {chosenReady.length === readyReports.length ? "Clear selection" : "Select all ready"}
              </button>
              <span className="text-xs text-ui-fg-muted" role="status">{chosenReady.length} selected</span>
              <button type="button" className={`${workspacePrimaryClass} min-[1080px]:hidden`} disabled={!chosenReady.length || !!awaitingWave}
                onClick={() => setWaveSelection(chosenReady)}>Review wave</button>
            </div>}
          </div>

          <div className="p-3.5">
            {roster.length === 0 ? (
              <div className="rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle p-8 text-center">
                <p className="text-sm font-semibold text-ui-fg">
                  Roster needs review. No eligible students found.
                </p>
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-ui-fg">
                  No students match the current filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setFilterTab("all");
                  }}
                  className="text-xs font-bold text-ui-fg underline underline-offset-2 hover:text-ui-fg"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <div
                  aria-hidden="true"
                  className="mb-2.5 hidden grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,2fr)_minmax(0,1.4fr)] gap-3 px-4 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted min-[1240px]:grid"
                >
                  <span>Student</span>
                  <span>Status</span>
                  <span>Details</span>
                  <span className="text-right">Action</span>
                </div>

                <ul className="space-y-2.5" aria-label="Student reports">
                  {filteredRows.map(({ row, waveRow }) => {
                    if (!row) {
                      if (!waveRow) return null;
                      const { studentId, name, admissionNumber, reason, reasonCode, state, needsReview } = waveRow;
                      return <li key={studentId} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-ui-border p-3 text-xs min-[1240px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1fr)]">
                        <div className="flex min-w-0 items-center gap-2">{state === "ready_to_publish" && canPublishWave && waveCheckbox(waveRow)}
                          <div className="min-w-0 break-words"><strong className="text-sm">{name}</strong><p className="text-ui-fg-muted">{admissionNumber}</p></div>
                        </div>
                        <div className="flex flex-wrap gap-1"><StatusBadge {...waveStatuses[state]} />{needsReview && <StatusBadge label="Needs review" tone="warning" borderStyle="dashed" />}</div>
                        {reason && <p className="col-span-2 break-words text-ui-fg-muted min-[1240px]:col-span-1">{reason}</p>}
                        <Link className={`${workspaceControlClass} col-span-2 justify-self-start text-center min-[1240px]:col-span-1 min-[1240px]:col-start-4`} href={reviewHref(studentId, reasonCode === "certification_outdated")}>Review report card<span className="sr-only"> for {name}</span></Link>
                      </li>;
                    }
                    const isPreReleaseOutdated =
                      row.status === "blocked" && row.reasonCode === "certification_outdated";
                    const hasReleasedReport = Boolean(released) && (row.status === "certified" || row.individuallyReleasedAt != null);
                    const isPostReleaseOutdated = hasReleasedReport && row.liveDrift === "outdated";
                    const isPostReleaseUnavailable = hasReleasedReport && row.liveDrift === "unavailable";
                    const changedAreas = row.changedAreas ?? [];
                    const revision = row.issuedRevision ?? null;
                    const rowAmendmentCount = row.amendmentCount ?? 0;

                    return (
                      <li
                        key={row.studentId}
                        className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border p-3 transition min-[1240px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1fr)] ${
                          isPreReleaseOutdated || isPostReleaseOutdated
                            ? "border-status-warning-border bg-status-warning-bg hover:border-status-warning-border"
                            : row.status === "blocked"
                              ? "border-ui-border bg-ui-surface hover:border-ui-border"
                              : row.status === "excluded"
                                ? "border-ui-border bg-ui-surface-subtle"
                                : "border-ui-border bg-ui-surface hover:border-ui-border"
                        }`}
                      >
                        {/* Student */}
                        <div className="flex items-center gap-3 min-w-0">
                          {waveRow?.state === "ready_to_publish" && canPublishWave && waveCheckbox(waveRow)}
                          <div
                            aria-hidden="true"
                            className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold sm:flex ${
                              row.status === "certified"
                                ? "bg-status-success-bg text-status-success-fg border border-status-success-border"
                                : row.status === "excluded"
                                  ? "bg-ui-surface-subtle text-ui-fg-muted border border-ui-border"
                                  : "bg-status-warning-bg text-status-warning-fg border border-status-warning-border"
                            }`}
                          >
                            {getInitials(row.name)}
                          </div>
                          <div className="min-w-0">
                            <span className="sr-only">Student: </span>
                            <strong className="block break-words text-sm font-bold text-ui-fg">
                              {row.name}
                            </strong>
                            <span className="block font-mono text-xs text-ui-fg-muted">
                              {row.admissionNumber}
                            </span>
                          </div>
                        </div>

                        {/* Status */}
                        <div className="flex max-w-[10rem] flex-wrap items-center gap-1.5">
                          <span className="sr-only">Status: </span>
                          {waveRow ? <>
                            <StatusBadge {...waveStatuses[waveRow.state]} />
                            {waveRow.needsReview && <StatusBadge label="Needs review" tone="warning" borderStyle="dashed" />}
                          </> : row.status === "certified" || row.individuallyReleasedAt != null ? (
                            <StatusBadge label={row.individuallyReleasedAt != null ? "Released individually" : partialRelease ? "Published" : "Certified"} tone="success" borderStyle="solid" />
                          ) : row.status === "excluded" ? (
                            <StatusBadge label={row.exclusionSource === "archived_before_term" ? "Archived before term" : row.exclusionSource === "departed_before_term"
                              ? row.departureStatus === "suspended" ? "Suspended before term" : "Withdrawn before term" : "Excluded"} tone="neutral" borderStyle="dotted" />
                          ) : <StatusBadge label={isPreReleaseOutdated ? "Needs re-certification" : "Needs attention"} tone="warning" borderStyle="dashed" />}

                          {revision !== null && revision > 1 && (
                            <span className="inline-flex items-center rounded-full border border-ui-border bg-ui-surface px-2 py-0.5 text-[11px] font-bold text-ui-fg">
                              Rev. {revision}
                            </span>
                          )}
                          {rowAmendmentCount > 0 && (
                            <span className="inline-flex items-center rounded-full bg-status-info-bg px-2 py-0.5 text-[11px] font-bold text-status-info-fg">
                              Amended
                            </span>
                          )}
                          {isPostReleaseOutdated && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-status-warning-bg px-2 py-0.5 text-[11px] font-bold text-status-warning-fg">
                              Live changes
                            </span>
                          )}
                        </div>

                        {/* Reason / Details */}
                        <div className="col-span-2 min-w-0 space-y-1 break-words text-sm text-ui-fg min-[1240px]:col-span-1">
                          <span className="sr-only">Reason: </span>
                          {waveRow?.reason || row.reason ? (
                            <p className="text-xs font-medium leading-relaxed text-ui-fg sm:text-sm">
                              {released && row.status === "excluded" ? row.reason : waveRow?.reason ?? row.reason}
                            </p>
                          ) : isPostReleaseOutdated ? (
                            <p className="text-xs font-medium text-status-warning-fg sm:text-sm">
                              Live records changed since this report was released.
                            </p>
                          ) : isPostReleaseUnavailable ? (
                            <p className="text-xs text-ui-fg-muted">
                              Live change check unavailable right now.
                            </p>
                          ) : rowAmendmentCount > 0 && row.amendedAt ? (
                            <p className="text-xs text-ui-fg-muted">
                              Updated {new Date(row.amendedAt).toLocaleString()}
                            </p>
                          ) : released && row.liveDrift === null ? (
                            <p className="text-xs text-ui-fg-muted">Live changes not checked</p>
                          ) : (
                            <p className="text-xs text-ui-fg-muted">Up to date</p>
                          )}

                          {changedAreas.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {changedAreas.map((area) => (
                                <span
                                  key={area}
                                  className="inline-flex rounded-md border border-status-warning-border bg-status-warning-bg px-2 py-0.5 text-[11px] font-semibold text-status-warning-fg"
                                >
                                  {formatChangedArea(area)}
                                </span>
                              ))}
                            </div>
                          )}

                          {row.exclusionSource === "archived_before_term" ? (
                            <span className="block text-xs text-ui-fg-muted">
                              {row.archivedAt === null
                                ? "Archive date unavailable."
                                : `Archived ${new Date(row.archivedAt).toLocaleString()}.`}{" "}
                              {row.termStartDate === null
                                ? "Term start date unavailable."
                                : `This term began ${new Date(row.termStartDate).toLocaleString()}.`}
                            </span>
                          ) : row.exclusionSource === "departed_before_term" ? (
                            <span className="block text-xs text-ui-fg-muted">
                              {row.departureDay === null
                                ? "Departure date unavailable."
                                : `${row.departureStatus === "suspended" ? "Suspended" : "Withdrawn"} effective ${row.departureDay}.`}{" "}
                              {row.termStartDate === null
                                ? "Term start date unavailable."
                                : `This term began ${new Date(row.termStartDate).toLocaleString()}.`}
                            </span>
                          ) : (
                            row.status === "excluded" && (
                              <span className="block text-xs text-ui-fg-muted">
                                Approved by {row.approvedByName || "Staff member"}
                              </span>
                            )
                          )}
                        </div>

                        {/* Actions */}
                        <div className="col-span-2 flex flex-wrap items-center gap-2 min-[1240px]:col-span-1 min-[1240px]:justify-end">
                          {row.status === "blocked" &&
                            (needsAdmin(row.reasonCode) ? (
                              <span className="text-xs font-medium text-ui-fg-muted sm:text-right">
                                {context.canExclude && row.canExclude
                                  ? "Review this student before excluding them from this release."
                                  : "Contact your school administrator for review"}
                              </span>
                            ) : isPreReleaseOutdated ? (
                              <Link
                                className={`w-full sm:w-auto ${amberLinkButton}`}
                                href={reviewHref(row.studentId, true)}
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                <span>Review &amp; re-certify</span>
                              </Link>
                            ) : (
                              <Link
                                className={`w-full sm:w-auto ${subtleLinkButton}`}
                                href={reviewHref(row.studentId)}
                              >
                                <span>Review report card</span>
                                <ExternalLink className="h-3.5 w-3.5 text-ui-fg-muted" />
                              </Link>
                            ))}

                          {isPostReleaseOutdated && (
                            <Link
                              className={`w-full sm:w-auto ${amberLinkButton}`}
                              href={reviewHref(row.studentId, true)}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Review &amp; amend</span>
                            </Link>
                          )}

                          {(row.status === "certified" || row.individuallyReleasedAt != null) && !isPostReleaseOutdated && (
                            <Link
                              className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-ui-fg-muted transition hover:bg-ui-surface-subtle hover:text-ui-fg focus-visible:outline-2 focus-visible:outline-ui-accent-fg"
                              href={reviewHref(row.studentId)}
                            >
                              <span>View report</span>
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          )}

                          {context.canReleaseIndividual && released && row.exclusionSource === "manual" &&
                            row.activeExclusionId && row.individuallyReleasedAt == null && (
                              <button type="button" className={`w-full sm:w-auto ${secondaryButton}`} onClick={() => {
                                setStudentId(row.studentId);
                                setOpenedExclusionId(row.activeExclusionId);
                                setReason("");
                                setClearedKey(null);
                                setNotifyFamily(false);
                                setError("");
                                setDialog("individual");
                              }}>Release to this student</button>
                            )}

                          {context.canExclude && !released && !partialRelease && row.canExclude && (
                            <button
                              type="button"
                              className={`w-full sm:w-auto ${secondaryButton}`}
                              onClick={() => {
                                setStudentId(row.studentId);
                                setReason("");
                                setChecked(false);
                                setError("");
                                setDialog("exclude");
                              }}
                            >
                              Exclude student
                            </button>
                          )}

                          {context.canExclude &&
                            !released && !partialRelease &&
                            row.canRestore &&
                            row.activeExclusionId && (
                              <button
                                type="button"
                                className={`w-full sm:w-auto ${secondaryButton}`}
                                onClick={() => {
                                  setStudentId(row.studentId);
                                  setOpenedExclusionId(row.activeExclusionId);
                                  setReason("");
                                  setChecked(false);
                                  setError("");
                                  setDialog("restore");
                                }}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Undo exclusion</span>
                              </button>
                            )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            {released && (
              <p className="mt-4 rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2.5 text-xs leading-relaxed text-ui-fg-muted">
                This release keeps the original roster. Individual report corrections can be
                reviewed and published as audited revisions from each student&apos;s report card.
              </p>
            )}
          </div>
        </WorkspacePanel>
        </div>
      )}
      </div>

      {waveSelection && <PublishWaveDialog scope={args} studentIds={waveSelection} contextLabel={contextLabel}
        incompleteExams={incompleteExams && !partialRelease} canPublish={Boolean(context.canRelease && !context.releasesPaused && !scheduledPublication)}
        onClose={() => setWaveSelection(undefined)} onRefresh={() => {
          onRefreshWaves?.();
          setChosenReports([]);
          setFilterTab("all");
          setWaveSelection(undefined);
        }} onPublished={result => {
          setConfirmedWave({ waveNumber: result.waveNumber, releasedAt: result.releasedAt });
          setChosenReports([]);
          setWaveSelection(undefined);
          appToast.success(`Wave ${result.waveNumber} published. ${result.publishedStudentIds.length} ${result.publishedStudentIds.length === 1 ? "report is" : "reports are"} now visible to families.`);
        }} />}

      {dialog === "individual" && selected && openedExclusionId && (
        <ReviewDialog title="Release this student's report?" onClose={close}>
          <p>{selected.name} ({selected.admissionNumber}) in {contextLabel}</p>
          <p>Only this student&apos;s report will be released. Classmates keep their current access.</p>
          <p className="rounded-lg bg-ui-surface-subtle p-3 text-sm">Original exclusion reason: {selected.reason}</p>
          {!context.canReleaseIndividual || !released ? <p role="alert">Individual release is no longer available.</p>
            : !individualReview ? <p role="status">Checking the certified report...</p>
            : individualReview.unavailableReason ? <p role="alert">{individualReview.unavailableReason}</p> : null}
          {individualReview?.reviewedKey && (
            <>
              <p>Certified {new Date(individualReview.certifiedAt).toLocaleString()}.</p>
              <label className="flex gap-3">
                <input type="checkbox" disabled={pending} checked={clearedKey === individualReview.reviewedKey}
                  onChange={event => setClearedKey(event.target.checked ? individualReview.reviewedKey : null)} />
                I confirmed this student is cleared for release. If unpaid fees held the report, I verified payment.
              </label>
              {clearedKey && clearedKey !== individualReview.reviewedKey && <p role="alert">The report or exclusion changed. Review it and confirm again.</p>}
              <label className="block text-sm font-semibold">
                Reason for release
                <textarea className="mt-2 block w-full rounded-lg border p-2" value={reason}
                  onChange={event => setReason(event.target.value)} disabled={pending}
                  aria-describedby="individual-release-reason-help" maxLength={500} rows={3} />
              </label>
              <p id="individual-release-reason-help" className="text-sm">Use 10 to 500 characters. This reason stays private to staff.</p>
              {releaseKind === "full_term" && <label className="flex gap-3">
                <input type="checkbox" checked={notifyFamily} disabled={pending} onChange={event => setNotifyFamily(event.target.checked)} />
                Show a report update in the family portal
              </label>}
            </>
          )}
          {error && <p role="alert" className="text-status-error-fg">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} disabled={pending} onClick={close}>Cancel</button>
            {!pending && <Link className={subtleLinkButton} href={reviewHref(selected.studentId)}>Review report card</Link>}
            <button type="button" className={primaryButton}
              disabled={pending || !released || !context.canReleaseIndividual || !individualReview?.reviewedKey ||
                clearedKey !== individualReview.reviewedKey || reason.trim().length < 10}
              onClick={async () => {
                if (!clearedKey) return;
                setPending(true);
                setError("");
                try {
                  await releaseStudent({ ...args, exclusionId: openedExclusionId, reviewedKey: clearedKey,
                    reason: reason.trim(), notifyFamily: releaseKind === "full_term" && notifyFamily, confirmation: true });
                  setDialog(null);
                  appToast.success("Report released to the student's family.");
                  window.setTimeout(() => releasedHeading.current?.focus(), 0);
                } catch (error) {
                  setError(error instanceof Error ? error.message : "Could not release the report.");
                } finally {
                  setPending(false);
                }
              }}>{pending ? "Releasing report..." : "Release report"}</button>
          </div>
        </ReviewDialog>
      )}

      {/* Exclude dialog */}
      {dialog === "exclude" && selected && (
        <ReviewDialog title="Exclude student?" onClose={close}>
          <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm">
            <p className="font-semibold text-ui-fg">
              {selected.name} ({selected.admissionNumber}) from {contextLabel}
            </p>
          </div>
          <p className="text-sm leading-relaxed text-ui-fg-muted">
            This student will not receive this class release, even if a report is certified. You
            can undo this exclusion before the class is released. The decision is recorded for
            review.
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="exclusion-reason-input"
                className="text-sm font-semibold text-ui-fg"
              >
                Reason
              </label>
              <span id="exclusion-reason-count" className="text-xs text-ui-fg-muted">
                {reasonLength}/500 (min 10)
              </span>
            </div>
            <textarea
              id="exclusion-reason-input"
              className="block w-full rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm font-normal text-ui-fg outline-none transition focus:border-ui-accent-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? "exclusion-error" : "exclusion-reason-count"}
              rows={4}
              maxLength={500}
              placeholder="Explain why this student is excluded from this term's class release..."
            />
          </div>
          {error && (
            <p
              id="exclusion-error"
              role="alert"
              className="rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg"
            >
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              className={secondaryButton}
              onClick={close}
              disabled={pending}
            >
              Cancel
            </button>
            <button
              type="button"
              className={primaryButton}
              disabled={pending || reasonLength < 10 || reasonLength > 500}
              onClick={async () => {
                setPending(true);
                setError("");
                try {
                  await exclude({
                    ...args,
                    studentId: selected.studentId as Id<"students">,
                    reason: reason.trim(),
                  });
                  setDialog(null);
                  setReason("");
                  appToast.success("Exclusion recorded. Review the updated roster.");
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Exclusion failed.");
                } finally {
                  setPending(false);
                }
              }}
            >
              Confirm exclusion
            </button>
          </div>
        </ReviewDialog>
      )}

      {/* Restore exclusion dialog */}
      {dialog === "restore" && selected && openedExclusionId && (
        <ReviewDialog title="Undo student exclusion?" onClose={close}>
          <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm">
            <p className="font-semibold text-ui-fg">
              {selected.name} ({selected.admissionNumber}) in {contextLabel}
            </p>
          </div>
          <p className="text-sm leading-relaxed text-ui-fg-muted">
            Restoring this student returns them to the class release roster. They must still meet
            all certification and enrollment checks before this class can be released. Both the
            original exclusion and this reversal remain in the audit history.
          </p>
          {selected.status === "excluded" && selected.reason && (
            <p className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm text-ui-fg">
              <span className="font-semibold text-ui-fg">Original exclusion reason: </span>
              {selected.reason}
            </p>
          )}
          {selected.activeExclusionId !== openedExclusionId && (
            <p
              role="alert"
              className="rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg"
            >
              This exclusion changed. Close this window and review the updated roster before
              restoring.
            </p>
          )}
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm text-ui-fg">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-ui-border text-ui-fg focus:ring-ui-accent-fg"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{restoreConfirmation}</span>
          </label>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="restore-reason-input"
                className="text-sm font-semibold text-ui-fg"
              >
                Reason
              </label>
              <span id="restore-reason-count" className="text-xs text-ui-fg-muted">
                {reasonLength}/500 (min 10)
              </span>
            </div>
            <textarea
              id="restore-reason-input"
              className="block w-full rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm font-normal text-ui-fg outline-none transition focus:border-ui-accent-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? "restore-error" : "restore-reason-count"}
              rows={4}
              maxLength={500}
              placeholder="Explain why this exclusion is being undone..."
            />
          </div>
          {error && (
            <p
              id="restore-error"
              role="alert"
              className="rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg"
            >
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              className={secondaryButton}
              onClick={close}
              disabled={pending}
            >
              Cancel
            </button>
            <button
              type="button"
              className={primaryButton}
              disabled={
                pending ||
                !checked ||
                selected.activeExclusionId !== openedExclusionId ||
                reasonLength < 10 ||
                reasonLength > 500
              }
              onClick={async () => {
                setPending(true);
                setError("");
                try {
                  await restore({
                    ...args,
                    studentId: selected.studentId as Id<"students">,
                    exclusionId: openedExclusionId,
                    reason: reason.trim(),
                    confirmation: restoreConfirmation,
                  });
                  setDialog(null);
                  setOpenedExclusionId(null);
                  setChecked(false);
                  setReason("");
                  appToast.success("Exclusion undone. Review the updated roster.");
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Restoration failed.");
                } finally {
                  setPending(false);
                }
              }}
            >
              {pending ? "Restoring student..." : "Confirm restoration"}
            </button>
          </div>
        </ReviewDialog>
      )}

      {/* Release confirmation dialog */}
      {dialog === "release" && readiness && (
        <ReviewDialog title="Release class results?" onClose={close}>
          <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3.5 space-y-1 text-sm">
            <p className="font-semibold text-ui-fg">{contextLabel}</p>
            <p className="text-ui-fg-muted">
              {readiness.eligibleCount} eligible, {readiness.certifiedCount} certified,{" "}
              {readiness.excludedCount} excluded.
            </p>
          </div>
          <p className="text-sm leading-relaxed text-ui-fg-muted">
            Families of the eligible students will be able to see their certified reports.
            Excluded students will not receive this release. The released roster is frozen. Later
            report corrections require a reviewed re-certification.
          </p>

          {/* Timing selector */}
          <fieldset className="space-y-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-3.5">
            <legend className="px-1 text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
              Release timing ({schoolTimezone})
            </legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  { id: "immediate", label: "Release now", hint: "Live immediately" },
                  { id: "cooldown", label: "In 10 minutes", hint: "Cancelable grace window" },
                  { id: "scheduled", label: "Schedule", hint: `Default ${defaultReleaseTime}` },
                ] as const
              ).map((option) => {
                const active = releaseMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setReleaseMode(option.id);
                      setError("");
                      if (option.id === "scheduled" && !scheduledDateTime) {
                        setScheduledDateTime(
                          suggestNextReleaseInput(schoolTimezone, defaultReleaseTime),
                        );
                      }
                    }}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? "border-ui-accent bg-ui-accent text-ui-accent-contrast shadow-xs"
                        : "border-ui-border bg-ui-surface text-ui-fg hover:border-ui-border"
                    }`}
                  >
                    <p className="text-xs font-bold">{option.label}</p>
                    <p
                      className={`mt-0.5 text-[11px] ${
                        active ? "text-ui-accent-contrast" : "text-ui-fg-muted"
                      }`}
                    >
                      {option.hint}
                    </p>
                  </button>
                );
              })}
            </div>

            {releaseMode === "scheduled" && (
              <div className="pt-2 space-y-1">
                <label
                  htmlFor="release-scheduled-datetime"
                  className="block text-xs font-semibold text-ui-fg"
                >
                  Go-live date &amp; time ({schoolTimezone})
                </label>
                <input
                  id="release-scheduled-datetime"
                  type="datetime-local"
                  value={scheduledDateTime}
                  onChange={(e) => {
                    setScheduledDateTime(e.target.value);
                    setError("");
                  }}
                  className="block min-h-10 w-full rounded-xl border border-ui-border bg-ui-surface px-3 py-2 text-xs font-semibold text-ui-fg outline-none focus:border-ui-accent-fg"
                />
                <p className="text-[11px] text-ui-fg-muted">
                  Reports stay hidden until this time. If any marks change before go-live, auto-release
                  halts safely without emailing parents.
                </p>
              </div>
            )}
          </fieldset>

          {/* Parent notification toggle & pre-send audience preview */}
          {canSendParentEmails && (
            <div className="rounded-xl border border-ui-border bg-ui-surface p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-ui-fg">
                    <Mail className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
                    <span>Notify parents by email</span>
                  </p>
                  <p className="text-[11px] text-ui-fg-muted">
                    Sends a Family Portal link to active linked guardians (never includes scores or
                    grades).
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={notifyParents}
                  aria-label="Notify parents by email"
                  onClick={() => setNotifyParents((prev) => !prev)}
                  className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                    notifyParents ? "bg-ui-accent" : "bg-ui-surface-subtle"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-ui-surface shadow-xs transition ${
                      notifyParents ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              {notifyParents && emailPreview && (
                <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-xs space-y-2">
                  <p className="font-semibold text-ui-fg">
                    {emailPreview.uniqueEmailCount}{" "}
                    {emailPreview.uniqueEmailCount === 1 ? "parent email" : "parent emails"} across{" "}
                    {emailPreview.deliverableGuardianCount}{" "}
                    {emailPreview.deliverableGuardianCount === 1 ? "guardian" : "guardians"}
                    {emailPreview.studentsWithoutEmail.length > 0 && (
                      <>
                        {" · "}
                        <span className="text-status-warning-fg">
                          {emailPreview.studentsWithoutEmail.length}{" "}
                          {emailPreview.studentsWithoutEmail.length === 1
                            ? "student has"
                            : "students have"}{" "}
                          no linked parent email
                        </span>
                      </>
                    )}
                  </p>

                  {emailPreview.studentsWithoutEmail.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowMissingParents((prev) => !prev)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-ui-fg underline underline-offset-2 hover:text-ui-fg"
                      >
                        <span>
                          {showMissingParents ? "Hide" : "Show"} students without linked parent email
                        </span>
                        {showMissingParents ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                      {showMissingParents && (
                        <ul className="mt-1.5 max-h-28 overflow-y-auto space-y-1 rounded-lg border border-ui-border bg-ui-surface p-2 text-[11px] text-ui-fg">
                          {emailPreview.studentsWithoutEmail.map((student) => (
                            <li key={student.studentId}>
                              {student.name} ({student.admissionNumber})
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {emailPreview.willExceedDailyQuota && (
                    <p className="rounded-lg border border-status-warning-border bg-status-warning-bg px-2.5 py-1.5 text-[11px] font-semibold text-status-warning-fg">
                      Daily email quota warning: {emailPreview.remainingDailyQuota} of{" "}
                      {emailPreview.dailyQuotaLimit} sends remaining today (UTC). Overflow emails
                      will pause automatically and resume after 00:05 UTC.
                    </p>
                  )}

                  {!emailPreview.emailConfigured && (
                    <p className="rounded-lg border border-status-warning-border bg-status-warning-bg px-2.5 py-1.5 text-[11px] font-semibold text-status-warning-fg">
                      Platform email sender is not configured yet. Emails will queue as failed until
                      configured.
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-ui-fg-muted">
                    <span>
                      Reply-To: {emailPreview.replyToEmail ?? "Not configured"}
                    </span>
                    <Link
                      href="/admin/settings#communications"
                      className="font-semibold text-ui-fg underline underline-offset-2 hover:text-ui-fg"
                    >
                      Configure email &amp; timezone settings
                    </Link>
                  </div>
                </div>
              )}

              {notifyParents && !emailPreview && (
                <div className="flex items-center justify-between text-[11px] text-ui-fg-muted">
                  <span>Checking parent email recipients...</span>
                  <Link
                    href="/admin/settings#communications"
                    className="font-semibold text-ui-fg underline underline-offset-2 hover:text-ui-fg"
                  >
                    Configure email &amp; timezone settings
                  </Link>
                </div>
              )}
            </div>
          )}

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm text-ui-fg">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-ui-border text-ui-fg focus:ring-ui-accent-fg"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{acknowledgement}</span>
          </label>
          {staleReview && (
            <p
              role="alert"
              className="rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg"
            >
              {staleReviewMessage}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg"
            >
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              className={secondaryButton}
              disabled={pending}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className={primaryButton}
              disabled={
                !!context.releasesPaused ||
                !context.canRelease ||
                !checked ||
                !current ||
                !readiness.ready ||
                !readiness.reviewKey ||
                (releaseMode === "scheduled" && !scheduledDateTime) ||
                pending
              }
              onClick={async () => {
                if (!readiness.reviewKey) return;
                let scheduledFor: number | undefined;
                if (releaseMode === "scheduled") {
                  const parsed = parseWallClockInTimezone(scheduledDateTime, schoolTimezone);
                  if (!parsed || parsed <= Date.now()) {
                    setError("Choose a future release date and time.");
                    return;
                  }
                  scheduledFor = parsed;
                }
                setPending(true);
                setError("");
                try {
                  const result = await release({
                    ...args,
                    reviewedKey: readiness.reviewKey,
                    confirmation,
                    ...(incompleteExams ? { acknowledgeIncompleteExams: true } : {}),
                    mode: releaseMode,
                    ...(scheduledFor !== undefined ? { scheduledFor } : {}),
                    notifyParents: canSendParentEmails && notifyParents,
                  });
                  if (releaseMode === "immediate") {
                    setSavedRelease(result);
                    appToast.success("Released to families.");
                    window.setTimeout(() => releasedHeading.current?.focus(), 0);
                  } else {
                    appToast.success(
                      releaseMode === "cooldown"
                        ? "Release scheduled with a 10-minute cancelable cooldown."
                        : `Release scheduled for ${formatDateTimeInTimezone(
                            scheduledFor ?? Date.now(),
                            schoolTimezone,
                          )}.`,
                    );
                  }
                  setDialog(null);
                } catch (e) {
                  const message = e instanceof Error ? e.message : "Release failed.";
                  if (/roster changed|not ready|different review/i.test(message)) {
                    setStaleKey(readiness.reviewKey);
                    setChecked(false);
                  } else {
                    setError(message);
                  }
                } finally {
                  setPending(false);
                }
              }}
            >
              {pending
                ? releaseMode === "immediate"
                  ? "Releasing results..."
                  : "Scheduling release..."
                : releaseMode === "immediate"
                  ? "Release class results"
                  : releaseMode === "cooldown"
                    ? "Schedule 10-min release"
                    : "Schedule class release"}
            </button>
          </div>
        </ReviewDialog>
      )}

      {/* Revoke / recall release dialog */}
      {dialog === "revoke" && released && (
        <ReviewDialog title="Recall / revoke class release?" onClose={close}>
          <div className="rounded-xl border border-status-error-border bg-status-error-bg p-3.5 space-y-1 text-sm text-status-error-fg">
            <p className="font-bold">{contextLabel}</p>
            <p className="text-xs leading-relaxed text-status-error-fg">
              Revoking immediately hides these reports from the Family Portal and cancels any unsent
              or paused parent emails. The release and revocation remain preserved in audit history,
              and you can re-release after making corrections.
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm text-ui-fg">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-ui-border text-ui-fg focus:ring-ui-accent-fg"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{revokeConfirmation}</span>
          </label>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="revoke-reason-input"
                className="text-sm font-semibold text-ui-fg"
              >
                Reason for recalling this release
              </label>
              <span id="revoke-reason-count" className="text-xs text-ui-fg-muted">
                {reasonLength}/500 (min 10)
              </span>
            </div>
            <textarea
              id="revoke-reason-input"
              className="block w-full rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm font-normal text-ui-fg outline-none transition focus:border-ui-accent-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? "revoke-error" : "revoke-reason-count"}
              rows={4}
              maxLength={500}
              placeholder="Explain why this published class release must be recalled..."
            />
          </div>

          {error && (
            <p
              id="revoke-error"
              role="alert"
              className="rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg"
            >
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              className={secondaryButton}
              disabled={pending}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className={dangerButton}
              disabled={pending || !checked || reasonLength < 10 || reasonLength > 500}
              onClick={async () => {
                setPending(true);
                setError("");
                try {
                  await revokeRelease({
                    ...args,
                    reason: reason.trim(),
                    confirmation: revokeConfirmation,
                  });
                  setSavedRelease(null);
                  setDialog(null);
                  setReason("");
                  setChecked(false);
                  appToast.success(
                    "Class release recalled. Reports are now hidden from families and unsent emails were cancelled.",
                  );
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Could not revoke release.");
                } finally {
                  setPending(false);
                }
              }}
            >
              {pending ? "Recalling release..." : "Confirm recall"}
            </button>
          </div>
        </ReviewDialog>
      )}
    </section>
  );
}
