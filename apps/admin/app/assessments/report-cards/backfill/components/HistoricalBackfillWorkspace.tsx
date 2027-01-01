"use client";

import { useEffect, useMemo, useState } from "react";
import { getUserFacingErrorMessage } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import { WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

export type HistoricalBackfillStudent = {
  studentId: string;
  studentName: string;
  admissionNumber: string;
};

export type HistoricalBackfillSubject = {
  id: string;
  name: string;
};

export type HistoricalBackfillSnapshot = {
  _id: string;
  _creationTime: number;
  schoolId: string;
  sessionId: string;
  termId: string;
  classId: string;
  subjectId: string;
  studentId: string;
  total: number;
  source: "manual_backfill" | "migration_snapshot";
  notes?: string;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
};

export interface HistoricalBackfillWorkspaceProps {
  sessionId: string;
  termId: string;
  classId: string;
  students: HistoricalBackfillStudent[];
  subjects: HistoricalBackfillSubject[];
  existingTotals: HistoricalBackfillSnapshot[];
  onSave: (args: {
    sessionId: string;
    termId: string;
    classId: string;
    entries: Array<{
      studentId: string;
      subjectId: string;
      total: number;
      notes?: string | null;
    }>;
  }) => Promise<{ created: number; updated: number }>;
}

type DraftCell = {
  total: string;
  notes: string;
};

type ValidationIssue = {
  key: string;
  field: keyof DraftCell;
  message: string;
};

function cellKey(studentId: string, subjectId: string) {
  return `${studentId}:${subjectId}`;
}

function formatNumber(value: string) {
  return value.trim();
}

function buildSeedDrafts(
  students: HistoricalBackfillStudent[],
  subjects: HistoricalBackfillSubject[],
  existingTotals: HistoricalBackfillSnapshot[]
) {
  const snapshotMap = new Map<string, HistoricalBackfillSnapshot>();
  for (const snapshot of existingTotals) {
    snapshotMap.set(cellKey(snapshot.studentId, snapshot.subjectId), snapshot);
  }

  const nextDrafts: Record<string, DraftCell> = {};
  for (const student of students) {
    for (const subject of subjects) {
      const key = cellKey(student.studentId, subject.id);
      const snapshot = snapshotMap.get(key);
      nextDrafts[key] = {
        total: snapshot ? String(snapshot.total) : "",
        notes: snapshot?.notes ?? "",
      };
    }
  }

  return nextDrafts;
}

function makeSnapshotMap(existingTotals: HistoricalBackfillSnapshot[]) {
  return new Map(
    existingTotals.map((snapshot) => [cellKey(snapshot.studentId, snapshot.subjectId), snapshot] as const)
  );
}

export function HistoricalBackfillWorkspace({
  sessionId,
  termId,
  classId,
  students,
  subjects,
  existingTotals,
  onSave,
}: HistoricalBackfillWorkspaceProps) {
  const [drafts, setDrafts] = useState(() => buildSeedDrafts(students, subjects, existingTotals));
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const snapshotMap = useMemo(() => makeSnapshotMap(existingTotals), [existingTotals]);

  useEffect(() => {
    setDrafts(buildSeedDrafts(students, subjects, existingTotals));
  }, [existingTotals, students, subjects]);

  const validationIssues = useMemo<ValidationIssue[]>(() => {
    const issues: ValidationIssue[] = [];

    for (const student of students) {
      for (const subject of subjects) {
        const key = cellKey(student.studentId, subject.id);
        const draft = drafts[key];
        const snapshot = snapshotMap.get(key);
        const totalText = formatNumber(draft?.total ?? "");
        const notesText = draft?.notes ?? "";

        if (snapshot && totalText.length === 0) {
          issues.push({
            key,
            field: "total",
            message: "Historical totals cannot be cleared here. Enter a replacement value instead.",
          });
          continue;
        }

        if (totalText.length > 0) {
          const parsed = Number(totalText);
          if (Number.isNaN(parsed)) {
            issues.push({
              key,
              field: "total",
              message: "Enter a valid number between 0 and 100.",
            });
            continue;
          }

          if (parsed < 0 || parsed > 100) {
            issues.push({
              key,
              field: "total",
              message: "Enter a total between 0 and 100.",
            });
            continue;
          }
        }

        if (notesText.length > 500 || (!totalText && notesText.trim())) {
          issues.push({
            key,
            field: "notes",
            message: notesText.length > 500 ? "Notes cannot exceed 500 characters." : "Remove this note if there is no recorded total.",
          });
        }
      }
    }

    return issues;
  }, [drafts, snapshotMap, students, subjects]);

  const issueMap = useMemo(() => {
    return new Map(validationIssues.map((issue) => [issue.key, issue] as const));
  }, [validationIssues]);

  const overwriteCount = useMemo(() => {
    let count = 0;
    for (const student of students) {
      for (const subject of subjects) {
        const key = cellKey(student.studentId, subject.id);
        const draft = drafts[key];
        const snapshot = snapshotMap.get(key);
        if (!snapshot || !draft) continue;
        if (draft.total.trim() === "") continue;
        if (draft.total.trim() !== String(snapshot.total) || (draft.notes ?? "") !== (snapshot.notes ?? "")) {
          count += 1;
        }
      }
    }
    return count;
  }, [drafts, snapshotMap, students, subjects]);

  const hasUnsavedChanges = useMemo(() => {
    for (const student of students) {
      for (const subject of subjects) {
        const key = cellKey(student.studentId, subject.id);
        const draft = drafts[key];
        const snapshot = snapshotMap.get(key);
        const total = draft?.total.trim() ?? "";
        const notes = draft?.notes ?? "";
        const snapshotTotal = snapshot ? String(snapshot.total) : "";
        const snapshotNotes = snapshot?.notes ?? "";

        if (total !== snapshotTotal || notes !== snapshotNotes) {
          return true;
        }
      }
    }

    return false;
  }, [drafts, snapshotMap, students, subjects]);

  const handleCellChange = (studentId: string, subjectId: string, field: keyof DraftCell, value: string) => {
    setDrafts((current) => ({
      ...current,
      [cellKey(studentId, subjectId)]: {
        total: current[cellKey(studentId, subjectId)]?.total ?? "",
        notes: current[cellKey(studentId, subjectId)]?.notes ?? "",
        [field]: value,
      },
    }));
    setSaveError(null);
    setSaveSuccess(null);
  };

  const handleDiscard = () => {
    setDrafts(buildSeedDrafts(students, subjects, existingTotals));
    setSaveError(null);
    setSaveSuccess(null);
  };

  useDirtyForm({
    name: "Historical totals", isDirty: isSaving || (hasUnsavedChanges && !saveSuccess),
    discard: () => { if (isSaving) throw new Error("Wait for the historical totals to finish saving."); handleDiscard(); },
  });

  const handleSave = async () => {
    if (!hasUnsavedChanges || validationIssues.length > 0 || isSaving || saveSuccess) return;

    const entries = [] as Array<{
      studentId: string;
      subjectId: string;
      total: number;
      notes?: string | null;
    }>;

    for (const student of students) {
      for (const subject of subjects) {
        const key = cellKey(student.studentId, subject.id);
        const draft = drafts[key];
        const totalText = draft?.total.trim() ?? "";
        if (!totalText) continue;

        entries.push({
          studentId: student.studentId,
          subjectId: subject.id,
          total: Number(totalText),
          notes: draft?.notes.trim() ? draft.notes.trim() : null,
        });
      }
    }

    if (entries.length === 0) {
      setSaveError("Enter at least one historical total before saving.");
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(null);

    try {
      const result = await onSave({ sessionId, termId, classId, entries });
      setSaveSuccess(`Saved ${result.created} new and ${result.updated} updated historical total${result.created + result.updated === 1 ? "" : "s"}.`);
      setDrafts((current) => {
        const next = { ...current };
        for (const entry of entries) {
          const key = cellKey(entry.studentId, entry.subjectId);
          next[key] = {
            total: String(entry.total),
            notes: entry.notes ?? "",
          };
        }
        return next;
      });
    } catch (error) {
      setSaveError(getUserFacingErrorMessage(error, "Unable to save historical totals."));
    } finally {
      setIsSaving(false);
    }
  };

  if (!students.length || !subjects.length) {
    return <p className="text-sm text-ui-fg-muted">
      {!students.length ? "No students are enrolled in this class for the selected period." : "No subjects are assigned to this class."}
    </p>;
  }

  return (
    <form className="space-y-3 rounded-xl border border-ui-border bg-ui-surface p-3.5 sm:p-5"
      onSubmit={(event) => { event.preventDefault(); void handleSave(); }} noValidate>
      <p className="text-sm text-ui-fg-muted">Enter recorded totals only. Leave missing scores blank. Saving does not change CA or exam scores.</p>
      <WorkspacePanel title="Historical class totals">
        <fieldset disabled={isSaving} className="min-w-0 divide-y divide-ui-border">
          <legend className="sr-only">Recorded subject totals</legend>
          {students.map((student) => (
            <section key={student.studentId}>
              <div className="border-b border-ui-border bg-ui-surface-subtle px-3.5 py-2 sm:px-5">
                <h3 className="break-words text-sm font-bold">{student.studentName}</h3>
                <p className="text-xs text-ui-fg-muted">{student.admissionNumber}</p>
              </div>
              <div className="divide-y divide-ui-border">
                {subjects.map((subject) => {
                  const key = cellKey(student.studentId, subject.id);
                  const draft = drafts[key] ?? { total: "", notes: "" };
                  const snapshot = snapshotMap.get(key);
                  const issue = issueMap.get(key);
                  const changed = snapshot && (draft.total.trim() !== String(snapshot.total) || draft.notes !== (snapshot.notes ?? ""));
                  const fieldLabel = `${student.studentName}, ${subject.name}`;
                  return (
                    <div key={subject.id} className="grid gap-2 px-3.5 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] sm:items-start sm:px-5">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-bold">{subject.name}</p>
                        {snapshot && <p className="text-xs text-ui-fg-muted">
                          Saved: {snapshot.total} ({snapshot.source === "manual_backfill" ? "manual entry" : "imported"})
                        </p>}
                        {!saveSuccess && changed && <p className="text-xs font-semibold text-ui-fg-muted">Unsaved change</p>}
                      </div>
                      <label className="grid min-w-0 gap-1 text-xs font-bold">
                        Recorded total / 100
                        <input type="number" min={0} max={100} step="any" inputMode="decimal" value={draft.total}
                          aria-label={`Recorded total for ${fieldLabel}`}
                          aria-invalid={issue?.field === "total"}
                          aria-describedby={issue?.field === "total" ? `total-error-${key}` : undefined}
                          onChange={(event) => handleCellChange(student.studentId, subject.id, "total", event.target.value)}
                          className={`${workspaceInputClass} aria-[invalid=true]:border-status-error-border`}
                          placeholder="Not recorded" />
                        {issue?.field === "total" && <span id={`total-error-${key}`} className="font-normal text-status-error-fg">{issue.message}</span>}
                      </label>
                      <label className="grid min-w-0 gap-1 text-xs font-bold">
                        Audit note (optional)
                        <input type="text" value={draft.notes} maxLength={500}
                          aria-label={`Audit note for ${fieldLabel}`}
                          aria-invalid={issue?.field === "notes"}
                          aria-describedby={issue?.field === "notes" ? `note-error-${key}` : undefined}
                          onChange={(event) => handleCellChange(student.studentId, subject.id, "notes", event.target.value)}
                          className={`${workspaceInputClass} aria-[invalid=true]:border-status-error-border`} />
                        {issue?.field === "notes" && <span id={`note-error-${key}`} className="font-normal text-status-error-fg">{issue.message}</span>}
                      </label>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </fieldset>
      </WorkspacePanel>
      <div className="flex flex-col gap-2 border-t border-ui-border pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          {validationIssues.length > 0 && <p role="alert" className="text-sm text-status-error-fg">Fix the highlighted fields before saving.</p>}
          {saveError && <p role="alert" className="text-sm text-status-error-fg">{saveError}</p>}
          {saveSuccess ? <p role="status" className="text-sm text-status-success-fg">{saveSuccess}</p>
            : overwriteCount > 0 && <p className="text-sm text-ui-fg-muted">
              Changes to {overwriteCount} saved {overwriteCount === 1 ? "entry" : "entries"} will replace the previous values.
            </p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspaceControlClass} onClick={handleDiscard}
            disabled={isSaving || Boolean(saveSuccess) || !hasUnsavedChanges}>Discard changes</button>
          <button type="submit" className={workspacePrimaryClass}
            disabled={isSaving || Boolean(saveSuccess) || !hasUnsavedChanges || validationIssues.length > 0}>
            {isSaving ? "Saving…" : "Save totals"}
          </button>
        </div>
      </div>
    </form>
  );
}
