import { getUnboundStorageUrl } from "./assetStorageBoundary";
import { requireCapability } from "./rbac";
import { ACADEMIC_CONTEXT_CAPABILITIES } from "../../../shared/src/capability-contract";
import { mutation, query } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { getActiveSession } from "./sessionScope";
import {
  assertAdminForSchool,
  getAuthenticatedSchoolMembership,
} from "./auth";
import {
  teacherHasClassAccess,
} from "./teacherAccess";
import {
  buildExtrasCollectionView,
  isManualFieldSource,
  normalizeBundleSections,
  normalizeScaleTemplateOptions,
  normalizeStoredExtraValues,
  reportCardExtraBundleFieldInputValidator,
  reportCardExtraBundleSectionInputValidator,
  reportCardExtraEditorBundleValidator,
  reportCardExtraFieldSourceValidator,
  reportCardExtraScaleOptionInputValidator,
  reportCardExtraSystemKeyValidator,
  reportCardExtraValueInputValidator,
  resolveFieldSourceConfig,
  type ReportCardExtraFieldSource,
  type ReportCardExtraSystemKey,
} from "./reportCardExtrasModel";
import { getReadableUserName } from "./studentNameCompat";
import {
  classifySessionPhase,
  hasHistoricalClassMembershipEvidence,
  isStudentEnrolledInClassForSession,
} from "./studentClassMembership";
import { isCurrentEnrollment } from "./studentEnrollmentCounts";

const scaleTemplateValidator = v.object({
  _id: v.id("reportCardExtraScaleTemplates"),
  updatedAt: v.number(),
  name: v.string(),
  description: v.union(v.string(), v.null()),
  options: v.array(
    v.object({
      id: v.string(),
      label: v.string(),
      shortLabel: v.union(v.string(), v.null()),
      order: v.number(),
    })
  ),
});

const bundleValidator = v.object({
  _id: v.id("reportCardExtraBundles"),
  updatedAt: v.number(),
  name: v.string(),
  description: v.union(v.string(), v.null()),
  sections: v.array(
    v.object({
      id: v.string(),
      label: v.string(),
      order: v.number(),
      fields: v.array(
        v.object({
          id: v.string(),
          label: v.string(),
          type: v.union(
            v.literal("text"),
            v.literal("number"),
            v.literal("boolean"),
            v.literal("scale")
          ),
          scaleTemplateId: v.union(v.id("reportCardExtraScaleTemplates"), v.null()),
          printable: v.boolean(),
          source: reportCardExtraFieldSourceValidator,
          systemKey: v.union(reportCardExtraSystemKeyValidator, v.null()),
          order: v.number(),
        })
      ),
    })
  ),
});

const classBundleAssignmentValidator = v.object({
  classId: v.id("classes"),
  bundleAssignments: v.array(
    v.object({
      bundleId: v.id("reportCardExtraBundles"),
      bundleName: v.string(),
      order: v.number(),
    })
  ),
});

const bundleValueInputValidator = v.object({
  bundleId: v.id("reportCardExtraBundles"),
  values: v.array(reportCardExtraValueInputValidator),
});

