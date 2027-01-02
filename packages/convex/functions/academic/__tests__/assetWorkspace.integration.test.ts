import { seedReviewedTenantOperator, seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";
const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const a = api.functions.academic.assets;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Owner", slug: "owner", status: "active", createdAt: now, updatedAt: now });
    const otherId = await ctx.db.insert("schools", { name: "Recipient", slug: "recipient", status: "active", createdAt: now, updatedAt: now });
    const outsiderId = await ctx.db.insert("schools", { name: "Outsider", slug: "outsider", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("platformAdmins", { authId: "platform", authTokenIdentifier: "test|platform", name: "Operator", email: "operator@test.invalid", isActive: true, createdAt: now, updatedAt: now });
    const userId = await ctx.db.insert("users", { schoolId, authId: "admin", authTokenIdentifier: "test|admin", name: "Principal", email: "admin@test.invalid", role: "admin", isSchoolAdmin: true, createdAt: now, updatedAt: now });
    const personId = await ctx.db.insert("persons", { name: "Owner", email: "owner@test.invalid", status: "active", createdAt: now, updatedAt: now });
    const groupId = await ctx.db.insert("schoolGroups", { name: "Group", slug: "group", proprietorPersonId: personId, status: "active", settingsVersion: 1, createdAt: now, updatedAt: now });
    for (const id of [schoolId, otherId]) await ctx.db.insert("schoolGroupBranches", { schoolId: id, groupId, isHeadquarters: id === schoolId, linkedAt: now });
    const storageId = await ctx.storage.store(new Blob(["%PDF-synthetic"], { type: "application/pdf" }));
    const metadata = await ctx.db.system.get("_storage", storageId);
    if (!metadata) throw new Error("fixture storage missing");
    const assetId = await ctx.db.insert("schoolAssets", { schoolId, storageId, fileName: "Policy.pdf", category: "Policy", mimeType: "application/pdf", byteSize: metadata.size, sha256: metadata.sha256, scanStatus: "quarantined", validationStatus: "pending", isTrashed: false, uploadedByUserId: userId, storageAccountingInitializedAt: now, createdAt: now, updatedAt: now });
    await ctx.db.insert("usageMeterAllocations", { schoolId, meterType: "storage_bytes", allocatedUnits: 10000, consumedUnits: metadata.size, reservedUnits: 0, activeStorageBytes: metadata.size, trashStorageBytes: 0, tempStorageBytes: 0, resetCadence: "termly", lastResetAt: now, updatedAt: now });
    await seedReviewedTenantOperator(ctx, [schoolId, otherId], "test|reviewed");
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], "test|source-share", ["assets.group_share.manage"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [otherId], "test|recipient-library", ["assets.library.view"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [outsiderId], "test|outsider-share", ["assets.group_share.manage"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], "test|restore-only", ["assets.library.view", "assets.restore"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], "test|hold-only", ["assets.library.view", "assets.holds.apply"]);
    return { schoolId, otherId, outsiderId, assetId, storageId, size: metadata.size };
  });
  return {
    t,
    p: t.withIdentity({ tokenIdentifier: "test|reviewed", subject: "reviewed" }),
    principal: t.withIdentity({ tokenIdentifier: "test|admin", subject: "admin" }),
    restorer: t.withIdentity({ tokenIdentifier: "test|restore-only", subject: "restore-only" }),
    holdOperator: t.withIdentity({ tokenIdentifier: "test|hold-only", subject: "hold-only" }),
    ...ids,
  };
}
it("authorizes every branch, projects no storage references and keeps delivery closed for clean flags", async () => {
  const { t, p, schoolId, otherId, assetId } = await fixture();
  await expect(t.query(a.getWorkspace, { schoolId })).rejects.toThrow();
  await expect(p.query(a.inspectAsset, { schoolId: otherId, assetId })).rejects.toThrow("branch");
  const row = await p.query(a.inspectAsset, { schoolId, assetId });
  expect(row).not.toHaveProperty("storageId"); expect(row).not.toHaveProperty("rollbackStorageId");
  await t.run(ctx => ctx.db.patch(assetId, { scanStatus: "clean", validationStatus: "valid" }));
  await expect(p.query(a.getDownloadableAssetUrl, { schoolId, assetId })).rejects.toThrow("approval required");
  expect(await p.query(a.getWorkspace, { schoolId })).toMatchObject({ downloadAvailable: false, optimizationAvailable: false, policyReference: null });
  await t.run(ctx => ctx.db.patch(assetId, { scanStatus: "scanning" }));
  await t.mutation(internal.functions.academic.assets.recordAssetScanFailure, { assetId, code: "timeout" });
  expect(await p.query(a.inspectAsset, { schoolId, assetId })).toMatchObject({ scanStatus: "failed", scanFailureCode: "timeout" });
  await expect(p.query(a.getDownloadableAssetUrl, { schoolId, assetId })).rejects.toThrow("Access Denied");
  await t.mutation(internal.functions.academic.assets.beginAssetScan, { assetId });
  expect(await p.query(a.inspectAsset, { schoolId, assetId })).toMatchObject({ scanStatus: "scanning", scanFailureCode: null });
});
it("archive is active charged storage, Trash follows policy and restore preserves archive, owner and shares", async () => {
  const { t, p, schoolId, otherId, assetId, size } = await fixture();
  await t.mutation(internal.functions.academic.assets.configurePolicy, { schoolId, maxFileSizeBytes: 1024, trashRetentionDays: 7, policyReference: "approved synthetic policy" });
  await p.mutation(a.setBranchShare, { schoolId, assetId, recipientSchoolId: otherId, shared: true });
  await p.mutation(a.setArchived, { schoolId, assetId, archived: true });
  const pageArgs = { schoolId, paginationOpts: { numItems: 30, cursor: null } };
  expect((await p.query(a.listAssets, { ...pageArgs, workspace: "library" })).page).toHaveLength(0);
  expect((await p.query(a.listAssets, { ...pageArgs, workspace: "archive" })).page).toHaveLength(1);
  expect((await p.query(a.getWorkspace, { schoolId })).storage).toMatchObject({ active: size, trash: 0, consumed: size });
  await p.mutation(a.trashAsset, { schoolId, assetId });
  const trashed = await p.query(a.inspectAsset, { schoolId, assetId });
  expect(trashed.purgeScheduledAt).toBe(Date.now() + 7 * 86400000);
  expect((await p.query(a.getWorkspace, { schoolId })).storage).toMatchObject({ active: 0, trash: size, consumed: size });
  await p.mutation(a.restoreAsset, { schoolId, assetId });
  const restored = await p.query(a.inspectAsset, { schoolId, assetId });
  expect(restored.archivedAt).not.toBeNull(); expect(restored.ownerName).toBe("Principal"); expect(restored.shares).toHaveLength(1);
});

