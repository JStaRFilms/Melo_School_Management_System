import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "../../_generated/server";
import { internal } from "../../_generated/api";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { getAuthenticatedPlatformAdmin } from "./auth";
import { isEmailAddress } from "../foundation/normalize";
import {
  cleanupProvisionedSchoolAdminAuthUser,
  provisionSchoolAdminAuthUser,
} from "./provisioningHelpers";
import { createAuth } from "../../betterAuth";
import { resolveStoredUserNameFields } from "../academic/studentNameCompat";
import {
  ensureSchoolFreeTrialStorageHelper,
  FREE_TRIAL_DURATION_DAYS,
  FREE_TRIAL_STORAGE_BYTES_PER_SCHOOL,
  inspectSchoolStorageForReconciliation,
  reconcileSchoolFreeTrialStorageHelper,
  schoolHasExistingStorageClaims,
  STORAGE_RECONCILIATION_CONFIRMATION,
} from "../academic/storageEntitlementProvisioning";
import {
  initializeSchoolEnrollmentCount,
  isCurrentEnrollment,
} from "../academic/studentEnrollmentCounts";
import {
  NEW_SCHOOL_MODULE_DEFAULTS,
  resolveSchoolModuleFeatures,
} from "@school/shared/product-modules";
import {
  schoolModuleFeaturesInputValidator,
  schoolModuleFeaturesValidator,
} from "../foundation/moduleAccess";
import { recordAuditEventHelper } from "../academic/audit";
import { applySchoolAdminEmailUpdate } from "./schoolAdminEmailUpdate";
import { recordStaffServiceEvent } from "../academic/staffServiceHistory";
import { applyStandaloneGovernance, assertStandaloneSchool, schoolStartingAuthority } from "./schoolGovernance";

const MAX_ENROLLMENT_COUNT_RECALCULATION_ROWS = 10_000;

function getBetterAuthIssuer(): string {
  const issuer = process.env.CONVEX_SITE_URL?.trim();
  if (!issuer) throw new ConvexError("Authentication issuer is not configured");
  return issuer;
}

function getBetterAuthTokenIdentifier(authId: string): string {
  return `${getBetterAuthIssuer()}|${authId}`;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return email.length <= 254 && isEmailAddress(email);
}

function maskEmail(email: string): string {
  const [localPart, domain] = email.split("@");
  if (!localPart || !domain) return "[redacted email]";
  return `${localPart.slice(0, 1)}***@${domain}`;
}

async function ensureVerifiedSchoolAdminIdentity(
  ctx: MutationCtx,
  user: Doc<"users">,
  authTokenIdentifier: string,
): Promise<Id<"persons">> {
  if (
    user.isArchived ||
    (user.role !== "admin" && user.isSchoolAdmin !== true)
  ) {
    throw new ConvexError("An active school administrator is required");
  }
  if (
    user.authTokenIdentifier &&
    user.authTokenIdentifier !== authTokenIdentifier
  ) {
    throw new ConvexError("Administrator identity requires manual review");
  }

  const tokenMatches = await ctx.db
    .query("persons")
    .withIndex("by_token_identifier", (q) =>
      q.eq("authTokenIdentifier", authTokenIdentifier),
    )
    .take(2);
  if (tokenMatches.length > 1) {
    throw new ConvexError("Administrator identity requires manual review");
  }

  const linkedPerson = user.personId ? await ctx.db.get(user.personId) : null;
  if (user.personId && !linkedPerson) {
    throw new ConvexError("Administrator identity requires manual review");
  }
  if (
    linkedPerson?.authTokenIdentifier &&
    linkedPerson.authTokenIdentifier !== authTokenIdentifier
  ) {
    throw new ConvexError("Administrator identity requires manual review");
  }
  if (
    linkedPerson &&
    tokenMatches[0] &&
    linkedPerson._id !== tokenMatches[0]._id
  ) {
    throw new ConvexError("Administrator identity requires manual review");
  }

  const now = Date.now();
  const personId =
    linkedPerson?._id ??
    tokenMatches[0]?._id ??
    (await ctx.db.insert("persons", {
      authTokenIdentifier,
      identityReconciliationState: "resolved",
      email: user.email,
      name: user.name, firstName: user.firstName, middleName: user.middleName, lastName: user.lastName,
      status: "active",
      primarySchoolId: user.schoolId,
      createdAt: user.createdAt,
      updatedAt: now,
    }));

  const projections = await ctx.db.query("users").withIndex("by_person", q => q.eq("personId", personId)).take(101);
  const shared = projections.length > 100 || projections.some(row => row.schoolId !== user.schoolId);
  await ctx.db.patch(personId, {
    authTokenIdentifier,
    identityReconciliationState: "resolved",
    ...(!shared ? { email: user.email, name: user.name, firstName: user.firstName, middleName: user.middleName, lastName: user.lastName } : {}),
    status: "active",
    updatedAt: now,
  });
  await ctx.db.patch(user._id, {
    personId,
    authTokenIdentifier,
    updatedAt: now,
  });

  const memberships = await ctx.db
    .query("branchMemberships")
    .withIndex("by_person_and_school", (q) =>
      q.eq("personId", personId).eq("schoolId", user.schoolId),
    )
    .take(2);
  if (memberships.length > 1) {
    throw new ConvexError("Administrator membership requires manual review");
  }
  const membership = memberships[0];
  if (!membership) {
    await ctx.db.insert("branchMemberships", {
      personId,
      schoolId: user.schoolId,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: user._id,
      joinedAt: user.createdAt,
      updatedAt: now,
    });
  } else {
    if (membership.legacyUserId && membership.legacyUserId !== user._id) {
      throw new ConvexError("Administrator membership requires manual review");
    }
    await ctx.db.patch(membership._id, {
      status: "active",
      legacyUserId: user._id,
      updatedAt: now,
    });
  }

  return personId;
}

