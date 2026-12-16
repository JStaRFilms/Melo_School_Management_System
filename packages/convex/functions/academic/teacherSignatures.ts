import { ConvexError, v } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { assertStorageClaimedOnlyBy, assertStorageUnclaimed, getSafeReportImageUrl } from "./assetStorageBoundary";
import { applyStorageAccounting } from "./assets";
import { recordAuditEventHelper } from "./audit";
import { getAuthenticatedSchoolMembership } from "./auth";
import { requireContractBoundStorageForUpload } from "./knowledgeUploadReadiness";
import { requireCapability } from "./rbac";
import { detectSchoolImageContentType, MAX_SCHOOL_IMAGE_BYTES } from "./schoolBranding";

const scope = { schoolId: v.id("schools"), teacherId: v.optional(v.id("users")) };
const assetFields = { storageId: v.id("_storage"), fileName: v.string(), contentType: v.string() };
type Scope = { schoolId: Id<"schools">; teacherId?: Id<"users"> };

async function authorize(ctx: QueryCtx, args: Scope) {
  const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
  if (viewer.schoolId !== args.schoolId) throw new ConvexError("School membership not found");
  const self = viewer.role === "teacher" && (!args.teacherId || args.teacherId === viewer.userId);
  const actor = self ? null : await requireCapability(ctx, args.schoolId, "staff.profiles.edit");
  const target = await ctx.db.get("users", args.teacherId ?? viewer.userId);
  if (!target || target.schoolId !== args.schoolId || target.isArchived ||
    (target.role !== "teacher" && target.role !== "staff")) {
    throw new ConvexError("Staff member not found");
  }
  return { target, actor, actorUser: await ctx.db.get("users", viewer.userId) };
}

export const get = query({
  args: scope,
  returns: v.union(v.object({ url: v.string(), fileName: v.optional(v.string()) }), v.null()),
  handler: async (ctx, args) => {
    const { target } = await authorize(ctx, args);
    const url = await getSafeReportImageUrl(ctx, target.signatureStorageId, { kind: "class_teacher_signature", schoolId: args.schoolId });
    return url ? { url, fileName: target.signatureFileName } : null;
  },
});

async function requireUploadCapacity(ctx: MutationCtx, schoolId: Id<"schools">, size: number) {
  const storage = await requireContractBoundStorageForUpload(ctx, schoolId, size);
  if (storage.availableBytes < size) throw new ConvexError("The school does not have enough storage for this image");
}

export const authorizeUpload = internalMutation({
  args: { ...scope, size: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await authorize(ctx, args);
    await requireUploadCapacity(ctx, args.schoolId, args.size);
    return null;
  },
});

// The active ownership index also covers retained signatures while report and user indexes are staged.
async function getClaim(ctx: QueryCtx, schoolId: Id<"schools">, storageId: Id<"_storage">) {
  const claim = await ctx.db.query("teacherSignatureAssets")
    .withIndex("by_storage", q => q.eq("storageId", storageId)).unique();
  if (!claim || claim.schoolId !== schoolId) throw new ConvexError("Signature ownership could not be verified");
  return claim;
}

export async function retainClassTeacherSignature(ctx: MutationCtx, schoolId: Id<"schools">, storageId?: Id<"_storage">) {
  if (!storageId) return;
  const claim = await getClaim(ctx, schoolId, storageId);
  // Runs in the same transaction as the first issued reference. Replacing a
  // signature can never race certification and delete a referenced image.
  if (!claim.retained) await ctx.db.patch("teacherSignatureAssets", claim._id, { retained: true });
}

async function removePrevious(ctx: MutationCtx, target: Doc<"users">) {
  const storageId = target.signatureStorageId;
  if (!storageId) return 0;
  const claim = await getClaim(ctx, target.schoolId, storageId);
  if (claim.userId !== target._id) throw new ConvexError("Signature ownership could not be verified");
  if (claim.retained) return 0;
  await assertStorageClaimedOnlyBy(ctx, storageId, { purpose: "classTeacherSignature", ownerId: claim._id });
  const metadata = await ctx.db.system.get("_storage", storageId);
  if (!metadata) throw new ConvexError("Signature file could not be found");
  await ctx.storage.delete(storageId);
  await ctx.db.delete("teacherSignatureAssets", claim._id);
  return metadata.size;
}

