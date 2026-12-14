import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { ReportReleaseKind } from "@school/shared/exam-recording";

export const MAX_REVISIONS_PER_PERIOD = 25;

type IssuedReport = Doc<"issuedReportCards">;
type ConflictReason =
  | "revision_limit_exceeded"
  | "school_mismatch"
  | "class_mismatch"
  | "multiple_active_reports"
  | "missing_active_report"
  | "invalid_revision_chain";

export type StudentTermIssuedReports =
  | { status: "none" }
  | { status: "active"; active: IssuedReport; all: IssuedReport[]; revision: number }
  | { status: "conflict"; reason: ConflictReason };

export async function resolveStudentTermIssuedReports(ctx: QueryCtx, args: {
  studentId: Id<"students">;
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
  expectedSchoolId?: Id<"schools">;
  expectedClassId?: Id<"classes">;
  releaseKind?: ReportReleaseKind;
}): Promise<StudentTermIssuedReports> {
  const periodRows = await ctx.db.query("issuedReportCards")
    .withIndex("by_student_session_term", q => q.eq("studentId", args.studentId)
      .eq("sessionId", args.sessionId).eq("termId", args.termId))
    .take(2 * MAX_REVISIONS_PER_PERIOD + 1);
  const all = periodRows.filter(row => (row.releaseKind ?? "full_term") === (args.releaseKind ?? "full_term"));
  if (periodRows.length > 2 * MAX_REVISIONS_PER_PERIOD || all.length > MAX_REVISIONS_PER_PERIOD)
    return { status: "conflict", reason: "revision_limit_exceeded" };
  if (!all.length) return { status: "none" };
  const schoolId = args.expectedSchoolId ?? all[0].schoolId;
  const classId = args.expectedClassId ?? all[0].classId;
  if (all.some(row => row.schoolId !== schoolId))
    return { status: "conflict", reason: "school_mismatch" };
  if (all.some(row => row.classId !== classId))
    return { status: "conflict", reason: "class_mismatch" };

  const tips = all.filter(row => row.supersededByReportCardId === undefined);
  if (tips.length !== 1) return {
    status: "conflict",
    reason: tips.length ? "multiple_active_reports" : "missing_active_report",
  };

  const [active] = tips;
  const byId = new Map(all.map(row => [row._id, row]));
  let row = active;
  // Walk the entire chain. Reciprocal pointers alone would allow a detached cycle.
  for (let revision = all.length; revision >= 1; revision--) {
    if ((row.revision ?? 1) !== revision) break;
    if (revision === 1) {
      if (row.supersedesReportCardId === undefined)
        return { status: "active", active, all, revision: all.length };
      break;
    }
    const previous = row.supersedesReportCardId && byId.get(row.supersedesReportCardId);
    if (!previous || previous.supersededByReportCardId !== row._id) break;
    row = previous;
  }
  return { status: "conflict", reason: "invalid_revision_chain" };
}
