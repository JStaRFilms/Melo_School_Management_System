"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Calendar, ChevronDown, SlidersHorizontal } from "lucide-react";
import { useDepartureGuard, useDirtyForm } from "@school/shared/drafts";

import { PageHeader, workspaceInputClass } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import type { Id as ConvexId } from "@school/convex/_generated/dataModel";
import { MidtermSettings } from "./components/MidtermSettings";
import { SessionScoringEditor } from "./components/SessionScoringEditor";
import { SettingsActionBar } from "./components/SettingsActionBar";
import {
  AssessmentEditingPolicy,
  getEditingWindowError,
} from "./components/AssessmentEditingPolicyCard";
import {
  buildAssessmentEditingPolicyMutationInput,
  createAssessmentEditingPolicyDraft,
  isAssessmentEditingPolicyDraftEqual,
  type AssessmentEditingPolicyDraft,
} from "./components/assessmentEditingPolicyDraft";
import { mockSessions, mockTermsBySession } from "@/mock-data";
import { isConvexConfigured } from "@/convex-runtime";
import { useAuth } from "@/AuthProvider";
import type {
  AssessmentEditingPolicyResponse,
  Id,
  SelectorOption,
} from "@/types";

export default function ExamRecordingSettingsPage() {
  if (!isConvexConfigured()) {
    return <MockExamSettingsPage />;
  }

  return <SelectedBranchExamSettingsPage />;
}

function SelectedBranchExamSettingsPage() {
  const { workspaceAccess } = useAuth();
  if (workspaceAccess?.state !== "ready") return null;
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  const canEditMidterm = workspaceAccess.compatibility.legacyIsSchoolAdmin &&
    workspaceAccess.effectiveCapabilities.includes("academic.grading_bands.manage");
  if (workspaceAccess.compatibility.legacyDefaultSchoolId !== schoolId) {
    return <BranchSessionScoringPage key={schoolId} schoolId={schoolId} canEditMidterm={canEditMidterm} />;
  }
  return <LiveExamSettingsPage key={schoolId} schoolId={schoolId} canEditMidterm={canEditMidterm} />;
}

