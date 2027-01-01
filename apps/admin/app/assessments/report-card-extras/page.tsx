"use client";

import Link from "next/link";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { buildReportCardHref } from "@school/shared";
import { useMutation,useQuery } from "convex/react";
import { ClassWorkspaceContext, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { useClassPeriod } from "@/useClassPeriod";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/AuthProvider";
import { useEffect, useMemo, useState } from "react";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { ExtrasSelectionBar } from "./components/ExtrasSelectionBar";
import { ExtrasWorkspace } from "./components/ExtrasWorkspace";
import type { ExtrasEntry,ExtrasSelection,SelectorOption } from "./components/types";

export default function AdminReportCardExtrasPage() {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready"
    ? workspaceAccess.branch.schoolId as Id<"schools"> : null;
  const [branch, setBranch] = useState<{ schoolId: Id<"schools"> | null; switched: boolean }>({ schoolId: null, switched: false });
  if (schoolId && branch.schoolId !== schoolId)
    setBranch({ schoolId, switched: branch.schoolId !== null || branch.switched });
  return schoolId
    ? <AdminReportCardExtrasContent key={schoolId} schoolId={schoolId}
        resetTuple={branch.switched} canEdit={workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("academic.assessments.enter")} />
    : <p role="status" className="py-4 text-sm text-ui-fg-muted">Loading report fields…</p>;
}

function AdminReportCardExtrasContent({ schoolId, resetTuple, canEdit }: {
  schoolId: Id<"schools">; resetTuple: boolean; canEdit: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const [clearingTuple, setClearingTuple] = useState(resetTuple);
  const linkedSchoolId = searchParams.get("schoolId");
  const wrongBranch = linkedSchoolId !== null && linkedSchoolId !== schoolId;
  const canQuery = !clearingTuple && !wrongBranch;
  useEffect(() => {
    if (!clearingTuple) return;
    const clean = new URLSearchParams(searchParamsString);
    for (const key of ["schoolId", "sessionId", "termId", "classId", "studentId", "returnTo"])
      clean.delete(key);
    if (clean.toString() !== searchParamsString)
      router.replace(`/assessments/report-card-extras${clean.size ? `?${clean}` : ""}`);
    else setClearingTuple(false);
  }, [clearingTuple, router, searchParamsString]);
  const selection = useMemo<ExtrasSelection>(() => ({ sessionId: searchParams.get("sessionId"), termId: searchParams.get("termId"), classId: searchParams.get("classId"), studentId: searchParams.get("studentId") }), [searchParams]);

  const { sessions: rawSessions, terms: rawTerms, session, term, invalid } = useClassPeriod(canQuery ? schoolId : undefined, selection.sessionId, selection.termId);
  const [dirty, setDirty] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const rawClasses = useQuery("functions/academic/adminSelectors:getAllClasses" as never, canQuery ? ({ schoolId } as never) : ("skip" as never)) as SelectorOption[] | undefined;
  const sessions = rawSessions ?? [];
  const terms = rawTerms ?? [];
  const classes = rawClasses ?? [];

  const classIsValid = !selection.classId || classes.some((option) => option.id === selection.classId);
  const rawStudents = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    canQuery && session && term && selection.classId && classIsValid
      ? ({ schoolId, sessionId: selection.sessionId, termId: selection.termId, classId: selection.classId } as never)
      : ("skip" as never)
  ) as Array<{ studentId: string; studentName: string; admissionNumber: string; passportUrl?: string | null }> | undefined;
  const students = rawStudents?.map((student) => ({ id: student.studentId, name: `${student.studentName} (${student.admissionNumber})` })) ?? [];
  const studentIsValid = !selection.studentId || students.some((option) => option.id === selection.studentId);

  const entry = useQuery("functions/academic/reportCardExtras:getStudentReportCardExtrasEntry" as never, canQuery && session && term && selection.classId && selection.studentId && classIsValid && studentIsValid ? ({ schoolId, sessionId: selection.sessionId, termId: selection.termId, classId: selection.classId, studentId: selection.studentId } as never) : ("skip" as never)) as ExtrasEntry | undefined;
  const visibleEntry = useMemo<ExtrasEntry | undefined>(
    () =>
      entry && !canEdit
        ? {
            ...entry,
            canEdit: false,
            bundles: entry.bundles.map((bundle) => ({
              ...bundle,
              sections: bundle.sections.map((section) => ({
                ...section,
                fields: section.fields.map((field) => ({ ...field, canEdit: false })),
              })),
            })),
          }
        : entry,
    [canEdit, entry],
  );
  const saveEntry = useMutation("functions/academic/reportCardExtras:saveStudentReportCardExtrasEntry" as never);

  const currentExtrasUrl = `/assessments/report-card-extras?${new URLSearchParams({ schoolId, sessionId: selection.sessionId ?? "", termId: selection.termId ?? "", classId: selection.classId ?? "", studentId: selection.studentId ?? "" })}`;
  const baseReportCardHref = buildReportCardHref({
    studentId: selection.studentId,
    sessionId: selection.sessionId,
    termId: selection.termId,
    classId: selection.classId,
  });
  const reportCardHref = baseReportCardHref
    ? `${baseReportCardHref}&schoolId=${encodeURIComponent(schoolId)}&returnTo=${encodeURIComponent(currentExtrasUrl)}`
    : undefined;
  const hasClass = Boolean(session && term && selection.classId);
  const klass = classes.find((option) => option.id === selection.classId);
  const student = rawStudents?.find((option) => option.studentId === selection.studentId);
  const scope = [klass?.name, student?.studentName, term?.name, session?.name].filter(Boolean).join(" · ");

  if (clearingTuple) return <p role="status" className="py-4 text-sm text-ui-fg-muted">Loading report fields…</p>;
  if (wrongBranch) return <p role="status" className="py-4 text-sm text-ui-fg-muted">These report fields belong to a different branch. Switch to that branch to open them.</p>;
  if (invalid || (rawClasses && !classIsValid)) return <UnavailableClassSelection href="/assessments/report-card-extras" />;

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Academics / Report cards" title="Report Fields"
        description={scope || "Edit conduct, skills, comments, and other report card fields."} />
      {klass && session && term && <ClassWorkspaceContext tabsOnly
        selection={{ schoolId, classId: klass.id, sessionId: session.id, termId: term.id }}
        className={klass.name} sessionName={session.name} termName={term.name} dirtyForm={{
          name: "Report fields", isDirty: dirty, discard: () => { setDirty(false); setEditorVersion(version => version + 1); },
        }} />}
      <ExtrasSelectionBar
        selection={selection}
        schoolId={schoolId}
        sessions={sessions}
        terms={terms}
        classes={classes}
        students={students}
        isLoadingSessions={rawSessions === undefined}
        isLoadingTerms={Boolean(selection.sessionId) && rawTerms === undefined}
        isLoadingClasses={rawClasses === undefined}
        isLoadingStudents={hasClass && rawStudents === undefined}
        confirmSelectionChange={() => !dirty || window.confirm("Discard unsaved report fields?")}
      />
      {hasClass && rawStudents === undefined ? (
        <p role="status" className="text-sm text-ui-fg-muted">Loading students…</p>
      ) : hasClass && !students.length ? (
        <p role="status" className="text-sm text-ui-fg-muted">No students are enrolled in this class for the selected period.</p>
      ) : selection.studentId && !studentIsValid && rawStudents ? (
        <p role="status" className="text-sm text-ui-fg-muted">This student is not in the selected class. Choose another student.</p>
      ) : (
        <ExtrasWorkspace
          key={JSON.stringify([selection, editorVersion])}
          entry={visibleEntry}
          isLoading={Boolean(hasClass && student && entry === undefined)}
          hasSelection={Boolean(hasClass && student)}
          reportCardLink={reportCardHref && student ? <Link className={workspaceControlClass} href={reportCardHref}>Report card</Link> : undefined}
          onDirtyChange={setDirty}
          onSave={(bundleValues) =>
            saveEntry({ ...(selection as Required<ExtrasSelection>), schoolId, bundleValues } as never)
          }
        />
      )}
    </div>
  );
}
