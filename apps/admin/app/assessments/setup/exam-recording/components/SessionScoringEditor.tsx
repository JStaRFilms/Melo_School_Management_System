"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useDirtyForm } from "@school/shared/drafts";
import {
  SESSION_SCORING_PRESETS,
  validateSessionScoringPolicy,
  type SessionScoringPolicy,
} from "@school/shared/exam-recording";
import type { Id } from "@/types";

const caFields = [
  ["ca1Max", "CA 1 contribution"],
  ["ca2Max", "CA 2 contribution"],
  ["ca3Max", "CA 3 contribution"],
] as const;

const examFields = [
  ["examRawMax", "Exam raw maximum"],
  ["examContributionMax", "Exam contribution"],
] as const;

const allFields = [...caFields, ...examFields] as const;

const PRESET_LABELS = [
  "20/20/20 + exam /40 worth 40",
  "20/20/20 + exam /60 worth 40",
  "20/20/10 + exam /50 worth 50",
] as const;

type Current = {
  policy: SessionScoringPolicy;
  version: number;
  source: "legacy" | "session";
};
type Phase =
  | "scanning"
  | "failed_scanning"
  | "invalid"
  | "ready"
  | "regrading"
  | "failed_regrading"
  | "complete";
type Job = {
  phase: Phase;
  policy: SessionScoringPolicy;
  before: SessionScoringPolicy;
  expectedVersion: number;
  scanned: number;
  invalidCount: number;
  updated: number;
  failureReason?: string;
  invalidExamples: Array<{
    studentId: string;
    termId: string;
    classId: string;
    subjectId: string;
    recordId: string;
    field: string;
    message: string;
  }>;
};
type Preview = {
  phase: Phase | "not_started";
  count: number;
  invalidCount: number;
  invalidCountIsPartial: boolean;
  canApply: boolean;
  warning: string;
};

const same = (a: SessionScoringPolicy, b: SessionScoringPolicy) =>
  allFields.every(([key]) => a[key] === b[key]);
const sameCurrent = (a: Current, b: Current) =>
  a.version === b.version && a.source === b.source && same(a.policy, b.policy);

