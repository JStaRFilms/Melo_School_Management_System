import { ConvexError, v } from "convex/values";
import { mutation, query } from "../../_generated/server";
import {
  assertAdminForSchool,
  getAuthenticatedSchoolMembership,
} from "./auth";
import { requireCapability } from "./rbac";
import { getActiveSession } from "./sessionScope";
import { classifySessionPhase, isStudentEnrolledInClassForSession } from "./studentClassMembership";

function normalizeNotes(value: string | null | undefined) {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export const listHistoricalTermTotalsForClassTerm = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
  },
  returns: v.array(
    v.object({
      _id: v.id("historicalTermTotals"),
      _creationTime: v.number(),
      schoolId: v.id("schools"),
      sessionId: v.id("academicSessions"),
      termId: v.id("academicTerms"),
      classId: v.id("classes"),
      subjectId: v.id("subjects"),
      studentId: v.id("students"),
      total: v.number(),
      source: v.union(
        v.literal("manual_backfill"),
        v.literal("migration_snapshot")
      ),
      notes: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
      updatedBy: v.id("users"),
    })
  ),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.assessments.adjust" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.assessments.adjust");

    const [session, term, classDoc] = await Promise.all([
      ctx.db.get(args.sessionId),
      ctx.db.get(args.termId),
      ctx.db.get(args.classId),
    ]);

    if (!session || session.schoolId !== schoolId || session.isArchived) {
      throw new ConvexError("Session not found");
    }
    if (!term || term.schoolId !== schoolId || term.sessionId !== args.sessionId) {
      throw new ConvexError("Term not found");
    }
    if (!classDoc || classDoc.schoolId !== schoolId || classDoc.isArchived) {
      throw new ConvexError("Class not found");
    }

    const docs = await ctx.db
      .query("historicalTermTotals")
      .withIndex("by_class_session_term", (q) =>
        q.eq("classId", args.classId).eq("sessionId", args.sessionId).eq("termId", args.termId)
      )
      .collect();

    return docs
      .filter((doc) => String(doc.schoolId) === String(schoolId))
      .sort((a, b) => {
        if (String(a.subjectId) !== String(b.subjectId)) {
          return String(a.subjectId).localeCompare(String(b.subjectId));
        }
        return String(a.studentId).localeCompare(String(b.studentId));
      });
  },
});

export const saveHistoricalTermTotalsBulk = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    source: v.optional(
      v.union(v.literal("manual_backfill"), v.literal("migration_snapshot"))
    ),
    entries: v.array(
      v.object({
        studentId: v.id("students"),
        subjectId: v.id("subjects"),
        total: v.number(),
        notes: v.optional(v.union(v.string(), v.null())),
      })
    ),
  },
  returns: v.object({
    created: v.number(),
    updated: v.number(),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.assessments.adjust" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.assessments.adjust");

    const [session, term, classDoc] = await Promise.all([
      ctx.db.get(args.sessionId),
      ctx.db.get(args.termId),
      ctx.db.get(args.classId),
    ]);

    if (!session || session.schoolId !== schoolId || session.isArchived) {
      throw new ConvexError("Session not found");
    }
    if (!term || term.schoolId !== schoolId || term.sessionId !== args.sessionId) {
      throw new ConvexError("Term not found");
    }
    if (!classDoc || classDoc.schoolId !== schoolId || classDoc.isArchived) {
      throw new ConvexError("Class not found");
    }
    const narrativeMode = await ctx.db.query("classSessionReportModes")
      .withIndex("by_classId_and_sessionId", q => q.eq("classId", args.classId).eq("sessionId", args.sessionId)).unique();
    if (narrativeMode) throw new ConvexError("This class uses narrative reports for this session; numeric totals cannot be saved");

    const subjectIds = [...new Set(args.entries.map((entry) => entry.subjectId))];
    const studentIds = [...new Set(args.entries.map((entry) => entry.studentId))];
    const [subjects, students] = await Promise.all([
      Promise.all(subjectIds.map((id) => ctx.db.get(id))),
      Promise.all(studentIds.map((id) => ctx.db.get(id))),
    ]);

    for (const subject of subjects) {
      if (!subject || subject.schoolId !== schoolId || subject.isArchived) {
        throw new ConvexError("One of the subjects was not found");
      }
    }

    for (const student of students) {
      if (!student || student.schoolId !== schoolId || student.isArchived) {
        throw new ConvexError("One of the students was not found");
      }
    }

    if (args.schoolId) {
      const activeSession = await getActiveSession(ctx, schoolId);
      const isHistoricalSession = classifySessionPhase(session, activeSession) === "historical";
      const [studentMemberships, offerings] = await Promise.all([
        Promise.all(students.map((student) => student && isStudentEnrolledInClassForSession(ctx, {
          student, schoolId, classId: args.classId, sessionId: args.sessionId, session, activeSession,
          allowGraduatedInSession: true, allowHistoricalNonActive: isHistoricalSession,
        }))),
        Promise.all(subjectIds.map((id) => ctx.db.query("classSubjects")
          .withIndex("by_class_and_subject", (q) => q.eq("classId", args.classId).eq("subjectId", id))
          .first())),
      ]);
      if (studentMemberships.some((enrolled) => !enrolled)) throw new ConvexError("One of the students is not in this class for the selected session");
      if (offerings.some((offering) => !offering || offering.schoolId !== schoolId || offering.inactive)) throw new ConvexError("One of the subjects is not assigned to this class");
    }

    let created = 0;
    let updated = 0;
    const now = Date.now();
    const source = args.source ?? "manual_backfill";

    for (const entry of args.entries) {
      if (!Number.isFinite(entry.total) || entry.total < 0 || entry.total > 100) {
        throw new ConvexError("Historical totals must be between 0 and 100");
      }

      const existing = await ctx.db
        .query("historicalTermTotals")
        .withIndex("by_lookup", (q) =>
          q
            .eq("schoolId", schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId)
            .eq("classId", args.classId)
            .eq("subjectId", entry.subjectId)
            .eq("studentId", entry.studentId)
        )
        .unique();

      const payload = {
        schoolId,
        sessionId: args.sessionId,
        termId: args.termId,
        classId: args.classId,
        subjectId: entry.subjectId,
        studentId: entry.studentId,
        total: entry.total,
        source,
        ...(normalizeNotes(entry.notes) ? { notes: normalizeNotes(entry.notes) } : {}),
        updatedAt: now,
        updatedBy: userId,
      };

      if (existing) {
        await ctx.db.replace(existing._id, {
          ...payload,
          createdAt: existing.createdAt,
        });
        updated += 1;
      } else {
        await ctx.db.insert("historicalTermTotals", {
          ...payload,
          createdAt: now,
        });
        created += 1;
      }
    }

    return { created, updated };
  },
});