async function assignedSchoolAdmin(ctx: QueryCtx, schoolId: Id<"schools">) {
  const leadership = await ctx.db.query("schoolAdminLeadership")
    .withIndex("by_school", q => q.eq("schoolId", schoolId)).first();
  const lead = leadership?.leadAdminUserId ? await ctx.db.get(leadership.leadAdminUserId) : null;
  if (lead && !lead.isArchived) return lead;
  return ctx.db.query("users").withIndex("by_school", q => q.eq("schoolId", schoolId))
    .filter(q => q.and(q.eq(q.field("role"), "admin"), q.neq(q.field("isArchived"), true))).first();
}

export const getSchoolForAdminAssignment = query({
  args: { schoolId: v.string() },
  returns: v.union(v.null(), v.object({
    _id: v.id("schools"),
    name: v.string(),
    slug: v.string(),
    branchLabel: v.optional(v.string()),
    status: v.union(v.literal("pending"), v.literal("active"), v.literal("suspended")),
    adminName: v.union(v.string(), v.null()),
    adminEmail: v.union(v.string(), v.null()),
    features: schoolModuleFeaturesValidator,
  })),
  handler: async (ctx, { schoolId }) => {
    await getAuthenticatedPlatformAdmin(ctx);
    const id = ctx.db.normalizeId("schools", schoolId);
    const school = id ? await ctx.db.get(id) : null;
    if (!school) return null;
    const admin = await assignedSchoolAdmin(ctx, school._id);
    return {
      _id: school._id,
      name: school.name,
      slug: school.slug,
      branchLabel: school.branchLabel,
      status: school.status ?? "active",
      adminName: admin?.name ?? null,
      adminEmail: admin?.email ?? null,
      features: resolveSchoolModuleFeatures(school.features),
    };
  },
});

/**
 * List all schools with status and assigned-admin summary.
 * Platform-admin only.
 */
export const listSchools = query({
  args: {},
  handler: async (ctx) => {
    await getAuthenticatedPlatformAdmin(ctx);

    const schools = await ctx.db.query("schools").order("desc").collect();

    return await Promise.all(
      schools.map(async (school) => {
        const [adminUser, enrollmentCount] = await Promise.all([
          assignedSchoolAdmin(ctx, school._id),
          ctx.db
            .query("schoolEnrollmentCounts")
            .withIndex("by_school", (q) => q.eq("schoolId", school._id))
            .unique(),
        ]);

        return {
          _id: school._id,
          name: school.name,
          slug: school.slug,
          branchLabel: school.branchLabel,
          status: school.status ?? "active",
          createdAt: school.createdAt,
          updatedAt: school.updatedAt,
          adminUserId: adminUser?._id ?? null,
          adminName: adminUser?.name ?? null,
          adminEmail: adminUser?.email ?? null,
          currentStudentCount: enrollmentCount?.currentStudentCount ?? null,
          features: resolveSchoolModuleFeatures(school.features),
        };
      }),
    );
  },
});

export const recalculateSchoolEnrollmentCount = mutation({
  args: { schoolId: v.id("schools") },
  returns: v.object({ currentStudentCount: v.number() }),
  handler: async (ctx, args) => {
    await getAuthenticatedPlatformAdmin(ctx);

    const school = await ctx.db.get(args.schoolId);
    if (!school) throw new ConvexError("School not found");

    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .take(MAX_ENROLLMENT_COUNT_RECALCULATION_ROWS + 1);
    if (students.length > MAX_ENROLLMENT_COUNT_RECALCULATION_ROWS) {
      throw new ConvexError(
        "School enrollment exceeds the automatic recalculation limit",
      );
    }

    const currentStudentCount = students.filter(isCurrentEnrollment).length;
    await initializeSchoolEnrollmentCount(
      ctx,
      args.schoolId,
      currentStudentCount,
    );
    return { currentStudentCount };
  },
});

/**
 * Create a new school with a unique slug.
 * School starts in "pending" status.
 * Platform-admin only.
 */
