"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useActiveBranch } from "@/useActiveBranch";
import { useDirtyForm } from "@school/shared/drafts";
import { createPortal } from "react-dom";
import { useMutation } from "convex/react";
import {
  CalendarDays,
  X,
} from "lucide-react";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { humanNameFinal, humanNameTyping } from "@/human-name";
import { suggestTermDateRange } from "@school/shared";

type ReportCardCalculationMode = "standalone" | "cumulative_annual";

interface ExistingTermSummary {
  name: string;
  startDate: number;
  endDate: number;
  nextTermBegins?: number;
}

interface TermCreationModalProps {
  isOpen: boolean;
  sessionId: string | null;
  sessionName: string;
  sessionStartDate?: number;
  sessionEndDate?: number;
  existingTermCount: number;
  existingTerms?: ExistingTermSummary[];
  onClose: () => void;
}

const TERM_PRESETS: Array<{
  name: string;
  defaultMode: ReportCardCalculationMode;
}> = [
  { name: "First Term", defaultMode: "standalone" },
  { name: "Second Term", defaultMode: "standalone" },
  { name: "Third Term", defaultMode: "cumulative_annual" },
];

function formatInputDate(timestamp: number) {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDaysUtc(timestamp: number, days: number) {
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days, 12, 0, 0);
}

interface DateRange {
  start: number;
  end: number;
}

function computeAvailableGaps(
  sessionStartDate: number | undefined,
  sessionEndDate: number | undefined,
  existingTerms: ExistingTermSummary[]
): DateRange[] | null {
  if (sessionStartDate === undefined || sessionEndDate === undefined) return null;
  const sorted = [...existingTerms].sort((a, b) =>
    formatInputDate(a.startDate).localeCompare(formatInputDate(b.startDate))
  );
  const gaps: DateRange[] = [];
  let cursor = sessionStartDate;
  for (const term of sorted) {
    const dayBeforeTerm = addDaysUtc(term.startDate, -1);
    const gapEnd = Math.min(dayBeforeTerm, sessionEndDate);
    if (formatInputDate(cursor) < formatInputDate(gapEnd)) {
      gaps.push({ start: cursor, end: gapEnd });
    }
    const dayAfterTerm = addDaysUtc(term.endDate, 1);
    if (formatInputDate(dayAfterTerm) > formatInputDate(cursor)) {
      cursor = dayAfterTerm;
    }
  }
  if (formatInputDate(cursor) < formatInputDate(sessionEndDate)) {
    gaps.push({ start: cursor, end: sessionEndDate });
  }
  return gaps;
}

const EMPTY_TERMS: ExistingTermSummary[] = [];