async function getExtrasWorkspaceAccess(
  ctx: any,
  args: {
    userId: Id<"users">;
    schoolId: Id<"schools">;
    role: string;
    isSchoolAdmin: boolean;
    classId: Id<"classes">;
    sessionId?: Id<"academicSessions">;
  }
) {
  if (args.isSchoolAdmin || args.role === "admin") {
    await assertAdminForSchool(ctx, args.userId, args.schoolId, args.role);
    return { canEdit: true, isAdmin: true };
  }
  if (args.role !== "teacher") {
    throw new ConvexError("Admin or form teacher access required");
  }

  const [viewer, classDoc, hasClassAccess] = await Promise.all([
    ctx.db.get(args.userId),
    ctx.db.get(args.classId),
    teacherHasClassAccess(ctx, args.userId, args.schoolId, args.classId),
  ]);

  if (!classDoc || classDoc.schoolId !== args.schoolId || classDoc.isArchived) {
    throw new ConvexError("Class not found");
  }

  const activeSession = await getActiveSession(ctx, args.schoolId);

  const targetSessionId = args.sessionId ?? activeSession?._id;

  const sessionFormAssignment = targetSessionId
    ? await ctx.db
        .query("classSessionFormTeachers")
        .withIndex("by_class_and_session", (q: any) =>
          q.eq("classId", args.classId).eq("sessionId", targetSessionId)
        )
        .unique()
    : null;

  const effectiveFormTeacherId =
    sessionFormAssignment?.formTeacherId ?? classDoc.formTeacherId ?? null;

  const formTeacher = effectiveFormTeacherId ? await ctx.db.get(effectiveFormTeacherId) : null;
  const isExactFormTeacher = Boolean(effectiveFormTeacherId && String(effectiveFormTeacherId) === String(args.userId));
  const isLinkedFormTeacher = Boolean(
    viewer?.email && formTeacher?.email && viewer.email.toLowerCase() === formTeacher.email.toLowerCase()
  );
  if (!hasClassAccess && !isExactFormTeacher && !isLinkedFormTeacher) {
    throw new ConvexError("Not assigned to this class");
  }

  return { canEdit: isExactFormTeacher || isLinkedFormTeacher, isAdmin: false };
}

async function assertExtrasEditorAccess(
  ctx: any,
  args: {
    userId: Id<"users">;
    schoolId: Id<"schools">;
    role: string;
    isSchoolAdmin: boolean;
    classId: Id<"classes">;
  }
) {
  const access = await getExtrasWorkspaceAccess(ctx, args);
  if (!access.canEdit) {
    throw new ConvexError("Form teacher access required");
  }
}

function canEditExtrasField(
  source: ReportCardExtraFieldSource,
  systemKey: ReportCardExtraSystemKey | null,
  access: { canEdit: boolean; isAdmin: boolean }
) {
  if (!access.canEdit) return false;
  if (source === "teacher_manual") return true;
  if (source === "admin_manual") return access.isAdmin;
  if (source === "system_term") return false;
  if (systemKey === "times_present") return true;
  if (systemKey === "times_absent") return false;
  if (systemKey === "times_school_opened") return false;
  if (systemKey === "attendance_code") return access.isAdmin;
  return false;
}

function normalizeAttendanceNumber(
  value: number | null | undefined,
  label: string
) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
    throw new ConvexError(`${label} must be a whole number zero or higher`);
  }
  return value;
}

function normalizeAttendanceText(value: string | null | undefined) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export const listReportCardExtraScaleTemplates = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(scaleTemplateValidator),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: args.schoolId ? "academic.grading_bands.manage" : ACADEMIC_CONTEXT_CAPABILITIES });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.grading_bands.manage");
    const templates = await ctx.db
      .query("reportCardExtraScaleTemplates")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect();

    return templates
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((template) => ({
        _id: template._id,
        updatedAt: template.updatedAt,
        name: template.name,
        description: template.description ?? null,
        options: template.options.slice().sort((a, b) => a.order - b.order).map((option) => ({
          id: option.id,
          label: option.label,
          shortLabel: option.shortLabel ?? null,
          order: option.order,
        })),
      }));
  },
});

export const saveReportCardExtraScaleTemplate = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    templateId: v.optional(v.union(v.id("reportCardExtraScaleTemplates"), v.null())),
    name: v.string(),
    description: v.optional(v.union(v.string(), v.null())),
    options: v.array(reportCardExtraScaleOptionInputValidator),
    expectedUpdatedAt: v.optional(v.number()),
  },
  returns: v.id("reportCardExtraScaleTemplates"),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.grading_bands.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.grading_bands.manage");

    const name = args.name.trim();
    if (!name) throw new ConvexError("Scale template name is required");
    const description = args.description?.trim() || undefined;
    const options = normalizeScaleTemplateOptions(args.options);
    const now = Date.now();

    if (args.templateId) {
      const existing = await ctx.db.get(args.templateId);
      if (!existing || existing.schoolId !== schoolId) {
        throw new ConvexError("Scale template not found");
      }
      if (
        args.expectedUpdatedAt !== undefined &&
        args.expectedUpdatedAt !== existing.updatedAt
      ) {
        throw new ConvexError("This scale changed after you opened it. Refresh and review the latest version before saving.");
      }
      await ctx.db.replace(args.templateId, {
        schoolId,
        name,
        ...(description ? { description } : {}),
        options,
        createdAt: existing.createdAt,
        createdBy: existing.createdBy,
        updatedAt: now,
        updatedBy: userId,
      });
      return args.templateId;
    }

    return await ctx.db.insert("reportCardExtraScaleTemplates", {
      schoolId,
      name,
      ...(description ? { description } : {}),
      options,
      createdAt: now,
      createdBy: userId,
      updatedAt: now,
      updatedBy: userId,
    });
  },
});