const storageProvisioningStateValidator = v.object({
  school: v.object({
    _id: v.id("schools"),
    name: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("active"),
      v.literal("suspended"),
    ),
  }),
  recordState: v.union(
    v.literal("not_configured"),
    v.literal("configured"),
    v.literal("requires_review"),
  ),
  proposal: v.object({
    allocatedUnits: v.number(),
    durationDays: v.number(),
  }),
  contract: v.union(
    v.object({
      _id: v.id("commercialContracts"),
      code: v.string(),
      version: v.number(),
      effectiveFrom: v.number(),
      effectiveTo: v.number(),
    }),
    v.null(),
  ),
  cycle: v.union(
    v.object({
      _id: v.id("usageCycles"),
      code: v.string(),
      version: v.number(),
      startAt: v.number(),
      endAt: v.number(),
      status: v.union(v.literal("active"), v.literal("closed")),
    }),
    v.null(),
  ),
  meter: v.union(
    v.object({
      _id: v.id("usageMeterAllocations"),
      allocatedUnits: v.number(),
      consumedUnits: v.number(),
      reservedUnits: v.number(),
      availableUnits: v.number(),
    }),
    v.null(),
  ),
  reconciliation: v.union(
    v.object({
      status: v.union(v.literal("not_needed"), v.literal("ready"), v.literal("blocked")),
      objectCount: v.number(),
      referenceCount: v.number(),
      activeBytes: v.number(),
      trashBytes: v.number(),
      tempBytes: v.number(),
      missingObjectCount: v.number(),
      conflictingObjectCount: v.number(),
      unsupportedReferenceCount: v.number(),
      blockers: v.array(v.string()),
      confirmationPhrase: v.string(),
    }),
    v.null(),
  ),
});

export const getSchoolStorageProvisioningState = query({
  args: { schoolId: v.id("schools") },
  returns: storageProvisioningStateValidator,
  handler: async (ctx, args) => {
    await getAuthenticatedPlatformAdmin(ctx);

    const [school, contracts, cycles, meters] = await Promise.all([
      ctx.db.get(args.schoolId),
      ctx.db
        .query("commercialContracts")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .take(2),
      ctx.db
        .query("usageCycles")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .take(2),
      ctx.db
        .query("usageMeterAllocations")
        .withIndex("by_school_and_meter", (q) =>
          q.eq("schoolId", args.schoolId).eq("meterType", "storage_bytes"),
        )
        .take(2),
    ]);
    if (!school) throw new ConvexError("School not found");

    const contract = contracts[0] ?? null;
    const cycle = cycles[0] ?? null;
    const meter = meters[0] ?? null;
    const hasNoRecords = !contract && !cycle && !meter;
    const hasOneLinkedRecordSet =
      contracts.length === 1 &&
      cycles.length === 1 &&
      meters.length === 1 &&
      cycle?.contractId === contract?._id &&
      meter?.cycleId === cycle?._id;
    const hasUnmeteredStorage =
      hasNoRecords && (await schoolHasExistingStorageClaims(ctx, school));
    const recordState: "not_configured" | "configured" | "requires_review" =
      hasUnmeteredStorage
        ? "requires_review"
        : hasNoRecords
          ? "not_configured"
          : hasOneLinkedRecordSet
            ? "configured"
            : "requires_review";
    const inventory = hasUnmeteredStorage
      ? await inspectSchoolStorageForReconciliation(ctx, args.schoolId)
      : null;

    return {
      school: {
        _id: school._id,
        name: school.name,
        status: school.status ?? "active",
      },
      recordState,
      proposal: {
        allocatedUnits: FREE_TRIAL_STORAGE_BYTES_PER_SCHOOL,
        durationDays: FREE_TRIAL_DURATION_DAYS,
      },
      contract: contract
        ? {
            _id: contract._id,
            code: contract.code,
            version: contract.version,
            effectiveFrom: contract.effectiveFrom,
            effectiveTo: contract.effectiveTo,
          }
        : null,
      cycle: cycle
        ? {
            _id: cycle._id,
            code: cycle.code,
            version: cycle.version,
            startAt: cycle.startAt,
            endAt: cycle.endAt,
            status: cycle.status,
          }
        : null,
      meter: meter
        ? {
            _id: meter._id,
            allocatedUnits: meter.allocatedUnits,
            consumedUnits: meter.consumedUnits,
            reservedUnits: meter.reservedUnits,
            availableUnits: Math.max(
              0,
              meter.allocatedUnits - meter.consumedUnits - meter.reservedUnits,
            ),
          }
        : null,
      reconciliation: inventory
        ? {
            status: inventory.status,
            objectCount: inventory.objectCount,
            referenceCount: inventory.referenceCount,
            activeBytes: inventory.activeBytes,
            trashBytes: inventory.trashBytes,
            tempBytes: inventory.tempBytes,
            missingObjectCount: inventory.missingObjectCount,
            conflictingObjectCount: inventory.conflictingObjectCount,
            unsupportedReferenceCount: inventory.unsupportedReferenceCount,
            blockers: inventory.blockers,
            confirmationPhrase: STORAGE_RECONCILIATION_CONFIRMATION,
          }
        : null,
    };
  },
});

export const provisionSchoolFreeTrialStorage = mutation({
  args: {
    schoolId: v.id("schools"),
    confirmation: v.string(),
  },
  returns: v.object({
    status: v.union(
      v.literal("created"),
      v.literal("already_configured"),
      v.literal("pool_exhausted"),
      v.literal("requires_review"),
    ),
  }),
  handler: async (ctx, args) => {
    const platformAdmin = await getAuthenticatedPlatformAdmin(ctx);
    if (args.confirmation !== "PROVISION FREE TRIAL STORAGE") {
      throw new ConvexError(
        "Type PROVISION FREE TRIAL STORAGE after reviewing the selected school",
      );
    }

    const result = await ensureSchoolFreeTrialStorageHelper(ctx, {
      schoolId: args.schoolId,
      actorEmail: platformAdmin.email,
      auditSummary: `Provisioned the reviewed ${FREE_TRIAL_STORAGE_BYTES_PER_SCHOOL}-byte free-trial storage entitlement for an existing school through Platform; no invoice or payment created`,
    });
    return { status: result.status };
  },
});

