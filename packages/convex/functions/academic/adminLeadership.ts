import { api, internal } from "../../_generated/api";
import { assertStaffActive, recordStaffServiceEvent, effectiveStaffDay } from "./staffServiceHistory";
import type { Id } from "../../_generated/dataModel";
import { action, mutation, query, type MutationCtx } from "../../_generated/server";
import { ConvexError, v } from "convex/values";
import { normalizeHumanName, normalizePersonName } from "@school/shared/name-format";
import { createAuth } from "../../betterAuth";
import { getReadableUserName, resolveStoredUserNameFields } from "./studentNameCompat";
import {
  getAuthenticatedSchoolMembership,
  assertAdminForSchool,
  resolveActiveMembership,
  revokeArchivedStaffSessions,
} from "./auth";
import {
  assertPermissionManagementTargetForLegacyUser,
  isMembershipPermissionManaged,
  isMembershipProprietor,
  isPermissionManaged,
  requireCapability,
} from "./rbac";
import { provisionSchoolAdminAuthUser } from "../platform/provisioningHelpers";
import {
  ensureResolvedSchoolLeadAdminRecord,
  getResolvedSchoolLeadAdminUserId,
  getSchoolAdminRows,
  getSchoolLeadAdmin,
} from "./adminLeadershipHelpers";

async function assertTargetIsNotProprietor(
  ctx: MutationCtx,
  schoolId: Id<"schools">,
  userId: Id<"users">,
) {
  const memberships = await ctx.db
    .query("branchMemberships")
    .withIndex("by_legacy_user", (q) => q.eq("legacyUserId", userId))
    .take(2);
  if (memberships.length > 1)
    throw new ConvexError("Target identity requires review");
  const membership = memberships[0];
  if (membership && membership.schoolId !== schoolId)
    throw new ConvexError("Target identity requires review");
  if (membership && (await isMembershipProprietor(ctx, membership))) {
    throw new ConvexError(
      "Forbidden: School Proprietor lifecycle requires separate recovery authority",
    );
  }
}

export const listSchoolAdmins = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.object({
    viewerUserId: v.id("users"),
    leadAdmin: v.union(
      v.null(),
      v.object({
        _id: v.id("users"),
        name: v.string(),
        email: v.string(),
      })
    ),
    admins: v.array(
      v.object({
        _id: v.id("users"),
        name: v.string(),
        email: v.string(),
        isArchived: v.boolean(),
        employmentStatus: v.union(v.literal("active"), v.literal("departed")),
        serviceRevision: v.number(),
        isLeadAdmin: v.boolean(),
        managerUserId: v.union(v.id("users"), v.null()),
        managerName: v.union(v.string(), v.null()),
        createdAt: v.number(),
      })
    ),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.list.view",
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.list.view");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const resolvedLeadAdminUserId = await getResolvedSchoolLeadAdminUserId(
      ctx,
      schoolId
    );
    const [leadership, admins] = await Promise.all([
      getSchoolLeadAdmin(ctx, schoolId),
      getSchoolAdminRows(ctx, schoolId),
    ]);

    const adminById = new Map(admins.map((admin) => [String(admin._id), admin]));
    const leadAdmin =
      (leadership
        ? adminById.get(String(leadership.leadAdminUserId)) ?? null
        : null) ??
      (resolvedLeadAdminUserId
        ? adminById.get(String(resolvedLeadAdminUserId)) ?? null
        : null);

    const sortedAdmins = admins
      .map((admin) => ({
        _id: admin._id,
        name: getReadableUserName(admin).displayName,
        email: admin.email,
        isArchived: Boolean(admin.isArchived),
        employmentStatus: admin.employmentStatus ?? "active",
        serviceRevision: admin.serviceRevision ?? 0,
        isLeadAdmin:
          String(leadership?.leadAdminUserId ?? resolvedLeadAdminUserId ?? "") ===
          String(admin._id),
        managerUserId: admin.managerUserId ?? null,
        managerName: admin.managerUserId
          ? adminById.get(String(admin.managerUserId))?.name
            ? normalizePersonName(adminById.get(String(admin.managerUserId))!.name)
            : null
          : null,
        createdAt: admin.createdAt,
      }))
      .sort((a, b) => {
        if (a.isLeadAdmin !== b.isLeadAdmin) {
          return a.isLeadAdmin ? -1 : 1;
        }

        if (a.isArchived !== b.isArchived) {
          return a.isArchived ? 1 : -1;
        }

        return a.name.localeCompare(b.name);
      });

    return {
      viewerUserId: userId,
      leadAdmin: leadAdmin
        ? {
            _id: leadAdmin._id,
            name: normalizePersonName(leadAdmin.name),
            email: leadAdmin.email,
          }
        : null,
      admins: sortedAdmins,
    };
  },
});

