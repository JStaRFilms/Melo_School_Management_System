"use client";

import { useEffect, useRef, useState } from "react";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import type { ReportCardSheetData } from "@school/shared";

export function CommentSection({
  reportCard,
  isLoading,
  canEditHeadTeacherComment,
  onSave,
}: {
  reportCard?: ReportCardSheetData;
  isLoading: boolean;
  canEditHeadTeacherComment: boolean;
  onSave: (payload: {
    classTeacherComment: string | null;
    headTeacherComment?: string | null;
  }) => Promise<void>;
}) {
  const [classDraft, setClassDraft] = useState("");
  const [headDraft, setHeadDraft] = useState("");
  const [status, setStatus] = useState<
    | { type: "idle" }
    | { type: "saving" }
    | { type: "success" }
    | { type: "error"; message: string }
  >({ type: "idle" });

  const initialClassVal = reportCard?.classTeacherComment || "";
  const authorityTitle = reportCard?.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE;
  const initialHeadVal = reportCard?.headTeacherComment || "";
  const txRef = useRef<number | null>(null);

  useEffect(() => {
    setClassDraft(initialClassVal);
    setHeadDraft(initialHeadVal);
    setStatus({ type: "idle" });
  }, [
    initialClassVal,
    initialHeadVal,
    reportCard?.student._id,
    reportCard?.sessionName,
    reportCard?.termName,
  ]);

  const handleChange = (type: "class" | "head", value: string) => {
    const next = value.slice(0, 1000);
    if (type === "class") setClassDraft(next);
    if (type === "head") setHeadDraft(next);

    if (txRef.current) clearTimeout(txRef.current);

    setStatus({ type: "saving" });
    txRef.current = window.setTimeout(async () => {
      try {
        await onSave({
          classTeacherComment:
            type === "class" ? next || null : classDraft || null,
          headTeacherComment:
            type === "head" ? next || null : headDraft || null,
        });
        setStatus({ type: "success" });
        setTimeout(() => setStatus({ type: "idle" }), 2000);
      } catch (err) {
        setStatus({
          type: "error",
          message:
            err instanceof Error ? err.message : "Failed to save comment",
        });
      }
    }, 1200);
  };

  /* ---- Loading state ---- */
  if (isLoading || !reportCard) {
    return (
      <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle px-5 py-6 text-center text-sm text-ui-fg-muted">
        Select a student above to write comments.
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      {/* ---- Head Teacher Comment ---- */}
      {canEditHeadTeacherComment ? (
        <div className="flex flex-col rounded-xl border border-ui-border bg-ui-surface p-5 shadow-sm overflow-hidden">
          <div className="mb-3 flex items-center justify-between">
            <label className="text-[10px] font-bold uppercase tracking-widest text-ui-fg-muted">
              {authorityTitle} comment
            </label>

            {/* Inline Saving Status */}
            <div className="text-[10px] h-4 font-bold uppercase tracking-wider">
              {status.type === "saving" && (
                <span className="animate-pulse text-ui-fg-muted">Saving...</span>
              )}
              {status.type === "success" && (
                <span className="text-status-success-fg">Saved</span>
              )}
              {status.type === "error" && (
                <span className="text-status-error-fg" title={status.message}>
                  Error
                </span>
              )}
            </div>
          </div>

          <textarea
            value={headDraft}
            onChange={(e) => handleChange("head", e.target.value)}
            placeholder="Enter head teacher comments..."
            className="min-h-[120px] w-full resize-y rounded-xl border border-ui-border bg-ui-surface p-4 text-[13px] font-medium leading-relaxed text-ui-fg shadow-sm transition placeholder:text-ui-fg-muted focus:border-ui-border focus:ring-1 focus:ring-ui-accent-fg outline-none"
          />

          {/* Action bar / Character count */}
          <div className="mt-3 flex items-center justify-between">
            <span
              className={`text-[10px] font-bold tracking-widest ${
                headDraft.length >= 1000 ? "text-status-error-fg" : "text-ui-fg-muted"
              }`}
            >
              {headDraft.length}/1000
            </span>
            {headDraft !== initialHeadVal && status.type !== "saving" && (
              <button
                type="button"
                onClick={() => {
                  setHeadDraft(initialHeadVal);
                  setStatus({ type: "idle" });
                }}
                className="text-[11px] font-semibold text-ui-fg-muted transition hover:text-ui-fg"
              >
                Revert
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="relative flex flex-col overflow-hidden rounded-xl border border-ui-border bg-ui-surface-subtle p-4">
          <div className="absolute left-0 top-0 h-full w-1 bg-ui-surface-subtle" />
          <label className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-ui-fg-muted">
            {authorityTitle} comment
          </label>
          <p className="text-[13px] font-medium leading-relaxed text-ui-fg-muted">
            {reportCard.headTeacherComment ||
              "No comment provided yet by the head teacher."}
          </p>
        </div>
      )}

      {/* ---- Class Teacher Comment ---- */}
      <div className="flex flex-col rounded-xl border border-ui-border bg-ui-surface p-5 shadow-sm overflow-hidden">
        <div className="mb-3 flex items-center justify-between">
          <label className="text-[10px] font-bold uppercase tracking-widest text-ui-fg-muted">
            Class Teacher Comment
          </label>

          {/* Inline Saving Status */}
          <div className="text-[10px] h-4 font-bold uppercase tracking-wider">
            {status.type === "saving" && (
              <span className="animate-pulse text-ui-fg-muted">Saving...</span>
            )}
            {status.type === "success" && (
              <span className="text-status-success-fg">Saved</span>
            )}
            {status.type === "error" && (
              <span className="text-status-error-fg" title={status.message}>
                Error Saving
              </span>
            )}
          </div>
        </div>

        <textarea
          value={classDraft}
          onChange={(e) => handleChange("class", e.target.value)}
          placeholder="Enter comments about this student's performance..."
          className="min-h-[120px] w-full resize-y rounded-xl border border-ui-border bg-ui-surface p-4 text-[13px] font-medium leading-relaxed text-ui-fg shadow-sm transition placeholder:text-ui-fg-muted focus:border-ui-border focus:ring-1 focus:ring-ui-accent-fg outline-none"
        />

        {/* Action bar / Character count */}
        <div className="mt-3 flex items-center justify-between">
          <span
            className={`text-[10px] font-bold tracking-widest ${
              classDraft.length >= 1000 ? "text-status-error-fg" : "text-ui-fg-muted"
            }`}
          >
            {classDraft.length}/1000
          </span>
          {classDraft !== initialClassVal && status.type !== "saving" && (
            <button
              type="button"
              onClick={() => {
                setClassDraft(initialClassVal);
                setStatus({ type: "idle" });
              }}
              className="text-[11px] font-semibold text-ui-fg-muted transition hover:text-ui-fg"
            >
              Revert
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