export const reconcileSchoolFreeTrialStorage = mutation({
  args: {
    schoolId: v.id("schools"),
    confirmation: v.string(),
    expected: v.object({
      objectCount: v.number(),
      referenceCount: v.number(),
      activeBytes: v.number(),
      trashBytes: v.number(),
      tempBytes: v.number(),
    }),
  },
  returns: v.object({
    status: v.union(v.literal("created"), v.literal("already_configured"), v.literal("pool_exhausted"), v.literal("requires_review")),
  }),
  handler: async (ctx, args) => {
    const platformAdmin = await getAuthenticatedPlatformAdmin(ctx);
    const result = await reconcileSchoolFreeTrialStorageHelper(ctx, {
      schoolId: args.schoolId,
      actorEmail: platformAdmin.email,
      confirmation: args.confirmation,
      expectedObjectCount: args.expected.objectCount,
      expectedReferenceCount: args.expected.referenceCount,
      expectedActiveBytes: args.expected.activeBytes,
      expectedTrashBytes: args.expected.trashBytes,
      expectedTempBytes: args.expected.tempBytes,
    });
    return { status: result.status };
  },
});

export const createSchool = mutation({
  args: {
    name: v.string(),
    slug: v.string(),
  },
  handler: async (ctx, args) => {
    await getAuthenticatedPlatformAdmin(ctx);

    const name = args.name.trim();
    const slug = args.slug.trim().toLowerCase();

    if (!name) {
      throw new ConvexError("School name is required");
    }

    if (!slug) {
      throw new ConvexError("School slug is required");
    }

    // Validate slug format: lowercase alphanumeric with hyphens
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      throw new ConvexError(
        "Slug must be lowercase alphanumeric with hyphens (e.g. my-school)"
      );
    }

    // Check slug uniqueness
    const existing = await ctx.db
      .query("schools")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();

    if (existing) {
      throw new ConvexError("A school with this slug already exists");
    }

    const now = Date.now();

    const schoolId = await ctx.db.insert("schools", {
      name,
      slug,
      status: "pending",
      features: NEW_SCHOOL_MODULE_DEFAULTS,
      createdAt: now,
      updatedAt: now,
    });
    await initializeSchoolEnrollmentCount(ctx, schoolId);

    return { schoolId, slug };
  },
});

/**
 * Internal mutation: insert school-scoped admin user and transition school status.
 * Called from the provisioning action after Better Auth account is created.
 */
export const assignSchoolAdminInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    adminName: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    adminEmail: v.string(),
    authId: v.string(),
    authTokenIdentifier: v.string(),
    actorEmail: v.string(),
    startingAuthority: v.optional(schoolStartingAuthority),
    displayTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const school = await ctx.db.get(args.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }
    if (school.status !== "pending") {
      throw new ConvexError("School already has an admin assigned");
    }
    await assertStandaloneSchool(ctx, args.schoolId);

    // Check if the email is already in use by a school-scoped user
    const existingUser = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.adminEmail))
      .first();

    if (existingUser) {
      throw new ConvexError(
        "This email is already assigned to a user in the system"
      );
    }

    const now = Date.now();

    // Insert school-scoped admin user
    const adminUserId = await ctx.db.insert("users", {
      schoolId: args.schoolId,
      authId: args.authId,
      authTokenIdentifier: args.authTokenIdentifier,
      ...resolveStoredUserNameFields({ name: args.adminName, firstName: args.firstName, middleName: args.middleName, lastName: args.lastName }),
      email: args.adminEmail,
      role: "admin",
      isSchoolAdmin: true,
      managerUserId: null,
      createdAt: now,
      updatedAt: now,
    });

    const adminUser = await ctx.db.get(adminUserId);
    if (!adminUser) {
      throw new ConvexError("School administrator provisioning failed");
    }
    const personId = await ensureVerifiedSchoolAdminIdentity(ctx, adminUser, args.authTokenIdentifier);
    const membership = await ctx.db.query("branchMemberships").withIndex("by_person_and_school", q =>
      q.eq("personId", personId).eq("schoolId", args.schoolId)).unique();
    if (!membership) throw new ConvexError("School administrator membership is missing");
    const startingAuthority = args.startingAuthority ?? "primary_admin";
    await applyStandaloneGovernance(ctx, membership, startingAuthority, args.displayTitle, "Initial school administrator setup");
    await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId, actorKind: "platform_admin", actorEmailSnapshot: args.actorEmail, module: "rbac", action: "starting_school_governance_assigned",
      targetType: "branchMembership", targetId: membership._id, outcome: "success",
      safeSummary: "Starting school governance role assigned", afterSummary: startingAuthority,
      alertTier: "tier1_critical", retentionClass: "permanent_statutory",
    });
    const joinedAdmin = await ctx.db.get(adminUserId);
    if (!joinedAdmin) throw new ConvexError("School administrator joining failed");
    await recordStaffServiceEvent(ctx, joinedAdmin, { type: "joined", reason: "Initial school admin joining" });

    await ctx.runMutation(
      internal.functions.academic.adminLeadershipHelpers.ensureSchoolLeadAdminInternal,
      {
        schoolId: args.schoolId,
        leadAdminUserId: adminUserId,
        updatedBy: adminUserId,
      }
    );

    // Transition school from pending to active
    await ctx.db.patch(args.schoolId, {
      status: "active",
      updatedAt: now,
    });
    const storageProvisioning = await ensureSchoolFreeTrialStorageHelper(ctx, {
      schoolId: args.schoolId,
      actorEmail: args.actorEmail,
    });
    if (
      storageProvisioning.status === "pool_exhausted" ||
      storageProvisioning.status === "requires_review"
    ) {
      throw new ConvexError(
        storageProvisioning.status === "pool_exhausted"
          ? "School activation requires additional reviewed storage capacity"
          : "Existing commercial history requires storage reconciliation before activation",
      );
    }

    return {
      success: true,
      schoolId: args.schoolId,
      adminEmail: args.adminEmail,
    };
  },
});