function BranchSessionScoringPage({ schoolId, canEditMidterm }: { schoolId: Id<"schools">; canEditMidterm: boolean }) {
  const sessions = useQuery(
    "functions/academic/adminSelectors:getAdminSessions" as never,
    { schoolId } as never
  ) as SelectorOption[] | undefined;
  const [sessionId, setSessionId] = useState<Id<"academicSessions"> | null>(
    null
  );
  const selectedSession = sessions?.find((session) => session.id === sessionId);
  const selectedSessionId = selectedSession
    ? (selectedSession.id as Id<"academicSessions">)
    : null;

  return (
    <div className="flex flex-col h-full min-h-0 bg-ui-surface-subtle">
      <div className="shrink-0 z-20 border-b border-ui-border bg-ui-surface backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
            eyebrow="Academics / Exam recording"
            title="Session scoring policy"
            description="Set the CA and exam weights for each session."
          />

          <label className="flex items-center gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle px-3 py-1.5 text-xs font-semibold text-ui-fg-muted shrink-0">
            <Calendar className="w-3.5 h-3.5 text-ui-fg-muted" />
            <span>Session</span>
            <select
              value={selectedSessionId ?? ""}
              onChange={(event) =>
                setSessionId(
                  (event.target.value as Id<"academicSessions">) || null
                )
              }
              disabled={!sessions}
              className="h-8 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-xs font-semibold text-ui-fg outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:opacity-50"
            >
              <option value="">Select Session</option>
              {sessions?.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <main className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        <div className="max-w-5xl mx-auto space-y-6 px-4 sm:px-6 py-6 pb-20">
          {selectedSessionId ? (
            <SessionScoringEditor
              key={selectedSessionId}
              sessionId={selectedSessionId}
              sessionLabel={selectedSession?.name}
            />
          ) : (
            <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface p-10 text-center space-y-2">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-ui-surface-subtle text-ui-fg-muted">
                <SlidersHorizontal className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-ui-fg">
                Choose a session to manage scoring weights
              </p>
              <p className="text-xs text-ui-fg-muted">
                Select an academic session above to view or update its CA and
                exam breakdown.
              </p>
            </div>
          )}
          {selectedSessionId && canEditMidterm && <BranchMidtermSettings key={selectedSessionId} schoolId={schoolId} sessionId={selectedSessionId} />}
        </div>
      </main>
    </div>
  );
}

function BranchMidtermSettings({ schoolId, sessionId }: { schoolId: Id<"schools">; sessionId: Id<"academicSessions"> }) {
  const terms = useQuery(api.functions.academic.adminSelectors.getTermsBySession, { schoolId: schoolId as ConvexId<"schools">, sessionId: sessionId as ConvexId<"academicSessions">, excludeArchived: true });
  const [chosenTerm, setChosenTerm] = useState("");
  const termId = (terms?.find(term => term.id === chosenTerm) ?? terms?.[0])?.id as Id<"academicTerms"> | undefined;
  return <div className="space-y-3">
    <label className="block max-w-sm space-y-1 text-sm font-semibold">Midterm report term
      <select className={workspaceInputClass} value={termId ?? ""} disabled={!termId} onChange={event => setChosenTerm(event.target.value)}>
        {!termId && <option value="">{terms ? "No available terms" : "Loading terms…"}</option>}
        {terms?.map(term => <option key={term.id} value={term.id}>{term.name}</option>)}
      </select>
    </label>
    {termId && <MidtermSettings key={termId} schoolId={schoolId} termId={termId} />}
  </div>;
}

function LiveExamSettingsPage({ schoolId, canEditMidterm }: { schoolId: Id<"schools">; canEditMidterm: boolean }) {
  const { requestDeparture } = useDepartureGuard();
  const sessions = useQuery(
    "functions/academic/adminSelectors:getAdminSessions" as never,
    { schoolId } as never
  ) as SelectorOption[] | undefined;
  const saveAssessmentEditingPolicy = useMutation(
    "functions/academic/assessmentEditingPolicies:saveAssessmentEditingPolicy" as never
  );

  const [policyDraft, setPolicyDraft] = useState<AssessmentEditingPolicyDraft>(
    createAssessmentEditingPolicyDraft(null, null)
  );
  const [savedPolicyDraft, setSavedPolicyDraft] =
    useState<AssessmentEditingPolicyDraft>(
      createAssessmentEditingPolicyDraft(null, null)
    );

  useEffect(() => {
    if (!sessions?.length || policyDraft.sessionId) {
      return;
    }

    const nextSessionId = sessions[0].id as Id<"academicSessions">;
    const nextDraft = createAssessmentEditingPolicyDraft(nextSessionId, null);
    setPolicyDraft(nextDraft);
    setSavedPolicyDraft(nextDraft);
  }, [policyDraft.sessionId, sessions]);

  const terms = useQuery(
    "functions/academic/adminSelectors:getTermsBySession" as never,
    policyDraft.sessionId
      ? ({ sessionId: policyDraft.sessionId } as never)
      : ("skip" as never)
  ) as SelectorOption[] | undefined;

  useEffect(() => {
    if (!policyDraft.sessionId || !terms?.length) {
      return;
    }

    const termStillExists =
      policyDraft.termId &&
      terms.some((term) => term.id === policyDraft.termId);
    if (termStillExists) {
      return;
    }

    const nextTermId = terms[0].id as Id<"academicTerms">;
    const nextDraft = createAssessmentEditingPolicyDraft(
      policyDraft.sessionId,
      nextTermId
    );
    setPolicyDraft(nextDraft);
    setSavedPolicyDraft(nextDraft);
  }, [policyDraft.sessionId, policyDraft.termId, terms]);

  const policy = useQuery(
    "functions/academic/assessmentEditingPolicies:getAssessmentEditingPolicyForAdmin" as never,
    policyDraft.sessionId && policyDraft.termId
      ? ({
          sessionId: policyDraft.sessionId,
          termId: policyDraft.termId,
        } as never)
      : ("skip" as never)
  ) as AssessmentEditingPolicyResponse | null | undefined;

  useEffect(() => {
    if (
      !policyDraft.sessionId ||
      !policyDraft.termId ||
      policy === undefined
    ) {
      return;
    }

    const nextDraft = createAssessmentEditingPolicyDraft(
      policyDraft.sessionId,
      policyDraft.termId,
      policy
    );
    setPolicyDraft(nextDraft);
    setSavedPolicyDraft(nextDraft);
  }, [policy, policyDraft.sessionId, policyDraft.termId]);

  const handleSessionChange = useCallback(
    async (sessionId: string) => {
      if (!(await requestDeparture({ kind: "close" }))) return;
      const nextSessionId = (sessionId || null) as Id<"academicSessions"> | null;
      const nextDraft = createAssessmentEditingPolicyDraft(nextSessionId, null);
      setPolicyDraft(nextDraft);
      setSavedPolicyDraft(nextDraft);
    },
    [requestDeparture]
  );

  const handleTermChange = useCallback(
    async (termId: string) => {
      if (!(await requestDeparture({ kind: "close" }))) return;
      const nextTermId = (termId || null) as Id<"academicTerms"> | null;
      const nextDraft = createAssessmentEditingPolicyDraft(
        policyDraft.sessionId,
        nextTermId
      );
      setPolicyDraft(nextDraft);
      setSavedPolicyDraft(nextDraft);
    },
    [policyDraft.sessionId, requestDeparture]
  );

  const handlePolicyToggleChange = useCallback((value: boolean) => {
    setPolicyDraft((current) => ({
      ...current,
      restrictionsEnabled: value,
    }));
  }, []);

  const handlePolicyDateChange = useCallback(
    (field: "editingStartsAt" | "editingEndsAt", value: string) => {
      setPolicyDraft((current) => ({
        ...current,
        [field]: value,
      }));
    },
    []
  );

  const hasUnsavedChanges = useMemo(
    () => !isAssessmentEditingPolicyDraftEqual(policyDraft, savedPolicyDraft),
    [policyDraft, savedPolicyDraft]
  );

  const handleSave = useCallback(async () => {
    if (!isAssessmentEditingPolicyDraftEqual(policyDraft, savedPolicyDraft)) {
      await saveAssessmentEditingPolicy(
        buildAssessmentEditingPolicyMutationInput(policyDraft) as never
      );
      setSavedPolicyDraft(policyDraft);
    }
  }, [policyDraft, savedPolicyDraft, saveAssessmentEditingPolicy]);

  const handleDiscard = useCallback(() => {
    setPolicyDraft(savedPolicyDraft);
  }, [savedPolicyDraft]);

  useDirtyForm({
    name: "Score editing window",
    isDirty: hasUnsavedChanges,
    save: handleSave,
    discard: handleDiscard,
  });

  return (
    <ExamSettingsContent
      hasUnsavedChanges={hasUnsavedChanges}
      policyDraft={policyDraft}
      sessions={sessions ?? []}
      terms={terms ?? []}
      isLoadingSessions={sessions === undefined}
      isLoadingTerms={Boolean(policyDraft.sessionId) && terms === undefined}
      onSessionChange={handleSessionChange}
      onTermChange={handleTermChange}
      onPolicyToggleChange={handlePolicyToggleChange}
      onPolicyDateChange={handlePolicyDateChange}
      onSave={handleSave}
      onDiscard={handleDiscard}
      sessionScoringSessionId={policyDraft.sessionId}
      midtermSettings={canEditMidterm && policyDraft.termId && terms?.some(term => term.id === policyDraft.termId) ? <MidtermSettings key={policyDraft.termId} schoolId={schoolId} termId={policyDraft.termId} /> : null}
    />
  );
}

function MockExamSettingsPage() {
  const { requestDeparture } = useDepartureGuard();
  const [savedPolicyDraft, setSavedPolicyDraft] =
    useState<AssessmentEditingPolicyDraft>(() =>
      createAssessmentEditingPolicyDraft(
        mockSessions[0]?.id as Id<"academicSessions">,
        mockTermsBySession[mockSessions[0]?.id ?? ""]?.[0]
          ?.id as Id<"academicTerms">
      )
    );
  const [policyDraft, setPolicyDraft] =
    useState<AssessmentEditingPolicyDraft>(savedPolicyDraft);

  const terms = useMemo(
    () =>
      policyDraft.sessionId != null
        ? mockTermsBySession[policyDraft.sessionId] ?? []
        : [],
    [policyDraft.sessionId]
  );

  useEffect(() => {
    if (!policyDraft.sessionId || policyDraft.termId || terms.length === 0) {
      return;
    }

    const nextDraft = createAssessmentEditingPolicyDraft(
      policyDraft.sessionId,
      terms[0].id as Id<"academicTerms">
    );
    setPolicyDraft(nextDraft);
    setSavedPolicyDraft(nextDraft);
  }, [policyDraft.sessionId, policyDraft.termId, terms]);

  const hasUnsavedChanges = useMemo(
    () => !isAssessmentEditingPolicyDraftEqual(policyDraft, savedPolicyDraft),
    [policyDraft, savedPolicyDraft]
  );

  const handleSave = useCallback(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    setSavedPolicyDraft(policyDraft);
  }, [policyDraft]);

  const handleDiscard = useCallback(() => {
    setPolicyDraft(savedPolicyDraft);
  }, [savedPolicyDraft]);

  useDirtyForm({
    name: "Score editing window",
    isDirty: hasUnsavedChanges,
    save: handleSave,
    discard: handleDiscard,
  });

  return (
    <ExamSettingsContent
      hasUnsavedChanges={hasUnsavedChanges}
      policyDraft={policyDraft}
      sessions={mockSessions}
      terms={terms}
      isLoadingSessions={false}
      isLoadingTerms={false}
      onSessionChange={async (sessionId) => {
        if (!(await requestDeparture({ kind: "close" }))) return;
        const nextDraft = createAssessmentEditingPolicyDraft(
          (sessionId || null) as Id<"academicSessions"> | null,
          null
        );
        setPolicyDraft(nextDraft);
        setSavedPolicyDraft(nextDraft);
      }}
      onTermChange={async (termId) => {
        if (!(await requestDeparture({ kind: "close" }))) return;
        const nextDraft = createAssessmentEditingPolicyDraft(
          policyDraft.sessionId,
          (termId || null) as Id<"academicTerms"> | null
        );
        setPolicyDraft(nextDraft);
        setSavedPolicyDraft(nextDraft);
      }}
      onPolicyToggleChange={(value) =>
        setPolicyDraft((current) => ({
          ...current,
          restrictionsEnabled: value,
        }))
      }
      onPolicyDateChange={(field, value) =>
        setPolicyDraft((current) => ({
          ...current,
          [field]: value,
        }))
      }
      onSave={handleSave}
      onDiscard={handleDiscard}
    />
  );
}

