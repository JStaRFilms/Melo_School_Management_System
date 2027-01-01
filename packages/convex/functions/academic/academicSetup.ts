import { ACADEMIC_CONTEXT_CAPABILITIES } from "../../../shared/src/capability-contract";
import { action, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { api, internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { v, type Infer } from "convex/values";
import { assertStaffActive, recordStaffServiceEvent, effectiveStaffDay } from "./staffServiceHistory";
import { ConvexError } from "convex/values";
import { createAuth, updateBetterAuthUserAtomically } from "../../betterAuth";
import {
  getAuthenticatedSchoolMembership,
  assertAdminForSchool,
  isUsableActiveMembership,
  resolveActiveMembership,
  revokeArchivedStaffSessions,
} from "./auth";
import { getContextCapabilities, normalizeCapability, requireCapability } from "./rbac";
import { getActiveSession } from "./sessionScope";
import { getClassStudentCountsForSession } from "./studentClassMembership";
import {
  formatClassDisplayName,
  normalizeClassGradeName,
  normalizeClassLabel,
  normalizeHumanName,
  normalizePersonName,
} from "@school/shared/name-format";
import { calculateDynamicTermSchedule } from "@school/shared/academic-timeline";
import {
  assertClassCanBeArchived,
  assertSubjectCanBeArchived,
  assertTeacherCanBeArchived,
  getTeacherArchiveBlockers as readTeacherArchiveBlockers,
} from "./archiveGuardrails";
import { getReadableUserName, resolveStoredUserNameFields } from "./studentNameCompat";
import { finishFormDraft, recordFormDraftProvisionedAuth, releaseFormDraftReservation, reserveFormDraft } from "./drafts";
import { resolveDomainSetting } from "./groupSettings";
import {
  assertSessionScoringAvailable,
  seedSessionScoringPolicyFromPriorSession,
} from "./sessionScoring";
import { assertBranchDoc } from "../foundation/tenantScope";
import { recordAuditEventHelper } from "./audit";
import {
  createInvitationRecord,
  isUnboundPlaceholderAuthId,
  revokePendingInvitationsForTargetUser,
} from "./invitations";
import {
  clearMembershipPermissionRows,
  hasActiveFamilyLinksInSchool,
} from "./staffTransfers";

export {
  transitionStaffService, previewStaffRehirePermissions, confirmStaffRehireReview,
  listStaffServiceDirectory, getStaffServiceProfile, getStaffServiceHistory, getStaffServicePeriods, setStaffAccountArchive,
} from "./staffService";

// ==================== TEACHER MANAGEMENT ====================

function normalizeTeacherEmail(email: string) {
  return email.trim().toLowerCase();
}

function getBetterAuthTokenIdentifier(authId: string) {
  const issuer = process.env.CONVEX_SITE_URL?.trim().replace(/\/$/, "");
  if (!issuer) throw new ConvexError("Authentication issuer is not configured");
  return `${issuer}|${authId}`;
}

function archivedRecordNotice(recordType: string) {
  return `This failed because the ${recordType} was previously archived. Check the archives.`;
}

async function getCanonicalTeacherLink(
  ctx: MutationCtx,
  teacher: Doc<"users">,
) {
  if (!teacher.personId) return null;
  const person = await ctx.db.get(teacher.personId);
  if (!person)
    throw new ConvexError("Teacher identity requires operator reconciliation");
  const memberships = await ctx.db
    .query("branchMemberships")
    .withIndex("by_person_and_school", (q) =>
      q.eq("personId", person._id).eq("schoolId", teacher.schoolId),
    )
    .take(2);
  if (
    memberships.length !== 1 ||
    memberships[0].legacyUserId !== teacher._id
  ) {
    throw new ConvexError("Teacher membership requires operator reconciliation");
  }
  return { person, membership: memberships[0] };
}

async function findSubjectsByCode(
  ctx: any,
  schoolId: Id<"schools">,
  code: string
) {
  return await ctx.db
    .query("subjects")
    .withIndex("by_school", (q: any) => q.eq("schoolId", schoolId))
    .filter((q: any) => q.eq(q.field("code"), code))
    .collect();
}

async function findTeacherByEmailRecords(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
  email: string
) {
  const normalizedEmail = normalizeTeacherEmail(email);
  return await ctx.db
    .query("users")
    .withIndex("by_school_and_email", (q) => q.eq("schoolId", schoolId).eq("email", normalizedEmail))
    .take(2);
}

export function normalizeClassLevel(level: string) {
  const normalized = normalizeHumanName(level);
  if (!normalized) {
    throw new ConvexError("Class level is required");
  }

  const canonical = normalized.toLowerCase();
  if (["nursery", "nur", "creche", "kindergarten", "kg"].includes(canonical)) {
    return "Nursery";
  }
  if (["primary", "pri"].includes(canonical)) {
    return "Primary";
  }
  if (["secondary", "sec"].includes(canonical)) {
    return "Secondary";
  }

  return normalized;
}

function toCalendarDayString(timestamp: number) {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildClassName(args: {
  gradeName?: string | null;
  classLabel?: string | null;
  legacyName?: string | null;
}) {
  return formatClassDisplayName({
    gradeName: args.gradeName,
    classLabel: args.classLabel,
    name: args.legacyName,
  });
}

function getStoredGradeName(classDoc: {
  gradeName?: string | null;
  name: string;
}) {
  return normalizeClassGradeName(classDoc.gradeName ?? classDoc.name);
}

function getStoredClassLabel(classDoc: {
  classLabel?: string | null;
}) {
  return classDoc.classLabel ? normalizeClassLabel(classDoc.classLabel) : undefined;
}

function isEligibleFormTeacher(user: {
  schoolId: Id<"schools">;
  role: string;
  isArchived?: boolean;
  isSchoolAdmin?: boolean;
  employmentStatus?: "active" | "departed";
} | null, schoolId: Id<"schools">) {
  if (!user || user.schoolId !== schoolId || user.isArchived || user.employmentStatus === "departed") {
    return false;
  }

  return user.role === "teacher" || user.role === "admin" || user.isSchoolAdmin === true;
}

export const createTeacherRecordInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    name: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    email: v.string(),
    authId: v.string(),
    role: v.optional(v.union(v.literal("teacher"), v.literal("staff"))),
    joiningDay: v.optional(v.string()),
    createdBy: v.optional(v.id("users")),
    draftId: v.optional(v.id("formDrafts")),
    expectedDraftRevision: v.optional(v.number()),
  },
  returns: v.object({ teacherId: v.id("users"), membershipId: v.id("branchMemberships") }),
  handler: async (ctx, args) => {
    if ((args.draftId === undefined) !== (args.expectedDraftRevision === undefined)) {
      throw new ConvexError("Draft closure requires both an ID and revision");
    }
    const normalizedEmail = normalizeTeacherEmail(args.email);
    const teacherName = resolveStoredUserNameFields({
      name: args.name, firstName: args.firstName, middleName: args.middleName, lastName: args.lastName,
      requiredMessage: "Teacher name is required",
    });
    const existingUsers = await findTeacherByEmailRecords(
      ctx,
      args.schoolId,
      normalizedEmail
    );
    const activeDuplicate = existingUsers.find(
      (user: any) => !user.isArchived
    );
    const archivedDuplicate = existingUsers.find(
      (user: any) => user.isArchived
    );

    if (activeDuplicate) {
      throw new ConvexError("A user with this email already exists");
    }

    if (archivedDuplicate) {
      throw new ConvexError(archivedRecordNotice("teacher"));
    }

    const authTokenIdentifier = getBetterAuthTokenIdentifier(args.authId);
    const [people, tokenUsers] = await Promise.all([
      ctx.db
        .query("persons")
        .withIndex("by_token_identifier", (q) =>
          q.eq("authTokenIdentifier", authTokenIdentifier),
        )
        .take(2),
      ctx.db
        .query("users")
        .withIndex("by_auth_token_identifier", (q) =>
          q.eq("authTokenIdentifier", authTokenIdentifier),
        )
        .take(2),
    ]);
    if (people.length || tokenUsers.length)
      throw new ConvexError("Authentication account is already linked to a school user");

    const now = Date.now();
    const personId = await ctx.db.insert("persons", {
      authTokenIdentifier,
      identityReconciliationState: "resolved",
      email: normalizedEmail,
      ...teacherName,
      status: "active",
      primarySchoolId: args.schoolId,
      createdAt: now,
      updatedAt: now,
    });
    const teacherId = await ctx.db.insert("users", {
      schoolId: args.schoolId,
      authId: args.authId,
      authTokenIdentifier,
      personId,
      ...teacherName,
      email: normalizedEmail,
      role: args.role ?? "teacher",
      lastCredentialOperation: { operationId: `teacher-ready:${args.draftId ?? args.authId}`, kind: "ready", committedAt: now },
      createdAt: now,
      updatedAt: now,
    });
    const membershipId = await ctx.db.insert("branchMemberships", {
      personId,
      schoolId: args.schoolId,
      status: "active",
      displayTitle: args.role === "staff" ? "Staff" : "Teacher",
      isDefaultBranch: true,
      legacyUserId: teacherId,
      joinedAt: now,
      updatedAt: now,
    });

    if (args.draftId !== undefined && args.expectedDraftRevision !== undefined) {
      await finishFormDraft(ctx, {
        schoolId: args.schoolId,
        draftId: args.draftId,
        expectedRevision: args.expectedDraftRevision,
        expectedFormKey: "staff_onboarding",
        submissionLease: normalizedEmail,
      }, "committed");
    }

    const joinedUser = await ctx.db.get(teacherId);
    if (!joinedUser) throw new ConvexError("Staff record not found after joining");
    await recordStaffServiceEvent(ctx, joinedUser, { type: "joined", reason: "New staff joining", effectiveDay: args.joiningDay, actorUserId: args.createdBy });
    return { teacherId, membershipId };
  },
});

export const reserveTeacherProvisioningInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    email: v.string(),
    draftId: v.optional(v.id("formDrafts")),
    expectedDraftRevision: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if ((args.draftId === undefined) !== (args.expectedDraftRevision === undefined))
      throw new ConvexError("Draft closure requires both an ID and revision");
    const normalizedEmail = normalizeTeacherEmail(args.email);
    const existingUsers = await findTeacherByEmailRecords(ctx, args.schoolId, normalizedEmail);
    if (existingUsers.some((user) => !user.isArchived))
      throw new ConvexError("A user with this email already exists");
    if (existingUsers.some((user) => user.isArchived))
      throw new ConvexError(archivedRecordNotice("teacher"));
    const reservation = args.draftId !== undefined && args.expectedDraftRevision !== undefined
      ? await reserveFormDraft(ctx, {
          schoolId: args.schoolId,
          draftId: args.draftId,
          expectedRevision: args.expectedDraftRevision,
          expectedFormKey: "staff_onboarding",
          submissionLease: normalizedEmail,
        })
      : null;
    return { normalizedEmail, provisionedAuthId: reservation?.provisionedAuthId };
  },
});

export const recordTeacherProvisionedAuthInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    email: v.string(),
    authId: v.string(),
    draftId: v.id("formDrafts"),
    expectedDraftRevision: v.number(),
  },
  handler: (ctx, args) => recordFormDraftProvisionedAuth(ctx, {
    schoolId: args.schoolId,
    draftId: args.draftId,
    expectedRevision: args.expectedDraftRevision,
    expectedFormKey: "staff_onboarding",
    submissionLease: normalizeTeacherEmail(args.email),
    authId: args.authId,
  }),
});

export const releaseTeacherProvisioningInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    email: v.string(),
    draftId: v.id("formDrafts"),
    expectedDraftRevision: v.number(),
  },
  handler: (ctx, args) => releaseFormDraftReservation(ctx, {
    schoolId: args.schoolId,
    draftId: args.draftId,
    expectedRevision: args.expectedDraftRevision,
    expectedFormKey: "staff_onboarding",
    submissionLease: normalizeTeacherEmail(args.email),
  }),
});

