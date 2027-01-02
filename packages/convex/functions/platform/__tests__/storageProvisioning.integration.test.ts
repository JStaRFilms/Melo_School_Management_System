import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "../../../_generated/api";
import schema from "../../../schema";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(
    ([path, module]) => [
      `./${new URL(path, import.meta.url).pathname.slice(root.length)}`,
      module,
    ],
  ),
);

it("returns requires_review when the selected school has conflicting storage history", async () => {
  const t = convexTest(schema, modules);
  const schoolId = await t.run(async (ctx) => {
    await ctx.db.insert("platformAdmins", {
      authId: "review-operator",
      email: "review@example.test",
      name: "Review Operator",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    });
    const id = await ctx.db.insert("schools", {
      name: "History School",
      slug: "history-school",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });
    const rate = {
      currency: "NGN",
      perStudentMinor: 0,
      setupMinor: 0,
      minimumMinor: 0,
      discountBps: 0,
      bands: [],
      cadence: "termly" as const,
      proration: "daily" as const,
    };
    const rateVersionId = await ctx.db.insert("commercialRateVersions", {
      code: "legacy",
      name: "Legacy",
      version: 1,
      effectiveFrom: 1,
      rate,
      createdAt: 1,
    });
    await ctx.db.insert("commercialContracts", {
      schoolId: id,
      rateVersionId,
      code: "legacy",
      version: 1,
      rate,
      effectiveFrom: 1,
      effectiveTo: 2,
      setupHandling: "waived",
      setupReason: "Legacy reviewed history",
      createdAt: 1,
    });
    return id;
  });
  const platform = t.withIdentity({
    subject: "review-operator",
    tokenIdentifier: "test|review-operator",
  issuer: "https://deployment-auth.test",});

  await expect(
    platform.query(api.functions.platform.index.getSchoolStorageProvisioningState, {
      schoolId,
    }),
  ).resolves.toMatchObject({ recordState: "requires_review" });
  await expect(
    platform.mutation(api.functions.platform.index.provisionSchoolFreeTrialStorage, {
      schoolId,
      confirmation: "PROVISION FREE TRIAL STORAGE",
    }),
  ).resolves.toEqual({ status: "requires_review" });
});

it("blocks reconciliation when one storage object is claimed by another school", async () => {
  const t = convexTest(schema, modules);
  const schoolId = await t.run(async (ctx) => {
    const now = Date.now();
    const operatorId = await ctx.db.insert("platformAdmins", {
      authId: "ownership-review-operator",
      email: "ownership-review@example.test",
      name: "Ownership Review Operator",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    const storageId = await ctx.storage.store(new Blob(["shared logo"]));
    const first = await ctx.db.insert("schools", { name: "First School", slug: "first-school", status: "active", logoStorageId: storageId, createdAt: now, updatedAt: now });
    const second = await ctx.db.insert("schools", { name: "Second School", slug: "second-school", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("importWorkspaces", { schoolId: second, name: "Conflicting import", mode: "super_admin", status: "draft", totalRecords: 0, validRecords: 0, warningRecords: 0, errorRecords: 0, sourceFiles: [{ storageId, fileName: "students.csv", fileSize: 11, uploadedAt: now }], createdAt: now, updatedAt: now, createdBy: operatorId });
    return first;
  });
  const platform = t.withIdentity({ subject: "ownership-review-operator", tokenIdentifier: "test|ownership-review-operator" , issuer: "https://deployment-auth.test"});
  const state = await platform.query(api.functions.platform.index.getSchoolStorageProvisioningState, { schoolId });
  expect(state).toMatchObject({ recordState: "requires_review", reconciliation: { status: "blocked", conflictingObjectCount: 1 } });
  expect(state.reconciliation?.blockers).toContain("One or more storage objects have conflicting ownership.");
});
