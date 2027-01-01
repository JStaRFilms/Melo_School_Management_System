import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { useDirtyForm } from "@school/shared/drafts";
import { WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { ClassAggregationManager } from "./ClassAggregationManager";
import type { ClassRow } from "./ClassList";

const setup = api.functions.academic.academicSetup;
export type ClassSession = FunctionReturnType<typeof setup.listSessions>[number];
type Offering = FunctionReturnType<typeof setup.getClassSubjects>[number];
type Subject = FunctionReturnType<typeof setup.listSubjects>[number];
type Teacher = FunctionReturnType<typeof setup.listTeachers>[number];
type Section = "details" | "subjectTeachers" | "reportGroups";

type Props = {
  schoolId: Id<"schools">; branchName?: string; session?: ClassSession; row?: ClassRow;
  canListTeachers: boolean; canAssignSubjects: boolean; onTeacher?: () => void; onClose: () => void;
};

export function ClassDetailsDialog({ schoolId, branchName, session, row, canListTeachers, canAssignSubjects, onTeacher, onClose }: Props) {
  const [section, setSection] = useState<Section>("details");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestDeparture = useDirtyForm({ name: row ? `Edit ${row.name}` : "Add class", isDirty: dirty || busy, discard: () => {
    if (busy) throw new Error("Class save in progress");
  } });
  const beforeClose = () => requestDeparture({ kind: "close" });
  const goTo = async (action: () => void) => {
    if (!busy && await beforeClose()) {
      setDirty(false);
      action();
    }
  };
  const offerings = useQuery(setup.getClassSubjects, row ? { schoolId, classId: row._id } : "skip");
  const subjects = useQuery(setup.listSubjects, section === "details" ? { schoolId } : "skip");
  const teachers = useQuery(setup.listTeachers, canListTeachers && ((!row && session) || (section === "subjectTeachers" && canAssignSubjects)) ? { schoolId } : "skip");
  const title = section === "subjectTeachers" ? "Subject teachers" : section === "reportGroups" ? "Report subject groups"
    : row ? `Edit ${row.name}` : "Add class";

  return <WorkspaceDialog title={title} description={section === "details" ? branchName : row?.name}
    placement="right" wide scrollBody onClose={onClose} beforeClose={beforeClose} closeDisabled={busy}>
    {section === "details" ? subjects && (!row || offerings) ? <ClassDetailsForm schoolId={schoolId} row={row}
      session={session} offerings={offerings ?? []} subjects={subjects} teachers={teachers}
      showTeacherPicker={!row && !!session && canListTeachers} onDirty={setDirty} onBusy={setBusy} busy={busy} onSaved={onClose}
      onTeacher={onTeacher ? () => void goTo(onTeacher) : undefined}
      onSubjectTeachers={row ? () => void goTo(() => setSection("subjectTeachers")) : undefined}
      onReportGroups={row ? () => void goTo(() => setSection("reportGroups")) : undefined}
    /> : <p role="status" className="text-sm text-ui-fg-muted">Loading class details…</p> : <div className="grid gap-3">
      {section === "subjectTeachers" && row && (offerings ? <SubjectTeachers schoolId={schoolId} classId={row._id} offerings={offerings}
        teachers={teachers} canViewNames={canListTeachers || canAssignSubjects} canAssign={canAssignSubjects && canListTeachers}
        saving={busy} onSaving={setBusy} /> : <p role="status" className="text-sm text-ui-fg-muted">Loading subject teachers…</p>)}
      {section === "reportGroups" && row && <ClassAggregationManager schoolId={schoolId} classId={row._id} offerings={offerings} onDirtyChange={setDirty} onBusyChange={setBusy} />}
      <button type="button" disabled={busy} className={`${workspaceControlClass} justify-self-start`} onClick={() => void goTo(() => setSection("details"))}>Back to edit</button>
    </div>}
  </WorkspaceDialog>;
}

function ClassDetailsForm({ schoolId, row, session, offerings, subjects, teachers, showTeacherPicker,
  busy, onDirty, onBusy, onSaved, onTeacher, onSubjectTeachers, onReportGroups }: {
  schoolId: Id<"schools">; row?: ClassRow; session?: ClassSession; offerings: Offering[]; subjects: Subject[];
  teachers?: Teacher[]; showTeacherPicker: boolean; busy: boolean;
  onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void; onSaved: () => void;
  onTeacher?: () => void; onSubjectTeachers?: () => void; onReportGroups?: () => void;
}) {
  const createClass = useMutation(setup.createClass);
  const updateClass = useMutation(setup.updateClass);
  const setClassSubjects = useMutation(setup.setClassSubjects);
  const initialGrade = row?.gradeName ?? row?.name ?? "";
  const initialArm = row?.classLabel ?? "";
  const initialLevel = row?.level ?? "Nursery";
  const [initialSubjects] = useState(() => new Set(offerings.map(item => item.subjectId)));
  const [grade, setGrade] = useState(initialGrade);
  const [arm, setArm] = useState(initialArm);
  const [level, setLevel] = useState(initialLevel);
  const [teacherId, setTeacherId] = useState<Id<"users">>();
  const [selected, setSelected] = useState(initialSubjects);
  const [subjectSearch, setSubjectSearch] = useState("");
  const subjectSearchRef = useRef<HTMLInputElement>(null);
  const [savedClassId, setSavedClassId] = useState<Id<"classes">>();
  const [error, setError] = useState<string>();
  const subjectQuery = subjectSearch.trim().toLowerCase();
  const visibleSubjects = subjects.filter(subject =>
    subject.name.toLowerCase().includes(subjectQuery) || subject.code.toLowerCase().includes(subjectQuery));
  const detailsChanged = grade.trim() !== initialGrade || arm.trim() !== initialArm || level !== initialLevel;
  const subjectsChanged = selected.size !== initialSubjects.size || [...selected].some(id => !initialSubjects.has(id));
  const dirty = detailsChanged || subjectsChanged || !!teacherId || !!savedClassId;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !grade.trim()) return;
    onBusy(true);
    setError(undefined);
    let classId = savedClassId ?? row?._id;
    let detailsSaved = !!savedClassId;
    try {
      const details = { schoolId, gradeName: grade.trim(), level };
      if (!classId) {
        classId = await createClass({ ...details, classLabel: arm.trim() || undefined,
          sessionId: teacherId ? session?._id : undefined, formTeacherId: teacherId });
        detailsSaved = true;
      } else if (!savedClassId && detailsChanged) {
        await updateClass({ ...details, classId, classLabel: arm.trim() || (initialArm ? null : undefined) });
        detailsSaved = true;
      }
      if (subjectsChanged) await setClassSubjects({ schoolId, classId, subjectIds: [...selected] });
      appToast.success(row ? "Class updated" : "Class added");
      onSaved();
    } catch {
      if (detailsSaved && classId) setSavedClassId(classId);
      setError(detailsSaved ? "Class details were saved, but subjects weren’t. Retry to save the subject list."
        : classId && !detailsChanged ? "Couldn’t save the subject list. Try again."
        : row ? "Couldn’t save the class details. Try again." : "Couldn’t add the class. Try again.");
    } finally {
      onBusy(false);
    }
  }

  return <form className="grid gap-3" onSubmit={save}>
    <WorkspacePanel compact title="Class details">
      <fieldset disabled={busy || !!savedClassId} className="grid gap-2.5 px-3 pb-3 text-xs font-bold sm:grid-cols-2">
        <label className="grid gap-1">Grade or year
          <input required value={grade} onChange={event => setGrade(event.target.value)} className={workspaceInputClass} placeholder="e.g. JSS 2" />
        </label>
        <label className="grid gap-1">Arm or stream (optional)
          <input value={arm} onChange={event => setArm(event.target.value)} className={workspaceInputClass} placeholder="e.g. Blue" />
        </label>
        <label className="grid gap-1 sm:col-span-2">School level
          <select className={workspaceInputClass} value={level} onChange={event => setLevel(event.target.value)}>
            <option>Nursery</option><option>Primary</option><option>Secondary</option>
          </select>
        </label>
        <p className="font-medium text-ui-fg-muted sm:col-span-2">Class details apply across sessions.</p>
      </fieldset>
    </WorkspacePanel>
    {showTeacherPicker && <WorkspacePanel compact title="Form teacher">
      <div className="space-y-2 px-3 pb-3">
        {teachers ? <label className="grid gap-1 text-xs font-bold">Form teacher for {session?.name} (optional)
          <select className={workspaceInputClass} disabled={busy || !!savedClassId} value={teacherId ?? ""}
            onChange={event => setTeacherId(teachers.find(item => item._id === event.target.value)?._id)}>
            <option value="">Choose later</option>
            {teachers.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select>
        </label> : <p role="status" className="text-sm text-ui-fg-muted">Loading teachers…</p>}
        <p className="text-xs text-ui-fg-muted">Other sessions can use this teacher as the default.</p>
      </div>
    </WorkspacePanel>}
    {onTeacher && <WorkspacePanel compact title="Form teacher" description={`For ${session?.name}`}>
      <div className="px-3 py-2"><button type="button" disabled={busy} className={workspaceControlClass} onClick={onTeacher}>
        {row?.formTeacherId ? "Change form teacher" : "Assign form teacher"}
      </button></div>
    </WorkspacePanel>}
    <WorkspacePanel compact title="Subjects offered" description="These subjects are offered to the whole class. Individual choices are managed in Students.">
      <details className="px-3 pb-3 pt-2">
        <summary className="min-h-11 cursor-pointer py-3 text-xs font-extrabold text-ui-accent-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">
          {selected.size ? `Review offered subjects (${selected.size})` : "Choose subjects (optional)"}
        </summary>
        {subjects.length === 0 ? <p className="text-sm text-ui-fg-muted">No subjects have been added to the school yet.</p>
          : <fieldset disabled={busy} aria-label="Subjects offered" className="min-w-0 space-y-2">
            <div className="flex gap-2">
              <input ref={subjectSearchRef} type="search" aria-label="Search offered subjects" className={workspaceInputClass}
                value={subjectSearch} onChange={event => setSubjectSearch(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
                placeholder="Search subjects by name or code…" />
              {subjectSearch && <button type="button" className={workspaceControlClass} onClick={() => {
                setSubjectSearch("");
                subjectSearchRef.current?.focus();
              }}>Clear</button>}
            </div>
            <p role="status" className="text-xs text-ui-fg-muted">
              Showing {visibleSubjects.length} of {subjects.length} · {selected.size} selected
            </p>
            {visibleSubjects.length ? <div className="max-h-64 divide-y divide-ui-border overflow-y-auto">
              {visibleSubjects.map(subject => <label key={subject._id} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={selected.has(subject._id)} className="size-4 shrink-0 accent-ui-accent-fg" onChange={event => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(subject._id);
                  else next.delete(subject._id);
                  setSelected(next);
                }} />{subject.name}
              </label>)}
            </div> : <p className="text-sm text-ui-fg-muted">No subjects match your search.</p>}
          </fieldset>}
      </details>
    </WorkspacePanel>
    {row && subjectsChanged && <p className="text-xs text-ui-fg-muted">
      Saving a changed subject list clears subject-teacher assignments for this class. Removing a subject also clears learner choices for that subject in the current session and turns off report groups that use it.
    </p>}
    {(onSubjectTeachers || onReportGroups) && <WorkspacePanel compact title="Related class settings">
      <div className="flex flex-wrap gap-2 px-3 pb-3">
        {onSubjectTeachers && <button type="button" className={workspaceControlClass} disabled={busy} onClick={onSubjectTeachers}>Subject teachers</button>}
        {onReportGroups && <button type="button" className={workspaceControlClass} disabled={busy} onClick={onReportGroups}>Report subject groups</button>}
      </div>
    </WorkspacePanel>}
    {error && <p role="alert" className="text-sm font-bold text-status-error-fg">{error}</p>}
    <button type="submit" className={`${workspacePrimaryClass} sm:justify-self-end`} disabled={busy || !grade.trim() || (!!row && !dirty)}>
      {busy ? "Saving…" : savedClassId ? "Retry saving subjects" : row ? "Save class details" : "Add class"}
    </button>
  </form>;
}

function SubjectTeachers({ schoolId, classId, offerings, teachers, canViewNames, canAssign, saving, onSaving }: {
  schoolId: Id<"schools">; classId: Id<"classes">; offerings: Offering[]; teachers?: Teacher[]; canViewNames: boolean; canAssign: boolean;
  saving: boolean; onSaving: (saving: boolean) => void;
}) {
  const assign = useMutation(setup.assignTeacherToClassSubject);
  const [error, setError] = useState<string>();
  const save = async (subjectId: Id<"subjects">, teacherId: Id<"users">) => {
    setError(undefined);
    onSaving(true);
    try {
      await assign({ schoolId, classId, subjectId, teacherId });
      appToast.success("Subject teacher saved");
    } catch {
      setError("Couldn’t save the subject teacher. Try again.");
    } finally {
      onSaving(false);
    }
  };
  return <WorkspacePanel compact title="Subjects offered" description="These teachers teach individual subjects, not the whole class as form teacher.">
    <div className="space-y-2 px-3 pb-3">
      {offerings.length === 0 && <p className="text-sm text-ui-fg-muted">Add subjects before assigning subject teachers.</p>}
      {canAssign && !teachers && <p role="status" className="text-sm text-ui-fg-muted">Loading teachers…</p>}
      {offerings.map(item => <label key={item._id} className="grid gap-1 text-xs font-bold">{item.subjectName}
        {canAssign && teachers ? <select className={workspaceInputClass} disabled={saving}
          value={teachers.some(teacher => teacher._id === item.teacherId) ? item.teacherId : ""}
          onChange={event => {
            const teacher = teachers.find(row => row._id === event.target.value);
            if (teacher) void save(item.subjectId, teacher._id);
          }}>
          <option value="" disabled>{item.teacherName ?? "Choose a teacher"}</option>
          {teachers.map(teacher => <option key={teacher._id} value={teacher._id}>{teacher.name}</option>)}
        </select> : <span className="text-ui-fg-muted">{item.teacherName ?? (canViewNames ? "No teacher shown" : "Teacher details restricted")}</span>}
      </label>)}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
    </div>
  </WorkspacePanel>;
}