export const getCreateSchoolAdminAuthority = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.object({
    appUserId: v.id("users"),
    schoolId: v.id("schools"),
  }),
  handler: async (ctx, args) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.onboard",
    });
    if (args.schoolId) await requireCapability(ctx, viewer.schoolId, "staff.onboard");
    else await assertAdminForSchool(ctx, viewer.userId, viewer.schoolId, viewer.role);
    const context = await resolveActiveMembership(ctx, viewer.schoolId);
    if (await isPermissionManaged(ctx, context)) {
      await requireCapability(ctx, viewer.schoolId, "staff.permissions.manage");
      const membership = context.membershipId
        ? await ctx.db.get(context.membershipId)
        : null;
      if (!membership || !(await isMembershipProprietor(ctx, membership))) {
        throw new ConvexError(
          "Forbidden: Creating an administrator requires proprietor authority",
        );
      }
    }
    return { appUserId: viewer.userId, schoolId: viewer.schoolId };
  },
});

export const createSchoolAdmin = action({
  args: {
    schoolId: v.optional(v.id("schools")),
    name: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    email: v.string(),
    temporaryPassword: v.string(),
    origin: v.string(),
    joiningDay: v.optional(v.string()),
  },
  returns: v.object({
    adminId: v.id("users"),
    email: v.string(),
    temporaryPassword: v.string(),
  }),
  handler: async (
    ctx,
    args
  ): Promise<{
    adminId: Id<"users">;
    email: string;
    temporaryPassword: string;
  }> => {
    const viewer = await ctx.runQuery(
      api.functions.academic.adminLeadership.getCreateSchoolAdminAuthority,
      { schoolId: args.schoolId },
    );

    effectiveStaffDay(args.joiningDay);
    const nameFields = resolveStoredUserNameFields(args);
    const normalizedName = nameFields.name;
    const normalizedEmail = args.email.trim().toLowerCase();
    const operationId = crypto.randomUUID();
    await ctx.runMutation(
      internal.functions.academic.adminLeadershipHelpers.ensureResolvedSchoolLeadAdminRecordInternal,
      {
        schoolId: viewer.schoolId,
        updatedBy: viewer.appUserId,
      }
    );

    const existingTeacher = await ctx.runQuery(
      (internal as any).functions.academic.academicSetup.findTeacherByEmailInternal,
      {
        schoolId: viewer.schoolId,
        email: normalizedEmail,
      }
    );

    if (existingTeacher) {
      if (existingTeacher.employmentStatus === "departed")
        throw new ConvexError("Staff member has departed. Use reviewed rehire on the existing identity.");
      if (existingTeacher.isArchived) throw new ConvexError("Restore the archived account separately");
      if (existingTeacher.role !== "teacher") throw new ConvexError("A user with this email already exists. Edit the existing account.");
      const teacher = await ctx.runQuery(
        (internal as any).functions.academic.academicSetup.getTeacherRecordInternal,
        {
          teacherId: existingTeacher._id,
          schoolId: viewer.schoolId,
        }
      );
      if (teacher.sharedIdentity) {
        throw new ConvexError(
          "This teacher uses a shared or self-managed login across branches. Use the credential-preserving promotion flow instead.",
        );
      }
      const auth = createAuth(ctx);
      const authContext = await auth.$context;
      const passwordHash = await authContext.password.hash(args.temporaryPassword);
      const lock = await ctx.runMutation(
        internal.functions.academic.academicSetup.acquireTeacherCredentialLockInternal,
        {
          teacherId: teacher._id,
          schoolId: viewer.schoolId,
          operationId,
          expectedEmail: normalizedEmail,
          expectedAuthId: teacher.authId,
        },
      );

      try {
        if (Date.now() >= lock.lockExpiresAt) {
          throw new ConvexError("Credential lock expired before promotion write. Please retry.");
        }
        if (lock.sharedIdentity) {
          throw new ConvexError(
            "This teacher uses a shared or self-managed login across branches. Use the credential-preserving promotion flow instead.",
          );
        }
        await authContext.internalAdapter.updatePassword(lock.authId, passwordHash);
        await authContext.internalAdapter.deleteSessions(lock.authId);

        await ctx.runMutation(
          internal.functions.academic.academicSetup.updateTeacherRecordInternal,
          {
            teacherId: teacher._id,
            schoolId: viewer.schoolId,
            ...nameFields,
            email: lock.email,
            syncBetterAuth: true,
            expectedLockOperationId: operationId,
          }
        );

        await ctx.runMutation(
          internal.functions.academic.adminLeadershipHelpers.promoteTeacherToAdminInternal,
          {
            schoolId: viewer.schoolId,
            teacherUserId: teacher._id,
            credentialOperationId: operationId,
            requireActiveCredentialLock: true,
            managerUserId: viewer.appUserId,
          }
        );
      } finally {
        await ctx
          .runMutation(
            internal.functions.academic.academicSetup.releaseTeacherPasswordResetLockInternal,
            {
              teacherId: teacher._id,
              ...(lock.personId ? { personId: lock.personId } : {}),
              operationId,
            },
          )
          .catch(() => null);
      }

      await ctx.runMutation(internal.functions.academic.accountNotices.enqueueAccountNoticeInternal, { userId: teacher._id, operationId }).catch(() => null);
      return {
        adminId: teacher._id,
        email: normalizedEmail,
        temporaryPassword: args.temporaryPassword,
      };
    }

    const authId = await provisionSchoolAdminAuthUser(ctx, {
      adminName: normalizedName,
      adminEmail: normalizedEmail,
      adminPassword: args.temporaryPassword,
    });

    const result: { adminUserId: Id<"users"> } = await ctx.runMutation(
      internal.functions.academic.adminLeadershipHelpers.upsertSchoolAdminRecordInternal,
      {
        schoolId: viewer.schoolId,
        adminName: normalizedName,
        firstName: nameFields.firstName, middleName: nameFields.middleName, lastName: nameFields.lastName,
        adminEmail: normalizedEmail,
        adminAuthId: authId,
        credentialOperationId: operationId,
        managerUserId: viewer.appUserId,
        makeLead: false,
        createdBy: viewer.appUserId,
        joiningDay: args.joiningDay,
      }
    );

    // Legacy unlinked admin records are not eligible; notice failure never undoes credentials.
    await ctx.runMutation(internal.functions.academic.accountNotices.enqueueAccountNoticeInternal, { userId: result.adminUserId, operationId }).catch(() => null);
    return {
      adminId: result.adminUserId,
      email: normalizedEmail,
      temporaryPassword: args.temporaryPassword,
    };
  },
});

