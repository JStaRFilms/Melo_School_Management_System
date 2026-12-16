"use client";

import { scoreRowPolicy } from "@school/shared/exam-recording";
import { PageHeader, WorkspacePanel } from "@school/ui";

import {
countErrors,
hasAnyErrors,
validateField,
} from "@/lib/exam-helpers";
import { humanNameFinalStrict } from "@/lib/human-name";
import type {
ExamEntrySheetResponse,
Id,
ScoreField,
SelectionState,
SelectorOption,
UpsertResponse,
ValidationErrors,
} from "@/lib/types";
import type { ExamInputMode } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { scoreSheetDraftKey, useScoreSheetDraft, readScoreSheetPolicyStamp, writeScoreSheetPolicyStamp, scoreRowBaseline } from "@school/shared/drafts";
import type { ScoreRowBaseline } from "@school/shared/drafts";
import { useCallback,useEffect,useMemo,useState } from "react";
import { EmptyRoster } from "./EmptyRoster";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { RosterGrid } from "./RosterGrid";
import { SaveActionBar } from "./SaveActionBar";
import { SelectionBar } from "./SelectionBar";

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

const TEACHER_EXAM_ENTRY_SAVE_BLOCKED_TOAST_ID =
  "teacher-exam-entry-save-blocked";
const TEACHER_EXAM_ENTRY_PARTIAL_SAVE_TOAST_ID =
  "teacher-exam-entry-partial-save";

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

interface ExamEntryWorkspaceProps {
  selection: SelectionState;
  schoolId?: string;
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

export function ExamEntryWorkspace({
  selection,
  schoolId = "preview",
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
}: ExamEntryWorkspaceProps) {
  const isSheetReady = Boolean(
    selection.sessionId &&
      selection.termId &&
      selection.classId &&
      selection.subjectId
  );

  const draftKey = scoreSheetDraftKey(schoolId, selection.sessionId, selection.termId, selection.classId, selection.subjectId);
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
      const isClearingSavedScore = field !== "examRawScore" && value === null && previousValue !== null;

      if (isClearingSavedScore) {
        appToast.info("Saved score cleared", {
          id: "teacher-exam-entry-score-cleared",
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
        id: TEACHER_EXAM_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: "Complete the selectors, then try saving again.",
      });
      throw createHandledSaveError("Complete the selectors before saving.");
    }

    if (policyChanged) {
      throw createHandledSaveError("Review this draft against the current scoring policy before saving.");
    }

    if (!sheetData.editingState.canEdit) {
      appToast.warning("Review required before saving", {
        id: TEACHER_EXAM_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: sheetData.editingState.message,
      });
      throw createHandledSaveError(sheetData.editingState.message);
    }

    if (draftHasMissingBaseline || [...draftScores.keys()].some(studentId => !rosterById.has(studentId))) {
      appToast.warning("Review required before saving", {
        id: TEACHER_EXAM_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: "This saved draft cannot be matched to the latest scores. Discard it, check the current scores, and re-enter your changes.",
      });
      throw createHandledSaveError("Draft has no safe score baseline.");
    }

    const examInputMode: ExamInputMode =
      sheetData.settings?.examInputMode ?? "raw40";
    const scorePolicy = sheetData?.settings?.examRawMax !== undefined ? { ...sheetData.settings, examRawMax: sheetData.settings.examRawMax } : undefined;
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
      setExtraErrorSummaries([]);
      setShowErrorBanner(true);
      appToast.warning("Review required before saving", {
        id: TEACHER_EXAM_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: `${errorCount} field${errorCount === 1 ? " needs" : "s need"} attention. Review the highlighted rows and try again.`,
      });
      throw createHandledSaveError(
        `${errorCount} validation error${errorCount === 1 ? "" : "s"} found`
      );
    }

