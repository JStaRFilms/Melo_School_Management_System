import {
  assertSecureUploadTransportAvailable,
  assertStorageClaimedOnlyBy,
  assertStorageUnclaimed,
  secureUploadUnavailable,
  storageClaimedOnlyBy,
} from "./assetStorageBoundary";
import { ConvexError, v } from "convex/values";
import { assertPaidUsageAvailable } from "../foundation/paidUsageGate";
import { requireSchoolModule } from "../foundation/moduleAccess";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import {
  internalMutation,
  mutation,
  type MutationCtx,
} from "../../_generated/server";
import {
  getAuthenticatedSchoolMembership,
} from "./auth";
import {
  getTeacherAssignableClassIds,
  getTeacherAssignableSubjectIds,
} from "./teacherAccess";
import { requireCapability, TEACHER_PLANNING_CAPABILITIES } from "./rbac";
import {
  assertActiveKnowledgeSubjectTopicScope,
  assertKnowledgeMaterialIngestionAccess,
  assertKnowledgeMaterialUploadIsSupported,
  assertYouTubeUrl,
  buildMaterialSearchSeed,
  canManageKnowledgeMaterial,
  isKnowledgeMaterialImageContentType,
  isKnowledgeMaterialPdfContentType,
  normalizeKnowledgeMaterialContentType,
  normalizeKnowledgeMaterialText,
  normalizePdfPageRangeInput,
  parsePdfPageRanges,
  resolveKnowledgeMaterialDefaults,
  suggestKnowledgeMaterialLabels,
  MAX_KNOWLEDGE_MATERIAL_INGESTION_ATTEMPTS,
  type KnowledgeMaterialIngestionSnapshot,
  type KnowledgeMaterialIngestionStatus,
  type KnowledgeMaterialUploadIntent,
} from "./lessonKnowledgeIngestionHelpers";
import { assertLessonKnowledgeRateLimit } from "./lessonKnowledgeRateLimits";
import {
  commitUsageQuotaHelper,
  releaseUsageQuotaHelper,
  reserveUsageQuotaHelper,
  type QuotaReservationResult,
} from "./metering";
import {
  getContractBoundStorageReadiness,
  hasDuplicateKnowledgeMaterialFile,
  isKnowledgeMaterialFingerprintProtectionReady,
  requireContractBoundStorageForUpload,
  storageSha256ToHex,
} from "./knowledgeUploadReadiness";

const MAX_KNOWLEDGE_MATERIAL_STALE_EXTRACTION_MS = 2 * 60 * 1000;

const knowledgeAuditEventTypeValidator = v.union(
  v.literal("approved"),
  v.literal("promoted"),
  v.literal("published"),
  v.literal("rejected"),
  v.literal("archived"),
  v.literal("overridden"),
  v.literal("topic_attached"),
  v.literal("class_bound"),
  v.literal("visibility_changed"),
  v.literal("created"),
  v.literal("ingestion_started"),
  v.literal("extraction_completed"),
  v.literal("ocr_needed"),
  v.literal("ocr_requested"),
  v.literal("ocr_started"),
  v.literal("ocr_succeeded"),
  v.literal("ocr_failed"),
  v.literal("ingestion_failed"),
  v.literal("retry_requested")
);

const knowledgeAuditEntityTypeValidator = v.union(
  v.literal("knowledgeTopic"),
  v.literal("knowledgeMaterial"),
  v.literal("knowledgeMaterialClassBinding"),
  v.literal("knowledgeMaterialChunk"),
  v.literal("instructionTemplate"),
  v.literal("instructionArtifact"),
  v.literal("instructionArtifactDocument"),
  v.literal("instructionArtifactRevision"),
  v.literal("instructionArtifactSource"),
  v.literal("assessmentBank"),
  v.literal("assessmentBankItem")
);

const teacherOrAdminRoleValidator = v.union(
  v.literal("teacher"),
  v.literal("admin"),
  v.literal("student"),
  v.literal("system")
);

type StorageMetadata = {
  _id: Id<"_storage">;
  _creationTime: number;
  contentType?: string;
  sha256: string;
  size: number;
};

type MaterialState = {
  _id: Id<"knowledgeMaterials">;
  schoolId: Id<"schools">;
  ownerUserId: Id<"users">;
  ownerRole: "teacher" | "admin" | "student" | "system";
  sourceType:
    | "file_upload"
    | "text_entry"
    | "youtube_link"
    | "generated_draft"
    | "student_upload"
    | "imported_curriculum";
  visibility: "private_owner" | "staff_shared" | "class_scoped" | "student_approved";
  reviewStatus: "draft" | "pending_review" | "approved" | "rejected" | "archived";
  title: string;
  description?: string;
  subjectId?: Id<"subjects">;
  level: string;
  topicLabel: string;
  topicId?: Id<"knowledgeTopics">;
  storageId?: Id<"_storage">;
  selectedPageRanges?: string;
  selectedPageNumbers?: number[];
  pdfPageCount?: number;
  sourceFileMode?: "original" | "selected_pages";
  sourcePdfPageCount?: number;
  externalUrl?: string;
  searchStatus: "not_indexed" | "indexing" | "indexed" | "failed";
  searchText: string;
  processingStatus: KnowledgeMaterialIngestionStatus;
  ingestionErrorMessage: string | null;
  ingestionAttemptCount: number;
  labelSuggestions: string[];
  chunkCount: number;
  indexedAt: number | null;
  createdAt: number;
  updatedAt: number;
  createdBy: Id<"users">;
  updatedBy: Id<"users">;
};

function normalizeOptionalText(value?: string | null): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed ? normalizeKnowledgeMaterialText(trimmed) : undefined;
}

function normalizeRequiredText(value: string, label: string): string {
  const normalized = normalizeOptionalText(value);
  if (!normalized) {
    throw new ConvexError(`${label} is required`);
  }

  return normalized;
}

function normalizeLevelKey(value: string) {
  return value.trim().toLowerCase();
}

async function assertTeacherKnowledgeContextAssignment(
  ctx: Pick<MutationCtx, "db">,
  args: {
    actorUserId: Id<"users">;
    schoolId: Id<"schools">;
    actorRole: "teacher" | "admin";
    isSchoolAdmin: boolean;
    subjectId?: Id<"subjects"> | null;
    level: string;
  }
) {
  if (args.isSchoolAdmin || args.actorRole === "admin") {
    return;
  }

  if (!args.subjectId) {
    throw new ConvexError("Teachers must choose an assigned subject for uploads");
  }

  const classIds = await getTeacherAssignableClassIds(ctx, args.actorUserId, args.schoolId);
  for (const classId of classIds) {
    const classDoc = await ctx.db.get(classId);
    if (!classDoc || classDoc.schoolId !== args.schoolId || classDoc.isArchived) {
      continue;
    }

    const classLevels = [classDoc.gradeName, classDoc.level, classDoc.name]
      .map((value) => normalizeLevelKey(value ?? ""))
      .filter(Boolean);
    if (!classLevels.includes(normalizeLevelKey(args.level))) {
      continue;
    }

    const subjectIds = await getTeacherAssignableSubjectIds(
      ctx,
      args.actorUserId,
      args.schoolId,
      classDoc._id
    );
    if (subjectIds.some((subjectId) => String(subjectId) === String(args.subjectId))) {
      return;
    }
  }

  throw new ConvexError("This material must match one of your assigned class and subject contexts");
}

function assertUploadFinalizationPermission(args: {
  actorUserId: Id<"users">;
  actorRole: string;
  material: MaterialState;
  schoolId: Id<"schools">;
}) {
  if (String(args.material.schoolId) !== String(args.schoolId)) {
    throw new ConvexError("Knowledge material not found");
  }

  if (!canManageKnowledgeMaterial(
    {
      userId: args.actorUserId,
      schoolId: args.schoolId,
      role: args.actorRole as "teacher" | "admin" | "student",
      isSchoolAdmin: args.actorRole === "admin",
    },
    args.material
  )) {
    throw new ConvexError("You cannot manage this material");
  }
}

function buildKnowledgeMaterialRecord(args: {
  actorUserId: Id<"users">;
  actorRole: "teacher" | "admin";
  schoolId: Id<"schools">;
  sourceType: "file_upload" | "youtube_link" | "imported_curriculum";
  title: string;
  description?: string;
  subjectId?: Id<"subjects">;
  level: string;
  topicLabel: string;
  topicId?: Id<"knowledgeTopics">;
  externalUrl?: string;
  selectedPageRanges?: string;
  selectedPageNumbers?: number[];
  maxPagesPerOperation?: number;
  uploadIntent?: KnowledgeMaterialUploadIntent;
  defaultsMode?: "actor_default" | "private_first";
}) {
  const defaults = resolveKnowledgeMaterialDefaults({
    actor: {
      userId: args.actorUserId,
      schoolId: args.schoolId,
      role: args.actorRole,
      isSchoolAdmin: args.actorRole === "admin",
    },
    sourceType: args.sourceType,
    uploadIntent: args.uploadIntent,
    defaultsMode: args.defaultsMode,
  });

  const searchText = buildMaterialSearchSeed({
    title: args.title,
    topicLabel: args.topicLabel,
    description: args.description,
    externalUrl: args.externalUrl,
  });

  const labelSuggestions = suggestKnowledgeMaterialLabels({
    title: args.title,
    topicLabel: args.topicLabel,
    description: args.description,
    externalUrl: args.externalUrl,
  });

  return {
    schoolId: args.schoolId,
    ownerUserId: args.actorUserId,
    ownerRole: args.actorRole,
    sourceType: args.sourceType,
    visibility: defaults.visibility,
    reviewStatus: defaults.reviewStatus,
    title: args.title,
    ...(args.description ? { description: args.description } : {}),
    ...(args.subjectId ? { subjectId: args.subjectId } : {}),
    level: args.level,
    topicLabel: args.topicLabel,
    ...(args.topicId ? { topicId: args.topicId } : {}),
    ...(args.externalUrl ? { externalUrl: args.externalUrl } : {}),
    ...(args.selectedPageRanges ? { selectedPageRanges: args.selectedPageRanges } : {}),
    ...(args.selectedPageNumbers?.length ? { selectedPageNumbers: args.selectedPageNumbers } : {}),
    ...(args.sourceType === "youtube_link" ? { fingerprintVersion: 1 as const } : {}),
    ...(args.maxPagesPerOperation !== undefined
      ? { maxPagesPerOperation: args.maxPagesPerOperation }
      : {}),
    searchStatus: "not_indexed" as const,
    searchText,
    processingStatus: defaults.processingStatus,
    ingestionErrorMessage: null,
    ingestionAttemptCount: 0,
    labelSuggestions,
    chunkCount: 0,
    indexedAt: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    createdBy: args.actorUserId,
    updatedBy: args.actorUserId,
  };
}

