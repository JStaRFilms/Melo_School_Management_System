"use client";

import { scoreRowPolicy } from "@school/shared/exam-recording";

import { PageHeader, WorkspaceDialog, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { humanNameFinalStrict } from "@/human-name";
import { isConvexConfigured } from "@/convex-runtime";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection, type ClassContextDetails } from "@/ClassWorkspaceContext";
import { useClassPeriod } from "@/useClassPeriod";
import type { Id as ConvexId } from "@school/convex/_generated/dataModel";
import {
countErrors,
hasAnyErrors,
validateField,
} from "@/exam-helpers";
import { humanNameFinal } from "@/human-name";
import {
getMockSheet,
mockClasses,
mockSessions,
mockSubjectsByClass,
mockTermsBySession,
} from "@/mock-data";
import type {
ExamEntrySheetResponse,
Id,
ScoreField,
SelectionState,
SelectorOption,
UpsertResponse,
ValidationErrors,
} from "@/types";
import type { ExamInputMode } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { scoreSheetDraftKey, useScoreSheetDraft, readScoreSheetPolicyStamp, writeScoreSheetPolicyStamp, scoreRowBaseline } from "@school/shared/drafts";
import type { ScoreRowBaseline } from "@school/shared/drafts";
import { useMutation,useQuery } from "convex/react";
import { ChevronLeft } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminRosterGrid } from "./components/AdminRosterGrid";
import { LiveNarrativeEntry } from "./components/LiveNarrativeEntry";
import { AdminSaveActionBar } from "./components/AdminSaveActionBar";
import { AdminSelectionBar } from "./components/AdminSelectionBar";

interface SaveArgs {
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
  classId: Id<"classes">;
  subjectId: Id<"subjects">;
  records: Array<{
    studentId: Id<"students">;
    ca1: number;
    ca2: number;
    ca3: number;
    examRawScore: number;
    examScoreEntered: boolean;
    expectedRow: ScoreRowBaseline;
  }>;
}

const ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID =
  "admin-results-entry-save-blocked";
const ADMIN_RESULTS_ENTRY_PARTIAL_SAVE_TOAST_ID =
  "admin-results-entry-partial-save";

function createHandledSaveError(message: string) {
  return Object.assign(new Error(message), { toastHandled: true as const });
}

function getScoreFieldLabel(field: ScoreField): string {
  if (field === "examRawScore") return "Exam score";
  return field.toUpperCase();
}

function getClearedScoreMessage(field: ScoreField): string {
  return `${getScoreFieldLabel(field)} was cleared. Restore the last score or enter a new score before saving.`;
}

export default function AdminScoreEntryPage() {
  const searchParams = useSearchParams();
  const { session } = useAuth();
  const { activeBranchId: schoolId } = useActiveBranch();
  const draftScope = `${schoolId ?? "preview"}:${session?.user.id ?? "anonymous"}`;
  const studentId = searchParams.get("studentId");
  const selection = useMemo(
    () => ({
      sessionId:
        (searchParams.get("sessionId") as Id<"academicSessions">) ?? null,
      termId: (searchParams.get("termId") as Id<"academicTerms">) ?? null,
      classId: (searchParams.get("classId") as Id<"classes">) ?? null,
      subjectId: (searchParams.get("subjectId") as Id<"subjects">) ?? null,
    }),
    [searchParams]
  );

  if (!isConvexConfigured()) {
    return <MockAdminScoreEntryPage selection={selection} draftScope={draftScope} />;
  }

  if (!schoolId) return null;
  if (isDifferentClassBranch(searchParams, schoolId)) return <UnavailableClassSelection href="/assessments/results/entry" />;
  return <LiveAdminScoreEntryPage key={schoolId} schoolId={schoolId} selection={selection} studentId={studentId} draftScope={draftScope} />;
}

