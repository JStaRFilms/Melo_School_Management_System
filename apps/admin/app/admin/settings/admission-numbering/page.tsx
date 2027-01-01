"use client";

import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useState, useRef } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { SettingsNavigationTabs } from "../components/SettingsNavigationTabs";
import { getUserFacingErrorMessage, hasEffectiveCapability, appToast } from "@school/shared";
import {
  Hash,
  Save,
  AlertCircle,
  CheckCircle2,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Plus,
  Sliders,
  Loader2,
  Archive,
  Layers,
  Building2,
  Check,
  RotateCcw,
  Network,
  Tag,
  Edit3,
  X,
  Calendar,
  ArrowRight,
  BookmarkCheck,
} from "lucide-react";

type Frequency = "continuous" | "session" | "calendar";
type Status = "active" | "paused";

type PolicyDraft = {
  pattern: string;
  schoolCode: string;
  campusCode: string;
  currentSequence: number;
  expectedVersion: number;
  expectedCounterVersion: number;
  resetFrequency: Frequency;
  counterStatus: Status;
};

type SequenceDraft = {
  key: string;
  name: string;
  level: string;
  currentSequence: number;
  resetFrequency: Frequency;
  status: Status;
  expectedConfigVersion: number;
};

type FeedbackState = {
  type: "success" | "error";
  title: string;
  message: string;
  action?: "resetSequence" | "reload";
} | null;

const FREQUENCY_LABELS: Record<Frequency, { label: string; desc: string }> = {
  continuous: {
    label: "Continuous (Never reset)",
    desc: "Numbers keep increasing across years without ever starting over",
  },
  session: {
    label: "Academic Session",
    desc: "Starts back at 1 automatically when a new academic year begins",
  },
  calendar: {
    label: "Calendar Year (UTC)",
    desc: "Starts back at 1 automatically on January 1st",
  },
};

const TOKENS = [
  { token: "{SCHOOL}", label: "School Code", desc: "e.g. MCA" },
  { token: "{CAMPUS}", label: "Campus Code", desc: "e.g. MAIN" },
  { token: "{LEVEL}", label: "Level", desc: "e.g. PRI, SEC" },
  { token: "{YEAR}", label: "4-Digit Year", desc: "e.g. 2026" },
  { token: "{YEAR:2}", label: "2-Digit Year", desc: "e.g. 26" },
  { token: "{SEQ:4}", label: "4-Digit Number", desc: "e.g. 0001" },
];