async function deleteExistingMaterialChunks(
  ctx: MutationCtx,
  materialId: Id<"knowledgeMaterials">,
  schoolId: Id<"schools">
) {
  while (true) {
    const chunks = await ctx.db
      .query("knowledgeMaterialChunks")
      .withIndex("by_school_and_material", (q: any) =>
        q.eq("schoolId", schoolId).eq("materialId", materialId)
      )
      .take(100);

    if (chunks.length === 0) {
      return;
    }

    await Promise.all(chunks.map((chunk) => ctx.db.delete(chunk._id)));
  }
}

export type RecordContentAuditEventArgs = {
  schoolId: Id<"schools">;
  actorUserId: Id<"users">;
  actorRole: "teacher" | "admin" | "student" | "system";
  eventType:
    | "approved"
    | "promoted"
    | "published"
    | "rejected"
    | "archived"
    | "overridden"
    | "topic_attached"
    | "class_bound"
    | "visibility_changed"
    | "created"
    | "ingestion_started"
    | "extraction_completed"
    | "ocr_needed"
    | "ocr_requested"
    | "ocr_started"
    | "ocr_succeeded"
    | "ocr_failed"
    | "ingestion_failed"
    | "retry_requested";
  entityType:
    | "knowledgeTopic"
    | "knowledgeMaterial"
    | "knowledgeMaterialClassBinding"
    | "knowledgeMaterialChunk"
    | "instructionTemplate"
    | "instructionArtifact"
    | "instructionArtifactDocument"
    | "instructionArtifactRevision"
    | "instructionArtifactSource"
    | "assessmentBank"
    | "assessmentBankItem";
  materialId?: Id<"knowledgeMaterials">;
  bindingId?: Id<"knowledgeMaterialClassBindings">;
  topicId?: Id<"knowledgeTopics">;
  artifactId?: Id<"instructionArtifacts">;
  templateId?: Id<"instructionTemplates">;
  bankId?: Id<"assessmentBanks">;
  itemId?: Id<"assessmentBankItems">;
  beforeVisibility?: "private_owner" | "staff_shared" | "class_scoped" | "student_approved";
  afterVisibility?: "private_owner" | "staff_shared" | "class_scoped" | "student_approved";
  beforeReviewStatus?: "draft" | "pending_review" | "approved" | "rejected" | "archived";
  afterReviewStatus?: "draft" | "pending_review" | "approved" | "rejected" | "archived";
  beforeTopicId?: Id<"knowledgeTopics"> | null;
  afterTopicId?: Id<"knowledgeTopics"> | null;
  changeSummary: string;
};

export async function recordContentAuditEventHelper(
  ctx: MutationCtx,
  args: RecordContentAuditEventArgs,
) {
  await ctx.db.insert("contentAuditEvents", {
    schoolId: args.schoolId,
    actorUserId: args.actorUserId,
    actorRole: args.actorRole,
    eventType: args.eventType,
    entityType: args.entityType,
    ...(args.materialId ? { materialId: args.materialId } : {}),
    ...(args.bindingId ? { bindingId: args.bindingId } : {}),
    ...(args.topicId ? { topicId: args.topicId } : {}),
    ...(args.artifactId ? { artifactId: args.artifactId } : {}),
    ...(args.templateId ? { templateId: args.templateId } : {}),
    ...(args.bankId ? { bankId: args.bankId } : {}),
    ...(args.itemId ? { itemId: args.itemId } : {}),
    ...(args.beforeVisibility ? { beforeVisibility: args.beforeVisibility } : {}),
    ...(args.afterVisibility ? { afterVisibility: args.afterVisibility } : {}),
    ...(args.beforeReviewStatus ? { beforeReviewStatus: args.beforeReviewStatus } : {}),
    ...(args.afterReviewStatus ? { afterReviewStatus: args.afterReviewStatus } : {}),
    ...(args.beforeTopicId !== undefined ? { beforeTopicId: args.beforeTopicId } : {}),
    ...(args.afterTopicId !== undefined ? { afterTopicId: args.afterTopicId } : {}),
    changeSummary: args.changeSummary,
    createdAt: Date.now(),
  });
}

export const recordContentAuditEventInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    actorUserId: v.id("users"),
    actorRole: teacherOrAdminRoleValidator,
    eventType: knowledgeAuditEventTypeValidator,
    entityType: knowledgeAuditEntityTypeValidator,
    materialId: v.optional(v.id("knowledgeMaterials")),
    bindingId: v.optional(v.id("knowledgeMaterialClassBindings")),
    topicId: v.optional(v.id("knowledgeTopics")),
    artifactId: v.optional(v.id("instructionArtifacts")),
    templateId: v.optional(v.id("instructionTemplates")),
    bankId: v.optional(v.id("assessmentBanks")),
    itemId: v.optional(v.id("assessmentBankItems")),
    beforeVisibility: v.optional(
      v.union(
        v.literal("private_owner"),
        v.literal("staff_shared"),
        v.literal("class_scoped"),
        v.literal("student_approved")
      )
    ),
    afterVisibility: v.optional(
      v.union(
        v.literal("private_owner"),
        v.literal("staff_shared"),
        v.literal("class_scoped"),
        v.literal("student_approved")
      )
    ),
    beforeReviewStatus: v.optional(
      v.union(
        v.literal("draft"),
        v.literal("pending_review"),
        v.literal("approved"),
        v.literal("rejected"),
        v.literal("archived")
      )
    ),
    afterReviewStatus: v.optional(
      v.union(
        v.literal("draft"),
        v.literal("pending_review"),
        v.literal("approved"),
        v.literal("rejected"),
        v.literal("archived")
      )
    ),
    beforeTopicId: v.optional(v.union(v.id("knowledgeTopics"), v.null())),
    afterTopicId: v.optional(v.union(v.id("knowledgeTopics"), v.null())),
    changeSummary: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await recordContentAuditEventHelper(ctx, args);
    return null;
  },
});

const KNOWLEDGE_MATERIAL_UPLOAD_OPERATION = "knowledge_material_secure_http_upload";
const KNOWLEDGE_MATERIAL_UPLOAD_INTENT_TTL_MS = 20 * 60 * 1000;

