import {
  assertStorageUnclaimed,
  getSchoolReportAssetUrls,
  getUnboundStorageUrl,
  isSharedActiveGroupLogo,
  secureUploadUnavailable,
  storageClaimedOnlyBy,
  type SchoolReportAssetKind,
} from "./assetStorageBoundary";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "../../_generated/server";
import { internal } from "../../_generated/api";
import { ConvexError, v } from "convex/values";
import {
  getAuthenticatedSchoolMembership,
  resolveActiveMembership,
  resolveCanonicalDefaultSchoolId,
  resolveLegacyViewer,
} from "./auth";
import { DEFAULT_REPORT_AUTHORITY_TITLE, REPORT_AUTHORITY_TITLE_MAX_LENGTH, REPORT_AUTHORITY_TITLE_MIN_LENGTH } from "@school/shared/report-authority";
import { recordAuditEventHelper } from "./audit";
import { normalizeHumanName } from "@school/shared/name-format";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import { schoolModuleFeaturesValidator } from "../foundation/moduleAccess";
import { schoolThemeValidator as schoolBrandingThemeValidator } from "../foundation/brandingContract";
import { hasActiveGroupBranding, resolveEffectiveTheme } from "./groupSettings";
import { requireCapability } from "./rbac";
import {
  cleanEmailDisplayName, DEFAULT_RELEASE_TIME, DEFAULT_SCHOOL_TIMEZONE,
  formatEmailFrom, normalizeDeliverableEmail, resolveConfiguredEmailSender, schoolSender,
} from "./emailSender";

export const schoolFeaturesValidator = schoolModuleFeaturesValidator;

export const reportCardTemplateIdValidator = v.union(
  v.literal("classic"),
  v.literal("modern"),
);

export const schoolBrandingSummaryValidator = v.object({
  schoolId: v.id("schools"),
  groupId: v.optional(v.id("schoolGroups")),
  name: v.string(),
  slug: v.string(),
  status: v.optional(v.union(v.literal("pending"), v.literal("active"), v.literal("suspended"))),
  logoUrl: v.union(v.string(), v.null()),
  logoUpdatedAt: v.optional(v.number()),
  headTeacherName: v.optional(v.string()),
  reportAuthorityTitle: v.optional(v.string()),
  headTeacherSignatureUrl: v.union(v.string(), v.null()),
  schoolStampUrl: v.union(v.string(), v.null()),
  reportCardTemplateId: v.optional(reportCardTemplateIdValidator),
  motto: v.optional(v.string()),
  theme: schoolBrandingThemeValidator,
  contactEmail: v.optional(v.string()),
  contactPhone: v.optional(v.string()),
  address: v.optional(v.string()),
  timezone: v.string(),
  defaultReleaseTime: v.string(),
  commsSenderDisplayName: v.optional(v.string()),
  features: schoolFeaturesValidator,
});

function fallbackTheme(theme?: { primaryColor: string; accentColor: string }) {
  return {
    primaryColor: theme?.primaryColor || "#0f172a",
    accentColor: theme?.accentColor || "#2563eb",
  };
}

