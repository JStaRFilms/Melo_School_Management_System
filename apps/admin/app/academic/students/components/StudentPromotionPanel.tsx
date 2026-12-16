"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  GraduationCap,
  Layers,
  PlusCircle,
  ShieldCheck,
  X,
} from "lucide-react";
import { cn } from "@/utils";

import type { ClassSummary, SessionSummary } from "./types";

export type PromotionSubjectMode =
  | "all_target_class_subjects"
  | "matching_previous_subjects"
  | "none";

interface StudentPromotionPanelProps {
  defaultExpanded?: boolean;
  classes: ClassSummary[];
  sessions: SessionSummary[];
  selectedCount: number;
  totalRosterCount?: number;
  promotedCount?: number;
  unpromotedCount?: number;
  graduatedCount?: number;
  sourceClassId: string | null;
  sourceSessionId: string | null;
  targetClassId: string;
  targetSessionId: string;
  subjectMode: PromotionSubjectMode;
  isPromoting: boolean;
  onTargetClassChange: (value: string) => void;
  onTargetSessionChange: (value: string) => void;
  onSubjectModeChange: (value: PromotionSubjectMode) => void;
  onSelectAllVisible: () => void;
  onSelectUnpromotedOnly?: () => void;
  onClearSelection: () => void;
  onPromote: () => void;
  onGraduate?: (data: {
    graduationDate?: number;
    certificateNumber?: string;
    honorsOrRemarks?: string;
  }) => void;
}

