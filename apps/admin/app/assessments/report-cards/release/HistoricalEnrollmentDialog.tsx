"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { recovery, RecoveryNote, RecoveryNotice, studentSummary, useRecoveryOperation, useRecoveryQuery, type RecoveryScope } from "./historicalRecoveryUi";

export type RecoveryStudent = { studentId: Id<"students">; name: string; admissionNumber: string };

function StudentPicker({ scope, knownStudents, onSelect }: {
  scope: RecoveryScope; knownStudents: Id<"students">[]; onSelect: (student: RecoveryStudent) => void;
}) {
  const [search, setSearch] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [recordLink, setRecordLink] = useState("");
  const operation = useRecoveryOperation();
  const convex = useConvex();
  const results = useRecoveryQuery(api.functions.adminSearch.quickStudentSearch, submitted.length >= 2
    ? { schoolId: scope.schoolId, search: submitted } : null);
  const options = Array.isArray(results) ? results.filter(student => !knownStudents.includes(student.studentId)) : undefined;
  return <div className="space-y-4">
    <form className="space-y-2" onSubmit={event => { event.preventDefault(); setSubmitted(search.trim()); }}>
      <label className="block space-y-1 text-sm font-bold"><span>Student name or admission number</span>
        <input type="search" className={workspaceInputClass} value={search} maxLength={100} onChange={event => setSearch(event.target.value)} />
      </label>
      <button type="submit" className={workspaceControlClass} disabled={search.trim().length < 2}>Find student</button>
      {submitted.length >= 2 && (results instanceof Error ? <RecoveryNotice text="Could not find students. Check the search or use a student record link." error />
        : !options ? <p role="status">Finding students…</p> : options.length ? <ul className="space-y-1">
          {options.map(student => <li key={student.studentId}><button type="button" className={workspaceControlClass}
            onClick={() => onSelect(student)}>{student.name} · {student.admissionNumber}</button></li>)}
        </ul> : <p role="status">No matching students to add.</p>)}
    </form>
    <form className="space-y-2 border-t border-ui-border pt-3" onSubmit={event => {
      event.preventDefault();
      void operation.run(async () => {
        let id: string | null = null;
        try {
          const url = new URL(recordLink, window.location.origin);
          if (url.pathname === "/admin/records/student") id = url.searchParams.get("studentId");
        } catch { /* Invalid links are handled below. */ }
        if (!id || !/^[a-z0-9]+$/i.test(id)) throw new Error();
        const studentId = id as Id<"students">;
        if (knownStudents.includes(studentId)) throw new Error();
        const student = await convex.query(studentSummary, { schoolId: scope.schoolId, studentId });
        if (!student) throw new Error();
        onSelect({ studentId, ...student });
      }, "Choose a student record from this school that isn’t already on the list.");
    }}>
      <label className="block space-y-1 text-sm font-bold"><span>Student record link</span>
        <input className={workspaceInputClass} value={recordLink} maxLength={500} disabled={operation.pending}
          onChange={event => setRecordLink(event.target.value)} />
        <span className="block text-xs font-normal text-ui-fg-muted">If search misses a transferred or archived student, paste their Melo student record link.</span>
      </label>
      <button type="submit" className={workspaceControlClass} disabled={operation.pending || !recordLink.trim()}>
        {operation.pending ? "Checking…" : "Open student record"}
      </button>
      {operation.error && <RecoveryNotice text={operation.error} error />}
    </form>
  </div>;
}

