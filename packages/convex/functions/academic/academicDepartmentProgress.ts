import { paginationOptsValidator } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isLeadershipStaff, leadershipDenied } from "./academicLeadershipAccess";
import { resolveActiveMembershipDetails } from "./auth";
import { assertSchoolPeriod, readScoreEntryProgress } from "./resultObservability";
import { getActiveSession } from "./sessionScope";
import { classifySessionPhase } from "./studentClassMembership";

const MAX_SHEETS = 6;
const MAX_PLANS_PER_SUBJECT = 32;

async function lessonPlanStatus(ctx: QueryCtx, schoolId: Id<"schools">, termId: Id<"academicTerms">,
  subject: Doc<"subjects">, level?: string) {
  const artifacts = await ctx.db.query("instructionArtifacts")
    .withIndex("by_school_and_subject_and_level", q => level === undefined
      ? q.eq("schoolId", schoolId).eq("subjectId", subject._id)
      : q.eq("schoolId", schoolId).eq("subjectId", subject._id).eq("level", level))
    .take(MAX_PLANS_PER_SUBJECT + 1);
  const base = { subjectId: subject._id, subjectName: subject.name };
  if (artifacts.length > MAX_PLANS_PER_SUBJECT) return { ...base, status: "limit_reached" as const };
  const plans = artifacts.filter(row => row.outputType === "lesson_plan" && (row.artifactStatus === "active" || row.artifactStatus === "draft") && row.topicId);
  const topics = new Map(await Promise.all([...new Set(plans.flatMap(row => row.topicId ? [row.topicId] : []))]
    .map(async id => [id, await ctx.db.get(id)] as const)));
  const counts: Partial<Record<Doc<"instructionArtifacts">["reviewStatus"], number>> = {};
  for (const plan of plans) {
    const topic = plan.topicId && topics.get(plan.topicId);
    if (!topic || topic.schoolId !== schoolId || topic.termId !== termId || topic.subjectId !== subject._id || topic.level !== plan.level) continue;
    counts[plan.reviewStatus] = (counts[plan.reviewStatus] ?? 0) + 1;
  }
  return { ...base, status: "available" as const, counts };
}

export const departmentProgressArgs = v.object({
  schoolId: v.id("schools"), departmentId: v.id("academicDepartments"),
  sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  subjectId: v.optional(v.id("subjects")), classId: v.optional(v.id("classes")),
  paginationOpts: v.optional(paginationOptsValidator),
});

export async function readDepartmentProgress(ctx: QueryCtx, { departmentId, subjectId, classId, paginationOpts, ...period }: Infer<typeof departmentProgressArgs>) {
  const { schoolId, sessionId, termId } = period;
  const { membership, user } = await resolveActiveMembershipDetails(ctx, schoolId);
  if (!membership || !isLeadershipStaff(user)) throw leadershipDenied();
  const [department, assignment] = await Promise.all([
    ctx.db.get(departmentId),
    ctx.db.query("academicLeadershipAssignments")
      .withIndex("by_school_and_membership_and_kind_and_scope", q => q.eq("schoolId", schoolId).eq("membershipId", membership._id)
        .eq("kind", "department").eq("scopeId", departmentId)).unique(),
  ]);
  if (!department || department.schoolId !== schoolId || department.isArchived ||
      !assignment || (subjectId && !department.subjectIds.includes(subjectId))) {
    throw leadershipDenied();
  }
  const [{ session }, activeSession, klass, subjectDocs] = await Promise.all([
    assertSchoolPeriod(ctx, schoolId, sessionId, termId), getActiveSession(ctx, schoolId),
    classId ? ctx.db.get(classId) : null,
    Promise.all((subjectId ? [subjectId] : department.subjectIds).map(id => ctx.db.get(id))),
  ]);
  const subjects = subjectDocs.filter((doc): doc is Doc<"subjects"> => doc !== null && doc.schoolId === schoolId && !doc.isArchived);
  if (subjectId && !subjects.length) throw leadershipDenied();
  if (classId && (klass?.schoolId !== schoolId || klass.isArchived)) throw leadershipDenied();
  const bySubject = (id: Id<"subjects">) => ctx.db.query("classSubjects").withIndex("by_subject", q => q.eq("subjectId", id));
  let nextCursor: string | null = null;
  let offerings: Doc<"classSubjects">[];
  let oversize = false;
  if (paginationOpts) {
    if (!subjectId || classId || !Number.isSafeInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > MAX_SHEETS) {
      throw new ConvexError(`Choose one subject and a page size from 1 to ${MAX_SHEETS}.`);
    }
    const page = await bySubject(subjectId).paginate({ ...paginationOpts, maximumRowsRead: MAX_SHEETS });
    offerings = page.page;
    nextCursor = page.isDone ? null : page.continueCursor;
  } else {
    const groups = await Promise.all(subjects.map(({ _id }) => classId
      ? ctx.db.query("classSubjects").withIndex("by_class_and_subject", q => q.eq("classId", classId).eq("subjectId", _id)).take(MAX_SHEETS + 1)
      : bySubject(_id).take(MAX_SHEETS + 1)));
    const scoped = groups.flat().filter(row => row.schoolId === schoolId && !row.inactive);
    if (classId && !scoped.length) throw leadershipDenied();
    oversize = scoped.length > MAX_SHEETS || groups.some(group => group.length > MAX_SHEETS);
    offerings = oversize ? [] : scoped;
  }
  const subjectIdsForClass = new Set(offerings.filter(row => row.schoolId === schoolId && !row.inactive).map(row => row.subjectId));
  const [scoreEntry, lessonPlans] = await Promise.all([
    readScoreEntryProgress(ctx, period, session, classifySessionPhase(session, activeSession), offerings, true),
    Promise.all(subjects.filter(subject => !classId || subjectIdsForClass.has(subject._id)).map(subject => lessonPlanStatus(ctx, schoolId, termId, subject, klass?.level))),
  ]);
  return { departmentId, subjects: subjects.map(({ _id, name }) => ({ subjectId: _id, name })),
    scoreEntry: { ...scoreEntry, status: oversize ? "limit_reached" as const : scoreEntry.status, nextCursor }, lessonPlans };
}