function safePositive(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function SessionScoringEditor({
  sessionId,
  sessionLabel,
}: {
  sessionId: Id<"academicSessions">;
  sessionLabel?: string;
}) {
  const current = useQuery(
    "functions/academic/sessionScoring:getSessionScoringPolicy" as never,
    { sessionId } as never
  ) as Current | undefined;
  const job = useQuery(
    "functions/academic/sessionScoring:getSessionScoringJob" as never,
    { sessionId } as never
  ) as Job | null | undefined;
  const [draft, setDraft] = useState<SessionScoringPolicy | null>(null);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [rawValue, setRawValue] = useState("");
  const [baseline, setBaseline] = useState<Current | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [pinLegacy, setPinLegacy] = useState(false);

  const start = useMutation(
    "functions/academic/sessionScoring:startSessionScoringScan" as never
  );
  const apply = useMutation(
    "functions/academic/sessionScoring:applySessionScoringChange" as never
  );
  const cancel = useMutation(
    "functions/academic/sessionScoring:cancelSessionScoringScan" as never
  );
  const resume = useMutation(
    "functions/academic/sessionScoring:resumeSessionScoringJob" as never
  );

  const incompleteInput =
    editingField !== null && !/^(?:\d+)(?:\.\d{1,2})?$/.test(rawValue);
  const validation = draft ? validateSessionScoringPolicy(draft) : [];
  if (incompleteInput) {
    validation.push("Finish entering a valid weight before scanning.");
  }

  const dirty =
    !!draft &&
    !!baseline &&
    (!same(draft, baseline.policy) ||
      (baseline.source === "legacy" && pinLegacy));
  const stale = !!current && !!baseline && !sameCurrent(current, baseline);
  const matching =
    !!job &&
    !!draft &&
    !!baseline &&
    same(job.policy, draft) &&
    same(job.before, baseline.policy) &&
    job.expectedVersion === baseline.version;

  const preview = useQuery(
    "functions/academic/sessionScoring:previewSessionScoringChange" as never,
    draft && validation.length === 0 && !stale
      ? ({ sessionId, policy: draft } as never)
      : ("skip" as never)
  ) as Preview | undefined;

  useEffect(() => {
    if (current && !baseline) {
      setBaseline(current);
      setDraft({ ...current.policy });
    } else if (current && baseline && !sameCurrent(current, baseline) && !dirty) {
      setBaseline(current);
      setDraft({ ...current.policy });
      setEditingField(null);
      setPinLegacy(false);
      setConfirmed(false);
    }
  }, [current, baseline, dirty]);

  // The job is the durable copy of a scanned draft. Hydrate only while the local
  // draft is pristine, so a late query cannot replace an intentional edit.
  useEffect(() => {
    if (
      !current ||
      !baseline ||
      !draft ||
      !job ||
      job.phase === "complete" ||
      !sameCurrent(current, baseline) ||
      !same(job.before, current.policy) ||
      current.version !== job.expectedVersion ||
      dirty
    ) {
      return;
    }
    if (!same(draft, job.policy)) setDraft({ ...job.policy });
    else if (baseline.source === "legacy" && !pinLegacy) setPinLegacy(true);
  }, [current, baseline, draft, job, dirty, pinLegacy]);

  useEffect(() => {
    setConfirmed(false);
  }, [draft]);

  useDirtyForm({
    name: "Session scoring policy",
    isDirty: dirty,
    discard: () => {
      setDraft(current ? { ...current.policy } : null);
      setBaseline(current ?? null);
      setEditingField(null);
      setPinLegacy(false);
      setConfirmed(false);
    },
  });

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Request failed. Try again."
      );
    } finally {
      setBusy(false);
    }
  }

  if (!current || !draft || !baseline || job === undefined) {
    return (
      <section
        aria-label="Session scoring policy"
        className="rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-sm"
      >
        <div role="status" className="flex items-center gap-3 text-sm text-ui-fg-muted">
          <Loader2 className="w-4 h-4 animate-spin text-ui-fg-muted" />
          <span>Loading session scoring policy…</span>
        </div>
      </section>
    );
  }

  const locked = !!job && job.phase !== "complete";
  const ready =
    !stale &&
    matching &&
    job?.phase === "ready" &&
    preview?.phase === "ready" &&
    preview.canApply;

  const caSubtotal =
    safePositive(draft.ca1Max) +
    safePositive(draft.ca2Max) +
    safePositive(draft.ca3Max);
  const total =
    draft.ca1Max + draft.ca2Max + draft.ca3Max + draft.examContributionMax;
  const totalValid = Number.isFinite(total) && Math.abs(total - 100) <= 1e-8;
  const barDenominator = Math.max(100, Number.isFinite(total) ? total : 100);
  const isDirectExam =
    Number.isFinite(draft.examRawMax) &&
    Number.isFinite(draft.examContributionMax) &&
    draft.examRawMax === draft.examContributionMax;

  const renderNumberInput = (
    field: (typeof allFields)[number][0],
    label: string
  ) => (
    <label key={field} className="block space-y-1.5">
      <span className="block text-xs font-semibold text-ui-fg">
        {label}
      </span>
      <input
        type="text"
        inputMode="decimal"
        value={
          editingField === field
            ? rawValue
            : Number.isNaN(draft[field])
              ? ""
              : draft[field]
        }
        disabled={locked || busy}
        onFocus={() => {
          setEditingField(field);
          setRawValue(Number.isNaN(draft[field]) ? "" : String(draft[field]));
        }}
        onBlur={() => {
          if (rawValue === "") {
            setDraft((previous) =>
              previous ? { ...previous, [field]: NaN } : previous
            );
          }
          setEditingField(null);
        }}
        onChange={(event) => {
          const raw = event.target.value;
          setRawValue(raw);
          if (/^\d+(?:\.\d{1,2})?$/.test(raw)) {
            setDraft((previous) =>
              previous ? { ...previous, [field]: Number(raw) } : previous
            );
          }
        }}
        className="h-10 block w-full rounded-xl border border-ui-border bg-ui-surface px-3 font-mono text-sm font-semibold tabular-nums text-ui-fg outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:cursor-not-allowed disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
      />
    </label>
  );

  const jobTone =
    !job
      ? null
      : job.phase === "complete"
        ? {
            container:
              "border-status-success-border bg-status-success-bg text-status-success-fg",
            pill: "bg-ui-surface text-status-success-fg border-status-success-border",
            icon: <CheckCircle2 className="w-4 h-4 text-status-success-fg shrink-0 mt-0.5" />,
            title: "Regrade complete",
          }
        : job.phase === "ready"
          ? {
              container:
                "border-status-success-border bg-status-success-bg text-status-success-fg",
              pill: "bg-ui-surface text-status-success-fg border-status-success-border",
              icon: <CheckCircle2 className="w-4 h-4 text-status-success-fg shrink-0 mt-0.5" />,
              title: "Scan complete — ready to regrade",
            }
          : job.phase === "scanning" || job.phase === "regrading"
            ? {
                container: "border-status-info-border bg-status-info-bg text-status-info-fg",
                pill: "bg-ui-surface text-status-info-fg border-status-info-border",
                icon: <Loader2 className="w-4 h-4 text-status-info-fg animate-spin shrink-0 mt-0.5" />,
                title:
                  job.phase === "scanning"
                    ? "Scanning session scores"
                    : "Session regrading in progress",
              }
            : {
                container: "border-status-error-border bg-status-error-bg text-status-error-fg",
                pill: "bg-ui-surface text-status-error-fg border-status-error-border",
                icon: <AlertCircle className="w-4 h-4 text-status-error-fg shrink-0 mt-0.5" />,
                title:
                  job.phase === "invalid"
                    ? "Scan blocked — scores exceed new limits"
                    : job.phase === "failed_scanning"
                      ? "Scan failed"
                      : "Regrade failed",
              };

  return (
    <section
      aria-label="Session scoring policy"
      className="rounded-2xl border border-ui-border bg-ui-surface shadow-sm overflow-hidden"
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ui-border px-5 py-4 sm:px-6 sm:py-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-ui-fg tracking-tight">
              Session Scoring Policy
            </h2>
            {sessionLabel && (
              <span className="inline-flex items-center rounded-md border border-ui-border bg-ui-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ui-fg">
                {sessionLabel}
              </span>
            )}
            {current.source === "session" ? (
              <span className="inline-flex items-center rounded-md border border-brand-primary-border bg-brand-primary-surface px-2 py-0.5 text-[11px] font-semibold text-[color:var(--school-primary-surface-contrast,var(--melo-fg))]">
                Custom policy
              </span>
            ) : (
              <span className="inline-flex items-center rounded-md border border-ui-border bg-ui-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ui-fg-muted">
                Default weights
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-ui-fg-muted">
            Applies to {sessionLabel ? sessionLabel : "the selected session"}.
            Existing sessions keep their own weights; new sessions inherit your
            latest saved policy.
            {current.source === "legacy"
              ? " Existing weights stay active until a custom session policy is applied."
              : ""}
          </p>
        </div>

        <div
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-bold tabular-nums shrink-0 ${
            totalValid
              ? "border-status-success-border bg-status-success-bg text-status-success-fg"
              : "border-status-error-border bg-status-error-bg text-status-error-fg"
          }`}
        >
          {totalValid ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-status-success-fg" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 text-status-error-fg" />
          )}
          <span>{Number.isFinite(total) ? total : "—"} / 100</span>
        </div>
      </div>

      {/* Main Card Body */}
      <div className="p-5 sm:p-6 space-y-6">
        {/* Live Weight Distribution Visual */}
        <div className="space-y-2.5">
          <div className="h-2.5 w-full rounded-full bg-ui-surface-subtle overflow-hidden flex gap-0.5 p-0.5 border border-ui-border">
            <div
              className="h-full rounded-l-full bg-ui-surface-subtle transition-all duration-300"
              style={{
                width: `${(safePositive(draft.ca1Max) / barDenominator) * 100}%`,
              }}
              title={`CA 1: ${safePositive(draft.ca1Max)}`}
            />
            <div
              className="h-full bg-ui-surface-subtle transition-all duration-300"
              style={{
                width: `${(safePositive(draft.ca2Max) / barDenominator) * 100}%`,
              }}
              title={`CA 2: ${safePositive(draft.ca2Max)}`}
            />
            <div
              className="h-full bg-ui-accent transition-all duration-300"
              style={{
                width: `${(safePositive(draft.ca3Max) / barDenominator) * 100}%`,
              }}
              title={`CA 3: ${safePositive(draft.ca3Max)}`}
            />
            <div
              className={`h-full rounded-r-full transition-all duration-300 ${
                totalValid ? "bg-brand-primary" : "bg-status-error-border"
              }`}
              style={{
                width: `${
                  (safePositive(draft.examContributionMax) / barDenominator) *
                  100
                }%`,
              }}
              title={`Exam: ${safePositive(draft.examContributionMax)}`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5 text-[11px] font-medium text-ui-fg-muted">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-ui-surface-subtle" />
                CA 1{" "}
                <strong className="font-mono tabular-nums text-ui-fg">
                  {Number.isFinite(draft.ca1Max) ? draft.ca1Max : "—"}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-ui-surface-subtle" />
                CA 2{" "}
                <strong className="font-mono tabular-nums text-ui-fg">
                  {Number.isFinite(draft.ca2Max) ? draft.ca2Max : "—"}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-ui-accent" />
                CA 3{" "}
                <strong className="font-mono tabular-nums text-ui-fg">
                  {Number.isFinite(draft.ca3Max) ? draft.ca3Max : "—"}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    totalValid ? "bg-brand-primary" : "bg-status-error-border"
                  }`}
                />
                Exam{" "}
                <strong className="font-mono tabular-nums text-ui-fg">
                  {Number.isFinite(draft.examContributionMax)
                    ? draft.examContributionMax
                    : "—"}
                </strong>
              </span>
            </div>
            <span className="text-ui-fg-muted">
              CA subtotal{" "}
              <strong className="font-mono tabular-nums text-ui-fg">
                {caSubtotal}
              </strong>
            </span>
          </div>
        </div>

        {/* Presets */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-ui-fg-muted">Quick presets</p>
          <div className="flex flex-wrap gap-2" aria-label="Preset starters">
            {SESSION_SCORING_PRESETS.map((preset, index) => {
              const isSelected = same(draft, preset);
              return (
                <button
                  key={index}
                  type="button"
                  disabled={locked || busy}
                  onClick={() => setDraft({ ...preset })}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all disabled:opacity-50 ${
                    isSelected
                      ? "border-brand-primary bg-brand-primary-surface text-[color:var(--school-primary-surface-contrast,var(--melo-fg))] shadow-xs"
                      : "border-ui-border bg-ui-surface text-ui-fg hover:border-ui-border hover:bg-ui-surface-subtle"
                  }`}
                >
                  {PRESET_LABELS[index]}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2-Group Structured Inputs */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
          <div className="lg:col-span-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ui-fg">
                Continuous Assessment (CA)
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-ui-fg-muted">
                {caSubtotal} pts
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {caFields.map(([field, label]) => renderNumberInput(field, label))}
            </div>
          </div>

          <div className="lg:col-span-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ui-fg">
                Final Exam
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums text-ui-fg-muted">
                {isDirectExam ? (
                  "Direct entry"
                ) : (
                  <>
                    /{Number.isFinite(draft.examRawMax) ? draft.examRawMax : "—"}
                    <ArrowRight className="w-3 h-3" />/
                    {Number.isFinite(draft.examContributionMax)
                      ? draft.examContributionMax
                      : "—"}
                  </>
                )}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {examFields.map(([field, label]) =>
                renderNumberInput(field, label)
              )}
            </div>
          </div>
        </div>

        {/* Summary & Pin Legacy */}
        <div className="space-y-3">
          <p className="text-xs text-ui-fg-muted">
            CA and exam contributions total{" "}
            {Number.isFinite(total) ? total : "—"}/100.{" "}
            {isDirectExam
              ? `Exam scores are entered directly out of ${draft.examRawMax} (no scaling).`
              : `Exam score scales from /${Number.isFinite(draft.examRawMax) ? draft.examRawMax : "—"} to /${Number.isFinite(draft.examContributionMax) ? draft.examContributionMax : "—"} (rounded to 2 decimal places).`}
          </p>

          {baseline.source === "legacy" && (
            <label className="inline-flex items-center gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2.5 text-xs font-medium text-ui-fg cursor-pointer hover:bg-ui-surface-subtle">
              <input
                type="checkbox"
                checked={pinLegacy}
                disabled={locked || busy || stale}
                onChange={(event) => setPinLegacy(event.target.checked)}
                className="h-4 w-4 rounded border-ui-border text-brand-primary focus:ring-brand-focus"
              />
              <span>Save these weights for this session</span>
            </label>
          )}
        </div>

        {/* Validation Errors */}
        {validation.length > 0 && (
          <ul
            role="alert"
            className="rounded-xl border border-status-error-border bg-status-error-bg px-4 py-3 space-y-1 text-xs font-medium text-status-error-fg"
          >
            {validation.map((message) => (
              <li key={message} className="flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-status-error-fg" />
                <span>{message}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Concurrent Policy Change Alert */}
        {stale && (
          <div
            role="alert"
            className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-xs sm:text-sm text-status-warning-fg space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-status-warning-fg" />
              <p>
                This session&apos;s scoring policy changed while you were
                editing. Your draft is intact. Review it against the latest
                settings before starting a new scan.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy || locked}
                onClick={() => {
                  setBaseline(current);
                  setConfirmed(false);
                  setError(null);
                }}
                className="rounded-lg border border-status-warning-border bg-ui-surface px-3 py-1.5 text-xs font-semibold text-status-warning-fg hover:bg-status-warning-bg disabled:opacity-50"
              >
                Keep draft with latest policy
              </button>
              <button
                type="button"
                disabled={busy || locked}
                onClick={() => {
                  setBaseline(current);
                  setDraft({ ...current.policy });
                  setEditingField(null);
                  setPinLegacy(false);
                  setConfirmed(false);
                  setError(null);
                }}
                className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-1.5 text-xs font-semibold text-status-warning-fg hover:bg-status-warning-bg disabled:opacity-50"
              >
                Discard draft and load current policy
              </button>
            </div>
          </div>
        )}

        {/* Mutation Error */}
        {error && (
          <p
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-status-error-border bg-status-error-bg px-4 py-3 text-xs font-medium text-status-error-fg"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-status-error-fg" />
            <span>{error}</span>
          </p>
        )}

        {/* Regrade / Scan Job Status Card */}
        {job && jobTone && (
          <div
            role="status"
            className={`rounded-xl border p-4 text-xs sm:text-sm space-y-3 ${jobTone.container}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {jobTone.icon}
                <div className="space-y-1">
                  <p className="font-semibold leading-snug">{jobTone.title}</p>
                  {job.failureReason && (
                    <p className="text-xs opacity-90">
                      Failure: {job.failureReason}. Scores and reports remain
                      locked. Resume the job.
                    </p>
                  )}
                  {job.phase === "invalid" && (
                    <p className="text-xs opacity-90">
                      Cancel the scan to unlock score entry, correct these
                      scores, then scan again.
                    </p>
                  )}
                  {job.phase === "regrading" && (
                    <p className="text-xs opacity-90">
                      Score entry and report cards are paused until this finishes.
                    </p>
                  )}
                  {job.phase === "complete" && (
                    <p className="text-xs opacity-90">
                      Issued reports remain unchanged; review affected report
                      cards and re-certify them when ready.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-semibold tabular-nums">
                {(job.phase === "scanning" ||
                  job.phase === "failed_scanning") && (
                  <span className={`rounded-md border px-2 py-0.5 ${jobTone.pill}`}>
                    Partial counts
                  </span>
                )}
                <span className={`rounded-md border px-2 py-0.5 ${jobTone.pill}`}>
                  {job.scanned} scanned
                </span>
                <span className={`rounded-md border px-2 py-0.5 ${jobTone.pill}`}>
                  {job.invalidCount} invalid
                </span>
                <span className={`rounded-md border px-2 py-0.5 ${jobTone.pill}`}>
                  {job.updated} regraded
                </span>
              </div>
            </div>

            {job.invalidExamples.length > 0 && (
              <ul className="space-y-1.5 border-t border-status-error-border pt-3 text-xs">
                {job.invalidExamples.map((example, i) => (
                  <li
                    key={`${example.recordId}-${example.field}-${i}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ui-surface px-3 py-2 border border-status-error-border"
                  >
                    <span>
                      Student {example.studentId}, term {example.termId}, record{" "}
                      {example.recordId}: {example.field} {example.message}.
                    </span>
                    <a
                      className="inline-flex items-center gap-1 font-semibold text-status-error-fg underline underline-offset-2 hover:text-status-error-fg shrink-0"
                      href={`/assessments/results/entry?${new URLSearchParams({
                        sessionId,
                        termId: example.termId,
                        classId: example.classId,
                        subjectId: example.subjectId,
                        studentId: example.studentId,
                      })}`}
                    >
                      <span>Open the student score sheet</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Active Preview Summary (shown while matching a non-complete scan/regrade) */}
        {preview && matching && job?.phase !== "complete" && (
          <p role="status" className="text-xs text-ui-fg-muted">
            {preview.warning}{" "}
            {preview.invalidCountIsPartial
              ? "Counts are partial."
              : `Final scan: ${preview.count} affected records, ${preview.invalidCount} invalid.`}
          </p>
        )}

        {/* Regrade Confirmation Gate */}
        {ready && (
          <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 sm:p-5 text-xs sm:text-sm text-status-warning-fg space-y-4">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-status-warning-fg" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Confirm regrading {preview.count} scores in this session
                </p>
                <p className="text-xs text-status-warning-fg leading-relaxed">
                  Other sessions will not change. Issued reports remain
                  unchanged; review affected report cards and re-certify them
                  after completion.
                </p>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                className="h-4 w-4 rounded border-status-warning-border text-status-warning-fg focus:ring-status-warning-border"
              />
              <span>
                I reviewed the complete scan and want to start the regrade.
              </span>
            </label>

            <div>
              <button
                type="button"
                disabled={!confirmed || busy}
                onClick={() =>
                  run(() =>
                    apply({
                      sessionId,
                      policy: draft,
                      expectedVersion: baseline.version,
                      expectedPolicy: baseline.policy,
                      confirmRegrade: true,
                    } as never)
                  )
                }
                className="h-10 rounded-xl bg-ui-accent hover:bg-ui-accent px-4 text-xs font-semibold text-ui-accent-contrast shadow-sm transition disabled:opacity-45 disabled:cursor-not-allowed"
              >
                Start regrade
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Card Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ui-border bg-ui-surface-subtle px-5 py-3.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!dirty || stale || validation.length > 0 || locked || busy}
            onClick={() =>
              run(() =>
                start({
                  sessionId,
                  policy: draft,
                  expectedVersion: baseline.version,
                  expectedPolicy: baseline.policy,
                } as never)
              )
            }
            className="h-10 inline-flex items-center gap-2 rounded-xl bg-brand-primary hover:bg-brand-primary-hover px-4 text-xs font-semibold text-brand-primary-contrast shadow-sm transition active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <ScanSearch className="w-4 h-4" />
            <span>Scan all session scores</span>
          </button>

          {job &&
            ["scanning", "failed_scanning", "ready", "invalid"].includes(
              job.phase
            ) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => cancel({ sessionId } as never))}
                className="h-10 inline-flex items-center gap-1.5 rounded-xl border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle px-3.5 text-xs font-semibold text-ui-fg transition disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5 text-ui-fg-muted" />
                <span>Cancel scan and unlock</span>
              </button>
            )}

          {job &&
            ["failed_scanning", "failed_regrading"].includes(job.phase) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => resume({ sessionId } as never))}
                className="h-10 inline-flex items-center gap-1.5 rounded-xl border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle px-3.5 text-xs font-semibold text-ui-fg transition disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5 text-ui-fg-muted" />
                <span>Resume job</span>
              </button>
            )}
        </div>

        {!dirty && !locked && (
          <p className="text-xs text-ui-fg-muted">
            Change a weight above to scan and apply a new policy.
          </p>
        )}
      </div>
    </section>
  );
}