export function StudentPromotionPanel({
  defaultExpanded = false,
  classes,
  sessions,
  selectedCount,
  totalRosterCount,
  promotedCount = 0,
  unpromotedCount = 0,
  graduatedCount = 0,
  sourceClassId,
  sourceSessionId,
  targetClassId,
  targetSessionId,
  subjectMode,
  isPromoting,
  onTargetClassChange,
  onTargetSessionChange,
  onSubjectModeChange,
  onSelectAllVisible,
  onSelectUnpromotedOnly,
  onClearSelection,
  onPromote,
  onGraduate,
}: StudentPromotionPanelProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [panelMode, setPanelMode] = useState<"promotion" | "graduation">("promotion");
  const [graduationDate, setGraduationDate] = useState(() => {
    return new Date().toISOString().split("T")[0];
  });
  const [certificateNumber, setCertificateNumber] = useState("");
  const [honorsOrRemarks, setHonorsOrRemarks] = useState("");

  const hasSource = Boolean(sourceClassId && sourceSessionId);
  const sourceSession = sessions.find((s) => s._id === sourceSessionId);
  const targetSession = sessions.find((s) => s._id === targetSessionId);

  const isPastSession = Boolean(
    sourceSession?.startDate !== undefined &&
    targetSession?.startDate !== undefined &&
    targetSession.startDate < sourceSession.startDate
  );

  const upcomingSessions = sessions.filter((s) => {
    if (s._id === sourceSessionId) return false;
    if (
      sourceSession?.startDate !== undefined &&
      s.startDate !== undefined &&
      s.startDate < sourceSession.startDate
    ) {
      return false;
    }
    return true;
  });

  const pastSessions = sessions.filter((s) => {
    if (s._id === sourceSessionId) return false;
    if (
      sourceSession?.startDate !== undefined &&
      s.startDate !== undefined &&
      s.startDate < sourceSession.startDate
    ) {
      return true;
    }
    return false;
  });

  const isSameSession = Boolean(
    hasSource && targetSessionId && sourceSessionId === targetSessionId
  );
  const isSameClass = Boolean(
    hasSource && targetClassId && sourceClassId === targetClassId
  );

  const canPromote =
    selectedCount > 0 &&
    Boolean(targetClassId && targetSessionId) &&
    !isSameSession &&
    !isSameClass &&
    !isPastSession &&
    !isPromoting;

  const canGraduate =
    selectedCount > 0 &&
    hasSource &&
    Boolean(graduationDate) &&
    !isPromoting;

  const sourceClassName =
    classes.find((c) => c._id === sourceClassId)?.name ?? "Current Class";
  const sourceSessionName =
    sourceSession?.name ?? "Current Session";

  const targetClassName = classes.find((c) => c._id === targetClassId)?.name;
  const targetSessionName = targetSession?.name;

  const handleGraduationSubmit = () => {
    if (!onGraduate || !canGraduate) return;
    const parsedDate = graduationDate ? new Date(graduationDate).getTime() : Date.now();
    onGraduate({
      graduationDate: parsedDate,
      certificateNumber: certificateNumber.trim() || undefined,
      honorsOrRemarks: honorsOrRemarks.trim() || undefined,
    });
  };

  const renderPanelForm = (isMobileSheet = false) => (
    <div className="space-y-4">
      {/* Mode Switcher Tabs */}
      <div className="flex items-center gap-1.5 p-1 rounded-xl bg-ui-surface-subtle w-fit">
        <button
          type="button"
          onClick={() => setPanelMode("promotion")}
          className={cn(
            "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
            panelMode === "promotion"
              ? "bg-ui-surface text-ui-fg shadow-xs"
              : "text-ui-fg-muted hover:text-ui-fg"
          )}
        >
          <span>✨ Annual Promotion (Next Class)</span>
        </button>
        <button
          type="button"
          onClick={() => setPanelMode("graduation")}
          className={cn(
            "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5",
            panelMode === "graduation"
              ? "bg-status-success-bg text-status-success-fg shadow-xs"
              : "text-ui-fg-muted hover:text-ui-fg"
          )}
        >
          <GraduationCap className="h-3.5 w-3.5" />
          <span>🎓 Terminal Graduation (Class of {sourceSessionName.slice(0, 4) || "2026"})</span>
        </button>
      </div>

      {panelMode === "promotion" ? (
        <>
          {/* Missing Upcoming Session Warning */}
          {upcomingSessions.length === 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-status-warning-border bg-status-warning-bg p-3.5 text-xs text-status-warning-fg">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 text-status-warning-fg mt-0.5 shrink-0" />
                <div>
                  <p className="font-bold">Next Academic Session Required</p>
                  <p className="text-[11px] text-status-warning-fg font-medium">
                    Annual promotions require creating the upcoming academic session (e.g. next year&apos;s session).
                  </p>
                </div>
              </div>
              <Link
                href="/academic/sessions"
                className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg bg-status-warning-bg px-3 py-1.5 text-[11px] font-bold text-status-warning-fg shadow-sm hover:bg-status-warning-bg transition-colors shrink-0"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                <span>Create Next Session</span>
              </Link>
            </div>
          )}

          {/* Source & Destination Summary Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-ui-surface-subtle p-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted font-display">Source:</span>
              <strong className="font-bold text-ui-fg">{sourceClassName}</strong>
              <span className="text-ui-fg-muted">({sourceSessionName})</span>
            </div>
            <ArrowRight className="hidden sm:block h-3.5 w-3.5 text-ui-fg-muted shrink-0" />
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted font-display">Target:</span>
              <strong className={cn("font-bold", targetClassName ? "text-ui-accent-fg" : "text-ui-fg-muted")}>
                {targetClassName || "Select class below"}
              </strong>
              {targetSessionName && (
                <span className="text-ui-fg-muted">({targetSessionName})</span>
              )}
            </div>
          </div>

          {/* Quick Roster Selection Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <div className="flex items-center gap-2 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 text-status-success-fg shrink-0" />
              <span className="text-ui-fg-muted font-medium">
                <strong className="text-ui-fg font-bold">{selectedCount}</strong> student(s) selected from roster
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {onSelectUnpromotedOnly && (
                <button
                  type="button"
                  onClick={onSelectUnpromotedOnly}
                  disabled={!hasSource || isPromoting || unpromotedCount === 0}
                  className="rounded-lg border border-ui-border bg-[color:var(--melo-nav-selected)] px-2.5 py-1 text-[11px] font-bold text-ui-accent-fg hover:bg-[color:var(--melo-nav-selected)] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  Select Unpromoted ({unpromotedCount})
                </button>
              )}
              <button
                type="button"
                onClick={onSelectAllVisible}
                disabled={!hasSource || isPromoting}
                className="rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1 text-[11px] font-bold text-ui-fg hover:bg-ui-surface-subtle disabled:opacity-40 transition-colors cursor-pointer"
              >
                Select All ({totalRosterCount ?? 0})
              </button>
              <button
                type="button"
                onClick={onClearSelection}
                disabled={selectedCount === 0 || isPromoting}
                className="rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1 text-[11px] font-bold text-ui-fg-muted hover:bg-ui-surface-subtle disabled:opacity-40 transition-colors cursor-pointer"
              >
                Clear Selection
              </button>
            </div>
          </div>

          {/* Form Configuration Grid */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 pt-1">
            <label className="space-y-1 block">
              <span className="block text-[10px] font-bold uppercase tracking-[0.15em] text-ui-fg-muted font-display flex items-center gap-1">
                <Layers className="h-3 w-3" />
                Target Class *
              </span>
              <select
                value={targetClassId}
                onChange={(e) => onTargetClassChange(e.target.value)}
                className={fieldClassName}
                disabled={isPromoting}
              >
                <option value="">Select destination class...</option>
                {classes.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name} ({c.level})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="block text-[10px] font-bold uppercase tracking-[0.15em] text-ui-fg-muted font-display flex items-center gap-1">
                <Calendar className="h-3 w-3" />
                Upcoming Academic Session *
              </span>
              <select
                value={targetSessionId}
                onChange={(e) => onTargetSessionChange(e.target.value)}
                className={fieldClassName}
                disabled={isPromoting}
              >
                <option value="">Select upcoming session...</option>
                {upcomingSessions.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name} {s.isActive ? "(Active)" : ""}
                  </option>
                ))}
                {sourceSessionId && (
                  <option value={sourceSessionId} disabled>
                    {sourceSessionName} (Current Session — Promotion Not Allowed)
                  </option>
                )}
                {pastSessions.map((s) => (
                  <option key={s._id} value={s._id} disabled>
                    {s.name} (Previous Session — Backwards Promotion Blocked)
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block sm:col-span-2 lg:col-span-1">
              <span className="block text-[10px] font-bold uppercase tracking-[0.15em] text-ui-fg-muted font-display flex items-center gap-1">
                <BookOpen className="h-3 w-3" />
                Subject Registration for New Class
              </span>
              <select
                value={subjectMode}
                onChange={(e) =>
                  onSubjectModeChange(e.target.value as PromotionSubjectMode)
                }
                className={fieldClassName}
                disabled={isPromoting}
              >
                <option value="all_target_class_subjects">
                  Enroll in all subjects for new class (Standard)
                </option>
                <option value="matching_previous_subjects">
                  Keep continuing subjects only
                </option>
                <option value="none">
                  Do not register subjects now (Manual later)
                </option>
              </select>
            </label>
          </div>

          {/* Validation Warnings */}
          {isPastSession && (
            <div className="flex items-start gap-2.5 rounded-lg border border-status-error-border bg-status-error-bg p-3 text-xs font-bold text-status-error-fg shadow-sm animate-pulse">
              <AlertCircle className="h-4 w-4 text-status-error-fg shrink-0 mt-0.5" />
              <div>
                <p>Backwards Promotion Blocked</p>
                <p className="font-medium text-[11px] text-status-error-fg mt-0.5">
                  You cannot promote students into a previous academic session ({targetSessionName}). Annual promotions must advance forward to an upcoming academic session.
                </p>
              </div>
            </div>
          )}

          {isSameSession && (
            <div className="flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-bg p-2.5 text-xs font-bold text-status-error-fg">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Students cannot be promoted to a higher grade within the current session. Select an upcoming academic session.
              </span>
            </div>
          )}

          {isSameClass && (
            <div className="flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-bg p-2.5 text-xs font-bold text-status-error-fg">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Destination class cannot be the same as current source class.
              </span>
            </div>
          )}

          {/* Footer Action Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-ui-border">
            <div className="flex items-center gap-2 text-[11px] text-ui-fg-muted">
              <ShieldCheck className="h-4 w-4 text-ui-fg-muted shrink-0" />
              <span>Historical report cards and prior session invoices remain locked and protected.</span>
            </div>

            <button
              type="button"
              onClick={() => {
                onPromote();
                if (isMobileSheet) setIsExpanded(false);
              }}
              disabled={!canPromote}
              className="w-full sm:w-auto flex h-9 items-center justify-center gap-2 rounded-lg bg-ui-accent px-5 text-xs font-bold uppercase tracking-wider text-ui-accent-contrast shadow-sm hover:brightness-95 transition-all disabled:opacity-30 disabled:cursor-not-allowed shrink-0 cursor-pointer"
            >
              <span>{isPromoting ? "Promoting..." : `Promote ${selectedCount} Student${selectedCount === 1 ? "" : "s"}`}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      ) : (
        /* ── GRADUATION WORKFLOW FORM ── */
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="rounded-xl border border-status-success-border bg-status-success-bg p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-status-success-fg font-display flex items-center gap-1.5">
                  <GraduationCap className="h-4 w-4 text-status-success-fg" />
                  Terminal Cohort Graduation Flow
                </h4>
                <p className="text-[11px] text-status-success-fg font-medium mt-0.5">
                  Graduate students from <strong>{sourceClassName}</strong> ({sourceSessionName}).
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-status-success-bg border border-status-success-border px-2.5 py-0.5 text-[10px] font-bold text-status-success-fg">
                Class of {sourceSessionName.slice(0, 4) || "2026"}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 pt-1">
              <label className="space-y-1 block">
                <span className="block text-[10px] font-bold uppercase tracking-[0.15em] text-status-success-fg font-display">
                  Graduation Date *
                </span>
                <input
                  type="date"
                  value={graduationDate}
                  onChange={(e) => setGraduationDate(e.target.value)}
                  className={fieldClassName}
                  disabled={isPromoting}
                />
              </label>

              <label className="space-y-1 block">
                <span className="block text-[10px] font-bold uppercase tracking-[0.15em] text-status-success-fg font-display">
                  Certificate Ref (Optional)
                </span>
                <input
                  type="text"
                  placeholder="e.g. CERT/2026/042"
                  value={certificateNumber}
                  onChange={(e) => setCertificateNumber(e.target.value)}
                  className={fieldClassName}
                  disabled={isPromoting}
                />
              </label>

              <label className="space-y-1 block">
                <span className="block text-[10px] font-bold uppercase tracking-[0.15em] text-status-success-fg font-display">
                  Honors / Remarks (Optional)
                </span>
                <input
                  type="text"
                  placeholder="e.g. High Honors, WASSCE Completed"
                  value={honorsOrRemarks}
                  onChange={(e) => setHonorsOrRemarks(e.target.value)}
                  className={fieldClassName}
                  disabled={isPromoting}
                />
              </label>
            </div>
          </div>

          {/* Quick Roster Selection Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <div className="flex items-center gap-2 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 text-status-success-fg shrink-0" />
              <span className="text-ui-fg-muted font-medium">
                <strong className="text-ui-fg font-bold">{selectedCount}</strong> student(s) selected for graduation
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={onSelectAllVisible}
                disabled={!hasSource || isPromoting}
                className="rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1 text-[11px] font-bold text-ui-fg hover:bg-ui-surface-subtle disabled:opacity-40 transition-colors cursor-pointer"
              >
                Select All ({totalRosterCount ?? 0})
              </button>
              <button
                type="button"
                onClick={onClearSelection}
                disabled={selectedCount === 0 || isPromoting}
                className="rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1 text-[11px] font-bold text-ui-fg-muted hover:bg-ui-surface-subtle disabled:opacity-40 transition-colors cursor-pointer"
              >
                Clear Selection
              </button>
            </div>
          </div>

          {/* Graduation Footer Action */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-ui-border">
            <div className="flex items-center gap-2 text-[11px] text-ui-fg-muted">
              <ShieldCheck className="h-4 w-4 text-status-success-fg shrink-0" />
              <span>
                Graduated students remain in {sourceSessionName} with full exam records & unlock Attestation Letters.
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                handleGraduationSubmit();
                if (isMobileSheet) setIsExpanded(false);
              }}
              disabled={!canGraduate}
              className="w-full sm:w-auto flex h-9 items-center justify-center gap-2 rounded-lg bg-status-success-bg hover:bg-status-success-bg px-5 text-xs font-bold uppercase tracking-wider text-status-success-fg shadow-sm transition-all disabled:opacity-30 disabled:cursor-not-allowed shrink-0 cursor-pointer"
            >
              <GraduationCap className="h-4 w-4" />
              <span>{isPromoting ? "Graduating..." : `Graduate ${selectedCount} Student${selectedCount === 1 ? "" : "s"}`}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <section className="overflow-hidden rounded-xl border border-ui-border bg-ui-surface shadow-sm transition-all">
        {/* ── HEADER ACCORDION BAR ── */}
        <div
          onClick={() => setIsExpanded(!isExpanded)}
          className="flex cursor-pointer items-center justify-between gap-3 p-3.5 md:p-4 bg-ui-surface-subtle hover:bg-ui-surface-subtle transition-colors select-none"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[color:var(--melo-nav-selected)] text-ui-accent-fg shrink-0">
              <GraduationCap className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xs font-bold uppercase tracking-wider text-ui-fg font-display">
                  End-of-Session Promotion & Graduation Rollover
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-[color:var(--melo-nav-selected)] px-2 py-0.5 text-[9px] font-bold text-ui-accent-fg uppercase">
                  Term 3 Active
                </span>
                {totalRosterCount !== undefined && totalRosterCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-ui-surface-subtle border border-ui-border px-2 py-0.5 text-[9px] font-bold text-ui-fg">
                    {promotedCount} Promoted · {graduatedCount} Graduated
                  </span>
                )}
                {selectedCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-status-success-bg border border-status-success-border px-2 py-0.5 text-[9px] font-bold text-status-success-fg">
                    {selectedCount} student(s) selected
                  </span>
                )}
              </div>
              <p className="text-[11px] font-medium text-ui-fg-muted truncate mt-0.5">
                Batch promote students to next grade or graduate final-year cohorts.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label={isExpanded ? "Collapse panel" : "Expand panel"}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-ui-border bg-ui-surface text-ui-fg-muted hover:bg-ui-surface-subtle transition-colors shrink-0 cursor-pointer"
          >
            <ChevronDown
              className={cn(
                "h-4 w-4 transition-transform duration-200",
                isExpanded && "rotate-180"
              )}
            />
          </button>
        </div>

        {/* ── DESKTOP EXPANDABLE BODY (>= lg) ── */}
        {isExpanded && (
          <div className="hidden lg:block border-t border-ui-border p-5 space-y-4 animate-in fade-in slide-in-from-top-1">
            {renderPanelForm(false)}
          </div>
        )}
      </section>

      {/* ── MOBILE SLIDE-UP BOTTOM SHEET (< lg) ── */}
      {isExpanded && (
        <div className="fixed inset-0 z-50 flex items-end justify-center lg:hidden">
          <div
            className="fixed inset-0 bg-[color:var(--melo-scrim)] backdrop-blur-sm animate-overlay-fade-in"
            onClick={() => setIsExpanded(false)}
          />

          <div className="relative z-10 w-full max-h-[85vh] overflow-y-auto rounded-t-3xl border-t border-ui-border bg-ui-surface p-5 shadow-2xl space-y-4 animate-sheet-slide-up">
            <div className="flex justify-center -mt-1 pb-1">
              <div className="h-1.5 w-12 rounded-full bg-ui-surface-subtle" />
            </div>

            <div className="flex items-center justify-between border-b border-ui-border pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[color:var(--melo-nav-selected)] text-ui-accent-fg shadow-sm">
                  <GraduationCap className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ui-fg font-display">
                    Promotion & Graduation
                  </h3>
                  <p className="text-[10px] text-ui-fg-muted font-medium">Session Rollover Configuration</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-ui-surface-subtle text-ui-fg-muted hover:bg-ui-surface-subtle transition-colors"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {renderPanelForm(true)}
          </div>
        </div>
      )}
    </>
  );
}

const fieldClassName =
  "h-9 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-xs font-bold text-ui-fg outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/10 disabled:opacity-40 shadow-sm";

