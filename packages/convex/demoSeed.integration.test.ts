/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());
import { api, internal } from "./_generated/api";
import "./functions/auth";
import { DEMO_STUDENTS } from "./functions/academic/demoData";
import schema from "./schema";

// The cohort seed mutations accept existing auth IDs. Stub only the component
// lookup so the read-only inspector can verify their matching credential owners.
vi.mock("./betterAuth", async (importOriginal) => ({
  ...await importOriginal<typeof import("./betterAuth")>(),
  createAuth: () => ({ $context: Promise.resolve({ internalAdapter: {
    findUserByEmail: async (email: string) => {
      const index = ["admin@demo-academy.school", "teacher@demo-academy.school", "parent@demo-academy.school"].indexOf(email);
      if (index < 0) return null;
      const id = ["auth-admin-demo", "auth-teacher-demo", "auth-portal-demo"][index];
      return { user: { id }, accounts: [{ providerId: "credential", accountId: id }] };
    },
  } }) }),
}));

const modules = import.meta.glob("./**/*.ts");

type TestConvex = ReturnType<typeof convexTest>;

async function assets(t: TestConvex) {
  return await t.run(async (ctx) => ({
    logoStorageId: await ctx.storage.store(new Blob(["logo"], { type: "image/png" })),
    portraitStorageIds: await Promise.all(DEMO_STUDENTS.map(() => ctx.storage.store(new Blob(["portrait"], { type: "image/png" })))),
  }));
}

async function start(t: TestConvex, seedProfile: "demo" | "judge" = "demo") {
  const runId = await t.mutation(internal.functions.academic.seed.startDemoSeedRunInternal, {
    seedProfile, authIssuer: "https://seed-auth.test", adminAuthId: `auth-admin-${seedProfile}`, teacherAuthId: `auth-teacher-${seedProfile}`, portalAuthId: `auth-portal-${seedProfile}`, ...(await assets(t)),
  });
  await t.mutation(internal.functions.academic.seed.populateDemoFoundationInternal, { runId });
  return runId;
}

async function finish(t: TestConvex, runId: Awaited<ReturnType<typeof start>>) {
  for (let index = 0; index < 3; index += 1) await t.mutation(internal.functions.academic.seed.populateDemoStudentsBatchInternal, { runId });
  for (let index = 0; index < 6; index += 1) await t.mutation(internal.functions.academic.seed.populateDemoAssessmentsBatchInternal, { runId });
  for (let index = 0; index < 3; index += 1) await t.mutation(internal.functions.academic.seed.populateDemoBillingBatchInternal, { runId });
  return await t.mutation(internal.functions.academic.seed.populateDemoKnowledgeAndFinalizeInternal, { runId });
}

describe("demo-school phased seed integration", () => {
  test("completed single-school cohort passes bounded read-only inspection", async () => {
    vi.stubEnv("DEMO_SEED_OPERATOR_TOKEN", "preflight-test-token");
    vi.stubEnv("DEMO_SEED_DEPLOYMENT_IDENTITY", "test-target");
    vi.stubEnv("DEMO_SEED_DEPLOYMENT_ENV", "development");
    vi.stubEnv("CONVEX_CLOUD_URL", "https://test.convex.cloud");
    const t = convexTest(schema, modules);
    await finish(t, await start(t));
    const result = await t.action(api.functions.academic.demoPreflightAction.inspectDemoSchool, {
      operatorToken: "preflight-test-token", targetIdentity: "test-target",
    });
    expect(result.ready).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.tables.find((table) => table.name === "demoSeedRunsVerified")).toMatchObject({ count: 1, truncated: false });
    expect(result.tables.find((table) => table.name === "branchMembershipsVerified")).toMatchObject({ count: 3, truncated: false });
    expect(result.tables.find((table) => table.name === "usageBranchPoolAllocations")).toMatchObject({ count: 0, truncated: false });
    expect(result.tables.every((table) => !table.truncated)).toBe(true);
  });
  test("legacy demo reset refuses to touch a populated tenant or another school", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const demoSchoolId = await ctx.db.insert("schools", { name: "Demo", slug: "demo-school", status: "active", createdAt: 1, updatedAt: 1 });
      const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "other-school", status: "active", createdAt: 1, updatedAt: 1 });
      const demoUserId = await ctx.db.insert("users", { schoolId: demoSchoolId, authId: "demo", name: "Demo", email: "demo@example.test", role: "admin", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("users", { schoolId: otherSchoolId, authId: "other", name: "Other", email: "other@example.test", role: "admin", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("families", { schoolId: demoSchoolId, name: "Demo family", createdAt: 1, updatedAt: 1, createdBy: demoUserId, updatedBy: demoUserId });
    });
    await expect(t.mutation(internal.functions.academic.seed.clearDemoSchoolBatchInternal, {})).rejects.toThrow("disabled");
    expect((await t.run((ctx) => ctx.db.query("schools").collect())).map((school) => school.slug)).toEqual(["demo-school", "other-school"]);
  });

  test("auth conflict inspection rejects an email attached to another tenant", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const schoolId = await ctx.db.insert("schools", { name: "Other", slug: "other-school", status: "active", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("users", { schoolId, authId: "external-auth", name: "External", email: "admin@demo-academy.school", role: "admin", createdAt: 1, updatedAt: 1 });
    });
    const inspection = await t.query(internal.functions.academic.seed.inspectDemoAuthUsageInternal, { authIds: ["external-auth"], emails: ["admin@demo-academy.school"] });
    expect(inspection.conflicts.join(" ")).toContain("other-school");
  });

  test("storage cleanup consumes duplicate history sentinels and deduplicates retry acknowledgements", async () => {
    const t = convexTest(schema, modules);
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["portrait"], { type: "image/png" })));
    await t.run(async (ctx) => {
      const schoolId = await ctx.db.insert("schools", { name: "Demo", slug: "demo-school", status: "active", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("demoSeedStorageCleanup", { schoolId, schoolSlug: "demo-school", storageId, createdAt: 1 });
      return await ctx.db.insert("demoSeedStorageCleanup", { schoolId, schoolSlug: "demo-school", storageId, createdAt: 2 });
    });
    expect(await t.query(internal.functions.academic.seed.getPendingDemoStorageCleanupInternal, {})).toEqual([storageId]);
    // A failed storage delete leaves the ID available to the next retry.
    expect(await t.query(internal.functions.academic.seed.getPendingDemoStorageCleanupInternal, {})).toEqual([storageId]);
    await t.mutation(internal.functions.academic.seed.acknowledgeDemoStorageCleanupInternal, { storageIds: [storageId, storageId] });
    expect(await t.query(internal.functions.academic.seed.getPendingDemoStorageCleanupInternal, {})).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("demoSeedStorageCleanup").collect())).toEqual([]);
  });

});
