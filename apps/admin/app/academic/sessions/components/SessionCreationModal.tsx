"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDirtyForm, type DraftPayload } from "@school/shared/drafts";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { PersistentFormDraftControls } from "@/components/drafts/PersistentFormDraftControls";
import { useDraftConnection } from "@/useDraftConnection";
import { usePersistentFormDraft } from "@/usePersistentFormDraft";
import { createPortal } from "react-dom";
import { useMutation } from "convex/react";
import {
  CalendarCheck,
  X,
} from "lucide-react";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { humanNameFinal, humanNameTyping } from "@/human-name";

interface SessionCreationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSessionCreated?: (sessionId: string) => void;
}

export function SessionCreationModal({
  isOpen,
  onClose,
  onSessionCreated,
}: SessionCreationModalProps) {
  const [mounted, setMounted] = useState(false);
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isAnimating, setIsAnimating] = useState(false);
  const prevOverflowRef = useRef("");

  const createSession = useMutation("functions/academic/academicSetup:createSession" as never);

  const currentYear = new Date().getFullYear();
  const defaultSessionName = `${currentYear}/${currentYear + 1}`;

  const [sessionName, setSessionName] = useState(defaultSessionName);
  const [startDate, setStartDate] = useState(`${currentYear}-09-08`);
  const [endDate, setEndDate] = useState(`${currentYear + 1}-07-24`);
  const [activateSession, setActivateSession] = useState(true);
  const [autoGenerateTerms, setAutoGenerateTerms] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [draftInstanceKey, setDraftInstanceKey] = useState(0);
  const [initial, setInitial] = useState({ sessionName, startDate, endDate, activateSession, autoGenerateTerms });
  const sessionDraftData = useMemo<DraftPayload<"academic_setup">>(() => ({
    name: sessionName,
    startDate,
    endDate,
    isActive: activateSession,
    autoGenerateTerms,
  }), [activateSession, autoGenerateTerms, endDate, sessionName, startDate]);
  const sessionDirty = JSON.stringify(sessionDraftData) !== JSON.stringify({
    name: initial.sessionName,
    startDate: initial.startDate,
    endDate: initial.endDate,
    isActive: initial.activateSession,
    autoGenerateTerms: initial.autoGenerateTerms,
  });
  const { session, workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const draftConnection = useDraftConnection();
  const persistentDraft = usePersistentFormDraft({
    formKey: "academic_setup",
    schoolId,
    accountId: session?.user.id,
    connection: draftConnection,
    currentData: sessionDraftData,
    isDirty: isOpen && sessionDirty,
    instanceKey: draftInstanceKey,
    onRestore: (payload) => {
      setSessionName(payload.name);
      setStartDate(payload.startDate);
      setEndDate(payload.endDate);
      setActivateSession(payload.isActive);
      setAutoGenerateTerms(payload.autoGenerateTerms);
    },
  });
  const resetForm = useCallback(() => {
    setSessionName(initial.sessionName);
    setStartDate(initial.startDate);
    setEndDate(initial.endDate);
    setActivateSession(initial.activateSession);
    setAutoGenerateTerms(initial.autoGenerateTerms);
  }, [initial]);
  const requestDeparture = useDirtyForm({
    name: "Academic session setup",
    isDirty: isOpen && (isSaving || sessionDirty),
    save: persistentDraft.retrySave,
    discard: async () => {
      if (isSaving) throw new Error("Wait for creation to finish before leaving.");
      await persistentDraft.handleDiscardDraft();
      resetForm();
      setDraftInstanceKey((key) => key + 1);
    },
  });
  const requestClose = useCallback(async () => {
    if (await requestDeparture({ kind: "close" })) onClose();
  }, [requestDeparture, onClose]);


  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setInitial({ sessionName, startDate, endDate, activateSession, autoGenerateTerms });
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
  // Opening the modal establishes a fresh dirty baseline for that attempt.
  // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const handleApplyPreset = (yearOffset: number) => {
    const yr = currentYear + yearOffset;
    setSessionName(`${yr}/${yr + 1}`);
    setStartDate(`${yr}-09-08`);
    setEndDate(`${yr + 1}-07-24`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    const normalizedName = humanNameFinal(sessionName);
    if (!normalizedName || !startDate || !endDate) return;

    const startTimestamp = parseLocalDate(startDate);
    const endTimestamp = parseLocalDate(endDate);
    if (Number.isNaN(startTimestamp) || Number.isNaN(endTimestamp)) {
      appToast.error("Invalid dates", { description: "Please enter valid start and end dates." });
      return;
    }

    if (endTimestamp < startTimestamp) {
      appToast.error("Invalid date range", { description: "End date must not be before start date." });
      return;
    }

    let closure;
    try {
      closure = await persistentDraft.prepareSubmission();
    } catch {
      appToast.error("Draft save required", { description: "Save the recoverable session draft before creating it. Your edits are still here." });
      return;
    }

    setIsSaving(true);
    try {
      const sessionId = await createSession({
        draftId: closure?.draftId,
        expectedDraftRevision: closure?.expectedRevision,
        name: normalizedName,
        startDate: startTimestamp,
        endDate: endTimestamp,
        isActive: activateSession,
        autoGenerateTerms,
      } as never);

      appToast.success("Session Created", {
        description: `${normalizedName} ${autoGenerateTerms ? "with 3 balanced terms" : ""} is ready.`,
      });

      persistentDraft.submissionSucceeded();
      resetForm();
      setDraftInstanceKey((key) => key + 1);
      if (onSessionCreated && sessionId) {
        onSessionCreated(String(sessionId));
      }
      setInitial({ sessionName, startDate, endDate, activateSession, autoGenerateTerms });
      onClose();
    } catch (err) {
      persistentDraft.submissionFailed();
      appToast.error("Session creation failed", {
        description: getUserFacingErrorMessage(err, "Failed to create academic session"),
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
              <CalendarCheck className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-[family-name:var(--melo-font-ui)] text-sm font-bold text-ui-fg">
                New Academic Session
              </h3>
              <p className="text-[11px] sm:text-xs text-ui-fg-muted">
                Create a school academic year with calendar dates.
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
          {/* Quick Session Year Presets */}
          <div className="space-y-1.5">
            <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
              Quick Academic Year Presets
            </label>
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {[-1, 0, 1].map((offset) => {
                const yr = currentYear + offset;
                const label = `${yr}/${yr + 1}`;
                const isSelected = sessionName.startsWith(label);
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => handleApplyPreset(offset)}
                    className={`py-2 px-1.5 sm:px-3 rounded-xl border text-[11px] sm:text-xs font-bold transition cursor-pointer text-center truncate ${
                      isSelected
                        ? "border-ui-accent-fg bg-brand-primary text-ui-accent-contrast shadow-xs"
                        : "border-ui-border bg-ui-surface-subtle text-ui-fg-muted hover:border-ui-border hover:bg-ui-surface"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-4">
            <div className="space-y-1.5">
              <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
                Session Name
              </label>
              <input
                type="text"
                required
                value={sessionName}
                onChange={(e) => setSessionName(humanNameTyping(e.target.value))}
                onBlur={(e) => setSessionName(humanNameFinal(e.target.value))}
                placeholder="e.g., 2025/2026"
                className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2.5 text-xs font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              <div className="space-y-1.5">
                <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
                  Session Start Date
                </label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2 text-xs font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted block pl-0.5">
                  Session End Date
                </label>
                <input
                  type="date"
                  required
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2 text-xs font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface"
                />
              </div>
            </div>

            {/* Options */}
            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg cursor-pointer">
                <input
                  type="checkbox"
                  checked={activateSession}
                  onChange={(e) => setActivateSession(e.target.checked)}
                  className="h-4 w-4 rounded-md border-ui-border text-ui-fg focus:ring-ui-accent-fg"
                />
                <span className="font-semibold text-ui-fg">
                  Set as the active school session
                </span>
              </label>

              <label className="flex items-center gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoGenerateTerms}
                  onChange={(e) => setAutoGenerateTerms(e.target.checked)}
                  className="h-4 w-4 rounded-md border-ui-border text-ui-fg focus:ring-ui-accent-fg shrink-0"
                />
                <div>
                  <span className="font-bold">Auto-create 3 Standard Terms</span>
                  <p className="text-[11px] text-ui-fg-muted font-normal">
                    Generates First Term (Active), Second Term, and Third Term automatically.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-3 border-t border-ui-border">
              <div className="flex items-center">
                <PersistentFormDraftControls
                  draft={persistentDraft}
                  formTitle="academic session"
                  isDirty={sessionDirty}
                  variant="compact"
                  onDiscard={async () => {
                    await persistentDraft.handleDiscardDraft();
                    resetForm();
                    setDraftInstanceKey((key) => key + 1);
                  }}
                />
              </div>
              <div className="flex items-center justify-end gap-2 sm:gap-2.5">
                <button
                  type="button"
                  onClick={() => void requestClose()}
                  className="w-full sm:w-auto rounded-xl border border-ui-border bg-ui-surface px-4 py-2.5 sm:py-2 text-xs font-bold text-ui-fg-muted hover:bg-ui-surface-subtle transition cursor-pointer text-center"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-full sm:w-auto rounded-xl bg-brand-primary px-5 py-2.5 sm:py-2 text-xs font-bold text-ui-accent-contrast shadow-xs hover:opacity-90 transition cursor-pointer disabled:opacity-50 text-center"
                >
                  {isSaving ? "Creating..." : "Create Session"}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}