export function TermCreationModal({
  isOpen,
  sessionId,
  sessionName,
  sessionStartDate,
  sessionEndDate,
  existingTermCount,
  existingTerms = EMPTY_TERMS,
  onClose,
}: TermCreationModalProps) {
  const [mounted, setMounted] = useState(false);
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isAnimating, setIsAnimating] = useState(false);
  const prevOverflowRef = useRef("");

  const { activeBranchId: schoolId } = useActiveBranch();
  const createTerm = useMutation("functions/academic/academicSetup:createTerm" as never);

  const [termName, setTermName] = useState("First Term");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [activateTerm, setActivateTerm] = useState(false);
  const [resultCalculationMode, setResultCalculationMode] =
    useState<ReportCardCalculationMode>("standalone");
  const [isSaving, setIsSaving] = useState(false);
  const [initial, setInitial] = useState({ termName, startDate, endDate, activateTerm, resultCalculationMode });
  const requestDeparture = useDirtyForm({
    name: "Term setup (not saved as a draft)",
    isDirty: isOpen && (isSaving || JSON.stringify({ termName, startDate, endDate, activateTerm, resultCalculationMode }) !== JSON.stringify(initial)),
    discard: () => {
      if (isSaving) throw new Error("Wait for creation to finish before leaving.");
      setTermName(initial.termName);
      setStartDate(initial.startDate);
      setEndDate(initial.endDate);
      setActivateTerm(initial.activateTerm);
      setResultCalculationMode(initial.resultCalculationMode);
    },
  });
  const requestClose = useCallback(async () => {
    if (await requestDeparture({ kind: "close" })) onClose();
  }, [requestDeparture, onClose]);


  useEffect(() => {
    setMounted(true);
  }, []);

  const previousTerm = useMemo(() => {
    if (existingTerms.length === 0) return null;
    return [...existingTerms].sort((a, b) => a.endDate - b.endDate)[existingTerms.length - 1];
  }, [existingTerms]);

  const existingTermNames = useMemo(
    () => new Set(existingTerms.map((term) => term.name.trim().toLowerCase())),
    [existingTerms]
  );

  const availableGaps = useMemo(
    () => computeAvailableGaps(sessionStartDate, sessionEndDate, existingTerms),
    [sessionStartDate, sessionEndDate, existingTerms]
  );

  const minAllowedStartDate = useMemo(() => {
    if (availableGaps && availableGaps.length > 0) return availableGaps[0].start;
    return sessionStartDate;
  }, [availableGaps, sessionStartDate]);

  const maxAllowedEndDate = useMemo(() => {
    if (availableGaps && availableGaps.length > 0) return availableGaps[availableGaps.length - 1].end;
    return sessionEndDate;
  }, [availableGaps, sessionEndDate]);

  const hasNoAvailableDateRange = useMemo(
    () => availableGaps !== null && availableGaps.length === 0,
    [availableGaps]
  );

  const prefilledNextTermStart = useMemo(() => {
    const nextBegins = previousTerm?.nextTermBegins;
    if (!previousTerm || nextBegins === undefined) return null;
    const nextBeginsStr = formatInputDate(nextBegins);
    if (nextBeginsStr <= formatInputDate(previousTerm.endDate)) return null;
    if (availableGaps !== null) {
      const fitsGap = availableGaps.some(
        (gap) =>
          nextBeginsStr >= formatInputDate(gap.start) &&
          nextBeginsStr < formatInputDate(gap.end)
      );
      if (!fitsGap) return null;
    } else {
      if (sessionStartDate !== undefined && nextBeginsStr < formatInputDate(sessionStartDate)) return null;
      if (sessionEndDate !== undefined && nextBeginsStr >= formatInputDate(sessionEndDate)) return null;
    }
    return nextBegins;
  }, [availableGaps, previousTerm, sessionStartDate, sessionEndDate]);

  const buildSuggestedDates = useCallback(
    (presetIndex: number, usePrefilledStart: boolean) => {
      if (!sessionStartDate || !sessionEndDate) return null;
      const gaps = availableGaps ?? [{ start: sessionStartDate, end: sessionEndDate }];
      if (gaps.length === 0) return null;

      const suggested = suggestTermDateRange(sessionStartDate, sessionEndDate, presetIndex);
      const durationMs = Math.max(24 * 60 * 60 * 1000, suggested.endDate - suggested.startDate);

      if (usePrefilledStart && prefilledNextTermStart !== null) {
        const prefilledStr = formatInputDate(prefilledNextTermStart);
        const targetGap = gaps.find(
          (gap) =>
            prefilledStr >= formatInputDate(gap.start) &&
            prefilledStr < formatInputDate(gap.end)
        );
        if (targetGap) {
          const chosenStart = prefilledNextTermStart;
          const rawEnd =
            formatInputDate(suggested.endDate) > formatInputDate(chosenStart)
              ? suggested.endDate
              : chosenStart + durationMs;
          const chosenEnd = Math.min(
            targetGap.end,
            Math.max(rawEnd, addDaysUtc(chosenStart, 1))
          );
          return {
            start: formatInputDate(chosenStart),
            end: formatInputDate(chosenEnd),
          };
        }
      }

      const suggestedStartStr = formatInputDate(suggested.startDate);
      const suggestedEndStr = formatInputDate(suggested.endDate);
      const targetGap =
        gaps.find(
          (gap) =>
            formatInputDate(gap.start) <= suggestedEndStr &&
            formatInputDate(gap.end) > suggestedStartStr
        ) ??
        gaps.find((gap) => formatInputDate(gap.start) >= suggestedStartStr) ??
        gaps[gaps.length - 1];

      const chosenStart =
        suggestedStartStr >= formatInputDate(targetGap.start) &&
        suggestedStartStr < formatInputDate(targetGap.end)
          ? suggested.startDate
          : targetGap.start;
      const rawEnd =
        formatInputDate(suggested.endDate) > formatInputDate(chosenStart)
          ? suggested.endDate
          : chosenStart + durationMs;
      const chosenEnd = Math.min(
        targetGap.end,
        Math.max(rawEnd, addDaysUtc(chosenStart, 1))
      );
      return {
        start: formatInputDate(chosenStart),
        end: formatInputDate(chosenEnd),
      };
    },
    [availableGaps, prefilledNextTermStart, sessionEndDate, sessionStartDate]
  );

  const previousTermPresetIdx = useMemo(() => {
    if (!previousTerm) return -1;
    const normalizedPrev = previousTerm.name.trim().toLowerCase();
    return TERM_PRESETS.findIndex((preset) => preset.name.toLowerCase() === normalizedPrev);
  }, [previousTerm]);

  const shouldUsePrefilledNextStart = useCallback(
    (presetIndex: number) =>
      prefilledNextTermStart !== null &&
      (previousTermPresetIdx < 0 || presetIndex === previousTermPresetIdx + 1),
    [prefilledNextTermStart, previousTermPresetIdx]
  );

  useEffect(() => {
    if (isOpen && sessionStartDate && sessionEndDate) {
      const firstAvailableIdx = TERM_PRESETS.findIndex(
        (preset) => !existingTermNames.has(preset.name.toLowerCase())
      );
      const preset = firstAvailableIdx >= 0 ? TERM_PRESETS[firstAvailableIdx] : null;
      const defaultName = preset?.name ?? "";
      const defaultMode: ReportCardCalculationMode = preset?.defaultMode ?? "standalone";
      const targetPresetIdx = firstAvailableIdx >= 0 ? firstAvailableIdx : 2;
      const suggested = hasNoAvailableDateRange
        ? null
        : buildSuggestedDates(targetPresetIdx, shouldUsePrefilledNextStart(targetPresetIdx));
      const nextStart = suggested?.start ?? "";
      const nextEnd = suggested?.end ?? "";
      setTermName(defaultName);
      setResultCalculationMode(defaultMode);
      setStartDate(nextStart);
      setEndDate(nextEnd);
      setActivateTerm(existingTermCount === 0);
      setInitial({
        termName: defaultName,
        startDate: nextStart,
        endDate: nextEnd,
        activateTerm: existingTermCount === 0,
        resultCalculationMode: defaultMode,
      });
    }
  }, [isOpen, sessionStartDate, sessionEndDate, existingTermCount, existingTermNames, buildSuggestedDates, hasNoAvailableDateRange, shouldUsePrefilledNextStart]);

  useEffect(() => {
    if (isOpen) {
      prevOverflowRef.current = document.body.style.overflow;
      setShouldRender(true);
      const timer = setTimeout(() => setIsAnimating(true), 20);
      document.body.style.overflow = "hidden";
      return () => {
        clearTimeout(timer);
        document.body.style.overflow = prevOverflowRef.current;
      };
    } else {
      setIsAnimating(false);
      const timer = setTimeout(() => {
        setShouldRender(false);
        document.body.style.overflow = prevOverflowRef.current;
      }, 400);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!shouldRender) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void requestClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [requestClose, shouldRender]);

  if (!shouldRender || !mounted) return null;

  const parseLocalDate = (value: string) => {
    const [year, month, day] = value.split("-").map(Number);
    if (!year || !month || !day) return Number.NaN;
    return Date.UTC(year, month - 1, day, 12, 0, 0);
  };

  const handleSelectPreset = (
    presetName: string,
    defaultMode: ReportCardCalculationMode,
    presetIndex: number
  ) => {
    setTermName(presetName);
    setResultCalculationMode(defaultMode);
    const suggested = buildSuggestedDates(presetIndex, shouldUsePrefilledNextStart(presetIndex));
    if (suggested) {
      setStartDate(suggested.start);
      setEndDate(suggested.end);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || hasNoAvailableDateRange) return;
    const normalizedName = humanNameFinal(termName);
    if (!sessionId || !normalizedName || !startDate || !endDate) return;

    const startTimestamp = parseLocalDate(startDate);
    const endTimestamp = parseLocalDate(endDate);
    if (Number.isNaN(startTimestamp) || Number.isNaN(endTimestamp)) {
      appToast.error("Invalid dates", { description: "Please enter valid start and end dates." });
      return;
    }

    if (endTimestamp <= startTimestamp) {
      appToast.error("Invalid date range", { description: "End date must be after start date." });
      return;
    }

    const overlappingTerm = existingTerms.find(
      (term) =>
        startDate <= formatInputDate(term.endDate) &&
        endDate >= formatInputDate(term.startDate)
    );
    if (overlappingTerm) {
      appToast.error("Overlapping term dates", {
        description: `Dates overlap with ${overlappingTerm.name} (${formatInputDate(overlappingTerm.startDate)} to ${formatInputDate(overlappingTerm.endDate)}).`,
      });
      return;
    }

    setIsSaving(true);
    try {
      if (!schoolId) return;
      await createTerm({
        schoolId,
        sessionId,
        name: normalizedName,
        startDate: startTimestamp,
        endDate: endTimestamp,
        isActive: activateTerm,
        resultCalculationMode,
      } as never);
      appToast.success("Term created successfully", {
        description: `${normalizedName} added to ${sessionName}.`,
      });
      onClose();
    } catch (err) {
      appToast.error("Term creation failed", {
        description: getUserFacingErrorMessage(err, "Failed to create academic term"),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className={`fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4 transition-all duration-400 ease-out ${
        isAnimating ? "opacity-100" : "opacity-0 pointer-events-none"
      }`}
    >
      {/* Overlay Backdrop */}
      <div
        className={`absolute inset-0 bg-[color:var(--melo-scrim)] backdrop-blur-xs transition-opacity duration-400 ease-out ${
          isAnimating ? "opacity-100" : "opacity-0"
        }`}
        onClick={() => void requestClose()}
      />

      {/* Sheet / Modal Container */}
      <div
        className={`relative flex w-full flex-col bg-ui-surface shadow-2xl ring-1 ring-ui-accent-fg transition-all duration-400 ease-[cubic-bezier(0.16,1,0.3,1)]
          rounded-t-[2.5rem] sm:rounded-2xl sm:max-w-lg max-h-[92vh] sm:max-h-[85vh] overflow-hidden
          ${isAnimating ? "translate-y-0" : "translate-y-full sm:translate-y-8 sm:scale-95"}
        `}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Swipe Grab Handle */}
        <div className="flex justify-center py-3.5 sm:hidden">
          <div className="h-1.5 w-12 rounded-full bg-ui-surface-subtle" />
        </div>

        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 pb-3 pt-1 sm:pt-6 border-b border-ui-border">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-ui-surface-subtle text-ui-fg border border-ui-border shrink-0">
              <CalendarDays className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-[family-name:var(--melo-font-ui)] text-sm font-bold text-ui-fg">
                Add Academic Term
              </h3>
              <p className="text-[11px] sm:text-xs text-ui-fg-muted">
                Creating term for <span className="font-semibold text-ui-fg">{sessionName}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void requestClose()}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-ui-border text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div className="overflow-y-auto px-6 py-4 space-y-4 sm:space-y-5 custom-scrollbar pb-8 sm:pb-6">
          {/* Quick Term Presets */}
          <div className="space-y-1.5">
            <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
              Quick Term Presets
            </label>
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {TERM_PRESETS.map((p, idx) => {
                const alreadyExists = existingTermNames.has(p.name.toLowerCase());
                return (
                  <button
                    key={p.name}
                    type="button"
                    disabled={alreadyExists}
                    title={alreadyExists ? `${p.name} already exists in this session` : undefined}
                    onClick={() => handleSelectPreset(p.name, p.defaultMode, idx)}
                    className={`py-2 px-1.5 sm:px-3 rounded-xl border text-[11px] sm:text-xs font-bold transition text-center truncate ${
                      alreadyExists
                        ? "border-ui-border bg-ui-surface-subtle text-ui-fg-muted cursor-not-allowed line-through"
                        : termName === p.name
                          ? "border-ui-accent-fg bg-brand-primary text-ui-accent-contrast shadow-xs cursor-pointer"
                          : "border-ui-border bg-ui-surface-subtle text-ui-fg-muted hover:border-ui-border hover:bg-ui-surface cursor-pointer"
                    }`}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-4">
            <div className="space-y-1.5">
              <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
                Term Name
              </label>
              <input
                type="text"
                required
                value={termName}
                onChange={(e) => setTermName(humanNameTyping(e.target.value))}
                onBlur={(e) => setTermName(humanNameFinal(e.target.value))}
                placeholder="e.g., First Term"
                className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2.5 text-xs font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              <div className="space-y-1.5">
                <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
                  Term Start Date
                </label>
                <input
                  type="date"
                  required
                  disabled={hasNoAvailableDateRange}
                  value={startDate}
                  min={minAllowedStartDate ? formatInputDate(minAllowedStartDate) : undefined}
                  max={maxAllowedEndDate ? formatInputDate(maxAllowedEndDate) : undefined}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2 text-xs font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface disabled:opacity-50"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
                  Term End Date
                </label>
                <input
                  type="date"
                  required
                  disabled={hasNoAvailableDateRange}
                  value={endDate}
                  min={startDate || (minAllowedStartDate ? formatInputDate(minAllowedStartDate) : undefined)}
                  max={maxAllowedEndDate ? formatInputDate(maxAllowedEndDate) : undefined}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2 text-xs font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface disabled:opacity-50"
                />
              </div>
            </div>
            {hasNoAvailableDateRange ? (
              <p role="alert" className="text-[11px] font-semibold text-status-error-fg pl-0.5">
                No non-overlapping dates remain in this session. Extend the session dates before adding another term.
              </p>
            ) : previousTerm && prefilledNextTermStart !== null && startDate === formatInputDate(prefilledNextTermStart) ? (
              <p className="text-[11px] font-medium text-ui-fg-muted pl-0.5">
                Start date prefilled from {previousTerm.name}&apos;s &quot;Next term begins&quot; date.
              </p>
            ) : existingTerms.length > 0 ? (
              <p className="text-[11px] font-medium text-ui-fg-muted pl-0.5">
                Dates cannot overlap existing terms in this session.
              </p>
            ) : null}

            <div className="space-y-1.5">
              <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
                Report Card Calculation Mode
              </label>
              <select
                value={resultCalculationMode}
                onChange={(e) =>
                  setResultCalculationMode(e.target.value as ReportCardCalculationMode)
                }
                className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2 text-xs font-semibold text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface cursor-pointer"
              >
                <option value="standalone">Standalone Term (Default for Term 1 & Term 2)</option>
                <option value="cumulative_annual">
                  Cumulative Annual Report (Combines all terms for final promotion)
                </option>
              </select>
            </div>

            <label className="flex items-center gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg cursor-pointer">
              <input
                type="checkbox"
                checked={activateTerm}
                onChange={(e) => setActivateTerm(e.target.checked)}
                className="h-4 w-4 rounded-md border-ui-border text-ui-fg focus:ring-ui-accent-fg"
              />
              <span className="font-semibold text-ui-fg">
                Set as the active term immediately
              </span>
            </label>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 sm:gap-2.5 pt-3 border-t border-ui-border">
              <button
                type="button"
                onClick={() => void requestClose()}
                className="w-full sm:w-auto rounded-xl border border-ui-border bg-ui-surface px-4 py-2.5 sm:py-2 text-xs font-bold text-ui-fg-muted hover:bg-ui-surface-subtle transition cursor-pointer text-center"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving || hasNoAvailableDateRange}
                className="w-full sm:w-auto rounded-xl bg-brand-primary px-5 py-2.5 sm:py-2 text-xs font-bold text-ui-accent-contrast shadow-xs hover:opacity-90 transition cursor-pointer disabled:opacity-50 text-center"
              >
                {isSaving ? "Adding..." : "Add Term"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}
