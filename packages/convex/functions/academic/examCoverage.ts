import { ConvexError } from "convex/values";
import { examCoverageCounts, type ExamCoverageSummary } from "@school/shared/exam-recording";
import { normalizeHumanName } from "@school/shared/name-format";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { getDerivedUmbrellaSubjectIdsForClass } from "./subjectAggregationHelpers";

export type ExamCoverageStudent = {
  selections: Array<Pick<Doc<"studentSubjectSelections">, "subjectId">>;
  records: Array<Pick<Doc<"assessmentRecords">, "subjectId" | "examScoreEntered" | "updatedAt">>;
};

export async function buildExamCoverageSummary(ctx: QueryCtx, schoolId: Id<"schools">, classId: Id<"classes">, students: ExamCoverageStudent[]) {
  const [offerings, derived] = await Promise.all([
    ctx.db.query("classSubjects").withIndex("by_class", q => q.eq("classId", classId)).take(513),
    getDerivedUmbrellaSubjectIdsForClass(ctx, { schoolId, classId }),
  ]);
  if (offerings.length > 512) throw new ConvexError("Class subject list exceeds the release review limit");
  const fallback = offerings.filter(row => row.schoolId === schoolId);
  const inactive = new Set(fallback.filter(row => row.inactive).map(row => row.subjectId));
  const bySubject = new Map<Id<"subjects">, { total: number; entered: number }>();
  for (const { selections, records } of students) {
    // Duplicate assessment rows are resolved by the latest row, as in the entry sheet.
    const byId = new Map<Id<"subjects">, ExamCoverageStudent["records"][number]>();
    for (const record of records) {
      const previous = byId.get(record.subjectId);
      if (!previous || record.updatedAt > previous.updatedAt) byId.set(record.subjectId, record);
    }
    const subjectIds = new Set((selections.length ? selections : fallback).map(row => row.subjectId));
    for (const subjectId of subjectIds) {
      if (derived.has(String(subjectId)) || (inactive.has(subjectId) && !byId.has(subjectId))) continue;
      const count = bySubject.get(subjectId) ?? { total: 0, entered: 0 };
      count.total++;
      const record = byId.get(subjectId);
      if (record && record.examScoreEntered !== false) count.entered++;
      bySubject.set(subjectId, count);
    }
  }
  const subjects: Array<ExamCoverageSummary["subjects"][number] & { subjectId: Id<"subjects"> }> = [];
  for (const [subjectId, { total, entered }] of bySubject) {
    const subject = await ctx.db.get(subjectId);
    if (!subject || subject.schoolId !== schoolId || subject.isArchived) continue;
    subjects.push({ subjectId, subjectName: normalizeHumanName(subject.name), totalStudents: total, ...examCoverageCounts(total, entered) });
  }
  subjects.sort((a, b) => a.subjectName.localeCompare(b.subjectName) || a.subjectId.localeCompare(b.subjectId));
  const totalExams = subjects.reduce((sum, row) => sum + row.totalStudents, 0);
  const examsEnteredCount = subjects.reduce((sum, row) => sum + row.examsEnteredCount, 0);
  return { totalStudents: students.length, totalExams, ...examCoverageCounts(totalExams, examsEnteredCount), subjects };
}
