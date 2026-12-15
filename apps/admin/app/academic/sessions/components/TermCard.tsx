"use client";

import { useEffect, useState } from "react";
import { useActiveBranch } from "@/useActiveBranch";
import { useMutation } from "convex/react";
import {
  CalendarDays,
  Pencil,
  Save,
  X,
} from "lucide-react";
import { getUserFacingErrorMessage } from "@school/shared";
import { useDepartureGuard, useDirtyForm } from "@school/shared/drafts";
import { appToast } from "@school/shared/toast";
import { ConfirmationModal } from "./ConfirmationModal";

export type TermRecord = {
  _id: string;
  sessionId: string;
  name: string;
  startDate: number;
  endDate: number;
  nextTermBegins?: number;
  isActive: boolean;
  reportCardCalculationMode: "standalone" | "cumulative_annual";
  updatedAt?: number;
};

interface TermCardProps {
  term: TermRecord;
  sessionName: string;
}

function formatDateInput(timestamp: number) {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateRange(start: number, end: number) {
  const s = new Date(start);
  const e = new Date(end);
  const startStr = s.toLocaleDateString("en-GB", { month: "short", day: "numeric", year: "numeric" });
  const endStr = e.toLocaleDateString("en-GB", { month: "short", day: "numeric", year: "numeric" });
  return `${startStr} – ${endStr}`;
}

function parseDateInputToTimestamp(dateStr: string) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return Date.UTC(year, month - 1, day, 12, 0, 0);
}

