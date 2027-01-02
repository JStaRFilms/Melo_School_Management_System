import { seedReviewedTenantOperator } from "./securityFixtures";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { PDFDocument } from "pdf-lib";
import {
  CORE_BASIC_PER_STUDENT_KOBO,
  CORE_BASIC_SETUP_FEE_KOBO,
} from "../commercial";

declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

const convexRoot = new URL("../../../", import.meta.url).pathname;
const rawModules = import.meta.glob([
  "../../../**/*.ts",
  "!../../../**/*.test.ts",
]);
const modules = Object.fromEntries(
  Object.entries(rawModules).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ])
);

const commercialApi = api.functions.academic.commercial;
const meteringApi = api.functions.academic.metering;
const assetsApi = api.functions.academic.assets;
const commercialInternal = internal.functions.academic.commercial;
const meteringInternal = internal.functions.academic.metering;
const assetsInternal = internal.functions.academic.assets;
const assetsMigrationInternal = internal.functions.academic.assetsMigration;

function tenantSession(t: ReturnType<typeof convexTest>) {
  return t.withIdentity({
    tokenIdentifier: "test|reviewed",
    subject: "reviewed",
  });
}

function assertExists<T>(value: T): asserts value is NonNullable<T> {
  if (value === null || value === undefined) throw new Error("Expected a result");
}

type AuthenticatedTest = ReturnType<ReturnType<typeof convexTest>["withIdentity"]>;
type TestClient = ReturnType<typeof convexTest> | AuthenticatedTest;
function createHarness() {
  return convexTest(schema, modules);
}