function LiveAdminScoreEntryPage({
  schoolId, selection, studentId, draftScope,
}: {
  schoolId: ConvexId<"schools">;
  selection: SelectionState;
  studentId: string | null;
  draftScope: string;
}) {
  const { sessions, session, terms, term, invalid } = useClassPeriod(schoolId, selection.sessionId, selection.termId);
  const classes = useQuery(
    "functions/academic/adminSelectors:getAllClasses" as never,
    { schoolId } as never
  ) as SelectorOption[] | undefined;
  const klass = classes?.find(row => row.id === selection.classId);
  const context = klass && session && term ? {
    selection: { schoolId, classId: klass.id, sessionId: session.id, termId: term.id },
    className: klass.name, sessionName: session.name, termName: term.name,
  } : undefined;
  const subjects = useQuery(
    "functions/academic/adminSelectors:getSubjectsByClass" as never,
    klass && selection.classId ? ({ schoolId, classId: selection.classId } as never) : "skip"
  ) as SelectorOption[] | undefined;
  const entryMode = useQuery("functions/academic/narrativeReports:getEntryClassMode" as never,
    klass && session && selection.classId && selection.sessionId ? { schoolId, classId: selection.classId, sessionId: selection.sessionId } as never : "skip") as { mode: "graded" | "narrative"; canEnterNarrative: boolean } | undefined;
  const isSelectedSubjectAvailable = Boolean(
    selection.subjectId && subjects?.some((subject) => subject.id === selection.subjectId)
  );
  const subjectUnavailable = Boolean(selection.subjectId && subjects && !isSelectedSubjectAvailable);
  const isSheetReady = Boolean(
    context && selection.subjectId && isSelectedSubjectAvailable && entryMode?.mode === "graded"
  );
  const sheetIdentity = isSheetReady
    ? `${schoolId}:${selection.sessionId}:${selection.termId}:${selection.classId}:${selection.subjectId}`
    : null;
  const [asOfState, setAsOfState] = useState<{ sheetIdentity: string | null; asOf: number }>(() => ({
    sheetIdentity,
    asOf: Date.now(),
  }));
  const asOf =
    sheetIdentity !== asOfState.sheetIdentity
      ? Math.max(Date.now(), asOfState.asOf + 1)
      : asOfState.asOf;
  if (sheetIdentity !== asOfState.sheetIdentity) {
    setAsOfState({ sheetIdentity, asOf });
  }
  const sheetData = useQuery(
    "functions/academic/assessmentRecords:getExamEntrySheet" as never,
    isSheetReady
      ? ({
          schoolId,
          asOf,
          sessionId: selection.sessionId,
          termId: selection.termId,
          classId: selection.classId,
          subjectId: selection.subjectId,
        } as never)
      : ("skip" as never)
  ) as ExamEntrySheetResponse | undefined;
  const nextRefreshDelayMs = useMemo(() => {
    if (!isSheetReady || !sheetData) return null;
    const nextRefreshAt = sheetData.nextRefreshAt;
    const evaluatedAt = sheetData.editingState?.evaluatedAt;
    if (
      typeof nextRefreshAt !== "number" ||
      !Number.isFinite(nextRefreshAt) ||
      typeof evaluatedAt !== "number" ||
      !Number.isFinite(evaluatedAt) ||
      nextRefreshAt <= evaluatedAt
    ) {
      return null;
    }
    return Math.max(1, Math.ceil(nextRefreshAt - evaluatedAt));
  }, [isSheetReady, sheetData]);
  useEffect(() => {
    if (!isSheetReady || nextRefreshDelayMs === null) return;
    const MAX_TIMEOUT_MS = 2_147_483_647;
    const delay = Math.min(nextRefreshDelayMs, MAX_TIMEOUT_MS);
    const timer = window.setTimeout(() => {
      setAsOfState((prev) => ({
        sheetIdentity: prev.sheetIdentity,
        asOf: Math.max(Date.now(), prev.asOf + 1),
      }));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [asOf, isSheetReady, nextRefreshDelayMs]);
  const upsertAssessmentRecordsBulk = useMutation(
    "functions/academic/assessmentRecords:upsertAssessmentRecordsBulk" as never
  );

  const handleSaveRecords = useCallback(
    async (args: {
      sessionId: Id<"academicSessions">;
      termId: Id<"academicTerms">;
      classId: Id<"classes">;
      subjectId: Id<"subjects">;
      records: Array<{
        studentId: Id<"students">;
        ca1: number;
        ca2: number;
        ca3: number;
        examRawScore: number;
        examScoreEntered: boolean;
      }>;
    }) =>
      (await upsertAssessmentRecordsBulk({ ...args, schoolId } as never)) as UpsertResponse,
    [upsertAssessmentRecordsBulk, schoolId]
  );

  if (invalid || (selection.classId && classes && !klass)) return <UnavailableClassSelection href="/assessments/results/entry" />;
  if ((selection.classId && selection.sessionId && entryMode === undefined) || (selection.termId && terms === undefined)) return <p role="status" className={workspaceContentClass}>Checking class selection…</p>;
  if (entryMode?.mode === "narrative") return entryMode.canEnterNarrative
    ? <LiveNarrativeEntry selection={selection} schoolId={schoolId} renderContext={context ? dirty => <ClassWorkspaceContext {...context} eyebrow="Academics / Score entry"
      dirtyForm={{ name: "Subject comments", isDirty: dirty, discard: () => {} }} /> : undefined} />
    : <div className={workspaceContentClass}>{context && <ClassWorkspaceContext {...context} eyebrow="Academics / Score entry" />}<p role="alert">Subject comments are unavailable for your account or this class. Ask a school admin to check your report preview permission and class assignment.</p></div>;
  return (
    <AdminScoreEntryContent
      selection={selection}
      draftScope={draftScope}
      highlightedStudentId={studentId}
      context={context}
      sessions={sessions ?? []}
      terms={terms ?? []}
      classes={classes ?? []}
      subjects={subjects ?? []}
      sheetData={sheetData}
      isLoadingSheet={isSheetReady && sheetData === undefined}
      isLoadingSessions={sessions === undefined}
      isLoadingTerms={Boolean(selection.sessionId) && terms === undefined}
      isLoadingClasses={classes === undefined}
      isLoadingSubjects={Boolean(selection.classId) && subjects === undefined}
      subjectUnavailable={subjectUnavailable}
      onSaveRecords={handleSaveRecords}
    />
  );
}

function MockAdminScoreEntryPage({
  selection, draftScope,
}: {
  selection: SelectionState;
  draftScope: string;
}) {
  const terms = selection.sessionId
    ? mockTermsBySession[selection.sessionId] ?? []
    : [];
  const subjects = selection.classId
    ? mockSubjectsByClass[selection.classId] ?? []
    : [];
  const sheetData = useMemo(() => {
    if (
      !selection.sessionId ||
      !selection.termId ||
      !selection.classId ||
      !selection.subjectId
    ) {
      return undefined;
    }

    return getMockSheet(
      selection.sessionId,
      selection.termId,
      selection.classId,
      selection.subjectId
    );
  }, [
    selection.classId,
    selection.sessionId,
    selection.subjectId,
    selection.termId,
  ]);

  const handleSaveRecords = useCallback(
    async (args: {
      records: Array<{
        studentId: Id<"students">;
        ca1: number;
        ca2: number;
        ca3: number;
        examRawScore: number;
        examScoreEntered: boolean;
      }>;
    }) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return {
        updated: 0,
        created: args.records.length,
        errors: [],
      } satisfies UpsertResponse;
    },
    []
  );

  return (
    <AdminScoreEntryContent
      selection={selection}
      draftScope={draftScope}
      sessions={mockSessions}
      terms={terms}
      classes={mockClasses}
      subjects={subjects}
      sheetData={sheetData}
      isLoadingSheet={false}
      modeNotice="Preview mode is active. Changes made here are for testing and will not be saved."
      onSaveRecords={handleSaveRecords}
    />
  );
}

interface AdminScoreEntryContentProps {
  selection: SelectionState;
  draftScope: string;
  highlightedStudentId?: string | null;
  context?: ClassContextDetails;
  sessions: SelectorOption[];
  terms: SelectorOption[];
  classes: SelectorOption[];
  subjects: SelectorOption[];
  sheetData?: ExamEntrySheetResponse;
  isLoadingSheet: boolean;
  isLoadingSessions?: boolean;
  isLoadingTerms?: boolean;
  isLoadingClasses?: boolean;
  isLoadingSubjects?: boolean;
  subjectUnavailable?: boolean;
  modeNotice?: string;
  onSaveRecords: (args: SaveArgs) => Promise<UpsertResponse>;
}

function AdminScoreEntryContent({
  selection,
  draftScope,
  highlightedStudentId,
  context,
  sessions,
  terms,
  classes,
  subjects,
  sheetData,
  isLoadingSheet,
  isLoadingSessions = false,
  isLoadingTerms = false,
  isLoadingClasses = false,
  isLoadingSubjects = false,
  subjectUnavailable = false,
  modeNotice,
  onSaveRecords,
}: AdminScoreEntryContentProps) {
  const isSheetReady = Boolean(
    selection.sessionId &&
      selection.termId &&
      selection.classId &&
      selection.subjectId
  );

  const draftKey = scoreSheetDraftKey(draftScope, selection.sessionId, selection.termId, selection.classId, selection.subjectId);
  const [draftScores, setDraftScores, draftBaselines, captureBaseline] = useScoreSheetDraft<Id<"students">, ScoreField>(draftKey);
  const hasUnsavedChanges = draftScores.size > 0;
  const draftHasMissingBaseline = [...draftScores.keys()].some(studentId => !draftBaselines.has(studentId));
  const policyStamp = `${sheetData?.settings?.sessionPolicyVersion ?? 0}:${sheetData?.settings?.examRawMax ?? sheetData?.settings?.examInputMode ?? "raw40"}`;
  const [reviewedPolicyStamp, setReviewedPolicyStamp] = useState<string | null>(null);
  const savedPolicyStamp = readScoreSheetPolicyStamp(draftKey);
  const policyChanged = hasUnsavedChanges && savedPolicyStamp !== null && savedPolicyStamp !== policyStamp && reviewedPolicyStamp !== policyStamp;
  const [validationErrors, setValidationErrors] =
    useState<ValidationErrors>(new Map());
  const [recordErrors, setRecordErrors] =
    useState<Map<Id<"students">, string>>(new Map());
  const [showErrorBanner, setShowErrorBanner] = useState(false);
  const [showSelector, setShowSelector] = useState(false);
  const [studentSearch, setStudentSearch] = useState<string | null>(null);
  const pendingStudentJump = useRef<string | null>(null);
  useEffect(() => {
    if (studentSearch !== null || !pendingStudentJump.current) return;
    const prefix = window.matchMedia?.("(min-width: 860px)").matches ? "student" : "mobile-student";
    const row = document.getElementById(`${prefix}-${pendingStudentJump.current}`);
    pendingStudentJump.current = null;
    row?.scrollIntoView?.({ block: "center" });
    row?.querySelector("input")?.focus({ preventScroll: true });
  }, [studentSearch]);
  const [extraErrorSummaries, setExtraErrorSummaries] = useState<
    Array<{ studentName: string; message: string }>
  >([]);

  const rosterById = useMemo(
    () => new Map(sheetData?.roster.map((entry) => [entry.studentId, entry]) ?? []),
    [sheetData]
  );

  useEffect(() => {
    setValidationErrors(new Map());
    setRecordErrors(new Map());
    setReviewedPolicyStamp(null);
    setShowErrorBanner(false);
    setExtraErrorSummaries([]);
  }, [
    selection.sessionId,
    selection.termId,
    selection.classId,
    selection.subjectId,
  ]);

  const handleScoreChange = useCallback(
    (studentId: Id<"students">, field: ScoreField, value: number | null) => {
      if (!sheetData || !sheetData.editingState.canEdit) {
        return;
      }

      const rosterEntry = rosterById.get(studentId);
      const previousValue = rosterEntry?.assessmentRecord?.[field] ?? null;
      const isClearingSavedScore = field !== "examRawScore" && value === null && previousValue !== null;

      if (isClearingSavedScore) {
        appToast.info("Saved score cleared", {
          id: "admin-results-entry-score-cleared",
          description: "Previous values are kept until you save. Use Restore previous values if this was accidental.",
        });
      }

      captureBaseline(studentId, scoreRowBaseline(rosterEntry?.assessmentRecord));
      setDraftScores((prev) => {
        const next = new Map(prev);
        const existing = next.get(studentId) ?? {};
        next.set(studentId, { ...existing, [field]: value });
        return next;
      });

      if (draftKey && !readScoreSheetPolicyStamp(draftKey)) {
        writeScoreSheetPolicyStamp(draftKey, policyStamp);
      }
      setShowErrorBanner(false);
      setExtraErrorSummaries([]);

      const examInputMode: ExamInputMode =
        sheetData?.settings?.examInputMode ?? "raw40";
      const scorePolicy = sheetData?.settings?.examRawMax !== undefined ? { ...sheetData.settings, examRawMax: sheetData.settings.examRawMax } : undefined;
      const rowPolicy = scoreRowPolicy(examInputMode, scorePolicy, rosterEntry?.assessmentRecord);
      const error = isClearingSavedScore
        ? getClearedScoreMessage(field)
        : validateField(field, value, examInputMode, rowPolicy);

      setValidationErrors((prev) => {
        const next = new Map(prev);
        const studentErrors = next.get(studentId) ?? {};

        if (error) {
          next.set(studentId, { ...studentErrors, [field]: error });
          return next;
        }

        const rest = { ...studentErrors };
        delete rest[field];
        if (Object.keys(rest).length > 0) {
          next.set(studentId, rest);
        } else {
          next.delete(studentId);
        }

        return next;
      });
      setRecordErrors((prev) => {
        if (!prev.has(studentId)) return prev;
        const next = new Map(prev);
        next.delete(studentId);
        return next;
      });
    },
    [rosterById, sheetData, draftKey, policyStamp, setDraftScores, captureBaseline]
  );

  const clearedScoreCount = useMemo(() => {
    if (!sheetData) return 0;
    let count = 0;
    for (const [studentId, scores] of draftScores.entries()) {
      const rosterEntry = rosterById.get(studentId);
      for (const field of ["ca1", "ca2", "ca3"] as const) {
        if (scores[field] === null && (rosterEntry?.assessmentRecord?.[field] ?? null) !== null) {
          count += 1;
        }
      }
    }
    return count;
  }, [draftScores, rosterById, sheetData]);

  const handleRestoreClearedScores = useCallback(() => {
    if (!sheetData) return;
    const restoredStudentIds = new Set<Id<"students">>();
    setDraftScores((prev) => {
      const next = new Map(prev);
      for (const [studentId, scores] of prev.entries()) {
        const rosterEntry = rosterById.get(studentId);
        const rest = { ...scores };
        for (const field of ["ca1", "ca2", "ca3"] as const) {
          if (scores[field] === null && (rosterEntry?.assessmentRecord?.[field] ?? null) !== null) {
            delete rest[field];
            restoredStudentIds.add(studentId);
          }
        }
        if (Object.keys(rest).length > 0) next.set(studentId, rest);
        else next.delete(studentId);
      }
      return next;
    });
    setValidationErrors((prev) => {
      const next = new Map(prev);
      for (const studentId of restoredStudentIds) {
        next.delete(studentId);
      }
      return next;
    });
  }, [rosterById, sheetData, setDraftScores]);

  const handleSave = useCallback(async () => {
    if (!isSheetReady || !sheetData) {
      appToast.warning("Review required before saving", {
        id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: "Complete the selectors, then try saving again.",
      });
      throw createHandledSaveError("Complete the selectors before saving.");
    }

    if (policyChanged) {
      appToast.warning("Review required before saving", { id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID, description: "Review this draft against the current scoring policy before saving." });
      throw createHandledSaveError("Review this draft against the current scoring policy before saving.");
    }

    if (!sheetData.editingState.canEdit) {
      appToast.warning("Review required before saving", {
        id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: sheetData.editingState.message,
      });
      throw createHandledSaveError(sheetData.editingState.message);
    }

    if (draftHasMissingBaseline || [...draftScores.keys()].some(studentId => !rosterById.has(studentId))) {
      appToast.warning("Review required before saving", {
        id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: "This saved draft cannot be matched to the latest scores. Discard it, check the current scores, and re-enter your changes.",
      });
      throw createHandledSaveError("Draft has no safe score baseline.");
    }

    const examInputMode: ExamInputMode =
      sheetData.settings?.examInputMode ?? "raw40";
    const scorePolicy = sheetData.settings?.examRawMax !== undefined ? { ...sheetData.settings, examRawMax: sheetData.settings.examRawMax } : undefined;
    const allErrors: ValidationErrors = new Map();

    for (const [studentId, scores] of draftScores.entries()) {
      const rowPolicy = scoreRowPolicy(examInputMode, scorePolicy, rosterById.get(studentId)?.assessmentRecord);
      const studentErrors: Partial<Record<ScoreField, string>> = {};

      for (const field of [
        "ca1",
        "ca2",
        "ca3",
        "examRawScore",
      ] as ScoreField[]) {
        const value = scores[field];
        if (value === undefined || (field === "examRawScore" && value === null)) {
          continue;
        }

        const error = value === null
          ? getClearedScoreMessage(field)
          : validateField(field, value, examInputMode, rowPolicy);
        if (error) {
          studentErrors[field] = error;
        }
      }

      if (Object.keys(studentErrors).length > 0) {
        allErrors.set(studentId, studentErrors);
      }
    }

    if (allErrors.size > 0) {
      const errorCount = countErrors(allErrors);
      setValidationErrors(allErrors);
      setShowErrorBanner(true);
      setExtraErrorSummaries([]);
      appToast.warning("Review required before saving", {
        id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: `${errorCount} field${errorCount === 1 ? " needs" : "s need"} attention. Review the highlighted rows and try again.`,
      });
      throw createHandledSaveError(
        `${errorCount} validation error${errorCount === 1 ? "" : "s"} found`
      );
    }

    const records: SaveArgs["records"] = [];

    for (const [studentId, scores] of draftScores.entries()) {
      const rosterEntry = rosterById.get(studentId);
      const record = rosterEntry?.assessmentRecord;
      const rowPolicy = scoreRowPolicy(examInputMode, scorePolicy, record);
      const ca1 = scores.ca1 ?? record?.ca1 ?? (rowPolicy.ca1Max === 0 ? 0 : null);
      const ca2 = scores.ca2 ?? record?.ca2 ?? (rowPolicy.ca2Max === 0 ? 0 : null);
      const ca3 = scores.ca3 ?? record?.ca3 ?? (rowPolicy.ca3Max === 0 ? 0 : null);
      const exam = scores.examRawScore === undefined
        ? (record?.examScoreEntered === false ? null : record?.examRawScore ?? null)
        : scores.examRawScore;
      const expectedRow = draftBaselines.get(studentId);
      if (ca1 !== null && ca2 !== null && ca3 !== null && expectedRow !== undefined) {
        records.push({ studentId, ca1, ca2, ca3, examRawScore: exam ?? 0, examScoreEntered: exam !== null, expectedRow });
      }
    }

    if (records.length === 0) {
      appToast.warning("Review required before saving", {
        id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: "Enter the required CA scores for at least one student before saving.",
      });
      throw createHandledSaveError("No complete CA scores to save yet.");
    }

    const result = await onSaveRecords({
      sessionId: selection.sessionId!,
      termId: selection.termId!,
      classId: selection.classId!,
      subjectId: selection.subjectId!,
      records,
    });

    const erroredStudentIds = new Set(
      result.errors.map((error) => error.studentId)
    );
    const nextDraftScores = new Map(draftScores);

    for (const { studentId } of records) {
      if (!erroredStudentIds.has(studentId)) {
        nextDraftScores.delete(studentId);
      }
    }

    if (result.errors.length > 0) {
      const nextValidationErrors: ValidationErrors = new Map();
      const nextRecordErrors = new Map<Id<"students">, string>();

      for (const error of result.errors) {
        if (error.field === "record") {
          nextRecordErrors.set(error.studentId, error.message);
          continue;
        }

        const studentErrors = nextValidationErrors.get(error.studentId) ?? {};
        nextValidationErrors.set(error.studentId, {
          ...studentErrors,
          [error.field]: error.message,
        });
      }

      setDraftScores(nextDraftScores);
      setValidationErrors(nextValidationErrors);
      setRecordErrors(nextRecordErrors);
      setShowErrorBanner(true);
      setExtraErrorSummaries(
        result.errors.map((error) => ({
          studentName:
            rosterById.get(error.studentId)?.studentName ?? "Unknown student",
          message: error.message,
        }))
      );

      const savedCount = result.updated + result.created;
      if (savedCount > 0) {
        appToast.warning("Partial save completed", {
          id: ADMIN_RESULTS_ENTRY_PARTIAL_SAVE_TOAST_ID,
          description: `Saved ${savedCount} record${savedCount === 1 ? "" : "s"}. ${result.errors.length} row${result.errors.length === 1 ? "" : "s"} still need attention.`,
        });
        throw createHandledSaveError(
          `Saved ${savedCount} record${savedCount === 1 ? "" : "s"}, but ${result.errors.length} row${result.errors.length === 1 ? "" : "s"} still need attention.`
        );
      }

      appToast.warning("Save blocked by validation", {
        id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: result.errors.find(error => error.field === "record")?.message ?? `${result.errors.length} row${result.errors.length === 1 ? " still needs" : "s still need"} attention. Review the highlighted rows and try again.`,
      });
      throw createHandledSaveError("Save blocked by row-level validation errors.");
    }

    setDraftScores(new Map());
    writeScoreSheetPolicyStamp(draftKey, null);
    setValidationErrors(new Map());
    setRecordErrors(new Map());
    setShowErrorBanner(false);
    setExtraErrorSummaries([]);
    return result;
  }, [
    draftScores,
    draftBaselines,
    draftHasMissingBaseline,
    isSheetReady,
    onSaveRecords,
    selection,
    rosterById,
    sheetData,
    policyChanged, draftKey, setDraftScores,
  ]);

  const handleCancel = useCallback(() => {
    setDraftScores(new Map());
    writeScoreSheetPolicyStamp(draftKey, null);
    setValidationErrors(new Map());
    setRecordErrors(new Map());
    setShowErrorBanner(false);
    setExtraErrorSummaries([]);
  }, [draftKey, setDraftScores]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges) return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const handleBeforeSelectionChange = useCallback(() => {
    if (!hasUnsavedChanges) return true;
    return window.confirm(
      "You have unsaved changes. Load a different exam sheet? Your draft will remain available when you return."
    );
  }, [hasUnsavedChanges]);

  const roster = useMemo(() => sheetData?.roster ?? [], [sheetData?.roster]);
  const matchingStudents = studentSearch === null ? [] : roster.filter((student) =>
    humanNameFinalStrict(student.studentName).toLowerCase().includes(studentSearch.trim().toLowerCase())
  );
  const examInputMode: ExamInputMode =
    sheetData?.settings?.examInputMode ?? "raw40";
  const editingState = sheetData?.editingState;
    const selectedSubjectName = humanNameFinal(
    subjects.find((subject) => subject.id === selection.subjectId)?.name ??
      "Score entry"
  );
    const selectedClassName = humanNameFinal(
    classes.find((classOption) => classOption.id === selection.classId)?.name ??
      "Select Class"
  );
  const selectedTermName =
    humanNameFinal(
      terms.find((term) => term.id === selection.termId)?.name ?? "Select Term"
    );
    const selectedSessionName = humanNameFinal(
    sessions.find((session) => session.id === selection.sessionId)?.name ??
      "Select Session"
  );
  return (
    <div className={`${workspaceContentClass} !flex flex-col lg:h-full lg:min-h-0`}>
      {!context && <PageHeader
        tone="first-bell"
        className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
        eyebrow="Academics / Score entry"
        title={selectedSubjectName}
        description={isSheetReady ? `${selectedClassName} · ${selectedTermName} · ${selectedSessionName}` : undefined}
      />}
      {context && <ClassWorkspaceContext {...context} eyebrow="Academics / Score entry" dirtyForm={{
        name: "Score sheet", isDirty: hasUnsavedChanges, discard: handleCancel,
        save: async () => {
          // Edits are written synchronously by useScoreSheetDraft, but storage is not always available.
          if (!draftKey || window.sessionStorage.getItem(draftKey) !== JSON.stringify({ scores: [...draftScores], baselines: [...draftBaselines] })) {
            throw new Error("This browser couldn’t save your draft. Stay on the score sheet to keep editing.");
          }
        },
      }} />}
      {context && <p className="text-sm font-semibold text-ui-fg-muted">{selectedSubjectName}</p>}
      <div className="grid min-h-0 gap-3 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(13rem,16rem)] lg:grid-rows-[minmax(0,1fr)] lg:gap-4">
        <aside className="min-w-0 self-start rounded-xl border border-ui-border bg-ui-surface lg:col-start-2 lg:row-start-1 lg:max-h-full lg:overflow-y-auto">
          <button type="button" aria-expanded={showSelector || !isSheetReady} aria-controls="score-sheet-selector"
            className={`${workspaceControlClass} ${isSheetReady ? "" : "!hidden"} w-full !justify-start border-0 text-ui-fg lg:hidden`}
            onClick={() => setShowSelector(!showSelector)}
          >
            {showSelector ? "Hide score sheet choices" : "Change score sheet"}
          </button>
          <div id="score-sheet-selector" className={`${showSelector || !isSheetReady ? "block" : "hidden"} space-y-3 p-3 lg:block lg:p-4`}>
            <h2 className="border-b border-ui-border pb-2 text-lg font-extrabold tracking-tight">Choose a score sheet</h2>
            <AdminSelectionBar
              sessions={sessions}
              terms={terms}
              classes={classes}
              subjects={subjects}
              selection={selection}
              isLoadingSessions={isLoadingSessions}
              isLoadingTerms={isLoadingTerms}
              isLoadingClasses={isLoadingClasses}
              isLoadingSubjects={isLoadingSubjects}
              onBeforeSelectionChange={handleBeforeSelectionChange}
            />
          </div>
          {isSheetReady && roster.length > 0 && (
            <div className="hidden border-t border-ui-border p-4 lg:block">
              <h2 className="mb-2 text-base font-extrabold tracking-tight">Jump to student</h2>
              <button type="button" className={`${workspaceControlClass} w-full`} onClick={() => setStudentSearch("")}>Find student</button>
            </div>
          )}
        </aside>

        <div className="flex min-h-0 min-w-0 flex-col lg:col-start-1 lg:row-start-1">
          <div className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:flex-1">

            {modeNotice && (
              <div className="rounded-lg border border-status-warning-border bg-status-warning-bg px-5 py-3">
                 <p className="mb-0.5 text-xs font-extrabold text-status-warning-fg">Preview</p>
                 <p className="text-sm font-bold text-status-warning-fg">{modeNotice}</p>
              </div>
            )}

            {draftHasMissingBaseline && <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">This saved draft cannot be matched to the latest scores. Discard it, check the current scores, and re-enter your changes.</div>}

            {showErrorBanner && extraErrorSummaries.length > 0 && <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">{extraErrorSummaries.map((error, index) => <p key={index}>{error.studentName}: {error.message}</p>)}</div>}

            {policyChanged && <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">The scoring policy changed while this draft was unsaved. Check every score against the new limits before saving. <button type="button" className="underline font-bold" onClick={() => setReviewedPolicyStamp(policyStamp)}>I reviewed this draft</button></div>}

            {editingState && editingState.hasPolicy && (
               <div className={`rounded-lg border px-5 py-3 flex items-center justify-between ${
                editingState.canEdit ? "border-ui-border bg-ui-surface-subtle" : "border-status-warning-border bg-status-warning-bg"
              }`}>
                <div className="flex items-center gap-4">
                   <div className={`w-2 h-2 rounded-full ${editingState.canEdit ? "bg-status-success-border" : "bg-status-warning-border"}`} />
                   <p className={`text-[13px] font-bold ${editingState.canEdit ? "text-ui-fg-muted" : "text-status-warning-fg"}`}>
                     {editingState.message}
                   </p>
                </div>
              </div>
            )}

            {subjectUnavailable ? (
              <p role="status" className="rounded-lg border border-ui-border bg-ui-surface-subtle p-6 text-sm text-ui-fg">Choose an available subject from the selector to load a score sheet.</p>
            ) : isLoadingSubjects && selection.subjectId ? (
              <p role="status" className="p-6 text-sm text-ui-fg-muted">Loading available subjects...</p>
            ) : isLoadingSheet ? (
              <div className="flex flex-col items-center justify-center py-24 space-y-4">
                <div className="w-10 h-10 border-4 border-ui-border border-t-ui-border rounded-full animate-spin" />
                <p className="text-xs font-black uppercase tracking-widest text-ui-fg-muted">Loading Score Sheet...</p>
              </div>
            ) : !isSheetReady ? (
              <div className="flex flex-col items-center justify-center py-32 rounded-3xl border-2 border-dashed border-ui-border bg-ui-surface-subtle text-center">
                <div className="w-16 h-16 rounded-2xl bg-ui-surface shadow-sm ring-1 ring-ui-accent-fg flex items-center justify-center mb-6">
                   <ChevronLeft className="w-6 h-6 text-ui-fg-muted" />
                </div>
                <h3 className="text-lg font-black tracking-tight text-ui-fg">Select a class and subject</h3>
                <p className="mt-2 text-sm font-bold text-ui-fg-muted max-w-[280px]">
                  Choose a session, term, class, and subject to load the score sheet.
                </p>
              </div>
            ) : roster.length === 0 ? (
              <div className="text-center py-24">
                <p className="text-xl font-black tracking-tighter">No enrolled students</p>
                <p className="text-sm font-bold text-ui-fg-muted mt-2 max-w-sm mx-auto">
                  This class currently has no students registered for this session and term.
                </p>
              </div>
            ) : (
              <AdminRosterGrid
                roster={roster}
                highlightedStudentId={highlightedStudentId}
                examInputMode={examInputMode}
                gradingBands={sheetData?.gradingBands ?? []}
                policy={sheetData?.settings?.examRawMax !== undefined ? { ...sheetData.settings, examRawMax: sheetData.settings.examRawMax } : undefined}
                draftScores={draftScores}
                validationErrors={validationErrors}
                recordErrors={recordErrors}
                sessionId={selection.sessionId ?? ""}
                termId={selection.termId ?? ""}
                classId={selection.classId ?? ""}
                isEditable={editingState?.canEdit ?? true}
                onScoreChange={handleScoreChange}
              />
            )}
          </div>

          {clearedScoreCount > 0 ? (
            <div className="fixed bottom-24 left-1/2 z-[60] w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-ui-border bg-ui-surface px-4 py-3 shadow-2xl">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-black text-ui-fg">{clearedScoreCount} saved score{clearedScoreCount === 1 ? "" : "s"} cleared</p>
                  <p className="text-xs font-medium text-ui-fg-muted">Previous values are kept until you save. Restore them or enter new scores.</p>
                </div>
                <button
                  type="button"
                  onClick={handleRestoreClearedScores}
                  className="rounded-xl bg-ui-accent px-4 py-2 text-xs font-black uppercase tracking-wider text-ui-accent-contrast hover:bg-ui-accent"
                >
                  Restore previous values
                </button>
              </div>
            </div>
          ) : null}

          {isSheetReady && roster.length > 0 && (
            <div className="sticky bottom-0 z-30 rounded-b-xl border border-ui-border bg-ui-surface p-3">
                <AdminSaveActionBar
                  hasUnsavedChanges={hasUnsavedChanges}
                  hasValidationErrors={hasAnyErrors(validationErrors)}
                  errorCount={countErrors(validationErrors)}
                  onSave={handleSave}
                  findStudent={<button type="button" className={`${workspaceControlClass} lg:hidden`} onClick={() => setStudentSearch("")}>Find student</button>}
                  onCancel={handleCancel}
                  dirtyCount={draftScores.size}
                  isEditingLocked={!(editingState?.canEdit ?? true)}
                  lockMessage={editingState?.message}
                />
            </div>
          )}
        </div>
      </div>
      {studentSearch !== null && (
        <WorkspaceDialog title="Find student" description="Jump to a student without leaving this score sheet." onClose={() => setStudentSearch(null)}>
          <input type="search" aria-label="Student name" placeholder="Search by name" value={studentSearch} onChange={(event) => setStudentSearch(event.target.value)} className={workspaceInputClass} />
          {matchingStudents.length ? <ul className="mt-2 max-h-[50dvh] divide-y divide-ui-border overflow-y-auto">
            {matchingStudents.map((student) => (
              <li key={student.studentId}>
                <button type="button" className="min-h-11 w-full rounded-lg px-2 text-left text-sm font-bold hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-ui-accent-fg"
                  onClick={() => { pendingStudentJump.current = student.studentId; setStudentSearch(null); }}>
                  {humanNameFinalStrict(student.studentName)}
                </button>
              </li>
            ))}
          </ul> : <p role="status" className="py-3 text-sm text-ui-fg-muted">No students match that name.</p>}
        </WorkspaceDialog>
      )}
    </div>
  );
}