export const promoteTeacherToAdmin = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    teacherId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.permissions.manage",
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.permissions.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    await ensureResolvedSchoolLeadAdminRecord(ctx, {
      schoolId,
      updatedBy: userId,
    });

    const target = await ctx.db.get(args.teacherId);
    if (!target || target.schoolId !== schoolId || target.role !== "teacher") {
      throw new ConvexError("Teacher not found");
    }

    assertStaffActive(target);
    if (target.isArchived) {
      throw new ConvexError("Archived teachers cannot be promoted");
    }
    await assertPermissionManagementTargetForLegacyUser(
      ctx,
      schoolId,
      target._id,
    );
    const actorContext = await resolveActiveMembership(ctx, schoolId);
    if (await isPermissionManaged(ctx, actorContext)) {
      const targetMemberships = await ctx.db
        .query("branchMemberships")
        .withIndex("by_legacy_user", (q) => q.eq("legacyUserId", target._id))
        .take(2);
      const targetMembership = targetMemberships.length === 1 ? targetMemberships[0] : null;
      const targetManaged = Boolean(
        targetMembership &&
        targetMembership.schoolId === schoolId &&
        (await isMembershipPermissionManaged(ctx, targetMembership._id)),
      );
      if (!targetManaged) {
        const actorMembership = actorContext.membershipId
          ? await ctx.db.get(actorContext.membershipId)
          : null;
        if (
          !actorContext.isPlatformAdmin &&
          (!actorMembership || !(await isMembershipProprietor(ctx, actorMembership)))
        ) {
          throw new ConvexError(
            "Forbidden: Promoting an unmanaged teacher to full branch administrator requires proprietor authority",
          );
        }
      }
    }

    await ctx.runMutation(
      internal.functions.academic.adminLeadershipHelpers.promoteTeacherToAdminInternal,
      {
        schoolId,
        teacherUserId: target._id,
        managerUserId: userId,
      }
    );

    return null;
  },
});

