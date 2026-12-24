import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { normalizeDeliverableEmail } from "./emailSender";
import { isActiveStudentUser, isCurrentEnrollment } from "./studentEnrollmentCounts";

export const MAX_COMMS_RECIPIENTS = 2_000;
const MAX_STUDENTS = 1_000;
const MAX_FAMILY_LINKS = 3_000;
const MAX_LINKS_PER_FAMILY = 30;

export const parentScope = v.union(
  v.object({ kind: v.literal("class"), classId: v.id("classes"), sessionId: v.optional(v.id("academicSessions")), termId: v.optional(v.id("academicTerms")) }),
  v.object({ kind: v.literal("students"), studentIds: v.array(v.id("students")) }),
  v.object({ kind: v.literal("school_active") }),
);

export type CommsRecipient = {
  userId: Id<"users">;
  email: string;
  name: string;
};

function tooLarge(): never {
  throw new ConvexError("This email audience is too large. Select fewer students and try again.");
}

async function classRoster(ctx: QueryCtx, schoolId: Id<"schools">, scope: Extract<Infer<typeof parentScope>, { kind: "class" }>) {
  const [klass, term, activeSession] = await Promise.all([
    ctx.db.get(scope.classId),
    scope.termId ? ctx.db.get(scope.termId) : null,
    ctx.db.query("academicSessions").withIndex("by_school_active", (q) =>
      q.eq("schoolId", schoolId).eq("isActive", true)).first(),
  ]);
  if (!klass || klass.schoolId !== schoolId || klass.isArchived ||
    (scope.termId && (!term || term.schoolId !== schoolId || term.isArchived))) {
    throw new ConvexError("Class or academic period not found");
  }
  const sessionId = scope.sessionId ?? term?.sessionId;
  const session = sessionId ? await ctx.db.get(sessionId) : activeSession;
  if ((sessionId && (!session || session.schoolId !== schoolId || session.isArchived)) ||
    (term && term.sessionId !== session?._id)) {
    throw new ConvexError("Class or academic period not found");
  }
  if (session && !session.isActive && (!activeSession || session.startDate <= activeSession.startDate)) {
    throw new ConvexError("Select students directly for a past session.");
  }
  const [current, incoming] = await Promise.all([
    !session || session.isActive
      ? ctx.db.query("students").withIndex("by_school_and_class", (q) =>
        q.eq("schoolId", schoolId).eq("classId", scope.classId)).take(MAX_STUDENTS + 1)
      : [],
    session ? ctx.db.query("studentPromotions").withIndex("by_to_class_and_to_session", (q) =>
      q.eq("toClassId", scope.classId).eq("toSessionId", session._id)).take(MAX_STUDENTS + 1) : [],
  ]);
  if (current.length > MAX_STUDENTS || incoming.length > MAX_STUDENTS) tooLarge();
  const students = new Map(current.map((student) => [student._id, student]));
  const incomingIds = new Set(incoming.filter((entry) => entry.schoolId === schoolId).map((entry) => entry.studentId));
  const missingIds = [...incomingIds].filter((id) => !students.has(id));
  if (students.size + missingIds.length > MAX_STUDENTS) tooLarge();
  for (const student of await Promise.all(missingIds.map((id) => ctx.db.get(id)))) {
    if (student?.schoolId === schoolId) students.set(student._id, student);
  }
  const active = [...students.values()].filter(isCurrentEnrollment);
  if (!session) return active;
  const effective = await Promise.all(active.map(async (student) => {
    const [latest] = await ctx.db.query("studentPromotions").withIndex("by_student_and_to_session", (q) =>
      q.eq("studentId", student._id).eq("toSessionId", session._id)).order("desc").take(1);
    if (latest) return latest.schoolId === schoolId && latest.toClassId === scope.classId;
    return session.isActive && student.classId === scope.classId;
  }));
  return active.filter((_, index) => effective[index]);
}

