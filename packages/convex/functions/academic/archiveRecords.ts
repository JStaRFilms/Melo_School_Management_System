import { query } from "../../_generated/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { assertAdminForSchool, getAuthenticatedSchoolMembership } from "./auth";
import { requireCapability } from "./rbac";
import { isSessionScoringLocked } from "./sessionScoring";
import {
  formatClassDisplayName,
  normalizeHumanName,
  normalizePersonName,
} from "@school/shared/name-format";

const archiveRecordTypeValidator = v.union(
  v.literal("admin"),
  v.literal("session"),
  v.literal("class"),
  v.literal("teacher"),
  v.literal("staff"),
  v.literal("subject"),
  v.literal("student"),
  v.literal("event"),
  v.literal("knowledgeMaterial")
);

const archiveRecordValidator = v.object({
  id: v.string(),
  type: archiveRecordTypeValidator,
  typeLabel: v.string(),
  recordId: v.string(),
  name: v.string(),
  subtitle: v.union(v.string(), v.null()),
  archivedAt: v.number(),
  createdAt: v.number(),
  archivedById: v.union(v.id("users"), v.null()),
  archivedByName: v.union(v.string(), v.null()),
  statusNote: v.string(),
  linkedHistory: v.string(),
  detailFields: v.array(
    v.object({
      label: v.string(),
      value: v.string(),
    })
  ),
});