export const promoteSchoolAdmin = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    adminId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.permissions.manage",
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.permissions.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    await ensureResolvedSchoolLeadAdminRecord(ctx, {
      schoolId,
      updatedBy: userId,
    });

    const target = await ctx.db.get(args.adminId);
    if (
      !target ||
      target.schoolId !== schoolId ||
      (target.role !== "admin" && target.isSchoolAdmin !== true)
    ) {
      throw new ConvexError("Admin not found");
    }

    assertStaffActive(target);
    if (target.isArchived) {
      throw new ConvexError("Archived admins cannot be promoted");
    }
    await assertPermissionManagementTargetForLegacyUser(
      ctx,
      schoolId,
      target._id,
    );

    const resolvedLeadAdminUserId = await getResolvedSchoolLeadAdminUserId(
      ctx,
      schoolId
    );
    if (String(resolvedLeadAdminUserId ?? "") === String(target._id)) {
      throw new ConvexError("Lead admin cannot be promoted");
    }

    await ctx.db.patch(target._id, {
      managerUserId: userId,
      updatedAt: Date.now(),
    });

    return null;
  },
});

export const demoteAdminToTeacher = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    adminId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.permissions.manage",
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.permissions.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    await ensureResolvedSchoolLeadAdminRecord(ctx, {
      schoolId,
      updatedBy: userId,
    });

    const target = await ctx.db.get(args.adminId);
    if (
      !target ||
      target.schoolId !== schoolId ||
      (target.role !== "admin" && target.isSchoolAdmin !== true)
    ) {
      throw new ConvexError("Admin not found");
    }

    assertStaffActive(target);
    if (target.isArchived) throw new ConvexError("Restore the archived account separately");
    if (String(target._id) === String(userId)) {
      throw new ConvexError("You cannot downgrade your own administrator account.");
    }
    await assertPermissionManagementTargetForLegacyUser(
      ctx,
      schoolId,
      target._id,
    );
    const targetMembership = await ctx.db
      .query("branchMemberships")
      .withIndex("by_legacy_user", (q) => q.eq("legacyUserId", target._id))
      .unique();

    const resolvedLeadAdminUserId = await getResolvedSchoolLeadAdminUserId(
      ctx,
      schoolId
    );
    if (String(resolvedLeadAdminUserId ?? "") === String(target._id)) {
      throw new ConvexError("Lead admin cannot be downgraded. Transfer leadership first.");
    }

    // Re-parent direct reports through the school/manager index.
    const managedAdmins = await ctx.db
      .query("users")
      .withIndex("by_school_and_manager_user", (q) =>
        q.eq("schoolId", schoolId).eq("managerUserId", target._id)
      )
      .collect();

    const fallbackManagerId =
      resolvedLeadAdminUserId && String(resolvedLeadAdminUserId) !== String(target._id)
        ? resolvedLeadAdminUserId
        : userId;

    const now = Date.now();
    if (targetMembership) {
      const [roleAssignments, directGrants] = await Promise.all([
        ctx.db.query("membershipRoleAssignments").withIndex("by_membership", (q) => q.eq("membershipId", targetMembership._id)).collect(),
        ctx.db.query("membershipDirectGrants").withIndex("by_membership", (q) => q.eq("membershipId", targetMembership._id)).collect(),
      ]);
      for (const row of [...roleAssignments, ...directGrants]) await ctx.db.delete(row._id);
      await ctx.db.patch(targetMembership._id, { permissionsManagedAt: now, updatedAt: now });
    }
    for (const subAdmin of managedAdmins) {
      await ctx.db.patch(subAdmin._id, {
        managerUserId: fallbackManagerId,
        updatedAt: now,
      });
    }

    // Downgrade user to active teacher
    await ctx.db.patch(target._id, {
      role: "teacher",
      isSchoolAdmin: false,
      managerUserId: undefined,
      updatedAt: now,
    });
    await ctx.db.insert("adminLeadershipAuditEvents", {
      schoolId,
      actorUserId: userId,
      targetUserId: target._id,
      eventType: "admin_demoted",
      reassignedDirectReportIds: managedAdmins.map((admin) => admin._id),
      createdAt: now,
    });

    return null;
  },
});