const staffProvisioningArgs = v.object({
    schoolId: v.optional(v.id("schools")),
    name: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    email: v.string(),
    temporaryPassword: v.string(),
    origin: v.string(),
    draftId: v.optional(v.id("formDrafts")),
    expectedDraftRevision: v.optional(v.number()),
    joiningDay: v.optional(v.string()),
});
async function provisionStaffAccount(
  ctx: ActionCtx, args: Infer<typeof staffProvisioningArgs>, staffRole: "teacher" | "staff",
): Promise<{ teacherId: Id<"users">; membershipId: Id<"branchMemberships">; email: string; temporaryPassword: string }> {
    if (args.draftId === undefined || args.expectedDraftRevision === undefined) {
      throw new ConvexError("Staff provisioning requires an active staff-onboarding draft");
    }
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, { schoolId: args.schoolId, capability: "staff.onboard" });
    if (!viewer) {
      throw new ConvexError("Unauthorized");
    }
    if (!args.schoolId && viewer.isSchoolAdmin !== true) {
      throw new ConvexError("Admin access required");
    }

    effectiveStaffDay(args.joiningDay);
    const schoolId = viewer.schoolId;
    const teacherName = resolveStoredUserNameFields(args);
    const reservation = await ctx.runMutation(
      internal.functions.academic.academicSetup.reserveTeacherProvisioningInternal,
      {
        schoolId,
        email: args.email,
        draftId: args.draftId,
        expectedDraftRevision: args.expectedDraftRevision,
      },
    ) as { normalizedEmail: string; provisionedAuthId?: string };
    const normalizedEmail = reservation.normalizedEmail;
    const auth = createAuth(ctx);
    const authContext = await auth.$context;
    let authId = reservation.provisionedAuthId ?? null;
    let createdThisRun = false;

    try {
      if (args.temporaryPassword.length < authContext.password.config.minPasswordLength || args.temporaryPassword.length > authContext.password.config.maxPasswordLength)
        throw new ConvexError(`Temporary password must be ${authContext.password.config.minPasswordLength}–${authContext.password.config.maxPasswordLength} characters`);
      const existingAuth = await authContext.internalAdapter.findUserByEmail(normalizedEmail, { includeAccounts: true });
      if (authId) {
        if (existingAuth?.user?.id !== authId)
          throw new ConvexError("The reserved authentication account requires operator reconciliation");
      } else {
        if (existingAuth?.user?.id)
          throw new ConvexError("An authentication account with this email already exists");
        const created = await authContext.internalAdapter.createUser({
          name: teacherName.name,
          email: normalizedEmail,
          emailVerified: false,
        });
        if (!created?.id) throw new ConvexError("Failed to provision staff account");
        authId = created.id;
        createdThisRun = true;
        if (args.draftId !== undefined && args.expectedDraftRevision !== undefined) {
          await ctx.runMutation(
            internal.functions.academic.academicSetup.recordTeacherProvisionedAuthInternal,
            { schoolId, email: normalizedEmail, authId, draftId: args.draftId, expectedDraftRevision: args.expectedDraftRevision },
          );
        }
      }

      const password = await authContext.password.hash(args.temporaryPassword);
      await authContext.internalAdapter.updateUser(authId, { name: teacherName.name, email: normalizedEmail });
      if (existingAuth?.accounts?.length)
        await authContext.internalAdapter.updatePassword(authId, password);
      else
        await authContext.internalAdapter.linkAccount({ userId: authId, providerId: "credential", accountId: authId, password });

      const { teacherId, membershipId } = await ctx.runMutation(
        internal.functions.academic.academicSetup.createTeacherRecordInternal,
        {
          schoolId,
          ...teacherName,
          email: normalizedEmail,
          authId,
          role: staffRole,
          joiningDay: args.joiningDay,
          createdBy: viewer.appUserId,
          draftId: args.draftId,
          expectedDraftRevision: args.expectedDraftRevision,
        },
      );
      await ctx.runMutation(internal.functions.academic.accountNotices.enqueueAccountNoticeInternal, { userId: teacherId, operationId: `teacher-ready:${args.draftId}` }).catch(() => null);
      return { teacherId, membershipId, email: normalizedEmail, temporaryPassword: args.temporaryPassword };
    } catch (error) {
      let cleanupVerified = !createdThisRun;
      if (createdThisRun && authId) {
        await authContext.internalAdapter.deleteSessions(authId).catch(() => undefined);
        await authContext.internalAdapter.deleteUser(authId).catch(() => undefined);
        cleanupVerified = !(await authContext.internalAdapter.findUserByEmail(normalizedEmail).catch(() => ({ user: { id: authId } })))?.user?.id;
      }
      const shouldRelease = !reservation.provisionedAuthId && cleanupVerified;
      if (shouldRelease && args.draftId !== undefined && args.expectedDraftRevision !== undefined) {
        await ctx.runMutation(
          internal.functions.academic.academicSetup.releaseTeacherProvisioningInternal,
          { schoolId, email: normalizedEmail, draftId: args.draftId, expectedDraftRevision: args.expectedDraftRevision },
        ).catch(() => undefined);
      }
      if (!cleanupVerified)
        throw new ConvexError("Staff provisioning needs operator reconciliation; the authentication rollback could not be verified");
      if (error instanceof ConvexError) throw error;
      throw new ConvexError(reservation.provisionedAuthId
        ? "Staff provisioning can be retried safely with the same draft"
        : "Failed to provision staff account; no authentication account was retained");
    }
}
export const createTeacher = action({
  args: staffProvisioningArgs.fields,
  returns: v.object({ teacherId: v.id("users"), email: v.string(), temporaryPassword: v.string() }),
  handler: async (ctx, args) => {
    const { teacherId, email, temporaryPassword } = await provisionStaffAccount(ctx, args, "teacher");
    return { teacherId, email, temporaryPassword };
  },
});
export const createStaff = action({
  args: staffProvisioningArgs.fields,
  returns: v.object({ userId: v.id("users"), membershipId: v.id("branchMemberships"), email: v.string(), temporaryPassword: v.string() }),
  handler: async (ctx, args) => {
    const { teacherId, membershipId, email, temporaryPassword } = await provisionStaffAccount(ctx, args, "staff");
    return { userId: teacherId, membershipId, email, temporaryPassword };
  },
});

export const listTeachers = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(
    v.object({
      _id: v.id("users"),
      name: v.string(),
      firstName: v.union(v.string(), v.null()),
      middleName: v.union(v.string(), v.null()),
      lastName: v.union(v.string(), v.null()),
      email: v.string(),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: "staff.list.view",
      });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.list.view");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const teachers = await ctx.db
      .query("users")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .filter((q) =>
        q.and(
          q.eq(q.field("role"), "teacher"),
          q.neq(q.field("isArchived"), true),
          q.neq(q.field("employmentStatus"), "departed")
        )
      )
      .collect();

    return teachers
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({
        _id: t._id,
        name: getReadableUserName(t).displayName,
        firstName: getReadableUserName(t).firstName,
        middleName: getReadableUserName(t).middleName,
        lastName: getReadableUserName(t).lastName,
        email: t.email,
        createdAt: t.createdAt,
      }));
  },
});

export const getTeacherArchiveBlockers = query({
  args: { schoolId: v.optional(v.id("schools")), teacherId: v.id("users") },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "staff.account.suspend" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.account.suspend");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== schoolId ||
      teacher.role !== "teacher" ||
      teacher.isArchived
    ) {
      throw new ConvexError("Teacher not found");
    }

    return await readTeacherArchiveBlockers(ctx, {
      schoolId,
      teacherId: args.teacherId,
    });
  },
});

async function isExternallyOwnedOrSharedTeacher(
  ctx: QueryCtx | MutationCtx,
  teacher: Doc<"users">,
): Promise<boolean> {
  if (teacher.personId) {
    const [person, memberships] = await Promise.all([
      ctx.db.get(teacher.personId),
      ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_school", (q) => q.eq("personId", teacher.personId!))
        .take(101),
    ]);
    if (
      person?.selfManagedCredentials === true ||
      memberships.length > 100 ||
      memberships.some((row) => row.schoolId !== teacher.schoolId)
    ) {
      return true;
    }
  }
  const acceptedInvites = await ctx.db
    .query("schoolInvitations")
    .withIndex("by_school_target_status", (q) =>
      q
        .eq("schoolId", teacher.schoolId)
        .eq("targetUserId", teacher._id)
        .eq("status", "accepted"),
    )
    .take(1);
  return acceptedInvites.length > 0;
}

export const getTeacherRecordInternal = internalQuery({
  args: {
    teacherId: v.id("users"),
    schoolId: v.id("schools"),
  },
  returns: v.object({
    _id: v.id("users"),
    authId: v.string(),
    email: v.string(),
    name: v.string(),
    firstName: v.union(v.string(), v.null()),
    middleName: v.union(v.string(), v.null()),
    lastName: v.union(v.string(), v.null()),
    sharedIdentity: v.boolean(),
    unboundLogin: v.boolean(),
    hasActiveCredentialLock: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== args.schoolId ||
      teacher.role !== "teacher" ||
      teacher.isArchived
    ) {
      throw new ConvexError("Teacher not found");
    }

    assertStaffActive(teacher);
    const now = Date.now();
    const sharedIdentity = await isExternallyOwnedOrSharedTeacher(ctx, teacher);
    const unboundLogin =
      !teacher.personId &&
      !teacher.authTokenIdentifier &&
      isUnboundPlaceholderAuthId(teacher.authId);
    const person = teacher.personId ? await ctx.db.get(teacher.personId) : null;
    const hasActiveCredentialLock = Boolean(
      (teacher.credentialOperationLock && teacher.credentialOperationLock.expiresAt > now) ||
        (person?.credentialResetLock && person.credentialResetLock.expiresAt > now),
    );
    return {
      _id: teacher._id,
      authId: teacher.authId,
      email: teacher.email,
      name: getReadableUserName(teacher).displayName,
      firstName: teacher.firstName ?? null, middleName: teacher.middleName ?? null, lastName: teacher.lastName ?? null,
      sharedIdentity,
      unboundLogin,
      hasActiveCredentialLock,
    };
  },
});

export const findTeacherByEmailInternal = internalQuery({
  args: {
    schoolId: v.id("schools"),
    email: v.string(),
  },
  returns: v.union(
    v.object({
      _id: v.id("users"),
      email: v.string(),
      isArchived: v.boolean(),
      role: v.string(),
      employmentStatus: v.union(v.literal("active"), v.literal("departed")),
    }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const teachers = await findTeacherByEmailRecords(
      ctx,
      args.schoolId,
      args.email
    );
    const teacher =
      teachers.find((candidate: any) => !candidate.isArchived) ??
      teachers[0] ??
      null;

    if (!teacher) {
      return null;
    }

    return {
      _id: teacher._id,
      email: teacher.email,
      isArchived: teacher.isArchived === true,
      role: teacher.role,
      employmentStatus: teacher.employmentStatus ?? "active",
    };
  },
});

export const updateTeacherRecordInternal = internalMutation({
  args: {
    teacherId: v.id("users"),
    schoolId: v.id("schools"),
    name: v.optional(v.string()),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.union(v.string(), v.null())),
    lastName: v.optional(v.string()),
    email: v.string(),
    syncBetterAuth: v.optional(v.boolean()),
    expectedLockOperationId: v.optional(v.string()),
  },
  returns: v.object({
    teacherId: v.id("users"),
    name: v.string(),
    email: v.string(),
  }),
  handler: async (ctx, args) => {
    if (args.syncBetterAuth) {
      const actor = await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: args.expectedLockOperationId ? "staff.onboard" : "staff.profiles.edit",
      });
      await requireCapability(ctx, actor.schoolId, args.expectedLockOperationId ? "staff.onboard" : "staff.profiles.edit");
    }
    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== args.schoolId ||
      teacher.role !== "teacher" ||
      teacher.isArchived
    ) {
      throw new ConvexError("Teacher not found");
    }

    const nameFields = resolveStoredUserNameFields({
      ...args,
      fallbackName: teacher.name,
      fallbackFirstName: teacher.firstName,
      fallbackMiddleName: teacher.middleName,
      fallbackLastName: teacher.lastName,
    });
    const email = normalizeTeacherEmail(args.email);
    const updatedAt = Date.now();
    const canonical = await getCanonicalTeacherLink(ctx, teacher);
    const linkedPerson = teacher.personId ? await ctx.db.get(teacher.personId) : null;

    if (args.expectedLockOperationId) {
      const teacherLock = teacher.credentialOperationLock;
      if (
        !teacherLock ||
        teacherLock.operationId !== args.expectedLockOperationId ||
        teacherLock.expiresAt <= updatedAt
      ) {
        throw new ConvexError("Credential lock expired or changed during promotion. Please retry.");
      }
      if (linkedPerson) {
        const personLock = linkedPerson.credentialResetLock;
        if (
          !personLock ||
          personLock.operationId !== args.expectedLockOperationId ||
          personLock.expiresAt <= updatedAt
        ) {
          throw new ConvexError("Credential lock expired or changed during promotion. Please retry.");
        }
      }
    } else if (args.syncBetterAuth) {
      if (
        teacher.credentialOperationLock &&
        teacher.credentialOperationLock.expiresAt > updatedAt
      ) {
        throw new ConvexError("Another credential update is already in progress for this teacher");
      }
      if (
        linkedPerson?.credentialResetLock &&
        linkedPerson.credentialResetLock.expiresAt > updatedAt
      ) {
        throw new ConvexError("Another credential update is already in progress for this teacher");
      }
    }

    const shared = await isExternallyOwnedOrSharedTeacher(ctx, teacher);
    if (shared && email !== teacher.email) {
      throw new ConvexError(
        "Shared or self-managed login email cannot be changed by a school administrator",
      );
    }

    if (email !== teacher.email) {
      const duplicates = await findTeacherByEmailRecords(ctx, args.schoolId, email);
      const duplicate =
        duplicates.find((candidate: any) => candidate._id !== args.teacherId && !candidate.isArchived) ??
        duplicates.find((candidate: any) => candidate._id !== args.teacherId) ??
        null;
      if (duplicate) {
        throw new ConvexError(
          duplicate.isArchived
            ? archivedRecordNotice("teacher")
            : "A teacher with this email already exists",
        );
      }
    }

    const unboundLogin =
      !teacher.personId &&
      !teacher.authTokenIdentifier &&
      isUnboundPlaceholderAuthId(teacher.authId);

    // Update Better Auth and Convex inside the exact same Convex transaction so they can never diverge.
    if (args.syncBetterAuth && !shared && !unboundLogin) {
      await updateBetterAuthUserAtomically(ctx, {
        authId: teacher.authId,
        name: nameFields.name,
        email,
      });
    }

    await ctx.db.patch(args.teacherId, {
      ...nameFields,
      email,
      updatedAt,
    });
    if (canonical && !shared) {
      await ctx.db.patch(canonical.person._id, {
        ...nameFields,
        email,
        updatedAt,
      });
    }
    if (email !== teacher.email) {
      await revokePendingInvitationsForTargetUser(ctx, {
        schoolId: args.schoolId,
        targetUserId: args.teacherId,
        reason: "Teacher email address was changed before invitation acceptance",
      });
    }

    return {
      teacherId: args.teacherId,
      name: nameFields.name,
      email,
    };
  },
});