export const inspectProvisioningEmailInternal = internalQuery({
  args: {
    email: v.string(),
    authId: v.string(),
  },
  returns: v.object({
    schoolUserExists: v.boolean(),
    platformAdminExists: v.boolean(),
    canonicalPersonExists: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const normalizedEmail = args.email.trim().toLowerCase();

    const [existingSchoolUser, existingPlatformAdmin, personByEmail, personByToken] =
      await Promise.all([
        ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", normalizedEmail))
          .first(),
        ctx.db
          .query("platformAdmins")
          .withIndex("by_email", (q) => q.eq("email", normalizedEmail))
          .unique(),
        ctx.db
          .query("persons")
          .withIndex("by_email", (q) => q.eq("email", normalizedEmail))
          .first(),
        ctx.db
          .query("persons")
          .withIndex("by_token_identifier", (q) =>
            q.eq("authTokenIdentifier", `${getBetterAuthIssuer()}|${args.authId}`),
          )
          .first(),
      ]);
    return {
      schoolUserExists: Boolean(existingSchoolUser),
      platformAdminExists: Boolean(existingPlatformAdmin),
      canonicalPersonExists: Boolean(personByEmail || personByToken),
    };
  },
});

export const inspectProvisioningAuthIdInternal = internalQuery({
  args: {
    authId: v.string(),
  },
  returns: v.object({
    schoolUserId: v.union(v.id("users"), v.null()),
    platformAdminId: v.union(v.id("platformAdmins"), v.null()),
  }),
  handler: async (ctx, args) => {
    const existingSchoolUser = await ctx.db
      .query("users")
      .withIndex("by_auth", (q) => q.eq("authId", args.authId))
      .unique();

    const existingPlatformAdmin = await ctx.db
      .query("platformAdmins")
      .withIndex("by_auth", (q) => q.eq("authId", args.authId))
      .unique();

    return {
      schoolUserId: existingSchoolUser?._id ?? null,
      platformAdminId: existingPlatformAdmin?._id ?? null,
    };
  },
});

/**
 * Action: provision a school admin end-to-end.
 * 1. Creates a Better Auth account via the auth API
 * 2. Calls internal mutation to insert the school-scoped user row
 * 3. Transitions school status from pending to active
 *
 * Platform-admin only.
 */
export const provisionSchoolAdmin = action({
  args: {
    schoolId: v.id("schools"),
    adminName: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    adminEmail: v.string(),
    adminPassword: v.string(),
    startingAuthority: v.optional(schoolStartingAuthority),
    displayTitle: v.optional(v.string()),
    // Kept for older clients; provisioning does not use caller-supplied origins.
    origin: v.optional(v.string()),
  },
  returns: v.object({
    success: v.boolean(),
    schoolId: v.id("schools"),
    adminEmail: v.string(),
  }),
  handler: async (
    ctx,
    args
  ): Promise<{
    success: boolean;
    schoolId: Id<"schools">;
    adminEmail: string;
  }> => {
    const platformAdmin = await ctx.runQuery(
      internal.functions.platform.auth.requirePlatformAdminInternal,
      {}
    );

    const nameFields = resolveStoredUserNameFields({ name: args.adminName, firstName: args.firstName, middleName: args.middleName, lastName: args.lastName });
    const adminName = nameFields.name;
    const adminEmail = args.adminEmail.trim().toLowerCase();
    const adminPassword = args.adminPassword;

    if (!adminName) {
      throw new ConvexError("Admin name is required");
    }

    if (!adminEmail) {
      throw new ConvexError("Admin email is required");
    }

    if (!adminPassword || adminPassword.length < 8) {
      throw new ConvexError("Password must be at least 8 characters");
    }

    const authIssuer = getBetterAuthIssuer();
    const authId = await provisionSchoolAdminAuthUser(ctx, {
      adminEmail,
      adminName,
      adminPassword,
    });
    const authTokenIdentifier = `${authIssuer}|${authId}`;

    // Call internal mutation to create user row and transition school.
    try {
      return await ctx.runMutation(
        internal.functions.platform.index.assignSchoolAdminInternal,
        {
          schoolId: args.schoolId,
          adminName,
          firstName: nameFields.firstName, middleName: nameFields.middleName, lastName: nameFields.lastName,
          adminEmail,
          authId,
          authTokenIdentifier,
          actorEmail: platformAdmin.email,
          startingAuthority: args.startingAuthority,
          displayTitle: args.displayTitle,
        }
      );
    } catch (error) {
      const authUsage = await ctx.runQuery(
        internal.functions.platform.index.inspectProvisioningAuthIdInternal,
        { authId },
      ).catch(() => {
        throw new ConvexError(
          "School administrator provisioning needs operator reconciliation; the authentication account state could not be verified",
        );
      });
      if (authUsage.schoolUserId || authUsage.platformAdminId) {
        throw new ConvexError(
          "School administrator provisioning needs operator reconciliation; the authentication account remains linked",
        );
      }
      const cleanupStatus = await cleanupProvisionedSchoolAdminAuthUser(ctx, {
        authId,
        adminEmail,
      }).catch(() => {
        throw new ConvexError(
          "School administrator provisioning needs operator reconciliation; the authentication rollback could not be verified",
        );
      });
      if (cleanupStatus === "email_conflict") {
        throw new ConvexError(
          "School administrator provisioning needs operator reconciliation; the email now belongs to a different authentication account",
        );
      }
      if (error instanceof ConvexError) throw error;
      throw new ConvexError(
        "School administrator provisioning failed after the authentication account was rolled back",
      );
    }
  },
});

/**
 * Mutation: Update modular feature toggles for a school.
 * Platform-admin only.
 */
export const updateSchoolFeatures = mutation({
  args: {
    schoolId: v.id("schools"),
    features: schoolModuleFeaturesInputValidator,
  },
  handler: async (ctx, args) => {
    await getAuthenticatedPlatformAdmin(ctx);

    const school = await ctx.db.get(args.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }

    const existing = resolveSchoolModuleFeatures(school.features);
    await ctx.db.patch(args.schoolId, {
      features: resolveSchoolModuleFeatures({
        ...existing,
        ...Object.fromEntries(
          Object.entries(args.features).filter(([, value]) => value !== undefined),
        ),
      }),
      updatedAt: Date.now(),
    });

    return { success: true };
  },
});

export const inspectSchoolAdminIdentityInternal = internalQuery({
  args: {
    schoolId: v.id("schools"),
    userId: v.id("users"),
  },
  returns: v.object({
    userId: v.id("users"),
    authId: v.string(),
    email: v.string(),
  }),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (
      !user ||
      user.schoolId !== args.schoolId ||
      user.isArchived ||
      (user.role !== "admin" && user.isSchoolAdmin !== true)
    ) {
      throw new ConvexError("Active school administrator not found");
    }
    return { userId: user._id, authId: user.authId, email: user.email };
  },
});

