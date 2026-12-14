"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { usePaginatedQuery, useQuery } from "convex/react";
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  History,
  Info,
  Target,
  Users,
} from "lucide-react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { ReportTypeSelect, useReportType } from "../components/ReportTypeSelect";
import { ClassReleasePanel } from "./ClassReleasePanel";
import { ReleasePauseControl } from "./ReleasePauseControl";

type Selection = { sessionId: string; termId: string; classId: string };
const pageSize = 24;
const moreButton =
  "mt-2 inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-50";
const selectStyle =
  "mt-1.5 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400";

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
  const [resetRequired, setResetRequired] = useState(!useDeepLink);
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
      <main className="mx-auto max-w-6xl p-6 text-sm font-medium text-slate-500" role="status">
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
  const canInspect = isCurrentTuple && selected.released;
  const unarchivedTuple = isCurrentTuple && !currentSession.isArchived &&
    !currentTerm.isArchived && !currentClass.isArchived;
  const eligiblePeriod = unarchivedTuple && currentSession.isActive && currentTerm.isActive;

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
        className={moreButton}
        onClick={() => list.loadMore(pageSize)}
      >
        Load more {label}
      </button>
    );

  return (
    <div className="min-h-full w-full bg-slate-50/40">
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 pb-20 text-slate-900 sm:p-8">
        {/* Page Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400"
            >
              <Link href="/admin/dashboard" className="transition hover:text-slate-900">
                Admin
              </Link>
              <ChevronRight className="h-3 w-3 opacity-60" aria-hidden="true" />
              <Link
                href={`/assessments/report-cards?${backToReportsParams}`}
                className="transition hover:text-slate-900"
              >
                Report Cards
              </Link>
              <ChevronRight className="h-3 w-3 opacity-60" aria-hidden="true" />
              <span className="text-slate-900">Class Result Release</span>
            </nav>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
              Class result release
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-600">
              Certify each student&apos;s report, verify there are no uncertified live edits, then
              release the reviewed class results to families.
            </p>
          </div>

          {!unarchivedTuple && <Link
            href={`/assessments/report-cards?${backToReportsParams}`}
            className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 sm:self-auto"
          >
            <ArrowLeft className="h-4 w-4 text-slate-400" />
            <span>Report cards</span>
          </Link>}
        </header>
        {unarchivedTuple && <ClassWorkspaceContext selection={{ schoolId, ...selection }}
          className={currentClass.name} termName={currentTerm.name} sessionName={currentSession.name} releaseKind={releaseKind} />}

        {/* School release status control (compact bar when active, prominent alert when paused) */}
        <ReleasePauseControl
          schoolId={schoolId}
          school={context.schoolName}
          paused={context.releasesPaused}
          reason={context.releasePauseReason}
          updatedAt={context.releasePauseUpdatedAt}
          canManage={context.canExclude}
          transition={transitioning}
          onTransition={setPauseTransition}
        />

        {/* Period & Class Selector */}
        <AdminSurface
          intensity="medium"
          rounded="2xl"
          className="border-slate-200/80 bg-white p-4 sm:p-5"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                <Building2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                School
              </span>
              <div className="flex min-h-11 items-center rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 text-sm font-semibold text-slate-800">
                <span className="truncate">{context.schoolName}</span>
              </div>
            </div>

            <div>
              <label
                className="flex items-center gap-1.5 text-xs font-bold text-slate-700"
                htmlFor="release-session"
              >
                <CalendarDays className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                Session
              </label>
              <select
                id="release-session"
                className={selectStyle}
                value={currentSession ? selection.sessionId : ""}
                onChange={(e) =>
                  navigate({ sessionId: e.target.value, termId: "", classId: "" })
                }
              >
                <option value="">Select session</option>
                {sessionOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.isArchived ? " (archived)" : !s.isActive ? " (inactive)" : ""}
                  </option>
                ))}
              </select>
              {loadMore(sessions, "sessions")}
            </div>

            <div>
              <label
                className="flex items-center gap-1.5 text-xs font-bold text-slate-700"
                htmlFor="release-term"
              >
                <Target className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                Term
              </label>
              <select
                id="release-term"
                className={selectStyle}
                value={currentTerm ? selection.termId : ""}
                disabled={!currentSession}
                onChange={(e) => navigate({ ...selection, termId: e.target.value })}
              >
                <option value="">Select term</option>
                {termOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isArchived ? " (archived)" : !t.isActive ? " (inactive)" : ""}
                  </option>
                ))}
              </select>
              {currentSession && loadMore(terms, "terms")}
            </div>

            <div>
              <label
                className="flex items-center gap-1.5 text-xs font-bold text-slate-700"
                htmlFor="release-class"
              >
                <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                Class
              </label>
              <select
                id="release-class"
                className={selectStyle}
                value={currentClass ? selection.classId : ""}
                onChange={(e) => navigate({ ...selection, classId: e.target.value })}
              >
                <option value="">Select class</option>
                {classOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.isArchived ? " (archived)" : ""}
                  </option>
                ))}
              </select>
              {loadMore(classes, "classes")}
            </div>
          </div>
        </AdminSurface>

        <ReportTypeSelect />
        {/* Primary Roster & Readiness Workspace */}
        {!navigating && (canInspect || eligiblePeriod) ? (
          <ClassReleasePanel
            key={`${context.schoolId}:${selection.sessionId}:${selection.termId}:${selection.classId}:${releaseKind}`}
            releaseKind={releaseKind}
            onSwitchToMidterm={() => setReleaseKind("midterm_ca")}
            schoolId={schoolId}
            selection={selection}
            context={{
              school: context.schoolName,
              session: currentSession!.name,
              term: currentTerm!.name,
              klass: currentClass!.name,
              canRelease: context.canRelease && !releasesPaused && !transitioning && eligiblePeriod,
              canCancelScheduled: context.canPublishFinal ?? context.canRelease,
              canExclude: context.canExclude && eligiblePeriod,
              canReleaseIndividual: unarchivedTuple && context.canExclude && context.canRelease && !releasesPaused && !transitioning,
              releasesPaused,
              schoolTimezone: context.schoolTimezone,
              defaultReleaseTime: context.defaultReleaseTime,
              canRevokeRelease: context.canRevokeRelease,
              canSendParentEmails: context.canSendParentEmails,
            }}
          />
        ) : (
          <AdminSurface
            intensity="low"
            rounded="2xl"
            className="border-slate-200/80 bg-white p-6 sm:p-8"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <Info className="h-4 w-4" />
              </div>
              <p role="status" className="pt-1.5 text-sm font-medium text-slate-700">
                {navigating || (hasTuple && selected === undefined)
                  ? "Loading release options..."
                  : hasTuple && !eligiblePeriod
                    ? "New releases require an active session and term and a class that has not been archived. You can still review past releases."
                    : "Select a session, term and class to review the roster."}
              </p>
            </div>
          </AdminSurface>
        )}

        {/* Published Classes History */}
        <section
          className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4"
          aria-label="Published classes"
        >
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-slate-400" aria-hidden="true" />
              <h2 className="text-base font-extrabold tracking-tight text-slate-950">
                Find a published class
              </h2>
              {releases.results.length > 0 && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">
                  {releases.results.length}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Older published classes remain available to inspect, including archived sessions and
              classes.
            </p>
          </div>

          {releases.results.length > 0 ? (
            <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {releases.results.map((r) => {
                const isActiveRelease =
                  r.sessionId === selection.sessionId &&
                  r.termId === selection.termId &&
                  r.classId === selection.classId;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${
                        isActiveRelease
                          ? "border-slate-900 bg-slate-900 text-white shadow-xs"
                          : "border-slate-200 bg-slate-50/50 text-slate-800 hover:border-slate-300 hover:bg-white"
                      }`}
                      onClick={() =>
                        navigate({
                          sessionId: r.sessionId,
                          termId: r.termId,
                          classId: r.classId,
                        })
                      }
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {r.status === "scheduled" ? (
                          <Clock
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActiveRelease ? "text-amber-300" : "text-amber-600"
                            }`}
                            aria-hidden="true"
                          />
                        ) : (
                          <CheckCircle2
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActiveRelease ? "text-emerald-300" : "text-emerald-600"
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">
                          {r.label} /{" "}
                          {r.status === "scheduled"
                            ? `Scheduled ${new Date(r.scheduledFor ?? r.releasedAt).toLocaleDateString()}`
                            : new Date(r.releasedAt).toLocaleDateString()}
                        </span>
                      </span>
                      <ChevronRight
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isActiveRelease ? "text-white/70" : "text-slate-400"
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : releases.status !== "LoadingFirstPage" ? (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-3 text-xs font-medium text-slate-500">
              No classes have been published for this school yet.
            </p>
          ) : null}

          {releases.status === "LoadingFirstPage" && (
            <p role="status" className="text-xs font-medium text-slate-500">
              Loading published classes...
            </p>
          )}
          {loadMore(releases, "published classes")}
        </section>
      </main>
    </div>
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
    <main className="mx-auto max-w-6xl p-6 text-sm font-medium text-slate-500" role="status">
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
        <p role="status" className="mx-auto max-w-6xl p-6 text-sm font-medium text-slate-500">
          Loading release options...
        </p>
      }
    >
      <SelectedBranchReleasePage schoolId={schoolId} />
    </Suspense>
  );
}