export const updateTeacherProfile = action({
  args: {
    schoolId: v.optional(v.id("schools")),
    teacherId: v.id("users"),
    name: v.optional(v.string()),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.union(v.string(), v.null())),
    lastName: v.optional(v.string()),
    email: v.string(),
  },
  returns: v.object({
    teacherId: v.id("users"),
    name: v.string(),
    email: v.string(),
  }),
  handler: async (ctx, args): Promise<{ teacherId: Id<"users">; name: string; email: string }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, { schoolId: args.schoolId, capability: "staff.profiles.edit" });
    if (!viewer) {
      throw new ConvexError("Unauthorized");
    }
    if (!args.schoolId && viewer.isSchoolAdmin !== true) {
      throw new ConvexError("Admin access required");
    }

    return await ctx.runMutation(
      internal.functions.academic.academicSetup.updateTeacherRecordInternal,
      {
        teacherId: args.teacherId,
        schoolId: viewer.schoolId,
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.firstName !== undefined ? { firstName: args.firstName } : {}),
        ...(args.middleName !== undefined ? { middleName: args.middleName } : {}),
        ...(args.lastName !== undefined ? { lastName: args.lastName } : {}),
        email: args.email,
        syncBetterAuth: true,
      },
    );
  },
});

export const acquireTeacherCredentialLockInternal = internalMutation({
  args: {
    teacherId: v.id("users"),
    schoolId: v.id("schools"),
    operationId: v.string(),
    expectedEmail: v.optional(v.string()),
    expectedAuthId: v.optional(v.string()),
  },
  returns: v.object({
    authId: v.string(),
    email: v.string(),
    sharedIdentity: v.boolean(),
    personId: v.union(v.id("persons"), v.null()),
    lockExpiresAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== args.schoolId ||
      teacher.role !== "teacher" ||
      teacher.isArchived
    ) {
      throw new ConvexError("Teacher not found");
    }
    if (
      (args.expectedEmail && normalizeTeacherEmail(teacher.email) !== normalizeTeacherEmail(args.expectedEmail)) ||
      (args.expectedAuthId && teacher.authId !== args.expectedAuthId)
    ) {
      throw new ConvexError("Teacher identity changed before promotion. Please retry.");
    }
    const now = Date.now();
    if (
      teacher.credentialOperationLock &&
      teacher.credentialOperationLock.expiresAt > now
    ) {
      throw new ConvexError("Another credential update is already in progress for this teacher");
    }
    const person = teacher.personId ? await ctx.db.get(teacher.personId) : null;
    if (person?.credentialResetLock && person.credentialResetLock.expiresAt > now) {
      throw new ConvexError("Another credential update is already in progress for this teacher");
    }
    const sharedIdentity = await isExternallyOwnedOrSharedTeacher(ctx, teacher);
    const lockExpiresAt = now + 60_000;
    await ctx.db.patch(teacher._id, {
      credentialOperationLock: {
        operationId: args.operationId,
        kind: "password_reset",
        expiresAt: lockExpiresAt,
      },
      updatedAt: now,
    });
    if (person) {
      await ctx.db.patch(person._id, {
        credentialResetLock: { operationId: args.operationId, expiresAt: lockExpiresAt },
        updatedAt: now,
      });
    }
    return {
      authId: teacher.authId,
      email: teacher.email,
      sharedIdentity,
      personId: teacher.personId ?? null,
      lockExpiresAt,
    };
  },
});

export const beginTeacherPasswordResetInternal = internalMutation({
  args: { schoolId: v.optional(v.id("schools")), teacherId: v.id("users"), operationId: v.string() },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "staff.password.reset" });
    if (args.schoolId) await requireCapability(ctx, actor.schoolId, "staff.password.reset");
    else await assertAdminForSchool(ctx, actor.userId, actor.schoolId, actor.role);
    const teacher = await ctx.db.get(args.teacherId);
    if (!teacher || teacher.schoolId !== actor.schoolId || teacher.role !== "teacher" || teacher.isArchived) {
      throw new ConvexError("Teacher not found");
    }
    if (
      !teacher.personId &&
      !teacher.authTokenIdentifier &&
      isUnboundPlaceholderAuthId(teacher.authId)
    ) {
      throw new ConvexError(
        "This teacher has not accepted their invitation yet. Resend or copy their invite link instead.",
      );
    }
    if (await isExternallyOwnedOrSharedTeacher(ctx, teacher)) {
      throw new ConvexError(
        "This login is self-managed or shared across schools. The teacher must reset their password directly.",
      );
    }
    const now = Date.now();
    if (
      teacher.credentialOperationLock &&
      teacher.credentialOperationLock.expiresAt > now
    ) {
      throw new ConvexError("Another credential update is already in progress for this teacher");
    }
    const person = teacher.personId ? await ctx.db.get(teacher.personId) : null;
    if (person?.credentialResetLock && person.credentialResetLock.expiresAt > now) {
      throw new ConvexError("Another password reset is already in progress for this teacher");
    }
    const lockExpiresAt = now + 60_000;
    await ctx.db.patch(teacher._id, {
      credentialOperationLock: {
        operationId: args.operationId,
        kind: "password_reset",
        expiresAt: lockExpiresAt,
      },
      updatedAt: now,
    });
    if (person) {
      await ctx.db.patch(person._id, {
        credentialResetLock: { operationId: args.operationId, expiresAt: lockExpiresAt },
        updatedAt: now,
      });
    }
    return { authId: teacher.authId, personId: teacher.personId ?? null, lockExpiresAt };
  },
});

export const releaseTeacherPasswordResetLockInternal = internalMutation({
  args: {
    teacherId: v.optional(v.id("users")),
    personId: v.optional(v.id("persons")),
    operationId: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.teacherId) {
      const teacher = await ctx.db.get(args.teacherId);
      if (teacher?.credentialOperationLock?.operationId === args.operationId) {
        await ctx.db.patch(teacher._id, {
          credentialOperationLock: undefined,
          updatedAt: now,
        });
      }
    }
    if (args.personId) {
      const person = await ctx.db.get(args.personId);
      if (person?.credentialResetLock?.operationId === args.operationId) {
        await ctx.db.patch(person._id, { credentialResetLock: undefined, updatedAt: now });
      }
    }
    return null;
  },
});

export const recordTeacherPasswordResetInternal = internalMutation({
  args: { schoolId: v.optional(v.id("schools")), teacherId: v.id("users"), operationId: v.string(), expectedAuthId: v.string() },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "staff.password.reset" });
    if (args.schoolId) await requireCapability(ctx, actor.schoolId, "staff.password.reset");
    else await assertAdminForSchool(ctx, actor.userId, actor.schoolId, actor.role);
    const teacher = await ctx.db.get(args.teacherId);
    if (!teacher || teacher.schoolId !== actor.schoolId || teacher.role !== "teacher" || teacher.isArchived || teacher.authId !== args.expectedAuthId) throw new ConvexError("Teacher changed during reset");
    const now = Date.now();
    await ctx.db.patch(teacher._id, {
      lastCredentialOperation: { operationId: args.operationId, kind: "reset", committedAt: now },
      ...(teacher.credentialOperationLock?.operationId === args.operationId
        ? { credentialOperationLock: undefined }
        : {}),
    });
    if (teacher.personId) {
      const person = await ctx.db.get(teacher.personId);
      if (person?.credentialResetLock?.operationId === args.operationId) {
        await ctx.db.patch(person._id, { credentialResetLock: undefined, updatedAt: now });
      }
    }
    return null;
  },
});

export const resetTeacherPassword = action({
  args: {
    schoolId: v.optional(v.id("schools")),
    teacherId: v.id("users"),
    temporaryPassword: v.string(),
  },
  returns: v.object({
    teacherId: v.id("users"),
    temporaryPassword: v.string(),
  }),
  handler: async (ctx, args) => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, { schoolId: args.schoolId, capability: "staff.password.reset" });
    if (!viewer) {
      throw new ConvexError("Unauthorized");
    }
    if (!args.schoolId && viewer.isSchoolAdmin !== true) {
      throw new ConvexError("Admin access required");
    }

    const auth = createAuth(ctx);
    const authContext = await auth.$context;
    const minPasswordLength = authContext.password.config.minPasswordLength;
    if (args.temporaryPassword.length < minPasswordLength) {
      throw new ConvexError("Password is too short");
    }

    const maxPasswordLength = authContext.password.config.maxPasswordLength;
    if (args.temporaryPassword.length > maxPasswordLength) {
      throw new ConvexError("Password is too long");
    }

    // Hash before acquiring the short credential lock so membership claims cannot race password hashing.
    const hashedPassword = await authContext.password.hash(args.temporaryPassword);
    const operationId = crypto.randomUUID();
    const lock = await ctx.runMutation(
      internal.functions.academic.academicSetup.beginTeacherPasswordResetInternal,
      { schoolId: args.schoolId, teacherId: args.teacherId, operationId },
    );

    try {
      if (Date.now() >= lock.lockExpiresAt) {
        throw new ConvexError("Password reset lock expired before writing. Please retry.");
      }
      await authContext.internalAdapter.updatePassword(lock.authId, hashedPassword);
      await authContext.internalAdapter.deleteSessions(lock.authId);
    } catch (error) {
      await ctx
        .runMutation(
          internal.functions.academic.academicSetup.releaseTeacherPasswordResetLockInternal,
          {
            teacherId: args.teacherId,
            ...(lock.personId ? { personId: lock.personId } : {}),
            operationId,
          },
        )
        .catch(() => null);
      throw error;
    }

    // The password has committed; separate notice bookkeeping must not hide the handoff.
    await ctx.runMutation(internal.functions.academic.academicSetup.recordTeacherPasswordResetInternal, { schoolId: args.schoolId, teacherId: args.teacherId, operationId, expectedAuthId: lock.authId })
      .then(() => ctx.runMutation(internal.functions.academic.accountNotices.enqueueAccountNoticeInternal, { schoolId: args.schoolId, userId: args.teacherId, operationId }))
      .catch(async () => {
        await ctx
          .runMutation(
            internal.functions.academic.academicSetup.releaseTeacherPasswordResetLockInternal,
            {
              teacherId: args.teacherId,
              ...(lock.personId ? { personId: lock.personId } : {}),
              operationId,
            },
          )
          .catch(() => null);
      });

    return {
      teacherId: args.teacherId,
      temporaryPassword: args.temporaryPassword,
    };
  },
});

