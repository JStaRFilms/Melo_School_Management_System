import { ConvexError } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

type Context = QueryCtx | MutationCtx;

export const SECURE_UPLOAD_UNAVAILABLE_MESSAGE =
  "Uploads unavailable: the current storage transport cannot prove tenant and caller provenance, reserve purchased quota before transfer, or guarantee abandoned-upload cleanup";

const STORAGE_OWNERSHIP_DENIAL_MESSAGES = new Set([
  "Storage object is already bound to an upload, asset, or compression candidate",
  "Storage object has conflicting ownership and cannot be served",
]);

export function isStorageOwnershipDenied(error: unknown): boolean {
  return (
    error instanceof ConvexError &&
    typeof error.data === "string" &&
    STORAGE_OWNERSHIP_DENIAL_MESSAGES.has(error.data)
  );
}

/**
 * Generic Convex upload URLs do not carry an authoritative school/caller/purpose
 * claim and cannot reserve or clean up bytes that never reach finalization.
 */
export function secureUploadUnavailable<T>(): T {
  throw new ConvexError(SECURE_UPLOAD_UNAVAILABLE_MESSAGE);
}

export function assertSecureUploadTransportAvailable(): void {
  secureUploadUnavailable<void>();
}

type StorageClaimPurpose =
  | "admissionsDocument"
  | "admissionsDocumentUploadIntent"
  | "schoolSiteAsset"
  | "schoolLogo"
  | "schoolHeadTeacherSignature"
  | "classTeacherSignature"
  | "schoolStamp"
  | "studentPhoto"
  | "knowledgeMaterial"
  | "knowledgeMaterialUploadIntent"
  | "knowledgeOcrJobReference"
  | "assetUploadIntent"
  | "schoolAsset"
  | "schoolAssetRollback"
  | "pdfCompressionCandidate"
  | "demoSeedCleanup"
  | "demoSeedRunLogoReference"
  | "demoSeedRunPortraitReference"
  | "importWorkspaceSource"
  | "issuedReportLogoReference"
  | "issuedReportSignatureReference"
  | "issuedReportStampReference"
  | "issuedReportPhotoReference";

export type ExpectedStorageClaim = {
  purpose: StorageClaimPurpose;
  ownerId: string;
};

export type CollectedStorageClaim = ExpectedStorageClaim & {
  schoolId: Id<"schools">;
  linkedOwnerId?: string;
};

const PRIMARY_CLAIM_LIMIT = 2;
const REFERENCE_CLAIM_LIMIT = 100;
const UNINDEXED_CLAIM_SCAN_LIMIT = 1000;
export const STORAGE_CLAIM_INVENTORY_LIMIT = 50;

