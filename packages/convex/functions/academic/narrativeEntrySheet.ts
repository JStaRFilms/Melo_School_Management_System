import { ConvexError, v } from "convex/values";
import { query } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { getAuthenticatedSchoolMembership } from "./auth";
import { requireCapability } from "./rbac";
import { assertTeacherAssignment } from "./teacherAccess";
import { getReadableUserName } from "./studentNameCompat";
import { getActiveSession } from "./sessionScope";
import { isActiveStudentUser } from "./studentEnrollmentCounts";
import {
  classifySessionPhase,
  isGraduatedInClassForSession,
  isStudentEnrolledInClassForSession,
} from "./studentClassMembership";
import { deriveNarrativeSubjectSelectionIds } from "./subjectAggregationSelectionHelpers";
import { listActiveClassSubjectAggregations } from "./subjectAggregationHelpers";

// Class offerings can be removed after a pupil explicitly selected a subject.
// Those selections remain applicable to publication and must remain reachable
// from entry. Return subject names only, never another pupil's selections.
export const getSubjectOptions = query({
  args: { schoolId: v.optional(v.id("schools")), classId: v.id("classes"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms") },
  returns: v.array(v.object({ id: v.id("subjects"), name: v.string() })),
  handler: async (ctx, args) => {
    const auth = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.report_cards.preview" });
    const scopedStaff = args.schoolId && auth.role !== "teacher";
    if (scopedStaff) await requireCapability(ctx, auth.schoolId, "academic.report_cards.preview");
    const [classDoc, session, term] = await Promise.all([ctx.db.get(args.classId), ctx.db.get(args.sessionId), ctx.db.get(args.termId)]);
    if (!classDoc || classDoc.schoolId !== auth.schoolId || classDoc.isArchived || !session || session.schoolId !== auth.schoolId ||
        !term || term.schoolId !== auth.schoolId || term.sessionId !== args.sessionId)
      throw new ConvexError("Invalid sheet selection");
    if (!scopedStaff && !auth.isSchoolAdmin && auth.role !== "teacher") throw new ConvexError("Staff access required");
    const mode = await ctx.db.query("classSessionReportModes").withIndex("by_classId_and_sessionId", q =>
      q.eq("classId", args.classId).eq("sessionId", args.sessionId)).unique();
    if (!mode) throw new ConvexError("This class uses graded reports");
    const [offerings, selections, aggregations] = await Promise.all([
      ctx.db.query("classSubjects").withIndex("by_class", q => q.eq("classId", args.classId)).take(101),
      ctx.db.query("studentSubjectSelections").withIndex("by_class_and_session", q =>
        q.eq("classId", args.classId).eq("sessionId", args.sessionId)).take(2001),
      listActiveClassSubjectAggregations(ctx, { schoolId: auth.schoolId, classId: args.classId }),
    ]);
    if (offerings.length > 100 || selections.length > 2000) throw new ConvexError("Subject options exceed supported size; contact the school admin");
    const ids = deriveNarrativeSubjectSelectionIds({
      explicitSubjectIds: [...offerings, ...selections].filter(row => row.schoolId === auth.schoolId).map(row => String(row.subjectId)),
      aggregations,
    });
    if (ids.size > 200) throw new ConvexError("Subject options exceed supported size; contact the school admin");
    const subjects = await Promise.all([...ids].map(id => ctx.db.get(id as Id<"subjects">)));
    const visible = [];
    for (const subject of subjects) {
      if (!subject || subject.schoolId !== auth.schoolId || subject.isArchived) continue;
      if (!scopedStaff && !auth.isSchoolAdmin) {
        try { await assertTeacherAssignment(ctx, auth.userId, args.classId, subject._id); }
        catch (error) {
          if (error instanceof ConvexError && error.data === "Not assigned to this class-subject") continue;
          throw error;
        }
      }
      visible.push({ id: subject._id, name: subject.name });
    }
    return visible.sort((a, b) => a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id)));
  },
});