function formatDateLabel(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function buildClassName(classDoc: {
  gradeName?: string | null;
  classLabel?: string | null;
  name: string;
}) {
  return formatClassDisplayName({
    gradeName: classDoc.gradeName,
    classLabel: classDoc.classLabel,
    name: classDoc.name,
  });
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Skip the read entirely when no archived row of that kind is being listed. */
async function loadIf<T>(needed: boolean, load: () => Promise<T[]>): Promise<T[]> {
  return needed ? load() : [];
}

async function loadTermsForSessions(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  archivedSessions: Doc<"academicSessions">[]
): Promise<Doc<"academicTerms">[]> {
  const rows = await Promise.all(
    archivedSessions.map((session) =>
      ctx.db
        .query("academicTerms")
        .withIndex("by_session", (q) => q.eq("sessionId", session._id))
        .filter((row) => row.eq(row.field("schoolId"), schoolId))
        .collect()
    )
  );
  return rows.flat();
}

async function loadTeacherAssignments(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  archivedTeachers: Doc<"users">[]
): Promise<Doc<"teacherAssignments">[]> {
  const rows = await Promise.all(
    archivedTeachers.map((teacher) =>
      ctx.db
        .query("teacherAssignments")
        .withIndex("by_teacher", (q) => q.eq("teacherId", teacher._id))
        .filter((row) => row.eq(row.field("schoolId"), schoolId))
        .collect()
    )
  );
  return rows.flat();
}

/** Only the distinct topics referenced by listed archived materials are read; cross-school ids are ignored. */
async function loadTopicsForMaterials(
  ctx: QueryCtx,
  topicIds: Id<"knowledgeTopics">[],
  schoolId: Id<"schools">
): Promise<Doc<"knowledgeTopics">[]> {
  const topics = await Promise.all(topicIds.map((topicId) => ctx.db.get("knowledgeTopics", topicId)));
  return topics.filter((topic): topic is Doc<"knowledgeTopics"> => topic !== null && topic.schoolId === schoolId);
}

export const listArchivedRecords = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.object({
    summary: v.object({
      totalArchived: v.number(),
      archivedAdmins: v.number(),
      archivedSessions: v.number(),
      archivedClasses: v.number(),
      archivedTeachers: v.number(),
      archivedStaff: v.number(),
      archivedSubjects: v.number(),
      archivedStudents: v.number(),
      archivedEvents: v.number(),
      archivedKnowledgeMaterials: v.number(),
    }),
    records: v.array(archiveRecordValidator),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) {
      const actor = await requireCapability(ctx, schoolId, "audit.branch.view");
      if (!actor.membershipId) throw new ConvexError("Active branch membership is required to open this archive");
    }

    // Authorization already happened; these base datasets feed displayed rows
    // and their actor/class lookups. History collections are read just-in-time
    // below so event- or material-only archives never scan unrelated tables.
    const [users, sessions, classes, subjects, events, students, knowledgeMaterials] = await Promise.all([
      ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
      ctx.db.query("academicSessions").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
      ctx.db.query("classes").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
      ctx.db.query("subjects").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
      ctx.db.query("schoolEvents").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
      ctx.db.query("students").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
      ctx.db.query("knowledgeMaterials").withIndex("by_school_and_review_status", (q) => q.eq("schoolId", schoolId).eq("reviewStatus", "archived")).collect(),
    ]);

    const archivedSessions = sessions.filter((session) => session.isArchived);
    const archivedClasses = classes.filter((classDoc) => classDoc.isArchived);
    const archivedTeachers = users.filter((user) => user.role === "teacher" && user.isArchived);
    const archivedSubjects = subjects.filter((subject) => subject.isArchived);
    const archivedStudents = students.filter((student) => student.isArchived);

    const topicIds = [
      ...new Set(
        knowledgeMaterials
          .map((material) => material.topicId)
          .filter((topicId): topicId is Id<"knowledgeTopics"> => topicId !== undefined)
      ),
    ];

    const [terms, classSubjects, teacherAssignments, selections, assessments, knowledgeTopics] = await Promise.all([
      loadIf(archivedSessions.length > 0, () => loadTermsForSessions(ctx, schoolId, archivedSessions)),
      loadIf(
        archivedClasses.length > 0 || archivedSubjects.length > 0 || archivedTeachers.length > 0,
        () => ctx.db.query("classSubjects").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect()
      ),
      loadIf(archivedTeachers.length > 0, () => loadTeacherAssignments(ctx, schoolId, archivedTeachers)),
      loadIf(
        archivedSessions.length > 0 || archivedSubjects.length > 0 || archivedStudents.length > 0,
        () => ctx.db.query("studentSubjectSelections").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect()
      ),
      loadIf(
        archivedSessions.length > 0 || archivedClasses.length > 0 || archivedSubjects.length > 0 || archivedStudents.length > 0,
        () => ctx.db.query("assessmentRecords").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect()
      ),
      loadIf(topicIds.length > 0, () => loadTopicsForMaterials(ctx, topicIds, schoolId)),
    ]);

    // Archive metadata remains available while another session is regrading.
    // Do not expose score-derived counts from a partially regraded session.
    const lockedSessions = new Set<string>();
    for (const session of sessions) {
      if (await isSessionScoringLocked(ctx, schoolId, session._id)) lockedSessions.add(String(session._id));
    }
    const lockedAssessments = assessments.filter(row => lockedSessions.has(String(row.sessionId)));
    const readableAssessments = assessments.filter(row => !lockedSessions.has(String(row.sessionId)));
    const lockedClassIds = new Set(lockedAssessments.map(row => String(row.classId)));
    const lockedSubjectIds = new Set(lockedAssessments.map(row => String(row.subjectId)));
    const lockedStudentIds = new Set(lockedAssessments.map(row => String(row.studentId)));
    const assessmentLabel = (count: number, partial: boolean) => partial
      ? "Unavailable while a linked session's scoring job is locked"
      : String(count);
    const assessmentHistory = (count: number, partial: boolean) => partial
      ? "Assessment count unavailable while a linked session's scoring job is locked"
      : pluralize(count, "assessment row");
    const userLookup = new Map(users.map((user) => [String(user._id), user] as const));
    const sessionLookup = new Map(sessions.map((session) => [String(session._id), session] as const));
    const classLookup = new Map(classes.map((classDoc) => [String(classDoc._id), classDoc] as const));
    const subjectLookup = new Map(subjects.map((subject) => [String(subject._id), subject] as const));
    const topicLookup = new Map(knowledgeTopics.map((topic) => [String(topic._id), topic] as const));

    const classSubjectCountByClass = new Map<string, number>();
    const classSubjectCountBySubject = new Map<string, number>();
    const assessmentCountByClass = new Map<string, number>();
    const assessmentCountBySubject = new Map<string, number>();
    const assessmentCountBySession = new Map<string, number>();
    const selectionCountBySession = new Map<string, number>();
    const selectionCountBySubject = new Map<string, number>();
    const selectionCountByStudent = new Map<string, number>();
    const assignmentCountByTeacher = new Map<string, number>();
    const classOfferingCountByTeacher = new Map<string, number>();
    const formClassCountByTeacher = new Map<string, number>();
    const studentCountByClass = new Map<string, number>();
    const assessmentCountByStudent = new Map<string, number>();
    const termCountBySession = new Map<string, number>();

    for (const classSubject of classSubjects) {
      const classId = String(classSubject.classId);
      const subjectId = String(classSubject.subjectId);
      classSubjectCountByClass.set(classId, (classSubjectCountByClass.get(classId) ?? 0) + 1);
      classSubjectCountBySubject.set(subjectId, (classSubjectCountBySubject.get(subjectId) ?? 0) + 1);
      if (classSubject.teacherId) {
        const teacherId = String(classSubject.teacherId);
        classOfferingCountByTeacher.set(
          teacherId,
          (classOfferingCountByTeacher.get(teacherId) ?? 0) + 1
        );
      }
    }

    for (const assignment of teacherAssignments) {
      const teacherId = String(assignment.teacherId);
      assignmentCountByTeacher.set(
        teacherId,
        (assignmentCountByTeacher.get(teacherId) ?? 0) + 1
      );
    }

    for (const classDoc of classes) {
      if (!classDoc.formTeacherId) continue;
      const teacherId = String(classDoc.formTeacherId);
      formClassCountByTeacher.set(teacherId, (formClassCountByTeacher.get(teacherId) ?? 0) + 1);
    }

    for (const student of students) {
      const classId = String(student.classId);
      studentCountByClass.set(classId, (studentCountByClass.get(classId) ?? 0) + 1);
    }

    for (const term of terms) {
      const sessionId = String(term.sessionId);
      termCountBySession.set(sessionId, (termCountBySession.get(sessionId) ?? 0) + 1);
    }

    for (const selection of selections) {
      const sessionId = String(selection.sessionId);
      const subjectId = String(selection.subjectId);
      const studentId = String(selection.studentId);
      selectionCountBySession.set(sessionId, (selectionCountBySession.get(sessionId) ?? 0) + 1);
      selectionCountBySubject.set(subjectId, (selectionCountBySubject.get(subjectId) ?? 0) + 1);
      selectionCountByStudent.set(studentId, (selectionCountByStudent.get(studentId) ?? 0) + 1);
    }

    for (const assessment of readableAssessments) {
      const classId = String(assessment.classId);
      const subjectId = String(assessment.subjectId);
      const sessionId = String(assessment.sessionId);
      const studentId = String(assessment.studentId);
      assessmentCountByClass.set(classId, (assessmentCountByClass.get(classId) ?? 0) + 1);
      assessmentCountBySubject.set(subjectId, (assessmentCountBySubject.get(subjectId) ?? 0) + 1);
      assessmentCountBySession.set(sessionId, (assessmentCountBySession.get(sessionId) ?? 0) + 1);
      assessmentCountByStudent.set(studentId, (assessmentCountByStudent.get(studentId) ?? 0) + 1);
    }

    const archivedByName = (archivedBy?: unknown) => {
      if (!archivedBy) return null;
      const archivedUser = userLookup.get(String(archivedBy));
      return archivedUser ? normalizePersonName(archivedUser.name) : null;
    };

    const sessionRecords = sessions
      .filter((session) => session.isArchived)
      .map((session) => ({
        id: `session:${String(session._id)}`,
        type: "session" as const,
        typeLabel: "Session",
        recordId: String(session._id),
        name: normalizeHumanName(session.name),
        subtitle: `${formatDateLabel(session.startDate)} to ${formatDateLabel(session.endDate)}`,
        archivedAt: session.archivedAt ?? session.updatedAt,
        createdAt: session.createdAt,
        archivedById: session.archivedBy ?? null,
        archivedByName: archivedByName(session.archivedBy),
        statusNote: "Removed from active session setup while preserving historical records.",
        linkedHistory: lockedSessions.has(String(session._id))
          ? "Assessment count unavailable while this session's scoring job is locked."
          : `${pluralize(termCountBySession.get(String(session._id)) ?? 0, "term")}, ${pluralize(selectionCountBySession.get(String(session._id)) ?? 0, "selection row")}, and ${pluralize(assessmentCountBySession.get(String(session._id)) ?? 0, "assessment row")} remain tied to this session.`,
        detailFields: [
          { label: "Period", value: `${formatDateLabel(session.startDate)} to ${formatDateLabel(session.endDate)}` },
          { label: "Terms", value: String(termCountBySession.get(String(session._id)) ?? 0) },
          { label: "Subject selections", value: String(selectionCountBySession.get(String(session._id)) ?? 0) },
          { label: "Assessment records", value: lockedSessions.has(String(session._id)) ? "Unavailable during scoring job" : String(assessmentCountBySession.get(String(session._id)) ?? 0) },
        ],
      }));

    const classRecords = classes
      .filter((classDoc) => classDoc.isArchived)
      .map((classDoc) => {
        const formTeacher =
          classDoc.formTeacherId ? userLookup.get(String(classDoc.formTeacherId)) : null;
        return {
          id: `class:${String(classDoc._id)}`,
          type: "class" as const,
          typeLabel: "Class",
          recordId: String(classDoc._id),
          name: buildClassName(classDoc),
          subtitle: normalizeHumanName(classDoc.level),
          archivedAt: classDoc.archivedAt ?? classDoc.updatedAt,
          createdAt: classDoc.createdAt,
          archivedById: classDoc.archivedBy ?? null,
          archivedByName: archivedByName(classDoc.archivedBy),
          statusNote: "Hidden from class setup and current enrollment flows.",
          linkedHistory: `${pluralize(classSubjectCountByClass.get(String(classDoc._id)) ?? 0, "subject offering")}, ${assessmentHistory(assessmentCountByClass.get(String(classDoc._id)) ?? 0, lockedClassIds.has(String(classDoc._id)))}, and ${pluralize(studentCountByClass.get(String(classDoc._id)) ?? 0, "student row")} still reference this class.`,
          detailFields: [
            { label: "Level", value: normalizeHumanName(classDoc.level) },
            { label: "Form teacher", value: formTeacher ? normalizePersonName(formTeacher.name) : "None assigned" },
            { label: "Subject blueprint", value: String(classSubjectCountByClass.get(String(classDoc._id)) ?? 0) },
            { label: "Student rows", value: String(studentCountByClass.get(String(classDoc._id)) ?? 0) },
          ],
        };
      });

    const adminRecords = users
      .filter(
        (user) =>
          (user.role === "admin" || user.isSchoolAdmin === true) &&
          user.isArchived
      )
      .map((admin) => {
        const manager = admin.managerUserId
          ? userLookup.get(String(admin.managerUserId))
          : null;
        return {
          id: `admin:${String(admin._id)}`,
          type: "admin" as const,
          typeLabel: "Administrator",
          recordId: String(admin._id),
          name: normalizePersonName(admin.name),
          subtitle: admin.email,
          archivedAt: admin.archivedAt ?? admin.updatedAt,
          createdAt: admin.createdAt,
          archivedById: admin.archivedBy ?? null,
          archivedByName: archivedByName(admin.archivedBy),
          statusNote:
            "Administrative access is revoked. Account details preserved for audit.",
          linkedHistory: `Managed under ${manager ? normalizePersonName(manager.name) : "Lead Admin"}. Historical administrative actions preserved.`,
          detailFields: [
            { label: "Email", value: admin.email },
            { label: "Service status", value: admin.employmentStatus ?? "active" },
            ...(admin.phone ? [{ label: "Phone", value: admin.phone }] : []),
            {
              label: "Manager",
              value: manager
                ? normalizePersonName(manager.name)
                : "Direct to Lead Admin",
            },
          ],
        };
      });

    const teacherRecords = users
      .filter((user) => user.role === "teacher" && user.isArchived)
      .map((teacher) => ({
        id: `teacher:${String(teacher._id)}`,
        type: "teacher" as const,
        typeLabel: "Teacher",
        recordId: String(teacher._id),
        name: normalizePersonName(teacher.name),
        subtitle: teacher.email,
        archivedAt: teacher.archivedAt ?? teacher.updatedAt,
        createdAt: teacher.createdAt,
        archivedById: teacher.archivedBy ?? null,
        archivedByName: archivedByName(teacher.archivedBy),
        statusNote: "Teaching access is removed, but identity data stays for history and audit.",
        linkedHistory: `${pluralize(formClassCountByTeacher.get(String(teacher._id)) ?? 0, "form class")}, ${pluralize(classOfferingCountByTeacher.get(String(teacher._id)) ?? 0, "class-subject link")}, and ${pluralize(assignmentCountByTeacher.get(String(teacher._id)) ?? 0, "assignment")} are attached to this teacher record.`,
        detailFields: [
          { label: "Email", value: teacher.email },
          { label: "Service status", value: teacher.employmentStatus ?? "active" },
          { label: "Form classes", value: String(formClassCountByTeacher.get(String(teacher._id)) ?? 0) },
          { label: "Class-subject links", value: String(classOfferingCountByTeacher.get(String(teacher._id)) ?? 0) },
          { label: "Assignments", value: String(assignmentCountByTeacher.get(String(teacher._id)) ?? 0) },
        ],
      }));

    const staffRecords = users.filter(user => user.role === "staff" && user.isArchived).map(staff => ({
      id: `staff:${String(staff._id)}`, type: "staff" as const, typeLabel: "Other staff",
      recordId: String(staff._id), name: normalizePersonName(staff.name), subtitle: staff.email,
      archivedAt: staff.archivedAt ?? staff.updatedAt, createdAt: staff.createdAt,
      archivedById: staff.archivedBy ?? null, archivedByName: archivedByName(staff.archivedBy),
      statusNote: "Archive restricts this account. Restore does not rehire staff or override independent restrictions.",
      linkedHistory: "Service history and the original identity are preserved.",
      detailFields: [{ label: "Email", value: staff.email }, { label: "Service status", value: staff.employmentStatus ?? "active" }],
    }));

    const subjectRecords = subjects
      .filter((subject) => subject.isArchived)
      .map((subject) => ({
        id: `subject:${String(subject._id)}`,
        type: "subject" as const,
        typeLabel: "Subject",
        recordId: String(subject._id),
        name: normalizeHumanName(subject.name),
        subtitle: subject.code,
        archivedAt: subject.archivedAt ?? subject.updatedAt,
        createdAt: subject.createdAt,
        archivedById: subject.archivedBy ?? null,
        archivedByName: archivedByName(subject.archivedBy),
        statusNote: "Removed from active class offerings and selection flows.",
        linkedHistory: `${pluralize(classSubjectCountBySubject.get(String(subject._id)) ?? 0, "class offering")}, ${pluralize(selectionCountBySubject.get(String(subject._id)) ?? 0, "selection row")}, and ${assessmentHistory(assessmentCountBySubject.get(String(subject._id)) ?? 0, lockedSubjectIds.has(String(subject._id)))} still preserve this subject in history.`,
        detailFields: [
          { label: "Code", value: subject.code },
          { label: "Linked classes", value: String(classSubjectCountBySubject.get(String(subject._id)) ?? 0) },
          { label: "Subject selections", value: String(selectionCountBySubject.get(String(subject._id)) ?? 0) },
          { label: "Assessment records", value: assessmentLabel(assessmentCountBySubject.get(String(subject._id)) ?? 0, lockedSubjectIds.has(String(subject._id))) },
        ],
      }));

    const studentRecords = students
      .filter((student) => student.isArchived)
      .map((student) => {
        const studentUser = userLookup.get(String(student.userId));
        const classDoc = classLookup.get(String(student.classId));
        return {
          id: `student:${String(student._id)}`,
          type: "student" as const,
          typeLabel: "Student",
          recordId: String(student._id),
          name: studentUser ? normalizePersonName(studentUser.name) : "Unnamed Student",
          subtitle: student.admissionNumber,
          archivedAt: student.archivedAt ?? student.updatedAt,
          createdAt: student.createdAt,
          archivedById: student.archivedBy ?? null,
          archivedByName: archivedByName(student.archivedBy),
          statusNote: "Removed from active enrollment and assessment workflows while preserving the student history.",
          linkedHistory: `${pluralize(selectionCountByStudent.get(String(student._id)) ?? 0, "subject selection")}, ${assessmentHistory(assessmentCountByStudent.get(String(student._id)) ?? 0, lockedStudentIds.has(String(student._id)))}, and the original student profile remain attached to this archived student.`,
          detailFields: [
            { label: "Admission number", value: student.admissionNumber },
            { label: "Enrollment status", value: student.enrollmentStatus ?? "active" },
            {
              label: "Class",
              value: classDoc ? buildClassName(classDoc) : "Archived class record missing",
            },
            {
              label: "Subject selections",
              value: String(selectionCountByStudent.get(String(student._id)) ?? 0),
            },
            {
              label: "Assessment records",
              value: assessmentLabel(assessmentCountByStudent.get(String(student._id)) ?? 0, lockedStudentIds.has(String(student._id))),
            },
          ],
        };
      });

    const eventRecords = events
      .filter((event) => event.isArchived)
      .map((event) => ({
        id: `event:${String(event._id)}`,
        type: "event" as const,
        typeLabel: "Event",
        recordId: String(event._id),
        name: normalizeHumanName(event.title),
        subtitle:
          event.location && event.location.trim().length > 0
            ? event.location.trim()
            : `${formatDateLabel(event.startDate)} to ${formatDateLabel(event.endDate)}`,
        archivedAt: event.archivedAt ?? event.updatedAt,
        createdAt: event.createdAt,
        archivedById: event.archivedBy ?? null,
        archivedByName: archivedByName(event.archivedBy),
        statusNote: "Removed from the active school calendar while preserving the original event record.",
        linkedHistory:
          "No dependent academic records are linked yet. The archived row stays available for audit and future calendar reuse.",
        detailFields: [
          { label: "Starts", value: formatDateLabel(event.startDate) },
          { label: "Ends", value: formatDateLabel(event.endDate) },
          { label: "Location", value: event.location?.trim() || "No location" },
          { label: "All-day", value: event.isAllDay ? "Yes" : "No" },
        ],
      }));

    const knowledgeMaterialRecords = knowledgeMaterials
      .filter((material) => material.reviewStatus === "archived")
      .map((material) => {
        const owner = userLookup.get(String(material.ownerUserId));
        const subject = material.subjectId ? subjectLookup.get(String(material.subjectId)) : null;
        const topic = material.topicId ? topicLookup.get(String(material.topicId)) : null;
        return {
          id: `knowledgeMaterial:${String(material._id)}`,
          type: "knowledgeMaterial" as const,
          typeLabel: "Knowledge Material",
          recordId: String(material._id),
          name: normalizeHumanName(material.title),
          subtitle: [subject ? normalizeHumanName(subject.name) : null, material.level]
            .filter(Boolean)
            .join(" • ") || material.sourceType.replace(/_/g, " "),
          archivedAt: material.updatedAt,
          createdAt: material.createdAt,
          archivedById: material.updatedBy ?? null,
          archivedByName: archivedByName(material.updatedBy),
          statusNote: "Hidden from active knowledge, teacher, and portal learning surfaces while preserving the source record.",
          linkedHistory: `Owned by ${owner ? normalizePersonName(owner.name) : "unknown user"}; ${pluralize(material.chunkCount ?? 0, "indexed chunk")} and source metadata remain attached to this material.`,
          detailFields: [
            { label: "Owner", value: owner ? normalizePersonName(owner.name) : "Unknown owner" },
            { label: "Source type", value: material.sourceType.replace(/_/g, " ") },
            { label: "Subject", value: subject ? normalizeHumanName(subject.name) : "General" },
            { label: "Topic", value: topic ? topic.title : material.topicLabel || "No topic" },
          ],
        };
      });

    const records = [
      ...adminRecords,
      ...sessionRecords,
      ...classRecords,
      ...teacherRecords,
      ...staffRecords,
      ...subjectRecords,
      ...studentRecords,
      ...eventRecords,
      ...knowledgeMaterialRecords,
    ].sort((a, b) => b.archivedAt - a.archivedAt);

    return {
      summary: {
        totalArchived: records.length,
        archivedAdmins: adminRecords.length,
        archivedSessions: sessionRecords.length,
        archivedClasses: classRecords.length,
        archivedTeachers: teacherRecords.length,
        archivedStaff: staffRecords.length,
        archivedSubjects: subjectRecords.length,
        archivedStudents: studentRecords.length,
        archivedEvents: eventRecords.length,
        archivedKnowledgeMaterials: knowledgeMaterialRecords.length,
      },
      records,
    };
  },
});
