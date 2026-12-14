"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useAuth } from "@/AuthProvider";
import { PageHeader, workspaceContentClass, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { archiveDocumentManuallyRef, deleteDocumentManuallyRef, getManualDocumentEligibilityRef, getRetentionPolicyRef, setRetentionPolicyRef } from "@school/convex/functions/admissions/refs";
import { validateRetention } from "../admissions-model";

const inputClass = workspaceInputClass;
const buttonClass = workspacePrimaryClass;
const secondaryButtonClass = workspaceControlClass;
const dangerButtonClass = "inline-flex items-center justify-center rounded-lg border border-status-error-border bg-ui-surface px-4 py-2 text-sm font-semibold text-status-error-fg shadow-sm transition hover:bg-status-error-bg hover:border-status-error-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error-border focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

export function RetentionSettings() {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const canRetain = hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage") && hasEffectiveCapability(workspaceAccess, "enrollment.decisions.record");
  const policy = useQuery(getRetentionPolicyRef, schoolId && canRetain ? { schoolId } : "skip");
  const savePolicy = useMutation(setRetentionPolicyRef), archiveDocument = useMutation(archiveDocumentManuallyRef), deleteDocument = useMutation(deleteDocumentManuallyRef);
  const [documentKey, setDocumentKey] = useState(""), [checkedDocumentKey, setCheckedDocumentKey] = useState("");
  const eligibility = useQuery(getManualDocumentEligibilityRef, schoolId && canRetain && checkedDocumentKey ? { schoolId, documentKey: checkedDocumentKey } : "skip");
  const [mode, setMode] = useState<"never" | "archive">("never"), [days, setDays] = useState("30"), [feedback, setFeedback] = useState("Loading the current retention policy…"), [confirm, setConfirm] = useState(false), [deleteConfirm, setDeleteConfirm] = useState(false);
  useEffect(() => { if (!policy) return; setMode(policy.mode); if (policy.archiveAfterDays) setDays(String(policy.archiveAfterDays)); setFeedback(`Current policy version ${policy.version}: ${policy.mode === "never" ? "never automatically archive" : `archive after ${policy.archiveAfterDays} days`}.`); }, [policy]);
  const error = validateRetention(mode, days);
  if (workspaceAccess?.state === "ready" && !canRetain) return <main className="p-6"><PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" title="Retention access unavailable" description="You need permission to manage intakes and record admissions decisions." /><Link className={secondaryButtonClass} href="/admin/admissions">Return to admissions</Link></main>;
  async function save() { if (!schoolId || !policy || error) return; try { const result = await savePolicy({ schoolId, mode, ...(mode === "archive" ? { archiveAfterDays: Number(days) } : {}), expectedVersion: policy.version }); setFeedback(`Retention policy version ${result.version} saved.`); appToast.success("Retention policy saved"); } catch (cause) { const text = cause instanceof Error ? cause.message : "Retention policy could not be saved."; setFeedback(text); appToast.error("Retention policy failed", { description: text }); } finally { setConfirm(false); } }
  return (
    <main className={workspaceContentClass}>
      <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
        eyebrow="Admissions"
        title="Admissions retention"
        description="Set the policy for future final decisions. Applications with a final decision keep the policy they already have."
        actions={<Link className={secondaryButtonClass} href="/admin/admissions">Admissions</Link>}
      />
      <div role="status" aria-live="polite" className="rounded-lg border border-ui-border bg-ui-surface-subtle px-3.5 py-2.5 text-sm font-medium text-ui-fg shadow-sm">
        {feedback}
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <WorkspacePanel compact title="Retention schedule" description="Choose when documents can be archived after a final decision.">
        <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
        <div className="space-y-3">
          <div
            onClick={() => setMode("never")}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition ${mode === "never" ? "border-status-info-border bg-status-info-bg" : "border-ui-border bg-ui-surface hover:bg-ui-surface-subtle"}`}
          >
            <input
              id="retention-never"
              type="radio"
              name="mode"
              className="mt-1 h-4 w-4 border-ui-border text-status-info-fg focus:ring-status-info-border"
              checked={mode === "never"}
              onChange={() => setMode("never")}
            />
            <span>
              <label htmlFor="retention-never" className="cursor-pointer text-sm font-bold text-ui-fg">Never automatically archive</label>
              <span className="block text-xs sm:text-sm text-ui-fg-muted mt-0.5">Documents remain available unless a later prospective policy makes a terminal application eligible.</span>
            </span>
          </div>
          <div
            onClick={() => setMode("archive")}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition ${mode === "archive" ? "border-status-info-border bg-status-info-bg" : "border-ui-border bg-ui-surface hover:bg-ui-surface-subtle"}`}
          >
            <input
              id="retention-archive"
              type="radio"
              name="mode"
              className="mt-1 h-4 w-4 border-ui-border text-status-info-fg focus:ring-status-info-border"
              checked={mode === "archive"}
              onChange={() => setMode("archive")}
            />
            <span className="min-w-0 flex-1">
              <label htmlFor="retention-archive" className="cursor-pointer text-sm font-bold text-ui-fg">Archive after a delay</label>
              <span className="mt-2 flex flex-wrap items-center gap-2 text-xs sm:text-sm text-ui-fg">
                <label htmlFor="retention-days" className="font-medium text-ui-fg">Archive delay in days</label>
                <input
                  id="retention-days"
                  aria-describedby="retention-delay-help"
                  className="w-24 rounded-lg border border-ui-border bg-ui-surface px-3 py-1.5 text-sm text-ui-fg shadow-sm focus:border-status-info-border focus:outline-none focus:ring-2 focus:ring-status-info-border"
                  type="number"
                  min="30"
                  step="1"
                  value={days}
                  onChange={(event) => setDays(event.target.value)}
                />
                <span id="retention-delay-help" className="text-ui-fg-muted">days after an eligible terminal outcome. Permanently delete only 30 days after archive.</span>
              </span>
            </span>
          </div>
        </div>
        {error ? <p role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg p-3 text-xs sm:text-sm font-semibold text-status-error-fg">{error}</p> : null}
        <div className="pt-2">
          <button className={buttonClass} disabled={!policy || Boolean(error)} onClick={() => setConfirm(true)}>
            Save policy
          </button>
        </div>
        </div>
      </WorkspacePanel>
      <WorkspacePanel compact title="Retention review" description="Check whether a document can be archived or deleted.">
        <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
        <p className="text-sm text-ui-fg-muted">Uploads count toward your school’s storage limit. Holds, pending reviews, incomplete enrollment, linked photos, retention dates, and storage checks can block archive or deletion.</p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); setCheckedDocumentKey(documentKey.trim()); }}>
          <label className="min-w-0 flex-1 text-xs sm:text-sm font-semibold text-ui-fg">
            Document key
            <input className={`${inputClass} mt-1`} required value={documentKey} onChange={(event) => setDocumentKey(event.target.value)} placeholder="Enter document key to check eligibility" />
          </label>
          <button className={secondaryButtonClass}>Check eligibility</button>
        </form>
        {eligibility ? (
          <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3.5 text-sm space-y-2.5">
            <p className="text-ui-fg">Current state: <strong className="font-semibold text-ui-fg">{eligibility.state}</strong></p>
            <div className="flex flex-wrap items-center gap-2">
              {eligibility.canArchive ? (
                <button className={buttonClass} onClick={() => { if (!schoolId) return; void archiveDocument({ schoolId, documentKey: checkedDocumentKey }).then((result) => setFeedback(result.changed ? "Eligible document archived." : `Archive blocked: ${result.blocker}`)); }}>
                  Archive document
                </button>
              ) : null}
              {eligibility.canDelete ? (
                <button className={dangerButtonClass} onClick={() => setDeleteConfirm(true)}>
                  Permanently delete document
                </button>
              ) : null}
            </div>
            {!eligibility.canArchive && !eligibility.canDelete ? (
              <p className="text-xs text-ui-fg-muted">No manual control is available: {eligibility.archiveBlocker}; {eligibility.deleteBlocker}.</p>
            ) : null}
          </div>
        ) : checkedDocumentKey && eligibility === null ? (
          <p className="text-xs sm:text-sm text-ui-fg-muted">No document in this school matches that key.</p>
        ) : null}
        </div>
      </WorkspacePanel>
      </div>
      <ConfirmDialog open={confirm} title="Save retention policy?" description={mode === "never" ? "Automatic admissions document archival will remain disabled for future terminal outcomes." : `Eligible documents will archive ${days} days after the terminal outcome and may be permanently deleted 30 days after archive.`} confirmLabel="Save policy" onConfirm={() => void save()} onCancel={() => setConfirm(false)} />
      <ConfirmDialog open={deleteConfirm} title="Permanently delete this document?" description="Deletion is blocked if policy timing, holds, workflow state, references, storage ownership, or quota still require this document." confirmLabel="Permanently delete" onCancel={() => setDeleteConfirm(false)} onConfirm={() => { setDeleteConfirm(false); if (!schoolId) return; void deleteDocument({ schoolId, documentKey: checkedDocumentKey }).then((result) => setFeedback(result.changed ? "Eligible document permanently deleted." : `Delete blocked: ${result.blocker}`)).catch((error) => setFeedback(error instanceof Error ? error.message : "Delete failed.")); }} />
    </main>
  );
}