export const reconcileSchoolAdminIdentityInternal = internalMutation({
  args: {
    userId: v.id("users"),
    authTokenIdentifier: v.string(),
  },
  returns: v.id("persons"),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) throw new ConvexError("School administrator not found");
    return await ensureVerifiedSchoolAdminIdentity(
      ctx,
      user,
      args.authTokenIdentifier,
    );
  },
});

export const reconcileSchoolAdminIdentity = action({
  args: {
    schoolId: v.id("schools"),
    userId: v.id("users"),
  },
  returns: v.object({ personId: v.id("persons") }),
  handler: async (ctx, args): Promise<{ personId: Id<"persons"> }> => {
    await ctx.runQuery(
      internal.functions.platform.auth.requirePlatformAdminInternal,
      {},
    );
    const admin = await ctx.runQuery(
      internal.functions.platform.index.inspectSchoolAdminIdentityInternal,
      args,
    );

    const auth = createAuth(ctx);
    const authContext = await auth.$context;
    const existingAuth = (await authContext.internalAdapter.findUserByEmail(
      admin.email.trim().toLowerCase(),
      { includeAccounts: false },
    )) as { user: { id: string } } | null;
    if (!existingAuth?.user || existingAuth.user.id !== admin.authId) {
      throw new ConvexError(
        "Administrator authentication account requires manual review",
      );
    }

    const personId = await ctx.runMutation(
      internal.functions.platform.index.reconcileSchoolAdminIdentityInternal,
      {
        userId: admin.userId,
        authTokenIdentifier: getBetterAuthTokenIdentifier(admin.authId),
      },
    );
    return { personId };
  },
});

