"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { PauseCircle, PlayCircle, ShieldCheck, ShieldAlert } from "lucide-react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { ReviewDialog } from "./ClassReleasePanel";

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-45";
const secondaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-45";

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
  const [notice, setNotice] = useState("");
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
    <section
      className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
        paused
          ? "border-amber-200 bg-amber-50/90 text-amber-950 shadow-xs"
          : "border-slate-200/80 bg-white text-slate-900 shadow-xs"
      }`}
      aria-label="School release status"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
              paused
                ? "border-amber-200 bg-amber-100 text-amber-700"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {paused ? <ShieldAlert className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">School release status</h2>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  paused
                    ? "bg-amber-200/80 text-amber-950"
                    : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {paused ? "Paused" : "Active"}
              </span>
            </div>
            <p role="status" aria-live="polite" className="text-sm text-slate-700">
              {paused
                ? `New class releases are paused for ${school}. Published reports remain visible to families.`
                : `New class releases are enabled for ${school}.`}
            </p>
            {updatedAt !== null && reason && (
              <p className="text-xs text-slate-600">
                Latest {paused ? "pause" : "resume"} reason: {reason}. Updated{" "}
                {new Date(updatedAt).toLocaleString()}.
              </p>
            )}
            {(transition || notice) && (
              <p role="status" aria-live="polite" className="text-xs font-semibold text-slate-700">
                {transition ? "Updating school release status..." : notice}
              </p>
            )}
          </div>
        </div>

        {canManage && (
          <div className="shrink-0 sm:pl-4">
            <button
              type="button"
              className={`w-full sm:w-auto ${paused ? primaryButton : secondaryButton}`}
              disabled={transition || pending}
              onClick={() => {
                setExplanation("");
                setConfirmed(false);
                setError("");
                setOpen(true);
              }}
            >
              {paused ? (
                <>
                  <PlayCircle className="h-4 w-4" />
                  <span>Resume releases</span>
                </>
              ) : (
                <>
                  <PauseCircle className="h-4 w-4" />
                  <span>Pause releases</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {open && (
        <ReviewDialog
          title={next ? "Pause class releases?" : "Resume class releases?"}
          onClose={close}
        >
          <p className="text-sm leading-relaxed text-slate-600">
            {next
              ? `Pause new class releases for ${school}? Published reports will remain visible to families.`
              : `Resume new class releases for ${school}? Staff can release reviewed classes again.`}
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pause-reason-input"
                className="text-sm font-semibold text-slate-800"
              >
                Reason
              </label>
              <span id="pause-reason-count" className="text-xs text-slate-500">
                {trimmedLength}/500 (min 10)
              </span>
            </div>
            <textarea
              id="pause-reason-input"
              className="block w-full rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-sm font-normal text-slate-900 outline-none transition focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-900/10"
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
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm text-slate-800">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>I confirm this change for {school}.</span>
          </label>
          {error && (
            <p
              id="pause-error"
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800"
            >
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              className={secondaryButton}
              disabled={pending}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className={primaryButton}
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
                  setNotice(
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
    </section>
  );
}
