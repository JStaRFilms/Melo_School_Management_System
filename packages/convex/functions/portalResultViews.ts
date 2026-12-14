import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { resolveStudentTermIssuedReports } from "./academic/issuedReportRevisions";
import { resolveAuthorizedPortalReportSelection } from "./academic/narrativeReports";
import { resolvePortalStudentContext } from "./academic/portalIdentity";
import { reportCardResultValidator } from "./foundation/reportCardContract";
import { getReleasedStudentReportCard } from "./academic/reportCards";
import { getReleasedGradedReport, releasedInclusionsForStudent } from "./academic/resultPublication";

const DWELL_DEBOUNCE_MS = 60_000;

// Keep result-open receipts on the existing full-term lane. Opening a midterm
// must not clear a full-term reminder or count toward full-term engagement.
export const getReleasedTermReportCards = query({
  args: { studentId: v.id("students"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms") },
  returns: v.object({ midtermCa: v.union(reportCardResultValidator, v.null()), fullTerm: v.union(reportCardResultValidator, v.null()) }),
  handler: async (ctx, args) => {
    const { schoolId } = await resolvePortalStudentContext(ctx, { studentId: args.studentId });
    const readLane = async (releaseKind: "midterm_ca" | "full_term") => {
      try {
        const selection = await resolveAuthorizedPortalReportSelection(ctx, { ...args, releaseKind });
        if (selection.mode !== "graded") return null;
        return await getReleasedStudentReportCard(ctx, { ...args, schoolId, releaseKind, classId: selection.classId });
      } catch (error) {
        if (error instanceof ConvexError) return null;
        throw error;
      }
    };
    const [midtermCa, fullTerm] = await Promise.all([readLane("midterm_ca"), readLane("full_term")]);
    return { midtermCa, fullTerm };
  },
});

async function resolveVisibleReleasedClassId(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
    reportKind: "graded" | "narrative";
  },
): Promise<Id<"classes"> | null> {
  const [session, term] = await Promise.all([
    ctx.db.get(args.sessionId),
    ctx.db.get(args.termId),
  ]);
  if (
    !session ||
    !term ||
    session.schoolId !== args.schoolId ||
    term.schoolId !== args.schoolId ||
    term.sessionId !== session._id
  ) {
    return null;
  }

  let selection: Awaited<ReturnType<typeof resolveAuthorizedPortalReportSelection>>;
  try {
    selection = await resolveAuthorizedPortalReportSelection(ctx, {
      studentId: args.studentId,
      sessionId: args.sessionId,
      termId: args.termId,
    });
  } catch (error) {
    if (error instanceof ConvexError) return null;
    throw error;
  }

  if (selection.mode !== args.reportKind) return null;

  if (args.reportKind === "narrative") {
    if (selection.mode !== "narrative" || !selection.issued || selection.issued.schoolId !== args.schoolId) {
      return null;
    }
    return selection.classId;
  }

  let inclusions: Awaited<ReturnType<typeof releasedInclusionsForStudent>>;
  try {
    inclusions = await releasedInclusionsForStudent(ctx, {
      schoolId: args.schoolId,
      studentId: args.studentId,
      sessionId: args.sessionId,
      termId: args.termId,
    });
  } catch (error) {
    if (error instanceof ConvexError) return null;
    throw error;
  }

  if (inclusions.length !== 1) return null;
  const inclusion = inclusions[0];
  if (inclusion.classId !== selection.classId) return null;

  const frozen = await getReleasedGradedReport(ctx, {
    schoolId: args.schoolId,
    studentId: args.studentId,
    sessionId: args.sessionId,
    termId: args.termId,
    classId: inclusion.classId,
  });
  if (!frozen || frozen._id !== inclusion.issuedReportCardId) return null;

  const issued = await resolveStudentTermIssuedReports(ctx, {
    studentId: args.studentId,
    sessionId: args.sessionId,
    termId: args.termId,
    expectedSchoolId: args.schoolId,
    expectedClassId: inclusion.classId,
  });
  if (issued.status !== "active" || issued.active._id !== frozen._id) return null;

  return inclusion.classId;
}

async function clearParentReminderNotice(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
    studentId: Id<"students">;
    now: number;
  },
) {
  const reminder = await ctx.db
    .query("resultReminderNotices")
    .withIndex("by_school_term_student", (q) =>
      q
        .eq("schoolId", args.schoolId)
        .eq("sessionId", args.sessionId)
        .eq("termId", args.termId)
        .eq("studentId", args.studentId),
    )
    .unique();
  if (reminder && reminder.clearedAt === undefined) {
    await ctx.db.patch(reminder._id, { clearedAt: args.now });
  }
}