async function validateSchoolAdminEmailUpdate(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    userId: Id<"users">;
    expectedEmail: string;
    newEmail: string;
  },
): Promise<Doc<"users">> {
  const user = await ctx.db.get(args.userId);
  if (
    !user ||
    user.schoolId !== args.schoolId ||
    user.isArchived ||
    (user.role !== "admin" && user.isSchoolAdmin !== true) ||
    normalizeEmail(user.email) !== normalizeEmail(args.expectedEmail)
  ) {
    throw new ConvexError("Administrator identity changed during the update");
  }

  const conflictingUsers = await ctx.db
    .query("users")
    .withIndex("by_email", (q) => q.eq("email", args.newEmail))
    .take(2);
  if (conflictingUsers.some((candidate) => candidate._id !== user._id)) {
    throw new ConvexError("An account with this email already exists");
  }
  const conflictingPlatformAdmin = await ctx.db
    .query("platformAdmins")
    .withIndex("by_email", (q) => q.eq("email", args.newEmail))
    .first();
  const conflictingPerson = await ctx.db
    .query("persons")
    .withIndex("by_email", (q) => q.eq("email", args.newEmail))
    .first();
  if (
    conflictingPlatformAdmin ||
    (conflictingPerson && conflictingPerson._id !== user.personId)
  ) {
    throw new ConvexError("An account with this email already exists");
  }
  return user;
}

export const reserveSchoolAdminEmailUpdateInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    userId: v.id("users"),
    expectedEmail: v.string(),
    newEmail: v.string(),
    actorEmail: v.string(),
  },
  returns: v.id("schoolAdminEmailUpdateReservations"),
  handler: async (ctx, args) => {
    const user = await validateSchoolAdminEmailUpdate(ctx, args);
    const existing = await ctx.db
      .query("schoolAdminEmailUpdateReservations")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .unique();
    if (existing?.status === "manual_review") {
      throw new ConvexError("Administrator email update requires manual review");
    }
    if (existing) {
      throw new ConvexError("Administrator email update is already in progress");
    }

    const now = Date.now();
    return await ctx.db.insert("schoolAdminEmailUpdateReservations", {
      schoolId: args.schoolId,
      userId: user._id,
      authId: user.authId,
      expectedEmail: normalizeEmail(args.expectedEmail),
      newEmail: normalizeEmail(args.newEmail),
      actorEmail: normalizeEmail(args.actorEmail),
      status: "reserved",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const finalizeSchoolAdminEmailUpdateInternal = internalMutation({
  args: { reservationId: v.id("schoolAdminEmailUpdateReservations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.status !== "reserved") {
      throw new ConvexError("Administrator email update reservation is no longer valid");
    }
    const user = await validateSchoolAdminEmailUpdate(ctx, reservation);
    if (user.authId !== reservation.authId) {
      throw new ConvexError("Administrator identity changed during the update");
    }

    const now = Date.now();
    await ctx.db.patch(user._id, { email: reservation.newEmail, updatedAt: now });
    if (user.personId) {
      const person = await ctx.db.get(user.personId);
      if (!person) throw new ConvexError("Administrator identity requires manual review");
      await ctx.db.patch(person._id, { email: reservation.newEmail, updatedAt: now });
    }
    await recordAuditEventHelper(ctx, {
      schoolId: reservation.schoolId,
      actorKind: "platform_admin",
      actorEmailSnapshot: reservation.actorEmail,
      module: "auth",
      action: "school_admin_email_changed",
      targetType: "user",
      targetId: String(user._id),
      outcome: "success",
      safeSummary: "A platform administrator changed a school administrator email address.",
      beforeSummary: maskEmail(reservation.expectedEmail),
      afterSummary: maskEmail(reservation.newEmail),
      alertTier: "tier2_warn",
    });
    await ctx.db.delete(args.reservationId);
    return null;
  },
});

export const releaseSchoolAdminEmailUpdateInternal = internalMutation({
  args: { reservationId: v.id("schoolAdminEmailUpdateReservations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.status !== "reserved") {
      throw new ConvexError("Administrator email update reservation is no longer valid");
    }
    await ctx.db.delete(args.reservationId);
    return null;
  },
});

export const markSchoolAdminEmailUpdateForManualReviewInternal = internalMutation({
  args: { reservationId: v.id("schoolAdminEmailUpdateReservations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) return null;
    await ctx.db.patch(args.reservationId, {
      status: "manual_review",
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const updateSchoolAdminEmail = action({
  args: {
    schoolId: v.id("schools"),
    userId: v.id("users"),
    newEmail: v.string(),
  },
  returns: v.object({ success: v.literal(true), requiresEmailVerification: v.literal(true) }),
  handler: async (ctx, args): Promise<{ success: true; requiresEmailVerification: true }> => {
    const operator = await ctx.runQuery(
      internal.functions.platform.auth.requirePlatformAdminInternal,
      {},
    );
    const admin = await ctx.runQuery(
      internal.functions.platform.index.inspectSchoolAdminIdentityInternal,
      { schoolId: args.schoolId, userId: args.userId },
    );
    const newEmail = normalizeEmail(args.newEmail);
    const currentEmail = normalizeEmail(admin.email);
    if (!isValidEmail(newEmail)) {
      throw new ConvexError("Enter a valid email address");
    }
    if (newEmail === currentEmail) return { success: true, requiresEmailVerification: true };

    const auth = createAuth(ctx);
    const authContext = await auth.$context;
    const currentAuth = (await authContext.internalAdapter.findUserByEmail(
      currentEmail,
      { includeAccounts: false },
    )) as { user: { id: string; emailVerified?: boolean } } | null;
    if (!currentAuth?.user || currentAuth.user.id !== admin.authId) {
      throw new ConvexError("Administrator authentication account requires manual review");
    }
    const conflictingAuth = (await authContext.internalAdapter.findUserByEmail(
      newEmail,
      { includeAccounts: false },
    )) as { user: { id: string } } | null;
    if (conflictingAuth?.user && conflictingAuth.user.id !== admin.authId) {
      throw new ConvexError("An account with this email already exists");
    }

    await applySchoolAdminEmailUpdate(
      currentEmail,
      currentAuth.user.emailVerified === true,
      newEmail,
      {
        acquireReservation: async () =>
          await ctx.runMutation(
            internal.functions.platform.index.reserveSchoolAdminEmailUpdateInternal,
            {
              schoolId: args.schoolId,
              userId: args.userId,
              expectedEmail: currentEmail,
              newEmail,
              actorEmail: operator.email,
            },
          ),
        updateAuthEmail: async (email, emailVerified) => {
          await authContext.internalAdapter.updateUser(admin.authId, {
            email,
            emailVerified,
          });
        },
        // Let Better Auth create the verification token through its configured sender.
        sendVerificationEmail: async () => {
          await auth.api.sendVerificationEmail({
            body: { email: newEmail, callbackURL: "/sign-in" },
          });
        },
        revokeSessions: async () => {
          await authContext.internalAdapter.deleteSessions(admin.authId);
        },
        synchronizeCanonicalRecords: async (reservationId) => {
          await ctx.runMutation(
            internal.functions.platform.index.finalizeSchoolAdminEmailUpdateInternal,
            { reservationId },
          );
        },
        releaseReservation: async (reservationId) => {
          await ctx.runMutation(
            internal.functions.platform.index.releaseSchoolAdminEmailUpdateInternal,
            { reservationId },
          );
        },
        markReservationForManualReview: async (reservationId) => {
          await ctx.runMutation(
            internal.functions.platform.index.markSchoolAdminEmailUpdateForManualReviewInternal,
            { reservationId },
          );
        },
      },
    );
    return { success: true, requiresEmailVerification: true };
  },
});

export const findSchoolAdminAuthIdInternal = internalQuery({
  args: { schoolId: v.id("schools") },
  returns: v.union(
    v.object({
      userId: v.id("users"),
      authId: v.string(),
      email: v.string(),
      name: v.string(),
    }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const leadership = await ctx.db
      .query("schoolAdminLeadership")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .first();

    let adminUser = leadership?.leadAdminUserId
      ? await ctx.db.get(leadership.leadAdminUserId)
      : null;

    if (!adminUser || adminUser.isArchived) {
      adminUser = await ctx.db
        .query("users")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .filter((q) =>
          q.and(
            q.eq(q.field("role"), "admin"),
            q.neq(q.field("isArchived"), true)
          )
        )
        .first();
    }

    if (!adminUser) return null;

    return {
      userId: adminUser._id,
      authId: adminUser.authId,
      email: adminUser.email,
      name: adminUser.name,
    };
  },
});

/**
 * Action: Platform Super Admin resets the password for any school admin.
 * Platform-admin only.
 */
export const resetSchoolAdminPassword = action({
  args: {
    schoolId: v.id("schools"),
    newPassword: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    adminEmail: v.string(),
    adminName: v.string(),
  }),
  handler: async (
    ctx,
    args
  ): Promise<{
    success: boolean;
    adminEmail: string;
    adminName: string;
  }> => {
    await ctx.runQuery(
      internal.functions.platform.auth.requirePlatformAdminInternal,
      {}
    );

    if (!args.newPassword || args.newPassword.length < 8) {
      throw new ConvexError("Password must be at least 8 characters");
    }

    const admin = await ctx.runQuery(
      internal.functions.platform.index.findSchoolAdminAuthIdInternal,
      { schoolId: args.schoolId }
    );

    if (!admin) {
      throw new ConvexError("No administrator account found for this school");
    }

    const auth = createAuth(ctx);
    const authContext = await auth.$context;
    const passwordHash = await authContext.password.hash(args.newPassword);

    const existingAuth = (await authContext.internalAdapter.findUserByEmail(
      admin.email.trim().toLowerCase(),
      { includeAccounts: true }
    )) as { user: { id: string }; accounts?: Array<{ id: string }> } | null;

    if (existingAuth?.accounts?.length) {
      await authContext.internalAdapter.updatePassword(admin.authId, passwordHash);
    } else {
      await authContext.internalAdapter.linkAccount({
        userId: admin.authId,
        providerId: "credential",
        accountId: admin.authId,
        password: passwordHash,
      });
    }

    await authContext.internalAdapter.deleteSessions(admin.authId);

    return {
      success: true,
      adminEmail: admin.email,
      adminName: admin.name,
    };
  },
});

export const setSchoolStatus = mutation({
  args: {
    schoolId: v.id("schools"),
    status: v.union(v.literal("active"), v.literal("suspended")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await getAuthenticatedPlatformAdmin(ctx);

    const school = await ctx.db.get(args.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }

    await ctx.db.patch(args.schoolId, {
      status: args.status,
      updatedAt: Date.now(),
    });

    return null;
  },
});

