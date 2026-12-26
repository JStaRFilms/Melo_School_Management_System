"use client";

import { useMemo, useState } from "react";
import { useConvex, useMutation, useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { ScopeFields } from "./ScopeFields";
import { ScopeReview } from "./ScopeReview";
import { isStaleReview, leadership, leadershipError, setup, type Intent, type Kind, type Preview, type Scope } from "./leadership-data";

export function ScopeDialog({ kind, operation, row, schoolId, canGrantReports, onClose, onConfirmed }: {
  kind: Kind; operation: "save" | "archive"; row?: Scope; schoolId: Id<"schools">;
  canGrantReports: boolean; onClose: () => void; onConfirmed: (name: string) => void;
}) {
  const department = kind === "department";
  const archiving = operation === "archive";
  const noun = department ? "department" : "section";
  const client = useConvex();
  const saveDepartment = useMutation(leadership.saveDepartment);
  const saveClassSection = useMutation(leadership.saveClassSection);
  const archiveDepartment = useMutation(leadership.archiveDepartment);
  const archiveClassSection = useMutation(leadership.archiveClassSection);
  const [name, setName] = useState(row?.name ?? "");
  const [code, setCode] = useState(row && "code" in row ? row.code ?? "" : "");
  const [subjectIds, setSubjectIds] = useState(row && "subjectIds" in row ? row.subjectIds : []);
  const [classIds, setClassIds] = useState(row && "classIds" in row ? row.classIds : []);
  const [membershipIds, setMembershipIds] = useState(row && !row.isArchived ? "hodMembershipIds" in row ? row.hodMembershipIds : row.headMembershipIds : []);
  const [certify, setCertify] = useState(canGrantReports && !!(row && "canCertifyReports" in row && row.canCertifyReports));
  const [publish, setPublish] = useState(false);
  const [review, setReview] = useState<{ intent: Intent; preview: Preview; idempotencyKey: string }>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");

  const requests = useMemo(() => ({
    candidates: { query: leadership.listLeadershipCandidates, args: { schoolId, kind } },
    ...(!archiving && (department ? { subjects: { query: setup.listSubjects, args: { schoolId } } }
      : { classes: { query: setup.listClassOptions, args: { schoolId } } })),
  }), [schoolId, kind, archiving, department]);
  const options = useQueries(requests);
  // useQueries erases per-key return types; validate by the pinned endpoint types after handling its error union.
  const { subjects, classes, candidates } = options as {
    subjects?: FunctionReturnType<typeof setup.listSubjects> | Error;
    classes?: FunctionReturnType<typeof setup.listClassOptions> | Error;
    candidates?: FunctionReturnType<typeof leadership.listLeadershipCandidates> | Error;
  };
  const activeItems = department ? subjects : classes;
  const optionsError = activeItems instanceof Error ? activeItems : candidates instanceof Error ? candidates : undefined;
  const staff = Array.isArray(candidates) ? candidates.map(({ membershipId, displayName, roleLabel }) => ({ _id: membershipId, name: displayName, detail: roleLabel })) : [];
  const ready = Array.isArray(activeItems) && Array.isArray(candidates);
  const restoring = !!row?.isArchived;
  const title = archiving ? `Archive ${row?.name}?` : review ? `Review ${noun} changes` : `${restoring ? "Restore" : row ? "Edit" : "New"} ${noun}`;

  async function reviewChanges() {
    if (busy) return;
    const values = { schoolId, name: name.trim(), membershipIds };
    const intent: Intent | undefined = archiving ? row && ("subjectIds" in row
      ? { kind: "department", operation: "archive", args: { schoolId, scopeId: row._id } }
      : { kind: "class_section", operation: "archive", args: { schoolId, scopeId: row._id } })
      : department
        ? { kind: "department", operation: "save", args: { ...values, scopeId: row && "subjectIds" in row ? row._id : undefined, code: code.trim() || undefined, subjectIds } }
        : { kind: "class_section", operation: "save", args: { ...values, scopeId: row && "classIds" in row ? row._id : undefined,
          classIds, canCertifyReports: canGrantReports && certify, canPublishReports: canGrantReports && publish } };
    if (!intent || (!archiving && (!ready || !values.name))) return;
    setBusy(true);
    setIssue("");
    try {
      const preview = intent.kind === "department"
        ? intent.operation === "save" ? await client.query(leadership.previewSaveDepartment, intent.args) : await client.query(leadership.previewArchiveDepartment, intent.args)
        : intent.operation === "save" ? await client.query(leadership.previewSaveClassSection, intent.args) : await client.query(leadership.previewArchiveClassSection, intent.args);
      if (row && (!preview.current || preview.current.isArchived !== restoring)) {
        setIssue("This record changed. Close this panel and reopen it from the list.");
        return;
      }
      setReview({ intent, preview, idempotencyKey: crypto.randomUUID() });
    } catch (error) {
      setIssue(leadershipError(error, "We couldn't review this change. Try again."));
    } finally { setBusy(false); }
  }

  async function confirm() {
    if (!review || busy) return;
    const { intent, preview, idempotencyKey } = review;
    const keys = { reviewedKey: preview.reviewedKey, idempotencyKey };
    setBusy(true);
    setIssue("");
    try {
      if (intent.kind === "department") {
        if (intent.operation === "save") await saveDepartment({ ...intent.args, ...keys });
        else await archiveDepartment({ ...intent.args, ...keys });
      } else {
        if (intent.operation === "save") await saveClassSection({ ...intent.args, ...keys });
        else await archiveClassSection({ ...intent.args, ...keys });
      }
      onConfirmed(preview.change.operation === "save" ? preview.change.name : preview.current?.name ?? noun);
    } catch (error) {
      if (isStaleReview(error)) setReview(undefined);
      setIssue(leadershipError(error, "We couldn't confirm this change. Try confirming again."));
    } finally { setBusy(false); }
  }

  return <WorkspaceDialog title={title} placement="right" wide scrollBody onClose={onClose} closeDisabled={busy}>
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); void (review ? confirm() : reviewChanges()); }}>
      {archiving && <p className="text-sm text-ui-fg-muted">All head assignments are removed immediately. Posted reports are unaffected. If you restore this {noun}, choose the heads again.</p>}
      {review ? <ScopeReview preview={review.preview} items={Array.isArray(activeItems) ? activeItems : []} staff={staff} /> : !archiving && <>
        {restoring && <p className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">Choose the heads again. Archiving removed the previous appointments.</p>}
        <ScopeFields {...{ name, setName, code, setCode, department, canGrantReports, certify, setCertify, publish, setPublish, busy }}
          picker={department ? { kind: "subjects", items: Array.isArray(subjects) ? subjects : undefined, ids: subjectIds, onChange: setSubjectIds }
            : { kind: "classes", items: Array.isArray(classes) ? classes : undefined, ids: classIds, onChange: setClassIds }}
          staff={Array.isArray(candidates) ? staff : undefined} membershipIds={membershipIds} setMembershipIds={setMembershipIds}
          hadReportAccess={!!(row && "canCertifyReports" in row && (row.canCertifyReports || row.canPublishReports))} />
        {optionsError && <p role="alert" className="text-sm text-status-error-fg">{leadershipError(optionsError, "We couldn't load the choices. Close this panel and try again.")}</p>}
      </>}
      {issue && <p role="alert" className="text-sm text-status-error-fg">{issue}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => {
          if (review && !archiving) { setReview(undefined); setIssue(""); } else onClose();
        }}>{review && !archiving ? "Back to changes" : "Cancel"}</button>
        <button type="submit" className={workspacePrimaryClass} disabled={busy || (!review && !archiving && (!ready || !name.trim()))}>
          {busy ? review ? "Confirming…" : "Reviewing…" : review ? archiving ? "Confirm archive" : restoring ? `Restore ${noun}` : "Save changes" : archiving ? "Review archive" : "Review changes"}
        </button>
      </div>
    </form>
  </WorkspaceDialog>;
}