async function collectIndexedStorageClaims(
  ctx: Context,
  storageId: Id<"_storage">,
  includeReportAssets: boolean,
): Promise<CollectedStorageClaim[]> {
  const reportAssets = includeReportAssets ? reportAssetReferences(ctx, storageId) : undefined;
  const teacherSignatures = await ctx.db.query("teacherSignatureAssets")
    .withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1);
  const [admissions, admissionsUploadIntents, siteAssets, schools, students, materials, knowledgeUploadIntents, intents, assets, rollbacks, candidates, cleanup, reportLogos, reportPhotos, schoolSignatures, schoolStamps, reportSignatures, reportStamps] = await Promise.all([
    ctx.db.query("admissionsDocuments").withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("admissionsDocumentUploadIntents").withIndex("by_storage_id", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("schoolSiteAssets").withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("schools").withIndex("by_logo_storage", q => q.eq("logoStorageId", storageId)).take(REFERENCE_CLAIM_LIMIT + 1),
    ctx.db.query("students").withIndex("by_photo_storage", q => q.eq("photoStorageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("knowledgeMaterials").withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("knowledgeMaterialUploadIntents").withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("assetUploadIntents").withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("schoolAssets").withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("schoolAssets").withIndex("by_rollback_storage", q => q.eq("rollbackStorageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("pdfCompressionCandidates").withIndex("by_candidate_storage", q => q.eq("candidateStorageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("demoSeedStorageCleanup").withIndex("by_storage", q => q.eq("storageId", storageId)).take(PRIMARY_CLAIM_LIMIT + 1),
    ctx.db.query("issuedReportCards").withIndex("by_school_logo_storage", q => q.eq("schoolLogoStorageId", storageId)).take(REFERENCE_CLAIM_LIMIT + 1),
    ctx.db.query("issuedReportCards").withIndex("by_student_photo_storage", q => q.eq("studentPhotoStorageId", storageId)).take(REFERENCE_CLAIM_LIMIT + 1),
    reportAssets?.signatures.take(PRIMARY_CLAIM_LIMIT + 1) ?? [],
    reportAssets?.stamps.take(PRIMARY_CLAIM_LIMIT + 1) ?? [],
    reportAssets?.issuedSignatures.take(REFERENCE_CLAIM_LIMIT + 1) ?? [],
    reportAssets?.issuedStamps.take(REFERENCE_CLAIM_LIMIT + 1) ?? [],
  ]);
  const primaryClaimSets = [admissions, admissionsUploadIntents, siteAssets, students, materials, knowledgeUploadIntents, intents, assets, rollbacks, candidates, cleanup, schoolSignatures, schoolStamps, teacherSignatures];
  const referenceClaimSets = [schools, reportLogos, reportPhotos, reportSignatures, reportStamps];
  if (primaryClaimSets.some((rows) => rows.length > PRIMARY_CLAIM_LIMIT) || referenceClaimSets.some((rows) => rows.length > REFERENCE_CLAIM_LIMIT)) {
    throw new ConvexError("Storage ownership inventory exceeds the reviewed bound");
  }
  return [
    ...admissions.map(row => ({ purpose: "admissionsDocument" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...admissionsUploadIntents.map(row => ({
      purpose: "admissionsDocumentUploadIntent" as const,
      ownerId: String(row._id),
      schoolId: row.schoolId,
      ...(row.status === "completed" && row.documentId ? { linkedOwnerId: String(row.documentId) } : {}),
    })),
    ...siteAssets.map(row => ({ purpose: "schoolSiteAsset" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...schools.map(row => ({ purpose: "schoolLogo" as const, ownerId: String(row._id), schoolId: row._id })),
    ...students.map(row => ({ purpose: "studentPhoto" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...materials.map(row => ({ purpose: "knowledgeMaterial" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...knowledgeUploadIntents.map(row => ({
      purpose: "knowledgeMaterialUploadIntent" as const,
      ownerId: String(row._id),
      schoolId: row.schoolId,
      ...(row.status === "completed" && row.materialId ? { linkedOwnerId: String(row.materialId) } : {}),
    })),
    ...intents.map(row => ({
      purpose: "assetUploadIntent" as const,
      ownerId: String(row._id),
      schoolId: row.schoolId,
      ...(row.status === "finalized" && row.assetId ? { linkedOwnerId: String(row.assetId) } : {}),
    })),
    ...assets.map(row => ({ purpose: "schoolAsset" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...rollbacks.map(row => ({ purpose: "schoolAssetRollback" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...candidates.map(row => ({ purpose: "pdfCompressionCandidate" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...cleanup.map(row => ({ purpose: "demoSeedCleanup" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...reportLogos.map(row => ({ purpose: "issuedReportLogoReference" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...reportPhotos.map(row => ({ purpose: "issuedReportPhotoReference" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...teacherSignatures.map(row => ({ purpose: "classTeacherSignature" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...schoolSignatures.map(row => ({ purpose: "schoolHeadTeacherSignature" as const, ownerId: String(row._id), schoolId: row._id })),
    ...schoolStamps.map(row => ({ purpose: "schoolStamp" as const, ownerId: String(row._id), schoolId: row._id })),
    ...reportSignatures.map(row => ({ purpose: "issuedReportSignatureReference" as const, ownerId: String(row._id), schoolId: row.schoolId })),
    ...reportStamps.map(row => ({ purpose: "issuedReportStampReference" as const, ownerId: String(row._id), schoolId: row.schoolId })),
  ];
}

/** Builds one bounded inventory and scans legacy, unindexed reference tables once. */
export async function collectStorageClaimInventory(
  ctx: Context,
  storageIds: Id<"_storage">[],
): Promise<ReadonlyMap<string, readonly CollectedStorageClaim[]>> {
  const uniqueStorageIds = [...new Map(storageIds.map((storageId) => [String(storageId), storageId])).values()];
  if (uniqueStorageIds.length > STORAGE_CLAIM_INVENTORY_LIMIT) {
    throw new ConvexError("Storage ownership inventory exceeds the reviewed bound");
  }
  if (uniqueStorageIds.length === 0) return new Map();

  // On legacy deployments without sign-off assets, prove all four index ranges
  // empty once instead of probing them for every file in a bulk inventory.
  const includeReportAssets = uniqueStorageIds.length === 1 || (await Promise.all([
    ctx.db.query("schools").withIndex("by_head_teacher_signature_storage", q => q.gt("headTeacherSignatureStorageId", undefined)).first(),
    ctx.db.query("schools").withIndex("by_school_stamp_storage", q => q.gt("schoolStampStorageId", undefined)).first(),
    ctx.db.query("issuedReportCards").withIndex("by_head_teacher_signature_storage", q => q.gt("headTeacherSignatureStorageId", undefined)).first(),
    ctx.db.query("issuedReportCards").withIndex("by_school_stamp_storage", q => q.gt("schoolStampStorageId", undefined)).first(),
  ])).some(Boolean);
  const [indexedClaims, demoRuns, importWorkspaces, ocrJobs] = await Promise.all([
    Promise.all(uniqueStorageIds.map((storageId) => collectIndexedStorageClaims(ctx, storageId, includeReportAssets))),
    ctx.db.query("demoSeedRuns").take(UNINDEXED_CLAIM_SCAN_LIMIT + 1),
    ctx.db.query("importWorkspaces").take(UNINDEXED_CLAIM_SCAN_LIMIT + 1),
    ctx.db.query("knowledgeOcrJobs").take(UNINDEXED_CLAIM_SCAN_LIMIT + 1),
  ]);
  if (demoRuns.length > UNINDEXED_CLAIM_SCAN_LIMIT || importWorkspaces.length > UNINDEXED_CLAIM_SCAN_LIMIT || ocrJobs.length > UNINDEXED_CLAIM_SCAN_LIMIT) {
    throw new ConvexError("Storage ownership inventory exceeds the reviewed bound");
  }

  const inventory = new Map<string, CollectedStorageClaim[]>();
  uniqueStorageIds.forEach((storageId, index) => inventory.set(String(storageId), indexedClaims[index] ?? []));
  for (const row of demoRuns) {
    const logoClaims = inventory.get(String(row.logoStorageId));
    if (logoClaims) {
      logoClaims.push({ purpose: "demoSeedRunLogoReference", ownerId: String(row._id), schoolId: row.schoolId });
    }
    for (const storageId of new Set(row.portraitStorageIds)) {
      const portraitClaims = inventory.get(String(storageId));
      if (portraitClaims) {
        portraitClaims.push({ purpose: "demoSeedRunPortraitReference", ownerId: String(row._id), schoolId: row.schoolId });
      }
    }
  }
  for (const workspace of importWorkspaces) {
    workspace.sourceFiles.forEach((source, index) => {
      inventory.get(String(source.storageId))?.push({
        purpose: "importWorkspaceSource",
        ownerId: `${String(workspace._id)}:${index}`,
        schoolId: workspace.schoolId,
      });
    });
  }
  for (const job of ocrJobs) {
    inventory.get(String(job.storageId))?.push({
      purpose: "knowledgeOcrJobReference",
      ownerId: String(job._id),
      schoolId: job.schoolId,
      linkedOwnerId: String(job.materialId),
    });
  }
  return inventory;
}

/** Every durable owner or historical reference must block destructive reuse. */
export async function collectStorageClaims(ctx: Context, storageId: Id<"_storage">): Promise<CollectedStorageClaim[]> {
  const inventory = await collectStorageClaimInventory(ctx, [storageId]);
  return [...(inventory.get(String(storageId)) ?? [])];
}

/** A new claim is allowed only when no owning record exists anywhere. */
export async function assertStorageUnclaimed(ctx: Context, storageId: Id<"_storage">) {
  if ((await collectStorageClaims(ctx, storageId)).length) {
    throw new ConvexError("Storage object is already bound to another owning purpose");
  }
}

/** Reports whether a destructive operation has exactly the expected ownership. */
export async function storageClaimedOnlyBy(
  ctx: Context,
  storageId: Id<"_storage">,
  expected: ExpectedStorageClaim,
): Promise<boolean> {
  const claims = await collectStorageClaims(ctx, storageId);
  const expectedClaims = claims.filter(
    claim => claim.purpose === expected.purpose && claim.ownerId === expected.ownerId,
  );
  const allowedClaims = claims.filter(claim =>
    (claim.purpose === expected.purpose && claim.ownerId === expected.ownerId) ||
    (expected.purpose === "admissionsDocument" && claim.purpose === "admissionsDocumentUploadIntent" && claim.linkedOwnerId === expected.ownerId) ||
    ((expected.purpose === "schoolAsset" || expected.purpose === "schoolAssetRollback") && claim.purpose === "assetUploadIntent" && claim.linkedOwnerId === expected.ownerId) ||
    (expected.purpose === "demoSeedCleanup" && claim.purpose === "demoSeedCleanup")
  );
  return expectedClaims.length === 1 && claims.length === allowedClaims.length;
}

/** Destructive operations must prove that no other current or legacy owner exists. */
export async function assertStorageClaimedOnlyBy(
  ctx: Context,
  storageId: Id<"_storage">,
  expected: ExpectedStorageClaim,
) {
  if (!(await storageClaimedOnlyBy(ctx, storageId, expected))) {
    throw new ConvexError("Storage object has conflicting ownership and cannot be deleted");
  }
}

/** Legacy readers remain available, but cannot serve asset-pipeline objects. */
export async function assertStorageNotBoundToAsset(ctx: Context, storageId: Id<"_storage">) {
  const claims = await Promise.all([
    ctx.db.query("assetUploadIntents").withIndex("by_storage", q => q.eq("storageId", storageId)).take(1),
    ctx.db.query("schoolAssets").withIndex("by_storage", q => q.eq("storageId", storageId)).take(1),
    ctx.db.query("schoolAssets").withIndex("by_rollback_storage", q => q.eq("rollbackStorageId", storageId)).take(1),
    ctx.db.query("pdfCompressionCandidates").withIndex("by_candidate_storage", q => q.eq("candidateStorageId", storageId)).take(1),
  ]);
  if (claims.some(rows => rows.length)) {
    throw new ConvexError("Storage object is already bound to an upload, asset, or compression candidate");
  }
}

export async function isSharedActiveGroupLogo(
  ctx: Context,
  storageId: Id<"_storage">,
): Promise<boolean> {
  const claims = await collectStorageClaims(ctx, storageId);
  const schools = await ctx.db
    .query("schools")
    .withIndex("by_logo_storage", (q) => q.eq("logoStorageId", storageId))
    .take(101);
  if (
    schools.length < 2 ||
    schools.length > 100 ||
    claims.some(
      (claim) =>
        claim.purpose !== "schoolLogo" &&
        claim.purpose !== "issuedReportLogoReference",
    )
  ) {
    return false;
  }
  const links = await Promise.all(
    schools.map((school) =>
      ctx.db
        .query("schoolGroupBranches")
        .withIndex("by_school", (q) => q.eq("schoolId", school._id))
        .unique(),
    ),
  );
  const groupIds = new Set(
    links.map((link) => link?.groupId).filter((groupId) => groupId !== undefined),
  );
  const [groupId] = groupIds;
  const group = groupIds.size === 1 && groupId
    ? await ctx.db.get(groupId)
    : null;
  return links.every((link) => link !== null) && group?.status === "active";
}

export type SchoolReportAssetKind = "head_teacher_signature" | "school_stamp";
type ReportAssetOwner = { kind: SchoolReportAssetKind | "class_teacher_signature"; schoolId: Id<"schools"> };

function reportAssetReferences(ctx: Context, storageId: Id<"_storage">) {
  return {
    signatures: ctx.db.query("schools").withIndex("by_head_teacher_signature_storage", q => q.eq("headTeacherSignatureStorageId", storageId)),
    stamps: ctx.db.query("schools").withIndex("by_school_stamp_storage", q => q.eq("schoolStampStorageId", storageId)),
    issuedSignatures: ctx.db.query("issuedReportCards").withIndex("by_head_teacher_signature_storage", q => q.eq("headTeacherSignatureStorageId", storageId)),
    issuedStamps: ctx.db.query("issuedReportCards").withIndex("by_school_stamp_storage", q => q.eq("schoolStampStorageId", storageId)),
  };
}

async function hasExpectedReportAssetOwner(ctx: Context, storageId: Id<"_storage">, owner: ReportAssetOwner) {
  const { signatures, stamps, issuedSignatures, issuedStamps } = reportAssetReferences(ctx, storageId);
  const isSignature = owner.kind === "head_teacher_signature";
  const issued = () => isSignature
    ? ctx.db.query("issuedReportCards").withIndex("by_head_teacher_signature_storage_id_and_school_id", q => q.eq("headTeacherSignatureStorageId", storageId))
    : ctx.db.query("issuedReportCards").withIndex("by_school_stamp_storage_id_and_school_id", q => q.eq("schoolStampStorageId", storageId));
  // The first and last school IDs prove tenant ownership without loading every
  // issued report. One school can reuse the same stamp on thousands of cards.
  const [schools, otherSchool, first, last, otherIssued, issuedLogo, issuedPhoto] = await Promise.all([
    (isSignature ? signatures : stamps).take(2),
    (isSignature ? stamps : signatures).first(),
    issued().first(),
    issued().order("desc").first(),
    (isSignature ? issuedStamps : issuedSignatures).first(),
    ctx.db.query("issuedReportCards").withIndex("by_school_logo_storage", q => q.eq("schoolLogoStorageId", storageId)).first(),
    ctx.db.query("issuedReportCards").withIndex("by_student_photo_storage", q => q.eq("studentPhotoStorageId", storageId)).first(),
  ]);
  return !otherSchool && !otherIssued && !issuedLogo && !issuedPhoto &&
    (schools.length === 0 || (schools.length === 1 && schools[0]._id === owner.schoolId)) &&
    (!first || (first.schoolId === owner.schoolId && last?.schoolId === owner.schoolId)) &&
    (schools.length === 1 || first !== null);
}

/** Read a legacy image, or a report asset from an already authorized school or issued report. */
export async function getUnboundStorageUrl(ctx: Context, storageId: Id<"_storage">, reportAssetOwner?: ReportAssetOwner) {
  await assertStorageNotBoundToAsset(ctx, storageId);
  const teacherSignatures = await ctx.db.query("teacherSignatureAssets")
    .withIndex("by_storage", q => q.eq("storageId", storageId)).take(2);
  if (reportAssetOwner?.kind === "class_teacher_signature") {
    const [signature] = teacherSignatures;
    if (teacherSignatures.length !== 1 || signature.schoolId !== reportAssetOwner.schoolId ||
      !(await storageClaimedOnlyBy(ctx, storageId, { purpose: "classTeacherSignature", ownerId: signature._id }))) {
      throw new ConvexError("Storage object has conflicting ownership and cannot be served");
    }
    return ctx.storage.getUrl(storageId);
  }
  if (teacherSignatures.length) throw new ConvexError("Storage object has conflicting ownership and cannot be served");
  const [schools, students, materials, admissions, siteAssets, cleanup] = await Promise.all([
    ctx.db.query("schools").withIndex("by_logo_storage", q => q.eq("logoStorageId", storageId)).take(101),
    ctx.db.query("students").withIndex("by_photo_storage", q => q.eq("photoStorageId", storageId)).take(2),
    ctx.db.query("knowledgeMaterials").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("admissionsDocuments").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("schoolSiteAssets").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("demoSeedStorageCleanup").withIndex("by_storage", q => q.eq("storageId", storageId)).take(1),
  ]);
  const claimCount = schools.length + students.length + materials.length + admissions.length + siteAssets.length;
  if (reportAssetOwner) {
    if (cleanup.length || claimCount || !(await hasExpectedReportAssetOwner(ctx, storageId, reportAssetOwner))) {
      throw new ConvexError("Storage object has conflicting ownership and cannot be served");
    }
    return ctx.storage.getUrl(storageId);
  }
  const reportClaims = await Promise.all(Object.values(reportAssetReferences(ctx, storageId)).map(query => query.first()));
  if (reportClaims.some(Boolean)) {
    throw new ConvexError("Storage object has conflicting ownership and cannot be served");
  }
  const acceptedApplicationPhotoReference =
    claimCount === 2 &&
    students.length === 1 &&
    admissions.length === 1 &&
    students[0].photoProvenance === "application_upload" &&
    students[0].photoSourceDocumentId === admissions[0]._id &&
    students[0].schoolId === admissions[0].schoolId;
  const acceptedGroupLogoReference =
    schools.length > 1 &&
    claimCount === schools.length &&
    (await isSharedActiveGroupLogo(ctx, storageId));
  if (
    cleanup.length ||
    (claimCount > 1 &&
      !acceptedApplicationPhotoReference &&
      !acceptedGroupLogoReference)
  ) {
    throw new ConvexError("Storage object has conflicting ownership and cannot be served");
  }
  return ctx.storage.getUrl(storageId);
}

export type ReportImageUrlCache = Map<string, Promise<string | null>>;

export async function getSafeReportImageUrl(
  ctx: Context,
  storageId?: Id<"_storage">,
  reportAssetOwner?: ReportAssetOwner,
  cache?: ReportImageUrlCache,
) {
  if (!storageId) return null;
  const key = cache
    ? `${reportAssetOwner?.kind ?? "legacy"}:${reportAssetOwner?.schoolId ?? ""}:${storageId}`
    : null;
  if (cache && key) {
    const cached = cache.get(key);
    if (cached) return cached;
  }
  const lookup = (async () => {
    try {
      return await getUnboundStorageUrl(ctx, storageId, reportAssetOwner);
    } catch (error) {
      if (isStorageOwnershipDenied(error)) return null;
      throw error;
    }
  })();
  if (cache && key) cache.set(key, lookup);
  return lookup;
}

export async function getSchoolReportAssetUrls(
  ctx: Context,
  schoolId: Id<"schools">,
  assets: Pick<Doc<"schools">, "headTeacherSignatureStorageId" | "schoolStampStorageId">,
  cache?: ReportImageUrlCache,
) {
  const [headTeacherSignatureUrl, schoolStampUrl] = await Promise.all([
    getSafeReportImageUrl(ctx, assets.headTeacherSignatureStorageId, { schoolId, kind: "head_teacher_signature" }, cache),
    getSafeReportImageUrl(ctx, assets.schoolStampStorageId, { schoolId, kind: "school_stamp" }, cache),
  ]);
  return { headTeacherSignatureUrl, schoolStampUrl };
}
