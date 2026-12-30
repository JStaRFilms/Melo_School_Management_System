"use client";

import { useMemo, useState } from "react";
import { useQueries } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { StatusBadge, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { api } from "../../../../../../packages/convex/_generated/api";
import { HistoricalGradingRulesDialog } from "./HistoricalGradingRulesDialog";
import { HistoricalEnrollmentDialog, type RecoveryStudent } from "./HistoricalEnrollmentDialog";
import { HistoricalCertificationDialog, HistoricalReleaseDialog } from "./HistoricalCertifyReleaseDialogs";
import { recovery, RecoveryNotice, recoveryError, studentSummary, useRecoveryQuery, type RecoveryScope, type StudentSummary } from "./historicalRecoveryUi";

export type RecoveryPermissions = { canManageRules: boolean; canConfirmEnrollment: boolean; canPublishFinal: boolean };
type Props = {
  scope: RecoveryScope; context: string; permissions: RecoveryPermissions;
  releasesPaused: boolean; onReleased: (count: number) => void;
};
type Diagnostics = FunctionReturnType<typeof recovery.getHistoricalRecoveryDiagnostics>;
type Blocker = Diagnostics["classBlockers"][number];
type Dialog = { kind: "rules" } | { kind: "enrollment"; student?: RecoveryStudent }
  | { kind: "certification"; student: RecoveryStudent } | { kind: "release"; students: RecoveryStudent[]; digest: string };

const blockerLabels: Partial<Record<Blocker["code"], string>> = {
  enrollment_missing: "This term’s enrollment and subjects not confirmed",
  subjects_missing: "This term’s subject list needs review",
  enrollment_conflict: "Historical subjects and scores use different class records",
  recorded_grade_changed: "Saved grade changed after review",
  scores_incomplete: "Missing scores",
};

function needsEnrollment(blockers: Blocker[]) {
  return blockers.some(({ code }) => code === "enrollment_missing" || code === "subjects_missing" || code === "enrollment_conflict");
}

export function HistoricalRecoveryPanel(props: Props) {
  const { scope } = props;
  const mode = useRecoveryQuery(api.functions.academic.narrativeReports.getClassMode,
    { schoolId: scope.schoolId, classId: scope.classId, sessionId: scope.sessionId });
  const diagnostics = useRecoveryQuery(recovery.getHistoricalRecoveryDiagnostics, mode === "graded" ? scope : null);
  const diagnosticsMessage = diagnostics instanceof Error
    ? recoveryError(diagnostics, "Could not check the original register. Try again or check that you have access to this class.") : null;
  const upcoming = diagnosticsMessage === "Upcoming terms are not eligible for historical recovery.";
  return <section aria-label="Historical recovery" className="space-y-3">
    <div className="space-y-2 rounded-lg border border-ui-border border-l-4 border-l-ui-accent-fg bg-ui-surface-subtle p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-extrabold">Historical recovery</h2>
        {!upcoming && <StatusBadge label="Closed term" tone="warning" borderStyle="dashed" />}
      </div>
      <p className="text-sm">Recovery does not alter original scores, live grading rules, or existing issued reports. Recovery notes are never shown on family reports.</p>
    </div>
    {mode instanceof Error ? <RecoveryNotice text="Could not verify the report type for this class. Check that you can view this class’s reports." error />
      : mode === "narrative" ? <RecoveryNotice text="Historical recovery is only for graded full-term reports. Narrative reports can’t be recovered here." error />
      : diagnostics instanceof Error ? <RecoveryNotice error text={diagnosticsMessage ?? "Could not check the original register."} />
      : !diagnostics ? <p className="px-1 text-sm text-ui-fg-muted" role="status">Checking historical records…</p>
      : <RecoveryRegister {...props} diagnostics={diagnostics} />}
  </section>;
}

function RecoveryRegister({ scope, context, permissions, releasesPaused, diagnostics, onReleased }: Props & { diagnostics: Diagnostics }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState("");
  const close = () => setDialog(null);
  const saved = (message: string) => { setNotice(message); close(); };
  const classBlockers = diagnostics.classBlockers.filter(blocker => blocker.code !== "confirmation_required");
  const missingRules = classBlockers.some(({ code }) => code === "policy_missing");
  const { schoolId } = scope;
  const studentIdsKey = JSON.stringify(diagnostics.students.flatMap(row => row.studentId ? [row.studentId] : []));
  const studentIds = useMemo(() => JSON.parse(studentIdsKey) as FunctionArgs<typeof studentSummary>["studentId"][], [studentIdsKey]);
  const identityRequests = useMemo(() => Object.fromEntries(studentIds.map(studentId => [studentId,
    { query: studentSummary, args: { schoolId, studentId } },
  ])), [schoolId, studentIds]);
  const identities: Record<string, StudentSummary | Error | undefined> = useQueries(identityRequests);
  const leadership = useRecoveryQuery(api.functions.academic.academicLeadership.getMyLeadershipScopes,
    permissions.canPublishFinal ? null : { schoolId: scope.schoolId });
  const sections = leadership && !(leadership instanceof Error)
    ? leadership.classSections.filter(section => section.classIds.includes(scope.classId)) : [];
  const canCertify = permissions.canPublishFinal || sections.some(section => section.canCertifyReports);
  const canRelease = permissions.canPublishFinal || sections.some(section => section.canPublishReports);
  const confirmed = diagnostics.students.filter(row => row.studentId && !needsEnrollment(row.blockers)).length;
  const certified = diagnostics.students.filter(row => row.studentId && !row.blockers.length).length;
  const eligible = missingRules ? 0 : diagnostics.students.filter(row => row.studentId && row.blockers[0]?.code === "report_not_certified").length;
  const reviewedStudents = studentIds.flatMap(studentId => {
    const summary = identities[studentId];
    return summary && !(summary instanceof Error) ? [{ studentId, name: summary.name, admissionNumber: summary.admissionNumber }] : [];
  });
  const canCheckRelease = canRelease && !releasesPaused && !classBlockers.length && certified > 0 && certified === diagnostics.students.length;
  const preview = useRecoveryQuery(recovery.previewHistoricalRelease, canCheckRelease ? { ...scope, reviewedRoster: studentIds } : null);
  const digest = preview && !(preview instanceof Error) ? preview.reviewedDigest : null;
  const canOpenRelease = !!digest && reviewedStudents.length === diagnostics.students.length;
  const releaseStudents = new Map(preview && !(preview instanceof Error) ? preview.students.map(row => [row.studentId, row.blockers]) : []);
  const releaseBlockers = preview && !(preview instanceof Error) ? preview.classBlockers : [];
  const open = (next: Dialog) => { setNotice(""); setDialog(next); };
  const needsStudentNames = !!digest && reviewedStudents.length !== diagnostics.students.length;

  return <>
    {notice && <RecoveryNotice text={notice} />}
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <WorkspacePanel title="Original class register" compact>
        <p className="px-3 pb-3 text-xs font-semibold text-ui-fg-muted sm:px-4">Candidates are not the complete register. Check for students who have no marks or reports.</p>
        {diagnostics.students.length ? <ul>
          {diagnostics.students.map(({ studentId, blockers }, index) => {
            const summary = studentId ? identities[studentId] : null;
            const student = studentId && summary && !(summary instanceof Error)
              ? { studentId, name: summary.name, admissionNumber: summary.admissionNumber } : null;
            const issue = releaseStudents.get(studentId)?.[0] ?? blockers[0];
            const canConfirm = issue?.code === "enrollment_missing";
            const ready = issue?.code === "report_not_certified" && !missingRules;
            const description = issue ? (!ready && issue.code === "report_not_certified" ? "Record the original grading rules first."
              : ready ? "Enrollment and subjects confirmed" : blockerLabels[issue.code] ?? issue.message) : "Confirmed in the original register";
            const lifecycle = summary && !(summary instanceof Error) && (summary.status === "archived" ? "Archived"
              : summary.status === "graduated" ? "Graduated" : summary.status === "transferred_out" ? "Transferred out" : null);
            const status = !issue ? <StatusBadge label="Certified" tone="success" />
              : ready ? <StatusBadge label="Ready to review" tone="info" />
              : <StatusBadge label={issue.code === "enrollment_conflict" ? "Records conflict" : canConfirm ? "Needs evidence" : "Blocked"}
                tone={canConfirm ? "warning" : "error"} borderStyle={canConfirm ? "dashed" : "dotted"} />;
            return <WorkspaceQueueRow key={studentId ?? `unavailable-${index}`}
              title={student ? `${student.name} · ${student.admissionNumber}` : summary === undefined ? "Loading student…" : "Student record unavailable"}
              detail={lifecycle ? `${lifecycle} · ${description}` : description}
              status={student && (canConfirm && permissions.canConfirmEnrollment || ready && canCertify) ? null : status}
              action={student && canConfirm && permissions.canConfirmEnrollment
                ? <button type="button" className={workspaceControlClass} onClick={() => open({ kind: "enrollment", student })}>Confirm evidence</button>
                : student && ready && canCertify ? <button type="button" className={workspaceControlClass}
                  onClick={() => open({ kind: "certification", student })}>Certify report</button> : null} />;
          })}
        </ul> : <p className="px-3 pb-2 text-sm text-ui-fg-muted sm:px-4">No students found in this term’s marks or reports. Check the original register.</p>}
        {permissions.canConfirmEnrollment && <div className="border-t border-ui-border p-3 sm:px-4">
          <button type="button" className={workspaceControlClass} onClick={() => open({ kind: "enrollment" })}>Add student from original register</button>
        </div>}
      </WorkspacePanel>
      <WorkspacePanel title="Recovery steps" compact>
        <ol>
          <WorkspaceQueueRow title="1 · Original grading rules" detail={missingRules ? "No grading rules saved" : "Saved for this term"}
            status={missingRules ? permissions.canManageRules ? null : <StatusBadge label="Missing" tone="warning" borderStyle="dashed" />
              : <StatusBadge label="Recorded" tone="success" />}
            action={missingRules && permissions.canManageRules && <button type="button" className={workspacePrimaryClass}
              onClick={() => open({ kind: "rules" })}>Record rules</button>} />
          <WorkspaceQueueRow title="2 · Enrollment and subjects" detail={`${confirmed} confirmed · ${diagnostics.students.length - confirmed} pending. Confirm one student at a time.`}
            status={null} action={null} />
          <WorkspaceQueueRow title="3 · Certify reports" detail={`${certified} certified · ${eligible} to review · ${diagnostics.students.length - certified - eligible} blocked. Only reports with complete evidence and scores.`}
            status={null} action={null} />
          <WorkspaceQueueRow title="4 · Release class" detail={releasesPaused ? "Report releases are paused for this school."
            : !canRelease ? "Only staff with release access can publish reports."
              : "Clear all blockers and confirm the complete register."} status={null}
            action={<button type="button" className={workspacePrimaryClass} disabled={!canOpenRelease}
              onClick={() => { if (digest && canOpenRelease) open({ kind: "release", students: reviewedStudents, digest }); }}>Review release</button>} />
        </ol>
        {(releaseBlockers.length > 0 || canCheckRelease && (!preview || preview instanceof Error || needsStudentNames)) && <div className="space-y-2 px-3 pb-3">
          {releaseBlockers.map(blocker => <RecoveryNotice key={blocker.code} text={blocker.message} error />)}
          {canCheckRelease && !preview && <p role="status" className="text-sm text-ui-fg-muted">Checking release readiness…</p>}
          {preview instanceof Error && <RecoveryNotice text={recoveryError(preview, "Could not check release readiness. Check your release access and try again.")} error />}
          {needsStudentNames && <p role="status" className="text-sm text-ui-fg-muted">The full student list must be available before release.</p>}
        </div>}
      </WorkspacePanel>
    </div>
    {dialog?.kind === "rules" && <HistoricalGradingRulesDialog scope={{ schoolId: scope.schoolId, sessionId: scope.sessionId, termId: scope.termId }}
      context={context} onClose={close} onSaved={() => saved("Original grading rules saved.")} />}
    {dialog?.kind === "enrollment" && <HistoricalEnrollmentDialog scope={scope} context={context} candidate={dialog.student}
      knownStudents={studentIds} onClose={close} onSaved={() => saved("Enrollment and subjects confirmed.")} />}
    {dialog?.kind === "certification" && <HistoricalCertificationDialog scope={scope} context={context} student={dialog.student}
      onClose={close} onSaved={() => saved("Report certified. It is not visible to families yet.")} />}
    {dialog?.kind === "release" && <HistoricalReleaseDialog scope={scope} context={context} students={dialog.students}
      digest={dialog.digest} stillCurrent={canOpenRelease && digest === dialog.digest} onClose={close}
      onReleased={count => { close(); onReleased(count); }} />}
  </>;
}