export const archiveSchoolAdmin = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    adminId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.account.suspend",
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.account.suspend");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    await ensureResolvedSchoolLeadAdminRecord(ctx, {
      schoolId,
      updatedBy: userId,
    });

    const target = await ctx.db.get(args.adminId);
    if (
      !target ||
      target.schoolId !== schoolId ||
      (target.role !== "admin" && target.isSchoolAdmin !== true)
    ) {
      throw new ConvexError("Admin not found");
    }

    const resolvedLeadAdminUserId = await getResolvedSchoolLeadAdminUserId(
      ctx,
      schoolId
    );
    if (String(resolvedLeadAdminUserId ?? "") === String(target._id)) {
      throw new ConvexError("Lead admin cannot be archived. Transfer leadership first.");
    }

    if (target.isArchived) {
      throw new ConvexError("Admin is already archived");
    }
    await assertTargetIsNotProprietor(ctx, schoolId, target._id);

    await recordStaffServiceEvent(ctx, target, { type: "archive", reason: "Account archived", actorUserId: userId });
    await ctx.db.patch(target._id, {
      isArchived: true,
      archivedAt: Date.now(),
      archivedBy: userId,
      updatedAt: Date.now(),
    });
    await revokeArchivedStaffSessions(ctx, target);

    return null;
  },
});

export const transferSchoolAdminLeadership = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    adminId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.permissions.manage",
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.permissions.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const resolvedLeadAdminUserId = await getResolvedSchoolLeadAdminUserId(
      ctx,
      schoolId
    );
    if (String(resolvedLeadAdminUserId ?? "") !== String(userId)) {
      throw new ConvexError("Lead admin access required");
    }

    let leadership = await getSchoolLeadAdmin(ctx, schoolId);
    if (!leadership) {
      await ensureResolvedSchoolLeadAdminRecord(ctx, {
        schoolId,
        updatedBy: userId,
      });
      leadership = await getSchoolLeadAdmin(ctx, schoolId);
    }

    if (!leadership) {
      throw new ConvexError("Lead admin record missing");
    }

    const target = await ctx.db.get(args.adminId);
    if (
      !target ||
      target.schoolId !== schoolId ||
      (target.role !== "admin" && target.isSchoolAdmin !== true)
    ) {
      throw new ConvexError("Admin not found");
    }

    assertStaffActive(target);
    if (target.isArchived) {
      throw new ConvexError("Archived admins cannot receive leadership");
    }
    await assertPermissionManagementTargetForLegacyUser(
      ctx,
      schoolId,
      target._id,
    );

    if (String(target.managerUserId ?? "") !== String(userId)) {
      throw new ConvexError(
        "Leadership can only transfer to one of the current lead admin's direct sub-admins."
      );
    }

    await ctx.db.patch(leadership._id, {
      previousLeadAdminUserId: leadership.leadAdminUserId,
      leadAdminUserId: target._id,
      updatedAt: Date.now(),
      updatedBy: userId,
    });

    return null;
  },
});

export const restoreSchoolAdmin = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    adminId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "staff.account.suspend",
    });
    if (args.schoolId) await requireCapability(ctx, schoolId, "staff.account.suspend");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const target = await ctx.db.get(args.adminId);
    if (
      !target ||
      target.schoolId !== schoolId ||
      (target.role !== "admin" && target.isSchoolAdmin !== true)
    ) {
      throw new ConvexError("Admin not found");
    }

    if (!target.isArchived) {
      throw new ConvexError("Admin is not archived");
    }
    await assertTargetIsNotProprietor(ctx, schoolId, target._id);

    const existingUsers = await ctx.db
      .query("users")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect();

    const activeDuplicate = existingUsers.find(
      (u) =>
        !u.isArchived &&
        String(u._id) !== String(target._id) &&
        u.email?.toLowerCase() === target.email?.toLowerCase() &&
        (u.role === "admin" || u.isSchoolAdmin === true)
    );
    if (activeDuplicate) {
      throw new ConvexError("An active administrator with this email already exists");
    }

    await recordStaffServiceEvent(ctx, target, { type: "restore", reason: "Account restored; service status unchanged", actorUserId: userId });
    await ctx.db.patch(target._id, {
      isArchived: false,
      archivedAt: undefined,
      archivedBy: undefined,
      updatedAt: Date.now(),
    });

    return null;
  },
});
