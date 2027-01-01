"use client";

import { useEffect, useMemo, useState } from "react";
import { useDirtyForm } from "@school/shared/drafts";

import type { SubjectMatrix } from "./types";

export function SubjectSection({
  matrix,
  selectedStudentId,
  isLoading,
  onSave,
}: {
  matrix?: SubjectMatrix;
  selectedStudentId: string | null;
  isLoading: boolean;
  onSave: (subjectIds: string[]) => Promise<void>;
}) {
  const selectedStudent = useMemo(
    () => matrix?.students.find((s) => s._id === selectedStudentId),
    [matrix?.students, selectedStudentId]
  );
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [isExpanded, setIsExpanded] = useState(false);
  const [status, setStatus] = useState<
    | { type: "idle" }
    | { type: "saving" }
    | { type: "success"; message: string }
    | { type: "error"; message: string }
  >({ type: "idle" });

  useEffect(() => {
    const next = selectedStudent?.selectedSubjectIds ?? [];
    setDraftIds(next);
    setSavedIds(next);
    setStatus({ type: "idle" });
  }, [selectedStudent?.selectedSubjectIds, selectedStudentId]);

  useDirtyForm({
    name: "Subject choices",
    isDirty: status.type === "saving" || draftIds.length !== savedIds.length || draftIds.some(id => !savedIds.includes(id)),
    discard: () => {
      if (status.type === "saving") throw new Error("Wait for the subject choices to finish saving.");
      setDraftIds(savedIds);
      setStatus({ type: "idle" });
    },
  });

  const toggle = (id: string) => {
    setDraftIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    );
    if (status.type !== "idle" && status.type !== "saving") {
      setStatus({ type: "idle" });
    }
  };

  const handleSave = async () => {
    if (!selectedStudent) return;
    setStatus({ type: "saving" });
    try {
      await onSave(draftIds);
      setSavedIds(draftIds);
      setStatus({
        type: "success",
        message: `Saved for ${selectedStudent.studentName}.`,
      });
    } catch (err) {
      setStatus({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Unable to save subject changes right now.",
      });
    }
  };

  /* ---- Empty / loading ---- */
  if ((isLoading && !matrix) || !matrix || !selectedStudent) {
    return (
      <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle px-5 py-3 text-center text-sm text-ui-fg-muted">
        {isLoading && !matrix
          ? "Loading subject matrix..."
          : !matrix
            ? "Select a class to load subjects."
            : "Select a student above."}
      </div>
    );
  }

  if (matrix.subjects.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle px-5 py-3 text-center text-sm text-ui-fg-muted">
        No subjects configured for this class yet.
      </div>
    );
  }

  return (
    <div className="bg-ui-surface border border-ui-border rounded-xl overflow-hidden shadow-sm group">
      {/* ---- Accordion pill ---- */}
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full px-5 py-4 cursor-pointer flex items-center justify-between outline-none hover:bg-ui-surface-subtle focus-visible:ring-2 focus-visible:ring-ui-accent-fg transition-colors border-none"
      >
        <div className="flex items-center gap-4">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`text-ui-fg-muted transition-transform duration-200 ${isExpanded ? "rotate-90" : "rotate-0"}`}
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span className="text-xs font-bold uppercase tracking-widest text-ui-fg-muted group-hover:text-ui-fg transition-colors">
            Subjects
          </span>
        </div>
        <span className="text-[11px] font-semibold text-ui-fg">
          <span className="font-bold">{draftIds.length}</span> of {matrix.subjects.length} selected
        </span>
      </button>

      {/* ---- Subject chips (Collapsible) ---- */}
      {isExpanded ? (
        <div className="border-t border-ui-border bg-ui-surface">
          <div className="flex flex-wrap gap-2 px-5 py-5">
            {matrix.subjects.map((sub) => {
              const on = draftIds.includes(sub._id);
              return (
                <button
                  key={sub._id}
                  type="button"
                  onClick={() => toggle(sub._id)}
                  disabled={status.type === "saving"}
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    on
                      ? "border-status-success-border bg-status-success-bg text-status-success-fg hover:bg-status-success-bg"
                      : "border-ui-border bg-ui-surface-subtle text-ui-fg-muted hover:bg-ui-surface-subtle"
                  }`}
                >
                  {sub.name}
                </button>
              );
            })}
          </div>

          {/* ---- Status + save ---- */}
          <div className="flex items-center justify-between border-t border-ui-border px-5 py-3 bg-ui-surface-subtle">
            <div className="text-[11px]">
              {status.type === "success" ? (
                <span className="font-semibold text-status-success-fg">
                  OK {status.message}
                </span>
              ) : status.type === "error" ? (
                <span className="font-semibold text-status-error-fg">
                  {status.message}
                </span>
              ) : null}
            </div>
            <button
              onClick={handleSave}
              disabled={status.type === "saving"}
              className="inline-flex h-8 items-center rounded-lg bg-ui-accent px-4 text-xs font-bold text-ui-accent-contrast transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status.type === "saving" ? "Saving..." : "Save subjects"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
