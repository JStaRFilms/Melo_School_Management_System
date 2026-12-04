"use client";

import { scoreRowPolicy } from "@school/shared/exam-recording";

import { AdminHeader } from "@/components/ui/AdminHeader";
import { isConvexConfigured } from "@/convex-runtime";
import { useAuth } from "@/AuthProvider";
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
import { useCallback,useEffect,useMemo,useState } from "react";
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
  const { session, workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : null;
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
  return <LiveAdminScoreEntryPage key={schoolId} schoolId={schoolId} selection={selection} studentId={studentId} draftScope={draftScope} />;
}

function LiveAdminScoreEntryPage({
  schoolId, selection, studentId, draftScope,
}: {
  schoolId: Id<"schools">;
  selection: SelectionState;
  studentId: string | null;
  draftScope: string;
}) {
  const sessions = useQuery(
    "functions/academic/adminSelectors:getAdminSessions" as never,
    { schoolId } as never
  ) as SelectorOption[] | undefined;
  const terms = useQuery(
    "functions/academic/adminSelectors:getTermsBySession" as never,
    selection.sessionId
      ? ({ schoolId, sessionId: selection.sessionId } as never)
      : ("skip" as never)
  ) as SelectorOption[] | undefined;
  const classes = useQuery(
    "functions/academic/adminSelectors:getAllClasses" as never,
    { schoolId } as never
  ) as SelectorOption[] | undefined;
  const subjects = useQuery(
    "functions/academic/adminSelectors:getSubjectsByClass" as never,
    selection.classId
      ? ({ schoolId, classId: selection.classId } as never)
      : ("skip" as never)
  ) as SelectorOption[] | undefined;
  const entryMode = useQuery("functions/academic/narrativeReports:getEntryClassMode" as never,
    selection.classId && selection.sessionId ? { schoolId, classId: selection.classId, sessionId: selection.sessionId } as never : "skip") as { mode: "graded" | "narrative"; canEnterNarrative: boolean } | undefined;
  const isSelectedSubjectAvailable = Boolean(
    selection.subjectId && subjects?.some((subject) => subject.id === selection.subjectId)
  );
  const subjectUnavailable = Boolean(selection.subjectId && subjects && !isSelectedSubjectAvailable);
  const isSheetReady = Boolean(
    selection.sessionId &&
      selection.termId &&
      selection.classId &&
      selection.subjectId &&
      isSelectedSubjectAvailable && entryMode?.mode === "graded"
  );
  const [refreshKey, setRefreshKey] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    if (!isSheetReady) return;
    const timer = window.setInterval(() => setRefreshKey(Math.floor(Date.now() / 60_000)), 60_000);
    return () => window.clearInterval(timer);
  }, [isSheetReady]);
  const sheetData = useQuery(
    "functions/academic/assessmentRecords:getExamEntrySheet" as never,
    isSheetReady
      ? ({
          schoolId,
          refreshKey,
          sessionId: selection.sessionId,
          termId: selection.termId,
          classId: selection.classId,
          subjectId: selection.subjectId,
        } as never)
      : ("skip" as never)
  ) as ExamEntrySheetResponse | undefined;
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
      }>;
    }) =>
      (await upsertAssessmentRecordsBulk({ ...args, schoolId } as never)) as UpsertResponse,
    [upsertAssessmentRecordsBulk, schoolId]
  );

  if (selection.classId && selection.sessionId && entryMode === undefined) return <p role="status">Checking reporting mode...</p>;
  if (entryMode?.mode === "narrative") return entryMode.canEnterNarrative
    ? <LiveNarrativeEntry selection={selection} schoolId={schoolId} />
    : <p role="alert" className="p-6">Subject comments are unavailable for your account or this class. Ask a school admin to check your report preview permission and class assignment.</p>;
  return (
    <AdminScoreEntryContent
      selection={selection}
      draftScope={draftScope}
      highlightedStudentId={studentId}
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
      const isClearingSavedScore = value === null && previousValue !== null;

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
      for (const field of ["ca1", "ca2", "ca3", "examRawScore"] as ScoreField[]) {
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
        for (const field of ["ca1", "ca2", "ca3", "examRawScore"] as ScoreField[]) {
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
        if (value === undefined) {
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
      const ca1 = scores.ca1 ?? rosterEntry?.assessmentRecord?.ca1 ?? null;
      const ca2 = scores.ca2 ?? rosterEntry?.assessmentRecord?.ca2 ?? null;
      const ca3 = scores.ca3 ?? rosterEntry?.assessmentRecord?.ca3 ?? null;
      const examRawScore =
        scores.examRawScore ??
        rosterEntry?.assessmentRecord?.examRawScore ??
        null;

      if (
        ca1 !== null &&
        ca2 !== null &&
        ca3 !== null &&
        examRawScore !== null
      ) {
        records.push({ studentId, ca1, ca2, ca3, examRawScore, expectedRow: draftBaselines.get(studentId)! });
      }
    }

    if (records.length === 0) {
      appToast.warning("Review required before saving", {
        id: ADMIN_RESULTS_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: "Complete at least one full row, then try saving again.",
      });
      throw createHandledSaveError("No complete rows to save yet.");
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
  const examInputMode: ExamInputMode =
    sheetData?.settings?.examInputMode ?? "raw40";
  const editingState = sheetData?.editingState;
    const selectedSubjectName = humanNameFinal(
    subjects.find((subject) => subject.id === selection.subjectId)?.name ??
      "Score Entry"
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
  const sheetLabel = `${selectedSubjectName} \u2022 ${selectedClassName}`;
  return (
    <div className="lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col bg-slate-50">
      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 5px;
          height: 5px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: transparent;
          border-radius: 10px;
        }
        .custom-scrollbar:hover::-webkit-scrollbar-thumb {
          background: rgba(15, 23, 42, 0.15);
        }
      `}</style>

      <div className="flex flex-col lg:flex-row-reverse flex-1 min-h-0">
        {/* Sidebar Bucket: Control Center */}
        <aside className="w-full lg:w-[320px] lg:h-full lg:overflow-y-auto border-l border-slate-200 bg-slate-50/50 shrink-0 z-20">
          <div className="p-6 space-y-6">
            <div className="pb-4">
               <h4 className="text-[10px] font-black uppercase tracking-[0.25em] text-slate-400 mb-1 leading-none">Score Entry</h4>
               <h2 className="text-lg font-black tracking-tight text-slate-950">Entry Selector</h2>
            </div>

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
        </aside>

        {/* Main Bucket: Score Sheet */}
        <main className="flex-1 lg:h-full lg:overflow-y-auto custom-scrollbar relative bg-white">
          <div className="max-w-[1280px] mx-auto px-6 py-8 md:px-12 md:py-10 space-y-6 pb-32">
            <AdminHeader
              title={selectedSubjectName}
              label="Class Score Sheet"
              description={`${selectedClassName} \u2022 ${selectedTermName} \u2022 ${selectedSessionName}`}
              className="!gap-2"
            />

            {modeNotice && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-5 py-3">
                 <p className="text-[9px] font-black uppercase tracking-widest text-amber-900/50 mb-0.5">Preview Mode</p>
                 <p className="text-sm font-bold text-amber-900/80">{modeNotice}</p>
              </div>
            )}

            {draftHasMissingBaseline && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">This saved draft cannot be matched to the latest scores. Discard it, check the current scores, and re-enter your changes.</div>}

            {showErrorBanner && extraErrorSummaries.length > 0 && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{extraErrorSummaries.map((error, index) => <p key={index}>{error.studentName}: {error.message}</p>)}</div>}

            {policyChanged && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">The scoring policy changed while this draft was unsaved. Check every score against the new limits before saving. <button type="button" className="underline font-bold" onClick={() => setReviewedPolicyStamp(policyStamp)}>I reviewed this draft</button></div>}

            {editingState && editingState.hasPolicy && (
               <div className={`rounded-lg border px-5 py-3 flex items-center justify-between ${
                editingState.canEdit ? "border-slate-100 bg-slate-50/50" : "border-amber-100 bg-amber-50/50"
              }`}>
                <div className="flex items-center gap-4">
                   <div className={`w-2 h-2 rounded-full ${editingState.canEdit ? "bg-emerald-500" : "bg-amber-500"}`} />
                   <p className={`text-[13px] font-bold ${editingState.canEdit ? "text-slate-600" : "text-amber-950"}`}>
                     {editingState.message}
                   </p>
                </div>
              </div>
            )}

            {subjectUnavailable ? (
              <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-sm text-slate-700">Choose an available subject from the selector to load a score sheet.</p>
            ) : isLoadingSubjects && selection.subjectId ? (
              <p role="status" className="p-6 text-sm text-slate-600">Loading available subjects...</p>
            ) : isLoadingSheet ? (
              <div className="flex flex-col items-center justify-center py-24 space-y-4">
                <div className="w-10 h-10 border-4 border-slate-200 border-t-slate-950 rounded-full animate-spin" />
                <p className="text-xs font-black uppercase tracking-widest text-slate-400">Loading Score Sheet...</p>
              </div>
            ) : !isSheetReady ? (
              <div className="flex flex-col items-center justify-center py-32 rounded-3xl border-2 border-dashed border-slate-100 bg-slate-50/50 text-center">
                <div className="w-16 h-16 rounded-2xl bg-white shadow-sm ring-1 ring-slate-900/5 flex items-center justify-center mb-6">
                   <ChevronLeft className="w-6 h-6 text-slate-300" />
                </div>
                <h3 className="text-lg font-black tracking-tight text-slate-950">Select a class and subject</h3>
                <p className="mt-2 text-sm font-bold text-slate-400 max-w-[280px]">
                  Choose a session, term, class, and subject from the panel on the right to load the score sheet.
                </p>
              </div>
            ) : roster.length === 0 ? (
              <div className="text-center py-24">
                <p className="text-xl font-black tracking-tighter">No Active Enrollment</p>
                <p className="text-sm font-bold text-slate-400 mt-2 max-w-sm mx-auto">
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
                sheetLabel={sheetLabel}
                sessionId={selection.sessionId ?? ""}
                termId={selection.termId ?? ""}
                classId={selection.classId ?? ""}
                isEditable={editingState?.canEdit ?? true}
                onScoreChange={handleScoreChange}
              />
            )}
          </div>

          {clearedScoreCount > 0 ? (
            <div className="fixed bottom-24 left-1/2 z-[60] w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xl">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-black text-slate-950">{clearedScoreCount} saved score{clearedScoreCount === 1 ? "" : "s"} cleared</p>
                  <p className="text-xs font-medium text-slate-500">Previous values are kept until you save. Restore them or enter new scores.</p>
                </div>
                <button
                  type="button"
                  onClick={handleRestoreClearedScores}
                  className="rounded-xl bg-slate-950 px-4 py-2 text-xs font-black uppercase tracking-wider text-white hover:bg-slate-800"
                >
                  Restore previous values
                </button>
              </div>
            </div>
          ) : null}

          {isSheetReady && roster.length > 0 && (
            <div className="sticky bottom-0 left-0 right-0 p-3 sm:p-6 bg-white/90 backdrop-blur-md border-t border-slate-200 z-50 shadow-[0_-8px_32px_rgba(0,0,0,0.05)]">
              <div className="max-w-[1400px] mx-auto flex items-center justify-between">
                <AdminSaveActionBar
                  hasUnsavedChanges={hasUnsavedChanges}
                  hasValidationErrors={hasAnyErrors(validationErrors)}
                  errorCount={countErrors(validationErrors)}
                  onSave={handleSave}
                  onCancel={handleCancel}
                  dirtyCount={draftScores.size}
                  isEditingLocked={!(editingState?.canEdit ?? true)}
                  lockMessage={editingState?.message}
                />
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
