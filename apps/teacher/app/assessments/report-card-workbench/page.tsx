"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { buildReportCardHref, getUserFacingErrorMessage } from "@school/shared";
import type { ReportCardSheetData } from "@school/shared";
import { useAuth } from "@/lib/AuthProvider";
import Link from "next/link";
import { SignatureUpload, workspaceInputClass } from "@school/ui";

import { CommentSection } from "./components/CommentSection";
import { ExtrasSection } from "./components/ExtrasSection";
import { ResultsSummary } from "./components/ResultsSummary";
import { SubjectSection } from "./components/SubjectChangeSection";
import { WorkbenchHeader } from "./components/WorkbenchHeader";
import { getDefaultTermId } from "./selection-defaults";
import type {
  SelectorOption,
  StudentOption,
  SubjectMatrix,
  WorkbenchSelection,
} from "./components/types";

interface LegacySelectorOption {
  _id: string;
  name: string;
}

interface BatchStudentRecord {
  studentId: string;
  studentName: string;
  admissionNumber: string;
}

function normalizeLegacyOptions(
  options: LegacySelectorOption[] | undefined
): SelectorOption[] {
  return options?.map((option) => ({
    id: option._id,
    name: option.name,
  })) ?? [];
}

function MySignature({ schoolId }: { schoolId: Id<"schools"> }) {
  const args = { schoolId };
  const signatures = api.functions.academic.teacherSignatures;
  const signature = useQuery(signatures.get, args);
  const save = useAction(signatures.save);
  const remove = useMutation(signatures.remove);
  return <SignatureUpload title="My signature" signature={signature} getErrorMessage={getUserFacingErrorMessage}
    onUpload={async file => { await save({ ...args, bytes: await file.arrayBuffer(), fileName: file.name, contentType: file.type }); }}
    onRemove={async () => { await remove(args); }} />;
}

export default function TeacherReportCardWorkbenchPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { session } = useAuth();
  const releaseKind = searchParams.get("releaseKind") === "midterm_ca" ? "midterm_ca" : "full_term";

  const selection = useMemo<WorkbenchSelection>(
    () => ({
      sessionId: searchParams.get("sessionId"),
      termId: searchParams.get("termId"),
      classId: searchParams.get("classId"),
      studentId: searchParams.get("studentId"),
    }),
    [searchParams]
  );

  const sessions = useQuery(
    "functions/academic/teacherSelectors:getTeacherSessions" as never
  ) as LegacySelectorOption[] | undefined;
  const terms = useQuery(
    "functions/academic/teacherSelectors:getTermsBySession" as never,
    selection.sessionId
      ? ({ sessionId: selection.sessionId } as never)
      : ("skip" as never)
  ) as SelectorOption[] | undefined;
  const activeTerms = useQuery(
    "functions/academic/teacherSelectors:getTeacherActiveTerms" as never
  ) as Array<SelectorOption & { isActive: boolean }> | undefined;
  const classes = useQuery(
    "functions/academic/teacherSelectors:getTeacherAssignableClasses" as never
  ) as LegacySelectorOption[] | undefined;

  const normalizedSessions = normalizeLegacyOptions(sessions);
  const normalizedClasses = normalizeLegacyOptions(classes);

  // â”€â”€ URL param helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  const replaceSelection = useCallback(
    (next: Partial<WorkbenchSelection>) => {
      const params = new URLSearchParams(searchParams.toString());
      const apply = (key: keyof WorkbenchSelection) => {
        const value = next[key];
        if (value === undefined) return;
        if (value) {
          params.set(key, value);
        } else {
          params.delete(key);
        }
      };

      apply("sessionId");
      apply("termId");
      apply("classId");
      apply("studentId");

      const nextQuery = params.toString();
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, {
        scroll: false,
      });
    },
    [pathname, router, searchParams]
  );

  // â”€â”€ Auto-select defaults â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  useEffect(() => {
    if (!selection.sessionId && normalizedSessions.length > 0) {
      replaceSelection({
        sessionId: normalizedSessions[0].id,
        termId: null,
        classId: null,
        studentId: null,
      });
    }
  }, [normalizedSessions, replaceSelection, selection.sessionId]);

  useEffect(() => {
    if (
      selection.sessionId &&
      !selection.termId &&
      terms &&
      terms.length > 0 &&
      activeTerms !== undefined
    ) {
      replaceSelection({
        termId: getDefaultTermId(terms, activeTerms),
        classId: null,
        studentId: null,
      });
    }
  }, [
    activeTerms,
    replaceSelection,
    selection.sessionId,
    selection.termId,
    terms,
  ]);

  useEffect(() => {
    if (!selection.classId && normalizedClasses.length > 0) {
      replaceSelection({
        classId: normalizedClasses[0].id,
        studentId: null,
      });
    }
  }, [normalizedClasses, replaceSelection, selection.classId]);

  // â”€â”€ Student roster â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  const hasClassAndSession = Boolean(
    selection.sessionId && selection.termId && selection.classId
  );

  const rosterRows = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    hasClassAndSession
      ? ({
          classId: selection.classId,
          sessionId: selection.sessionId,
          termId: selection.termId,
        } as never)
      : ("skip" as never)
  ) as BatchStudentRecord[] | undefined;

  const roster = useMemo<StudentOption[]>(
    () =>
      rosterRows?.map((student) => ({
        id: student.studentId,
        name: student.studentName,
        admissionNumber: student.admissionNumber,
      })) ?? [],
    [rosterRows]
  );

  useEffect(() => {
    if (!hasClassAndSession || roster.length === 0) return;

    const studentIsValid =
      selection.studentId &&
      roster.some((student) => student.id === selection.studentId);

    if (!studentIsValid) {
      replaceSelection({ studentId: roster[0].id });
    }
  }, [hasClassAndSession, replaceSelection, roster, selection.studentId]);

  // â”€â”€ Report card data â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  const mode = useQuery("functions/academic/narrativeReports:getClassMode" as never,
    selection.classId && selection.sessionId ? { classId: selection.classId, sessionId: selection.sessionId } as never : "skip") as "graded" | "narrative" | undefined;
  const reportCard = useQuery(
    "functions/academic/reportCards:getStudentReportCard" as never,
    mode === "graded" && selection.studentId && selection.sessionId && selection.termId
      ? ({
          studentId: selection.studentId,
          sessionId: selection.sessionId,
          termId: selection.termId,
          releaseKind,
          ...(selection.classId ? { classId: selection.classId } : {}),
        } as never)
      : ("skip" as never)
  ) as ReportCardSheetData | undefined;

  const resolvedClassId = selection.classId ?? reportCard?.classId ?? null;
  const reportHref = buildReportCardHref({
    studentId: selection.studentId,
    sessionId: selection.sessionId,
    termId: selection.termId,
    classId: resolvedClassId,
  });
  const printHref = reportHref && releaseKind === "midterm_ca" ? `${reportHref}&releaseKind=midterm_ca` : reportHref;

  // â”€â”€ Subject matrix â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  const subjectMatrix = useQuery(
    "functions/academic/studentEnrollment:getClassStudentSubjectMatrix" as never,
    mode === "graded" && selection.classId && selection.sessionId
      ? ({
          classId: selection.classId,
          sessionId: selection.sessionId,
        } as never)
      : ("skip" as never)
  ) as SubjectMatrix | undefined;

  // â”€â”€ Mutations â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  const saveComment = useMutation(
    "functions/academic/reportCards:saveStudentReportCardComments" as never
  );
  const extrasEntry = useQuery(
    "functions/academic/reportCardExtras:getStudentReportCardExtrasEntry" as never,
    mode === "graded" && selection.studentId && selection.sessionId && selection.termId && resolvedClassId
      ? ({
          studentId: selection.studentId,
          sessionId: selection.sessionId,
          termId: selection.termId,
          classId: resolvedClassId,
        } as never)
      : ("skip" as never)
  ) as
    | {
        canEdit: boolean;
        bundles: Array<{
          _id: string;
          name: string;
          description: string | null;
          sections: Array<{
            id: string;
            label: string;
            fields: Array<{
              id: string;
              label: string;
              type: "text" | "number" | "boolean" | "scale";
              printable: boolean;
              source: "teacher_manual" | "admin_manual" | "system_term" | "system_attendance";
              systemKey:
                | "next_term_begins"
                | "attendance_code"
                | "times_school_opened"
                | "times_present"
                | "times_absent"
                | null;
              canEdit: boolean;
              helperText: string | null;
              scaleOptions: Array<{
                id: string;
                label: string;
                shortLabel: string | null;
              }>;
              value: {
                textValue: string | null;
                numberValue: number | null;
                booleanValue: boolean | null;
                scaleOptionId: string | null;
                printValue: string | null;
              };
            }>;
          }>;
        }>;
      }
    | undefined;
  const saveExtras = useMutation(
    "functions/academic/reportCardExtras:saveStudentReportCardExtrasEntry" as never
  );
  const saveSubjectSelections = useMutation(
    "functions/academic/studentEnrollment:setStudentSubjectSelections" as never
  );

  // â”€â”€ Handlers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  const selectedStudent = useMemo(
    () =>
      roster?.find((s) => s.id === selection.studentId) ??
      roster?.[0] ??
      null,
    [roster, selection.studentId]
  );

  const handleSessionChange = useCallback(
    (nextSessionId: string | null) => {
      replaceSelection({
        sessionId: nextSessionId,
        termId: null,
        classId: null,
        studentId: null,
      });
    },
    [replaceSelection]
  );

  const handleTermChange = useCallback(
    (nextTermId: string | null) => {
      replaceSelection({ termId: nextTermId, studentId: null });
    },
    [replaceSelection]
  );

  const handleClassChange = useCallback(
    (nextClassId: string | null) => {
      replaceSelection({ classId: nextClassId, studentId: null });
    },
    [replaceSelection]
  );

  const handleStudentChange = useCallback(
    (nextStudentId: string | null) => {
      replaceSelection({ studentId: nextStudentId });
    },
    [replaceSelection]
  );

  const handleNextStudent = useCallback(() => {
    if (!roster || roster.length === 0) return;

    if (!selection.studentId) {
      handleStudentChange(roster[0].id);
      return;
    }

    const idx = roster.findIndex((s) => s.id === selection.studentId);
    const next = roster[(idx + 1) % roster.length];
    if (next) handleStudentChange(next.id);
  }, [handleStudentChange, roster, selection.studentId]);

  const isAdmin = session?.user?.role === "admin";

  const handleSaveComment = useCallback(
    async (payload: { classTeacherComment: string | null; headTeacherComment?: string | null }) => {
      if (!selection.studentId || !selection.sessionId || !selection.termId)
        return;

      const args: Record<string, any> = {
        studentId: selection.studentId,
        sessionId: selection.sessionId,
        termId: selection.termId,
        classTeacherComment: payload.classTeacherComment,
      };

      if (isAdmin && payload.headTeacherComment !== undefined) {
        args.headTeacherComment = payload.headTeacherComment;
      }

      await saveComment(args as never);
    },
    [isAdmin, saveComment, selection.sessionId, selection.studentId, selection.termId]
  );

  const handleSaveSubjects = useCallback(
    async (subjectIds: string[]) => {
      if (!selection.studentId || !selection.classId || !selection.sessionId)
        return;

      await saveSubjectSelections({
        studentId: selection.studentId,
        classId: selection.classId,
        sessionId: selection.sessionId,
        subjectIds,
      } as never);
    },
    [
      saveSubjectSelections,
      selection.classId,
      selection.sessionId,
      selection.studentId,
    ]
  );

  const handleSaveExtras = useCallback(
    async (
      bundleValues: Array<{
        bundleId: string;
        values: Array<{
          fieldId: string;
          textValue: string | null;
          numberValue: number | null;
          booleanValue: boolean | null;
          scaleOptionId: string | null;
        }>;
      }>
    ) => {
      if (!selection.studentId || !selection.sessionId || !selection.termId || !resolvedClassId) {
        return;
      }

      await saveExtras({
        studentId: selection.studentId,
        classId: resolvedClassId,
        sessionId: selection.sessionId,
        termId: selection.termId,
        bundleValues,
      } as never);
    },
    [resolvedClassId, saveExtras, selection.sessionId, selection.studentId, selection.termId]
  );

  // â”€â”€ Render â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  const isSelectionReady = Boolean(
    selection.sessionId &&
      selection.termId &&
      selection.classId &&
      selection.studentId
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <WorkbenchHeader
        sessionName={
          normalizedSessions.find((o) => o.id === selection.sessionId)?.name ??
          "Session pending"
        }
        termName={
          terms?.find((o) => o.id === selection.termId)?.name ?? "Term pending"
        }
        sessionOptions={normalizedSessions}
        termOptions={terms ?? []}
        classOptions={normalizedClasses}
        studentOptions={roster ?? []}
        selectedSessionId={selection.sessionId}
        selectedTermId={selection.termId}
        selectedClassId={selection.classId}
        selectedStudentId={selection.studentId}
        isLoadingSessions={sessions === undefined}
        isLoadingTerms={Boolean(selection.sessionId) && terms === undefined}
        isLoadingClasses={classes === undefined}
        isLoadingStudents={hasClassAndSession && rosterRows === undefined}
        onSessionChange={handleSessionChange}
        onTermChange={handleTermChange}
        onClassChange={handleClassChange}
        onStudentChange={handleStudentChange}
        onNextStudent={handleNextStudent}
        printHref={printHref}
      />

      {session?.user.role === "teacher" && session.user.schoolId && (
        <MySignature key={session.user.schoolId} schoolId={session.user.schoolId as Id<"schools">} />
      )}

      {mode === "graded" && <label className="block max-w-xs space-y-1 text-xs font-bold text-ui-fg-muted">Report type
        <select className={workspaceInputClass} value={releaseKind} onChange={event => {
          const params = new URLSearchParams(searchParams.toString());
          params.set("releaseKind", event.target.value);
          router.replace(`${pathname}?${params}`, { scroll: false });
        }}>
          <option value="full_term">Full-Term Report Card</option>
          <option value="midterm_ca">Midterm / CA Report</option>
        </select>
      </label>}
      {!isSelectionReady ? (
        <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle px-5 py-10 text-center text-sm font-semibold text-ui-fg-muted">
          Pick a class and student above to get started.
        </div>
      ) : mode === "narrative" ? (
        <div className="rounded-2xl border bg-ui-surface p-6 space-y-3"><h2 className="font-bold">Subject comments</h2><p>Save one draft per student and subject in the normal subject entry area. Drafts are not visible to families until an admin publishes the report.</p><Link className="underline" href={`/assessments/exams/entry?sessionId=${selection.sessionId}&termId=${selection.termId}&classId=${selection.classId}`}>Open subject comments entry</Link></div>
      ) : reportCard === undefined ? (
        <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle px-5 py-10 text-center text-sm font-semibold text-ui-fg-muted">
          Loading report card...
        </div>
      ) : (
        <>
          <div className="space-y-4">
            <ResultsSummary reportCard={reportCard} />

            <SubjectSection
              matrix={subjectMatrix}
              selectedStudentId={selectedStudent?.id ?? selection.studentId}
              isLoading={hasClassAndSession && subjectMatrix === undefined}
              onSave={handleSaveSubjects}
            />

            <ExtrasSection
              reportCard={reportCard}
              entry={extrasEntry}
              isLoading={Boolean(
                selection.studentId &&
                  selection.sessionId &&
                  selection.termId &&
                  resolvedClassId &&
                  extrasEntry === undefined
              )}
              onSave={handleSaveExtras}
            />
          </div>

          <div className="space-y-6 pt-4">
          <CommentSection
            reportCard={reportCard}
            isLoading={reportCard === undefined}
            canEditHeadTeacherComment={isAdmin}
            onSave={handleSaveComment}
          />
          </div>
        </>
      )}
    </div>
  );
}
