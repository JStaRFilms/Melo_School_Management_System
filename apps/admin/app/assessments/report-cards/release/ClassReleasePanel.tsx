"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  UserMinus,
  X,
} from "lucide-react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { formatChangedArea } from "../components/certificationLabels";

const confirmation =
  "I reviewed this roster and understand that releasing it makes these reports visible to families.";
const restoreConfirmation =
  "I reviewed this student and want to restore them to the class release roster.";

type Selection = { sessionId: string; termId: string; classId: string };
type Context = {
  school: string;
  session: string;
  term: string;
  klass: string;
  canRelease: boolean;
  canExclude: boolean;
  releasesPaused?: boolean;
};
type Release = {
  releasedAt: number;
  releasedByName?: string;
  eligibleCount: number;
  certifiedCount: number;
  excludedCount: number;
};

type FilterTab = "all" | "attention" | "outdated" | "certified" | "excluded";

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-45";
const secondaryButton =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-45";
const amberLinkButton =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-semibold text-amber-950 transition hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900";
const subtleLinkButton =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900";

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
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="presentation"
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="release-dialog-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4 sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id="release-dialog-title"
            tabIndex={-1}
            className="text-lg font-bold tracking-tight text-slate-950 outline-none sm:text-xl"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ClassReleasePanel({
  schoolId,
  selection,
  context,
}: {
  schoolId: Id<"schools">;
  selection: Selection;
  context: Context;
}) {
  const args = {
    schoolId,
    sessionId: selection.sessionId as Id<"academicSessions">,
    termId: selection.termId as Id<"academicTerms">,
    classId: selection.classId as Id<"classes">,
  };
  const readiness = useQuery(api.functions.academic.resultPublication.getClassReadiness, args);
  const release = useMutation(api.functions.academic.resultPublication.releaseClassResults);
  const exclude = useMutation(api.functions.academic.resultPublication.excludeStudent);
  const restore = useMutation(api.functions.academic.resultPublication.restoreExcludedStudent);

  const [dialog, setDialog] = useState<"release" | "exclude" | "restore" | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [openedExclusionId, setOpenedExclusionId] =
    useState<Id<"classResultExclusions"> | null>(null);
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [staleKey, setStaleKey] = useState<string | null>(null);
  const [savedRelease, setSavedRelease] = useState<Release | null>(null);
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const releasedHeading = useRef<HTMLHeadingElement>(null);

  const close = () => {
    if (!pending) {
      setDialog(null);
      setOpenedExclusionId(null);
      setChecked(false);
      setError("");
      setReason("");
    }
  };

  const rosterChanged = dialog === "release" && !!readiness && openedKey !== readiness.reviewKey;
  const staleReview =
    rosterChanged || (!!readiness && !!staleKey && readiness.reviewKey === staleKey);
  const current = readiness && !staleReview;

  useEffect(() => {
    if (dialog === "release" && readiness && openedKey !== readiness.reviewKey) {
      setChecked(false);
    }
  }, [dialog, openedKey, readiness]);

  const released = readiness?.released ?? savedRelease;
  const rows = useMemo(() => readiness?.rows ?? [], [readiness?.rows]);
  const blocked = rows.filter((r) => r.status === "blocked").length;
  const preReleaseOutdatedCount = rows.filter(
    (r) => r.status === "blocked" && r.reasonCode === "certification_outdated",
  ).length;
  const postReleaseOutdatedCount = released
    ? rows.filter((r) => r.status === "certified" && r.liveDrift === "outdated").length
    : 0;
  const outdatedCount = released ? postReleaseOutdatedCount : preReleaseOutdatedCount;
  const amendedCount = released
    ? rows.filter((r) => (r.amendmentCount ?? 0) > 0).length
    : 0;

  const eligibleCount = released?.eligibleCount ?? readiness?.eligibleCount ?? 0;
  const certifiedCount = released?.certifiedCount ?? readiness?.certifiedCount ?? 0;
  const excludedCount = released?.excludedCount ?? readiness?.excludedCount ?? 0;
  const missingCount = released ? 0 : Math.max(0, eligibleCount - certifiedCount);
  const progressPercent =
    eligibleCount > 0 ? Math.min(100, Math.round((certifiedCount / eligibleCount) * 100)) : 0;

  const selected = rows.find((r) => r.studentId === studentId);
  const contextLabel = `${context.school} / ${context.klass} / ${context.session} / ${context.term}`;

  const reviewHref = (id: string, previewLive = false) => {
    const query = new URLSearchParams({ ...selection, studentId: id, schoolId });
    if (previewLive) query.set("preview", "live");
    return `/assessments/report-cards?${query}`;
  };

  const needsAdmin = (code: string | null) =>
    code !== null &&
    code !== "not_certified" &&
    code !== "enrollment_status" &&
    code !== "certification_outdated" &&
    code !== "freshness_unverified";

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (query) {
        const matchesName = row.name.toLowerCase().includes(query);
        const matchesAdm = row.admissionNumber.toLowerCase().includes(query);
        if (!matchesName && !matchesAdm) return false;
      }
      if (filterTab === "certified") return row.status === "certified";
      if (filterTab === "excluded") return row.status === "excluded";
      if (filterTab === "outdated") {
        return released
          ? row.liveDrift === "outdated"
          : row.reasonCode === "certification_outdated";
      }
      if (filterTab === "attention") {
        return row.status === "blocked" || (Boolean(released) && row.liveDrift === "outdated");
      }
      return true;
    });
  }, [rows, searchQuery, filterTab, released]);

  const tabs: Array<{ id: FilterTab; label: string; count: number; show: boolean }> = [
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

  const reasonLength = reason.trim().length;

  return (
    <section className="space-y-5" aria-label="Class release readiness">
      {/* Selected context strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <p className="text-sm font-semibold text-slate-600">{contextLabel}</p>
        {released && amendedCount > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800">
            <RefreshCw className="h-3 w-3" />
            {amendedCount} amended after release
          </span>
        )}
      </div>

      {/* Hero readiness card */}
      <AdminSurface
        intensity="medium"
        rounded="2xl"
        className="overflow-hidden border-slate-200/80 bg-white"
      >
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div role="status" aria-live="polite" className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                    released
                      ? "bg-emerald-100 text-emerald-800"
                      : readiness?.ready && current
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-900"
                  }`}
                >
                  {released ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : readiness?.ready && current ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <Clock className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {released
                      ? "Published"
                      : readiness?.ready && current
                        ? "Ready"
                        : "In review"}
                  </span>
                </span>
                <h2
                  ref={releasedHeading}
                  tabIndex={released ? -1 : undefined}
                  className="text-xl font-extrabold tracking-tight text-slate-950 outline-none sm:text-2xl"
                >
                  {released
                    ? "Released to families"
                    : readiness?.ready && current
                      ? "Ready to release"
                      : "Not published"}
                </h2>
              </div>

              <p className="text-sm leading-relaxed text-slate-600">
                {released
                  ? `Original release: ${new Date(released.releasedAt).toLocaleString()} by ${released.releasedByName || "Staff member"}. The released roster is frozen.`
                  : "Families cannot see these results until this class is released."}
              </p>

              {!released && readiness && eligibleCount > 0 && (
                <div className="max-w-md pt-1 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span>Up-to-date certified reports</span>
                    <span>
                      {certifiedCount} of {eligibleCount} ({progressPercent}%)
                    </span>
                  </div>
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
                    aria-hidden="true"
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        progressPercent === 100 ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {(context.canRelease || context.releasesPaused) && !released && (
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
                    setOpenedKey(readiness?.reviewKey ?? null);
                    setChecked(false);
                    setError("");
                    setDialog("release");
                  }}
                >
                  <Send className="h-4 w-4" />
                  <span>Review release</span>
                </button>
                {(context.releasesPaused || !readiness?.ready || !current) && (
                  <p role="status" className="text-xs font-medium text-slate-600 lg:text-right">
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

          {/* KPI Metric Strip */}
          {readiness ? (
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3.5">
                <dt className="text-xs font-semibold text-slate-500">Eligible</dt>
                <dd className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">
                  {eligibleCount}
                </dd>
              </div>
              <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/50 p-3.5">
                <dt className="text-xs font-semibold text-emerald-800">Certified</dt>
                <dd className="mt-1 text-2xl font-extrabold tracking-tight text-emerald-950">
                  {certifiedCount}
                </dd>
              </div>
              <div
                className={`rounded-xl border p-3.5 ${
                  missingCount > 0
                    ? "border-amber-200/80 bg-amber-50/60"
                    : "border-slate-200/70 bg-slate-50/70"
                }`}
              >
                <dt
                  className={`text-xs font-semibold ${
                    missingCount > 0 ? "text-amber-900" : "text-slate-500"
                  }`}
                >
                  Missing certification
                </dt>
                <dd
                  className={`mt-1 text-2xl font-extrabold tracking-tight ${
                    missingCount > 0 ? "text-amber-950" : "text-slate-950"
                  }`}
                >
                  {missingCount}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3.5">
                <dt className="text-xs font-semibold text-slate-500">Excluded</dt>
                <dd className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">
                  {excludedCount}
                </dd>
              </div>
            </dl>
          ) : (
            <p role="status" className="text-sm font-medium text-slate-500">
              Loading readiness...
            </p>
          )}

          {/* Outdated certifications callout */}
          {readiness && outdatedCount > 0 && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-sm text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div className="space-y-0.5">
                <p className="font-bold">
                  {released
                    ? `${outdatedCount} released ${outdatedCount === 1 ? "report has" : "reports have"} newer live changes`
                    : `${outdatedCount} certified ${outdatedCount === 1 ? "report changed" : "reports changed"} after certification`}
                </p>
                <p className="text-xs leading-relaxed text-amber-900/90">
                  {released
                    ? "Families still see the last certified copy. Open each flagged student to review the updated preview and publish a replacement revision."
                    : "Score, comment, or policy changes do not update a certified copy automatically. Open each flagged student below to review and re-certify before releasing."}
                </p>
              </div>
            </div>
          )}

          {notice && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-900"
            >
              {notice}
            </div>
          )}
        </div>
      </AdminSurface>

      {/* Roster Section */}
      {readiness && (
        <AdminSurface
          intensity="medium"
          rounded="2xl"
          className="overflow-hidden border-slate-200/80 bg-white"
        >
          <div className="border-b border-slate-100 p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-extrabold tracking-tight text-slate-950">
                  Reviewed roster
                </h2>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">
                  {rows.length}
                </span>
              </div>

              {rows.length > 0 && (
                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by name or adm no..."
                    aria-label="Filter roster"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 focus:bg-white"
                  />
                </div>
              )}
            </div>

            {rows.length > 0 && (
              <div
                className="flex items-center gap-2 overflow-x-auto pb-0.5"
                role="tablist"
                aria-label="Filter students by status"
              >
                {tabs
                  .filter((t) => t.show)
                  .map((tab) => {
                    const active = filterTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilterTab(tab.id)}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                          active
                            ? "bg-slate-900 text-white shadow-xs"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200/80 hover:text-slate-900"
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                            active
                              ? "bg-white/20 text-white"
                              : "bg-white text-slate-600"
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>

          <div className="p-4 sm:p-5">
            {rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center">
                <p className="text-sm font-semibold text-slate-700">
                  Roster needs review. No eligible students found.
                </p>
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-700">
                  No students match the current filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setFilterTab("all");
                  }}
                  className="text-xs font-bold text-slate-700 underline underline-offset-2 hover:text-slate-950"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <div
                  aria-hidden="true"
                  className="mb-2.5 hidden grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,2fr)_minmax(0,1.4fr)] gap-3 px-4 text-[11px] font-bold uppercase tracking-wider text-slate-400 sm:grid"
                >
                  <span>Student</span>
                  <span>Status</span>
                  <span>Details</span>
                  <span className="text-right">Action</span>
                </div>

                <ul className="space-y-2.5">
                  {filteredRows.map((row) => {
                    const isPreReleaseOutdated =
                      row.status === "blocked" && row.reasonCode === "certification_outdated";
                    const isPostReleaseOutdated =
                      Boolean(released) &&
                      row.status === "certified" &&
                      row.liveDrift === "outdated";
                    const isPostReleaseUnavailable =
                      Boolean(released) &&
                      row.status === "certified" &&
                      row.liveDrift === "unavailable";
                    const changedAreas = row.changedAreas ?? [];
                    const revision = row.issuedRevision ?? null;
                    const rowAmendmentCount = row.amendmentCount ?? 0;

                    return (
                      <li
                        key={row.studentId}
                        className={`grid gap-3 rounded-xl border p-4 transition sm:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,2fr)_minmax(0,1.4fr)] sm:items-center ${
                          isPreReleaseOutdated || isPostReleaseOutdated
                            ? "border-amber-200/90 bg-amber-50/35 hover:border-amber-300"
                            : row.status === "blocked"
                              ? "border-slate-200 bg-white hover:border-slate-300"
                              : row.status === "excluded"
                                ? "border-slate-200/80 bg-slate-50/60"
                                : "border-slate-200/80 bg-white hover:border-slate-300"
                        }`}
                      >
                        {/* Student */}
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            aria-hidden="true"
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${
                              row.status === "certified"
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-200/70"
                                : row.status === "excluded"
                                  ? "bg-slate-100 text-slate-500 border border-slate-200"
                                  : "bg-amber-50 text-amber-800 border border-amber-200/70"
                            }`}
                          >
                            {getInitials(row.name)}
                          </div>
                          <div className="min-w-0">
                            <span className="sr-only">Student: </span>
                            <strong className="block truncate text-sm font-bold text-slate-950">
                              {row.name}
                            </strong>
                            <span className="block font-mono text-xs text-slate-500">
                              {row.admissionNumber}
                            </span>
                          </div>
                        </div>

                        {/* Status */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="sr-only">Status: </span>
                          {row.status === "certified" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Certified
                            </span>
                          ) : row.exclusionSource === "archived_before_term" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2.5 py-1 text-xs font-bold text-slate-700">
                              <Archive className="h-3.5 w-3.5" />
                              Archived before term
                            </span>
                          ) : row.status === "excluded" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2.5 py-1 text-xs font-bold text-slate-700">
                              <UserMinus className="h-3.5 w-3.5" />
                              Excluded
                            </span>
                          ) : isPreReleaseOutdated ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-200/80 px-2.5 py-1 text-xs font-bold text-amber-950">
                              <RefreshCw className="h-3.5 w-3.5" />
                              Needs re-certification
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-800">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Needs attention
                            </span>
                          )}

                          {revision !== null && revision > 1 && (
                            <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700">
                              Rev. {revision}
                            </span>
                          )}
                          {rowAmendmentCount > 0 && (
                            <span className="inline-flex items-center rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-800">
                              Amended
                            </span>
                          )}
                          {isPostReleaseOutdated && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-200/80 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                              Live changes
                            </span>
                          )}
                        </div>

                        {/* Reason / Details */}
                        <div className="space-y-1 text-sm text-slate-700 min-w-0">
                          <span className="sr-only">Reason: </span>
                          {row.reason ? (
                            <p className="text-xs font-medium leading-relaxed text-slate-700 sm:text-sm">
                              {row.reason}
                            </p>
                          ) : isPostReleaseOutdated ? (
                            <p className="text-xs font-medium text-amber-950 sm:text-sm">
                              Live records changed since this report was released.
                            </p>
                          ) : isPostReleaseUnavailable ? (
                            <p className="text-xs text-slate-500">
                              Live change check unavailable right now.
                            </p>
                          ) : rowAmendmentCount > 0 && row.amendedAt ? (
                            <p className="text-xs text-slate-600">
                              Updated {new Date(row.amendedAt).toLocaleString()}
                            </p>
                          ) : released && row.liveDrift === null ? (
                            <p className="text-xs text-slate-400">Live changes not checked</p>
                          ) : (
                            <p className="text-xs text-slate-400">Up to date</p>
                          )}

                          {changedAreas.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {changedAreas.map((area) => (
                                <span
                                  key={area}
                                  className="inline-flex rounded-md border border-amber-200 bg-amber-100/70 px-2 py-0.5 text-[11px] font-semibold text-amber-950"
                                >
                                  {formatChangedArea(area)}
                                </span>
                              ))}
                            </div>
                          )}

                          {row.exclusionSource === "archived_before_term" ? (
                            <span className="block text-xs text-slate-500">
                              {row.archivedAt === null
                                ? "Archive date unavailable."
                                : `Archived ${new Date(row.archivedAt).toLocaleString()}.`}{" "}
                              {row.termStartDate === null
                                ? "Term start date unavailable."
                                : `This term began ${new Date(row.termStartDate).toLocaleString()}.`}
                            </span>
                          ) : (
                            row.status === "excluded" && (
                              <span className="block text-xs text-slate-500">
                                Approved by {row.approvedByName || "Staff member"}
                              </span>
                            )
                          )}
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                          {row.status === "blocked" &&
                            (needsAdmin(row.reasonCode) ? (
                              <span className="text-xs font-medium text-slate-600 sm:text-right">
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
                                <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                              </Link>
                            ))}

                          {row.status === "certified" && isPostReleaseOutdated && (
                            <Link
                              className={`w-full sm:w-auto ${amberLinkButton}`}
                              href={reviewHref(row.studentId, true)}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Review &amp; amend</span>
                            </Link>
                          )}

                          {row.status === "certified" && !isPostReleaseOutdated && (
                            <Link
                              className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-slate-900"
                              href={reviewHref(row.studentId)}
                            >
                              <span>View report</span>
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          )}

                          {context.canExclude && !released && row.canExclude && (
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
                            !released &&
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
              <p className="mt-4 rounded-xl border border-slate-200/70 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-600">
                This release keeps the original roster. Individual report corrections can be
                reviewed and published as audited revisions from each student&apos;s report card.
              </p>
            )}
          </div>
        </AdminSurface>
      )}

      {/* Exclude dialog */}
      {dialog === "exclude" && selected && (
        <ReviewDialog title="Exclude student?" onClose={close}>
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm">
            <p className="font-semibold text-slate-900">
              {selected.name} ({selected.admissionNumber}) from {contextLabel}
            </p>
          </div>
          <p className="text-sm leading-relaxed text-slate-600">
            This student will not receive this class release, even if a report is certified. You
            can undo this exclusion before the class is released. The decision is recorded for
            review.
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="exclusion-reason-input"
                className="text-sm font-semibold text-slate-800"
              >
                Reason
              </label>
              <span id="exclusion-reason-count" className="text-xs text-slate-500">
                {reasonLength}/500 (min 10)
              </span>
            </div>
            <textarea
              id="exclusion-reason-input"
              className="block w-full rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-sm font-normal text-slate-900 outline-none transition focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-900/10"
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
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800"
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
                  setNotice("Exclusion recorded. Review the updated roster.");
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
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm">
            <p className="font-semibold text-slate-900">
              {selected.name} ({selected.admissionNumber}) in {contextLabel}
            </p>
          </div>
          <p className="text-sm leading-relaxed text-slate-600">
            Restoring this student returns them to the class release roster. They must still meet
            all certification and enrollment checks before this class can be released. Both the
            original exclusion and this reversal remain in the audit history.
          </p>
          {selected.status === "excluded" && selected.reason && (
            <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              <span className="font-semibold text-slate-900">Original exclusion reason: </span>
              {selected.reason}
            </p>
          )}
          {selected.activeExclusionId !== openedExclusionId && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800"
            >
              This exclusion changed. Close this window and review the updated roster before
              restoring.
            </p>
          )}
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm text-slate-800">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{restoreConfirmation}</span>
          </label>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="restore-reason-input"
                className="text-sm font-semibold text-slate-800"
              >
                Reason
              </label>
              <span id="restore-reason-count" className="text-xs text-slate-500">
                {reasonLength}/500 (min 10)
              </span>
            </div>
            <textarea
              id="restore-reason-input"
              className="block w-full rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-sm font-normal text-slate-900 outline-none transition focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-900/10"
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
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800"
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
                  setNotice("Exclusion undone. Review the updated roster.");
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
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1 text-sm">
            <p className="font-semibold text-slate-900">{contextLabel}</p>
            <p className="text-slate-600">
              {readiness.eligibleCount} eligible, {readiness.certifiedCount} certified,{" "}
              {readiness.excludedCount} excluded.
            </p>
          </div>
          <p className="text-sm leading-relaxed text-slate-600">
            Families of the eligible students will be able to see their certified reports.
            Excluded students will not receive this release. The released roster is frozen. Later
            report corrections require a reviewed re-certification.
          </p>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm text-slate-800">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{confirmation}</span>
          </label>
          {staleReview && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800"
            >
              The roster changed. Close this window and review the updated list before releasing.
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800"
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
                pending
              }
              onClick={async () => {
                if (!readiness.reviewKey) return;
                setPending(true);
                setError("");
                try {
                  const result = await release({
                    ...args,
                    reviewedKey: readiness.reviewKey,
                    confirmation,
                  });
                  setSavedRelease(result);
                  setDialog(null);
                  setNotice("Released to families. The original release details are shown above.");
                  window.setTimeout(() => releasedHeading.current?.focus(), 0);
                } catch (e) {
                  const message = e instanceof Error ? e.message : "Release failed.";
                  if (/roster changed|not ready|different review/i.test(message)) {
                    setStaleKey(readiness.reviewKey);
                    setChecked(false);
                    setNotice("Review the updated roster before releasing.");
                  } else {
                    setError(message);
                  }
                } finally {
                  setPending(false);
                }
              }}
            >
              {pending ? "Releasing results..." : "Release class results"}
            </button>
          </div>
        </ReviewDialog>
      )}
    </section>
  );
}
