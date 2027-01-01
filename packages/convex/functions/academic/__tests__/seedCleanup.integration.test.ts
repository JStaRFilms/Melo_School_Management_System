import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import schema from "../../../schema";
import { internal } from "../../../_generated/api";
import { storageIdsOnRow } from "../seed";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(root.length)}`,
    module,
  ]),
);

it("refuses legacy reset without touching its seed run or logo", async () => {
  const t = convexTest(schema, modules);
  const { schoolId, logoStorageId } = await t.run(async (ctx) => {
    const now = Date.now();
    const logoStorageId = await ctx.storage.store(new Blob(["demo logo"], { type: "image/png" }));
    const schoolId = await ctx.db.insert("schools", {
      name: "Demo School",
      slug: "demo-school",
      status: "active",
      logoStorageId,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("demoSeedRuns", {
      schoolId,
      seedProfile: "demo",
      status: "running",
      phase: "foundation",
      studentCursor: 0,
      assessmentCursor: 0,
      billingCursor: 0,
      adminAuthId: "demo-admin",
      teacherAuthId: "demo-teacher",
      portalAuthId: "demo-portal",
      logoStorageId,
      portraitStorageIds: [],
      createdAt: now,
      updatedAt: now,
    });
    return { schoolId, logoStorageId };
  });

  await expect(t.mutation(internal.functions.academic.seed.clearDemoSchoolBatchInternal, {
    seedProfile: "demo",
  })).rejects.toThrow("disabled");
  expect(await t.run((ctx) => ctx.db.get(schoolId))).not.toBeNull();
  expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(logoStorageId)))).toBe(true);
  expect(await t.run((ctx) => ctx.db.query("demoSeedRuns").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).first())).not.toBeNull();
});

it("captures issued-report snapshot storage fields for reset cleanup", async () => {
  const t = convexTest(schema, modules);
  const [logoStorageId, photoStorageId] = await t.run(async (ctx) => [
    await ctx.storage.store(new Blob(["historical logo"])),
    await ctx.storage.store(new Blob(["historical photo"])),
  ]);

  expect(storageIdsOnRow({ schoolLogoStorageId: logoStorageId, studentPhotoStorageId: photoStorageId })).toEqual([
    logoStorageId,
    photoStorageId,
  ]);
});