    const records: SaveArgs["records"] = [];
    const incompleteRows: typeof extraErrorSummaries = [];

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
      } else {
        incompleteRows.push({
          studentName: humanNameFinalStrict(rosterEntry?.studentName ?? "Unknown student"),
          message: "Not saved. Enter the missing CA scores, then save again.",
        });
      }
    }

    if (records.length === 0) {
      setExtraErrorSummaries(incompleteRows);
      setShowErrorBanner(true);
      appToast.warning("Review required before saving", {
        id: TEACHER_EXAM_ENTRY_SAVE_BLOCKED_TOAST_ID,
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

    const erroredStudentIds = new Set(result.errors.map((error) => error.studentId));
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
      setExtraErrorSummaries([
        ...result.errors.map((error) => ({
          studentName: humanNameFinalStrict(rosterById.get(error.studentId)?.studentName ?? "Unknown student"),
          message: error.message,
        })),
        ...incompleteRows,
      ]);
      setShowErrorBanner(true);

      const savedCount = result.updated + result.created;
      if (savedCount > 0) {
        appToast.warning("Partial save completed", {
          id: TEACHER_EXAM_ENTRY_PARTIAL_SAVE_TOAST_ID,
          description: `Saved ${savedCount} record${savedCount === 1 ? "" : "s"}. ${result.errors.length} row${result.errors.length === 1 ? "" : "s"} still need attention.`,
        });
        throw createHandledSaveError(
          `Saved ${savedCount} record${savedCount === 1 ? "" : "s"}, but ${result.errors.length} row${result.errors.length === 1 ? "" : "s"} still need attention.`
        );
      }

      appToast.warning("Save blocked by validation", {
        id: TEACHER_EXAM_ENTRY_SAVE_BLOCKED_TOAST_ID,
        description: result.errors.find(error => error.field === "record")?.message ?? `${result.errors.length} row${result.errors.length === 1 ? " still needs" : "s still need"} attention. Review the highlighted rows and try again.`,
      });
      throw createHandledSaveError("Save blocked by row-level validation errors.");
    }

    setDraftScores(nextDraftScores);
    if (nextDraftScores.size === 0) writeScoreSheetPolicyStamp(draftKey, null);
    setValidationErrors(new Map());
    setRecordErrors(new Map());
    setShowErrorBanner(incompleteRows.length > 0);
    setExtraErrorSummaries(incompleteRows);
    if (incompleteRows.length > 0) {
      const savedCount = result.updated + result.created;
      appToast.warning("Some scores are still unsaved", {
        id: TEACHER_EXAM_ENTRY_PARTIAL_SAVE_TOAST_ID,
        description: `Saved ${savedCount} record${savedCount === 1 ? "" : "s"}. Enter the missing CA scores for the students listed above.`,
      });
      throw createHandledSaveError("Some scores are still unsaved.");
    }
    return result;
  }, [draftScores, draftBaselines, draftHasMissingBaseline, isSheetReady, onSaveRecords, rosterById, selection, sheetData, policyChanged, draftKey, setDraftScores]);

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
      if (!hasUnsavedChanges) {
        return;
      }

      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const handleBeforeSelectionChange = useCallback(() => {
    if (!hasUnsavedChanges) {
      return true;
    }

    return window.confirm(
      "You have unsaved changes. Load a different exam sheet? Your draft will remain available when you return."
    );
  }, [hasUnsavedChanges]);

  const roster = useMemo(() => sheetData?.roster ?? [], [sheetData?.roster]);
  const examInputMode: ExamInputMode =
    sheetData?.settings?.examInputMode ?? "raw40";
  const editingState = sheetData?.editingState;
  return (
    <div className="space-y-6">
      <PageHeader tone="first-bell" eyebrow="Assessments" title="Exam score entry"
        description="Enter continuous assessment and exam scores for your assigned classes." />

      {modeNotice ? (
        <div className="rounded-lg border border-status-warning-border bg-status-warning-bg px-4 py-3 text-sm font-medium text-status-warning-fg">
          {modeNotice}
        </div>
      ) : null}

      <WorkspacePanel title="Choose a score sheet" compact>
        <SelectionBar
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
      </WorkspacePanel>

      {draftHasMissingBaseline && <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">This saved draft cannot be matched to the latest scores. Discard it, check the current scores, and re-enter your changes.</div>}

      {showErrorBanner && extraErrorSummaries.length > 0 && <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">{extraErrorSummaries.map((error, index) => <p key={index}>{error.studentName}: {error.message}</p>)}</div>}

      {policyChanged && <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">The scoring policy changed while this draft was unsaved. Check every score against the new limits before saving. <button type="button" className="underline font-bold" onClick={() => setReviewedPolicyStamp(policyStamp)}>I reviewed this draft</button></div>}

      {editingState?.hasPolicy ? (
        <div
          className={`rounded-lg border px-4 py-3 text-sm font-medium ${
            editingState.canEdit
              ? "border-status-success-border bg-status-success-bg text-status-success-fg"
              : "border-status-warning-border bg-status-warning-bg text-status-warning-fg"
          }`}
        >
          {editingState.message}
        </div>
      ) : null}

      {subjectUnavailable ? (
        <p role="status" className="rounded-lg border border-ui-border bg-ui-surface-subtle p-6 text-sm text-ui-fg">Choose an available subject from the selector to load a score sheet.</p>
      ) : isLoadingSubjects && selection.subjectId ? (
        <p role="status" className="p-6 text-sm text-ui-fg-muted">Loading available subjects...</p>
      ) : isLoadingSheet ? (
        <LoadingSkeleton />
      ) : !isSheetReady ? (
        <EmptyRoster />
      ) : roster.length === 0 ? (
        <EmptyRoster
          message="No Students Found"
          subtext="This class has no students enrolled. Please select a different class."
        />
      ) : (
        <RosterGrid
          roster={roster}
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

      {clearedScoreCount > 0 ? (
        <div className="fixed bottom-24 left-1/2 z-50 w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-ui-border bg-ui-surface px-4 py-3 shadow-2xl">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-black text-ui-fg">{clearedScoreCount} saved score{clearedScoreCount === 1 ? "" : "s"} cleared</p>
              <p className="text-xs font-medium text-ui-fg-muted">Previous values are kept until you save. Restore them or enter new scores.</p>
            </div>
            <button
              type="button"
              onClick={handleRestoreClearedScores}
              className="rounded-xl bg-ui-accent px-4 py-2 text-xs font-black uppercase tracking-wider text-ui-accent-contrast hover:brightness-95"
            >
              Restore previous values
            </button>
          </div>
        </div>
      ) : null}

      {isSheetReady && roster.length > 0 ? (
        <SaveActionBar
          hasUnsavedChanges={hasUnsavedChanges}
          hasValidationErrors={hasAnyErrors(validationErrors)}
          errorCount={countErrors(validationErrors)}
          onSave={handleSave}
          onCancel={handleCancel}
          dirtyCount={draftScores.size}
          isEditingLocked={!(editingState?.canEdit ?? true)}
          lockMessage={editingState?.message}
        />
      ) : null}
    </div>
  );
}