async function auditChange(ctx: MutationCtx, { target, actor, actorUser }: Awaited<ReturnType<typeof authorize>>, operation: "upload" | "replace" | "remove") {
  await recordAuditEventHelper(ctx, {
    schoolId: target.schoolId, actorKind: "user", actorEmailSnapshot: actorUser?.email ?? "School staff",
    actorPersonId: actor?.personId ?? actorUser?.personId, actorMembershipId: actor?.membershipId,
    module: "academic", action: `class_teacher_signature.${operation}`, targetType: "users", targetId: target._id,
    outcome: "success", safeSummary: `${operation === "upload" ? "Uploaded" : operation === "replace" ? "Replaced" : "Removed"} class teacher signature`,
  });
}

export const applyUpload = internalMutation({
  args: { ...scope, ...assetFields },
  returns: v.null(),
  handler: async (ctx, { storageId, fileName, contentType, ...args }) => {
    const authorization = await authorize(ctx, args);
    const { target } = authorization;
    const metadata = await ctx.db.system.get("_storage", storageId);
    if (!metadata || !metadata.size || metadata.size > MAX_SCHOOL_IMAGE_BYTES ||
      (metadata.contentType && metadata.contentType !== contentType)) {
      throw new ConvexError("Invalid signature image");
    }
    await requireUploadCapacity(ctx, args.schoolId, metadata.size);
    await assertStorageUnclaimed(ctx, storageId);
    const releasedBytes = await removePrevious(ctx, target);
    await ctx.db.insert("teacherSignatureAssets", { schoolId: args.schoolId, userId: target._id, storageId, retained: false });
    await ctx.db.patch("users", target._id, { signatureStorageId: storageId, signatureFileName: fileName,
      signatureContentType: contentType, signatureUpdatedAt: Date.now() });
    await applyStorageAccounting(ctx, args.schoolId, { active: metadata.size - releasedBytes });
    await auditChange(ctx, authorization, target.signatureStorageId ? "replace" : "upload");
    return null;
  },
});

export const save = action({
  args: { ...scope, bytes: v.bytes(), fileName: v.string(), contentType: v.string() },
  returns: v.null(),
  handler: async (ctx, { bytes, contentType, fileName, ...args }): Promise<null> => {
    const name = fileName.trim();
    if (!name || name.length > 160) throw new ConvexError("Use a file name between 1 and 160 characters");
    if (!bytes.byteLength || bytes.byteLength > MAX_SCHOOL_IMAGE_BYTES) throw new ConvexError("Choose an image no larger than 768 KB");
    if (detectSchoolImageContentType(new Uint8Array(bytes)) !== contentType) throw new ConvexError("Choose a valid PNG, JPEG or WebP image");
    // Like school report assets, only the server stores bytes. Generic upload
    // URLs cannot prove the school or caller that supplied the file.
    await ctx.runMutation(internal.functions.academic.teacherSignatures.authorizeUpload, { ...args, size: bytes.byteLength });
    const storageId = await ctx.storage.store(new Blob([bytes], { type: contentType }));
    try {
      await ctx.runMutation(internal.functions.academic.teacherSignatures.applyUpload, { ...args, storageId, fileName: name, contentType });
    } catch (error) {
      await ctx.storage.delete(storageId);
      throw error;
    }
    return null;
  },
});

export const remove = mutation({
  args: scope,
  returns: v.null(),
  handler: async (ctx, args) => {
    const authorization = await authorize(ctx, args);
    const { target } = authorization;
    if (!target.signatureStorageId) return null;
    const releasedBytes = await removePrevious(ctx, target);
    if (releasedBytes) await applyStorageAccounting(ctx, args.schoolId, { active: -releasedBytes });
    await ctx.db.patch("users", target._id, { signatureStorageId: undefined, signatureFileName: undefined,
      signatureContentType: undefined, signatureUpdatedAt: undefined });
    await auditChange(ctx, authorization, "remove");
    return null;
  },
});