export const recordResultView = mutation({
  args: {
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    reportKind: v.union(v.literal("graded"), v.literal("narrative")),
    trigger: v.union(v.literal("dwell"), v.literal("print")),
  },
  returns: v.object({
    recorded: v.boolean(),
    firstOpen: v.boolean(),
    viewCount: v.number(),
    printCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const portalContext = await resolvePortalStudentContext(ctx, { studentId: args.studentId });
    if (portalContext.schoolId !== args.schoolId) {
      throw new ConvexError("Student record not found");
    }

    const classId = await resolveVisibleReleasedClassId(ctx, args);
    if (!classId) {
      return { recorded: false, firstOpen: false, viewCount: 0, printCount: 0 };
    }

    const viewerUserId = portalContext.userId;
    const viewerRole = portalContext.role;
    const now = Date.now();

    const existing = await ctx.db
      .query("resultViewReceipts")
      .withIndex("by_school_term_student_viewer", (q) =>
        q
          .eq("schoolId", args.schoolId)
          .eq("sessionId", args.sessionId)
          .eq("termId", args.termId)
          .eq("studentId", args.studentId)
          .eq("viewerUserId", viewerUserId),
      )
      .unique();

    if (!existing) {
      const printCount = args.trigger === "print" ? 1 : 0;
      await ctx.db.insert("resultViewReceipts", {
        schoolId: args.schoolId,
        sessionId: args.sessionId,
        termId: args.termId,
        classId,
        studentId: args.studentId,
        viewerUserId,
        viewerRole,
        reportKind: args.reportKind,
        firstViewedAt: now,
        lastViewedAt: now,
        viewCount: 1,
        ...(args.trigger === "print" ? { firstPrintedAt: now, lastPrintedAt: now } : {}),
        printCount,
      });
      if (viewerRole === "parent") {
        await clearParentReminderNotice(ctx, {
          schoolId: args.schoolId,
          sessionId: args.sessionId,
          termId: args.termId,
          studentId: args.studentId,
          now,
        });
      }
      return { recorded: true, firstOpen: true, viewCount: 1, printCount };
    }

    if (args.trigger === "print") {
      const nextPrintCount = existing.printCount + 1;
      await ctx.db.patch(existing._id, {
        classId,
        reportKind: args.reportKind,
        lastViewedAt: now,
        firstPrintedAt: existing.firstPrintedAt ?? now,
        lastPrintedAt: now,
        printCount: nextPrintCount,
      });
      if (viewerRole === "parent") {
        await clearParentReminderNotice(ctx, {
          schoolId: args.schoolId,
          sessionId: args.sessionId,
          termId: args.termId,
          studentId: args.studentId,
          now,
        });
      }
      return {
        recorded: true,
        firstOpen: false,
        viewCount: existing.viewCount,
        printCount: nextPrintCount,
      };
    }

    if (now - existing.lastViewedAt < DWELL_DEBOUNCE_MS) {
      return {
        recorded: false,
        firstOpen: false,
        viewCount: existing.viewCount,
        printCount: existing.printCount,
      };
    }

    const nextViewCount = existing.viewCount + 1;
    await ctx.db.patch(existing._id, {
      classId,
      reportKind: args.reportKind,
      lastViewedAt: now,
      viewCount: nextViewCount,
    });
    if (viewerRole === "parent") {
      await clearParentReminderNotice(ctx, {
        schoolId: args.schoolId,
        sessionId: args.sessionId,
        termId: args.termId,
        studentId: args.studentId,
        now,
      });
    }
    return {
      recorded: true,
      firstOpen: false,
      viewCount: nextViewCount,
      printCount: existing.printCount,
    };
  },
});