export const listReportCardExtraBundles = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(bundleValidator),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: args.schoolId ? "academic.grading_bands.manage" : ACADEMIC_CONTEXT_CAPABILITIES });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.grading_bands.manage");

    const bundles = await ctx.db
      .query("reportCardExtraBundles")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect();

    return bundles
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((bundle) => ({
        _id: bundle._id,
        updatedAt: bundle.updatedAt,
        name: bundle.name,
        description: bundle.description ?? null,
        sections: bundle.sections.slice().sort((a, b) => a.order - b.order).map((section) => ({
          id: section.id,
          label: section.label,
          order: section.order,
          fields: section.fields.slice().sort((a, b) => a.order - b.order).map((field) => {
            const fieldConfig = resolveFieldSourceConfig({
              label: field.label,
              type: field.type,
              source: (field as any).source ?? null,
              systemKey: (field as any).systemKey ?? null,
            });
            return {
              id: field.id,
              label: field.label,
              type: fieldConfig.type,
              scaleTemplateId: field.scaleTemplateId ?? null,
              printable: field.printable,
              source: fieldConfig.source,
              systemKey: fieldConfig.systemKey ?? null,
              order: field.order,
            };
          }),
        })),
      }));
  },
});

export const saveReportCardExtraBundle = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    bundleId: v.optional(v.union(v.id("reportCardExtraBundles"), v.null())),
    name: v.string(),
    description: v.optional(v.union(v.string(), v.null())),
    sections: v.array(reportCardExtraBundleSectionInputValidator),
    expectedUpdatedAt: v.optional(v.number()),
  },
  returns: v.id("reportCardExtraBundles"),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.grading_bands.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.grading_bands.manage");

    const name = args.name.trim();
    if (!name) throw new ConvexError("Bundle name is required");
    const description = args.description?.trim() || undefined;
    const sections = await normalizeBundleSections(ctx, schoolId, args.sections as any);
    const now = Date.now();

    if (args.bundleId) {
      const existing = await ctx.db.get(args.bundleId);
      if (!existing || existing.schoolId !== schoolId) {
        throw new ConvexError("Bundle not found");
      }
      if (
        args.expectedUpdatedAt !== undefined &&
        args.expectedUpdatedAt !== existing.updatedAt
      ) {
        throw new ConvexError("This bundle changed after you opened it. Refresh and review the latest version before saving.");
      }
      await ctx.db.replace(args.bundleId, {
        schoolId,
        name,
        ...(description ? { description } : {}),
        sections,
        createdAt: existing.createdAt,
        createdBy: existing.createdBy,
        updatedAt: now,
        updatedBy: userId,
      });
      return args.bundleId;
    }

    return await ctx.db.insert("reportCardExtraBundles", {
      schoolId,
      name,
      ...(description ? { description } : {}),
      sections,
      createdAt: now,
      createdBy: userId,
      updatedAt: now,
      updatedBy: userId,
    });
  },
});

