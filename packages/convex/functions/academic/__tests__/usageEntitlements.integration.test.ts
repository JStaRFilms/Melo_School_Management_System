import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { expect, it, vi } from "vitest";
import schema from "../../../schema";
import type { Id } from "../../../_generated/dataModel";
import type { UsageEntitlement } from "../../foundation/usageContract";
const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const fn = {
  publish: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:publishEntitlementVersion"),
  cycle: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:startUsageCycle"),
  closeCycle: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:closeUsageCycle"),
  topUp: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:recordTopUpGrant"),
  request: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:requestUsageException"),
  decide: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:decideUsageException"),
  pool: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:createGroupPool"),
  allocatePool: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:allocateGroupPoolToBranch"),
  quote: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:quoteHeavyOperation"),
  confirm: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:confirmHeavyOperation"),
  cancel: makeFunctionReference<"mutation">("functions/academic/usageEntitlements:cancelHeavyOperation"),
  workspace: makeFunctionReference<"query">("functions/academic/usageEntitlements:getUsageWorkspace"),
  platformWorkspace: makeFunctionReference<"query">("functions/academic/usageEntitlements:getPlatformEntitlementWorkspace"),
};
const day = 86400000; const today = Math.floor(Date.now() / day) * day;
const entitlement: UsageEntitlement = {
  allowances: [{ meterType: "ai_tokens", baseUnits: 100, graceUnits: 20 }, { meterType: "ocr_pages", baseUnits: 10, graceUnits: 0 }, { meterType: "storage_bytes", baseUnits: 1000, graceUnits: 100 }],
  warningPercent: 60, criticalPercent: 80, hardStopPercent: 100, maxFileSizeBytes: 500, maxPagesPerOperation: 20,
  profiles: [{ task: "teacher_lesson_plan", meterType: "ai_tokens", unitsPerItem: 10, maxItems: 5, modelProfile: "reviewed-lesson" }, { task: "provider_ocr", meterType: "ocr_pages", unitsPerItem: 1, maxItems: 20, modelProfile: "reviewed-ocr" }, { task: "knowledge_upload", meterType: "storage_bytes", unitsPerItem: 1, maxItems: 500, modelProfile: "storage-intake" }],
};
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", { name: "Usage", slug: `usage-${Math.random()}`, status: "active", createdAt: 1, updatedAt: 1 });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: `other-${Math.random()}`, status: "active", createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("platformAdmins", { authId: "platform", authTokenIdentifier: "test|platform", email: "platform@test.invalid", name: "Platform", isActive: true, createdAt: 1, updatedAt: 1 });
    const personId = await ctx.db.insert("persons", { authTokenIdentifier: "test|owner", email: "owner@test.invalid", name: "Owner", status: "active", createdAt: 1, updatedAt: 1 });
    const userId = await ctx.db.insert("users", { schoolId, authId: "owner", authTokenIdentifier: "test|owner", personId, email: "owner@test.invalid", name: "Owner", role: "admin", createdAt: 1, updatedAt: 1 });
    const membershipId = await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: userId, status: "active", isDefaultBranch: true, joinedAt: 1, updatedAt: 1 });
    for (const capability of ["finance.reports.view", "academic.planning.use", "assets.upload"]) await ctx.db.insert("membershipDirectGrants", { membershipId, capability, grantedAt: 1 });
    const groupId = await ctx.db.insert("schoolGroups", { name: "Group", slug: `group-${Math.random()}`, proprietorPersonId: personId, status: "active", createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("schoolGroupBranches", { groupId, schoolId, isHeadquarters: true, linkedAt: 1 });
    await ctx.db.insert("schoolGroupBranches", { groupId, schoolId: otherSchoolId, isHeadquarters: false, linkedAt: 1 });
    const rateVersionId = await ctx.db.insert("commercialRateVersions", { code: "core_basic", name: "Core", version: 1, effectiveFrom: today - day, rate: { currency: "NGN", perStudentMinor: 100000, setupMinor: 3000000, minimumMinor: 0, discountBps: 0, bands: [], cadence: "termly", proration: "none" }, createdAt: 1 });
    const contractId = await ctx.db.insert("commercialContracts", { schoolId, rateVersionId, rate: { currency: "NGN", perStudentMinor: 100000, setupMinor: 3000000, minimumMinor: 0, discountBps: 0, bands: [], cadence: "termly", proration: "none" }, code: "core_basic", version: 1, effectiveFrom: today - day, effectiveTo: today + 100 * day, setupHandling: "waived", setupReason: "test contract", createdAt: 1 });
    return { schoolId, otherSchoolId, personId, membershipId, groupId, contractId };
  });
  const platform = t.withIdentity({ subject: "platform", tokenIdentifier: "test|platform" });
  const owner = t.withIdentity({ subject: "owner", issuer: "test", tokenIdentifier: "test|owner" });
  const publishArgs = { journalSchoolId: ids.schoolId, code: "core_usage", name: "Core usage", expectedVersion: 0, effectiveFrom: today - day, entitlement, confirmation: "CONFIRM" };
  const versionId = await platform.mutation(fn.publish, publishArgs) as Id<"usageEntitlementVersions">;
  const cycleId = await platform.mutation(fn.cycle, { schoolId: ids.schoolId, contractId: ids.contractId, entitlementVersionId: versionId, startAt: today - day, endAt: today + 30 * day, confirmation: "CONFIRM" }) as Id<"usageCycles">;
  return { ...ids, t, platform, owner, publishArgs, versionId, cycleId };
}
it("restricts immutable entitlement versions/cycles to Platform and exposes source-separated allowance", async () => {
  const f = await setup();
  await expect(f.owner.mutation(fn.publish, f.publishArgs)).rejects.toThrow("Platform");
  await expect(f.platform.mutation(fn.publish, f.publishArgs)).rejects.toThrow("conflict");
  await expect(f.platform.mutation(fn.cycle, { schoolId: f.schoolId, contractId: f.contractId, entitlementVersionId: f.versionId, startAt: today, endAt: today + day, confirmation: "CONFIRM" })).rejects.toThrow("overlap");
  const view = await f.owner.query(fn.workspace, { schoolId: f.schoolId, now: Date.now() }) as { meters: Array<{ meterType: string; baseUnits: number; graceUnits: number; topUpUnits: number }> };
  expect(view.meters.find(row => row.meterType === "ai_tokens")).toMatchObject({ baseUnits: 100, graceUnits: 20, topUpUnits: 0 });
});
it("cancel is idempotent and quota failures report exact shortfall", async () => {
  const f = await setup();
  const quote = await f.owner.mutation(fn.quote, { schoolId: f.schoolId, task: "provider_ocr", itemCount: 10, idempotencyKey: "ocr-cancel-1" }) as { _id: Id<"usageOperationAttempts"> };
  await f.owner.mutation(fn.cancel, { schoolId: f.schoolId, attemptId: quote._id }); expect(await f.owner.mutation(fn.cancel, { schoolId: f.schoolId, attemptId: quote._id })).toBe(quote._id);
  await expect(f.owner.mutation(fn.quote, { schoolId: f.schoolId, task: "provider_ocr", itemCount: 11, idempotencyKey: "ocr-blocked-2" })).rejects.toThrow("exact shortfall 1");
  await expect(f.owner.mutation(fn.quote, { schoolId: f.schoolId, task: "teacher_lesson_plan", itemCount: 6, idempotencyKey: "too-many-items" })).rejects.toThrow("task profile");
});
it("creates a bounded group pool and idempotently allocates matching-cycle branch units for the proprietor", async () => {
  const f = await setup();
  const poolArgs = { journalSchoolId: f.schoolId, groupId: f.groupId, entitlementVersionId: f.versionId, meterType: "ai_tokens" as const, idempotencyKey: "group-pool-creation-1", totalUnits: 50, startAt: today - day, endAt: today + 20 * day, reason: "Reviewed shared group pool", confirmation: "CONFIRM" };
  const poolId = await f.platform.mutation(fn.pool, poolArgs) as Id<"usageGroupPools">;
  expect(await f.platform.mutation(fn.pool, poolArgs)).toBe(poolId);
  await expect(f.platform.mutation(fn.pool, { ...poolArgs, totalUnits: 51 })).rejects.toThrow("bound to different pool terms");
  const unrelatedSchoolId = await f.t.run(ctx => ctx.db.insert("schools", { name: "Unrelated", slug: `unrelated-${Math.random()}`, status: "active", createdAt: 1, updatedAt: 1 }));
  await expect(f.platform.mutation(fn.pool, {
    ...poolArgs,
    journalSchoolId: unrelatedSchoolId,
    idempotencyKey: "unrelated-pool-creation",
  })).rejects.toThrow("branch of the target group");
  const poolState = await f.t.run(async ctx => ({
    pools: await ctx.db.query("usageGroupPools").collect(),
    audits: (await ctx.db.query("auditEvents").collect()).filter(event => event.action === "usage.group_pool_created"),
  }));
  expect(poolState.pools).toHaveLength(1);
  expect(poolState.audits).toHaveLength(1);
  expect(poolState.audits[0].groupId).toBe(f.groupId);
  const allocationArgs = { poolId, schoolId: f.schoolId, cycleId: f.cycleId, idempotencyKey: "hq-allocation-1", units: 40, reason: "Allocate to headquarters need", confirmation: "ALLOCATE" };
  const allocationId = await f.owner.mutation(fn.allocatePool, allocationArgs);
  expect(await f.owner.mutation(fn.allocatePool, allocationArgs)).toBe(allocationId);
  await expect(f.owner.mutation(fn.allocatePool, { ...allocationArgs, units: 41 })).rejects.toThrow("bound to different");
  await expect(f.owner.mutation(fn.allocatePool, { ...allocationArgs, idempotencyKey: "hq-allocation-2", units: 11, reason: "Exceeds remaining pool" })).rejects.toThrow("exceeds");
  const state = await f.t.run(async ctx => ({
    allocations: await ctx.db.query("usageBranchPoolAllocations").withIndex("by_pool", q => q.eq("poolId", poolId)).take(10),
    audits: (await ctx.db.query("auditEvents").take(20)).filter(event => event.action === "usage.group_pool_allocated"),
  }));
  expect(state.allocations).toHaveLength(1);
  expect(state.audits).toHaveLength(1);
  const view = await f.owner.query(fn.workspace, { schoolId: f.schoolId, now: Date.now() }) as { meters: Array<{ meterType: string; poolUnits: number }> };
  expect(view.meters.find(row => row.meterType === "ai_tokens")?.poolUnits).toBe(40);
  expect(view.meters.find(row => row.meterType === "ocr_pages")?.poolUnits).toBe(0);
  await f.t.run(ctx => ctx.db.patch(f.groupId, { status: "archived" }));
  const archivedGroup = await f.owner.query(fn.workspace, { schoolId: f.schoolId, now: Date.now() }) as typeof view;
  expect(archivedGroup.meters.find(row => row.meterType === "ai_tokens")?.poolUnits).toBe(0);
  await f.t.run(ctx => ctx.db.patch(f.groupId, { status: "active" }));

  const clock = vi.spyOn(Date, "now").mockReturnValue(today + 21 * day);
  try {
    const expired = await f.owner.query(fn.workspace, { schoolId: f.schoolId, now: Date.now() }) as typeof view;
    expect(expired.meters.find(row => row.meterType === "ai_tokens")?.poolUnits).toBe(0);
  } finally {
    clock.mockRestore();
  }
});