export const finalizeSecureKnowledgeMaterialUpload = mutation({
  args: {
    uploadIntentId: v.id("knowledgeMaterialUploadIntents"),
    schoolId: v.optional(v.id("schools")),
  },
  returns: v.object({
    materialId: v.id("knowledgeMaterials"),
    visibility: v.union(
      v.literal("private_owner"),
      v.literal("staff_shared"),
      v.literal("class_scoped"),
      v.literal("student_approved"),
    ),
    reviewStatus: v.union(
      v.literal("draft"),
      v.literal("pending_review"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("archived"),
    ),
    processingStatus: v.literal("queued"),
  }),
  handler: async (ctx, request) => {
    const args = await ctx.db.get(request.uploadIntentId);
    if (!args || (request.schoolId && args.schoolId !== request.schoolId)) {
      throw new ConvexError("Knowledge material upload was not found");
    }
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: TEACHER_PLANNING_CAPABILITIES,
      });
    await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "assets.upload",
    });
    if (request.schoolId) {
      await requireSchoolModule(ctx, schoolId, "knowledgeLibrary");
      await requireCapability(ctx, schoolId, TEACHER_PLANNING_CAPABILITIES);
      await requireCapability(ctx, schoolId, "assets.upload");
    }
    if (userId !== args.ownerUserId || schoolId !== args.schoolId) {
      throw new ConvexError("Knowledge material access changed during upload");
    }
    assertKnowledgeMaterialIngestionAccess({
      userId,
      schoolId,
      role: role as "teacher" | "admin" | "student",
      isSchoolAdmin,
    });
    if (args.status === "completed" && args.materialId) {
      const material = await ctx.db.get(args.materialId);
      if (!material || material.schoolId !== schoolId) {
        throw new ConvexError("Uploaded material was not found");
      }
      return {
        materialId: material._id,
        visibility: material.visibility,
        reviewStatus: material.reviewStatus,
        processingStatus: "queued" as const,
      };
    }
    if (args.status !== "stored" || !args.storageId || args.expiresAt <= Date.now()) {
      throw new ConvexError("Knowledge material upload is not ready to finalize");
    }
    const actorRole = role === "admin" || isSchoolAdmin ? "admin" : "teacher";

    const title = normalizeRequiredText(args.title, "Title");
    const sourceType = args.sourceType ?? "file_upload";
    const topicLabel = normalizeRequiredText(
      args.topicLabel,
      sourceType === "imported_curriculum"
        ? "Planning reference label"
        : "Topic label",
    );
    const description = normalizeOptionalText(args.description);
    const level = normalizeRequiredText(args.level, "Level");
    if (!args.subjectId && actorRole === "teacher") {
      throw new ConvexError("Teachers must choose an assigned subject for uploads");
    }
    if (sourceType !== "imported_curriculum" && !args.subjectId) {
      throw new ConvexError(
        "Subject is required unless this upload is a curriculum or planning reference",
      );
    }
    await assertActiveKnowledgeSubjectTopicScope(ctx, {
      schoolId,
      subjectId: args.subjectId ?? null,
      level,
      topicId: args.topicId ?? null,
    });
    await assertTeacherKnowledgeContextAssignment(ctx, {
      actorUserId: userId,
      schoolId,
      actorRole,
      isSchoolAdmin,
      subjectId: args.subjectId ?? null,
      level,
    });
    if (!(await storageClaimedOnlyBy(ctx, args.storageId, {
      purpose: "knowledgeMaterialUploadIntent",
      ownerId: String(args._id),
    }))) {
      throw new ConvexError("Uploaded file has conflicting storage ownership");
    }

    const storageMeta = await ctx.db.system.get("_storage", args.storageId);
    if (!storageMeta) {
      throw new ConvexError("Stored file was not found during upload");
    }
    const actualSha256 = storageSha256ToHex(storageMeta.sha256);
    if (args.expectedSha256 && actualSha256 !== args.expectedSha256) {
      throw new ConvexError("Stored file fingerprint does not match the inspected upload");
    }
    const reservedFingerprint = await ctx.db
      .query("knowledgeMaterialFileFingerprints")
      .withIndex("by_upload_intent", (q) => q.eq("uploadIntentId", args._id))
      .unique();
    if (reservedFingerprint && reservedFingerprint.sha256 !== actualSha256) {
      throw new ConvexError("Upload fingerprint reservation does not match the stored file");
    }
    let fingerprintId = reservedFingerprint?._id;
    if (!fingerprintId) {
      if (await hasDuplicateKnowledgeMaterialFile(ctx, schoolId, actualSha256)) {
        throw new ConvexError("This exact file already exists in the school knowledge library. Open the existing material instead of uploading another copy.");
      }
      const fingerprintNow = Date.now();
      fingerprintId = await ctx.db.insert("knowledgeMaterialFileFingerprints", {
        schoolId,
        sha256: actualSha256,
        uploadIntentId: args._id,
        status: "reserved",
        createdAt: fingerprintNow,
        updatedAt: fingerprintNow,
      });
    }
    assertKnowledgeMaterialUploadIsSupported({
      contentType: args.contentType,
      size: args.expectedSize,
    });
    const selectedPageRanges = normalizePdfPageRangeInput(
      args.selectedPageRanges,
    );
    const selectedPageNumbers = selectedPageRanges
      ? parsePdfPageRanges(selectedPageRanges)
      : undefined;
    if (
      selectedPageNumbers?.length &&
      !isKnowledgeMaterialPdfContentType(args.contentType)
    ) {
      throw new ConvexError("Page selection is only available for PDF uploads.");
    }
    if (
      selectedPageNumbers?.length &&
      args.maxPagesPerOperation !== undefined &&
      selectedPageNumbers.length > args.maxPagesPerOperation
    ) {
      throw new ConvexError(
        `Index at most ${args.maxPagesPerOperation} PDF pages under this school's active entitlement`,
      );
    }

    const record = buildKnowledgeMaterialRecord({
      actorUserId: userId,
      actorRole,
      schoolId,
      sourceType,
      title,
      ...(description ? { description } : {}),
      ...(args.subjectId ? { subjectId: args.subjectId } : {}),
      level,
      topicLabel,
      ...(args.topicId ? { topicId: args.topicId } : {}),
      ...(selectedPageRanges ? { selectedPageRanges } : {}),
      ...(selectedPageNumbers?.length ? { selectedPageNumbers } : {}),
      ...(args.maxPagesPerOperation !== undefined
        ? { maxPagesPerOperation: args.maxPagesPerOperation }
        : {}),
      ...(args.uploadIntent ? { uploadIntent: args.uploadIntent } : {}),
      defaultsMode: args.defaultsMode,
    });
    const now = Date.now();
    const materialId = await ctx.db.insert("knowledgeMaterials", {
      ...record,
      storageId: args.storageId,
      fingerprintVersion: 1,
      processingStatus: "queued",
      createdAt: now,
      updatedAt: now,
    });
    await recordContentAuditEventHelper(ctx, {
      schoolId,
      actorUserId: userId,
      actorRole,
      eventType: "created",
      entityType: "knowledgeMaterial",
      materialId,
      changeSummary: "Created a knowledge material from a secure upload intent.",
    });
    await queueKnowledgeMaterialProcessingHelper(ctx, {
      materialId,
      actorUserId: userId,
      actorRole,
      reason: "upload_finalized",
    });
    await commitUsageQuotaHelper(ctx, {
      schoolId,
      meterType: "storage_bytes",
      idempotencyKey: args.quotaReservationKey,
      operationName: KNOWLEDGE_MATERIAL_UPLOAD_OPERATION,
      description: "Stored knowledge material upload",
      actualUnits: args.expectedSize,
      measurementMetadata: {
        source: "convex_storage_metadata",
        measuredAt: now,
        reference: String(args.storageId),
      },
      actorUserId: userId,
    });
    await ctx.db.patch(fingerprintId, {
      materialId,
      status: "completed",
      updatedAt: now,
    });
    await ctx.db.patch(args._id, {
      status: "completed",
      activeAttemptId: undefined,
      storageId: undefined,
      materialId,
      updatedAt: now,
    });
    return {
      materialId,
      visibility: record.visibility,
      reviewStatus: record.reviewStatus,
      processingStatus: "queued" as const,
    };
  },
});

export const requestSecureKnowledgeMaterialUpload = mutation({
  args: {
    uploadToken: v.string(),
    fileName: v.string(),
    contentType: v.string(),
    size: v.number(),
    sha256: v.optional(v.string()),
    title: v.string(),
    description: v.optional(v.union(v.string(), v.null())),
    subjectId: v.optional(v.union(v.id("subjects"), v.null())),
    level: v.string(),
    topicLabel: v.string(),
    topicId: v.optional(v.id("knowledgeTopics")),
    sourceType: v.optional(
      v.union(v.literal("file_upload"), v.literal("imported_curriculum")),
    ),
    uploadIntent: v.optional(
      v.union(
        v.literal("private_draft"),
        v.literal("request_review"),
        v.literal("staff_shared"),
      ),
    ),
    defaultsMode: v.optional(
      v.union(v.literal("actor_default"), v.literal("private_first")),
    ),
    selectedPageRanges: v.optional(v.union(v.string(), v.null())),
    schoolId: v.optional(v.id("schools")),
  },
  returns: v.object({
    uploadIntentId: v.id("knowledgeMaterialUploadIntents"),
    expiresAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: TEACHER_PLANNING_CAPABILITIES,
      });
    await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId,
      capability: "assets.upload",
    });
    assertKnowledgeMaterialIngestionAccess({
      userId,
      schoolId,
      role: role as "teacher" | "admin" | "student",
      isSchoolAdmin,
    });
    if (args.schoolId) {
      await requireSchoolModule(ctx, schoolId, "knowledgeLibrary");
      await requireCapability(ctx, schoolId, TEACHER_PLANNING_CAPABILITIES);
      await requireCapability(ctx, schoolId, "assets.upload");
    }
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(args.uploadToken)) {
      throw new ConvexError("A secure upload token is required");
    }
    const existingIntent = await ctx.db
      .query("knowledgeMaterialUploadIntents")
      .withIndex("by_school_and_upload_token", (q) =>
        q.eq("schoolId", schoolId).eq("uploadToken", args.uploadToken),
      )
      .unique();
    if (existingIntent) {
      throw new ConvexError("This secure upload token has already been used");
    }
    const fileName = args.fileName.trim();
    if (!fileName || fileName.length > 200) {
      throw new ConvexError("Use a file name between 1 and 200 characters");
    }
    const contentType = normalizeKnowledgeMaterialContentType(args.contentType) ?? "";
    const expectedSha256 = args.sha256?.trim().toLowerCase();
    if (expectedSha256 && !/^[a-f0-9]{64}$/.test(expectedSha256)) {
      throw new ConvexError("A valid SHA-256 file fingerprint is required");
    }
    assertKnowledgeMaterialUploadIsSupported({
      contentType,
      size: args.size,
    });

    const title = normalizeRequiredText(args.title, "Title");
    const sourceType = args.sourceType ?? "file_upload";
    const topicLabel = normalizeRequiredText(
      args.topicLabel,
      sourceType === "imported_curriculum"
        ? "Planning reference label"
        : "Topic label",
    );
    const description = normalizeOptionalText(args.description);
    const level = normalizeRequiredText(args.level, "Level");
    const actorRole = role === "admin" || isSchoolAdmin ? "admin" : "teacher";
    if (!args.subjectId && actorRole === "teacher") {
      throw new ConvexError("Teachers must choose an assigned subject for uploads");
    }
    if (sourceType !== "imported_curriculum" && !args.subjectId) {
      throw new ConvexError(
        "Subject is required unless this upload is a curriculum or planning reference",
      );
    }
    await assertActiveKnowledgeSubjectTopicScope(ctx, {
      schoolId,
      subjectId: args.subjectId ?? null,
      level,
      topicId: args.topicId ?? null,
    });
    await assertTeacherKnowledgeContextAssignment(ctx, {
      actorUserId: userId,
      schoolId,
      actorRole,
      isSchoolAdmin,
      subjectId: args.subjectId ?? null,
      level,
    });
    const selectedPageRanges = normalizePdfPageRangeInput(args.selectedPageRanges);
    if (
      selectedPageRanges &&
      !isKnowledgeMaterialPdfContentType(contentType)
    ) {
      throw new ConvexError("Page selection is only available for PDF uploads.");
    }
    const selectedPageNumbers = selectedPageRanges
      ? parsePdfPageRanges(selectedPageRanges)
      : undefined;
    if (!expectedSha256 && !await isKnowledgeMaterialFingerprintProtectionReady(ctx, schoolId)) {
      throw new ConvexError("Duplicate-file protection is still being set up for this school. Try again in a moment.");
    }
    if (
      expectedSha256 &&
      await hasDuplicateKnowledgeMaterialFile(ctx, schoolId, expectedSha256)
    ) {
      throw new ConvexError("This exact file already exists in the school knowledge library. Open the existing material instead of uploading another copy.");
    }
    const storage = await requireContractBoundStorageForUpload(ctx, schoolId, args.size);
    if (
      selectedPageNumbers?.length &&
      storage.maxPagesPerOperation !== null &&
      selectedPageNumbers.length > storage.maxPagesPerOperation
    ) {
      throw new ConvexError(
        `Index at most ${storage.maxPagesPerOperation} PDF pages under this school's active entitlement`,
      );
    }
    await assertLessonKnowledgeRateLimit(ctx, {
      action: "knowledge_material_upload_url",
      schoolId,
      actorUserId: userId,
    });
    const quotaReservationKey = `knowledge-upload:${args.uploadToken}`;
    const reservation: QuotaReservationResult = await reserveUsageQuotaHelper(ctx, {
      schoolId,
      meterType: "storage_bytes",
      unitsRequested: args.size,
      idempotencyKey: quotaReservationKey,
      operationName: KNOWLEDGE_MATERIAL_UPLOAD_OPERATION,
    });
    if (!reservation.allowed) {
      throw new ConvexError(
        `Storage quota is insufficient for this upload${reservation.shortfall ? ` by ${reservation.shortfall} bytes` : ""}`,
      );
    }
    if (reservation.status !== "reserved") {
      throw new ConvexError("This secure upload token cannot reserve storage again");
    }

    const now = Date.now();
    const expiresAt = now + KNOWLEDGE_MATERIAL_UPLOAD_INTENT_TTL_MS;
    const uploadIntentId = await ctx.db.insert("knowledgeMaterialUploadIntents", {
      schoolId,
      ownerUserId: userId,
      uploadToken: args.uploadToken,
      quotaReservationKey,
      fileName,
      contentType,
      expectedSize: args.size,
      ...(expectedSha256 ? { expectedSha256 } : {}),
      title,
      ...(description ? { description } : {}),
      ...(args.subjectId ? { subjectId: args.subjectId } : {}),
      level,
      topicLabel,
      ...(args.topicId ? { topicId: args.topicId } : {}),
      sourceType,
      ...(args.uploadIntent ? { uploadIntent: args.uploadIntent } : {}),
      ...(args.defaultsMode ? { defaultsMode: args.defaultsMode } : {}),
      ...(selectedPageRanges ? { selectedPageRanges } : {}),
      ...(storage.maxPagesPerOperation !== null
        ? { maxPagesPerOperation: storage.maxPagesPerOperation }
        : {}),
      status: "pending",
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });
    if (expectedSha256) {
      await ctx.db.insert("knowledgeMaterialFileFingerprints", {
        schoolId,
        sha256: expectedSha256,
        uploadIntentId,
        status: "reserved",
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.scheduler.runAt(
      expiresAt,
      internal.functions.academic.lessonKnowledgeIngestion
        .cleanupKnowledgeMaterialUploadIntent,
      { uploadIntentId },
    );
    return { uploadIntentId, expiresAt };
  },
});