export const setClassReportCardExtraBundles = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    classId: v.id("classes"),
    bundleIds: v.array(v.id("reportCardExtraBundles")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.grading_bands.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.grading_bands.manage");

    const classDoc = await ctx.db.get(args.classId);
    if (!classDoc || classDoc.schoolId !== schoolId || classDoc.isArchived) {
      throw new ConvexError("Class not found");
    }

    const dedupedBundleIds = args.bundleIds.filter((bundleId, index, source) =>
      source.findIndex((candidate) => String(candidate) === String(bundleId)) === index
    );
    const bundles = await Promise.all(dedupedBundleIds.map((bundleId) => ctx.db.get(bundleId)));
    for (const bundle of bundles) {
      if (!bundle || bundle.schoolId !== schoolId) {
        throw new ConvexError("Bundle not found");
      }
    }

    const existingAssignments = await ctx.db
      .query("reportCardExtraClassAssignments")
      .withIndex("by_class", (q) => q.eq("classId", args.classId))
      .collect();
    for (const assignment of existingAssignments) {
      if (assignment.schoolId !== schoolId) throw new ConvexError("Conflicting bundle assignment");
      await ctx.db.delete(assignment._id);
    }

    const now = Date.now();
    for (let index = 0; index < dedupedBundleIds.length; index += 1) {
      await ctx.db.insert("reportCardExtraClassAssignments", {
        schoolId,
        classId: args.classId,
        bundleId: dedupedBundleIds[index],
        order: index,
        createdAt: now,
        assignedBy: userId,
        updatedAt: now,
        updatedBy: userId,
      });
    }

    return null;
  },
});

export const getClassReportCardExtraBundles = query({
  args: { classId: v.id("classes") },
  returns: classBundleAssignmentValidator,
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { capability: ACADEMIC_CONTEXT_CAPABILITIES });
    await assertAdminForSchool(ctx, userId, schoolId, role);

    const classDoc = await ctx.db.get(args.classId);
    if (!classDoc || classDoc.schoolId !== schoolId || classDoc.isArchived) {
      throw new ConvexError("Class not found");
    }

    const assignments = await ctx.db
      .query("reportCardExtraClassAssignments")
      .withIndex("by_class", (q) => q.eq("classId", args.classId))
      .collect();
    const bundleAssignments = (
      await Promise.all(
        assignments.map(async (assignment) => {
          const bundle = await ctx.db.get(assignment.bundleId);
          if (!bundle || bundle.schoolId !== schoolId) return null;
          return {
            bundleId: bundle._id,
            bundleName: bundle.name,
            order: assignment.order,
          };
        })
      )
    )
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
      .sort((a, b) => a.order - b.order || a.bundleName.localeCompare(b.bundleName));

    return { classId: args.classId, bundleAssignments };
  },
});

export const listSchoolReportCardExtraBundleAssignments = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(classBundleAssignmentValidator),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: args.schoolId ? "academic.grading_bands.manage" : ACADEMIC_CONTEXT_CAPABILITIES });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.grading_bands.manage");

    const [assignments, bundles, classes] = await Promise.all([
      ctx.db
        .query("reportCardExtraClassAssignments")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .collect(),
      ctx.db
        .query("reportCardExtraBundles")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .collect(),
      ctx.db.query("classes").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
    ]);

    const bundleNames = new Map(
      bundles.map((bundle) => [String(bundle._id), bundle.name] as const)
    );
    const assignmentsByClass = new Map<
      string,
      {
        classId: Id<"classes">;
        bundleAssignments: Array<{
          bundleId: Id<"reportCardExtraBundles">;
          bundleName: string;
          order: number;
        }>;
      }
    >();

    const classIds = new Set(classes.map((row) => row._id));
    for (const assignment of assignments) {
      if (!classIds.has(assignment.classId)) continue;
      const bundleName = bundleNames.get(String(assignment.bundleId));
      if (!bundleName) {
        continue;
      }

      const classKey = String(assignment.classId);
      const current = assignmentsByClass.get(classKey) ?? {
        classId: assignment.classId,
        bundleAssignments: [],
      };
      current.bundleAssignments.push({
        bundleId: assignment.bundleId,
        bundleName,
        order: assignment.order,
      });
      assignmentsByClass.set(classKey, current);
    }

    return Array.from(assignmentsByClass.values())
      .map((entry) => ({
        classId: entry.classId,
        bundleAssignments: entry.bundleAssignments
          .slice()
          .sort((a, b) => a.order - b.order || a.bundleName.localeCompare(b.bundleName)),
      }))
      .sort((a, b) => String(a.classId).localeCompare(String(b.classId)));
  },
});