export const getCurrentSchoolBranding = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.union(schoolBrandingSummaryValidator, v.null()),
  handler: async (ctx, args) => {
    try {
      if (!(await ctx.auth.getUserIdentity())) {
        return null;
      }
      const canonicalDefaultSchoolId = args.schoolId
        ? null
        : await resolveCanonicalDefaultSchoolId(ctx);
      const defaultUser =
        args.schoolId || canonicalDefaultSchoolId
          ? null
          : await resolveLegacyViewer(ctx);
      const schoolId =
        args.schoolId ?? canonicalDefaultSchoolId ?? defaultUser?.schoolId;
      if (!schoolId) {
        return null;
      }
      const context = await resolveActiveMembership(ctx, schoolId, {
        allowSuspended: !args.schoolId,
      });
      if (context.isPlatformAdmin) {
        return null;
      }
      if (context.userId) {
        const user = await ctx.db.get(context.userId);
        if (user?.isArchived) {
          return null;
        }
      }
      const school = await ctx.db.get(schoolId);
      if (!school) {
        return null;
      }

      const effectiveTheme = await resolveEffectiveTheme(ctx, school);
      const groupLink = await ctx.db
        .query("schoolGroupBranches")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .unique();
      const group = groupLink ? await ctx.db.get(groupLink.groupId) : null;
      let logoUrl: string | null = null;
      if (school.logoStorageId) {
        try {
          logoUrl = await getUnboundStorageUrl(ctx, school.logoStorageId);
        } catch {
          // An unsafe legacy logo must stay hidden without denying the school workspace.
        }
      }
      let reportAssetUrls: Awaited<ReturnType<typeof getSchoolReportAssetUrls>> = {
        headTeacherSignatureUrl: null, schoolStampUrl: null,
      };
      if (school.headTeacherSignatureStorageId || school.schoolStampStorageId) {
        try {
          await requireCapability(ctx, schoolId, ["settings.general.view", "settings.general.edit", "settings.branding.manage"]);
          reportAssetUrls = await getSchoolReportAssetUrls(ctx, schoolId, school);
        } catch {
          // Sign-off images are available in settings and authorized reports, not general branding.
        }
      }
      return {
        schoolId,
        groupId: group?.status === "active" ? group._id : undefined,
        name: normalizeHumanName(school.name),
        slug: school.slug,
        status: school.status ?? "active",
        logoUrl,
        logoUpdatedAt: logoUrl ? school.logoUpdatedAt ?? school.updatedAt : undefined,
        headTeacherName: school.headTeacherName,
        reportAuthorityTitle: school.reportAuthorityTitle?.trim() || DEFAULT_REPORT_AUTHORITY_TITLE,
        ...reportAssetUrls,
        reportCardTemplateId: school.reportCardTemplateId ?? "classic",
        motto: school.motto,
        theme: fallbackTheme(effectiveTheme.theme),
        contactEmail: school.contactEmail,
        contactPhone: school.contactPhone,
        address: school.address,
        timezone: school.timezone ?? DEFAULT_SCHOOL_TIMEZONE,
        defaultReleaseTime: school.defaultReleaseTime ?? DEFAULT_RELEASE_TIME,
        commsSenderDisplayName: school.commsSenderDisplayName,
        features: resolveSchoolModuleFeatures(school.features),
      };
    } catch {
      return null;
    }
  },
});

export const getSchoolCommsSettings = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.object({
    schoolId: v.id("schools"), schoolName: v.string(), timezone: v.string(), defaultReleaseTime: v.string(),
    commsSenderDisplayName: v.optional(v.string()), contactEmail: v.optional(v.string()),
    configuredFromEmail: v.union(v.string(), v.null()), configuredFromDomain: v.union(v.string(), v.null()),
    emailConfigured: v.boolean(), effectiveFromPreview: v.union(v.string(), v.null()), effectiveReplyTo: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const { schoolId } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    await requireCapability(ctx, schoolId, [
      "settings.general.view", "settings.general.edit", "comms.parents.send", "comms.outbox.view", "academic.report_cards.publish_final",
    ]);
    const school = await ctx.db.get(schoolId);
    if (!school) throw new ConvexError("School not found");
    const { address, apiKey, portalBaseUrl } = resolveConfiguredEmailSender();
    const { fromDisplayName, replyToEmail } = schoolSender(school);
    return {
      schoolId, schoolName: school.name,
      timezone: school.timezone ?? DEFAULT_SCHOOL_TIMEZONE,
      defaultReleaseTime: school.defaultReleaseTime ?? DEFAULT_RELEASE_TIME,
      commsSenderDisplayName: school.commsSenderDisplayName, contactEmail: school.contactEmail,
      configuredFromEmail: address ?? null,
      configuredFromDomain: address?.split("@")[1] ?? null,
      emailConfigured: Boolean(address && apiKey && portalBaseUrl),
      effectiveFromPreview: address ? formatEmailFrom(address, fromDisplayName) : null,
      effectiveReplyTo: replyToEmail ?? null,
    };
  },
});

