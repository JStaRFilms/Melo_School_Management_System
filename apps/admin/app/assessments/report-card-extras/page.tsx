"use client";

export const dynamic = "force-dynamic";

import { AdminHeader } from "@/components/ui/AdminHeader";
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
    : <div role="status" className="p-6 text-slate-700">Loading report extras workspace...</div>;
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
  const hasSelection = Boolean(selection.sessionId && selection.termId && selection.classId && selection.studentId);

  const klass = classes.find(c => c.id === selection.classId);

  if (clearingTuple) return <div role="status" className="p-6 text-slate-700">Loading report extras workspace...</div>;
  if (wrongBranch) return <div role="status" className="p-6 text-slate-700">These report extras belong to a different branch. Select that branch before opening them.</div>;
  if (invalid || (rawClasses && !classIsValid)) return <UnavailableClassSelection href="/assessments/report-card-extras" />;

  return (
    <div className="min-h-full lg:h-full lg:min-h-0 flex flex-col bg-slate-50/50">
      <div className="relative flex-1 flex flex-col lg:flex-row-reverse lg:min-h-0 lg:overflow-hidden">
        {/* Sidebar Bucket */}
        <aside className="w-full lg:w-[380px] lg:h-full lg:overflow-y-auto border-b lg:border-b-0 lg:border-l bg-white/40 backdrop-blur-xl custom-scrollbar shrink-0">
          <div className="p-4 py-6 md:p-8 space-y-6">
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
              isLoadingStudents={Boolean(selection.classId && selection.sessionId && selection.termId) && rawStudents === undefined}
            />

            <div className="pt-4 border-t border-slate-200/60 p-1">
              <h4 className="text-[9px] font-bold uppercase tracking-[0.2em] text-slate-400">
                Admin Access
              </h4>
              <p className="mt-1 text-[10px] leading-relaxed font-medium text-slate-400">
                Admin edits bypass standard lock periods and entry windows. Use with caution.
              </p>
            </div>
          </div>
        </aside>

        {/* Main Bucket */}
        <main className="flex-1 lg:min-h-0 lg:h-full lg:overflow-y-auto custom-scrollbar">
          <div className="max-w-[1200px] mx-auto px-4 py-6 md:px-8 md:py-8 space-y-6 md:space-y-8 pb-8">
            <AdminHeader
              label="Assessments"
              title="Report Fields"
              description="Edit conduct, skills, remarks, and other report card fields."
            />

            {klass && session && term && <ClassWorkspaceContext selection={{ schoolId, classId: klass.id, sessionId: session.id, termId: term.id }}
              className={klass.name} sessionName={session.name} termName={term.name} dirtyForm={{
                name: "Report fields", isDirty: dirty, discard: () => { setDirty(false); setEditorVersion(version => version + 1); },
              }} />}

            <ExtrasWorkspace
              key={editorVersion}
              entry={visibleEntry}
              isLoading={hasSelection && entry === undefined && students.length > 0}
              hasSelection={hasSelection}
              hasStudents={students.length > 0}
              reportCardHref={reportCardHref}
              onDirtyChange={setDirty}
              onSave={(bundleValues) =>
                saveEntry({ ...(selection as Required<ExtrasSelection>), schoolId, bundleValues } as never)
              }
            />
          </div>
        </main>
      </div>
    </div>
  );
}