export const getStudentReportCardExtrasEntry = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    studentId: v.id("students"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
  },
  returns: v.object({
    studentId: v.id("students"),
    studentName: v.string(),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    passportUrl: v.optional(v.union(v.string(), v.null())),
    canEdit: v.boolean(),
    bundles: v.array(reportCardExtraEditorBundleValidator),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.report_cards.preview" });
    const scopedStaff = args.schoolId && role !== "teacher";
    if (scopedStaff) await requireCapability(ctx, schoolId, "academic.report_cards.preview");
    if (args.schoolId) {
      const classDoc = await ctx.db.get(args.classId);
      if (!classDoc || classDoc.schoolId !== schoolId || classDoc.isArchived) throw new ConvexError("Class not found");
    }
    const access = scopedStaff && !isSchoolAdmin ? { canEdit: false, isAdmin: false } : await getExtrasWorkspaceAccess(ctx, {
      userId,
      schoolId,
      role,
      isSchoolAdmin,
      classId: args.classId,
      sessionId: args.sessionId,
    });

    const [student, session, term] = await Promise.all([
      ctx.db.get(args.studentId),
      ctx.db.get(args.sessionId),
      ctx.db.get(args.termId),
    ]);
    if (!student || student.schoolId !== schoolId) throw new ConvexError("Student not found");
    if (!session || session.schoolId !== schoolId || session.isArchived) throw new ConvexError("Session not found");
    if (!term || term.schoolId !== schoolId || term.sessionId !== args.sessionId) throw new ConvexError("Term not found");
    const activeSession = await getActiveSession(ctx, schoolId);
    const isHistoricalSession =
      classifySessionPhase(session, activeSession) === "historical";
    const departed = student.enrollmentStatus === "withdrawn" || student.enrollmentStatus === "suspended";
    const canReadDepartureHistory = departed && !student.isArchived &&
      classifySessionPhase(session, activeSession) !== "upcoming" &&
      await hasHistoricalClassMembershipEvidence(ctx, { ...args, student, schoolId });
    if (!canReadDepartureHistory && !(await isStudentEnrolledInClassForSession(ctx, {
      student,
      schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      session,
      activeSession,
      allowGraduatedInSession: true,
      allowHistoricalNonActive: isHistoricalSession,
    }))) throw new ConvexError("Student is not enrolled in this class");

    const studentUser = await ctx.db.get(student.userId);
    const passportUrl = student.photoStorageId
      ? await getUnboundStorageUrl(ctx, student.photoStorageId)
      : null;
    const { bundles } = await buildExtrasCollectionView(ctx, {
      schoolId,
      classId: args.classId,
      studentId: args.studentId,
      sessionId: args.sessionId,
      termId: args.termId,
    });

    return {
      studentId: args.studentId,
      studentName: getReadableUserName(studentUser?.schoolId === schoolId ? studentUser : null).displayName || "Unnamed Student",
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
      passportUrl,
      canEdit: access.canEdit && (!session.isActive || isCurrentEnrollment(student)),
      bundles: bundles.map((bundle) => ({
        ...bundle,
        sections: bundle.sections.map((section) => ({
          ...section,
          fields: section.fields.map((field) => ({
            ...field,
            canEdit: (!session.isActive || isCurrentEnrollment(student)) && canEditExtrasField(field.source, field.systemKey, access),
          })),
        })),
      })),
    };
  },
});