interface ExamSettingsContentProps {
  hasUnsavedChanges: boolean;
  policyDraft: AssessmentEditingPolicyDraft;
  sessions: SelectorOption[];
  terms: SelectorOption[];
  isLoadingSessions: boolean;
  isLoadingTerms: boolean;
  onSessionChange: (sessionId: string) => void;
  onTermChange: (termId: string) => void;
  onPolicyToggleChange: (value: boolean) => void;
  onPolicyDateChange: (
    field: "editingStartsAt" | "editingEndsAt",
    value: string
  ) => void;
  onSave: () => Promise<void>;
  onDiscard: () => void;
  sessionScoringSessionId?: Id<"academicSessions"> | null;
  midtermSettings?: React.ReactNode;
}

function ExamSettingsContent({
  hasUnsavedChanges,
  policyDraft,
  sessions,
  terms,
  isLoadingSessions,
  isLoadingTerms,
  onSessionChange,
  onTermChange,
  onPolicyToggleChange,
  onPolicyDateChange,
  onSave,
  onDiscard,
  sessionScoringSessionId,
  midtermSettings,
}: ExamSettingsContentProps) {
  const policyDateError = getEditingWindowError(policyDraft);
  const activeSessionName = sessions.find(
    (session) => session.id === policyDraft.sessionId
  )?.name;
  const activeTermName = terms.find(
    (term) => term.id === policyDraft.termId
  )?.name;

  return (
    <div className="flex flex-col h-full min-h-0 bg-ui-surface-subtle">
      {/* Pinned Top Header + Academic Context Scope */}
      <div className="shrink-0 z-20 border-b border-ui-border bg-ui-surface backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
            eyebrow="Academics / Assessment setup"
            title="Exam recording"
            description="Set scoring weights for each session and editing windows for each term."
          />

          <div
            className="flex flex-wrap items-center gap-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-1.5 self-start md:self-auto shrink-0"
            role="group"
            aria-label="Academic session and term scope"
          >
            <div className="flex items-center gap-1.5 pl-2 pr-1 text-xs font-semibold text-ui-fg-muted">
              <Calendar className="w-3.5 h-3.5 text-ui-fg-muted" />
              <span className="hidden sm:inline">Scope</span>
            </div>

            <div className="relative">
              <select
                aria-label="Session"
                value={policyDraft.sessionId ?? ""}
                onChange={(e) => onSessionChange(e.target.value)}
                disabled={isLoadingSessions}
                className="h-9 appearance-none rounded-lg border border-ui-border bg-ui-surface pl-3 pr-8 text-xs font-semibold text-ui-fg outline-none transition hover:border-ui-border focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:opacity-50"
              >
                <option value="">Select Session</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ui-fg-muted"
                aria-hidden="true"
              />
            </div>

            <div className="relative">
              <select
                aria-label="Term"
                value={policyDraft.termId ?? ""}
                onChange={(e) => onTermChange(e.target.value)}
                disabled={!policyDraft.sessionId || isLoadingTerms}
                className="h-9 appearance-none rounded-lg border border-ui-border bg-ui-surface pl-3 pr-8 text-xs font-semibold text-ui-fg outline-none transition hover:border-ui-border focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:opacity-50"
              >
                <option value="">Select Term</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ui-fg-muted"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Single-Scroll 2-Card Main Workspace */}
      <main className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 pb-20 space-y-6">
          {/* Card 1: Session Scoring Policy */}
          {sessionScoringSessionId ? (
            <SessionScoringEditor
              key={sessionScoringSessionId}
              sessionId={sessionScoringSessionId}
              sessionLabel={activeSessionName}
            />
          ) : (
            <section
              aria-label="Session scoring policy"
              className="rounded-2xl border border-dashed border-ui-border bg-ui-surface p-8 text-center space-y-1.5"
            >
              <p className="text-sm font-semibold text-ui-fg">
                Select a session to configure scoring weights
              </p>
              <p className="text-xs text-ui-fg-muted">
                Choose an academic session in the scope selector above.
              </p>
            </section>
          )}

          {midtermSettings}

          {/* Card 2: Term Editing Window */}
          <AssessmentEditingPolicy
            draft={policyDraft}
            termLabel={activeTermName}
            onToggleChange={onPolicyToggleChange}
            onDateChange={onPolicyDateChange}
            footer={
              <SettingsActionBar
                hasUnsavedChanges={hasUnsavedChanges}
                hasValidationErrors={Boolean(policyDateError)}
                validationMessage={policyDateError}
                termLabel={activeTermName}
                onSave={onSave}
                onDiscard={onDiscard}
              />
            }
          />
        </div>
      </main>
    </div>
  );
}
