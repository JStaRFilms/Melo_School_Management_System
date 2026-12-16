import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import { appToast } from "@school/shared/toast";
import { StatusBadge, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { ClassSession } from "./ClassDetailsDialog";
import type { ClassRow } from "./ClassList";

const setup = api.functions.academic.academicSetup;

export function FormTeacherDialog({ schoolId, session, row, onClose }: {
  schoolId: Id<"schools">; session: ClassSession; row: ClassRow; onClose: () => void;
}) {
  const teachers = useQuery(setup.listTeachers, { schoolId });
  const updateClass = useMutation(setup.updateClass);
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const requestDeparture = useDirtyForm({ name: "Form teacher assignment", isDirty: !!choice || saving, discard: () => {
    if (saving) throw new Error("Assignment save in progress");
  } });
  const useDefault = choice === "default";
  const nextTeacher = teachers?.find(teacher => teacher._id === choice)?._id;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || (!nextTeacher && !useDefault)) return;
    setSaving(true);
    setError(false);
    try {
      await updateClass({ schoolId, classId: row._id, sessionId: session._id, formTeacherId: useDefault ? null : nextTeacher });
      appToast.success(useDefault && !session.isActive ? "Class default will be used for this session, if set" : "Form teacher updated");
      onClose();
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return <WorkspaceDialog title="Assign form teacher" description={`${row.name} · ${session.name}`} onClose={onClose}
    beforeClose={() => requestDeparture({ kind: "close" })} closeDisabled={saving}>
    <form className="space-y-4 text-sm" onSubmit={save}>
      <p className="text-ui-fg-muted">{row.formTeacherId ? <>Teacher shown for this session: <strong>{row.formTeacherName ?? "name unavailable"}</strong>.</>
        : "No active form teacher is shown for this session."}</p>
      {teachers ? <label className="grid gap-1 text-xs font-bold">Form teacher
        <select value={choice} onChange={event => setChoice(event.target.value)} className={workspaceInputClass} disabled={saving}>
          <option value="" disabled>Choose a change</option>
          {(row.formTeacherId || !session.isActive) && <option value="default">{session.isActive ? "Remove form teacher" : "Use class default"}</option>}
          {teachers.map(teacher => <option key={teacher._id} value={teacher._id}>{teacher.name}</option>)}
        </select>
      </label> : <p role="status">Loading teachers…</p>}
      <p className="text-xs text-ui-fg-muted">{session.isActive
        ? "Changing the current session’s teacher also changes the default for sessions without their own assignment."
        : "Sessions without their own assignment use the class’s default teacher, if one is set."}</p>
      {error && <p role="alert" className="text-status-error-fg">Couldn’t save the form teacher. Try again.</p>}
      <button type="submit" disabled={saving || (!useDefault && !nextTeacher)} className={workspacePrimaryClass}>
        {saving ? "Saving…" : "Save assignment"}
      </button>
    </form>
  </WorkspaceDialog>;
}

export function ArchiveClassDialog({ schoolId, row, rosterUrl, onClose, onArchived }: {
  schoolId: Id<"schools">; row: ClassRow; rosterUrl?: string; onClose: () => void; onArchived: () => void;
}) {
  const archive = useMutation(setup.archiveClass);
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState(false);

  async function save() {
    setSaving(true);
    setError(false);
    try {
      await archive({ schoolId, classId: row._id });
      appToast.success("Class archived");
      onArchived();
    } catch (failure) {
      // The existing archive guard checks enrolled learners and staged moves across sessions.
      if (getUserFacingErrorMessage(failure, "").startsWith("Move all enrolled students out of ")) setBlocked(true);
      else setError(true);
    } finally {
      setSaving(false);
    }
  }

  return <WorkspaceDialog title={blocked ? "This class can’t be archived" : `Archive ${row.name}?`}
    description={blocked ? row.name : undefined} onClose={onClose} closeDisabled={saving}>
    {blocked ? <div className="space-y-4 text-sm">
      <StatusBadge label="Learners still assigned" tone="warning" borderStyle="dashed" />
      <p>Move learners out of this class and review any moves planned for future sessions before trying again.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspaceControlClass} onClick={onClose}>Back to classes</button>
        {rosterUrl && <Link href={rosterUrl} className={workspacePrimaryClass}>Open class roster</Link>}
      </div>
    </div> : <div className="space-y-4 text-sm">
      <p>Archiving removes this class from active class lists. Past grades and enrollment records are kept.</p>
      <p className="text-ui-fg-muted">A class with learners still assigned cannot be archived.</p>
      {error && <p role="alert" className="text-status-error-fg">Couldn’t archive this class. Try again.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={saving} className={workspaceControlClass} onClick={onClose}>Cancel</button>
        <button type="button" disabled={saving} className={`${workspaceControlClass} border-status-error-border bg-status-error-bg text-status-error-fg`} onClick={() => void save()}>
          {saving ? "Archiving…" : "Archive class"}
        </button>
      </div>
    </div>}
  </WorkspaceDialog>;
}