export function TermCard({ term, sessionName }: TermCardProps) {
  const { requestDeparture } = useDepartureGuard();
  const { activeBranchId: schoolId } = useActiveBranch();
  const activateTerm = useMutation("functions/academic/academicSetup:activateTerm" as never);
  const updateTermDates = useMutation("functions/academic/academicSetup:updateTermDates" as never);
  const updateCalculationMode = useMutation("functions/academic/academicSetup:updateTermCalculationMode" as never);

  const [isActivating, setIsActivating] = useState(false);
  const [isEditingDates, setIsEditingDates] = useState(false);
  const [startDate, setStartDate] = useState(formatDateInput(term.startDate));
  const [endDate, setEndDate] = useState(formatDateInput(term.endDate));
  const [isSavingDates, setIsSavingDates] = useState(false);

  useEffect(() => {
    if (isEditingDates) return;
    setStartDate(formatDateInput(term.startDate));
    setEndDate(formatDateInput(term.endDate));
  }, [isEditingDates, term.startDate, term.endDate]);

  // Modern In-App Confirmation Modals
  const [isActivateConfirmOpen, setIsActivateConfirmOpen] = useState(false);
  const [isSaveDatesConfirmOpen, setIsSaveDatesConfirmOpen] = useState(false);

  // Visual Halo Animation on Activation
  const [justActivated, setJustActivated] = useState(false);

  const handleModeChange = async (mode: "standalone" | "cumulative_annual") => {
    try {
      if (!schoolId) return;
      await updateCalculationMode({
        schoolId,
        termId: term._id,
        resultCalculationMode: mode,
      } as never);

      appToast.success("Calculation Mode Updated", {
        description: `${term.name} is now set to ${
          mode === "standalone" ? "Single-Term Results" : "Cumulative Annual Results"
        }.`,
      });
    } catch (error) {
      appToast.error("Failed to update calculation mode", {
        description: getUserFacingErrorMessage(error, "Could not update mode"),
      });
    }
  };

  const handleConfirmActivate = async () => {
    setIsActivating(true);
    try {
      if (!schoolId) return;
      await activateTerm({ schoolId, termId: term._id } as never);
      setJustActivated(true);
      setTimeout(() => setJustActivated(false), 2400);

      appToast.success("Active Term Swapped", {
        description: `${term.name} is now the active term for ${sessionName}.`,
      });
    } catch (error) {
      appToast.error("Term activation failed", {
        description: getUserFacingErrorMessage(error, "Unable to activate term"),
      });
    } finally {
      setIsActivating(false);
    }
  };

  const handleRequestSaveDates = () => {
    if (!startDate || !endDate) {
      appToast.error("Validation Error", {
        description: "Please specify both start and end dates.",
      });
      return;
    }

    const startTs = parseDateInputToTimestamp(startDate);
    const endTs = parseDateInputToTimestamp(endDate);

    if (startTs >= endTs) {
      appToast.error("Validation Error", {
        description: "Term end date must be after the start date.",
      });
      return;
    }

    setIsSaveDatesConfirmOpen(true);
  };

  const saveDates = async () => {
    const startTs = parseDateInputToTimestamp(startDate);
    const endTs = parseDateInputToTimestamp(endDate);
    if (Number.isNaN(startTs) || Number.isNaN(endTs) || startTs >= endTs) {
      throw new Error("Term end date must be after a valid start date.");
    }
    setIsSavingDates(true);
    try {
      if (!schoolId) return;
      await updateTermDates({
        schoolId,
        termId: term._id,
        startDate: startTs,
        endDate: endTs,
        expectedUpdatedAt: term.updatedAt,
      } as never);
      setIsEditingDates(false);
    } finally {
      setIsSavingDates(false);
    }
  };

  const handleConfirmSaveDates = async () => {
    try {
      await saveDates();
      appToast.success("Term dates updated", {
        description: "The date modification was recorded in the audit trail.",
      });
    } catch (error) {
      appToast.error("Date update failed", {
        description: getUserFacingErrorMessage(error, "Unable to update term dates"),
      });
    }
  };

  const cancelDateEditing = () => {
    setStartDate(formatDateInput(term.startDate));
    setEndDate(formatDateInput(term.endDate));
    setIsEditingDates(false);
  };

  const toggleDateEditing = async () => {
    if (!isEditingDates) {
      setIsEditingDates(true);
      return;
    }
    if (await requestDeparture({ kind: "close" })) setIsEditingDates(false);
  };

  const datesDirty = isEditingDates && (
    startDate !== formatDateInput(term.startDate) ||
    endDate !== formatDateInput(term.endDate)
  );
  useDirtyForm({
    name: `Term dates for ${term.name}`,
    isDirty: datesDirty,
    save: saveDates,
    discard: () => {
      if (isSavingDates) throw new Error("Wait for the term date save to finish before discarding.");
      cancelDateEditing();
    },
  });

  return (
    <>
      <div
        role="region"
        aria-label={`Academic term ${term.name}`}
        className={`relative flex flex-col justify-between p-4 sm:p-5 transition-all duration-300 ${
          justActivated
            ? "bg-status-success-bg border-l-4 lg:border-l-0 lg:border-t-4 border-status-success-border"
            : term.isActive
              ? "bg-status-success-bg border-l-4 lg:border-l-0 lg:border-t-4 border-status-success-border"
              : "hover:bg-ui-surface-subtle"
        }`}
      >
        <div className="space-y-2.5">
          {/* Header Row: Term Name + Status / Action */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h4 className="font-[family-name:var(--melo-font-ui)] text-sm font-bold text-ui-fg truncate">
                {term.name}
              </h4>
              {term.isActive && (
                <span className="flex items-center gap-1 rounded-full bg-status-success-bg text-status-success-fg px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider shrink-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-status-success-border animate-pulse" />
                  Active
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!term.isActive && (
                <button
                  type="button"
                  onClick={() => setIsActivateConfirmOpen(true)}
                  disabled={isActivating}
                  className="rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ui-fg hover:bg-ui-accent hover:text-ui-accent-contrast transition-all cursor-pointer disabled:opacity-50 active:scale-95"
                >
                  Make Active
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleDateEditing()}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition cursor-pointer shrink-0"
                title="Edit term dates"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Date Range Display or Inline Editor */}
          {!isEditingDates ? (
            <div className="flex items-center gap-2 text-xs text-ui-fg-muted">
              <CalendarDays className="h-3.5 w-3.5 text-ui-fg-muted shrink-0" />
              <span className="font-medium">
                {formatDateRange(term.startDate, term.endDate)}
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-3 space-y-2 animate-in fade-in duration-150">
              <p className="text-[9px] font-bold uppercase tracking-wider text-status-warning-fg">
                Modify Calendar Dates
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[9px] font-bold text-ui-fg-muted uppercase tracking-widest block mb-0.5">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    disabled={isSavingDates}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full h-8 rounded-lg border border-ui-border bg-ui-surface px-2 py-1 text-xs text-ui-fg outline-none focus:border-ui-accent-fg"
                  />
                </div>
                <div>
                  <label className="text-[9px] font-bold text-ui-fg-muted uppercase tracking-widest block mb-0.5">
                    End Date
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    min={startDate}
                    disabled={isSavingDates}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full h-8 rounded-lg border border-ui-border bg-ui-surface px-2 py-1 text-xs text-ui-fg outline-none focus:border-ui-accent-fg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={cancelDateEditing}
                  disabled={isSavingDates}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold text-ui-fg-muted hover:bg-ui-surface-subtle transition cursor-pointer"
                >
                  <X className="h-3 w-3" /> Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRequestSaveDates}
                  disabled={isSavingDates}
                  className="flex items-center gap-1 rounded-lg bg-brand-primary px-3 py-1 text-[10px] font-bold text-ui-accent-contrast hover:opacity-90 transition cursor-pointer disabled:opacity-50 shadow-xs"
                >
                  <Save className="h-3 w-3" /> Save
                </button>
              </div>
            </div>
          )}

          {/* Report Card Calculation Mode */}
          <div className="pt-1">
            <select
              value={term.reportCardCalculationMode}
              onChange={(e) =>
                void handleModeChange(
                  e.target.value as "standalone" | "cumulative_annual"
                )
              }
              className="w-full rounded-lg border border-ui-border bg-ui-surface-subtle px-2.5 py-1.5 text-[11px] font-medium text-ui-fg outline-none transition hover:bg-ui-surface focus:border-ui-accent-fg cursor-pointer"
            >
              <option value="standalone">Single-Term Results (1st / 2nd Term)</option>
              <option value="cumulative_annual">Cumulative Annual Results (Final Term)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Confirmation Modal for Term Activation */}
      <ConfirmationModal
        isOpen={isActivateConfirmOpen}
        onClose={() => setIsActivateConfirmOpen(false)}
        onConfirm={() => {
          setIsActivateConfirmOpen(false);
          void handleConfirmActivate();
        }}
        title={`Activate ${term.name}?`}
        description={`Set ${term.name} as the school's primary active term for ${sessionName}.\n\nAll continuous assessments, attendance recording, and report cards will sync to this term.`}
        confirmLabel="Activate Term"
        confirmVariant="emerald"
      />

      {/* Confirmation Modal for Date Modifications */}
      <ConfirmationModal
        isOpen={isSaveDatesConfirmOpen}
        onClose={() => setIsSaveDatesConfirmOpen(false)}
        onConfirm={() => {
          setIsSaveDatesConfirmOpen(false);
          void handleConfirmSaveDates();
        }}
        title="Confirm Date Modification"
        description={`Changing term dates modifies the institutional calendar for ${term.name}.\n\nThis change will be permanently logged in the Academic Timeline Audit Trail.`}
        confirmLabel="Save & Log Modification"
        confirmVariant="warning"
      />
    </>
  );
}