export const beginKnowledgeMaterialHttpUpload = internalMutation({
  args: {
    uploadIntentId: v.id("knowledgeMaterialUploadIntents"),
    uploadToken: v.string(),
    uploadAttemptId: v.string(),
  },
  returns: v.object({
    contentType: v.string(),
    expectedSize: v.number(),
  }),
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.uploadIntentId);
    if (!intent || intent.uploadToken !== args.uploadToken) {
      throw new ConvexError("Knowledge material upload was not found");
    }
    if (
      !/^[A-Za-z0-9_-]{32,128}$/.test(args.uploadAttemptId) ||
      intent.status !== "pending" ||
      intent.expiresAt <= Date.now()
    ) {
      throw new ConvexError("Knowledge material upload is no longer available");
    }
    await ctx.db.patch(intent._id, {
      activeAttemptId: args.uploadAttemptId,
      status: "uploading",
      updatedAt: Date.now(),
    });
    return {
      contentType: intent.contentType,
      expectedSize: intent.expectedSize,
    };
  },
});

export const recordKnowledgeMaterialUploadStorage = internalMutation({
  args: {
    uploadIntentId: v.id("knowledgeMaterialUploadIntents"),
    uploadToken: v.string(),
    uploadAttemptId: v.string(),
    storageId: v.id("_storage"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.uploadIntentId);
    if (
      !intent ||
      intent.uploadToken !== args.uploadToken ||
      intent.activeAttemptId !== args.uploadAttemptId ||
      intent.status !== "uploading" ||
      intent.expiresAt <= Date.now()
    ) {
      throw new ConvexError("Knowledge material upload is no longer available");
    }
    await assertStorageUnclaimed(ctx, args.storageId);
    const metadata = await ctx.db.system.get("_storage", args.storageId);
    if (!metadata) throw new ConvexError("Stored upload metadata is unavailable");
    if (
      intent.expectedSha256 &&
      storageSha256ToHex(metadata.sha256) !== intent.expectedSha256
    ) {
      throw new ConvexError("Stored file fingerprint does not match the inspected upload");
    }
    await ctx.db.patch(intent._id, {
      storageId: args.storageId,
      status: "stored",
      updatedAt: Date.now(),
    });
    return null;
  },
});

async function closeKnowledgeMaterialUploadIntent(
  ctx: MutationCtx,
  args: {
    uploadIntentId: Id<"knowledgeMaterialUploadIntents">;
    status: "failed" | "expired";
    failureReason?: string;
  },
) {
  const intent = await ctx.db.get(args.uploadIntentId);
  if (!intent || intent.status === "completed" || intent.status === "failed" || intent.status === "expired") {
    return;
  }
  if (intent.storageId) {
    const ownedByIntent = await storageClaimedOnlyBy(ctx, intent.storageId, {
      purpose: "knowledgeMaterialUploadIntent",
      ownerId: String(intent._id),
    });
    if (!ownedByIntent) {
      throw new ConvexError("Upload cleanup found conflicting storage ownership");
    }
    await ctx.storage.delete(intent.storageId);
  }
  const fingerprint = await ctx.db
    .query("knowledgeMaterialFileFingerprints")
    .withIndex("by_upload_intent", (q) => q.eq("uploadIntentId", intent._id))
    .unique();
  if (fingerprint?.status === "reserved") await ctx.db.delete(fingerprint._id);
  await releaseUsageQuotaHelper(ctx, {
    schoolId: intent.schoolId,
    meterType: "storage_bytes",
    idempotencyKey: intent.quotaReservationKey,
  });
  await ctx.db.patch(intent._id, {
    status: args.status,
    activeAttemptId: undefined,
    storageId: undefined,
    ...(args.failureReason ? { failureReason: args.failureReason.slice(0, 240) } : {}),
    updatedAt: Date.now(),
  });
}

export const failKnowledgeMaterialHttpUpload = internalMutation({
  args: {
    uploadIntentId: v.id("knowledgeMaterialUploadIntents"),
    uploadToken: v.string(),
    uploadAttemptId: v.string(),
    failureReason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.uploadIntentId);
    if (
      !intent ||
      intent.uploadToken !== args.uploadToken ||
      intent.activeAttemptId !== args.uploadAttemptId ||
      (intent.status !== "uploading" && intent.status !== "stored")
    ) {
      return null;
    }
    await closeKnowledgeMaterialUploadIntent(ctx, {
      uploadIntentId: args.uploadIntentId,
      status: "failed",
      failureReason: args.failureReason,
    });
    return null;
  },
});

export const cleanupKnowledgeMaterialUploadIntent = internalMutation({
  args: {
    uploadIntentId: v.id("knowledgeMaterialUploadIntents"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.uploadIntentId);
    if (!intent || intent.status === "completed" || intent.status === "failed" || intent.status === "expired") {
      return null;
    }
    if (intent.expiresAt > Date.now()) {
      await ctx.scheduler.runAt(
        intent.expiresAt,
        internal.functions.academic.lessonKnowledgeIngestion
          .cleanupKnowledgeMaterialUploadIntent,
        args,
      );
      return null;
    }
    await closeKnowledgeMaterialUploadIntent(ctx, {
      uploadIntentId: args.uploadIntentId,
      status: "expired",
    });
    return null;
  },
});