export const updateSchoolCommsSettings = mutation({
  args: {
    schoolId: v.optional(v.id("schools")), timezone: v.string(), defaultReleaseTime: v.string(),
    commsSenderDisplayName: v.optional(v.string()), contactEmail: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { schoolId } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    await requireCapability(ctx, schoolId, "settings.general.edit");
    const timezone = args.timezone.trim();
    try {
      // Some runtimes also accept fixed UTC offsets, which are not IANA names.
      if (!/^[a-z]/i.test(timezone)) throw new RangeError("Expected an IANA timezone");
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      throw new ConvexError("Choose a valid IANA timezone, such as Africa/Lagos");
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(args.defaultReleaseTime)) {
      throw new ConvexError("Enter the default release time in 24-hour HH:MM format");
    }
    const contactEmail = normalizeDeliverableEmail(args.contactEmail);
    if (args.contactEmail?.trim() && !contactEmail) throw new ConvexError("Enter a valid contact email address");
    await ctx.db.patch(schoolId, {
      timezone, defaultReleaseTime: args.defaultReleaseTime,
      ...(args.commsSenderDisplayName !== undefined && { commsSenderDisplayName: cleanEmailDisplayName(args.commsSenderDisplayName) || undefined }),
      ...(args.contactEmail !== undefined && { contactEmail }),
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const updateSchoolProfile = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    name: v.string(),
    headTeacherName: v.optional(v.string()),
    reportAuthorityTitle: v.optional(v.string()),
    reportCardTemplateId: v.optional(reportCardTemplateIdValidator),
    motto: v.optional(v.string()),
    theme: v.optional(schoolBrandingThemeValidator),
    contactEmail: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    address: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { schoolId, userId } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: ["settings.general.edit", "settings.branding.manage"],
      });
    // ANY semantics (either capability suffices), matching requireCapability
    // and the membership check above. ALL would lock out single-capability
    // holders with no security gain here.
    await requireCapability(ctx, schoolId, [
      "settings.general.edit",
      "settings.branding.manage",
    ]);

    const trimmedName = args.name.trim();
    if (!trimmedName) {
      throw new ConvexError("School name is required");
    }
    const school = await ctx.db.get(schoolId);
    if (!school) throw new ConvexError("School not found");
    const name = trimmedName === normalizeHumanName(school.name) ? school.name : trimmedName;
    const profileChanged =
      name !== school.name ||
      (args.motto?.trim() || undefined) !== school.motto ||
      (args.contactEmail !== undefined &&
        (args.contactEmail.trim() || undefined) !== school.contactEmail) ||
      (args.contactPhone?.trim() || undefined) !== school.contactPhone ||
      (args.address?.trim() || undefined) !== school.address;
    if (profileChanged) {
      await requireCapability(ctx, schoolId, "settings.general.edit");
    }
    if (args.theme) {
      await requireCapability(ctx, schoolId, "settings.branding.manage");
    }
    if (
      args.reportCardTemplateId !== undefined &&
      args.reportCardTemplateId !== (school.reportCardTemplateId ?? "classic")
    ) {
      await requireCapability(ctx, schoolId, "settings.branding.manage");
    }
    const reportAuthorityTitle = args.reportAuthorityTitle?.trim() || undefined;
    if (reportAuthorityTitle && (reportAuthorityTitle.length < REPORT_AUTHORITY_TITLE_MIN_LENGTH ||
      reportAuthorityTitle.length > REPORT_AUTHORITY_TITLE_MAX_LENGTH || /[\r\n]/.test(reportAuthorityTitle))) {
      throw new ConvexError("Enter a report authority title of 2 to 60 characters on one line.");
    }
    const titleActor = args.reportAuthorityTitle !== undefined && reportAuthorityTitle !== school.reportAuthorityTitle
      ? await requireCapability(ctx, schoolId, "settings.branding.manage") : null;
    const groupBrandingControlled = args.theme
      ? await hasActiveGroupBranding(ctx, schoolId)
      : false;
    if (args.theme && groupBrandingControlled) {
      const effectiveTheme = (await resolveEffectiveTheme(ctx, school)).theme;
      if (
        args.theme.primaryColor.toLowerCase() !== effectiveTheme.primaryColor.toLowerCase() ||
        args.theme.accentColor.toLowerCase() !== effectiveTheme.accentColor.toLowerCase()
      ) {
        throw new ConvexError(
          "School group branding must be changed through the branch branding controls",
        );
      }
    }

    await ctx.db.patch(schoolId, {
      name,
      ...(args.headTeacherName !== undefined ? { headTeacherName: args.headTeacherName.trim() || undefined } : {}),
      ...(titleActor ? { reportAuthorityTitle } : {}),
      ...(args.reportCardTemplateId !== undefined ? { reportCardTemplateId: args.reportCardTemplateId } : {}),
      motto: args.motto?.trim() || undefined,
      ...(args.theme && !groupBrandingControlled ? { theme: args.theme } : {}),
      ...(args.contactEmail !== undefined
        ? { contactEmail: args.contactEmail.trim() || undefined }
        : {}),
      contactPhone: args.contactPhone?.trim() || undefined,
      address: args.address?.trim() || undefined,
      updatedAt: Date.now(),
    });
    if (titleActor) {
      await recordAuditEventHelper(ctx, {
        schoolId, actorKind: "user", actorPersonId: titleActor.personId, actorMembershipId: titleActor.membershipId,
        actorEmailSnapshot: (await ctx.db.get("users", userId))?.email ?? "School staff",
        module: "settings", action: "report_authority_title.update", targetType: "schools", targetId: schoolId,
        outcome: "success", safeSummary: reportAuthorityTitle ? "Changed report authority title" : "Reset report authority title",
      });
    }

    return null;
  },
});