export const archiveTeacher = mutation({
  args: {
    teacherId: v.id("users"),
    schoolId: v.optional(v.id("schools")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: "staff.account.suspend",
      });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.account.suspend");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== schoolId ||
      teacher.role !== "teacher"
    ) {
      throw new ConvexError("Teacher not found");
    }

    if (teacher.isArchived) {
      throw new ConvexError("Teacher is already archived");
    }

    await assertTeacherCanBeArchived(ctx, {
      schoolId,
      teacherId: args.teacherId,
    });

    const canonical = await getCanonicalTeacherLink(ctx, teacher);
    const updatedAt = Date.now();
    await revokePendingInvitationsForTargetUser(ctx, {
      schoolId,
      targetUserId: teacher._id,
      revokedByUserId: userId,
      reason: "Teacher access was removed before invitation acceptance",
    });
    // S7: Cancel all pending outgoing branch transfers directly indexed by source user.
    const pendingTransfers = await ctx.db
      .query("staffBranchTransfers")
      .withIndex("by_source_user_and_status", (q) =>
        q.eq("sourceUserId", teacher._id).eq("status", "pending_acceptance"),
      )
      .take(100);
    for (const transfer of pendingTransfers) {
      await ctx.db.patch(transfer._id, {
        status: "cancelled",
        cancelledByUserId: userId,
        reason: "Source teacher was archived or offboarded from teaching role",
        updatedAt,
      });
    }
    const hasFamilyLinks = await hasActiveFamilyLinksInSchool(
      ctx,
      schoolId,
      teacher._id,
    );

    if (hasFamilyLinks) {
      // Teacher is also a parent in this school: revoke staff access while preserving Family Portal access.
      if (canonical) {
        await clearMembershipPermissionRows(ctx, canonical.membership._id);
        await ctx.db.patch(canonical.membership._id, {
          displayTitle: undefined,
          updatedAt,
        });
      }
      await ctx.db.patch(args.teacherId, {
        role: "parent",
        isSchoolAdmin: false,
        updatedAt,
      });
      const [actorContext, actorUser] = await Promise.all([
        resolveActiveMembership(ctx, schoolId),
        ctx.db.get(userId),
      ]);
      await recordAuditEventHelper(ctx, {
        schoolId,
        actorKind: "user",
        actorPersonId: actorContext.personId,
        actorMembershipId: actorContext.membershipId,
        actorEmailSnapshot: actorUser?.email ?? "school-admin",
        module: "staff",
        action: "staff.offboarded_to_parent",
        targetType: "users",
        targetId: teacher._id,
        outcome: "success",
        safeSummary: `Removed teacher role for ${teacher._id} while preserving linked family portal access in school ${schoolId}`,
        retentionClass: "permanent_statutory",
        alertTier: "tier2_warn",
      });
      return null;
    }

    await ctx.db.patch(args.teacherId, {
      isArchived: true,
      archivedAt: updatedAt,
      archivedBy: userId,
      updatedAt,
    });
    await recordStaffServiceEvent(ctx, teacher, { type: "archive", reason: "Account archived", actorUserId: userId });
    if (canonical && teacher.employmentStatus !== "departed" && canonical.membership.status === "active") {
      const membershipRevision = Math.max(updatedAt, canonical.membership.updatedAt + 1);
      // S15: Clear isDefaultBranch on the archived membership and promote another active membership if needed.
      const wasDefault = canonical.membership.isDefaultBranch;
      await ctx.db.patch(canonical.membership._id, {
        status: "archived",
        isDefaultBranch: false,
        updatedAt: membershipRevision,
      });
      const remainingActive = await ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_status", (q) =>
          q.eq("personId", canonical.person._id).eq("status", "active"),
        )
        .take(101);
      let personRevision: number | undefined;
      if (remainingActive.length === 0) {
        if (canonical.person.status === "active") personRevision = Math.max(updatedAt, canonical.person.updatedAt + 1);
        if (personRevision !== undefined) {
          await ctx.db.patch(canonical.person._id, { status: "archived", updatedAt: personRevision });
        }
        await revokeArchivedStaffSessions(ctx, teacher, canonical.person);
      } else {
        const usableRemaining: typeof remainingActive = [];
        let hasActiveSchoolMembership = false;
        for (const membership of remainingActive) {
          if (await isUsableActiveMembership(ctx, membership)) {
            usableRemaining.push(membership);
            if (!hasActiveSchoolMembership && await isUsableActiveMembership(ctx, membership, { requireActiveSchool: true })) {
              hasActiveSchoolMembership = true;
            }
          }
        }
        if (wasDefault && usableRemaining.length > 0 && !usableRemaining.some((m) => m.isDefaultBranch)) {
          // S18: Prefer promoting a usable membership whose school is active (including schools with omitted default-active status).
          let nextDefault = usableRemaining[0];
          for (const candidate of usableRemaining) {
            const candidateSchool = await ctx.db.get(candidate.schoolId);
            if (candidateSchool && (candidateSchool.status ?? "active") === "active") {
              nextDefault = candidate;
              break;
            }
          }
          await ctx.db.patch(nextDefault._id, {
            isDefaultBranch: true,
            updatedAt,
          });
          await ctx.db.patch(canonical.person._id, {
            primarySchoolId: nextDefault.schoolId,
            updatedAt,
          });
        }
        if (!hasActiveSchoolMembership) {
          await revokeArchivedStaffSessions(ctx, teacher);
        }
      }
      await ctx.db.patch(teacher._id, { staffArchiveAccess: {
        membershipId: canonical.membership._id, membershipRevision, personRevision,
      } });
    } else {
      await revokeArchivedStaffSessions(ctx, teacher);
    }

    return null;
  },
});

export const getTeacherLifecycleDetails = query({
  args: {
    teacherId: v.id("users"),
    schoolId: v.optional(v.id("schools")),
  },
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(
      ctx,
      {
        schoolId: args.schoolId,
        capability: ["staff.list.view", "staff.profiles.edit", "staff.account.suspend"],
      },
    );
    if (args.schoolId) await requireCapability(ctx, schoolId, ["staff.list.view", "staff.profiles.edit", "staff.account.suspend"]);
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== schoolId ||
      teacher.role !== "teacher" ||
      teacher.isArchived
    ) {
      throw new ConvexError("Teacher not found");
    }

    const [hasFamilyLinks, sharedIdentity, invites] = await Promise.all([
      hasActiveFamilyLinksInSchool(ctx, schoolId, teacher._id),
      isExternallyOwnedOrSharedTeacher(ctx, teacher),
      ctx.db
        .query("schoolInvitations")
        .withIndex("by_school_and_target_user", (q) =>
          q.eq("schoolId", schoolId).eq("targetUserId", teacher._id),
        )
        .order("desc")
        .take(1),
    ]);

    const latestInvite = invites[0] ?? null;
    // S17: Match reissueTeacherInvitation exactly so legacy authId teachers are not treated as unbound.
    const isUnboundLogin =
      !teacher.personId &&
      !teacher.authTokenIdentifier &&
      isUnboundPlaceholderAuthId(teacher.authId);

    return {
      teacherId: teacher._id,
      hasActiveFamilyLinks: hasFamilyLinks,
      sharedIdentity,
      isUnboundLogin,
      isPendingInvitation: Boolean(
        isUnboundLogin && latestInvite?.status === "pending",
      ),
      latestInvitation: latestInvite
        ? {
            invitationId: latestInvite._id,
            status: latestInvite.status,
            expiresAt: latestInvite.expiresAt,
            deliveryState: latestInvite.deliveryState,
          }
        : null,
    };
  },
});

export const listPromotableParents = query({
  args: { schoolId: v.optional(v.id("schools")) },
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(
      ctx,
      {
        schoolId: args.schoolId,
        capability: "staff.onboard",
      },
    );
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.onboard");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const users = await ctx.db
      .query("users")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .take(500);

    return users
      .filter((u) => !u.isArchived && u.role === "parent")
      .map((u) => ({
        userId: u._id,
        name: getReadableUserName(u).displayName,
        email: u.email,
        hasActiveLogin: Boolean(u.personId && u.authTokenIdentifier),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const promoteParentToTeacher = mutation({
  args: {
    parentUserId: v.id("users"),
    schoolId: v.optional(v.id("schools")),
  },
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(
      ctx,
      {
        schoolId: args.schoolId,
        capability: "staff.onboard",
      },
    );
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.onboard");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const parent = await ctx.db.get(args.parentUserId);
    if (
      !parent ||
      parent.schoolId !== schoolId ||
      parent.isArchived ||
      parent.role !== "parent"
    ) {
      throw new ConvexError("Active parent record not found in this school");
    }

    const now = Date.now();
    // S5: Revoke any pending parent-only invitations before switching the record to teacher.
    await revokePendingInvitationsForTargetUser(ctx, {
      schoolId,
      targetUserId: parent._id,
      revokedByUserId: userId,
      reason: "Parent record was promoted to teacher before invitation acceptance",
    });
    await ctx.db.patch(parent._id, {
      role: "teacher",
      updatedAt: now,
    });

    let alreadyHasLogin = false;
    let inviteUrl: string | null = null;
    let invitePath: string | null = null;
    let invitationId: Id<"schoolInvitations"> | null = null;
    let deliveryState: string | null = null;
    let expiresAt: number | null = null;

    if (parent.personId && parent.authTokenIdentifier) {
      const memberships = await ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_school", (q) =>
          q.eq("personId", parent.personId!).eq("schoolId", schoolId),
        )
        .take(2);
      if (memberships.length === 1 && memberships[0].status === "active") {
        alreadyHasLogin = true;
        await ctx.db.patch(memberships[0]._id, {
          displayTitle: memberships[0].displayTitle ?? "Teacher",
          updatedAt: now,
        });
      }
    }

    if (!alreadyHasLogin) {
      const normalizedEmail = normalizeTeacherEmail(parent.email);
      if (normalizedEmail && !normalizedEmail.endsWith(".local")) {
        const created = await createInvitationRecord(ctx, {
          schoolId,
          targetUserId: parent._id,
          intendedRole: "teacher",
          normalizedEmail,
          createdByUserId: userId,
        });
        invitationId = created.invitationId;
        inviteUrl = created.inviteUrl;
        invitePath = created.invitePath;
        deliveryState = created.deliveryState;
        expiresAt = created.expiresAt;
      }
    }

    const [actorContext, actorUser] = await Promise.all([
      resolveActiveMembership(ctx, schoolId),
      ctx.db.get(userId),
    ]);
    await recordAuditEventHelper(ctx, {
      schoolId,
      actorKind: "user",
      actorPersonId: actorContext.personId,
      actorMembershipId: actorContext.membershipId,
      actorEmailSnapshot: actorUser?.email ?? "school-admin",
      module: "staff",
      action: "staff.promoted_from_parent",
      targetType: "users",
      targetId: parent._id,
      outcome: "success",
      safeSummary: `Granted teacher role to existing parent ${parent._id} in school ${schoolId} (family portal access preserved)`,
      retentionClass: "permanent_statutory",
      alertTier: "tier1_critical",
    });

    return {
      teacherId: parent._id,
      email: parent.email,
      alreadyHasLogin,
      invitationId,
      invitePath,
      inviteUrl,
      expiresAt,
      deliveryState,
    };
  },
});

export const restoreTeacher = mutation({
  args: { schoolId: v.optional(v.id("schools")), teacherId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "staff.account.suspend" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.account.suspend");

    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== schoolId ||
      teacher.role !== "teacher"
    ) {
      throw new ConvexError("Teacher not found");
    }

    if (!teacher.isArchived) {
      throw new ConvexError("Teacher is not archived");
    }

    const duplicateTeachers = await findTeacherByEmailRecords(
      ctx,
      schoolId,
      teacher.email
    );
    const activeDuplicate = duplicateTeachers.find(
      (candidate: any) =>
        !candidate.isArchived && candidate._id !== args.teacherId
    );
    if (activeDuplicate) {
      throw new ConvexError(
        "Restore blocked because an active teacher already uses this email."
      );
    }

    const canonical = await getCanonicalTeacherLink(ctx, teacher);
    const updatedAt = Date.now();
    await ctx.db.patch(args.teacherId, {
      isArchived: false,
      archivedAt: undefined,
      archivedBy: undefined,
      updatedAt,
    });
    await recordStaffServiceEvent(ctx, teacher, { type: "restore", reason: "Account restored; service status unchanged", actorUserId: userId });
    const owned = teacher.staffArchiveAccess;
    if (canonical && teacher.employmentStatus !== "departed" && owned &&
        owned.membershipId === canonical.membership._id && canonical.membership.status === "archived" &&
        canonical.membership.updatedAt === owned.membershipRevision) {
      // S15: Never create two active default branches when restoring an archived membership.
      const activeMemberships = await ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_status", (q) =>
          q.eq("personId", canonical.person._id).eq("status", "active"),
        )
        .take(101);
      const hasOtherDefault = activeMemberships.some(
        (m) => m._id !== canonical.membership._id && m.isDefaultBranch,
      );
      const shouldBeDefault = !hasOtherDefault;
      await ctx.db.patch(canonical.membership._id, {
        status: "active",
        isDefaultBranch: shouldBeDefault,
        updatedAt: Math.max(updatedAt, canonical.membership.updatedAt + 1),
      });
      const restorePerson = canonical.person.status === "archived" && owned.personRevision === canonical.person.updatedAt;
      if (restorePerson || (canonical.person.status === "active" && shouldBeDefault)) {
        await ctx.db.patch(canonical.person._id, {
          status: "active",
          ...(shouldBeDefault ? { primarySchoolId: schoolId } : {}),
          updatedAt: Math.max(updatedAt, canonical.person.updatedAt + 1),
        });
      }
    }
    await ctx.db.patch(teacher._id, { staffArchiveAccess: undefined });

    return null;
  },
});

// ==================== SESSION MANAGEMENT ====================

export const createSession = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    isActive: v.boolean(),
    autoGenerateTerms: v.optional(v.boolean()),
    draftId: v.optional(v.id("formDrafts")),
    expectedDraftRevision: v.optional(v.number()),
  },
  returns: v.id("academicSessions"),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    if (args.endDate <= args.startDate) {
      throw new ConvexError("End date must be after start date");
    }

    const now = Date.now();

    // If setting as active, deactivate other sessions
    if (args.isActive) {
      const activeSessions = await ctx.db
        .query("academicSessions")
        .withIndex("by_school_active", (q) =>
          q.eq("schoolId", schoolId).eq("isActive", true)
        )
        .collect();

      for (const session of activeSessions) {
        await ctx.db.patch(session._id, {
          isActive: false,
          updatedAt: now,
        });
      }
    }

    const sessionId = await ctx.db.insert("academicSessions", {
      schoolId,
      name: normalizeHumanName(args.name),
      startDate: args.startDate,
      endDate: args.endDate,
      isActive: args.isActive,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    });

    await seedSessionScoringPolicyFromPriorSession(ctx, {
      schoolId,
      sessionId,
      startDate: args.startDate,
      userId,
    });

    if (args.autoGenerateTerms) {
      const calendar = await resolveDomainSetting(
        ctx,
        schoolId,
        "calendar_template",
      );
      const dynamicTerms =
        calendar.mode === "legacy" || !calendar.value
          ? calculateDynamicTermSchedule(args.startDate, args.endDate)
          : calendar.value.terms.map((term, index) => ({
              name: term.name,
              startDate: args.startDate + term.startOffsetDays * 86_400_000,
              endDate: args.startDate + term.endOffsetDays * 86_400_000,
              isActive: index === 0,
              resultCalculationMode: term.resultCalculationMode,
            }));
      if (calendar.mode === "legacy") {
        dynamicTerms[2].endDate = Math.min(dynamicTerms[2].endDate, args.endDate);
      }
      if (
        dynamicTerms.some(
          (term) =>
            term.startDate < args.startDate ||
            term.endDate > args.endDate ||
            term.endDate < term.startDate,
        )
      ) {
        throw new ConvexError(
          calendar.mode === "legacy"
            ? "The generated term dates fall outside the session start and end boundaries."
            : "The selected calendar template does not fit this branch session date range",
        );
      }

      // If session is active, deactivate existing active terms in the school
      if (args.isActive) {
        const activeTerms = await ctx.db
          .query("academicTerms")
          .withIndex("by_school_active", (q) =>
            q.eq("schoolId", schoolId).eq("isActive", true)
          )
          .collect();

        for (const term of activeTerms) {
          await ctx.db.patch(term._id, {
            isActive: false,
            updatedAt: now,
          });
        }
      }

      for (let i = 0; i < dynamicTerms.length; i++) {
        const term = dynamicTerms[i];
        await ctx.db.insert("academicTerms", {
          schoolId,
          sessionId,
          name: normalizeHumanName(term.name),
          startDate: term.startDate,
          endDate: term.endDate,
          isActive: args.isActive ? term.isActive : false,
          reportCardCalculationMode: term.resultCalculationMode,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    if ((args.draftId === undefined) !== (args.expectedDraftRevision === undefined)) {
      throw new ConvexError("Draft identity and revision must be supplied together");
    }
    if (args.draftId !== undefined && args.expectedDraftRevision !== undefined) {
      await finishFormDraft(ctx, {
        schoolId,
        draftId: args.draftId,
        expectedRevision: args.expectedDraftRevision,
        expectedFormKey: "academic_setup",
      }, "committed");
    }

    return sessionId;
  },
});

export const listSessions = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(
    v.object({
      _id: v.id("academicSessions"),
      name: v.string(),
      startDate: v.number(),
      endDate: v.number(),
      isActive: v.boolean(),
      createdAt: v.number(),
      updatedAt: v.optional(v.number()),
    })
  ),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: ACADEMIC_CONTEXT_CAPABILITIES });
    if (args.schoolId) await requireCapability(ctx, schoolId, ACADEMIC_CONTEXT_CAPABILITIES);
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const sessions = await ctx.db
      .query("academicSessions")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect();

    return sessions
      .filter((session) => !session.isArchived)
      .sort((a, b) => b.startDate - a.startDate)
      .map((s) => ({
        _id: s._id,
        name: normalizeHumanName(s.name),
        startDate: s.startDate,
        endDate: s.endDate,
        isActive: s.isActive,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      }));
  },
});

