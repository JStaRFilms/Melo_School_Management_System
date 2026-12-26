"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { usePaginatedQuery, useQuery } from "convex/react";
import { ChevronRight } from "lucide-react";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { useAdminFeatures } from "@/AdminWorkspaceFrame";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { ReportTypeSelect, useReportType } from "../components/ReportTypeSelect";
import { ClassReleasePanel } from "./ClassReleasePanel";
import { ReleasePauseControl } from "./ReleasePauseControl";

type Selection = { sessionId: string; termId: string; classId: string };
const pageSize = 24;
function ReleasePageContent({
  schoolId,
  useDeepLink,
}: {
  schoolId: Id<"schools">;
  useDeepLink: boolean;
}) {
  const params = useSearchParams();
  const { releaseKind, setReleaseKind } = useReportType();
  const router = useRouter();
  const features = useAdminFeatures();
  const { workspaceAccess } = useAuth();
  const [resetRequired, setResetRequired] = useState(!useDeepLink);
  const [showPicker, setShowPicker] = useState(false);
  const wrongBranch = !resetRequired && isDifferentClassBranch(params, schoolId);
  const context = useQuery(api.functions.academic.resultPublication.getReleaseContext, wrongBranch ? "skip" : { schoolId });
  const authorized = !wrongBranch && !!context && context.schoolId === schoolId;
  const [pendingNavigation, setPendingNavigation] = useState<{
    from: string;
    to: string;
  } | null>(null);
  const url = params.toString();

  useEffect(() => {
    if (!resetRequired) return;
    const clean = new URLSearchParams(url);
    clean.delete("schoolId");
    clean.delete("sessionId");
    clean.delete("termId");
    clean.delete("classId");
    if (clean.toString() !== url)
      router.replace(`/assessments/report-cards/release${clean.size ? `?${clean}` : ""}`);
    else setResetRequired(false);
  }, [resetRequired, router, url]);

  useEffect(() => {
    if (pendingNavigation && url !== pendingNavigation.from) setPendingNavigation(null);
  }, [pendingNavigation, url]);

  const navigating =
    resetRequired ||
    (!!pendingNavigation && url === pendingNavigation.from && pendingNavigation.to !== url);
  const selection: Selection = {
    sessionId: navigating ? "" : params.get("sessionId") ?? "",
    termId: navigating ? "" : params.get("termId") ?? "",
    classId: navigating ? "" : params.get("classId") ?? "",
  };

  const navigate = (next: Selection) => {
    const search = new URLSearchParams(url);
    for (const key of ["sessionId", "termId", "classId"] as const) {
      if (next[key]) search.set(key, next[key]);
      else search.delete(key);
    }
    setPendingNavigation({ from: url, to: search.toString() });
    router.push(`/assessments/report-cards/release${search.size ? `?${search}` : ""}`);
  };

  const [pauseTransition, setPauseTransition] = useState<boolean | null>(null);
  const sessions = usePaginatedQuery(
    api.functions.academic.resultPublication.listReleaseSessions,
    authorized ? { schoolId } : "skip",
    { initialNumItems: pageSize },
  );
  const classes = usePaginatedQuery(
    api.functions.academic.resultPublication.listReleaseClasses,
    authorized ? { schoolId } : "skip",
    { initialNumItems: pageSize },
  );
  const releases = usePaginatedQuery(
    api.functions.academic.resultPublication.listReleasedClasses,
    authorized ? { schoolId, releaseKind } : "skip",
    { initialNumItems: pageSize },
  );
  const hasTuple = !!(selection.sessionId && selection.termId && selection.classId);
  const selected = useQuery(
    api.functions.academic.resultPublication.getReleaseSelection,
    authorized && hasTuple
      ? {
          schoolId,
          sessionId: selection.sessionId as Id<"academicSessions">,
          termId: selection.termId as Id<"academicTerms">,
          classId: selection.classId as Id<"classes">,
          releaseKind,
        }
      : "skip",
  );

  const verifiedSession = selected?.session.id ?? sessions.results.find(row => row.id === selection.sessionId)?.id;
  const terms = usePaginatedQuery(
    api.functions.academic.resultPublication.listReleaseTerms,
    authorized && verifiedSession ? { schoolId, sessionId: verifiedSession } : "skip",
    { initialNumItems: pageSize },
  );

  useEffect(() => {
    if (pauseTransition !== null && context?.releasesPaused === pauseTransition)
      setPauseTransition(null);
  }, [pauseTransition, context?.releasesPaused]);

  if (wrongBranch || selected === null) return <UnavailableClassSelection href="/assessments/report-cards/release" />;
  if (!authorized || !context) {
    return (
      <main className="py-6 text-sm font-medium text-ui-fg-muted" role="status">
        Loading release options...
      </main>
    );
  }

  const transitioning = pauseTransition !== null && pauseTransition !== context.releasesPaused;
  const releasesPaused = context.releasesPaused || (transitioning && pauseTransition === true);
  const sessionOptions = selected
    ? [selected.session, ...sessions.results.filter((s) => s.id !== selected.session.id)]
    : sessions.results;
  const termOptions = selected
    ? [selected.term, ...terms.results.filter((t) => t.id !== selected.term.id)]
    : terms.results;
  const classOptions = selected
    ? [selected.klass, ...classes.results.filter((c) => c.id !== selected.klass.id)]
    : classes.results;
  const currentSession = sessionOptions.find((s) => s.id === selection.sessionId);
  const currentTerm = termOptions.find(
    (t) => t.id === selection.termId && t.sessionId === selection.sessionId,
  );
  const currentClass = classOptions.find((c) => c.id === selection.classId);
  const isCurrentTuple = !!selected && !!currentSession && !!currentTerm && !!currentClass;
  const unarchivedTuple = isCurrentTuple && !currentSession.isArchived &&
    !currentTerm.isArchived && !currentClass.isArchived;
  const eligiblePeriod = unarchivedTuple && currentSession.isActive && currentTerm.isActive;
  const closedPeriod = isCurrentTuple && (!currentSession.isActive || currentSession.isArchived || !currentTerm.isActive || currentTerm.isArchived);
  const historical = closedPeriod && releaseKind === "full_term" ? {
    published: selected.released,
    permissions: {
      canManageRules: context.canExclude && workspaceAccess?.state === "ready" &&
        workspaceAccess.effectiveCapabilities?.includes("academic.grading_bands.manage") === true,
      canConfirmEnrollment: context.canExclude && (context.canPublishFinal ?? context.canRelease),
      canPublishFinal: context.canPublishFinal ?? context.canRelease,
    },
  } : undefined;

  const backToReportsParams = new URLSearchParams({ schoolId, releaseKind });
  if (selection.sessionId) backToReportsParams.set("sessionId", selection.sessionId);
  if (selection.termId) backToReportsParams.set("termId", selection.termId);
  if (selection.classId) backToReportsParams.set("classId", selection.classId);

  const loadMore = (
    list: { status: string; loadMore: (numItems: number) => void },
    label: string,
  ) =>
    list.status === "CanLoadMore" && (
      <button
        type="button"
        className={`${workspaceControlClass} mt-2`}
        onClick={() => list.loadMore(pageSize)}
      >
        Load more {label}
      </button>
    );

  const reportCardsHref = `/assessments/report-cards?${backToReportsParams}`;
  const classSummary = selected && `${context.schoolName} · ${selected.session.name} · ${selected.term.name} · ${releaseKind === "midterm_ca" ? "Midterm / CA Report" : "Full-Term Report Card"}`;
  const pickerOpen = !isCurrentTuple || showPicker;

  return (
    <main className="min-w-0 space-y-4 pb-20 pt-6 text-ui-fg">
      <PageHeader tone="first-bell" eyebrow={<><span>Academics</span><ChevronRight size={12} aria-hidden="true" /><Link href={reportCardsHref} className="hover:underline">Report Cards</Link></>}
        title="Class result release" description="Publish certified reports to families. Certification alone doesn’t publish a report." />
      <section aria-label="Class, period and school release status" className={`space-y-3 rounded-xl border border-ui-border p-3.5 sm:p-4 ${selected ? "border-l-4 border-l-ui-accent-fg bg-ui-surface-subtle" : "bg-ui-surface"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            {selected && <p className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Class readiness</p>}
            <h2 className="break-words text-lg font-extrabold">{selected ? selected.klass.name : "Choose a class and term"}</h2>
            <p className="break-words text-xs font-semibold text-ui-fg-muted">{classSummary ?? context.schoolName}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ReleasePauseControl schoolId={schoolId} school={context.schoolName} paused={context.releasesPaused}
              reason={context.releasePauseReason} updatedAt={context.releasePauseUpdatedAt} canManage={context.canExclude}
              transition={transitioning} onTransition={setPauseTransition} />
            {isCurrentTuple && <button type="button" className={workspaceControlClass} aria-expanded={pickerOpen}
              aria-controls="release-picker" onClick={() => setShowPicker(value => !value)}>
              {showPicker ? "Hide class and term picker" : "Change class or term"}
            </button>}
          </div>
        </div>
        <div id="release-picker" hidden={!pickerOpen}>
          <div className="grid min-w-0 grid-cols-1 gap-3 border-t border-ui-border pt-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0">
              <label htmlFor="release-session" className="mb-1 block text-xs font-bold">Session</label>
              <select id="release-session" className={workspaceInputClass} value={currentSession ? selection.sessionId : ""}
                onChange={event => navigate({ sessionId: event.target.value, termId: "", classId: "" })}>
                <option value="">Select session</option>
                {sessionOptions.map(session => <option key={session.id} value={session.id}>
                  {session.name}{session.isArchived ? " (archived)" : !session.isActive ? " (inactive)" : ""}
                </option>)}
              </select>
              {loadMore(sessions, "sessions")}
            </div>
            <div className="min-w-0">
              <label htmlFor="release-term" className="mb-1 block text-xs font-bold">Term</label>
              <select id="release-term" className={workspaceInputClass} value={currentTerm ? selection.termId : ""}
                disabled={!currentSession} onChange={event => navigate({ ...selection, termId: event.target.value })}>
                <option value="">Select term</option>
                {termOptions.map(term => <option key={term.id} value={term.id}>
                  {term.name}{term.isArchived ? " (archived)" : !term.isActive ? " (inactive)" : ""}
                </option>)}
              </select>
              {currentSession && loadMore(terms, "terms")}
            </div>
            <div className="min-w-0">
              <label htmlFor="release-class" className="mb-1 block text-xs font-bold">Class</label>
              <select id="release-class" className={workspaceInputClass} value={currentClass ? selection.classId : ""}
                onChange={event => navigate({ ...selection, classId: event.target.value })}>
                <option value="">Select class</option>
                {classOptions.map(klass => <option key={klass.id} value={klass.id}>
                  {klass.name}{klass.isArchived ? " (archived)" : ""}
                </option>)}
              </select>
              {loadMore(classes, "classes")}
            </div>
            <ReportTypeSelect inToolbar />
          </div>
        </div>
      </section>
      {unarchivedTuple && <ClassWorkspaceContext selection={{ schoolId, ...selection }} tabsOnly
        className={currentClass.name} termName={currentTerm.name} sessionName={currentSession.name} releaseKind={releaseKind} />}
      {!navigating && isCurrentTuple && (selected.released || eligiblePeriod || historical) ? (
        <ClassReleasePanel key={`${schoolId}:${selection.sessionId}:${selection.termId}:${selection.classId}:${releaseKind}`}
          historical={historical} releaseKind={releaseKind} onSwitchToMidterm={() => setReleaseKind("midterm_ca")} schoolId={schoolId} selection={selection}
          context={{
            school: context.schoolName, session: currentSession.name, term: currentTerm.name, klass: currentClass.name,
            canRelease: context.canRelease && !releasesPaused && !transitioning && eligiblePeriod,
            canCertify: features?.bulkCertification === true && (context.canPublishFinal ?? context.canRelease) && eligiblePeriod,
            canReviewWaves: eligiblePeriod,
            canCancelScheduled: context.canPublishFinal ?? context.canRelease,
            canExclude: context.canExclude && eligiblePeriod,
            canReleaseIndividual: unarchivedTuple && context.canExclude && context.canRelease && !releasesPaused && !transitioning,
            releasesPaused,
            schoolTimezone: context.schoolTimezone, defaultReleaseTime: context.defaultReleaseTime,
            canRevokeRelease: context.canRevokeRelease, canSendParentEmails: context.canSendParentEmails,
          }} />
      ) : <p role="status" className="px-1 text-sm text-ui-fg-muted">
        {navigating || (hasTuple && selected === undefined) ? "Loading release options..."
          : closedPeriod && releaseKind === "midterm_ca"
            ? "Historical recovery is only for graded full-term reports. Midterm / CA reports can’t be recovered here."
          : hasTuple && !eligiblePeriod
            ? "New releases require an active session and term and a class that has not been archived. You can still review past releases."
            : "Select a session, term and class to review the roster."}
      </p>}
      <WorkspacePanel compact title="Find a published class" description="Review past releases or open a scheduled release.">
        <div className="space-y-2 px-3.5 pb-3.5">
          {releases.results.length > 0 ? <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {releases.results.map(row => {
              const isSelected = row.sessionId === selection.sessionId && row.termId === selection.termId && row.classId === selection.classId;
              return <li key={row.id}><button type="button" aria-pressed={isSelected}
                className={`${workspaceControlClass} w-full !justify-between text-left aria-pressed:border-ui-accent-fg`}
                onClick={() => { setShowPicker(false); navigate({ sessionId: row.sessionId, termId: row.termId, classId: row.classId }); }}>
                <span className="min-w-0 break-words py-1">{row.label}<span className="block font-normal text-ui-fg-muted">
                  {new Date(row.scheduledFor ?? row.releasedAt).toLocaleDateString()}
                </span></span>
                {row.status === "scheduled" && <StatusBadge label="Scheduled" tone="info" borderStyle="dashed" />}
              </button></li>;
            })}
          </ul> : <p role="status" className="text-xs text-ui-fg-muted">
            {releases.status === "LoadingFirstPage" ? "Loading class releases…" : "No published or scheduled classes yet."}
          </p>}
          {loadMore(releases, "published classes")}
        </div>
      </WorkspacePanel>
    </main>
  );
}

function SelectedBranchReleasePage({ schoolId }: { schoolId: Id<"schools"> | null }) {
  const [branch, setBranch] = useState<{
    schoolId: Id<"schools"> | null;
    switched: boolean;
  }>({ schoolId: null, switched: false });
  // Keep the last branch across a brief workspace loading state. Change state
  // during render so no old URL tuple reaches the new branch, even for one frame.
  if (schoolId && branch.schoolId !== schoolId)
    setBranch({ schoolId, switched: branch.schoolId !== null || branch.switched });
  return schoolId ? (
    <ReleasePageContent
      key={schoolId}
      schoolId={schoolId}
      useDeepLink={!branch.switched && (branch.schoolId === null || branch.schoolId === schoolId)}
    />
  ) : (
    <main className="py-6 text-sm font-medium text-ui-fg-muted" role="status">
      Loading release options...
    </main>
  );
}

export default function ClassReleasePage() {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : null;
  return (
    <Suspense
      fallback={
        <p role="status" className="py-6 text-sm font-medium text-ui-fg-muted">
          Loading release options...
        </p>
      }
    >
      <SelectedBranchReleasePage schoolId={schoolId} />
    </Suspense>
  );
}