it("keeps an existing share idempotent at the recipient cap", async () => {
  const { t, p, schoolId, otherId, assetId } = await fixture();
  await p.mutation(a.setBranchShare, {
    schoolId,
    assetId,
    recipientSchoolId: otherId,
    shared: true,
  });
  await t.run(async (ctx) => {
    for (let index = 0; index < 49; index += 1) {
      await ctx.db.insert("assetBranchShares", {
        assetId,
        ownerSchoolId: schoolId,
        recipientSchoolId: otherId,
        createdAt: Date.now() + index,
      });
    }
  });
  await expect(
    p.mutation(a.setBranchShare, {
      schoolId,
      assetId,
      recipientSchoolId: otherId,
      shared: true,
    }),
  ).resolves.toBeNull();
});

it("membership alone shares nothing; explicit grants are tenant-bound and revoked immediately", async () => {
  const { p, schoolId, otherId, assetId } = await fixture();
  expect((await p.query(a.listSharedAssets, { schoolId: otherId })).rows).toHaveLength(0);
  await expect(p.mutation(a.setBranchShare, { schoolId: otherId, assetId, recipientSchoolId: schoolId, shared: true })).rejects.toThrow();
  await p.mutation(a.setBranchShare, { schoolId, assetId, recipientSchoolId: otherId, shared: true });
  expect((await p.query(a.listSharedAssets, { schoolId: otherId })).rows).toHaveLength(1);
  await p.mutation(a.setBranchShare, { schoolId, assetId, recipientSchoolId: otherId, shared: false });
  expect((await p.query(a.listSharedAssets, { schoolId: otherId })).rows).toHaveLength(0);
});

it("holds have separate removal authority; confirmed purge cannot override holds or release charged bytes", async () => {
  const { t, p, holdOperator, schoolId, assetId, size } = await fixture();
  const hold = await holdOperator.mutation(a.applyRetentionHold, { schoolId, assetId, holdReason: "Statutory retention" });
  if (!hold) throw new Error("missing hold");
  await expect(holdOperator.mutation(a.removeRetentionHold, { schoolId, holdId: hold._id })).rejects.toThrow("assets.holds.remove");
  await p.mutation(a.trashAsset, { schoolId, assetId });
  await expect(p.mutation(a.permanentPurgeAsset, { schoolId, assetId, confirmation: "PURGE wrong.pdf" })).rejects.toThrow("confirmation");
  await expect(p.mutation(a.permanentPurgeAsset, { schoolId, assetId, confirmation: "PURGE Policy.pdf" })).rejects.toThrow("hold");
  await t.run(ctx => ctx.db.patch(assetId, { purgeScheduledAt: Date.now() - 1 }));
  await t.mutation(internal.functions.academic.assets.cleanupExpiredAssetStorage, {});
  expect((await p.query(a.getWorkspace, { schoolId })).storage?.consumed).toBe(size);
  await p.mutation(a.removeRetentionHold, { schoolId, holdId: hold._id });
  await p.mutation(a.permanentPurgeAsset, { schoolId, assetId, confirmation: "PURGE Policy.pdf" });
  expect((await p.query(a.getWorkspace, { schoolId })).storage).toMatchObject({ consumed: 0, trash: 0 });
  await expect(p.mutation(a.permanentPurgeAsset, { schoolId, assetId, confirmation: "PURGE Policy.pdf" })).resolves.toMatchObject({ success: true });
  expect((await p.query(a.getWorkspace, { schoolId })).storage?.consumed).toBe(0);
  expect(await t.mutation(internal.functions.academic.assets.cleanupExpiredAssetStorage, {})).toEqual({ cleaned: 0 });
});
