"use client";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { NarrativeSubjectEntry, type CommentRow } from "@school/shared";
import type { Id, SelectionState } from "@/types";
import { PageHeader, workspaceContentClass } from "@school/ui";
import styles from "./narrative.module.css";

export function LiveNarrativeEntry({ selection, schoolId, renderContext }: {
  selection: SelectionState; schoolId: Id<"schools">; renderContext?: (dirty: boolean) => ReactNode;
}) {
  const router = useRouter();
  const sessions = useQuery("functions/academic/adminSelectors:getAdminSessions" as never, { schoolId } as never) as { id: string; name: string }[] | undefined;
  const terms = useQuery("functions/academic/adminSelectors:getTermsBySession" as never, selection.sessionId ? { schoolId, sessionId: selection.sessionId } as never : "skip") as { id: string; name: string }[] | undefined;
  const classes = useQuery("functions/academic/adminSelectors:getAllClasses" as never, { schoolId } as never) as { id: string; name: string }[] | undefined;
  const subjects = useQuery("functions/academic/narrativeEntrySheet:getSubjectOptions" as never, selection.classId && selection.sessionId && selection.termId ? { schoolId, classId: selection.classId, sessionId: selection.sessionId, termId: selection.termId } as never : "skip") as { id: string; name: string }[] | undefined;
  const validSubject = subjects?.some(s => s.id === selection.subjectId) ?? false;
  const ready = selection.sessionId && selection.termId && selection.classId && selection.subjectId && validSubject;
  const rows = useQuery("functions/academic/narrativeEntrySheet:getSheet" as never, ready ? { schoolId, sessionId: selection.sessionId, termId: selection.termId, classId: selection.classId, subjectId: selection.subjectId } as never : "skip") as CommentRow[] | undefined;
  const save = useMutation("functions/academic/narrativeReports:saveDraft" as never);
  const className = classes?.find((item) => item.id === selection.classId)?.name;
  return <div className={workspaceContentClass}>
    {!renderContext && <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="Academics / Score entry" title={className ?? "Subject comments"} description="Narrative reporting" />}
    <div className={styles.narrative}><NarrativeSubjectEntry renderContext={renderContext} selection={selection} sessions={sessions ?? []} terms={terms ?? []} classes={classes ?? []} subjects={subjects ?? []} rows={ready ? rows : undefined} subjectUnavailable={Boolean(selection.subjectId && subjects && !validSubject)} onSelect={(field, value) => {
    const params = new URLSearchParams(window.location.search);
    if (value) params.set(field, value); else params.delete(field);
    if (field === "sessionId") { params.delete("termId"); params.delete("classId"); params.delete("subjectId"); }
    if (field === "termId") { params.delete("classId"); params.delete("subjectId"); }
    if (field === "classId") params.delete("subjectId");
    router.replace(`?${params.toString()}`);
  }} onSave={async (studentId, comment) => { if (!ready) throw new Error("Select a subject first"); await save({ schoolId, studentId, comment, sessionId: selection.sessionId, termId: selection.termId, classId: selection.classId, subjectId: selection.subjectId } as never); }} /></div>
  </div>;
}
