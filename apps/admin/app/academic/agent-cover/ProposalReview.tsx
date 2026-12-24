"use client";

import { useEffect, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { appToast } from "@school/shared/toast";
import { formatDay, formatMinute, type ScheduleScope } from "../timetable/schedule";
import { useTimetableReview } from "../timetable/useTimetableReview";
import type { Proposal, ProposalDetails } from "./AgentCoverWorkspace";

const proposals = api.functions.agentCover;
const expired = "Credential expired. This proposal can still be rejected.";
const dateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

export function proposalTitle(lesson: ProposalDetails["lesson"]) {
  return lesson ? `${lesson.className ?? "Class unavailable"} · ${lesson.subjectName ?? "Subject unavailable"}` : "Dated lesson unavailable";
}

export function ProposalReview({ scope, row, enabled, onClose }: { scope: ScheduleScope; row: Proposal; enabled: boolean; onClose: () => void }) {
  const client = useConvex();
  const commit = useMutation(proposals.reviewProposal);
  const details = useQuery(proposals.getProposalDetails, { ...scope, proposalId: row._id });
  const [reason, setReason] = useState("");
  const [now, setNow] = useState(Date.now);
  const expiresAt = details?.expiresAt ?? null;
  useEffect(() => {
    if (expiresAt === null) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }
    const MAX_TIMEOUT_MS = 2_147_483_647;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(remaining, MAX_TIMEOUT_MS));
    return () => window.clearTimeout(timer);
  }, [expiresAt, now]);
  const blocked = !enabled ? "Pilot off. This proposal can still be rejected."
    : !details ? null
    : details.expiresAt !== null && details.expiresAt <= now ? expired
    : !details.lesson || details.lesson.changed ? "Slot changed. This proposal can no longer be approved." : null;
  const flow = useTimetableReview({
    preview: async (args: FunctionArgs<typeof proposals.previewReviewProposal>) => {
      const checked = await client.query(proposals.previewReviewProposal, args);
      if (checked.credentialExpiresAt !== undefined && checked.credentialExpiresAt <= Date.now()) throw new ConvexError(expired);
      return { conflicts: checked.impact?.conflicts ?? [] };
    },
    save: (args, idempotencyKey) => commit({ ...args, idempotencyKey }),
    onSaved: (_args, result) => { appToast.success(result.status === "approved" ? "Cover approved and assigned" : "Proposal rejected"); onClose(); },
    confirmationError: "Decision not confirmed. Try confirming again or close and check the queue.",
  });
  const lesson = details?.lesson;
  const approval = flow.review?.input.decision === "approved";
  const clash = approval && Boolean(flow.review?.impact.conflicts.length);
  function prepare(decision: "approved" | "rejected") {
    if (reason.trim()) void flow.prepare({ ...scope, proposalId: row._id, reason: reason.trim(), decision });
  }
  return <WorkspaceDialog title="Review cover proposal" placement="right" wide onClose={onClose} closeDisabled={flow.busy}>
    <div className="space-y-4">
      {!details ? <p role="status">Loading the dated lesson…</p> : <WorkspaceDetail title={proposalTitle(details.lesson)} rows={[
        ...(lesson ? [["School date", formatDay(lesson.day)], ["Time", `${formatMinute(lesson.startMinute)} to ${formatMinute(lesson.endMinute)}`],
          ["Scheduled teacher", lesson.teacherName ?? "Name unavailable"]] satisfies [string, string][] : []),
        ["Proposed substitute", details.substituteName ?? "Name unavailable"],
        ["Credential expiry", details.expiresAt === null ? "Unavailable" : dateTime.format(details.expiresAt)],
      ]} />}
      {blocked && <p role="status" className="text-sm">{blocked}</p>}
      {!flow.review ? <>
        <label className="grid gap-1 text-sm font-semibold">Decision reason<textarea className={workspaceInputClass} maxLength={500}
          disabled={flow.busy} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} onClick={() => prepare("approved")} disabled={flow.busy || !details || Boolean(blocked) || !reason.trim()}>Preview approval</button>
          <button type="button" className={workspaceControlClass} onClick={() => prepare("rejected")} disabled={flow.busy || !reason.trim()}>Preview rejection</button>
        </div>
      </> : <>
        <WorkspaceDetail title={approval ? "Approval preview" : "Rejection preview"} rows={[["Reason", flow.review.input.reason],
          ["Timetable impact", approval ? "Assigns cover for this dated lesson only. It does not notify staff or change gradebook permissions." : "Leaves the timetable unchanged."]]} />
        {clash && <p role="alert" className="rounded-lg border border-dashed border-status-warning-fg bg-status-warning-bg p-2 text-sm">Substitute clash. The proposed teacher already has a lesson at that time.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={flow.busy || approval && (Boolean(blocked) || clash)}
            onClick={() => void flow.confirm()}>{approval ? "Confirm approval" : "Confirm rejection"}</button>
          <button type="button" className={workspaceControlClass} disabled={flow.busy} onClick={flow.reset}>Back to decision</button>
        </div>
      </>}
      {flow.busy && <p role="status" className="text-sm">{flow.review ? "Confirming decision…" : "Checking proposal…"}</p>}
      {flow.issue && <p role="alert" className="text-sm">{flow.issue}</p>}
    </div>
  </WorkspaceDialog>;
}