export const requestKnowledgeMaterialUploadUrl = mutation({
  args: {
    title: v.string(),
    description: v.optional(v.union(v.string(), v.null())),
    subjectId: v.optional(v.union(v.id("subjects"), v.null())),
    level: v.string(),
    topicLabel: v.string(),
    topicId: v.optional(v.id("knowledgeTopics")),
    sourceType: v.optional(v.union(v.literal("file_upload"), v.literal("imported_curriculum"))),
    uploadIntent: v.optional(
      v.union(v.literal("private_draft"), v.literal("request_review"), v.literal("staff_shared"))
    ),
    defaultsMode: v.optional(v.union(v.literal("actor_default"), v.literal("private_first"))),
    selectedPageRanges: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({
    materialId: v.id("knowledgeMaterials"),
    uploadUrl: v.string(),
    visibility: v.union(
      v.literal("private_owner"),
      v.literal("staff_shared"),
      v.literal("class_scoped"),
      v.literal("student_approved")
    ),
    reviewStatus: v.union(
      v.literal("draft"),
      v.literal("pending_review"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("archived")
    ),
    processingStatus: v.union(
      v.literal("awaiting_upload"),
      v.literal("queued"),
      v.literal("extracting"),
      v.literal("ocr_needed"),
      v.literal("ready"),
      v.literal("failed")
    ),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, { capability: TEACHER_PLANNING_CAPABILITIES });
    await getAuthenticatedSchoolMembership(ctx, { capability: "assets.upload" });
    assertKnowledgeMaterialIngestionAccess({
      userId,
      schoolId,
      role: role as "teacher" | "admin" | "student",
      isSchoolAdmin,
    });

    const title = normalizeRequiredText(args.title, "Title");
    const sourceType = args.sourceType ?? "file_upload";
    const topicLabel = normalizeRequiredText(args.topicLabel, sourceType === "imported_curriculum" ? "Planning reference label" : "Topic label");
    const description = normalizeOptionalText(args.description);
    const level = normalizeRequiredText(args.level, "Level");
    const actorRole = role === "admin" || isSchoolAdmin ? "admin" : "teacher";

    if (actorRole !== "teacher" && actorRole !== "admin") {
      throw new ConvexError("Knowledge material ingestion is restricted to staff");
    }

    if (!args.subjectId && actorRole === "teacher") {
      throw new ConvexError("Teachers must choose an assigned subject for uploads");
    }

    if (sourceType !== "imported_curriculum" && !args.subjectId) {
      throw new ConvexError("Subject is required unless this upload is a curriculum or planning reference");
    }

    await assertActiveKnowledgeSubjectTopicScope(ctx, {
      schoolId,
      subjectId: args.subjectId ?? null,
      level,
      topicId: args.topicId ?? null,
    });
    await assertTeacherKnowledgeContextAssignment(ctx, {
      actorUserId: userId,
      schoolId,
      actorRole,
      isSchoolAdmin,
      subjectId: args.subjectId ?? null,
      level,
    });
    assertSecureUploadTransportAvailable();

    const selectedPageRanges = normalizePdfPageRangeInput(args.selectedPageRanges);
    const selectedPageNumbers = selectedPageRanges ? parsePdfPageRanges(selectedPageRanges) : undefined;

    await assertLessonKnowledgeRateLimit(ctx, {
      action: "knowledge_material_upload_url",
      schoolId,
      actorUserId: userId,
    });

    const record = buildKnowledgeMaterialRecord({
      actorUserId: userId,
      actorRole,
      schoolId,
      sourceType,
      title,
      ...(description ? { description } : {}),
      ...(args.subjectId ? { subjectId: args.subjectId } : {}),
      level,
      topicLabel,
      ...(args.topicId ? { topicId: args.topicId } : {}),
      ...(selectedPageRanges ? { selectedPageRanges } : {}),
      ...(selectedPageNumbers?.length ? { selectedPageNumbers } : {}),
      ...(args.uploadIntent ? { uploadIntent: args.uploadIntent } : {}),
      defaultsMode: args.defaultsMode,
    });

    const now = Date.now();
    const materialId = await ctx.db.insert("knowledgeMaterials", {
      ...record,
      createdAt: now,
      updatedAt: now,
    });

    await recordContentAuditEventHelper(ctx, {
      schoolId,
      actorUserId: userId,
      actorRole,
      eventType: "created",
      entityType: "knowledgeMaterial",
      materialId,
      changeSummary: "Created a knowledge material shell and issued an upload URL.",
    });

    const uploadUrl = secureUploadUnavailable<string>();

    return {
      materialId,
      uploadUrl,
      visibility: record.visibility,
      reviewStatus: record.reviewStatus,
      processingStatus: record.processingStatus,
    };
  },
});

export const finalizeKnowledgeMaterialUpload = mutation({
  args: {
    materialId: v.id("knowledgeMaterials"),
    storageId: v.id("_storage"),
  },
  returns: v.object({
    materialId: v.id("knowledgeMaterials"),
    processingStatus: v.union(
      v.literal("awaiting_upload"),
      v.literal("queued"),
      v.literal("extracting"),
      v.literal("ocr_needed"),
      v.literal("ready"),
      v.literal("failed")
    ),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, { capability: TEACHER_PLANNING_CAPABILITIES });
    await getAuthenticatedSchoolMembership(ctx, { capability: "assets.upload" });
    const actorRole = role === "admin" || isSchoolAdmin ? "admin" : "teacher";

    if (actorRole !== "teacher" && actorRole !== "admin") {
      throw new ConvexError("Knowledge material ingestion is restricted to staff");
    }

    const material = await ctx.db.get(args.materialId);
    if (!material) {
      throw new ConvexError("Knowledge material not found");
    }

    assertUploadFinalizationPermission({
      actorUserId: userId,
      actorRole,
      material: material as MaterialState,
      schoolId,
    });

    if (material.sourceType !== "file_upload" && material.sourceType !== "imported_curriculum") {
      throw new ConvexError("Only uploaded files can be finalized here");
    }

    if (material.storageId && String(material.storageId) !== String(args.storageId)) {
      throw new ConvexError("This material already points to a different upload");
    }
    assertSecureUploadTransportAvailable();
    await assertStorageUnclaimed(ctx, args.storageId);

    const storageMeta = (await ctx.db.system.get(
      "_storage",
      args.storageId
    )) as StorageMetadata | null;

    if (!storageMeta) {
      throw new ConvexError("Uploaded file not found");
    }

    const normalizedContentType = storageMeta.contentType?.toLowerCase() ?? "";
    if (material.selectedPageNumbers?.length && !normalizedContentType.includes("pdf")) {
      throw new ConvexError("Page selection is only available for PDF uploads.");
    }

    const validationError = (() => {
      try {
        assertKnowledgeMaterialUploadIsSupported({
          contentType: storageMeta.contentType,
          size: storageMeta.size,
        });
        return null;
      } catch (error) {
        return error instanceof ConvexError
          ? error.message
          : "Uploaded file is not supported";
      }
    })();

    if (validationError) {
      const failedAt = Date.now();
      await ctx.db.patch(args.materialId, {
        storageId: args.storageId,
        processingStatus: "failed",
        searchStatus: "failed",
        ingestionErrorMessage: validationError,
        updatedAt: failedAt,
        updatedBy: userId,
      });

      await recordContentAuditEventHelper(ctx, {
        schoolId,
        actorUserId: userId,
        actorRole,
        eventType: "ingestion_failed",
        entityType: "knowledgeMaterial",
        materialId: args.materialId,
        changeSummary: validationError,
      });

      throw new ConvexError(validationError);
    }

    const now = Date.now();
    await ctx.db.patch(args.materialId, {
      storageId: args.storageId,
      processingStatus: "queued",
      searchStatus: "not_indexed",
      ingestionErrorMessage: null,
      updatedAt: now,
      updatedBy: userId,
    });

    await queueKnowledgeMaterialProcessingHelper(ctx, {
      materialId: args.materialId,
      actorUserId: userId,
      actorRole,
      reason: "upload_finalized",
    });

    return {
      materialId: args.materialId,
      processingStatus: "queued" as const,
    };
  },
});

export const registerKnowledgeMaterialLink = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    title: v.string(),
    externalUrl: v.string(),
    description: v.optional(v.union(v.string(), v.null())),
    subjectId: v.id("subjects"),
    level: v.string(),
    topicLabel: v.string(),
    topicId: v.optional(v.id("knowledgeTopics")),
    uploadIntent: v.optional(
      v.union(v.literal("private_draft"), v.literal("request_review"), v.literal("staff_shared"))
    ),
    defaultsMode: v.optional(v.union(v.literal("actor_default"), v.literal("private_first"))),
  },
  returns: v.object({
    materialId: v.id("knowledgeMaterials"),
    visibility: v.union(
      v.literal("private_owner"),
      v.literal("staff_shared"),
      v.literal("class_scoped"),
      v.literal("student_approved")
    ),
    reviewStatus: v.union(
      v.literal("draft"),
      v.literal("pending_review"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("archived")
    ),
    processingStatus: v.union(
      v.literal("awaiting_upload"),
      v.literal("queued"),
      v.literal("extracting"),
      v.literal("ocr_needed"),
      v.literal("ready"),
      v.literal("failed")
    ),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: TEACHER_PLANNING_CAPABILITIES });
    if (args.schoolId) await requireSchoolModule(ctx, schoolId, "knowledgeLibrary");
    assertKnowledgeMaterialIngestionAccess({
      userId,
      schoolId,
      role: role as "teacher" | "admin" | "student",
      isSchoolAdmin,
    });

    const actorRole = role === "admin" || isSchoolAdmin ? "admin" : "teacher";
    const title = normalizeRequiredText(args.title, "Title");
    const topicLabel = normalizeRequiredText(args.topicLabel, "Topic label");
    const description = normalizeOptionalText(args.description);
    const externalUrl = assertYouTubeUrl(args.externalUrl);
    const level = normalizeRequiredText(args.level, "Level");

    await assertActiveKnowledgeSubjectTopicScope(ctx, {
      schoolId,
      subjectId: args.subjectId,
      level,
      topicId: args.topicId ?? null,
    });
    await assertTeacherKnowledgeContextAssignment(ctx, {
      actorUserId: userId,
      schoolId,
      actorRole,
      isSchoolAdmin,
      subjectId: args.subjectId,
      level,
    });

    await assertLessonKnowledgeRateLimit(ctx, {
      action: "knowledge_material_link_registration",
      schoolId,
      actorUserId: userId,
    });

    const record = buildKnowledgeMaterialRecord({
      actorUserId: userId,
      actorRole,
      schoolId,
      sourceType: "youtube_link",
      title,
      ...(description ? { description } : {}),
      subjectId: args.subjectId,
      level,
      topicLabel,
      ...(args.topicId ? { topicId: args.topicId } : {}),
      externalUrl,
      ...(args.uploadIntent ? { uploadIntent: args.uploadIntent } : {}),
      defaultsMode: args.defaultsMode,
    });

    const now = Date.now();
    const materialId = await ctx.db.insert("knowledgeMaterials", {
      ...record,
      externalUrl,
      processingStatus: "queued",
      createdAt: now,
      updatedAt: now,
    });

    await recordContentAuditEventHelper(ctx, {
      schoolId,
      actorUserId: userId,
      actorRole,
      eventType: "created",
      entityType: "knowledgeMaterial",
      materialId,
      changeSummary: "Registered a YouTube link for knowledge ingestion.",
    });

    await queueKnowledgeMaterialProcessingHelper(ctx, {
      materialId,
      actorUserId: userId,
      actorRole,
      reason: "link_registered",
    });

    return {
      materialId,
      visibility: record.visibility,
      reviewStatus: record.reviewStatus,
      processingStatus: "queued" as const,
    };
  },
});