export async function resolveParentAudience(ctx: QueryCtx, schoolId: Id<"schools">, scope: Infer<typeof parentScope>,
  options?: { billingGuardians: true }) {
  let students: Doc<"students">[];
  if (scope.kind === "students") {
    const ids = [...new Set(scope.studentIds)];
    if (ids.length > MAX_STUDENTS) tooLarge();
    students = [];
    for (const student of await Promise.all(ids.map((id) => ctx.db.get(id)))) {
      if (!student || student.schoolId !== schoolId) throw new ConvexError("Student not found");
      if (!student.isArchived && (!options?.billingGuardians || isCurrentEnrollment(student))) students.push(student);
    }
  } else if (scope.kind === "class") {
    students = await classRoster(ctx, schoolId, scope);
  } else {
    const rows = await ctx.db.query("students").withIndex("by_school_and_archived", (q) =>
      q.eq("schoolId", schoolId).lt("isArchived", true)).take(MAX_STUDENTS + 1);
    if (rows.length > MAX_STUDENTS) tooLarge();
    students = rows.filter(isCurrentEnrollment);
  }

  const studentUsers = await Promise.all(students.map((student) => ctx.db.get(student.userId)));
  const activeStudents = students.flatMap((student, i) => {
    const user = studentUsers[i];
    return user && isActiveStudentUser(user, schoolId) ? [{ student, name: user.name }] : [];
  });
  const familyIds = [...new Set(activeStudents.flatMap(({ student }) => student.familyId ? [student.familyId] : []))];
  const families = new Map<Id<"families">, Id<"users">[]>();
  let linkCount = 0;
  const FAMILY_CHUNK_SIZE = 50;
  for (let i = 0; i < familyIds.length; i += FAMILY_CHUNK_SIZE) {
    const chunk = familyIds.slice(i, i + FAMILY_CHUNK_SIZE);
    const familyDocs = await Promise.all(chunk.map((familyId) => ctx.db.get(familyId)));
    const validIds = chunk.filter((_, idx) => familyDocs[idx]?.schoolId === schoolId);
    const linkBatches = await Promise.all(
      validIds.map((familyId) =>
        ctx.db.query("familyMembers").withIndex("by_family", (q) => q.eq("familyId", familyId)).take(MAX_LINKS_PER_FAMILY + 1),
      ),
    );
    for (let idx = 0; idx < validIds.length; idx += 1) {
      const links = linkBatches[idx];
      linkCount += links.length;
      if (links.length > MAX_LINKS_PER_FAMILY || linkCount > MAX_FAMILY_LINKS) tooLarge();
      families.set(validIds[idx], links.filter((link) => link.schoolId === schoolId).map((link) => link.parentUserId));
    }
  }

  const guardianIds = [...new Set([...families.values()].flat())];
  const guardians = new Map<Id<"users">, CommsRecipient>();
  const recipients = new Map<string, CommsRecipient>();
  for (const user of await Promise.all(guardianIds.map((id) => ctx.db.get(id)))) {
    if (user?.schoolId !== schoolId || (options?.billingGuardians ? user.role === "student" : user.role !== "parent" || user.isArchived)) continue;
    const email = normalizeDeliverableEmail(user.email);
    if (!email) continue;
    const recipient = { userId: user._id, email, name: user.name };
    guardians.set(user._id, recipient);
    if (!recipients.has(email)) recipients.set(email, recipient);
  }
  if (recipients.size > MAX_COMMS_RECIPIENTS) tooLarge();
  const studentsWithoutEmail = activeStudents.flatMap(({ student, name }) =>
    student.familyId && families.get(student.familyId)?.some((id) => guardians.has(id))
      ? [] : [{ studentId: student._id, name, admissionNumber: student.admissionNumber }]);
  const linkedRecipients = activeStudents.flatMap(({ student }) => student.familyId
    ? (families.get(student.familyId) ?? []).flatMap(id => {
      const recipient = guardians.get(id);
      return recipient ? [{ ...recipient, studentId: student._id, familyId: student.familyId }] : [];
    }) : []);
  return { deliverableGuardianCount: guardians.size, recipients: [...recipients.values()], studentsWithoutEmail, linkedRecipients };
}