export default function AdmissionNumberingPage() {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;

  const allowed =
    workspaceAccess?.state === "ready"
      ? hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage")
      : undefined;

  const data = useQuery(
    api.functions.academic.admissionNumbers.getAdmissionNumberPolicy,
    schoolId && allowed ? { schoolId } : "skip",
  );

  const savePolicy = useMutation(
    api.functions.academic.admissionNumbers.updateAdmissionNumberPolicy,
  );
  const configureSequence = useMutation(
    api.functions.academic.admissionNumbers.configureAdmissionNumberSequence,
  );
  const archiveSequence = useMutation(
    api.functions.academic.admissionNumbers.archiveAdmissionNumberSequence,
  );
  const setDefaultSequence = useMutation(
    api.functions.academic.admissionNumbers.setDefaultAdmissionNumberSequence,
  );
  const publishGroupFormat = useMutation(
    api.functions.academic.admissionNumbers.publishGroupAdmissionNumberFormat,
  );
  const setFormatInheritance = useMutation(
    api.functions.academic.admissionNumbers.setAdmissionNumberFormatInheritance,
  );

  const patternInputRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState<PolicyDraft | null>(null);
  const [sequenceDraft, setSequenceDraft] = useState<SequenceDraft | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [groupConfirmation, setGroupConfirmation] = useState("");
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const [pending, setPending] = useState(false);
  const [showHowItWorks, setShowHowItWorks] = useState(false);

  if (allowed === false) {
    return (
      <div className="mx-auto max-w-5xl p-6">
        <div
          role="alert"
          className="flex items-center gap-3 rounded-2xl border border-status-error-border bg-status-error-bg p-6 text-status-error-fg shadow-2xs"
        >
          <AlertCircle className="h-5 w-5 text-status-error-fg shrink-0" />
          <div>
            <h2 className="text-sm font-bold">Access Denied</h2>
            <p className="mt-1 text-xs text-status-error-fg">
              Numbering settings access denied. You do not have enrollment administration capabilities.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!data || !schoolId) {
    return (
      <div className="mx-auto max-w-5xl p-6">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-ui-border bg-ui-surface p-16 text-center shadow-2xs">
          <Loader2 className="h-7 w-7 animate-spin text-ui-fg-muted" />
          <p className="mt-4 text-xs font-semibold text-ui-fg-muted">
            Loading numbering policy…
          </p>
        </div>
      </div>
    );
  }

  const minSequenceAllowed = data.branchCounter?.nextSequence ?? 1;

  const value: PolicyDraft = draft ?? {
    pattern: data.policy?.pattern ?? "{SCHOOL}-{YEAR}-{SEQ:4}",
    schoolCode: data.policy?.schoolCode ?? "",
    campusCode: data.policy?.campusCode ?? "",
    currentSequence: minSequenceAllowed,
    expectedVersion: data.version,
    expectedCounterVersion: data.branchCounter?.configVersion ?? 0,
    resetFrequency: data.branchCounter?.resetFrequency ?? "continuous",
    counterStatus: data.branchCounter?.status ?? "active",
  };

  const isSequenceMovedBackwards = value.currentSequence < minSequenceAllowed;

  const previewYear = String(
    value.resetFrequency === "calendar" ? new Date().getUTCFullYear() : (data.sessionYear ?? "2026"),
  );
  const sequence = String(value.currentSequence);
  const sequenceWidth = Number(value.pattern.match(/\{SEQ:([1-9])\}/)?.[1] ?? 4);
  const preview = value.pattern
    .replaceAll("{SCHOOL}", value.schoolCode || "MCA")
    .replaceAll("{CAMPUS}", value.campusCode || "MAIN")
    .replaceAll("{LEVEL}", "PRI")
    .replace(/\{YEAR(?::([1-4]))?\}/g, (_, width: string | undefined) =>
      width ? previewYear.slice(-Number(width)).padStart(Number(width), "0") : previewYear,
    )
    .replace(/\{SEQ:([1-9])\}/g, (_, width: string) =>
      sequence.padStart(Number(width), "0"),
    );
  const previewSize =
    preview.length <= 14 ? "text-2xl"
    : preview.length <= 20 ? "text-xl"
    : preview.length <= 28 ? "text-base sm:text-lg"
    : "text-sm";

  const handleInsertToken = (token: string) => {
    const input = patternInputRef.current;
    if (!input) {
      setDraft({
        ...value,
        pattern: value.pattern + token,
      });
      return;
    }

    const currentPattern = value.pattern;
    const start = input.selectionStart ?? currentPattern.length;
    const end = input.selectionEnd ?? currentPattern.length;
    const nextPattern =
      currentPattern.slice(0, start) + token + currentPattern.slice(end);

    setDraft({
      ...value,
      pattern: nextPattern,
    });

    requestAnimationFrame(() => {
      input.focus();
      const nextPos = start + token.length;
      input.setSelectionRange(nextPos, nextPos);
    });
  };

  const formatFeedback = (error: unknown) => {
    const rawMsg =
      error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "Action failed";

    if (rawMsg.includes("Policy changed")) {
      return {
        title: "Policy updated elsewhere",
        message:
          "Policy changed; please reload to review latest settings before saving.",
        action: "reload" as const,
      };
    }

    if (rawMsg.includes("The next sequence cannot be moved backwards")) {
      return {
        title: "Sequence cannot be moved backwards",
        message: `The next admission sequence number cannot be set lower than #${minSequenceAllowed}. Moving the sequence backwards could cause duplicate student admission IDs.`,
        action: "resetSequence" as const,
      };
    }

    if (rawMsg.includes("Confirm the exact next sequence")) {
      return {
        title: "Confirmation mismatch",
        message:
          "The starting number and confirmation number must match before saving.",
      };
    }

    if (rawMsg.includes("Counter configuration changed")) {
      return {
        title: "Counter updated",
        message:
          "Counter configuration changed; please reload to review latest counter settings.",
        action: "reload" as const,
      };
    }

    const cleaned = getUserFacingErrorMessage(
      error,
      "An unexpected error occurred while saving the numbering policy.",
    );
    return {
      title: "Action failed",
      message: cleaned,
    };
  };

  const run = async (operation: () => Promise<unknown>, success: string) => {
    setPending(true);
    setFeedback(null);
    try {
      await operation();
      appToast.success("Numbering policy saved", {
        description: success,
      });
      setFeedback({
        type: "success",
        title: "Success",
        message: success,
      });
      setDraft(null);
      setConfirmation("");
      setGroupConfirmation("");
      setSequenceDraft(null);
    } catch (error) {
      const formatted = formatFeedback(error);
      appToast.error(formatted.title, {
        description: formatted.message,
        action:
          formatted.action === "resetSequence"
            ? {
                label: `Reset to #${minSequenceAllowed}`,
                onClick: () => {
                  setDraft({
                    ...value,
                    currentSequence: minSequenceAllowed,
                  });
                  setConfirmation(String(minSequenceAllowed));
                  setFeedback(null);
                },
              }
            : formatted.action === "reload"
              ? {
                  label: "Reload",
                  onClick: () => {
                    setDraft(null);
                    setConfirmation("");
                    setFeedback(null);
                  },
                }
              : undefined,
      });
      setFeedback({
        type: "error",
        ...formatted,
      });
    } finally {
      setPending(false);
    }
  };

  const isConfirmationMatching =
    confirmation.trim() === String(value.currentSequence);

  return (
    <main className={workspaceContentClass}>
      {/* Header */}
      <PageHeader tone="first-bell" eyebrow="School settings / Admission numbering" title="Admission numbering"
        description="Set the format and starting number for new admissions. Existing numbers stay the same."
        actions={
          <button
            type="button"
            aria-expanded={showHowItWorks}
            onClick={() => setShowHowItWorks(!showHowItWorks)}
            className={workspaceControlClass}
          >
            <HelpCircle className="h-3.5 w-3.5 text-ui-accent-fg" />
            <span>How numbering works</span>
            {showHowItWorks ? (
              <ChevronUp className="h-3.5 w-3.5 text-ui-fg-muted" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-ui-fg-muted" />
            )}
          </button>
        } />
      <SettingsNavigationTabs />

      {/* Optional Collapsible Guidance */}
      {showHowItWorks && (
        <div className="rounded-2xl border border-ui-border bg-ui-surface-subtle p-5 shadow-2xs space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-ui-accent-fg">
            <BookmarkCheck className="h-4 w-4 text-ui-accent-fg shrink-0" />
            <span>How Student Numbering Works</span>
          </div>
          <p className="text-xs leading-relaxed text-ui-fg-muted">
            Every new student enrolled receives an auto-generated admission ID based on your pattern template below.
            Existing student IDs will never be overwritten. If your school has different sections (like Nursery or High School)
            that need their own separate ID counter, you can configure those in the section below.
          </p>
        </div>
      )}

      {/* Actionable Alert: No Active Academic Session */}
      {data.sessionYear === null && (
        <div
          role="alert"
          className="rounded-2xl border border-status-error-border bg-status-error-bg p-5 text-status-error-fg shadow-2xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Calendar className="mt-0.5 h-5 w-5 text-status-error-fg shrink-0" />
              <div>
                <p className="text-sm font-bold">Active Academic Session Required</p>
                <p className="mt-1 text-xs text-status-error-fg leading-relaxed">
                  Student admission numbers require an active academic session to determine the enrollment year.
                  Please create or activate an academic session first before saving this policy.
                </p>
              </div>
            </div>
            <Link
              href="/academic/sessions"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-status-error-border bg-status-error-bg px-4 py-2.5 text-xs font-bold text-status-error-fg hover:brightness-95 transition-all shrink-0 shadow-xs"
            >
              <span>Manage Sessions</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* Friendly Notice: First-Time Setup */}
      {!data.policy && (
        <div className="rounded-2xl border border-status-warning-border bg-status-warning-bg p-4 text-status-warning-fg shadow-2xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 text-status-warning-fg shrink-0" />
            <p className="text-xs font-semibold">
              First-time setup: Enter your school code, campus code, and preferred ID format below to activate numbering.
            </p>
          </div>
        </div>
      )}

      {/* Status announcement for screen readers & tests */}
      {feedback && (
        <div role="status" className="sr-only">
          {feedback.title}: {feedback.message}
        </div>
      )}

      <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
      {/* Form 1: Main Admission Number Format */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (isSequenceMovedBackwards) {
            setFeedback({
              type: "error",
              title: "Sequence cannot be moved backwards",
              message: `The next sequence cannot be less than #${minSequenceAllowed} to prevent duplicate student admission IDs.`,
              action: "resetSequence",
            });
            return;
          }
          void run(
            () =>
              savePolicy({
                schoolId,
                ...value,
                confirmedNextSequence: Number(confirmation),
              }),
            "Policy saved for new enrollments only.",
          );
        }}
        className="min-w-0 rounded-2xl border border-ui-border bg-ui-surface p-6 sm:p-7 shadow-2xs space-y-6"
      >
        {/* Section Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ui-surface-subtle text-ui-accent-fg">
              <Sliders className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[17px] font-extrabold tracking-tight text-ui-fg">
                Numbering rule
              </h2>
              <p className="text-[11px] text-ui-fg-muted">
                Choose the template for new student IDs and set your starting number.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ui-surface-subtle px-3 py-1 text-[11px] font-semibold text-ui-fg">
              <span className="h-1.5 w-1.5 rounded-full bg-status-success-border" />
              Source: {data.formatSource.toUpperCase()} {data.formatVersion ? `v${data.formatVersion}` : "(Local)"}
            </span>
          </div>
        </div>



        {/* Form Inputs: School Code, Campus Code, Pattern */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label
              htmlFor="schoolCode"
              className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted"
            >
              School code
            </label>
            <input
              id="schoolCode"
              aria-label="schoolCode"
              className="w-full rounded-xl border border-ui-border bg-ui-surface px-4 py-2.5 text-sm font-semibold text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              placeholder="e.g. MCA"
              required
              value={value.schoolCode}
              onChange={(event) =>
                setDraft({ ...value, schoolCode: event.target.value })
              }
            />
            <p className="text-[11px] text-ui-fg-muted">
              Short school initials (e.g. MCA, OXF, SCH).
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="campusCode"
              className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted"
            >
              Campus code
            </label>
            <input
              id="campusCode"
              aria-label="campusCode"
              className="w-full rounded-xl border border-ui-border bg-ui-surface px-4 py-2.5 text-sm font-semibold text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              placeholder="e.g. MAIN"
              required
              value={value.campusCode}
              onChange={(event) =>
                setDraft({ ...value, campusCode: event.target.value })
              }
            />
            <p className="text-[11px] text-ui-fg-muted">
              Campus or branch location code (e.g. MAIN, NORTH).
            </p>
          </div>

          <div className="space-y-2 sm:col-span-2">
            <label
              htmlFor="pattern"
              className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted"
            >
              Pattern
            </label>
            <input
              ref={patternInputRef}
              id="pattern"
              aria-label="pattern"
              className="w-full rounded-xl border border-ui-border bg-ui-surface px-4 py-2.5 font-mono text-sm font-semibold text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              required
              value={value.pattern}
              onChange={(event) =>
                setDraft({ ...value, pattern: event.target.value })
              }
            />

            {/* Token Selector Pills */}
            <div className="pt-1 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ui-fg-muted">
                <Tag className="h-3 w-3 text-ui-fg-muted" />
                <span>Click a token to insert at your cursor position:</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {TOKENS.map(({ token, desc, label }) => (
                  <button
                    type="button"
                    key={token}
                    onClick={() => handleInsertToken(token)}
                    title={`${label} (${desc})`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-ui-border bg-ui-surface-subtle px-3 py-1.5 text-xs font-mono font-medium text-ui-fg hover:border-ui-border hover:bg-ui-surface-subtle hover:text-ui-accent-fg transition-all cursor-pointer shadow-2xs"
                  >
                    <Plus className="h-3 w-3 text-ui-fg-muted" />
                    <span>{token}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Counter Configuration Controls */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-5 border-t border-ui-border pt-5">
          <div className="space-y-1.5">
            <label
              htmlFor="counterStatus"
              className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted"
            >
              Default counter status
            </label>
            <select
              id="counterStatus"
              aria-label="Default counter status"
              className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2.5 text-sm font-medium text-ui-fg focus:border-ui-accent-fg focus:outline-none"
              value={value.counterStatus}
              onChange={(event) =>
                setDraft({
                  ...value,
                  counterStatus: event.target.value as Status,
                })
              }
            >
              <option value="active">Active (Counting up)</option>
              <option value="paused">Paused (Temporarily held)</option>
            </select>
            <p className="text-[11px] text-ui-fg-muted">
              When paused, automatic ID generation is held.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="resetFrequency"
              className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted"
            >
              Reset
            </label>
            <select
              id="resetFrequency"
              aria-label="Reset"
              className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2.5 text-sm font-medium text-ui-fg focus:border-ui-accent-fg focus:outline-none"
              value={value.resetFrequency}
              onChange={(event) =>
                setDraft({
                  ...value,
                  resetFrequency: event.target.value as Frequency,
                })
              }
            >
              <option value="continuous">Continuous (Never reset)</option>
              <option value="session">Each academic year</option>
              <option value="calendar">Each calendar year (Jan 1)</option>
            </select>
            <p className="text-[11px] text-ui-fg-muted">
              {FREQUENCY_LABELS[value.resetFrequency]?.desc}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="nextSequence"
              className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted"
            >
              Next sequence
            </label>
            <input
              id="nextSequence"
              aria-label="Next sequence"
              className={`w-full rounded-xl border px-4 py-2.5 font-mono text-sm font-bold focus:outline-none transition-colors ${
                isSequenceMovedBackwards
                  ? "border-status-error-border bg-status-error-bg text-status-error-fg focus:border-status-error-border"
                  : "border-ui-border bg-ui-surface text-ui-fg focus:border-ui-accent-fg"
              }`}
              type="number"
              min={minSequenceAllowed}
              max="999999999"
              step="1"
              value={value.currentSequence}
              onChange={(event) =>
                setDraft({
                  ...value,
                  currentSequence: Number(event.target.value),
                })
              }
            />
            {isSequenceMovedBackwards ? (
              <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-semibold text-status-error-fg">
                <span className="flex items-center gap-1">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Cannot be lower than #{minSequenceAllowed}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDraft({ ...value, currentSequence: minSequenceAllowed });
                    setConfirmation(String(minSequenceAllowed));
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-ui-accent-fg hover:text-ui-accent-fg underline cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset to #{minSequenceAllowed}</span>
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-ui-fg-muted">
                The number assigned to the next new student (minimum #{minSequenceAllowed}).
              </p>
            )}
          </div>
        </div>

        {/* Safety Confirmation Card */}
        <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-status-warning-fg">
            <ShieldCheck className="h-4 w-4 text-status-warning-fg shrink-0" />
            <span>Confirm Starting Number</span>
          </div>
          <p className="text-xs text-status-warning-fg leading-relaxed">
            To prevent accidental skips or duplicate student IDs, please re-type your starting number below to confirm.
          </p>
          <div className="space-y-2 max-w-md">
            <label
              htmlFor="confirmationSequence"
              className="block text-xs font-bold uppercase tracking-wider text-status-warning-fg"
            >
              Confirm next sequence
            </label>
            <div className="flex items-center gap-2">
              <input
                id="confirmationSequence"
                aria-label="Confirm next sequence"
                className={`w-full rounded-xl border px-4 py-2.5 text-sm font-mono font-bold placeholder:text-ui-fg-muted focus:outline-none transition-all ${
                  isConfirmationMatching
                    ? "border-status-success-border bg-ui-surface text-status-success-fg focus:border-status-success-border"
                    : "border-status-warning-border bg-ui-surface text-ui-fg focus:border-status-warning-border"
                }`}
                type="number"
                min="1"
                max="999999999"
                step="1"
                required
                placeholder={`Enter ${value.currentSequence} to confirm`}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
              {!isConfirmationMatching && (
                <button
                  type="button"
                  onClick={() => setConfirmation(String(value.currentSequence))}
                  className="inline-flex items-center gap-1 rounded-xl border border-status-warning-border bg-status-warning-bg px-3 py-2.5 text-xs font-bold text-status-warning-fg hover:bg-status-warning-bg transition cursor-pointer shrink-0"
                >
                  <span>Match #{value.currentSequence}</span>
                </button>
              )}
            </div>
            {isConfirmationMatching && (
              <p className="flex items-center gap-1.5 text-xs font-semibold text-status-success-fg pt-0.5">
                <Check className="h-3.5 w-3.5 text-status-success-fg" />
                <span>Confirmed: Starting number verified as #{value.currentSequence}</span>
              </p>
            )}
          </div>
        </div>

        {/* State Mismatch Alert */}
        {(value.expectedVersion !== data.version ||
          value.expectedCounterVersion !==
            (data.branchCounter?.configVersion ?? 0)) && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-status-error-border bg-status-error-bg p-4 text-xs font-bold text-status-error-fg"
          >
            <AlertCircle className="h-4 w-4 text-status-error-fg shrink-0" />
            <span>Policy or counter was updated in another tab. Click Discard below to load the latest.</span>
          </div>
        )}

        {/* Save Footer */}
        <div className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={pending || data.sessionYear === null || isSequenceMovedBackwards}
              title={
                isSequenceMovedBackwards
                  ? `Next sequence cannot be less than #${minSequenceAllowed}`
                  : undefined
              }
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-ui-accent px-6 py-2.5 text-xs font-bold text-ui-accent-contrast shadow-md hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
            >
              {pending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              <span>Save prospective policy</span>
            </button>

            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setDraft(null);
                setConfirmation("");
                setFeedback(null);
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-ui-border bg-ui-surface px-4 py-2.5 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle disabled:opacity-50 transition-all cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 text-ui-fg-muted" />
              <span>Discard / load latest</span>
            </button>
          </div>

          <p className="text-[11px] text-ui-fg-muted leading-relaxed">
            This saves your numbering format for upcoming student admissions. Existing students keep their current ID numbers.
          </p>
        </div>
      </form>
        {/* Live Preview Card */}
        <div className="min-w-0 xl:sticky xl:top-4">
          <WorkspacePanel compact title="Next number preview">
            <div className="flex min-w-0 flex-col gap-3.5 rounded-b-[14px] border-t border-ui-border bg-ui-surface-subtle p-3.5 sm:p-5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-ui-accent-fg uppercase">
                <Hash className="h-3.5 w-3.5" />
                <span>Sample number</span>
              </div>
              <div className="min-w-0 w-full overflow-hidden rounded-xl border border-ui-border bg-ui-surface px-3.5 py-3">
                <span
                  title={preview}
                  className={`block min-w-0 max-w-full break-words [overflow-wrap:anywhere] font-mono font-extrabold tracking-tight text-ui-accent-fg ${previewSize}`}
                >
                  {preview}
                </span>
              </div>
              <p className="text-xs text-ui-fg-muted">
                Example of a student ID using this rule.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ui-border pt-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  Next in line
                </span>
                <span className="font-mono text-base font-bold text-ui-fg bg-ui-surface border border-ui-border px-3 py-1 rounded-lg shadow-2xs">
                  #{sequence.padStart(sequenceWidth, "0")}
                </span>
              </div>
            </div>
          </WorkspacePanel>
        </div>
      </div>

      {/* Section 2: Custom Counters for Specific Sections */}
      <section className="rounded-2xl border border-ui-border bg-ui-surface p-6 sm:p-7 shadow-2xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ui-surface-subtle text-ui-accent-fg">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[17px] font-extrabold tracking-tight text-ui-fg">
                Grade-Level & Custom Counters (Optional)
              </h2>
              <p className="text-[11px] text-ui-fg-muted">
                Create dedicated number sequences if specific levels (like Nursery or High School) need separate counters.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pending || !data.policy}
              onClick={() =>
                void run(
                  () =>
                    setDefaultSequence({
                      schoolId,
                      key: null,
                      expectedPolicyVersion: data.version,
                    }),
                  "Main campus counter selected as default.",
                )
              }
              title={
                !data.policy
                  ? "Save the main numbering policy first before setting a default"
                  : undefined
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-ui-border bg-ui-surface px-3 py-2 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 text-ui-fg-muted" />
              <span>Use main counter as default</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSequenceDraft({
                  key: "",
                  name: "",
                  level: "",
                  currentSequence: 1,
                  resetFrequency: "continuous",
                  status: "active",
                  expectedConfigVersion: 0,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-ui-accent px-3.5 py-2 text-xs font-bold text-ui-accent-contrast hover:brightness-95 transition-all cursor-pointer shadow-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add custom counter</span>
            </button>
          </div>
        </div>

        {/* Sequence List / Cards */}
        {data.sequences.length === 0 ? (
          <div className="rounded-xl border border-dashed border-ui-border p-8 text-center">
            <Layers className="mx-auto h-7 w-7 text-ui-fg-muted" />
            <p className="mt-2 text-xs font-semibold text-ui-fg-muted">
              No section-specific counters configured
            </p>
            <p className="mt-0.5 text-[11px] text-ui-fg-muted max-w-sm mx-auto">
              All students currently draw from the main counter above. Add a counter if you want separate numbering for specific grades or sections.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {data.sequences.map((sequence) => (
              <div
                key={sequence.key}
                className="flex min-w-0 flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-ui-border bg-ui-surface-subtle p-4 transition-all hover:bg-ui-surface-subtle hover:border-ui-border"
              >
                <div className="min-w-0 space-y-1.5 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[17px] font-extrabold tracking-tight text-ui-fg">
                      {sequence.name}
                    </span>
                    <code className="rounded-md bg-ui-surface-subtle px-2 py-0.5 font-mono text-[11px] text-ui-fg">
                      {sequence.key}
                    </code>
                    {sequence.level ? (
                      <span className="rounded-md bg-ui-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ui-accent-fg border border-ui-border">
                        Level: {sequence.level}
                      </span>
                    ) : (
                      <span className="rounded-md bg-ui-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ui-fg-muted border border-ui-border">
                        Campus Wide
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        sequence.status === "active"
                          ? "bg-status-success-bg text-status-success-fg border border-status-success-border"
                          : "bg-status-warning-bg text-status-warning-fg border border-status-warning-border"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          sequence.status === "active"
                            ? "bg-status-success-border"
                            : "bg-status-warning-border"
                        }`}
                      />
                      {sequence.status === "active" ? "Active" : "Paused"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-ui-fg-muted">
                    <span>
                      Next:{" "}
                      <strong className="font-mono text-ui-fg">
                        #{sequence.currentSequence}
                      </strong>
                    </span>
                    <span>•</span>
                    <span>Reset: {sequence.resetFrequency}</span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-ui-border">
                  <button
                    type="button"
                    onClick={() =>
                      setSequenceDraft({
                        key: sequence.key,
                        name: sequence.name,
                        level: sequence.level ?? "",
                        currentSequence: sequence.currentSequence,
                        resetFrequency: sequence.resetFrequency as Frequency,
                        status: sequence.status as Status,
                        expectedConfigVersion: sequence.configVersion,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1.5 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle hover:border-ui-border transition-all cursor-pointer shadow-2xs"
                  >
                    <Edit3 className="h-3 w-3 text-ui-fg-muted" />
                    <span>Edit</span>
                  </button>

                  {!sequence.level && (
                    <button
                      type="button"
                      disabled={pending || !data.policy}
                      onClick={() =>
                        void run(
                          () =>
                            setDefaultSequence({
                              schoolId,
                              key: sequence.key,
                              expectedPolicyVersion: data.version,
                            }),
                          `Default sequence set to ${sequence.name}.`,
                        )
                      }
                      title={
                        !data.policy
                          ? "Save the main numbering policy first before setting a default"
                          : undefined
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1.5 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle hover:border-ui-border disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer shadow-2xs"
                    >
                      <Check className="h-3 w-3 text-status-success-fg" />
                      <span>Set as default</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      void run(
                        () =>
                          archiveSequence({
                            schoolId,
                            key: sequence.key,
                            expectedConfigVersion: sequence.configVersion,
                          }),
                        `Archived sequence ${sequence.name}.`,
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-status-error-border bg-ui-surface px-2.5 py-1.5 text-xs font-semibold text-status-error-fg hover:bg-status-error-bg transition-all cursor-pointer shadow-2xs"
                  >
                    <Archive className="h-3 w-3" />
                    <span>Archive</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Drawer: Add / Edit Named Sequence */}
        {sequenceDraft && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                () =>
                  configureSequence({
                    schoolId,
                    key: sequenceDraft.key,
                    name: sequenceDraft.name,
                    level: sequenceDraft.level || undefined,
                    currentSequence: sequenceDraft.currentSequence,
                    confirmedNextSequence: sequenceDraft.currentSequence,
                    resetFrequency: sequenceDraft.resetFrequency,
                    status: sequenceDraft.status,
                    expectedConfigVersion: sequenceDraft.expectedConfigVersion,
                  }),
                `Saved counter ${sequenceDraft.name}.`,
              );
            }}
            className="rounded-xl border border-ui-border bg-ui-surface-subtle p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-ui-border pb-3">
              <h3 className="font-bold text-ui-fg text-xs uppercase tracking-wider">
                {sequenceDraft.expectedConfigVersion === 0
                  ? "Add Custom Counter"
                  : `Edit Counter (${sequenceDraft.name})`}
              </h3>
              <button
                type="button"
                onClick={() => setSequenceDraft(null)}
                className="rounded-lg p-1 text-ui-fg-muted hover:text-ui-fg hover:bg-ui-surface-subtle cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  Unique Key
                </label>
                <input
                  className="w-full rounded-lg border border-ui-border bg-ui-surface px-3 py-2 font-mono text-xs font-semibold text-ui-fg focus:border-ui-accent-fg focus:outline-none"
                  placeholder="e.g. primary_main"
                  required
                  value={sequenceDraft.key}
                  onChange={(e) =>
                    setSequenceDraft({ ...sequenceDraft, key: e.target.value })
                  }
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  Display Name
                </label>
                <input
                  className="w-full rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-xs font-semibold text-ui-fg focus:border-ui-accent-fg focus:outline-none"
                  placeholder="e.g. Primary Section"
                  required
                  value={sequenceDraft.name}
                  onChange={(e) =>
                    setSequenceDraft({ ...sequenceDraft, name: e.target.value })
                  }
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  Level Code (Optional)
                </label>
                <input
                  className="w-full rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-xs font-semibold text-ui-fg focus:border-ui-accent-fg focus:outline-none"
                  placeholder="e.g. Primary (leave empty for all)"
                  value={sequenceDraft.level}
                  onChange={(e) =>
                    setSequenceDraft({
                      ...sequenceDraft,
                      level: e.target.value,
                    })
                  }
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  Next Number
                </label>
                <input
                  className="w-full rounded-lg border border-ui-border bg-ui-surface px-3 py-2 font-mono text-xs font-semibold text-ui-fg focus:border-ui-accent-fg focus:outline-none"
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={sequenceDraft.currentSequence}
                  onChange={(e) =>
                    setSequenceDraft({
                      ...sequenceDraft,
                      currentSequence: Number(e.target.value),
                    })
                  }
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  Reset Rule
                </label>
                <select
                  className="w-full rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-xs font-medium text-ui-fg focus:border-ui-accent-fg focus:outline-none"
                  value={sequenceDraft.resetFrequency}
                  onChange={(e) =>
                    setSequenceDraft({
                      ...sequenceDraft,
                      resetFrequency: e.target.value as Frequency,
                    })
                  }
                >
                  <option value="continuous">Continuous</option>
                  <option value="session">Academic session</option>
                  <option value="calendar">Calendar year</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  Status
                </label>
                <select
                  className="w-full rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-xs font-medium text-ui-fg focus:border-ui-accent-fg focus:outline-none"
                  value={sequenceDraft.status}
                  onChange={(e) =>
                    setSequenceDraft({
                      ...sequenceDraft,
                      status: e.target.value as Status,
                    })
                  }
                >
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="submit"
                disabled={pending}
                className="rounded-lg bg-ui-accent px-4 py-2 text-xs font-bold text-ui-accent-contrast hover:brightness-95 disabled:opacity-50 cursor-pointer shadow-xs"
              >
                Save Counter
              </button>
              <button
                type="button"
                onClick={() => setSequenceDraft(null)}
                className="rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Section 3: Group Format Governance (Only if campus belongs to a school group) */}
      {data.governance?.groupId && (
        <section className="rounded-2xl border border-ui-border bg-ui-surface p-6 sm:p-7 shadow-2xs space-y-6">
          <div className="flex items-center gap-2.5 border-b border-ui-border pb-4">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ui-surface-subtle text-ui-accent-fg">
              <Network className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[17px] font-extrabold tracking-tight text-ui-fg">
                Multi-Campus Group Settings
              </h2>
              <p className="text-[11px] text-ui-fg-muted">
                Manage shared group formatting across campuses.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-4 text-xs text-ui-fg-muted leading-relaxed">
            Mode: <strong className="text-ui-fg">{data.governance.mode}</strong> (Group v
            {data.governance.groupVersion}, Campus rev {data.governance.branchRevision}).
            Only the pattern template is shared; numbers and counters remain unique to each campus.
          </div>

          <div className="space-y-1.5 max-w-sm">
            <label
              htmlFor="groupConfirmation"
              className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted"
            >
              Confirmation slug
            </label>
            <input
              id="groupConfirmation"
              aria-label="Confirmation slug"
              className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2 text-sm font-medium text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              placeholder="e.g. branch or group slug"
              value={groupConfirmation}
              onChange={(event) => setGroupConfirmation(event.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={pending || !data.governance.groupSlug}
              onClick={() =>
                void run(
                  () =>
                    publishGroupFormat({
                      schoolId,
                      groupId: data.governance!.groupId!,
                      expectedGroupVersion: data.governance!.groupVersion,
                      allowBranchOverride: true,
                      confirmation: groupConfirmation,
                    }),
                  "Group format published from this campus; counters unchanged.",
                )
              }
              className="inline-flex items-center gap-2 rounded-xl bg-ui-accent px-4 py-2 text-xs font-bold text-ui-accent-contrast hover:brightness-95 disabled:opacity-50 transition-all cursor-pointer"
            >
              Publish campus format as group default
            </button>

            {(["inherit", "override"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                disabled={pending || !data.governance?.branchSlug}
                onClick={() =>
                  void run(
                    () =>
                      setFormatInheritance({
                        schoolId,
                        groupId: data.governance!.groupId!,
                        mode,
                        expectedGroupVersion: data.governance!.groupVersion,
                        expectedRevision: data.governance!.branchRevision,
                        confirmation: groupConfirmation,
                      }),
                    `Campus format set to ${mode}; counters unchanged.`,
                  )
                }
                className="inline-flex items-center gap-2 rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle disabled:opacity-50 transition-all cursor-pointer"
              >
                Use {mode === "inherit" ? "group format" : "local campus format"}
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