export const getSessionActivationWarnings = query({
  args: {},
  returns: v.object({
    activeSessionId: v.union(v.id("academicSessions"), v.null()),
    activeSessionName: v.union(v.string(), v.null()),
    hasStudentSubjectSelections: v.boolean(),
    hasAssessmentRecords: v.boolean(),
    warningMessage: v.union(v.string(), v.null()),
  }),
  handler: async (ctx) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { capability: "academic.classes.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);

    const activeSession = await ctx.db
      .query("academicSessions")
      .withIndex("by_school_active", (q) =>
        q.eq("schoolId", schoolId).eq("isActive", true)
      )
      .unique();

    if (!activeSession) {
      return {
        activeSessionId: null,
        activeSessionName: null,
        hasStudentSubjectSelections: false,
        hasAssessmentRecords: false,
        warningMessage: null,
      };
    }

    await assertSessionScoringAvailable(ctx, schoolId, activeSession._id);
    const [selectionRecord, assessmentRecord] = await Promise.all([
      ctx.db
        .query("studentSubjectSelections")
        .withIndex("by_session", (q) => q.eq("sessionId", activeSession._id))
        .first(),
      ctx.db
        .query("assessmentRecords")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .filter((q) => q.eq(q.field("sessionId"), activeSession._id))
        .first(),
    ]);

    const hasStudentSubjectSelections = Boolean(selectionRecord);
    const hasAssessmentRecords = Boolean(assessmentRecord);

    return {
      activeSessionId: activeSession._id,
      activeSessionName: normalizeHumanName(activeSession.name),
      hasStudentSubjectSelections,
      hasAssessmentRecords,
      warningMessage:
        hasStudentSubjectSelections || hasAssessmentRecords
          ? `Changing the active session will keep ${normalizeHumanName(
              activeSession.name
            )} as history, but it already has live enrollment or assessment data.`
          : null,
    };
  },
});

export const updateSession = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    sessionId: v.id("academicSessions"),
    name: v.optional(v.string()),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const session = await ctx.db.get(args.sessionId);
    assertBranchDoc(session, schoolId, { excludeArchived: true });

    const nextStartDate = args.startDate ?? session.startDate;
    const nextEndDate = args.endDate ?? session.endDate;
    if (nextEndDate <= nextStartDate) {
      throw new ConvexError("End date must be after start date");
    }

    if (args.isActive === false && session.isActive) {
      throw new ConvexError(
        "An active session cannot be turned off directly. Activate another session instead."
      );
    }

    const updates: Record<string, unknown> = {};
    if (args.name !== undefined) updates.name = normalizeHumanName(args.name);
    if (args.startDate !== undefined) updates.startDate = args.startDate;
    if (args.endDate !== undefined) updates.endDate = args.endDate;
    if (args.isActive !== undefined) updates.isActive = args.isActive;
    updates.updatedAt = Date.now();

    // If activating, deactivate others
    if (args.isActive === true) {
      const activeSessions = await ctx.db
        .query("academicSessions")
        .withIndex("by_school_active", (q) =>
          q.eq("schoolId", schoolId).eq("isActive", true)
        )
        .collect();

      for (const s of activeSessions) {
        if (s._id !== args.sessionId) {
          await ctx.db.patch(s._id, { isActive: false, updatedAt: Date.now() });
        }
      }
    }

    await ctx.db.patch(args.sessionId, updates);
    return null;
  },
});

export const updateSessionDates = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    sessionId: v.id("academicSessions"),
    name: v.optional(v.string()),
    startDate: v.number(),
    endDate: v.number(),
    expectedUpdatedAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const session = await ctx.db.get(args.sessionId);
    if (!session || session.schoolId !== schoolId || session.isArchived) {
      throw new ConvexError("Academic session not found");
    }

    if (
      args.expectedUpdatedAt !== undefined &&
      session.updatedAt !== args.expectedUpdatedAt
    ) {
      throw new ConvexError(
        "This session changed after you opened it. Refresh and review the latest dates before saving."
      );
    }

    if (args.endDate <= args.startDate) {
      throw new ConvexError("Session end date must be after its start date");
    }

    const newSessionStartStr = toCalendarDayString(args.startDate);
    const newSessionEndStr = toCalendarDayString(args.endDate);

    // Verify existing terms stay within the updated session range
    const terms = await ctx.db
      .query("academicTerms")
      .withIndex("by_session", (q) => q.eq("sessionId", session._id))
      .collect();

    const termsToPatch: Array<{ termId: Id<"academicTerms">; updates: Record<string, unknown> }> = [];

    for (const term of terms) {
      const termUpdates: Record<string, unknown> = {};
      let effectiveTermStart = term.startDate;
      let effectiveTermEnd = term.endDate;

      if (effectiveTermStart < args.startDate) {
        if (args.startDate >= term.endDate) {
          throw new ConvexError(
            `Session start date cannot be set after ${normalizeHumanName(term.name)} end date.`
          );
        }
        effectiveTermStart = args.startDate;
        termUpdates.startDate = args.startDate;
        termUpdates.updatedAt = Date.now();
      }

      if (effectiveTermEnd > args.endDate) {
        if (effectiveTermStart >= args.endDate) {
          throw new ConvexError(
            `Session end date cannot be set before ${normalizeHumanName(term.name)} start date.`
          );
        }
        termUpdates.endDate = args.endDate;
        termUpdates.updatedAt = Date.now();
      }

      if (Object.keys(termUpdates).length > 0) {
        termsToPatch.push({ termId: term._id, updates: termUpdates });
      }
    }

    for (const { termId, updates: termUpdates } of termsToPatch) {
      await ctx.db.patch(termId, termUpdates);
    }

    const now = Date.now();
    const updates: Record<string, unknown> = {
      startDate: args.startDate,
      endDate: args.endDate,
      updatedAt: now,
    };
    if (args.name !== undefined && args.name.trim().length > 0) {
      updates.name = normalizeHumanName(args.name);
    }

    await ctx.db.patch(args.sessionId, updates);

    await ctx.db.insert("academicTimelineAuditEvents", {
      schoolId,
      eventType: "session_dates_updated",
      entityType: "session",
      entityId: String(session._id),
      entityName: normalizeHumanName(args.name ?? session.name),
      before: JSON.stringify({
        name: session.name,
        startDate: session.startDate,
        endDate: session.endDate,
      }),
      after: JSON.stringify({
        name: args.name ?? session.name,
        startDate: args.startDate,
        endDate: args.endDate,
      }),
      actorUserId: userId,
      actorLabel: "Authenticated administrator",
      createdAt: now,
    });

    return null;
  },
});

