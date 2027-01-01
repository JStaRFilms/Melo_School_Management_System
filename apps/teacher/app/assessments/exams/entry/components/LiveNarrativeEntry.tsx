"use client";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { useDirtyForm } from "@school/shared/drafts";
import { useRouter } from "next/navigation";
import { NarrativeSubjectEntry, type CommentRow } from "@school/shared";
import type { Id as ConvexId } from "@school/convex/_generated/dataModel";
import type { SelectionState, Id } from "@/lib/types";

function UnsavedNarrativeDraft({ dirty, discard }: { dirty: boolean; discard: () => void }) {
  useDirtyForm({ name: "Subject comments", isDirty: dirty, discard });
  return null;
}

export function LiveNarrativeEntry({ selection, schoolId }: { selection: SelectionState; schoolId: Id<"schools"> }) {
  const router = useRouter();
  const [reset, setReset] = useState(0);
  const saving = useRef(0);
  const sessions = useQuery("functions/academic/teacherSelectors:getTeacherSessions" as never, { schoolId } as never) as { _id: string; name: string }[] | undefined;
  const terms = useQuery("functions/academic/teacherSelectors:getTermsBySession" as never, selection.sessionId ? { schoolId, sessionId: selection.sessionId } as never : "skip") as { id: string; name: string }[] | undefined;
  const classes = useQuery("functions/academic/teacherSelectors:getTeacherAssignableClasses" as never, { schoolId } as never) as { _id: string; name: string }[] | undefined;
  const subjects = useQuery("functions/academic/narrativeEntrySheet:getSubjectOptions" as never, selection.classId && selection.sessionId && selection.termId ? { schoolId, classId: selection.classId, sessionId: selection.sessionId, termId: selection.termId } as never : "skip") as { id: string; name: string }[] | undefined;
  const validSubject = subjects?.some(s => s.id === selection.subjectId) ?? false;
  const ready = selection.sessionId && selection.termId && selection.classId && selection.subjectId && validSubject;
  const rows = useQuery("functions/academic/narrativeEntrySheet:getSheet" as never, ready ? { schoolId, sessionId: selection.sessionId, termId: selection.termId, classId: selection.classId, subjectId: selection.subjectId } as never : "skip") as CommentRow[] | undefined;
  const save = useMutation(api.functions.academic.narrativeReports.saveDraft);
  const discard = () => {
    if (saving.current) throw new Error("Wait for the subject comments to finish saving.");
    setReset(value => value + 1);
  };
  return <div className="teacher-narrative-entry"><NarrativeSubjectEntry key={reset} renderContext={dirty => <UnsavedNarrativeDraft dirty={dirty} discard={discard} />} selection={selection} sessions={sessions?.map(s => ({ id: s._id, name: s.name })) ?? []} terms={terms ?? []} classes={classes?.map(c => ({ id: c._id, name: c.name })) ?? []} subjects={subjects ?? []} rows={ready ? rows : undefined} subjectUnavailable={Boolean(selection.subjectId && subjects && !validSubject)} onSelect={(field, value) => {
    const params = new URLSearchParams(window.location.search);
    if (value) params.set(field, value); else params.delete(field);
    if (field === "sessionId") { params.delete("termId"); params.delete("classId"); params.delete("subjectId"); }
    if (field === "termId") { params.delete("classId"); params.delete("subjectId"); }
    if (field === "classId") params.delete("subjectId");
    router.replace(`?${params.toString()}`);
  }} onSave={async (studentId, comment) => {
    const { sessionId, termId, classId, subjectId } = selection;
    if (!sessionId || !termId || !classId || !subjectId || !validSubject) throw new Error("Select a subject first");
    saving.current += 1;
    try {
      await save({
        schoolId: schoolId as ConvexId<"schools">,
        studentId: studentId as ConvexId<"students">,
        sessionId: sessionId as ConvexId<"academicSessions">,
        termId: termId as ConvexId<"academicTerms">,
        classId: classId as ConvexId<"classes">,
        subjectId: subjectId as ConvexId<"subjects">,
        comment,
      });
    } finally { saving.current -= 1; }
  }} /></div>;
}