async function finalizeAsset(
  t: ReturnType<typeof createHarness>,
  schoolId: Id<"schools">,
  fileName: string,
  category: string,
  blob: Blob
) {
  await t.mutation(meteringInternal.allocateQuota, {
    schoolId,
    meterType: "storage_bytes",
    allocatedUnits: 100 * 1024 * 1024,
  });
  return await t.run(async (ctx) => {
    const allocation = await ctx.db.query("usageMeterAllocations").withIndex("by_school_and_meter", q => q.eq("schoolId", schoolId).eq("meterType", "storage_bytes")).unique();
    if (!allocation) throw new Error("fixture allocation missing");
    const storageId = await ctx.storage.store(blob);
    const byteSize = blob.size;
    await ctx.db.patch(allocation._id, {
      consumedUnits: allocation.consumedUnits + byteSize,
      activeStorageBytes: (allocation.activeStorageBytes ?? 0) + byteSize,
      updatedAt: Date.now(),
    });
    const assetId = await ctx.db.insert("schoolAssets", {
      schoolId,
      storageId,
      fileName,
      category,
      mimeType: blob.type || "application/octet-stream",
      byteSize,
      sha256: `historical-fixture-${String(storageId)}`,
      validationStatus: "pending",
      scanStatus: "quarantined",
      isTrashed: false,
      storageAccountingInitializedAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return await ctx.db.get(assetId);
  });
}

async function setupTestHarness(t: ReturnType<typeof convexTest>) {
  const now = Date.now();
  return await t.run(async (ctx) => {
    // 1. Create School
    const schoolId = await ctx.db.insert("schools", {
      name: "Olive Blessed Crest Academy",
      slug: "olive-crest",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("platformAdmins", {
      authId: "platform-admin",
      authTokenIdentifier: "https://auth.school.test|platform-admin",
      email: "platform-admin@school.test",
      name: "Test Platform Administrator",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    await seedReviewedTenantOperator(ctx, [schoolId], "test|reviewed");

    // 2. Create Admin User
    const adminUserId = await ctx.db.insert("users", {
      schoolId,
      authId: "auth-admin-comm",
      authTokenIdentifier: "https://auth.school.test|admin-comm",
      name: "Bursar Adeleke",
      email: "bursar@olivecrest.edu.ng",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });

    // 3. Create Person
    const personId = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.school.test|person-comm",
      email: "bursar.personal@gmail.com",
      name: "Babatunde Adeleke",
      status: "active",
      primarySchoolId: schoolId,
      createdAt: now,
      updatedAt: now,
    });

    return {
      schoolId,
      adminUserId,
      personId,
    };
  });
}

describe("B-08 / M7 (PR-H): Commercial Catalog, Usage Metering, and Asset Security (F7/H8/H9)", () => {
  describe("1. Commercial Catalog Seeding & Mode A vs Mode B Settlement Mathematics", () => {
    it("seeds Core/Basic at ₦1,000/student/term + ₦30,000 setup fee and verifies idempotent seeding", async () => {
      const t = convexTest(schema, modules);
      await setupTestHarness(t);

      // Seed catalog
      const plan1 = await t.mutation(commercialInternal.seedCommercialCatalog, {});
      assertExists(plan1);
      expect(plan1.code).toBe("core_basic");
      expect(plan1.perStudentFeeKobo).toBe(CORE_BASIC_PER_STUDENT_KOBO); // 100,000 kobo (₦1,000)
      expect(plan1.termSetupFeeKobo).toBe(CORE_BASIC_SETUP_FEE_KOBO); // 3,000,000 kobo (₦30,000)
      expect(plan1.currency).toBe("NGN");
      expect(plan1.billingCadence).toBe("termly");

      // Idempotent check
      const plan2 = await t.mutation(commercialInternal.seedCommercialCatalog, {});
      assertExists(plan2);
      expect(plan2._id).toBe(plan1._id);
    });

  });

  describe("3. Public finance and metering entry-point authorization", () => {
    it("denies unauthenticated and cross-tenant subscription, settlement, and metering reads", async () => {
      const t = convexTest(schema, modules);
      const { schoolId } = await setupTestHarness(t);
      const schoolB = await t.run(async (ctx) => {
        const now = Date.now();
        const schoolB = await ctx.db.insert("schools", { name: "Finance Other", slug: "finance-other", status: "active", createdAt: now, updatedAt: now });
        const personA = await ctx.db.insert("persons", { authTokenIdentifier: "https://auth.school.test|finance-a", email: "finance-a@test", name: "Finance A", status: "active", primarySchoolId: schoolId, createdAt: now, updatedAt: now });
        await ctx.db.insert("branchMemberships", { personId: personA, schoolId, status: "active", isDefaultBranch: true, joinedAt: now, updatedAt: now });
        return schoolB;
      });
      const crossTenant = t.withIdentity({ tokenIdentifier: "https://auth.school.test|finance-a", subject: "finance-a" });
      const expectDenied = async (operation: () => Promise<unknown>, message = "Not authorized") => {
        await expect(operation()).rejects.toThrow(message);
      };
      const operations = (client: TestClient) => [
        () => client.query(commercialApi.getSettlementLedger, { schoolId: schoolB }),
        () => client.query(commercialApi.getSettlementByRef, { schoolId: schoolB, transactionRef: "other" }),
        () => client.query(commercialApi.getSchoolSubscription, { schoolId: schoolB }),
        () => client.query(meteringApi.getUsageStatus, { schoolId: schoolB }),
        () => client.query(meteringApi.listUsageEvents, { schoolId: schoolB }),
      ];
      for (const operation of operations(t)) await expectDenied(operation, "UNAUTHENTICATED");
      for (const operation of operations(crossTenant)) await expectDenied(operation);
    });
  });

  describe("4. Durable quota reservation lifecycle", () => {
    it("serializes concurrent reservations and makes retry, terminal transitions, and provider failure safe", async () => {
      const t = convexTest(schema, modules);
      const { schoolId } = await setupTestHarness(t);
      await t.mutation(meteringInternal.allocateQuota, { schoolId, meterType: "ocr_pages", allocatedUnits: 1_000 });
      const [first, second] = await Promise.all([
        t.mutation(meteringInternal.reserveUsageQuota, { schoolId, meterType: "ocr_pages", unitsRequested: 600, idempotencyKey: "concurrent-a", operationName: "ocr" }),
        t.mutation(meteringInternal.reserveUsageQuota, { schoolId, meterType: "ocr_pages", unitsRequested: 600, idempotencyKey: "concurrent-b", operationName: "ocr" }),
      ]);
      expect([first.allowed, second.allowed].filter(Boolean)).toHaveLength(1);
      const accepted = first.allowed ? first : second;
      const retry = await t.mutation(meteringInternal.reserveUsageQuota, { schoolId, meterType: "ocr_pages", unitsRequested: 600, idempotencyKey: accepted.reservationId, operationName: "ocr" });
      expect(retry).toEqual(accepted);
      await expect(t.mutation(meteringInternal.reserveUsageQuota, { schoolId, meterType: "ocr_pages", unitsRequested: 599, idempotencyKey: accepted.reservationId, operationName: "ocr" })).rejects.toThrow("already bound");

      // A provider failure releases exactly the original reservation and is retry-safe.
      const released = await t.mutation(meteringInternal.releaseUsageQuota, { schoolId, meterType: "ocr_pages", idempotencyKey: accepted.reservationId });
      expect(released.remainingUnits).toBe(1_000);
      await expect(t.mutation(meteringInternal.commitUsageQuota, { schoolId, meterType: "ocr_pages", idempotencyKey: accepted.reservationId, operationName: "ocr", description: "late provider success", actualUnits: 600, measurementMetadata: { source: "provider_usage", measuredAt: Date.now() } })).rejects.toThrow("Only reserved usage");
      expect(await t.mutation(meteringInternal.releaseUsageQuota, { schoolId, meterType: "ocr_pages", idempotencyKey: accepted.reservationId })).toEqual(released);

      const commitReservation = await t.mutation(meteringInternal.reserveUsageQuota, { schoolId, meterType: "ocr_pages", unitsRequested: 400, idempotencyKey: "commit-once", operationName: "ocr" });
      const committed = await t.mutation(meteringInternal.commitUsageQuota, { schoolId, meterType: "ocr_pages", idempotencyKey: commitReservation.reservationId, operationName: "ocr", description: "provider completed", actualUnits: 250, measurementMetadata: { source: "provider_usage", measuredAt: Date.now(), reference: "ocr-1" } });
      expect(committed).toMatchObject({ totalConsumed: 250, reservedUnits: 0, remainingUnits: 750 });
      expect(await t.mutation(meteringInternal.commitUsageQuota, { schoolId, meterType: "ocr_pages", idempotencyKey: commitReservation.reservationId, operationName: "ocr", description: "provider completed", actualUnits: 250, measurementMetadata: { source: "provider_usage", measuredAt: Date.now(), reference: "ocr-1" } })).toEqual(committed);
      await expect(t.mutation(meteringInternal.releaseUsageQuota, { schoolId, meterType: "ocr_pages", idempotencyKey: commitReservation.reservationId })).rejects.toThrow("Only reserved usage");
    });
  });

  describe("5. Storage-object tenancy and scheduled cleanup", () => {
    it("does not issue tenant or cross-tenant upload intents from generic transport", async () => {
      const t = convexTest(schema, modules);
      const { schoolId } = await setupTestHarness(t);
      const schoolB = await t.run(async (ctx) => {
        const now = Date.now();
        const school = await ctx.db.insert("schools", { name: "Storage Boundary Academy", slug: "storage-boundary", status: "active", createdAt: now, updatedAt: now });
        await seedReviewedTenantOperator(ctx, [school], "test|reviewed");
        return school;
      });
      await t.mutation(meteringInternal.allocateQuota, { schoolId, meterType: "storage_bytes", allocatedUnits: 10_000 });
      await t.mutation(meteringInternal.allocateQuota, { schoolId: schoolB, meterType: "storage_bytes", allocatedUnits: 10_000 });
      await expect(tenantSession(t).mutation(assetsApi.createAssetUploadIntent, { schoolId })).rejects.toThrow("Uploads unavailable");
      await expect(tenantSession(t).mutation(assetsApi.createAssetUploadIntent, { schoolId: schoolB })).rejects.toThrow("Uploads unavailable");
      const allocations = await t.run(async (ctx) => Promise.all([schoolId, schoolB].map(id => ctx.db.query("usageMeterAllocations").withIndex("by_school_and_meter", q => q.eq("schoolId", id).eq("meterType", "storage_bytes")).unique())));
      expect(allocations).toEqual(expect.arrayContaining([expect.objectContaining({ consumedUnits: 0, reservedUnits: 0 }), expect.objectContaining({ consumedUnits: 0, reservedUnits: 0 })]));
    });
  });

  describe("5. Legacy asset migration and storage claims", () => {

    it("keeps candidate transport disabled across concurrent and cross-tenant attempts", async () => {
      const t = convexTest(schema, modules);
      const { schoolId } = await setupTestHarness(t);
      const schoolB = await t.run(async (ctx) => {
        const now = Date.now();
        const school = await ctx.db.insert("schools", { name: "Candidate Boundary Academy", slug: "candidate-boundary", status: "active", createdAt: now, updatedAt: now });
        await seedReviewedTenantOperator(ctx, [school], "test|reviewed");
        return school;
      });
      const sourceA = await finalizeAsset(t, schoolId, "source-a.png", "test", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" }));
      const sourceB = await finalizeAsset(t, schoolB, "source-b.png", "test", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4])], { type: "image/png" }));
      assertExists(sourceA);
      assertExists(sourceB);
      const candidateStorageId = await t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1])], { type: "application/pdf" })));
      const [sourceAMetadata, sourceBMetadata, candidateMetadata] = await t.run(async (ctx) => Promise.all([
        ctx.db.system.get("_storage", sourceA.storageId),
        ctx.db.system.get("_storage", sourceB.storageId),
        ctx.db.system.get("_storage", candidateStorageId),
      ]));
      assertExists(sourceAMetadata);
      assertExists(sourceBMetadata);
      assertExists(candidateMetadata);
      const claimA = t.mutation(assetsInternal.recordPdfCompressionCandidateEvidence, {
        schoolId, assetId: sourceA._id, sourceStorageId: sourceA.storageId, sourceSha256: sourceAMetadata.sha256,
        candidateStorageId, candidateSha256: candidateMetadata.sha256, candidateByteSize: candidateMetadata.size, optimizerVersion: "test",
        verified: true,
      });
      const claimB = t.mutation(assetsInternal.recordPdfCompressionCandidateEvidence, {
        schoolId: schoolB, assetId: sourceB._id, sourceStorageId: sourceB.storageId, sourceSha256: sourceBMetadata.sha256,
        candidateStorageId, candidateSha256: candidateMetadata.sha256, candidateByteSize: candidateMetadata.size, optimizerVersion: "test",
        verified: true,
      });
      const claims = await Promise.allSettled([claimA, claimB]);
      expect(claims.filter((claim) => claim.status === "fulfilled")).toHaveLength(0);
      expect(claims.filter((claim) => claim.status === "rejected")).toHaveLength(2);

      await expect(tenantSession(t).mutation(assetsApi.createAssetUploadIntent, { schoolId })).rejects.toThrow("Uploads unavailable");
      await expect(t.mutation(assetsInternal.recordPdfCompressionCandidateEvidence, {
        schoolId: schoolB, assetId: sourceB._id, sourceStorageId: sourceB.storageId, sourceSha256: sourceBMetadata.sha256,
        candidateStorageId, candidateSha256: candidateMetadata.sha256, candidateByteSize: candidateMetadata.size, optimizerVersion: "test",
        verified: true,
      })).rejects.toThrow("Uploads unavailable");
    });

  });

  describe("5. Public entry-point authorization", () => {
    it("rejects unauthenticated asset uploads and denies cross-tenant reads", async () => {
      const t = convexTest(schema, modules);
      const { schoolId } = await setupTestHarness(t);
      await expect(t.mutation(assetsApi.createAssetUploadIntent, { schoolId })).rejects.toThrow("UNAUTHENTICATED");

      const schoolB = await t.run(async (ctx) => {
        const now = Date.now();
        const schoolB = await ctx.db.insert("schools", {
          name: "Cross Tenant Academy",
          slug: "cross-tenant-academy",
          status: "active",
          createdAt: now,
          updatedAt: now,
        });
        const personId = await ctx.db.insert("persons", {
          authTokenIdentifier: "https://auth.school.test|school-a-user",
          email: "school-a-user@test",
          name: "School A User",
          status: "active",
          primarySchoolId: schoolId,
          createdAt: now,
          updatedAt: now,
        });
        const userId = await ctx.db.insert("users", {
          schoolId,
          authId: "school-a-user",
          authTokenIdentifier: "https://auth.school.test|school-a-user",
          personId,
          name: "School A User",
          email: "school-a-user@test",
          role: "teacher",
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.insert("branchMemberships", {
          personId,
          schoolId,
          status: "active",
          isDefaultBranch: true,
          legacyUserId: userId,
          joinedAt: now,
          updatedAt: now,
        });
        return schoolB;
      });

      const schoolAUser = t.withIdentity({
        tokenIdentifier: "https://auth.school.test|school-a-user",
        subject: "school-a-user",
      });
      await expect(
        schoolAUser.query(assetsApi.listSchoolAssets, { schoolId: schoolB })
      ).rejects.toThrow("Not authorized");
    });
  });

  describe("6. Server-verified PDF commit", () => {
    it("keeps PDF promotion closed even for verified evidence and supports historical rollback", async () => {
      const t = convexTest(schema, modules);
      const { schoolId } = await setupTestHarness(t);
      const sourceDocument = await PDFDocument.create();
      for (let index = 0; index < 3; index += 1) {
        const page = sourceDocument.addPage([600, 400]);
        page.drawText(`Page ${index + 1} ${"source content ".repeat(250)}`, { x: 20, y: 350, size: 8 });
      }
      const sourceBytes = new Uint8Array(await sourceDocument.save());
      const asset = await finalizeAsset(t, schoolId, "report.pdf", "reports", new Blob([sourceBytes.buffer], { type: "application/pdf" }));
      assertExists(asset);
      await t.action(assetsInternal.validateAssetMagicBytes, { assetId: asset._id });
      await t.mutation(assetsInternal.beginAssetScan, { assetId: asset._id });
      await t.mutation(assetsInternal.processAssetScanResult, { assetId: asset._id, scanResult: "clean", scannerEngine: "approved-test-scanner" });

      const optimizedDocument = await PDFDocument.create();
      for (let index = 0; index < 3; index += 1) optimizedDocument.addPage([600, 400]).drawText(`Page ${index + 1}`, { x: 20, y: 350, size: 8 });
      const optimizedBytes = new Uint8Array(await optimizedDocument.save({ useObjectStreams: true }));
      const optimized = await t.run((ctx) => ctx.storage.store(new Blob([optimizedBytes.buffer], { type: "application/pdf" })));
      await expect(t.action(assetsInternal.verifyPdfCompressionCandidateForAsset, { schoolId, assetId: asset._id, candidateStorageId: optimized, optimizerVersion: "test-v1" })).rejects.toThrow("Uploads unavailable");
      expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(optimized)))).toBe(true);
      expect(await t.run((ctx) => ctx.db.query("pdfCompressionCandidates").withIndex("by_candidate_storage", q => q.eq("candidateStorageId", optimized)).take(1))).toHaveLength(0);
      let storageAllocation = await t.run((ctx) =>
        ctx.db.query("usageMeterAllocations").withIndex("by_school_and_meter", (q) => q.eq("schoolId", schoolId).eq("meterType", "storage_bytes")).unique()
      );
      // Synthetic historical promoted state proves existing rollback remains usable,
      // including when the finalized upload intent still owns the original bytes.
      await t.run(async ctx => {
        const metadata = await ctx.db.system.get("_storage", optimized);
        assertExists(metadata); assertExists(storageAllocation);
        await ctx.db.insert("assetUploadIntents", {
          schoolId,
          storageId: asset.storageId,
          assetId: asset._id,
          status: "finalized",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        await ctx.db.patch(asset._id, { storageId: optimized, byteSize: metadata.size, sha256: metadata.sha256, rollbackStorageId: asset.storageId, rollbackExpiryAt: Date.now() + 86400000, isOptimized: true });
        await ctx.db.patch(storageAllocation._id, { activeStorageBytes: metadata.size, tempStorageBytes: asset.byteSize });
      });

      const rollbackHold = await tenantSession(t).mutation(assetsApi.applyRetentionHold, { schoolId, assetId: asset._id, holdReason: "Retain both versions" });
      assertExists(rollbackHold);
      await expect(t.mutation(assetsInternal.rollbackOptimizedPdfAsset, { schoolId, assetId: asset._id })).rejects.toThrow("Retention hold");
      expect(await t.run(async ctx => (await ctx.storage.get(asset.storageId)) !== null)).toBe(true);
      await tenantSession(t).mutation(assetsApi.removeRetentionHold, { schoolId, holdId: rollbackHold._id });
      const rolledBack = await t.mutation(assetsInternal.rollbackOptimizedPdfAsset, { schoolId, assetId: asset._id });
      const sourceMetadata = await t.run((ctx) => ctx.db.system.get("_storage", asset.storageId));
      expect(rolledBack).toMatchObject({ storageId: asset.storageId, byteSize: sourceMetadata?.size, sha256: sourceMetadata?.sha256, isOptimized: false });
      storageAllocation = await t.run((ctx) =>
        ctx.db.query("usageMeterAllocations").withIndex("by_school_and_meter", (q) => q.eq("schoolId", schoolId).eq("meterType", "storage_bytes")).unique()
      );
      expect(storageAllocation).toMatchObject({
        activeStorageBytes: sourceMetadata?.size,
        tempStorageBytes: 0,
      });
    });
  });

});