export const saveStudentReportCardExtrasEntry = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    studentId: v.id("students"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    bundleValues: v.array(bundleValueInputValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "academic.assessments.enter",
    });
    if (args.schoolId && role !== "teacher") await requireCapability(ctx, schoolId, "academic.assessments.enter");
    const access = await getExtrasWorkspaceAccess(ctx, {
      userId,
      schoolId,
      role,
      isSchoolAdmin,
      classId: args.classId,
      sessionId: args.sessionId,
    });
    if (!access.canEdit) {
      throw new ConvexError("Form teacher access required");
    }

    const [student, classDoc, session, term, existingClassAttendanceDocs, existingStudentAttendanceDocs] = await Promise.all([
      ctx.db.get(args.studentId),
      ctx.db.get(args.classId),
      ctx.db.get(args.sessionId),
      ctx.db.get(args.termId),
      ctx.db
        .query("reportCardAttendanceClassValues")
        .withIndex("by_class_session_term", (q) =>
          q.eq("classId", args.classId).eq("sessionId", args.sessionId).eq("termId", args.termId)
        )
        .collect(),
      ctx.db
        .query("reportCardAttendanceStudentValues")
        .withIndex("by_student_session_term", (q) =>
          q.eq("studentId", args.studentId).eq("sessionId", args.sessionId).eq("termId", args.termId)
        )
        .collect(),
    ]);
    if (!student || student.schoolId !== schoolId) throw new ConvexError("Student not found");
    if (!classDoc || classDoc.schoolId !== schoolId || classDoc.isArchived) throw new ConvexError("Class not found");
    if (!session || session.schoolId !== schoolId || session.isArchived) throw new ConvexError("Session not found");
    if (session.isActive && !isCurrentEnrollment(student)) throw new ConvexError("Inactive students cannot receive current attendance or report extras");
    if (!term || term.schoolId !== schoolId || term.sessionId !== args.sessionId) throw new ConvexError("Term not found");
    const activeSession = await getActiveSession(ctx, schoolId);
    const isHistoricalSession =
      classifySessionPhase(session, activeSession) === "historical";
    if (!(await isStudentEnrolledInClassForSession(ctx, {
      student,
      schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      session,
      activeSession,
      allowGraduatedInSession: true,
      allowHistoricalNonActive: isHistoricalSession,
    }))) throw new ConvexError("Student is not enrolled in this class");

    const existingClassAttendance =
      existingClassAttendanceDocs.find(
        (doc) =>
          String(doc.schoolId) === String(schoolId) &&
          String(doc.classId) === String(args.classId)
      ) ?? null;
    const existingStudentAttendance =
      existingStudentAttendanceDocs.find(
        (doc) =>
          String(doc.schoolId) === String(schoolId) &&
          String(doc.classId) === String(args.classId)
      ) ?? null;

    const assignments = await ctx.db
      .query("reportCardExtraClassAssignments")
      .withIndex("by_class", (q) => q.eq("classId", args.classId))
      .collect();
    const assignedBundleIds = new Set(assignments.filter(assignment => assignment.schoolId === schoolId).map(assignment => String(assignment.bundleId)));
    const existingDocs = await ctx.db
      .query("reportCardExtraStudentValues")
      .withIndex("by_student_session_term", (q) =>
        q.eq("studentId", args.studentId).eq("sessionId", args.sessionId).eq("termId", args.termId)
      )
      .collect();

    const dedupedBundleValues = args.bundleValues.filter((entry, index, source) =>
      source.findIndex((candidate) => String(candidate.bundleId) === String(entry.bundleId)) === index
    );

    for (const entry of dedupedBundleValues) {
      if (!assignedBundleIds.has(String(entry.bundleId))) {
        throw new ConvexError("One of the submitted bundles is not assigned to this class");
      }
    }

    const now = Date.now();
    const attendanceUpdates: {
      timesSchoolOpened?: number | null;
      timesPresent?: number | null;
      attendanceCode?: string | null;
    } = {};

    for (const bundleEntry of dedupedBundleValues) {
      const storedBundle = await ctx.db.get(bundleEntry.bundleId);
      if (!storedBundle || storedBundle.schoolId !== schoolId) {
        throw new ConvexError("Assigned extras bundle not found");
      }

      const bundle = {
        ...storedBundle,
        sections: storedBundle.sections.map((section) => ({
          ...section,
          fields: section.fields.map((field) => {
            const fieldConfig = resolveFieldSourceConfig({
              label: field.label,
              type: field.type,
              source: (field as any).source ?? null,
              systemKey: (field as any).systemKey ?? null,
            });
            return {
              ...field,
              type: fieldConfig.type,
              source: fieldConfig.source,
              ...(fieldConfig.systemKey ? { systemKey: fieldConfig.systemKey } : {}),
            };
          }),
        })),
      };

      const fieldMap = new Map(
        bundle.sections.flatMap((section) =>
          section.fields.map((field) => [field.id, field] as const)
        )
      );

      const editableManualValues = [] as typeof bundleEntry.values;
      for (const rawValue of bundleEntry.values) {
        const field = fieldMap.get(rawValue.fieldId);
        if (!field) continue;

        const canEditField = canEditExtrasField(
          field.source,
          field.systemKey ?? null,
          access
        );

        if (isManualFieldSource(field.source)) {
          if (canEditField) {
            editableManualValues.push(rawValue);
          }
          continue;
        }

        if (!canEditField) {
          continue;
        }

        if (field.systemKey === "times_school_opened") {
          const nextValue = normalizeAttendanceNumber(
            rawValue.numberValue ?? null,
            field.label
          );
          if (
            attendanceUpdates.timesSchoolOpened !== undefined &&
            attendanceUpdates.timesSchoolOpened !== nextValue
          ) {
            throw new ConvexError("Times school opened was submitted with conflicting values");
          }
          attendanceUpdates.timesSchoolOpened = nextValue;
          continue;
        }

        if (field.systemKey === "times_present") {
          const nextValue = normalizeAttendanceNumber(
            rawValue.numberValue ?? null,
            field.label
          );
          if (
            attendanceUpdates.timesPresent !== undefined &&
            attendanceUpdates.timesPresent !== nextValue
          ) {
            throw new ConvexError("Times present was submitted with conflicting values");
          }
          attendanceUpdates.timesPresent = nextValue;
          continue;
        }

        if (field.systemKey === "attendance_code") {
          const nextValue = normalizeAttendanceText(rawValue.textValue ?? null);
          if (
            attendanceUpdates.attendanceCode !== undefined &&
            attendanceUpdates.attendanceCode !== nextValue
          ) {
            throw new ConvexError("Attendance code was submitted with conflicting values");
          }
          attendanceUpdates.attendanceCode = nextValue;
        }
      }

      const templateIds = bundle.sections.flatMap((section) =>
        section.fields
          .map((field) => field.scaleTemplateId)
          .filter((templateId): templateId is Id<"reportCardExtraScaleTemplates"> => Boolean(templateId))
      );
      const templates = await Promise.all(templateIds.map((templateId) => ctx.db.get(templateId)));
      const templateMap = new Map(
        templates
          .filter((template): template is NonNullable<typeof template> => Boolean(template && template.schoolId === schoolId))
          .map((template) => [String(template._id), template] as const)
      );
      const values = normalizeStoredExtraValues(
        editableManualValues as any,
        bundle as any,
        templateMap as any
      );

      const existingDoc = existingDocs.find(
        (doc) => String(doc.classId) === String(args.classId) && String(doc.bundleId) === String(bundle._id)
      );
      if (existingDoc && values.length === 0) {
        await ctx.db.delete(existingDoc._id);
      } else if (existingDoc) {
        await ctx.db.replace(existingDoc._id, {
          schoolId,
          classId: args.classId,
          studentId: args.studentId,
          sessionId: args.sessionId,
          termId: args.termId,
          bundleId: bundle._id,
          values,
          createdAt: existingDoc.createdAt,
          updatedAt: now,
          updatedBy: userId,
        });
      } else if (values.length > 0) {
        await ctx.db.insert("reportCardExtraStudentValues", {
          schoolId,
          classId: args.classId,
          studentId: args.studentId,
          sessionId: args.sessionId,
          termId: args.termId,
          bundleId: bundle._id,
          values,
          createdAt: now,
          updatedAt: now,
          updatedBy: userId,
        });
      }
    }

    const effectiveTimesSchoolOpened =
      attendanceUpdates.timesSchoolOpened !== undefined
        ? attendanceUpdates.timesSchoolOpened
        : existingClassAttendance?.timesSchoolOpened ?? null;
    const effectiveTimesPresent =
      attendanceUpdates.timesPresent !== undefined
        ? attendanceUpdates.timesPresent
        : existingStudentAttendance?.timesPresent ?? null;

    if (
      effectiveTimesSchoolOpened !== null &&
      effectiveTimesPresent !== null &&
      effectiveTimesSchoolOpened !== undefined &&
      effectiveTimesPresent !== undefined &&
      effectiveTimesPresent > effectiveTimesSchoolOpened
    ) {
      throw new ConvexError("Times present cannot be greater than times school opened");
    }

    if (attendanceUpdates.timesSchoolOpened !== undefined) {
      if (attendanceUpdates.timesSchoolOpened === null) {
        if (existingClassAttendance) {
          await ctx.db.delete(existingClassAttendance._id);
        }
      } else if (existingClassAttendance) {
        await ctx.db.replace(existingClassAttendance._id, {
          schoolId,
          classId: args.classId,
          sessionId: args.sessionId,
          termId: args.termId,
          timesSchoolOpened: attendanceUpdates.timesSchoolOpened,
          createdAt: existingClassAttendance.createdAt,
          updatedAt: now,
          updatedBy: userId,
        });
      } else {
        await ctx.db.insert("reportCardAttendanceClassValues", {
          schoolId,
          classId: args.classId,
          sessionId: args.sessionId,
          termId: args.termId,
          timesSchoolOpened: attendanceUpdates.timesSchoolOpened,
          createdAt: now,
          updatedAt: now,
          updatedBy: userId,
        });
      }
    }

    if (
      attendanceUpdates.timesPresent !== undefined ||
      attendanceUpdates.attendanceCode !== undefined
    ) {
      const nextTimesPresent =
        attendanceUpdates.timesPresent !== undefined
          ? attendanceUpdates.timesPresent
          : existingStudentAttendance?.timesPresent ?? undefined;
      const nextAttendanceCode =
        attendanceUpdates.attendanceCode !== undefined
          ? attendanceUpdates.attendanceCode
          : existingStudentAttendance?.attendanceCode ?? undefined;

      if (
        (nextTimesPresent === undefined || nextTimesPresent === null) &&
        (nextAttendanceCode === undefined || nextAttendanceCode === null)
      ) {
        if (existingStudentAttendance) {
          await ctx.db.delete(existingStudentAttendance._id);
        }
      } else if (existingStudentAttendance) {
        const replacement: Record<string, unknown> = {
          schoolId,
          classId: args.classId,
          studentId: args.studentId,
          sessionId: args.sessionId,
          termId: args.termId,
          createdAt: existingStudentAttendance.createdAt,
          updatedAt: now,
          updatedBy: userId,
        };
        if (nextTimesPresent !== undefined && nextTimesPresent !== null) {
          replacement.timesPresent = nextTimesPresent;
        }
        if (nextAttendanceCode !== undefined && nextAttendanceCode !== null) {
          replacement.attendanceCode = nextAttendanceCode;
        }
        await ctx.db.replace(existingStudentAttendance._id, replacement as any);
      } else {
        const record: Record<string, unknown> = {
          schoolId,
          classId: args.classId,
          studentId: args.studentId,
          sessionId: args.sessionId,
          termId: args.termId,
          createdAt: now,
          updatedAt: now,
          updatedBy: userId,
        };
        if (nextTimesPresent !== undefined && nextTimesPresent !== null) {
          record.timesPresent = nextTimesPresent;
        }
        if (nextAttendanceCode !== undefined && nextAttendanceCode !== null) {
          record.attendanceCode = nextAttendanceCode;
        }
        await ctx.db.insert("reportCardAttendanceStudentValues", record as any);
      }
    }

    const submittedBundleIds = new Set(dedupedBundleValues.map((entry) => String(entry.bundleId)));
    for (const existingDoc of existingDocs) {
      if (
        String(existingDoc.classId) === String(args.classId) &&
        assignedBundleIds.has(String(existingDoc.bundleId)) &&
        !submittedBundleIds.has(String(existingDoc.bundleId))
      ) {
        await ctx.db.delete(existingDoc._id);
      }
    }

    return null;
  },
});
