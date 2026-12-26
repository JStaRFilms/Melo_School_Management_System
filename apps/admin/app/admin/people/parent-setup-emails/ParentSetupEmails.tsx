"use client";

import { useRef, useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";

const onboarding = api.functions.academic.parentOnboarding;
type Preview = FunctionReturnType<typeof onboarding.previewParentOnboardingEmails>;
type Queued = FunctionReturnType<typeof onboarding.queueParentOnboardingEmails>;
type QueueError = { kind: "stale" | "limit" | "unconfirmed"; message: string };

const exclusionLabels: [keyof Preview["excluded"], string][] = [
  ["no_deliverable_email", "No usable email address"],
  ["no_active_student", "No active linked student"],
  ["portal_active", "Already has a portal login"],
  ["account_change_in_progress", "Account change in progress"],
  ["recently_invited", "Already invited in the last 24 hours"],
];

// Server messages from queueParentOnboardingEmails that mean the reviewed batch no longer matches.
const staleMessages = ["Guardians or email details changed", "Review the current guardians", "already used for a different review",
  "Email delivery is not set up", "No guardians are ready"];

function guardians(count: number) {
  return `${count} ${count === 1 ? "guardian" : "guardians"}`;
}

export function ParentSetupEmails({ schoolId }: { schoolId: Id<"schools"> }) {
  const client = useConvex();
  const queue = useMutation(onboarding.queueParentOnboardingEmails);
  const [review, setReview] = useState<{ preview: Preview; key: string }>();
  const [queued, setQueued] = useState<Queued & { remaining: number }>();
  const [confirming, setConfirming] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [queueError, setQueueError] = useState<QueueError>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function loadPreview() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setPreviewError("");
    setQueueError(undefined);
    try {
      const preview = await client.query(onboarding.previewParentOnboardingEmails, { schoolId, asOf: Date.now() });
      // Each preview gets its own key; retrying the same preview reuses it so a lost response can't queue twice.
      setReview({ preview, key: crypto.randomUUID() });
      setQueued(undefined);
    } catch (cause) {
      setPreviewError(getUserFacingErrorMessage(cause, "Guardians couldn’t be reviewed. Try again."));
    } finally { running.current = false; setBusy(false); }
  }

  async function confirmQueue() {
    if (!review || running.current) return;
    running.current = true;
    setBusy(true);
    setQueueError(undefined);
    try {
      const result = await queue({ schoolId, reviewedVersion: review.preview.reviewedVersion, idempotencyKey: review.key });
      setQueued({ ...result, remaining: review.preview.remainingEligibleCount });
      setReview(undefined);
      setConfirming(false);
    } catch (cause) {
      const message = getUserFacingErrorMessage(cause, "");
      if (message.includes("Too many onboarding batches")) {
        setQueueError({ kind: "limit", message: "Batch limit reached. A school can queue 5 batches an hour. Try again later." });
      } else if (staleMessages.some(text => message.includes(text))) {
        setQueueError({ kind: "stale", message: "Guardians or email setup changed after this preview. Refresh the preview and review it again." });
      } else {
        setQueueError({ kind: "unconfirmed", message: "Queueing wasn’t confirmed. Try again. Retrying this preview won’t queue it twice." });
      }
      setConfirming(false);
    } finally { running.current = false; setBusy(false); }
  }

  const preview = review?.preview;
  const ready = preview?.emailConfigured === true;
  const refreshButton = <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => void loadPreview()}>
    {busy && !confirming ? "Checking guardians…" : "Refresh preview"}</button>;

  return <>
    {queued && <WorkspacePanel compact title="Queued for delivery" action={<StatusBadge tone="info" label="Queued" />}>
      <div className="grid gap-2 border-t border-ui-border p-3.5 text-sm">
        <p>{guardians(queued.queuedCount)} will get a setup email. Melo sends them in the background. This does not confirm that any email reached an inbox.</p>
        <p className="text-xs text-ui-fg-muted">Batch reference: <span className="font-[family-name:var(--melo-font-mono)]">{queued.batchId}</span></p>
        {queued.remaining > 0 && <p>{guardians(queued.remaining)} eligible for a later batch.</p>}
        <div><button type="button" className={queued.remaining > 0 ? workspacePrimaryClass : workspaceControlClass} disabled={busy} onClick={() => void loadPreview()}>
          {busy ? "Checking guardians…" : queued.remaining > 0 ? "Preview next batch" : "Refresh preview"}</button></div>
      </div>
    </WorkspacePanel>}

    {!preview && !queued && <WorkspacePanel compact title="Review before sending"
      description="Nothing is sent until you confirm a batch.">
      <div className="grid gap-2 border-t border-ui-border p-3.5">
        <p className="text-sm text-ui-fg-muted">Check which guardians can get a setup email, who is left out and what the email says.</p>
        <div><button type="button" className={workspacePrimaryClass} disabled={busy} onClick={() => void loadPreview()}>
          {busy ? "Checking guardians…" : "Preview eligible guardians"}</button></div>
      </div>
    </WorkspacePanel>}

    {previewError && <p role="alert" className="rounded-xl border border-status-error-border bg-status-error-bg p-3 text-sm text-status-error-fg">{previewError}</p>}

    {preview && <>
      <WorkspacePanel compact title="Email setup" action={refreshButton} stackActionOnMobile>
        <ul className="grid gap-2 border-t border-ui-border p-3.5 min-[721px]:grid-cols-3">
          {([["Email service", preview.apiKeyConfigured], ["Sender address", preview.senderConfigured], ["Family Portal address", preview.portalUrlConfigured]] as const)
            .map(([label, ok]) => <li key={label} className="flex items-center justify-between gap-2 rounded-lg border border-ui-border px-3 py-2 text-sm font-bold">
              {label}<StatusBadge tone={ok ? "success" : "warning"} borderStyle={ok ? "solid" : "dashed"} label={ok ? "Ready" : "Not configured"} />
            </li>)}
        </ul>
        {!ready && <p role="status" className="border-t border-ui-border px-3.5 py-2.5 text-sm">
          <strong>Setup missing.</strong> Setup emails can’t be queued until every item above is ready. Ask your platform manager to finish email setup for this school.</p>}
      </WorkspacePanel>

      {queueError && <div role="alert" className="grid gap-2 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">
        <p>{queueError.message}</p>
        {queueError.kind === "stale" && <div>{refreshButton}</div>}
      </div>}

      <div className="grid gap-3 min-[1100px]:grid-cols-2">
        <WorkspacePanel compact title="Eligible guardians" description={`Up to ${preview.maxBatchSize} guardians per batch`}>
          <div className="grid gap-2 border-t border-ui-border p-3.5 text-sm">
            <p className="text-2xl font-extrabold tabular-nums">{preview.selectedCount} <span className="text-sm font-bold text-ui-fg-muted">in this batch</span></p>
            {preview.remainingEligibleCount > 0 && <p>{preview.remainingEligibleCount} eligible for a later batch</p>}
            {preview.recipients.length > 0 ? <details>
              <summary className="cursor-pointer font-bold">Review recipients ({preview.recipients.length})</summary>
              <div className="mt-2 max-h-80 overflow-y-auto rounded-lg border border-ui-border">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-ui-surface-subtle text-ui-fg-muted"><tr><th className="px-2.5 py-1.5">Guardian</th><th className="px-2.5 py-1.5">Email</th></tr></thead>
                  <tbody className="divide-y divide-ui-border">{preview.recipients.map(row => <tr key={row.userId}>
                    <td className="px-2.5 py-1.5 font-bold">{row.name}</td><td className="px-2.5 py-1.5 [overflow-wrap:anywhere]">{row.email}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </details> : <p className="text-ui-fg-muted">No guardians can get a setup email right now.</p>}
          </div>
        </WorkspacePanel>

        <WorkspaceDetail title="Not included" rows={exclusionLabels.map(([reason, label]) => [label, preview.excluded[reason]])}>
          <p className="text-xs text-ui-fg-muted">Guardians who already have a portal login can sign in and use Change password or Forgot password.</p>
        </WorkspaceDetail>
      </div>

      <WorkspaceDetail title="Email preview" rows={[["Subject", preview.subject]]}>
        <p className="whitespace-pre-wrap rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm">{preview.body}</p>
        <p className="mt-2 text-xs text-ui-fg-muted">Each email has its own single-use setup link that expires in {preview.linkExpiresInHours} hours. It contains no password, student name or fee amount.</p>
      </WorkspaceDetail>

      <div><button type="button" className={workspacePrimaryClass} disabled={busy || !ready || preview.selectedCount === 0}
        onClick={() => { setQueueError(undefined); setConfirming(true); }}>Queue setup emails</button></div>
    </>}

    {confirming && preview && <WorkspaceDialog title="Queue setup emails" description={preview.schoolName} onClose={() => setConfirming(false)} closeDisabled={busy}>
      <div className="grid gap-3">
        <WorkspaceDetail title="This batch" rows={[["School", preview.schoolName], ["Guardians", preview.selectedCount], ["Link expires after", `${preview.linkExpiresInHours} hours`]]} />
        <p className="text-sm">Each guardian gets a new setup link. Any older pending setup link for these guardians stops working.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={busy} onClick={() => void confirmQueue()}>
            {busy ? "Queueing…" : `Queue ${preview.selectedCount} ${preview.selectedCount === 1 ? "email" : "emails"}`}</button>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      </div>
    </WorkspaceDialog>}
  </>;
}