export const archiveSession = mutation({
  args: { schoolId: v.optional(v.id("schools")), sessionId: v.id("academicSessions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const session = await ctx.db.get(args.sessionId);
    assertBranchDoc(session, schoolId);

    if (session.isArchived) {
      throw new ConvexError("Session is already archived");
    }

    if (session.isActive) {
      throw new ConvexError("Active sessions cannot be archived");
    }

    await assertSessionScoringAvailable(ctx, schoolId, args.sessionId);

    const terms = await ctx.db
      .query("academicTerms")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();

    for (const term of terms) {
      if (term.schoolId !== schoolId || !term.isActive) {
        continue;
      }

      await ctx.db.patch(term._id, {
        isActive: false,
        updatedAt: Date.now(),
      });
    }

    await ctx.db.patch(args.sessionId, {
      isArchived: true,
      archivedAt: Date.now(),
      archivedBy: userId,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const restoreSession = mutation({
  args: { schoolId: v.optional(v.id("schools")), sessionId: v.id("academicSessions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");

    const session = await ctx.db.get(args.sessionId);
    assertBranchDoc(session, schoolId);

    if (!session.isArchived) {
      throw new ConvexError("Session is not archived");
    }

    if (session.isActive) {
      const activeSessions = await ctx.db
        .query("academicSessions")
        .withIndex("by_school_active", (q) =>
          q.eq("schoolId", schoolId).eq("isActive", true)
        )
        .collect();

      for (const activeSession of activeSessions) {
        if (activeSession._id === args.sessionId) {
          continue;
        }

        await ctx.db.patch(activeSession._id, {
          isActive: false,
          updatedAt: Date.now(),
        });
      }
    }

    await ctx.db.patch(args.sessionId, {
      isArchived: false,
      updatedAt: Date.now(),
    });

    return null;
  },
});

// ==================== TERM MANAGEMENT ====================

export const createTerm = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    sessionId: v.id("academicSessions"),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    isActive: v.boolean(),
    resultCalculationMode: v.optional(
      v.union(v.literal("standalone"), v.literal("cumulative_annual"))
    ),
  },
  returns: v.id("academicTerms"),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const session = await ctx.db.get(args.sessionId);
    assertBranchDoc(session, schoolId);

    if (args.endDate <= args.startDate) {
      throw new ConvexError("End date must be after start date");
    }

    const sessionStartStr = toCalendarDayString(session.startDate);
    const sessionEndStr = toCalendarDayString(session.endDate);
    const termStartStr = toCalendarDayString(args.startDate);
    const termEndStr = toCalendarDayString(args.endDate);

    if (termStartStr < sessionStartStr || termEndStr > sessionEndStr) {
      throw new ConvexError(
        "Term dates must stay within the academic session date range"
      );
    }

    const siblingTerms = ctx.db
      .query("academicTerms")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId));
    for await (const term of siblingTerms) {
      if (
        termStartStr <= toCalendarDayString(term.endDate) &&
        termEndStr >= toCalendarDayString(term.startDate)
      ) {
        throw new ConvexError("Term dates overlap an existing term in this session");
      }
    }

    // If setting as active, deactivate other terms in same school
    if (args.isActive) {
      const activeTerms = await ctx.db
        .query("academicTerms")
        .withIndex("by_school_active", (q) =>
          q.eq("schoolId", schoolId).eq("isActive", true)
        )
        .collect();

      for (const term of activeTerms) {
        await ctx.db.patch(term._id, {
          isActive: false,
          updatedAt: Date.now(),
        });
      }
    }

    const now = Date.now();
    return await ctx.db.insert("academicTerms", {
      schoolId,
      sessionId: args.sessionId,
      name: normalizeHumanName(args.name),
      startDate: args.startDate,
      endDate: args.endDate,
      isActive: args.isActive,
      reportCardCalculationMode: args.resultCalculationMode ?? "standalone",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateTermCalculationMode = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    termId: v.id("academicTerms"),
    resultCalculationMode: v.union(
      v.literal("standalone"),
      v.literal("cumulative_annual")
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const term = await ctx.db.get(args.termId);
    assertBranchDoc(term, schoolId);

    await ctx.db.patch(args.termId, {
      reportCardCalculationMode: args.resultCalculationMode,
      updatedAt: Date.now(),
    });

    return null;
  },
});

export const updateTermDates = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    termId: v.id("academicTerms"),
    startDate: v.number(),
    endDate: v.number(),
    expectedUpdatedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const term = await ctx.db.get(args.termId);
    if (!term || term.schoolId !== schoolId) {
      throw new ConvexError("Term not found");
    }
    if (term.updatedAt !== args.expectedUpdatedAt) {
      throw new ConvexError(
        "This term changed after you opened it. Refresh and review the latest dates before saving."
      );
    }
    if (args.endDate <= args.startDate) {
      throw new ConvexError("Term end date must be after its start date");
    }

    const session = await ctx.db.get(term.sessionId);
    if (!session || session.schoolId !== schoolId || session.isArchived) {
      throw new ConvexError("Academic session not found");
    }

    const sessionStartStr = toCalendarDayString(session.startDate);
    const sessionEndStr = toCalendarDayString(session.endDate);
    const termStartStr = toCalendarDayString(args.startDate);
    const termEndStr = toCalendarDayString(args.endDate);

    if (termStartStr < sessionStartStr || termEndStr > sessionEndStr) {
      throw new ConvexError(
        "Term dates must stay within the academic session date range"
      );
    }

    const siblingTerms = await ctx.db
      .query("academicTerms")
      .withIndex("by_session", (q) => q.eq("sessionId", term.sessionId))
      .collect();
    const overlappingTerm = siblingTerms.find(
      (candidate) =>
        candidate._id !== term._id &&
        termStartStr <= toCalendarDayString(candidate.endDate) &&
        termEndStr >= toCalendarDayString(candidate.startDate)
    );
    if (overlappingTerm) {
      throw new ConvexError(
        `These dates overlap ${normalizeHumanName(overlappingTerm.name)}`
      );
    }

    const now = Date.now();
    await ctx.db.patch(args.termId, {
      startDate: args.startDate,
      endDate: args.endDate,
      updatedAt: now,
    });
    await ctx.db.insert("academicTimelineAuditEvents", {
      schoolId,
      eventType: "term_dates_updated",
      entityType: "term",
      entityId: String(term._id),
      entityName: normalizeHumanName(term.name),
      before: JSON.stringify({
        startDate: term.startDate,
        endDate: term.endDate,
      }),
      after: JSON.stringify({
        startDate: args.startDate,
        endDate: args.endDate,
      }),
      actorUserId: userId,
      actorLabel: "Authenticated administrator",
      createdAt: now,
    });

    return null;
  },
});

export const activateTerm = mutation({
  args: { schoolId: v.optional(v.id("schools")), termId: v.id("academicTerms") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const term = await ctx.db.get(args.termId);
    if (!term || term.schoolId !== schoolId) {
      throw new ConvexError("Term not found");
    }
    if (term.isActive) {
      return null;
    }

    const activeTerms = await ctx.db
      .query("academicTerms")
      .withIndex("by_school_active", (q) =>
        q.eq("schoolId", schoolId).eq("isActive", true)
      )
      .collect();
    const now = Date.now();
    for (const activeTerm of activeTerms) {
      if (activeTerm._id !== term._id) {
        await ctx.db.patch(activeTerm._id, {
          isActive: false,
          updatedAt: now,
        });
      }
    }
    await ctx.db.patch(term._id, { isActive: true, updatedAt: now });
    await ctx.db.insert("academicTimelineAuditEvents", {
      schoolId,
      eventType: "term_activated",
      entityType: "term",
      entityId: String(term._id),
      entityName: normalizeHumanName(term.name),
      before: JSON.stringify({
        activeTermIds: activeTerms.map((activeTerm) => String(activeTerm._id)),
      }),
      after: JSON.stringify({ activeTermId: String(term._id) }),
      actorUserId: userId,
      actorLabel: "Authenticated administrator",
      createdAt: now,
    });

    return null;
  },
});

export const listAcademicTimelineAuditEvents = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(
    v.object({
      _id: v.id("academicTimelineAuditEvents"),
      eventType: v.union(
        v.literal("session_dates_updated"),
        v.literal("term_dates_updated"),
        v.literal("term_activated"),
        v.literal("unused_timeline_deleted"),
        v.literal("production_timeline_repair")
      ),
      entityType: v.union(v.literal("session"), v.literal("term")),
      entityName: v.string(),
      before: v.string(),
      after: v.string(),
      actorUserId: v.union(v.id("users"), v.null()),
      actorName: v.string(),
      actorLabel: v.string(),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const events = await ctx.db
      .query("academicTimelineAuditEvents")
      .withIndex("by_school_and_createdAt", (q) => q.eq("schoolId", schoolId))
      .order("desc")
      .take(20);

    const actors = await Promise.all(
      events.map((event) =>
        event.actorUserId ? ctx.db.get(event.actorUserId) : Promise.resolve(null)
      )
    );

    return events.map((event, index) => ({
      _id: event._id,
      eventType: event.eventType,
      entityType: event.entityType,
      entityName: event.entityName,
      before: event.before,
      after: event.after,
      actorUserId: event.actorUserId ?? null,
      actorName: actors[index]
        ? normalizePersonName(actors[index].name)
        : event.actorLabel,
      actorLabel: event.actorLabel,
      createdAt: event.createdAt,
    }));
  },
});

export const listTermsBySession = query({
  args: { schoolId: v.optional(v.id("schools")), sessionId: v.id("academicSessions") },
  returns: v.array(
    v.object({
      _id: v.id("academicTerms"),
      name: v.string(),
      startDate: v.number(),
      endDate: v.number(),
      nextTermBegins: v.optional(v.number()),
      isActive: v.boolean(),
      reportCardCalculationMode: v.union(
        v.literal("standalone"),
        v.literal("cumulative_annual")
      ),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: ACADEMIC_CONTEXT_CAPABILITIES });
    if (args.schoolId) await requireCapability(ctx, schoolId, ACADEMIC_CONTEXT_CAPABILITIES);
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const session = await ctx.db.get(args.sessionId);
    assertBranchDoc(session, schoolId);

    const terms = await ctx.db
      .query("academicTerms")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();

    return terms
      .filter(term => term.schoolId === schoolId)
      .sort((a, b) => a.startDate - b.startDate)
      .map((t) => ({
        _id: t._id,
        name: normalizeHumanName(t.name),
        startDate: t.startDate,
        endDate: t.endDate,
        ...(t.nextTermBegins !== undefined ? { nextTermBegins: t.nextTermBegins } : {}),
        isActive: t.isActive,
        reportCardCalculationMode: t.reportCardCalculationMode ?? "standalone",
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      }));
  },
});

// ==================== SUBJECT CATALOG ====================

export const createSubject = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    name: v.string(),
    code: v.string(),
  },
  returns: v.id("subjects"),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.subjects.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.subjects.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const existingSubjects = await findSubjectsByCode(ctx, schoolId, args.code);
    const activeDuplicate = existingSubjects.find(
      (subject: any) => !subject.isArchived
    );
    const archivedDuplicate = existingSubjects.find(
      (subject: any) => subject.isArchived
    );

    if (activeDuplicate) {
      throw new ConvexError("A subject with this code already exists");
    }

    if (archivedDuplicate) {
      throw new ConvexError(archivedRecordNotice("subject"));
    }

    const now = Date.now();
    return await ctx.db.insert("subjects", {
      schoolId,
      name: normalizeHumanName(args.name),
      code: args.code,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const listSubjects = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(
    v.object({
      _id: v.id("subjects"),
      name: v.string(),
      code: v.string(),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: ACADEMIC_CONTEXT_CAPABILITIES });
    if (args.schoolId) await requireCapability(ctx, schoolId, ACADEMIC_CONTEXT_CAPABILITIES);
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect();

    return subjects
      .filter((subject) => !subject.isArchived)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        _id: s._id,
        name: normalizeHumanName(s.name),
        code: s.code,
        createdAt: s.createdAt,
      }));
  },
});

export const updateSubject = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    subjectId: v.id("subjects"),
    name: v.optional(v.string()),
    code: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.subjects.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.subjects.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const subject = await ctx.db.get(args.subjectId);
    assertBranchDoc(subject, schoolId, { excludeArchived: true });

    // Check for duplicate code if changing
    if (args.code && args.code !== subject.code) {
      const existingSubjects = await findSubjectsByCode(ctx, schoolId, args.code);
      const activeDuplicate = existingSubjects.find(
        (candidate: any) =>
          !candidate.isArchived && candidate._id !== args.subjectId
      );
      const archivedDuplicate = existingSubjects.find(
        (candidate: any) => candidate.isArchived
      );

      if (activeDuplicate) {
        throw new ConvexError("A subject with this code already exists");
      }

      if (archivedDuplicate) {
        throw new ConvexError(archivedRecordNotice("subject"));
      }
    }

    const updates: Record<string, unknown> = {};
    if (args.name !== undefined) updates.name = normalizeHumanName(args.name);
    if (args.code !== undefined) updates.code = args.code;
    updates.updatedAt = Date.now();

    await ctx.db.patch(args.subjectId, updates);
    return null;
  },
});