export const requestKnowledgeMaterialProviderOcr = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    materialId: v.id("knowledgeMaterials"),
  },
  returns: v.object({
    materialId: v.id("knowledgeMaterials"),
    jobId: v.id("knowledgeOcrJobs"),
    processingStatus: v.union(v.literal("queued"), v.literal("extracting")),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: TEACHER_PLANNING_CAPABILITIES });
    const actorRole = role === "admin" || isSchoolAdmin ? "admin" : "teacher";
    if (actorRole !== "teacher" && actorRole !== "admin") {
      throw new ConvexError("Knowledge material OCR is restricted to staff");
    }

    const material = await ctx.db.get(args.materialId);
    if (!material || material.schoolId !== schoolId) {
      throw new ConvexError("Knowledge material not found");
    }
    if (!material.storageId) {
      throw new ConvexError("This material does not have a stored file to OCR");
    }
    if (!canManageKnowledgeMaterial({ userId, schoolId, role: actorRole, isSchoolAdmin: actorRole === "admin" }, material as MaterialState)) {
      throw new ConvexError("You cannot manage this material");
    }
    if (material.processingStatus !== "ocr_needed" && material.processingStatus !== "failed") {
      throw new ConvexError("OCR can only be queued for OCR-needed or failed material");
    }
    assertPaidUsageAvailable();
    const storageMeta = await ctx.db.system.get("_storage", material.storageId);
    const normalizedContentType = normalizeKnowledgeMaterialContentType(storageMeta?.contentType);
    const isOcrEligible =
      isKnowledgeMaterialPdfContentType(normalizedContentType) ||
      isKnowledgeMaterialImageContentType(normalizedContentType);
    if (!isOcrEligible) {
      throw new ConvexError(
        "Provider OCR is only available for PDF and image uploads (PNG, JPG/JPEG, WEBP)."
      );
    }
    if (material.ingestionAttemptCount >= MAX_KNOWLEDGE_MATERIAL_INGESTION_ATTEMPTS) {
      throw new ConvexError("This material has reached the retry limit");
    }

    const queuedJobs = await ctx.db
      .query("knowledgeOcrJobs")
      .withIndex("by_material_and_status", (q) => q.eq("materialId", args.materialId).eq("status", "queued"))
      .collect();
    const queuedJob = queuedJobs.find((job) => job.storageId === material.storageId);
    if (queuedJob) {
      await ctx.db.patch(args.materialId, {
        processingStatus: "queued",
        searchStatus: "not_indexed",
        ingestionErrorMessage: null,
        updatedAt: Date.now(),
        updatedBy: userId,
      });
      return { materialId: args.materialId, jobId: queuedJob._id, processingStatus: "queued" as const };
    }

    const processingJobs = await ctx.db
      .query("knowledgeOcrJobs")
      .withIndex("by_material_and_status", (q) => q.eq("materialId", args.materialId).eq("status", "processing"))
      .collect();
    const processingJob = processingJobs.find((job) => job.storageId === material.storageId);
    if (processingJob) {
      await ctx.db.patch(args.materialId, {
        processingStatus: "extracting",
        searchStatus: "indexing",
        ingestionErrorMessage: null,
        updatedAt: Date.now(),
        updatedBy: userId,
      });
      return { materialId: args.materialId, jobId: processingJob._id, processingStatus: "extracting" as const };
    }

    await assertLessonKnowledgeRateLimit(ctx, {
      action: "knowledge_material_ocr_retry",
      schoolId,
      actorUserId: userId,
    });

    const now = Date.now();
    const jobId = await ctx.db.insert("knowledgeOcrJobs", {
      schoolId,
      materialId: args.materialId,
      storageId: material.storageId,
      requestedByUserId: userId,
      provider: "openrouter_mistral_ocr",
      status: "queued",
      attempt: material.ingestionAttemptCount + 1,
      maxAttempts: MAX_KNOWLEDGE_MATERIAL_INGESTION_ATTEMPTS,
      ...(material.selectedPageRanges ? { selectedPageRanges: material.selectedPageRanges } : {}),
      ...(material.selectedPageNumbers?.length ? { selectedPageNumbers: material.selectedPageNumbers } : {}),
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(args.materialId, {
      processingStatus: "queued",
      searchStatus: "not_indexed",
      ingestionErrorMessage: null,
      ingestionAttemptCount: material.ingestionAttemptCount + 1,
      updatedAt: now,
      updatedBy: userId,
    });

    await recordContentAuditEventHelper(ctx, {
      schoolId,
      actorUserId: userId,
      actorRole,
      eventType: "ocr_requested",
      entityType: "knowledgeMaterial",
      materialId: args.materialId,
      changeSummary: "Queued provider-backed OCR for the stored file.",
    });

    await ctx.scheduler.runAfter(0, internal.functions.academic.lessonKnowledgeOcrActions.processKnowledgeMaterialOcrJobInternal, { jobId });
    return { materialId: args.materialId, jobId, processingStatus: "queued" as const };
  },
});

export const startKnowledgeMaterialOcrJobInternal = internalMutation({
  args: { jobId: v.id("knowledgeOcrJobs") },
  returns: v.object({
    jobId: v.id("knowledgeOcrJobs"),
    materialId: v.id("knowledgeMaterials"),
    schoolId: v.id("schools"),
    storageId: v.id("_storage"),
    requestedByUserId: v.id("users"),
    actorRole: teacherOrAdminRoleValidator,
    title: v.string(),
    description: v.union(v.string(), v.null()),
    topicLabel: v.string(),
    selectedPageNumbers: v.optional(v.array(v.number())),
    contentType: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) throw new ConvexError("OCR job not found");
    if (job.status !== "queued") throw new ConvexError("OCR job is not queued");
    const material = await ctx.db.get(job.materialId);
    if (!material || material.schoolId !== job.schoolId) throw new ConvexError("Knowledge material not found");
    const requester = await ctx.db.get(job.requestedByUserId);
    if (!requester || requester.schoolId !== job.schoolId || requester.isArchived) throw new ConvexError("OCR requester not found");
    const storageMeta = await ctx.db.system.get("_storage", job.storageId);
    if (!storageMeta) throw new ConvexError("Stored file metadata not found for OCR job");
    const actorRole: "admin" | "teacher" = requester.role === "admin" || requester.isSchoolAdmin === true ? "admin" : "teacher";
    const now = Date.now();
    await ctx.db.patch(args.jobId, { status: "processing", startedAt: now, updatedAt: now });
    await ctx.db.patch(job.materialId, { processingStatus: "extracting", searchStatus: "indexing", updatedAt: now, updatedBy: job.requestedByUserId });
    await recordContentAuditEventHelper(ctx, {
      schoolId: job.schoolId,
      actorUserId: job.requestedByUserId,
      actorRole,
      eventType: "ocr_started",
      entityType: "knowledgeMaterial",
      materialId: job.materialId,
      changeSummary: "Started provider-backed OCR for the stored file.",
    });
    return {
      jobId: job._id,
      materialId: job.materialId,
      schoolId: job.schoolId,
      storageId: job.storageId,
      requestedByUserId: job.requestedByUserId,
      actorRole,
      title: material.title,
      description: material.description ?? null,
      topicLabel: material.topicLabel,
      ...(job.selectedPageNumbers?.length ? { selectedPageNumbers: job.selectedPageNumbers } : {}),
      contentType: storageMeta.contentType ?? null,
    };
  },
});

async function completeKnowledgeMaterialOcrJobHelper(
  ctx: MutationCtx,
  args: {
    jobId: Id<"knowledgeOcrJobs">;
    status: "succeeded" | "failed";
    errorCode: string | null;
    errorMessage: string | null;
  },
) {
  const job = await ctx.db.get(args.jobId);
  if (!job) throw new ConvexError("OCR job not found");
  if (job.status !== "processing") {
    throw new ConvexError("OCR job is not processing");
  }
  const now = Date.now();
  await ctx.db.patch(args.jobId, {
    status: args.status,
    completedAt: now,
    updatedAt: now,
    ...(args.errorCode ? { errorCode: args.errorCode } : {}),
    ...(args.errorMessage ? { errorMessage: args.errorMessage } : {}),
  });
  const requester = await ctx.db.get(job.requestedByUserId);
  const actorRole: "admin" | "teacher" = requester?.role === "admin" || requester?.isSchoolAdmin === true ? "admin" : "teacher";
  await recordContentAuditEventHelper(ctx, {
    schoolId: job.schoolId,
    actorUserId: job.requestedByUserId,
    actorRole,
    eventType: args.status === "succeeded" ? "ocr_succeeded" : "ocr_failed",
    entityType: "knowledgeMaterial",
    materialId: job.materialId,
    changeSummary: args.status === "succeeded" ? "Provider-backed OCR succeeded." : args.errorMessage ?? "Provider-backed OCR failed.",
  });
}

export const completeKnowledgeMaterialOcrJobInternal = internalMutation({
  args: {
    jobId: v.id("knowledgeOcrJobs"),
    status: v.union(v.literal("succeeded"), v.literal("failed")),
    errorCode: v.union(v.string(), v.null()),
    errorMessage: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await completeKnowledgeMaterialOcrJobHelper(ctx, args);
    return null;
  },
});