export const generateSchoolLogoUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const { schoolId } =
      await getAuthenticatedSchoolMembership(ctx, {
        capability: "settings.branding.manage",
      });
    await requireCapability(ctx, schoolId, "settings.branding.manage");
    return secureUploadUnavailable<string>();
  },
});

export const MAX_SCHOOL_IMAGE_BYTES = 768 * 1024;
const SCHOOL_LOGO_CONTENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export function detectSchoolImageContentType(bytes: Uint8Array): string | null {
  const matches = (...expected: number[]) =>
    expected.every((value, index) => bytes[index] === value);
  if (matches(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return "image/png";
  if (matches(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (
    matches(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";
  return null;
}

export const authorizeSchoolLogoUpload = internalQuery({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.object({
    schoolId: v.id("schools"),
    userId: v.id("users"),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: "settings.branding.manage",
      });
    await requireCapability(ctx, schoolId, "settings.branding.manage");
    return { schoolId, userId };
  },
});

export const applySchoolLogoUpload = internalMutation({
  args: {
    schoolId: v.id("schools"),
    userId: v.id("users"),
    logoStorageId: v.id("_storage"),
    logoFileName: v.string(),
    logoContentType: v.string(),
  },
  returns: v.object({
    deleteStorageId: v.optional(v.id("_storage")),
  }),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    const school = await ctx.db.get(args.schoolId);
    if (
      !user ||
      user.schoolId !== args.schoolId ||
      user.isArchived ||
      !school
    ) {
      throw new ConvexError("School branding access changed during upload");
    }
    // TOCTOU re-validation against the ambient uploader: the legacy admin
    // boolean was replaced so delegated branding managers are not authorized
    // at upload start and then rejected at apply time.
    await requireCapability(ctx, args.schoolId, "settings.branding.manage");
    await assertStorageUnclaimed(ctx, args.logoStorageId);

    let deleteStorageId: Id<"_storage"> | undefined;
    if (school.logoStorageId) {
      const issuedReportReference = await ctx.db
        .query("issuedReportCards")
        .withIndex("by_school_logo_storage", (q) =>
          q.eq("schoolLogoStorageId", school.logoStorageId),
        )
        .first();
      if (!issuedReportReference) {
        const exclusivelyOwned = await storageClaimedOnlyBy(
          ctx,
          school.logoStorageId,
          {
            purpose: "schoolLogo",
            ownerId: String(school._id),
          },
        );
        if (exclusivelyOwned) {
          deleteStorageId = school.logoStorageId;
        } else if (!(await isSharedActiveGroupLogo(ctx, school.logoStorageId))) {
          throw new ConvexError(
            "Storage object has conflicting ownership and cannot be replaced",
          );
        }
      }
    }

    const now = Date.now();
    await ctx.db.patch(args.schoolId, {
      logoStorageId: args.logoStorageId,
      logoFileName: args.logoFileName,
      logoContentType: args.logoContentType,
      logoUpdatedAt: now,
      updatedAt: now,
    });
    return { deleteStorageId };
  },
});

export const saveSchoolLogo = action({
  args: {
    schoolId: v.optional(v.id("schools")),
    bytes: v.bytes(),
    logoFileName: v.string(),
    logoContentType: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const authorization = await ctx.runQuery(
      internal.functions.academic.schoolBranding.authorizeSchoolLogoUpload,
      { schoolId: args.schoolId },
    );
    const fileName = args.logoFileName.trim();
    if (!fileName || fileName.length > 160) {
      throw new ConvexError("Use a logo file name between 1 and 160 characters");
    }
    if (
      args.bytes.byteLength === 0 ||
      args.bytes.byteLength > MAX_SCHOOL_IMAGE_BYTES
    ) {
      throw new ConvexError("School crests must be smaller than 768 KB");
    }
    if (
      !SCHOOL_LOGO_CONTENT_TYPES.includes(
        args.logoContentType as (typeof SCHOOL_LOGO_CONTENT_TYPES)[number],
      ) ||
      detectSchoolImageContentType(new Uint8Array(args.bytes)) !==
        args.logoContentType
    ) {
      throw new ConvexError("Use a valid PNG, JPEG, or WebP school crest");
    }

    const storageId = await ctx.storage.store(
      new Blob([args.bytes], { type: args.logoContentType }),
    );
    try {
      const result = await ctx.runMutation(
        internal.functions.academic.schoolBranding.applySchoolLogoUpload,
        {
          ...authorization,
          logoStorageId: storageId,
          logoFileName: fileName,
          logoContentType: args.logoContentType,
        },
      );
      if (result.deleteStorageId) {
        await ctx.storage.delete(result.deleteStorageId);
      }
      return null;
    } catch (error) {
      await ctx.storage.delete(storageId);
      throw error;
    }
  },
});

export const removeSchoolLogo = mutation({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { schoolId } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: "settings.branding.manage",
      });
    await requireCapability(ctx, schoolId, "settings.branding.manage");

    const school = await ctx.db.get(schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }

    let deleteStorageId: Id<"_storage"> | undefined;
    if (school.logoStorageId) {
      const issuedReportReference = await ctx.db
        .query("issuedReportCards")
        .withIndex("by_school_logo_storage", (q) => q.eq("schoolLogoStorageId", school.logoStorageId))
        .first();
      if (!issuedReportReference) {
        const exclusivelyOwned = await storageClaimedOnlyBy(
          ctx,
          school.logoStorageId,
          {
            purpose: "schoolLogo",
            ownerId: String(school._id),
          },
        );
        if (exclusivelyOwned) {
          deleteStorageId = school.logoStorageId;
        } else if (!(await isSharedActiveGroupLogo(ctx, school.logoStorageId))) {
          throw new ConvexError(
            "Storage object has conflicting ownership and cannot be removed",
          );
        }
      }
    }

    await ctx.db.patch(schoolId, {
      logoStorageId: undefined,
      logoFileName: undefined,
      logoContentType: undefined,
      logoUpdatedAt: undefined,
      updatedAt: Date.now(),
    });
    if (deleteStorageId) await ctx.storage.delete(deleteStorageId);

    return null;
  },
});

const reportAssetKindValidator = v.union(v.literal("head_teacher_signature"), v.literal("school_stamp"));

async function setSchoolReportAsset(
  ctx: MutationCtx,
  school: Doc<"schools">,
  assetKind: SchoolReportAssetKind,
  asset?: { storageId: Id<"_storage">; fileName: string; contentType: string },
) {
  const isSignature = assetKind === "head_teacher_signature";
  const previous = isSignature ? school.headTeacherSignatureStorageId : school.schoolStampStorageId;
  if (previous) {
    const issued = isSignature
      ? await ctx.db.query("issuedReportCards")
        .withIndex("by_head_teacher_signature_storage", (q) => q.eq("headTeacherSignatureStorageId", previous)).first()
      : await ctx.db.query("issuedReportCards")
        .withIndex("by_school_stamp_storage", (q) => q.eq("schoolStampStorageId", previous)).first();
    if (!issued) {
      const owned = await storageClaimedOnlyBy(ctx, previous, {
        ownerId: String(school._id),
        purpose: isSignature ? "schoolHeadTeacherSignature" : "schoolStamp",
      });
      if (!owned) throw new ConvexError("Storage object has conflicting ownership and cannot be changed");
      await ctx.storage.delete(previous);
    }
  }
  const now = Date.now();
  await ctx.db.patch("schools", school._id, {
    ...(isSignature ? {
      headTeacherSignatureStorageId: asset?.storageId,
      headTeacherSignatureFileName: asset?.fileName,
      headTeacherSignatureContentType: asset?.contentType,
      headTeacherSignatureUpdatedAt: asset ? now : undefined,
    } : {
      schoolStampStorageId: asset?.storageId,
      schoolStampFileName: asset?.fileName,
      schoolStampContentType: asset?.contentType,
      schoolStampUpdatedAt: asset ? now : undefined,
    }),
    updatedAt: now,
  });
}

export const applySchoolReportAsset = internalMutation({
  args: {
    schoolId: v.id("schools"),
    userId: v.id("users"),
    assetKind: reportAssetKindValidator,
    storageId: v.id("_storage"),
    fileName: v.string(),
    contentType: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { schoolId, userId, assetKind, ...asset }) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId, capability: "settings.branding.manage" });
    const school = await ctx.db.get("schools", schoolId);
    if (viewer.userId !== userId || !school) {
      throw new ConvexError("School branding access changed during upload");
    }
    await requireCapability(ctx, schoolId, "settings.branding.manage");
    await assertStorageUnclaimed(ctx, asset.storageId);
    await setSchoolReportAsset(ctx, school, assetKind, asset);
    return null;
  },
});