export const archiveSubject = mutation({
  args: { schoolId: v.optional(v.id("schools")), subjectId: v.id("subjects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.subjects.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.subjects.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const subject = await ctx.db.get(args.subjectId);
    assertBranchDoc(subject, schoolId);

    if (subject.isArchived) {
      throw new ConvexError("Subject is already archived");
    }

    await assertSubjectCanBeArchived(ctx, {
      schoolId,
      subjectId: args.subjectId,
    });

    await ctx.db.patch(args.subjectId, {
      isArchived: true,
      archivedAt: Date.now(),
      archivedBy: userId,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const restoreSubject = mutation({
  args: { schoolId: v.optional(v.id("schools")), subjectId: v.id("subjects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.subjects.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.subjects.manage");

    const subject = await ctx.db.get(args.subjectId);
    assertBranchDoc(subject, schoolId);

    if (!subject.isArchived) {
      throw new ConvexError("Subject is not archived");
    }

    const subjectDuplicates = await findSubjectsByCode(
      ctx,
      schoolId,
      subject.code
    );
    const activeDuplicate = subjectDuplicates.find(
      (candidate: any) =>
        !candidate.isArchived && candidate._id !== args.subjectId
    );

    if (activeDuplicate) {
      throw new ConvexError(
        "Restore blocked because an active subject already uses this code."
      );
    }

    await ctx.db.patch(args.subjectId, {
      isArchived: false,
      updatedAt: Date.now(),
    });

    return null;
  },
});

export const deleteSubject = archiveSubject;

// ==================== CLASS MANAGEMENT ====================

export const createClass = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    name: v.optional(v.string()),
    gradeName: v.optional(v.string()),
    classLabel: v.optional(v.string()),
    level: v.string(),
    formTeacherId: v.optional(v.union(v.id("users"), v.null())),
    sessionId: v.optional(v.id("academicSessions")),
  },
  returns: v.id("classes"),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    if (args.formTeacherId) {
      const teacher = await ctx.db.get(args.formTeacherId);
      if (!isEligibleFormTeacher(teacher, schoolId)) {
        throw new ConvexError("Invalid form teacher");
      }
    }

    const gradeName = normalizeClassGradeName(args.gradeName ?? args.name ?? "");
    if (!gradeName) {
      throw new ConvexError("Class grade name is required");
    }

    const classLabel = args.classLabel
      ? normalizeClassLabel(args.classLabel)
      : undefined;
    const level = normalizeClassLevel(args.level);
    const displayName = buildClassName({
      gradeName,
      classLabel,
      legacyName: args.name,
    });

    const now = Date.now();
    const classId = await ctx.db.insert("classes", {
      schoolId,
      name: displayName,
      level,
      gradeName,
      isArchived: false,
      ...(classLabel ? { classLabel } : {}),
      ...(args.formTeacherId ? { formTeacherId: args.formTeacherId } : {}),
      createdAt: now,
      updatedAt: now,
    });

    // Resolve target session
    let targetSessionId = args.sessionId;
    if (targetSessionId) assertBranchDoc(await ctx.db.get(targetSessionId), schoolId, { excludeArchived: true });
    if (!targetSessionId) {
      const activeSession = await getActiveSession(ctx, schoolId);
      targetSessionId = activeSession?._id;
    }

    if (args.formTeacherId && targetSessionId) {
      await ctx.db.insert("classSessionFormTeachers", {
        schoolId,
        classId,
        sessionId: targetSessionId,
        formTeacherId: args.formTeacherId,
        createdAt: now,
        updatedAt: now,
        updatedBy: userId,
      });
    }

    return classId;
  },
});

// Option-only views must not subscribe to pupil counts or staff/subject details.
export const listClassOptions = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(v.object({
    _id: v.id("classes"),
    name: v.string(),
    level: v.string(),
    gradeName: v.string(),
  })),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId, capability: ACADEMIC_CONTEXT_CAPABILITIES,
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, ACADEMIC_CONTEXT_CAPABILITIES);
    else await assertAdminForSchool(ctx, userId, schoolId, role);
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .filter((q) => q.neq(q.field("isArchived"), true))
      .take(151);
    if (classes.length > 150) throw new ConvexError("There are too many classes to display.");
    return classes.map((row) => ({
      _id: row._id,
      name: buildClassName({ gradeName: row.gradeName ?? row.name, classLabel: row.classLabel, legacyName: row.name }),
      level: normalizeClassLevel(row.level),
      gradeName: getStoredGradeName(row),
    })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  },
});

async function resolveAcademicContextAccess(
  ctx: QueryCtx,
  selectedSchoolId: Id<"schools"> | undefined,
): Promise<{ schoolId: Id<"schools">; capabilities: string[] }> {
  if (selectedSchoolId) {
    if (!(await ctx.auth.getUserIdentity())) throw new ConvexError("Unauthorized");
    const context = await resolveActiveMembership(ctx, selectedSchoolId);
    if (context.isPlatformAdmin) {
      throw new ConvexError("Forbidden: Platform governance does not authorize tenant operations");
    }
    const [capabilities, user] = await Promise.all([
      getContextCapabilities(ctx, context),
      context.userId ? ctx.db.get(context.userId) : Promise.resolve(null),
    ]);
    const hasAcademicCapability = ACADEMIC_CONTEXT_CAPABILITIES.some((candidate) =>
      capabilities.some(
        (value) => normalizeCapability(value) === normalizeCapability(candidate),
      ),
    );
    if (!hasAcademicCapability) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: `Forbidden: User does not hold any required capability (${ACADEMIC_CONTEXT_CAPABILITIES.join(", ")})`,
      });
    }
    if (!user) {
      throw new ConvexError({
        code: "RECONCILIATION_REQUIRED",
        message: "Reviewed legacy user mapping required",
      });
    }
    if (user.isArchived) throw new ConvexError("Your account has been archived");
    return { schoolId: user.schoolId, capabilities };
  }

  const { schoolId, isSchoolAdmin } = await getAuthenticatedSchoolMembership(ctx, {
    capability: ACADEMIC_CONTEXT_CAPABILITIES,
  });
  if (!isSchoolAdmin) {
    throw new ConvexError("Admin access required");
  }
  const capabilities = await getContextCapabilities(
    ctx,
    await resolveActiveMembership(ctx, schoolId),
  );
  return { schoolId, capabilities };
}

async function runWriteChunks<T>(
  items: T[],
  chunkSize: number,
  fn: (item: T) => Promise<unknown>,
): Promise<void> {
  for (let start = 0; start < items.length; start += chunkSize) {
    await Promise.all(items.slice(start, start + chunkSize).map(fn));
  }
}

export const listClasses = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    sessionId: v.optional(v.id("academicSessions")),
  },
  returns: v.array(
    v.object({
      _id: v.id("classes"),
      name: v.string(),
      level: v.string(),
      gradeName: v.string(),
      classLabel: v.optional(v.string()),
      formTeacherId: v.optional(v.id("users")),
      formTeacherName: v.optional(v.string()),
      subjectNames: v.array(v.string()),
      studentCount: v.optional(v.number()),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    const { schoolId, capabilities } = await resolveAcademicContextAccess(ctx, args.schoolId);
    const canViewStaffProjection = capabilities.some(
      (capability) =>
        capability === "staff.list.view" ||
        capability === "staff.assignments.manage"
    );
    const canViewStudentCount = capabilities.includes(
      "enrollment.intakes.manage"
    );

    const [activeSession, requestedSession] = await Promise.all([
      getActiveSession(ctx, schoolId),
      args.sessionId ? ctx.db.get(args.sessionId) : Promise.resolve(null),
    ]);

    if (args.schoolId && args.sessionId) assertBranchDoc(requestedSession, schoolId, { excludeArchived: true });
    const targetSession = args.sessionId
      ? requestedSession && requestedSession.schoolId === schoolId
        ? requestedSession
        : null
      : activeSession;
    const targetSessionId = targetSession?._id;

    const [classes, sessionAssignments, schoolSubjects, schoolOfferings] = await Promise.all([
      ctx.db
        .query("classes")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .collect(),
      targetSessionId
        ? ctx.db
            .query("classSessionFormTeachers")
            .withIndex("by_school_and_session", (q) =>
              q.eq("schoolId", schoolId).eq("sessionId", targetSessionId)
            )
            .collect()
        : Promise.resolve([]),
      ctx.db
        .query("subjects")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .collect(),
      ctx.db
        .query("classSubjects")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .collect(),
    ]);

    const activeClasses = classes
      .filter((classDoc) => !classDoc.isArchived)
      .sort((a, b) => a.name.localeCompare(b.name));

    const sessionFormTeacherByClass = new Map<string, Id<"users">>(
      sessionAssignments.map((a) => [String(a.classId), a.formTeacherId])
    );

    const subjectsById = new Map<string, Doc<"subjects">>();
    for (const subject of schoolSubjects) {
      if (subject.schoolId === schoolId && subject.name && !subject.isArchived) {
        subjectsById.set(String(subject._id), subject);
      }
    }

    const offeringsByClass = new Map<string, Doc<"classSubjects">[]>();
    for (const offering of schoolOfferings) {
      if (offering.inactive) continue;
      const key = String(offering.classId);
      const list = offeringsByClass.get(key);
      if (list) list.push(offering);
      else offeringsByClass.set(key, [offering]);
    }

    const uniqueTeacherIds = canViewStaffProjection
      ? [
          ...new Set(
            activeClasses
              .map(
                (classDoc) =>
                  sessionFormTeacherByClass.get(String(classDoc._id)) ??
                  classDoc.formTeacherId,
              )
              .filter((id): id is Id<"users"> => Boolean(id)),
          ),
        ]
      : [];

    const [studentCountsByClass, teacherDocs] = await Promise.all([
      canViewStudentCount
        ? getClassStudentCountsForSession(ctx, {
            schoolId,
            allClassIds: classes.map((classDoc) => classDoc._id),
            activeClassIds: activeClasses.map((classDoc) => classDoc._id),
            targetSession,
            activeSession,
          })
        : Promise.resolve(null),
      uniqueTeacherIds.length > 0
        ? Promise.all(uniqueTeacherIds.map((teacherId) => ctx.db.get(teacherId)))
        : Promise.resolve([]),
    ]);

    const teachersById = new Map<string, Doc<"users"> | null>(
      uniqueTeacherIds.map((teacherId, index) => [String(teacherId), teacherDocs[index]]),
    );

    const results = activeClasses.map((classDoc) => {
      const effectiveTeacherId =
        sessionFormTeacherByClass.get(String(classDoc._id)) ??
        classDoc.formTeacherId;
      const teacher =
        canViewStaffProjection && effectiveTeacherId
          ? (teachersById.get(String(effectiveTeacherId)) ?? null)
          : null;
      const offerings = offeringsByClass.get(String(classDoc._id)) ?? [];

      const subjectNames: string[] = [];
      for (const offering of offerings) {
        const subject = subjectsById.get(String(offering.subjectId));
        if (subject) {
          subjectNames.push(normalizeHumanName(subject.name));
        }
      }

      const hasActiveFormTeacher = Boolean(
        canViewStaffProjection &&
          teacher &&
          teacher.schoolId === schoolId &&
          !teacher.isArchived
      );

      return {
        _id: classDoc._id,
        name: buildClassName({
          gradeName: classDoc.gradeName ?? classDoc.name,
          classLabel: classDoc.classLabel,
          legacyName: classDoc.name,
        }),
        level: normalizeClassLevel(classDoc.level),
        gradeName: getStoredGradeName(classDoc),
        classLabel: getStoredClassLabel(classDoc),
        formTeacherId: hasActiveFormTeacher ? effectiveTeacherId : undefined,
        formTeacherName:
          hasActiveFormTeacher && teacher?.name
            ? normalizePersonName(teacher.name)
            : undefined,
        subjectNames,
        studentCount: canViewStudentCount
          ? (studentCountsByClass?.get(String(classDoc._id)) ?? 0)
          : undefined,
        createdAt: classDoc.createdAt,
      };
    });

    return results.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );
  },
});

