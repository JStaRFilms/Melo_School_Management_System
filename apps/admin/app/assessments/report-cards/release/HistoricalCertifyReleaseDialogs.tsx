"use client";

import { useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { StatusBadge, WorkspaceDialog, WorkspaceQueueRow, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { recovery, RecoveryNote, RecoveryNotice, useRecoveryOperation, useRecoveryQuery, type RecoveryScope } from "./historicalRecoveryUi";
import type { RecoveryStudent } from "./HistoricalEnrollmentDialog";

function ClosedTermConfirmation({ children, reasonLabel, acknowledgment, action, onClose, onConfirm, blocked }: {
  children: ReactNode; reasonLabel: string; acknowledgment: string; action: string; onClose: () => void;
  onConfirm: (reason: string, operation: ReturnType<typeof useRecoveryOperation>) => Promise<void>; blocked?: boolean;
}) {
  const operation = useRecoveryOperation();
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (!checked || !reason.trim() || blocked) return;
    void operation.run(() => onConfirm(reason.trim(), operation), "Could not confirm the change. Review the current status before trying again.");
  }}>
    {children}
    <RecoveryNote label={reasonLabel} value={reason} onChange={setReason} disabled={blocked || operation.pending} />
    <label className="flex min-h-11 items-center gap-2 rounded-lg border border-ui-border px-3 text-sm font-bold">
      <input type="checkbox" className="size-4 shrink-0 accent-ui-accent" checked={checked} disabled={blocked || operation.pending}
        onChange={event => setChecked(event.target.checked)} /> {acknowledgment}
    </label>
    {operation.error && <RecoveryNotice text={operation.error} error />}
    <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
      <button type="button" className={workspaceControlClass} disabled={operation.pending} onClick={onClose}>Back to readiness</button>
      <button type="submit" className={workspacePrimaryClass} disabled={blocked || operation.pending || !checked || !reason.trim()}>
        {operation.pending ? "Saving…" : action}
      </button>
    </div>
  </form>;
}

export function HistoricalCertificationDialog({ scope, context, student, onClose, onSaved }: {
  scope: RecoveryScope; context: string; student: RecoveryStudent; onClose: () => void; onSaved: () => void;
}) {
  const args = { ...scope, studentId: student.studentId };
  const preview = useRecoveryQuery(recovery.previewHistoricalCertification, args);
  const certify = useMutation(recovery.certifyHistoricalReport);
  const [saving, setSaving] = useState(false);
  const digest = preview && !(preview instanceof Error) ? preview.reviewedDigest : null;

  return <WorkspaceDialog title="Certify historical report" description={`${student.name} · ${context}`}
    onClose={onClose} closeDisabled={saving} placement="right" wide scrollBody>
    {!preview ? <p role="status">Preparing the report for review…</p> : preview instanceof Error
      ? <RecoveryNotice text="Could not review this report. Check that you can certify reports for this class." error />
      : preview.blockers.length ? <div className="space-y-2">
        {preview.blockers.map(blocker => <RecoveryNotice key={blocker.code} text={blocker.message} error />)}
      </div> : preview.alreadyCertified ? <RecoveryNotice text="This report is already certified. No issued copy was changed." />
      : digest && preview.report ? <ClosedTermConfirmation key={digest}
        reasonLabel="Reason for certifying a closed term" acknowledgment="I confirm certification for this closed term."
        action="Certify report" onClose={onClose} onConfirm={async (reason, operation) => {
          setSaving(true);
          try {
            await certify({ ...args, allowInactivePeriodRecovery: true, reason, ...operation.writeArgs(digest, reason) });
            onSaved();
          } finally { setSaving(false); }
        }}>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold">Full-term report</h3>
            <StatusBadge label="Ready to certify" tone="info" />
          </div>
          <ul className="rounded-lg border border-ui-border">
            {preview.report.results.map(row => <WorkspaceQueueRow key={row.subjectId}
              title={row.subjectName} detail={`Total: ${row.total}%${row.remark ? ` · ${row.remark}` : ""}`}
              status={<span className="pr-2 text-sm font-bold">{row.gradeLetter}</span>} action={null} />)}
          </ul>
        </div>
        <RecoveryNotice text="Certification creates a private issued copy. Families cannot see it until the class is released." />
      </ClosedTermConfirmation> : <RecoveryNotice text="This report isn’t ready to certify." error />}
  </WorkspaceDialog>;
}

export function HistoricalReleaseDialog({ scope, context, students, digest, stillCurrent, onClose, onReleased }: {
  scope: RecoveryScope; context: string; students: RecoveryStudent[]; digest: string; stillCurrent: boolean;
  onClose: () => void; onReleased: (count: number) => void;
}) {
  const release = useMutation(recovery.releaseHistoricalClassResults);
  const [saving, setSaving] = useState(false);
  const count = students.length;
  return <WorkspaceDialog title="Confirm closed-term release" description={context} onClose={onClose}
    closeDisabled={saving} placement="right" wide scrollBody>
    <ClosedTermConfirmation reasonLabel="Reason for releasing a closed term" blocked={!stillCurrent}
      acknowledgment="I checked the complete original register and confirm immediate class-wide release for this closed term."
      action={`Release ${count} ${count === 1 ? "report" : "reports"}`} onClose={onClose} onConfirm={async (reason, operation) => {
        setSaving(true);
        try {
          await release({ ...scope, reviewedRoster: students.map(student => student.studentId), reason,
            allowInactivePeriodRecovery: true, ...operation.writeArgs(digest, reason) });
          onReleased(count);
        } finally { setSaving(false); }
      }}>
      <p className="text-sm font-bold">{count} {count === 1 ? "student" : "students"} on the reviewed class register.</p>
      <RecoveryNotice text="Release is immediate, class-wide, and sends no emails." />
      {!stillCurrent && !saving && <RecoveryNotice text="The register or release status changed. Close this review and check the current register." error />}
      <ul aria-label="Reviewed class register" className="max-h-60 divide-y divide-ui-border overflow-y-auto rounded-lg border border-ui-border text-sm">
        {students.map(student => <li key={student.studentId} className="break-words px-3 py-2"><strong>{student.name}</strong> · {student.admissionNumber}</li>)}
      </ul>
    </ClosedTermConfirmation>
  </WorkspaceDialog>;
}
