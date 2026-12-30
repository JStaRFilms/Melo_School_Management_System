"use client";

import { useState } from "react";
import { appToast } from "@school/shared/toast";
import { useMutation } from "convex/react";
import { StatusBadge, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { ReviewDialog } from "./ClassReleasePanel";

export function ReleasePauseControl({
  schoolId,
  school,
  paused,
  reason,
  updatedAt,
  canManage,
  transition,
  onTransition,
}: {
  schoolId: Id<"schools">;
  school: string;
  paused: boolean;
  reason: string | null;
  updatedAt: number | null;
  canManage: boolean;
  transition: boolean;
  onTransition: (next: boolean | null) => void;
}) {
  const setPaused = useMutation(api.functions.academic.resultPublication.setReleasesPaused);
  const [open, setOpen] = useState(false);
  const [explanation, setExplanation] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const next = !paused;
  const trimmedLength = explanation.trim().length;

  const close = () => {
    if (pending) return;
    setOpen(false);
    setExplanation("");
    setConfirmed(false);
    setError("");
  };

  function closeAfterSuccess() {
    setOpen(false);
    setExplanation("");
    setConfirmed(false);
  }

  return (
    <div aria-label="School release status" role="group" className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={paused ? "Release paused" : "Release open"} tone={paused ? "warning" : "success"}
          borderStyle={paused ? "dashed" : "solid"} />
        {canManage && <button type="button" className={workspaceControlClass} disabled={transition || pending}
          onClick={() => setOpen(true)}>{paused ? "Resume releases" : "Pause releases"}</button>}
      </div>
      {paused && <p role="status" className="text-xs text-ui-fg-muted">
        New class releases are paused for {school}. Published reports remain visible to families.
      </p>}
      {updatedAt !== null && reason && <p className="break-words text-xs text-ui-fg-muted">
        Latest {paused ? "pause" : "resume"} reason: {reason}. Updated {new Date(updatedAt).toLocaleString()}.
      </p>}
      {transition && <p role="status" className="text-xs text-ui-fg-muted">Updating school release status…</p>}

      {open && (
        <ReviewDialog
          title={next ? "Pause class releases?" : "Resume class releases?"}
          onClose={close}
        >
          <p className="text-sm leading-relaxed text-ui-fg-muted">
            {next
              ? `Pause new class releases for ${school}? Published reports will remain visible to families.`
              : `Resume new class releases for ${school}? Staff can release reviewed classes again.`}
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pause-reason-input"
                className="text-sm font-semibold text-ui-fg"
              >
                Reason
              </label>
              <span id="pause-reason-count" className="text-xs text-ui-fg-muted">
                {trimmedLength}/500 (min 10)
              </span>
            </div>
            <textarea
              id="pause-reason-input"
              className="block w-full rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm font-normal text-ui-fg outline-none transition focus:border-ui-accent-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg"
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? "pause-error" : "pause-reason-count"}
              rows={4}
              maxLength={500}
              placeholder={
                next
                  ? "Explain why new releases are being paused..."
                  : "Explain why releases are ready to resume..."
              }
            />
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm text-ui-fg">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-ui-border text-ui-fg focus:ring-ui-accent-fg"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>I confirm this change for {school}.</span>
          </label>
          {error && (
            <p
              id="pause-error"
              role="alert"
              className="rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg"
            >
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              className={workspaceControlClass}
              disabled={pending}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className={workspacePrimaryClass}
              disabled={
                pending ||
                transition ||
                !confirmed ||
                trimmedLength < 10 ||
                trimmedLength > 500
              }
              onClick={async () => {
                setPending(true);
                setError("");
                onTransition(next);
                try {
                  await setPaused({
                    schoolId,
                    releasesPaused: next,
                    reason: explanation.trim(),
                  });
                  appToast.success(
                    next
                      ? "New releases paused. Published reports remain visible."
                      : "New releases resumed.",
                  );
                  closeAfterSuccess();
                } catch (e) {
                  onTransition(null);
                  setError(
                    e instanceof Error
                      ? e.message
                      : "School release status could not be changed. Try again.",
                  );
                } finally {
                  setPending(false);
                }
              }}
            >
              {pending ? "Saving..." : next ? "Confirm pause" : "Confirm resume"}
            </button>
          </div>
        </ReviewDialog>
      )}
    </div>
  );
}