// A bounded sheet for the selected subject. Authorization and applicability are
// repeated at saveDraft, so a stale roster cannot authorize a write.
export const getSheet = query({
  args: { schoolId: v.optional(v.id("schools")), classId: v.id("classes"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"), subjectId: v.id("subjects") },
  returns: v.array(v.object({ studentId: v.id("students"), studentName: v.string(), comment: v.string(), issued: v.boolean() })),
  handler: async (ctx, args) => {
    const auth = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.report_cards.preview" });
    const scopedStaff = args.schoolId && auth.role !== "teacher";
    if (scopedStaff) await requireCapability(ctx, auth.schoolId, "academic.report_cards.preview");
    const [classDoc, session, term, subject] = await Promise.all([
      ctx.db.get(args.classId), ctx.db.get(args.sessionId), ctx.db.get(args.termId), ctx.db.get(args.subjectId),
    ]);
    if (!classDoc || classDoc.schoolId !== auth.schoolId || classDoc.isArchived || !session || session.schoolId !== auth.schoolId ||
        !term || term.schoolId !== auth.schoolId || term.sessionId !== args.sessionId || !subject || subject.schoolId !== auth.schoolId || subject.isArchived)
      throw new ConvexError("Invalid sheet selection");
    const mode = await ctx.db.query("classSessionReportModes").withIndex("by_classId_and_sessionId", q => q.eq("classId", args.classId).eq("sessionId", args.sessionId)).unique();
    if (!mode) throw new ConvexError("This class uses graded reports");
    if (!scopedStaff && !auth.isSchoolAdmin) {
      if (auth.role !== "teacher") throw new ConvexError("Staff access required");
      await assertTeacherAssignment(ctx, auth.userId, args.classId, args.subjectId);
    }
    const activeSession = await getActiveSession(ctx, auth.schoolId);
    const sessionPhase = classifySessionPhase(session, activeSession);
    const [current, arrivals, departures, graduating, assignments, aggregations, issuedRows] = await Promise.all([
      sessionPhase === "active" ? ctx.db.query("students").withIndex("by_school_and_class", q => q.eq("schoolId", auth.schoolId).eq("classId", args.classId)).take(201) : Promise.resolve([]),
      ctx.db.query("studentPromotions").withIndex("by_to_class_and_to_session", q => q.eq("toClassId", args.classId).eq("toSessionId", args.sessionId)).take(201),
      sessionPhase === "historical" ? ctx.db.query("studentPromotions").withIndex("by_from_class_and_from_session", q => q.eq("fromClassId", args.classId).eq("fromSessionId", args.sessionId)).take(201) : Promise.resolve([]),
      sessionPhase !== "upcoming" ? ctx.db.query("studentGraduations").withIndex("by_class_and_session", q => q.eq("classId", args.classId).eq("sessionId", args.sessionId)).take(201) : Promise.resolve([]),
      ctx.db.query("classSubjects").withIndex("by_class", q => q.eq("classId", args.classId)).take(101),
      listActiveClassSubjectAggregations(ctx, { schoolId: auth.schoolId, classId: args.classId }),
      ctx.db.query("issuedNarrativeReports").withIndex("by_classId_and_sessionId_and_termId", q => q.eq("classId", args.classId).eq("sessionId", args.sessionId).eq("termId", args.termId)).take(201),
    ]);
    if ([current, arrivals, departures, graduating, issuedRows].some(rows => rows.length > 200) || assignments.length > 100)
      throw new ConvexError("Roster exceeds supported size");
    const issuedMap = new Map(issuedRows.filter(row => row.schoolId === auth.schoolId).map(row => [row.studentId, row]));
    const candidateIds = [...new Set([...current.map(s => s._id), ...arrivals.map(p => p.studentId), ...departures.map(p => p.studentId), ...graduating.map(g => g.studentId), ...issuedMap.keys()])];
    if (candidateIds.length > 200) throw new ConvexError("Roster exceeds supported size");
    const students = await Promise.all(candidateIds.map(id => ctx.db.get(id)));
    const enrolled = (await Promise.all(students.map(async student => {
      if (!student || student.schoolId !== auth.schoolId || student.isArchived) return null;
      if (issuedMap.has(student._id)) return student;
      const graduatedHere =
        isGraduatedInClassForSession(student, args.classId, args.sessionId) ||
        graduating.some(g => g.schoolId === auth.schoolId && g.studentId === student._id);
      if (sessionPhase === "active" || sessionPhase === "upcoming") {
        if (sessionPhase === "active" && graduatedHere) {
          const studentUser = await ctx.db.get(student.userId);
          return isActiveStudentUser(studentUser, auth.schoolId) ? student : null;
        }
        const ok = await isStudentEnrolledInClassForSession(ctx, {
          student,
          schoolId: auth.schoolId,
          classId: args.classId,
          sessionId: args.sessionId,
          session,
          activeSession,
          allowGraduatedInSession: sessionPhase === "active",
        });
        return ok ? student : null;
      }
      // Historical session: explicit promotion or graduation history proves membership.
      const fromHere = departures.some(p => p.schoolId === auth.schoolId && p.studentId === student._id);
      const toHere = arrivals.some(p => p.schoolId === auth.schoolId && p.studentId === student._id);
      return (fromHere || toHere || graduatedHere) ? student : null;
    }))).filter((student): student is NonNullable<typeof student> => student !== null);
    const drafts = await ctx.db.query("narrativeReportDrafts").withIndex("by_classId_and_sessionId_and_termId_and_subjectId", q => q.eq("classId", args.classId).eq("sessionId", args.sessionId).eq("termId", args.termId).eq("subjectId", args.subjectId)).take(201);
    if (drafts.length > 200) throw new ConvexError("Roster exceeds supported size");
    const draftMap = new Map(drafts.filter(d => d.schoolId === auth.schoolId).map(d => [d.studentId, d]));
    const rows = await Promise.all(enrolled.map(async student => {
      const issued = issuedMap.get(student._id);
      if (issued) {
        const subject = issued.snapshot.subjects.find(subject => subject.subjectId === args.subjectId);
        if (!subject) return null;
        const user = await ctx.db.get(student.userId);
        return { studentId: student._id, studentName: getReadableUserName(user).displayName, comment: subject.comment, issued: true };
      }
      const explicit = await ctx.db.query("studentSubjectSelections").withIndex("by_student_and_class_and_session", q =>
        q.eq("studentId", student._id).eq("classId", args.classId).eq("sessionId", args.sessionId)).take(101);
      if (explicit.length > 100) throw new ConvexError("Subject list exceeds supported size");
      const ids = deriveNarrativeSubjectSelectionIds({ explicitSubjectIds: (explicit.length ? explicit : assignments).filter(s => s.schoolId === auth.schoolId).map(s => String(s.subjectId)), aggregations });
      if (!ids.has(String(args.subjectId))) return null;
      const user = await ctx.db.get(student.userId);
      return { studentId: student._id, studentName: getReadableUserName(user).displayName, comment: draftMap.get(student._id)?.comment ?? "", issued: false };
    }));
    return rows.filter((row): row is NonNullable<typeof row> => row !== null).sort((a, b) => a.studentName.localeCompare(b.studentName));
  },
});