export function HistoricalEnrollmentDialog({ scope, context, candidate, knownStudents, onClose, onSaved }: {
  scope: RecoveryScope; context: string; candidate?: RecoveryStudent; knownStudents: Id<"students">[];
  onClose: () => void; onSaved: () => void;
}) {
  const convex = useConvex();
  const confirm = useMutation(recovery.confirmHistoricalEnrollmentEvidence);
  const operation = useRecoveryOperation();
  const [student, setStudent] = useState(candidate);
  const [subjectIds, setSubjectIds] = useState<Id<"subjects">[]>([]);
  const [recordedIds, setRecordedIds] = useState<Id<"subjects">[]>([]);
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");
  const [review, setReview] = useState<{
    args: FunctionArgs<typeof recovery.previewHistoricalEnrollmentRecovery>;
    result: FunctionReturnType<typeof recovery.previewHistoricalEnrollmentRecovery>;
  } | null>(null);
  const subjects = useRecoveryQuery(api.functions.academic.academicSetup.listSubjects, student ? { schoolId: scope.schoolId } : null);
  const termResults = useRecoveryQuery(api.functions.academic.reportCards.getStudentRecordResults,
    student ? { ...scope, studentId: student.studentId } : null);
  const subjectNames = new Map((Array.isArray(subjects) ? subjects : []).map(subject => [subject._id, subject.name]));
  // The term's report may name a subject no longer in the active directory. It does not confirm the student's subject list.
  if (termResults && !(termResults instanceof Error) && termResults.classId === scope.classId) {
    for (const row of termResults.results) subjectNames.set(row.subjectId as Id<"subjects">, row.subjectName);
  }
  const subjectName = (id: Id<"subjects">) => subjectNames.get(id) ?? "Subject not found";
  const options = [...subjectNames].filter(([id, name]) => subjectIds.includes(id) || name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a[1].localeCompare(b[1]));
  const provenanceNote = note.trim();

  return <WorkspaceDialog title={review ? "Review enrollment evidence" : candidate ? "Confirm enrollment and subjects" : "Add a student from the register"}
    description={context} onClose={onClose} closeDisabled={operation.pending} placement="right" wide scrollBody>
    {!student ? <StudentPicker scope={scope} knownStudents={knownStudents} onSelect={setStudent} /> : <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (review || !subjectIds.length || !provenanceNote) return;
      const args = { ...scope, studentId: student.studentId, subjectIds, useRecordedGradeFor: recordedIds, provenanceNote };
      void operation.run(async () => {
        setReview({ args, result: await convex.query(recovery.previewHistoricalEnrollmentRecovery, args) });
      }, "Could not review the enrollment evidence. Try again.");
    }}>
      <p className="break-words text-sm"><strong>{student.name}</strong> · {student.admissionNumber}</p>
      {review ? <>
        <div className="space-y-2 text-sm">
          <h3 className="font-bold">Complete subject list</h3>
          <p>{review.result.subjectIds.map(subjectName).join(", ")}</p>
          <h3 className="font-bold">Recorded grades</h3>
          {review.result.recordedGrades.length ? <ul className="space-y-1">
            {review.result.recordedGrades.map(grade => <li key={grade.subjectId} className="break-words">
              {subjectName(grade.subjectId)} · {grade.total}% · {grade.gradeLetter}{grade.remark ? ` · ${grade.remark}` : ""}
            </li>)}
          </ul> : <p>{review.args.useRecordedGradeFor?.length ? "No saved grades could be verified in this review." : "None selected."}</p>}
          <p className="break-words"><strong>Source:</strong> {review.args.provenanceNote}</p>
        </div>
        {review.result.blockers.map(blocker => <RecoveryNotice key={blocker.code} text={blocker.message} error />)}
        {review.result.reviewedDigest && <>
          {!review.result.scoreSubjectIds.length && <RecoveryNotice text="No scores were found. Missing scores still block certification." />}
          <p className="text-sm text-ui-fg-muted">Confirmed evidence can’t be replaced here.</p>
        </>}
      </> : <>
        <p className="text-sm text-ui-fg-muted">Use the original register, not today’s class. Check every subject the student took.</p>
        {!candidate && <RecoveryNotice text="Adding a student without scores does not make their report ready to certify." />}
        <fieldset className="space-y-2" disabled={operation.pending}>
          <legend className="mb-1 text-sm font-bold">Subjects from this term</legend>
          <input type="search" aria-label="Search subjects" className={workspaceInputClass} value={search}
            onChange={event => setSearch(event.target.value)} />
          {subjects instanceof Error ? <RecoveryNotice text="Could not load the school subject list." error />
            : subjects === undefined ? <p role="status">Loading subjects…</p> : !options.length && <p role="status">No matching subjects.</p>}
          <div className="max-h-60 space-y-1 overflow-y-auto">
            {options.map(([id, name]) => <label key={id} className="flex min-h-11 items-center gap-2 rounded-lg border border-ui-border px-2 text-sm">
              <input type="checkbox" className="size-4 shrink-0 accent-ui-accent" checked={subjectIds.includes(id)}
                disabled={subjectIds.length >= 100 && !subjectIds.includes(id)} onChange={event => {
                  setSubjectIds(ids => event.target.checked ? [...ids, id] : ids.filter(value => value !== id));
                  if (!event.target.checked) setRecordedIds(ids => ids.filter(value => value !== id));
                }} /> <span className="break-words">{name}</span>
            </label>)}
          </div>
          <p className="text-xs text-ui-fg-muted">{subjectIds.length} selected · Up to 100</p>
        </fieldset>
        {subjectIds.length > 0 && <fieldset className="space-y-1" disabled={operation.pending}>
          <legend className="text-sm font-bold">Use a verified recorded grade (optional)</legend>
          <p className="text-xs text-ui-fg-muted">Review the saved grade and remark against the original record. Otherwise the historical bands are used.</p>
          {subjectIds.map(id => <label key={id} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 shrink-0 accent-ui-accent" checked={recordedIds.includes(id)}
              onChange={event => setRecordedIds(ids => event.target.checked ? [...ids, id] : ids.filter(value => value !== id))} />
            Use saved grade for {subjectName(id)}
          </label>)}
        </fieldset>}
        <RecoveryNote label="Source reference" value={note} onChange={setNote} disabled={operation.pending} />
      </>}
      {operation.error && <RecoveryNotice text={operation.error} error />}
      <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
        {review ? <>
          <button type="button" className={workspaceControlClass} disabled={operation.pending}
            onClick={() => { setReview(null); operation.clearError(); }}>Back to edit</button>
          <button type="button" className={workspacePrimaryClass} disabled={operation.pending || !review.result.reviewedDigest}
            onClick={() => {
              if (!review.result.reviewedDigest) return;
              const args = operation.writeArgs(review.result.reviewedDigest);
              void operation.run(async () => {
                await confirm({ ...review.args, ...args });
                onSaved();
              }, "Could not confirm the evidence was saved. Try again or review the student’s records.");
            }}>{operation.pending ? "Confirming…" : "Confirm evidence"}</button>
        </> : <>
          {!candidate && <button type="button" className={workspaceControlClass} disabled={operation.pending}
            onClick={() => { setStudent(undefined); setSubjectIds([]); setRecordedIds([]); setNote(""); setSearch(""); operation.clearError(); }}>Change student</button>}
          <button type="submit" className={workspacePrimaryClass} disabled={operation.pending || !subjectIds.length || !provenanceNote}>
            {operation.pending ? "Checking…" : "Review evidence"}
          </button>
        </>}
      </div>
    </form>}
  </WorkspaceDialog>;
}