export const saveSchoolReportAsset = action({
  args: {
    schoolId: v.optional(v.id("schools")),
    assetKind: reportAssetKindValidator,
    bytes: v.bytes(),
    fileName: v.string(),
    contentType: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const authorization = await ctx.runQuery(
      internal.functions.academic.schoolBranding.authorizeSchoolLogoUpload,
      { schoolId: args.schoolId },
    );
    const fileName = args.fileName.trim();
    if (!fileName || fileName.length > 160) {
      throw new ConvexError("Use an image file name between 1 and 160 characters");
    }
    if (!args.bytes.byteLength || args.bytes.byteLength > MAX_SCHOOL_IMAGE_BYTES) {
      throw new ConvexError("Report card images must be no larger than 768 KB");
    }
    if (detectSchoolImageContentType(new Uint8Array(args.bytes)) !== args.contentType) {
      throw new ConvexError("Use a valid PNG, JPEG, or WebP image");
    }
    const storageId = await ctx.storage.store(new Blob([args.bytes], { type: args.contentType }));
    try {
      await ctx.runMutation(internal.functions.academic.schoolBranding.applySchoolReportAsset, {
        ...authorization,
        assetKind: args.assetKind,
        storageId,
        fileName,
        contentType: args.contentType,
      });
    } catch (error) {
      await ctx.storage.delete(storageId);
      throw error;
    }
    return null;
  },
});

export const removeSchoolReportAsset = mutation({
  args: { schoolId: v.optional(v.id("schools")), assetKind: reportAssetKindValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { schoolId } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId, capability: "settings.branding.manage",
    });
    await requireCapability(ctx, schoolId, "settings.branding.manage");
    const school = await ctx.db.get("schools", schoolId);
    if (!school) throw new ConvexError("School not found");
    await setSchoolReportAsset(ctx, school, args.assetKind);
    return null;
  },
});