export const finalizeKnowledgeMaterialOcrJobInternal = internalMutation({
  args: {
    jobId: v.id("knowledgeOcrJobs"),
    jobStatus: v.union(v.literal("succeeded"), v.literal("failed")),
    errorCode: v.union(v.string(), v.null()),
    errorMessage: v.union(v.string(), v.null()),
    materialId: v.id("knowledgeMaterials"),
    actorUserId: v.id("users"),
    actorRole: teacherOrAdminRoleValidator,
    schoolId: v.id("schools"),
    materialStatus: v.union(
      v.literal("ready"),
      v.literal("ocr_needed"),
      v.literal("failed")
    ),
    searchText: v.string(),
    labelSuggestions: v.array(v.string()),
    chunks: v.array(
      v.object({
        chunkIndex: v.number(),
        chunkText: v.string(),
        tokenEstimate: v.optional(v.number()),
        pageStart: v.optional(v.number()),
        pageEnd: v.optional(v.number()),
        pageNumbers: v.optional(v.array(v.number())),
      })
    ),
    ingestionErrorMessage: v.union(v.string(), v.null()),
    pdfPageCount: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Validate and commit both OCR job completion and material ingestion result in one atomic transaction.
    await completeKnowledgeMaterialOcrJobHelper(ctx, {
      jobId: args.jobId,
      status: args.jobStatus,
      errorCode: args.errorCode,
      errorMessage: args.errorMessage,
    });
    await applyKnowledgeMaterialIngestionResultHelper(ctx, {
      materialId: args.materialId,
      actorUserId: args.actorUserId,
      actorRole: args.actorRole,
      schoolId: args.schoolId,
      status: args.materialStatus,
      searchText: args.searchText,
      labelSuggestions: args.labelSuggestions,
      chunks: args.chunks,
      ingestionErrorMessage: args.ingestionErrorMessage,
      pdfPageCount: args.pdfPageCount,
    });
    return null;
  },
});

export const queueKnowledgeMaterialOcrInternal = internalMutation({
  args: {
    materialId: v.id("knowledgeMaterials"),
    schoolId: v.id("schools"),
    actorUserId: v.id("users"),
    actorRole: teacherOrAdminRoleValidator,
  },
  returns: v.union(
    v.object({
      jobId: v.id("knowledgeOcrJobs"),
    }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const material = await ctx.db.get(args.materialId);
    if (!material || material.schoolId !== args.schoolId || !material.storageId) {
      return null;
    }

    if (material.ingestionAttemptCount >= MAX_KNOWLEDGE_MATERIAL_INGESTION_ATTEMPTS) {
      return null;
    }

    const queuedJobs = await ctx.db
      .query("knowledgeOcrJobs")
      .withIndex("by_material_and_status", (q) => q.eq("materialId", args.materialId).eq("status", "queued"))
      .collect();
    const queuedJob = queuedJobs.find((job) => job.storageId === material.storageId);
    if (queuedJob) {
      return { jobId: queuedJob._id };
    }

    const processingJobs = await ctx.db
      .query("knowledgeOcrJobs")
      .withIndex("by_material_and_status", (q) => q.eq("materialId", args.materialId).eq("status", "processing"))
      .collect();
    const processingJob = processingJobs.find((job) => job.storageId === material.storageId);
    if (processingJob) {
      return { jobId: processingJob._id };
    }

    const now = Date.now();
    const jobId = await ctx.db.insert("knowledgeOcrJobs", {
      schoolId: args.schoolId,
      materialId: args.materialId,
      storageId: material.storageId,
      requestedByUserId: args.actorUserId,
      provider: "openrouter_mistral_ocr",
      status: "queued",
      attempt: material.ingestionAttemptCount + 1,
      maxAttempts: MAX_KNOWLEDGE_MATERIAL_INGESTION_ATTEMPTS,
      ...(material.selectedPageRanges ? { selectedPageRanges: material.selectedPageRanges } : {}),
      ...(material.selectedPageNumbers?.length ? { selectedPageNumbers: material.selectedPageNumbers } : {}),
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(args.materialId, {
      processingStatus: "queued",
      searchStatus: "not_indexed",
      ingestionErrorMessage: null,
      ingestionAttemptCount: material.ingestionAttemptCount + 1,
      updatedAt: now,
      updatedBy: args.actorUserId,
    });

    await recordContentAuditEventHelper(ctx, {
      schoolId: args.schoolId,
      actorUserId: args.actorUserId,
      actorRole: args.actorRole,
      eventType: "ocr_requested",
      entityType: "knowledgeMaterial",
      materialId: args.materialId,
      changeSummary: "Auto-queued provider-backed OCR for scanned or image-heavy file.",
    });

    return { jobId };
  },
});

export const retryKnowledgeMaterialIngestion = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    materialId: v.id("knowledgeMaterials"),
  },
  returns: v.object({
    materialId: v.id("knowledgeMaterials"),
    processingStatus: v.union(
      v.literal("awaiting_upload"),
      v.literal("queued"),
      v.literal("extracting"),
      v.literal("ocr_needed"),
      v.literal("ready"),
      v.literal("failed")
    ),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: TEACHER_PLANNING_CAPABILITIES });
    const actorRole = role === "admin" || isSchoolAdmin ? "admin" : "teacher";

    if (actorRole !== "teacher" && actorRole !== "admin") {
      throw new ConvexError("Knowledge material ingestion is restricted to staff");
    }

    const material = await ctx.db.get(args.materialId);
    if (!material || material.schoolId !== schoolId) {
      throw new ConvexError("Knowledge material not found");
    }

    if (!canManageKnowledgeMaterial(
      {
        userId,
        schoolId,
        role: actorRole,
        isSchoolAdmin: actorRole === "admin",
      },
      material as MaterialState
    )) {
      throw new ConvexError("You cannot manage this material");
    }

    const now = Date.now();
    const isStaleExtracting =
      material.processingStatus === "extracting" &&
      now - material.updatedAt >= MAX_KNOWLEDGE_MATERIAL_STALE_EXTRACTION_MS;
    const needsSelectedPagePdfTrim =
      Boolean(material.selectedPageNumbers?.length) && material.sourceFileMode !== "selected_pages";
    const canTrimSelectedPagePdf =
      needsSelectedPagePdfTrim &&
      (material.processingStatus !== "extracting" || isStaleExtracting);

    if (
      material.processingStatus !== "ocr_needed" &&
      material.processingStatus !== "failed" &&
      !isStaleExtracting &&
      !canTrimSelectedPagePdf
    ) {
      throw new ConvexError("This material does not need a retry");
    }

    if (material.ingestionAttemptCount >= MAX_KNOWLEDGE_MATERIAL_INGESTION_ATTEMPTS) {
      throw new ConvexError("This material has reached the retry limit");
    }

    await assertLessonKnowledgeRateLimit(ctx, {
      action: "knowledge_material_ingestion_retry",
      schoolId,
      actorUserId: userId,
    });

    await ctx.db.patch(args.materialId, {
      processingStatus: "queued",
      searchStatus: "not_indexed",
      ingestionErrorMessage: null,
      updatedAt: now,
      updatedBy: userId,
    });

    await recordContentAuditEventHelper(ctx, {
      schoolId,
      actorUserId: userId,
      actorRole,
      eventType: "retry_requested",
      entityType: "knowledgeMaterial",
      materialId: args.materialId,
      changeSummary: needsSelectedPagePdfTrim
        ? "Retrying ingestion to trim the stored PDF to selected pages."
        : isStaleExtracting
          ? "Retrying a stale knowledge material extraction job."
          : "Retrying the knowledge material ingestion pipeline.",
    });

    await queueKnowledgeMaterialProcessingHelper(ctx, {
      materialId: args.materialId,
      actorUserId: userId,
      actorRole,
      reason: "retry_requested",
    });

    return {
      materialId: args.materialId,
      processingStatus: "queued" as const,
    };
  },
});

export async function queueKnowledgeMaterialProcessingHelper(
  ctx: MutationCtx,
  args: {
    materialId: Id<"knowledgeMaterials">;
    actorUserId: Id<"users">;
    actorRole: "teacher" | "admin" | "student" | "system";
    reason: "upload_finalized" | "link_registered" | "retry_requested";
  },
) {
  const material = await ctx.db.get(args.materialId);
  if (!material) {
    throw new ConvexError("Knowledge material not found");
  }

  const now = Date.now();
  await ctx.db.patch(args.materialId, {
    processingStatus: "extracting",
    searchStatus: "indexing",
    ingestionErrorMessage: null,
    ingestionAttemptCount: material.ingestionAttemptCount + 1,
    updatedAt: now,
    updatedBy: args.actorUserId,
  });

  await recordContentAuditEventHelper(ctx, {
    schoolId: material.schoolId,
    actorUserId: args.actorUserId,
    actorRole: args.actorRole,
    eventType: "ingestion_started",
    entityType: "knowledgeMaterial",
    materialId: args.materialId,
    changeSummary: `Queued knowledge material ingestion after ${args.reason.replace(/_/g, " ")}.`,
  });

  const storageMeta = material.storageId
    ? ((await ctx.db.system.get("_storage", material.storageId)) as StorageMetadata | null)
    : null;
  let maxPagesPerOperation = material.maxPagesPerOperation;
  if (
    maxPagesPerOperation === undefined &&
    isKnowledgeMaterialPdfContentType(storageMeta?.contentType)
  ) {
    const storage = await getContractBoundStorageReadiness(
      ctx,
      material.schoolId,
      Date.now(),
    );
    if (storage.maxPagesPerOperation === null) {
      throw new ConvexError("An active PDF page entitlement is required for ingestion");
    }
    maxPagesPerOperation = storage.maxPagesPerOperation;
  }

  const snapshot: KnowledgeMaterialIngestionSnapshot = {
    materialId: material._id,
    schoolId: material.schoolId,
    ownerUserId: material.ownerUserId,
    ownerRole: material.ownerRole,
    sourceType: material.sourceType,
    visibility: material.visibility,
    reviewStatus: material.reviewStatus,
    title: material.title,
    ...(material.description ? { description: material.description } : {}),
    ...(material.subjectId ? { subjectId: material.subjectId } : {}),
    level: material.level,
    topicLabel: material.topicLabel,
    ...(material.topicId ? { topicId: material.topicId } : {}),
    ...(material.storageId ? { storageId: material.storageId } : {}),
    ...(storageMeta?.contentType ? { storageContentType: storageMeta.contentType } : {}),
    ...(material.selectedPageRanges ? { selectedPageRanges: material.selectedPageRanges } : {}),
    ...(material.selectedPageNumbers?.length ? { selectedPageNumbers: material.selectedPageNumbers } : {}),
    ...(maxPagesPerOperation !== undefined ? { maxPagesPerOperation } : {}),
    ...(material.sourceFileMode ? { sourceFileMode: material.sourceFileMode } : {}),
    ...(material.externalUrl ? { externalUrl: material.externalUrl } : {}),
    searchText: material.searchText,
    processingStatus: "extracting",
    processingAttemptCount: material.ingestionAttemptCount + 1,
  };

  await ctx.scheduler.runAfter(
    0,
    internal.functions.academic.lessonKnowledgeIngestionActions.processKnowledgeMaterialIngestionInternal,
    snapshot
  );
}