export const backfillClassNaming = mutation({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.object({
    updatedCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect();

    let updatedCount = 0;
    for (const classDoc of classes) {
      const gradeName = getStoredGradeName(classDoc);
      const classLabel = getStoredClassLabel(classDoc);
      const name = buildClassName({
        gradeName,
        classLabel,
        legacyName: classDoc.name,
      });
      const level = normalizeClassLevel(classDoc.level);

      if (
        classDoc.gradeName !== gradeName ||
        classDoc.classLabel !== classLabel ||
        classDoc.name !== name ||
        classDoc.level !== level
      ) {
        await ctx.db.patch(classDoc._id, {
          gradeName,
          name,
          level,
          ...(classLabel ? { classLabel } : {}),
          updatedAt: Date.now(),
        });
        updatedCount += 1;
      }
    }

    return { updatedCount };
  },
});

export const updateClass = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    classId: v.id("classes"),
    name: v.optional(v.string()),
    gradeName: v.optional(v.string()),
    level: v.optional(v.string()),
    classLabel: v.optional(v.union(v.string(), v.null())),
    formTeacherId: v.optional(v.union(v.id("users"), v.null())),
    sessionId: v.optional(v.id("academicSessions")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const classDoc = await ctx.db.get(args.classId);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });

    if (args.formTeacherId) {
      const teacher = await ctx.db.get(args.formTeacherId);
      if (!isEligibleFormTeacher(teacher, schoolId)) {
        throw new ConvexError("Invalid form teacher");
      }
    }

    const updatedAt = Date.now();
    const nextGradeName = normalizeClassGradeName(
      args.gradeName ?? args.name ?? getStoredGradeName(classDoc)
    );
    if (!nextGradeName) {
      throw new ConvexError("Class grade name is required");
    }
    const nextLevel = normalizeClassLevel(args.level ?? classDoc.level);
    const nextClassLabel =
      args.classLabel === null
        ? undefined
        : args.classLabel !== undefined
          ? args.classLabel.trim()
            ? normalizeClassLabel(args.classLabel)
            : undefined
          : getStoredClassLabel(classDoc);
    const nextName = buildClassName({
      gradeName: nextGradeName,
      classLabel: nextClassLabel,
      legacyName: args.name ?? classDoc.name,
    });

    // Resolve target session
    const activeSession = await getActiveSession(ctx, schoolId);

    const targetSessionId = args.sessionId ?? activeSession?._id;
    if (args.sessionId) assertBranchDoc(await ctx.db.get(args.sessionId), schoolId, { excludeArchived: true });
    const isTargetSessionActive =
      targetSessionId && activeSession && String(targetSessionId) === String(activeSession._id);

    if (args.formTeacherId !== undefined && targetSessionId) {
      const existingAssignment = await ctx.db
        .query("classSessionFormTeachers")
        .withIndex("by_class_and_session", (q) =>
          q.eq("classId", args.classId).eq("sessionId", targetSessionId)
        )
        .unique();

      if (args.formTeacherId === null) {
        if (existingAssignment) {
          await ctx.db.delete(existingAssignment._id);
        }
      } else {
        if (existingAssignment) {
          await ctx.db.patch(existingAssignment._id, {
            formTeacherId: args.formTeacherId,
            updatedAt,
            updatedBy: userId,
          });
        } else {
          await ctx.db.insert("classSessionFormTeachers", {
            schoolId,
            classId: args.classId,
            sessionId: targetSessionId,
            formTeacherId: args.formTeacherId,
            createdAt: updatedAt,
            updatedAt,
            updatedBy: userId,
          });
        }
      }
    }

    // Synchronize classes.formTeacherId when editing without a session or targeting the active session
    const nextFormTeacherId =
      args.formTeacherId === undefined
        ? classDoc.formTeacherId
        : (isTargetSessionActive || !args.sessionId)
          ? args.formTeacherId ?? undefined
          : classDoc.formTeacherId;

    if ((args.formTeacherId === null && (isTargetSessionActive || !args.sessionId)) || args.classLabel === null) {
      const replacement = {
        schoolId: classDoc.schoolId,
        name: nextName,
        level: nextLevel,
        gradeName: nextGradeName,
        isArchived: classDoc.isArchived ?? false,
        ...(classDoc.archivedAt ? { archivedAt: classDoc.archivedAt } : {}),
        ...(classDoc.archivedBy ? { archivedBy: classDoc.archivedBy } : {}),
        ...(nextClassLabel ? { classLabel: nextClassLabel } : {}),
        ...(nextFormTeacherId ? { formTeacherId: nextFormTeacherId } : {}),
        createdAt: classDoc.createdAt,
        updatedAt,
      };
      await ctx.db.replace(args.classId, replacement);
      return null;
    }

    const updates: Record<string, unknown> = {
      name: nextName,
      level: nextLevel,
      gradeName: nextGradeName,
      updatedAt,
    };

    if (args.classLabel !== undefined) {
      updates.classLabel = nextClassLabel;
    }
    if (args.formTeacherId !== undefined && (isTargetSessionActive || !args.sessionId)) {
      updates.formTeacherId = args.formTeacherId ?? undefined;
    }

    await ctx.db.patch(args.classId, updates);
    return null;
  },
});

export const archiveClass = mutation({
  args: { schoolId: v.optional(v.id("schools")), classId: v.id("classes") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const classDoc = await ctx.db.get(args.classId);
    assertBranchDoc(classDoc, schoolId);

    if (classDoc.isArchived) {
      throw new ConvexError("Class is already archived");
    }

    await assertClassCanBeArchived(ctx, {
      schoolId,
      classId: args.classId,
      className: buildClassName({
        gradeName: classDoc.gradeName ?? classDoc.name,
        classLabel: classDoc.classLabel,
        legacyName: classDoc.name,
      }),
    });

    await ctx.db.patch(args.classId, {
      isArchived: true,
      archivedAt: Date.now(),
      archivedBy: userId,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const restoreClass = mutation({
  args: { schoolId: v.optional(v.id("schools")), classId: v.id("classes") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");

    const classDoc = await ctx.db.get(args.classId);
    assertBranchDoc(classDoc, schoolId);

    if (!classDoc.isArchived) {
      throw new ConvexError("Class is not archived");
    }

    await ctx.db.patch(args.classId, {
      isArchived: false,
      updatedAt: Date.now(),
    });

    return null;
  },
});

// ==================== CLASS SUBJECT OFFERINGS ====================

export const setClassSubjects = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    classId: v.id("classes"),
    subjectIds: v.array(v.id("subjects")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const uniqueSubjectIds = [...new Set(args.subjectIds.map(String))] as Id<"subjects">[];
    const [classDoc, subjectDocs] = await Promise.all([
      ctx.db.get(args.classId),
      Promise.all(uniqueSubjectIds.map((subjectId) => ctx.db.get(subjectId))),
    ]);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });

    const nextSubjectIds = new Set(args.subjectIds.map((subjectId) => String(subjectId)));

    // Verify all subjects belong to this school
    for (const subject of subjectDocs) {
      if (!subject || subject.schoolId !== schoolId || subject.isArchived) {
        throw new ConvexError("Cross-school access denied for subject");
      }
    }

    // Reset offerings and subject-teacher assignments for the class, then rebuild
    const [existingOfferings, existingAssignments, existingAggregations, activeSession] =
      await Promise.all([
        ctx.db
          .query("classSubjects")
          .withIndex("by_class", (q) => q.eq("classId", args.classId))
          .collect(),
        ctx.db
          .query("teacherAssignments")
          .withIndex("by_class", (q) => q.eq("classId", args.classId))
          .collect(),
        ctx.db
          .query("classSubjectAggregations")
          .withIndex("by_class", (q) => q.eq("classId", args.classId))
          .collect(),
        ctx.db
          .query("academicSessions")
          .withIndex("by_school_active", (q) =>
            q.eq("schoolId", schoolId).eq("isActive", true)
          )
          .unique(),
      ]);

    const inactiveOfferings = new Map(existingOfferings.filter(offering => offering.inactive).map(offering => [offering.subjectId, offering]));
    const removedSubjectIds = new Set(
      existingOfferings
        .filter(offering => !offering.inactive)
        .map((offering) => String(offering.subjectId))
        .filter((subjectId) => !nextSubjectIds.has(subjectId))
    );

    const activeAggregations = existingAggregations.filter((agg) => agg.isActive);
    const [activeSelections, aggregationComponents] = await Promise.all([
      removedSubjectIds.size > 0 && activeSession
        ? ctx.db
            .query("studentSubjectSelections")
            .withIndex("by_class_and_session", (q) =>
              q.eq("classId", args.classId).eq("sessionId", activeSession._id)
            )
            .collect()
        : Promise.resolve([]),
      Promise.all(
        activeAggregations.map((aggregation) =>
          ctx.db
            .query("classSubjectAggregationComponents")
            .withIndex("by_aggregation", (q) => q.eq("aggregationId", aggregation._id))
            .collect(),
        ),
      ),
    ]);

    const deleteOps: Array<() => Promise<unknown>> = [
      ...existingOfferings.filter(offering => !offering.inactive).map((offering) => () => ctx.db.delete(offering._id)),
      ...existingAssignments.filter(assignment => !inactiveOfferings.has(assignment.subjectId)).map((assignment) => () => ctx.db.delete(assignment._id)),
    ];
    for (const selection of activeSelections) {
      if (removedSubjectIds.has(String(selection.subjectId))) {
        deleteOps.push(() => ctx.db.delete(selection._id));
      }
    }

    const aggregationPatches: Array<() => Promise<unknown>> = [];
    const now = Date.now();
    for (let i = 0; i < activeAggregations.length; i += 1) {
      const aggregation = activeAggregations[i];
      const components = aggregationComponents[i];
      const aggregationStillValid =
        nextSubjectIds.has(String(aggregation.umbrellaSubjectId)) &&
        components.every((component) =>
          nextSubjectIds.has(String(component.componentSubjectId))
        );
      if (aggregationStillValid) continue;
      for (const component of components) {
        deleteOps.push(() => ctx.db.delete(component._id));
      }
      aggregationPatches.push(() =>
        ctx.db.patch(aggregation._id, {
          isActive: false,
          updatedAt: now,
          updatedBy: userId,
        }),
      );
    }

    await runWriteChunks(deleteOps, 50, (op) => op());
    if (aggregationPatches.length > 0) {
      await runWriteChunks(aggregationPatches, 50, (op) => op());
    }

    await runWriteChunks(uniqueSubjectIds, 50, (subjectId) => {
      const inactive = inactiveOfferings.get(subjectId);
      if (inactive) return ctx.db.patch(inactive._id, { inactive: undefined, updatedAt: now });
      return ctx.db.insert("classSubjects", { schoolId, classId: args.classId, subjectId, createdAt: now, updatedAt: now });
    });

    return null;
  },
});

export const getClassSubjects = query({
  args: { schoolId: v.optional(v.id("schools")), classId: v.id("classes") },
  returns: v.array(
    v.object({
      _id: v.id("classSubjects"),
      subjectId: v.id("subjects"),
      subjectName: v.string(),
      subjectCode: v.string(),
      teacherId: v.optional(v.id("users")),
      teacherName: v.optional(v.string()),
    })
  ),
  handler: async (ctx, args) => {
    const { schoolId, capabilities } = await resolveAcademicContextAccess(ctx, args.schoolId);
    const canViewStaffProjection = capabilities.some(
      (capability) =>
        capability === "staff.list.view" ||
        capability === "staff.assignments.manage"
    );

    const [classDoc, offerings] = await Promise.all([
      ctx.db.get(args.classId),
      ctx.db
        .query("classSubjects")
        .withIndex("by_class", (q) => q.eq("classId", args.classId))
        .filter(q => q.neq(q.field("inactive"), true))
        .collect(),
    ]);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });

    const uniqueSubjectIds = [...new Set(offerings.map((o) => String(o.subjectId)))] as Id<"subjects">[];
    const uniqueTeacherIds = canViewStaffProjection
      ? ([
          ...new Set(
            offerings
              .map((o) => o.teacherId)
              .filter((id): id is Id<"users"> => Boolean(id))
              .map(String),
          ),
        ] as Id<"users">[])
      : [];

    const [subjectDocs, teacherDocs] = await Promise.all([
      Promise.all(uniqueSubjectIds.map((subjectId) => ctx.db.get(subjectId))),
      Promise.all(uniqueTeacherIds.map((teacherId) => ctx.db.get(teacherId))),
    ]);

    const subjectsById = new Map<string, Doc<"subjects"> | null>(
      uniqueSubjectIds.map((id, index) => [String(id), subjectDocs[index]]),
    );
    const teachersById = new Map<string, Doc<"users"> | null>(
      uniqueTeacherIds.map((id, index) => [String(id), teacherDocs[index]]),
    );

    const results = [];
    for (const offering of offerings) {
      const subject = subjectsById.get(String(offering.subjectId));
      if (!subject || subject.schoolId !== schoolId || subject.isArchived) continue;

      let teacherName: string | undefined;
      if (canViewStaffProjection && offering.teacherId) {
        const teacher = teachersById.get(String(offering.teacherId));
        teacherName =
          teacher?.schoolId === schoolId && teacher.name && !teacher.isArchived
            ? normalizePersonName(teacher.name)
            : undefined;
      }

      results.push({
        _id: offering._id,
        subjectId: offering.subjectId,
        subjectName: normalizeHumanName(subject.name),
        subjectCode: subject.code,
        teacherId: teacherName ? offering.teacherId : undefined,
        teacherName,
      });
    }

    return results.sort((a, b) => a.subjectName.localeCompare(b.subjectName));
  },
});

export const assignTeacherToClassSubject = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
    teacherId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "staff.assignments.manage" });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.assignments.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const classDoc = await ctx.db.get(args.classId);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });

    const subject = await ctx.db.get(args.subjectId);
    assertBranchDoc(subject, schoolId, { excludeArchived: true });

    const teacher = await ctx.db.get(args.teacherId);
    if (
      !teacher ||
      teacher.schoolId !== schoolId ||
      teacher.role !== "teacher" ||
      teacher.isArchived || teacher.employmentStatus === "departed"
    ) {
      throw new ConvexError("Invalid teacher");
    }

    // Find the class-subject offering
    const offering = await ctx.db
      .query("classSubjects")
      .withIndex("by_class_and_subject", (q) =>
        q.eq("classId", args.classId).eq("subjectId", args.subjectId)
      )
      .unique();

    if (!offering || offering.schoolId !== schoolId || offering.inactive) {
      throw new ConvexError("Active class-subject offering not found");
    }

    await ctx.db.patch(offering._id, {
      teacherId: args.teacherId,
      updatedAt: Date.now(),
    });

    // Also create/update teacher assignment record
    const existingAssignments = await ctx.db
      .query("teacherAssignments")
      .withIndex("by_class", (q) => q.eq("classId", args.classId))
      .collect();

    for (const assignment of existingAssignments) {
      if (assignment.subjectId === args.subjectId) {
        await ctx.db.delete(assignment._id);
      }
    }

    const now = Date.now();
    await ctx.db.insert("teacherAssignments", {
      schoolId,
      teacherId: args.teacherId,
      classId: args.classId,
      subjectId: args.subjectId,
      createdAt: now,
      updatedAt: now,
    });

    return null;
  },
});
