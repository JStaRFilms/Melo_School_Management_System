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

  const searchParamsString = searchParams.toString();
  const urlSessionId = searchParams.get("sessionId");
  const urlTermId = searchParams.get("termId");
  const urlClassId = searchParams.get("classId");
  const urlStudentId = searchParams.get("studentId");

  const sessions = useQuery(
    "functions/academic/teacherSelectors:getTeacherSessions" as never
  ) as LegacySelectorOption[] | undefined;
  const activeTerms = useQuery(
    "functions/academic/teacherSelectors:getTeacherActiveTerms" as never
  ) as Array<SelectorOption & { isActive: boolean }> | undefined;
  const classes = useQuery(
    "functions/academic/teacherSelectors:getTeacherAssignableClasses" as never
  ) as LegacySelectorOption[] | undefined;

  const normalizedSessions = useMemo(() => normalizeLegacyOptions(sessions), [sessions]);
  const normalizedClasses = useMemo(() => normalizeLegacyOptions(classes), [classes]);

  // Compute effective selection synchronously during render so downstream queries
  // fire immediately without waiting for router.replace round-trips.
  const effectiveSessionId = urlSessionId ?? normalizedSessions[0]?.id ?? null;

  const terms = useQuery(
    "functions/academic/teacherSelectors:getTermsBySession" as never,
    effectiveSessionId
      ? ({ sessionId: effectiveSessionId } as never)
      : ("skip" as never)
  ) as SelectorOption[] | undefined;

  const effectiveTermId = useMemo(() => {
    if (urlTermId) {
      if (terms === undefined) return urlTermId;
      if (terms.some((term) => term.id === urlTermId)) return urlTermId;
    }
    if (effectiveSessionId && terms && terms.length > 0 && activeTerms !== undefined) {
      return getDefaultTermId(terms, activeTerms);
    }
    return null;
  }, [activeTerms, effectiveSessionId, terms, urlTermId]);

  const isUrlClassValid =
    Boolean(urlClassId) &&
    (classes === undefined || normalizedClasses.some((option) => option.id === urlClassId));
  const effectiveClassId = isUrlClassValid
    ? urlClassId
    : (normalizedClasses[0]?.id ?? null);

  // ── URL param helpers ──────────────────────────────────────────

  const replaceSelection = useCallback(
    (next: Partial<WorkbenchSelection>) => {
      const params = new URLSearchParams(searchParamsString);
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
      if (nextQuery === searchParamsString) return;
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, {
        scroll: false,
      });
    },
    [pathname, router, searchParamsString]
  );

  // ── Student roster ────────────────────────────────────────────

  const hasClassAndSession = Boolean(
    effectiveSessionId && effectiveTermId && effectiveClassId
  );

  const rosterRows = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    hasClassAndSession
      ? ({
          classId: effectiveClassId,
          sessionId: effectiveSessionId,
          termId: effectiveTermId,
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

  const effectiveStudentId = useMemo(() => {
    if (!hasClassAndSession || rosterRows === undefined) return urlStudentId;
    if (urlStudentId && roster.some((student) => student.id === urlStudentId)) {
      return urlStudentId;
    }
    return roster[0]?.id ?? null;
  }, [hasClassAndSession, roster, rosterRows, urlStudentId]);

  // Coalesce URL normalization into a single effect and replace only on real diffs.
  useEffect(() => {
    const nextParams = new URLSearchParams(searchParamsString);
    const syncParam = (key: keyof WorkbenchSelection, value: string | null) => {
      if (value) {
        nextParams.set(key, value);
      } else {
        nextParams.delete(key);
      }
    };

    if (
      effectiveSessionId !== urlSessionId &&
      (effectiveSessionId !== null || sessions !== undefined)
    ) {
      syncParam("sessionId", effectiveSessionId);
    }
    if (
      effectiveTermId !== urlTermId &&
      (effectiveTermId !== null ||
        (effectiveSessionId !== null && terms !== undefined && activeTerms !== undefined))
    ) {
      syncParam("termId", effectiveTermId);
    }
    if (
      effectiveClassId !== urlClassId &&
      (effectiveClassId !== null || classes !== undefined)
    ) {
      syncParam("classId", effectiveClassId);
    }
    if (
      effectiveStudentId !== urlStudentId &&
      hasClassAndSession &&
      rosterRows !== undefined
    ) {
      syncParam("studentId", effectiveStudentId);
    }

    const nextQuery = nextParams.toString();
    if (nextQuery !== searchParamsString) {
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, {
        scroll: false,
      });
    }
  }, [
    activeTerms,
    classes,
    effectiveClassId,
    effectiveSessionId,
    effectiveStudentId,
    effectiveTermId,
    hasClassAndSession,
    pathname,
    rosterRows,
    router,
    searchParamsString,
    sessions,
    terms,
    urlClassId,
    urlSessionId,
    urlStudentId,
    urlTermId,
  ]);

  // ── Report card data ──────────────────────────────────────────

  const mode = useQuery("functions/academic/narrativeReports:getClassMode" as never,
    effectiveClassId && effectiveSessionId ? { classId: effectiveClassId, sessionId: effectiveSessionId } as never : "skip") as "graded" | "narrative" | undefined;
  const reportCard = useQuery(
    "functions/academic/reportCards:getStudentReportCard" as never,
    mode === "graded" && effectiveStudentId && effectiveSessionId && effectiveTermId
      ? ({
          studentId: effectiveStudentId,
          sessionId: effectiveSessionId,
          termId: effectiveTermId,
          releaseKind,
          ...(effectiveClassId ? { classId: effectiveClassId } : {}),
        } as never)
      : ("skip" as never)
  ) as ReportCardSheetData | undefined;

  const resolvedClassId = effectiveClassId ?? reportCard?.classId ?? null;
  const reportHref = buildReportCardHref({
    studentId: effectiveStudentId,
    sessionId: effectiveSessionId,
    termId: effectiveTermId,
    classId: resolvedClassId,
  });
  const printHref = reportHref && releaseKind === "midterm_ca" ? `${reportHref}&releaseKind=midterm_ca` : reportHref;

  // ── Subject matrix ────────────────────────────────────────────

  const subjectMatrix = useQuery(
    "functions/academic/studentEnrollment:getClassStudentSubjectMatrix" as never,
    mode === "graded" && effectiveClassId && effectiveSessionId
      ? ({
          classId: effectiveClassId,
          sessionId: effectiveSessionId,
        } as never)
      : ("skip" as never)
  ) as SubjectMatrix | undefined;

  // ── Mutations ─────────────────────────────────────────────────

  const saveComment = useMutation(
    "functions/academic/reportCards:saveStudentReportCardComments" as never
  );
  const extrasEntry = useQuery(
    "functions/academic/reportCardExtras:getStudentReportCardExtrasEntry" as never,
    mode === "graded" && effectiveStudentId && effectiveSessionId && effectiveTermId && resolvedClassId
      ? ({
          studentId: effectiveStudentId,
          sessionId: effectiveSessionId,
          termId: effectiveTermId,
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

  // ── Handlers ──────────────────────────────────────────────────

  const selectedStudent = useMemo(
    () =>
      roster?.find((s) => s.id === effectiveStudentId) ??
      roster?.[0] ??
      null,
    [roster, effectiveStudentId]
  );

  const handleSessionChange = useCallback(
    (nextSessionId: string | null) => {
      replaceSelection({
        sessionId: nextSessionId,
        termId: null,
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

    if (!effectiveStudentId) {
      handleStudentChange(roster[0].id);
      return;
    }

    const idx = roster.findIndex((s) => s.id === effectiveStudentId);
    const next = roster[(idx + 1) % roster.length];
    if (next) handleStudentChange(next.id);
  }, [effectiveStudentId, handleStudentChange, roster]);

  const isAdmin = session?.user?.role === "admin";

  const handleSaveComment = useCallback(
    async (payload: { classTeacherComment: string | null; headTeacherComment?: string | null }) => {
      if (!effectiveStudentId || !effectiveSessionId || !effectiveTermId)
        return;

      const args: Record<string, any> = {
        studentId: effectiveStudentId,
        sessionId: effectiveSessionId,
        termId: effectiveTermId,
        classTeacherComment: payload.classTeacherComment,
      };

      if (isAdmin && payload.headTeacherComment !== undefined) {
        args.headTeacherComment = payload.headTeacherComment;
      }

      await saveComment(args as never);
    },
    [effectiveSessionId, effectiveStudentId, effectiveTermId, isAdmin, saveComment]
  );

  const handleSaveSubjects = useCallback(
    async (subjectIds: string[]) => {
      if (!effectiveStudentId || !effectiveClassId || !effectiveSessionId)
        return;

      await saveSubjectSelections({
        studentId: effectiveStudentId,
        classId: effectiveClassId,
        sessionId: effectiveSessionId,
        subjectIds,
      } as never);
    },
    [
      effectiveClassId,
      effectiveSessionId,
      effectiveStudentId,
      saveSubjectSelections,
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
      if (!effectiveStudentId || !effectiveSessionId || !effectiveTermId || !resolvedClassId) {
        return;
      }

      await saveExtras({
        studentId: effectiveStudentId,
        classId: resolvedClassId,
        sessionId: effectiveSessionId,
        termId: effectiveTermId,
        bundleValues,
      } as never);
    },
    [effectiveSessionId, effectiveStudentId, effectiveTermId, resolvedClassId, saveExtras]
  );

  // ── Render ────────────────────────────────────────────────────

  const isSelectionReady = Boolean(
    effectiveSessionId &&
      effectiveTermId &&
      effectiveClassId &&
      effectiveStudentId
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <WorkbenchHeader
        sessionName={
          normalizedSessions.find((o) => o.id === effectiveSessionId)?.name ??
          "Session pending"
        }
        termName={
          terms?.find((o) => o.id === effectiveTermId)?.name ?? "Term pending"
        }
        sessionOptions={normalizedSessions}
        termOptions={terms ?? []}
        classOptions={normalizedClasses}
        studentOptions={roster ?? []}
        selectedSessionId={effectiveSessionId}
        selectedTermId={effectiveTermId}
        selectedClassId={effectiveClassId}
        selectedStudentId={effectiveStudentId}
        isLoadingSessions={sessions === undefined}
        isLoadingTerms={Boolean(effectiveSessionId) && terms === undefined}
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
        <div className="rounded-2xl border bg-ui-surface p-6 space-y-3"><h2 className="font-bold">Subject comments</h2><p>Save one draft per student and subject in the normal subject entry area. Drafts are not visible to families until an admin publishes the report.</p><Link className="underline" href={`/assessments/exams/entry?sessionId=${effectiveSessionId}&termId=${effectiveTermId}&classId=${effectiveClassId}`}>Open subject comments entry</Link></div>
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
              selectedStudentId={selectedStudent?.id ?? effectiveStudentId}
              isLoading={hasClassAndSession && subjectMatrix === undefined}
              onSave={handleSaveSubjects}
            />

            <ExtrasSection
              reportCard={reportCard}
              entry={extrasEntry}
              isLoading={Boolean(
                effectiveStudentId &&
                  effectiveSessionId &&
                  effectiveTermId &&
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