export const queueKnowledgeMaterialProcessingInternal = internalMutation({
  args: {
    materialId: v.id("knowledgeMaterials"),
    actorUserId: v.id("users"),
    actorRole: teacherOrAdminRoleValidator,
    reason: v.union(
      v.literal("upload_finalized"),
      v.literal("link_registered"),
      v.literal("retry_requested")
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await queueKnowledgeMaterialProcessingHelper(ctx, args);
    return null;
  },
});

export const replaceKnowledgeMaterialStorageInternal = internalMutation({
  args: {
    materialId: v.id("knowledgeMaterials"),
    schoolId: v.id("schools"),
    previousStorageId: v.id("_storage"),
    nextStorageId: v.id("_storage"),
    actorUserId: v.id("users"),
    sourcePdfPageCount: v.number(),
  },
  returns: v.object({
    status: v.union(v.literal("replaced"), v.literal("duplicate_removed")),
  }),
  handler: async (ctx, args) => {
    const material = await ctx.db.get(args.materialId);
    if (!material || material.schoolId !== args.schoolId) {
      throw new ConvexError("Knowledge material not found");
    }
    if (!material.storageId || material.storageId !== args.previousStorageId) {
      throw new ConvexError("Knowledge material storage changed before replacement");
    }
    if (args.previousStorageId === args.nextStorageId) {
      throw new ConvexError("Replacement storage must differ from previous storage");
    }
    await assertStorageClaimedOnlyBy(ctx, args.previousStorageId, {
      purpose: "knowledgeMaterial",
      ownerId: String(material._id),
    });
    await assertStorageUnclaimed(ctx, args.nextStorageId);
    const nextStorageMetadata = await ctx.db.system.get("_storage", args.nextStorageId);
    if (!nextStorageMetadata) {
      throw new ConvexError("Replacement storage metadata is unavailable");
    }
    const nextSha256 = storageSha256ToHex(nextStorageMetadata.sha256);
    const materialFingerprints = await ctx.db
      .query("knowledgeMaterialFileFingerprints")
      .withIndex("by_material", (q) => q.eq("materialId", material._id))
      .take(2);
    if (materialFingerprints.length > 1) {
      throw new ConvexError("Knowledge material fingerprints require reconciliation");
    }
    const matchingFingerprints = await ctx.db
      .query("knowledgeMaterialFileFingerprints")
      .withIndex("by_school_and_sha256", (q) =>
        q.eq("schoolId", material.schoolId).eq("sha256", nextSha256),
      )
      .take(2);
    const competingFingerprints = matchingFingerprints.filter(
      (row) => row._id !== materialFingerprints[0]?._id,
    );
    if (competingFingerprints.some((row) => row.status === "reserved")) {
      throw new ConvexError(
        "Matching PDF pages are still being uploaded. Retry after that upload completes.",
      );
    }
    if (competingFingerprints.some((row) => row.status === "completed" && row.materialId)) {
      const materialFingerprint = materialFingerprints[0];
      const uploadIntent = materialFingerprint?.uploadIntentId
        ? await ctx.db.get(materialFingerprint.uploadIntentId)
        : null;
      if (
        !materialFingerprint ||
        !uploadIntent ||
        uploadIntent.materialId !== material._id ||
        uploadIntent.status !== "completed"
      ) {
        throw new ConvexError("Duplicate upload cleanup requires operator reconciliation");
      }
      await releaseUsageQuotaHelper(ctx, {
        schoolId: material.schoolId,
        meterType: "storage_bytes",
        idempotencyKey: uploadIntent.quotaReservationKey,
      });
      await ctx.storage.delete(args.previousStorageId);
      await ctx.storage.delete(args.nextStorageId);
      await ctx.db.delete(materialFingerprint._id);
      await ctx.db.patch(uploadIntent._id, {
        status: "failed",
        materialId: undefined,
        failureReason: "Selected PDF pages duplicate an existing school knowledge material",
        updatedAt: Date.now(),
      });
      await ctx.db.delete(material._id);
      return { status: "duplicate_removed" as const };
    }
    if (competingFingerprints.length > 0) {
      throw new ConvexError("Matching PDF fingerprint requires operator reconciliation");
    }

    const now = Date.now();
    await ctx.db.patch(args.materialId, {
      storageId: args.nextStorageId,
      sourceFileMode: "selected_pages",
      sourcePdfPageCount: args.sourcePdfPageCount,
      fingerprintVersion: 1,
      updatedAt: now,
      updatedBy: args.actorUserId,
    });
    if (materialFingerprints[0]) {
      await ctx.db.patch(materialFingerprints[0]._id, {
        sha256: nextSha256,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("knowledgeMaterialFileFingerprints", {
        schoolId: material.schoolId,
        sha256: nextSha256,
        materialId: material._id,
        status: "completed",
        createdAt: now,
        updatedAt: now,
      });
    }

    await ctx.storage.delete(args.previousStorageId);
    return { status: "replaced" as const };
  },
});

async function applyKnowledgeMaterialIngestionResultHelper(
  ctx: MutationCtx,
  args: {
    materialId: Id<"knowledgeMaterials">;
    actorUserId: Id<"users">;
    actorRole: "teacher" | "admin" | "student" | "system";
    schoolId: Id<"schools">;
    status: "ready" | "ocr_needed" | "failed";
    searchText: string;
    labelSuggestions: string[];
    chunks: Array<{
      chunkIndex: number;
      chunkText: string;
      tokenEstimate?: number;
      pageStart?: number;
      pageEnd?: number;
      pageNumbers?: number[];
    }>;
    ingestionErrorMessage: string | null;
    pdfPageCount?: number;
  },
) {
  const material = await ctx.db.get(args.materialId);
  if (!material || material.schoolId !== args.schoolId) {
    throw new ConvexError("Knowledge material not found");
  }

  await deleteExistingMaterialChunks(ctx, args.materialId, args.schoolId);

  const now = Date.now();
  if (args.status === "ready") {
    await Promise.all(
      args.chunks.map((chunk) =>
        ctx.db.insert("knowledgeMaterialChunks", {
          schoolId: args.schoolId,
          materialId: args.materialId,
          ...(material.topicId ? { topicId: material.topicId } : {}),
          chunkIndex: chunk.chunkIndex,
          chunkText: chunk.chunkText,
          searchText: chunk.chunkText,
          visibility: material.visibility,
          reviewStatus: material.reviewStatus,
          searchStatus: "indexed",
          ...(chunk.tokenEstimate !== undefined ? { tokenEstimate: chunk.tokenEstimate } : {}),
          ...(chunk.pageStart !== undefined ? { pageStart: chunk.pageStart } : {}),
          ...(chunk.pageEnd !== undefined ? { pageEnd: chunk.pageEnd } : {}),
          ...(chunk.pageNumbers !== undefined ? { pageNumbers: chunk.pageNumbers } : {}),
          createdAt: now,
          updatedAt: now,
        }),
      ),
    );
  }

  await ctx.db.patch(args.materialId, {
    searchStatus: args.status === "ready" ? "indexed" : "failed",
    processingStatus: args.status,
    searchText: args.searchText,
    labelSuggestions: args.labelSuggestions,
    chunkCount: args.chunks.length,
    indexedAt: args.status === "ready" ? now : null,
    ...(args.pdfPageCount !== undefined ? { pdfPageCount: args.pdfPageCount } : {}),
    ingestionErrorMessage: args.ingestionErrorMessage,
    updatedAt: now,
    updatedBy: args.actorUserId,
  });

  await recordContentAuditEventHelper(ctx, {
    schoolId: args.schoolId,
    actorUserId: args.actorUserId,
    actorRole: args.actorRole,
    eventType:
      args.status === "ready"
        ? "extraction_completed"
        : args.status === "ocr_needed"
          ? "ocr_needed"
          : "ingestion_failed",
    entityType: "knowledgeMaterial",
    materialId: args.materialId,
    changeSummary:
      args.status === "ready"
        ? `Indexed ${args.chunks.length} material chunk(s) from the uploaded source.`
        : args.status === "ocr_needed"
          ? args.ingestionErrorMessage ??
            "Native extraction was inadequate and OCR is not enabled in this workflow yet."
          : `Knowledge material ingestion failed: ${args.ingestionErrorMessage ?? "unknown error"}`,
  });
}

export const applyKnowledgeMaterialIngestionResultInternal = internalMutation({
  args: {
    materialId: v.id("knowledgeMaterials"),
    actorUserId: v.id("users"),
    actorRole: teacherOrAdminRoleValidator,
    schoolId: v.id("schools"),
    status: v.union(
      v.literal("ready"),
      v.literal("ocr_needed"),
      v.literal("failed")
    ),
    searchText: v.string(),
    labelSuggestions: v.array(v.string()),
    chunks: v.array(
      v.object({
        chunkIndex: v.number(),
        chunkText: v.string(),
        tokenEstimate: v.optional(v.number()),
        pageStart: v.optional(v.number()),
        pageEnd: v.optional(v.number()),
        pageNumbers: v.optional(v.array(v.number())),
      })
    ),
    ingestionErrorMessage: v.union(v.string(), v.null()),
    pdfPageCount: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await applyKnowledgeMaterialIngestionResultHelper(ctx, args);
    return null;
  },
});
