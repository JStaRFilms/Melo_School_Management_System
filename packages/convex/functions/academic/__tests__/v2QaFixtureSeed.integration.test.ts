import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { makeFunctionReference } from "convex/server";
import { api, internal } from "../../../_generated/api";
import type { Id, TableNames } from "../../../_generated/dataModel";
import schema from "../../../schema";
import "../../auth";
import { CAPABILITY_CATALOG, FACTORY_ROLE_DEFINITIONS } from "../rbac";
import { DEMO_SCHOOL_SLUG, DEMO_STUDENTS } from "../demoData";
import { isUnboundPlaceholderAuthId } from "../invitations";
import { V2QA_ACCOUNTS, V2QA_DOMAIN, V2QA_NORTH_SLUG, V2QA_SOUTH_SLUG } from "../v2QaFixtureSeedData";

type AuthUser = { id: string; email: string; name: string };
type AuthAccount = { id: string; providerId: string; accountId: string; password: string };
const auth = vi.hoisted(() => ({
  users: new Map<string, AuthUser>(),
  accounts: new Map<string, AuthAccount>(),
  hashed: [] as string[],
}));
vi.mock("../../../betterAuth", async (original) => ({
  ...await original<typeof import("../../../betterAuth")>(),
  createAuth: () => ({
    $context: Promise.resolve({
      password: { hash: async (password: string) => { auth.hashed.push(password); return `hash-${auth.hashed.length}`; } },
      internalAdapter: {
        findUserByEmail: async (email: string) => {
          const user = [...auth.users.values()].find((row) => row.email === email);
          const account = user && auth.accounts.get(user.id);
          return user ? { user, accounts: account ? [account] : [] } : null;
        },
        createUser: async ({ email, name }: { email: string; name: string }) => {
          const id = `auth-${email.split("@")[0]}`;
          auth.users.set(id, { id, email, name });
          return { id };
        },
        linkAccount: async ({ userId, providerId, accountId, password }: { userId: string; providerId: string; accountId: string; password: string }) => {
          auth.accounts.set(userId, { id: `account-${userId}`, providerId, accountId, password });
        },
        updateUser: async (id: string, patch: Partial<AuthUser>) => {
          const user = auth.users.get(id);
          if (user) auth.users.set(id, { ...user, ...patch });
        },
        updatePassword: async (id: string, password: string) => {
          const account = auth.accounts.get(id);
          if (account) auth.accounts.set(id, { ...account, password });
        },
        deleteUser: async (id: string) => { auth.users.delete(id); },
        deleteSessions: async () => undefined,
      },
    }),
  }),
}));

const convexRoot = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const seed = makeFunctionReference<"action", { operatorToken: string; targetIdentity: string; fixturePassword: string }, {
  northSchoolId: Id<"schools">; southSchoolId: Id<"schools">; accountEmails: string[]; students: number; issuedReportCards: number; releasedReportCards: number;
}>("functions/academic/v2QaFixtureSeed:seedV2QaFixtures");
const inspect = makeFunctionReference<"action", { operatorToken: string; targetIdentity: string }, { baselineDigest: string; counts: Record<string, number> }>(
  "functions/academic/qaInspection:inspectQaEnvironment");
const gateArgs = { operatorToken: "qa-test-token", targetIdentity: "qa-test-target" };
const password = "synthetic-fixture-passphrase";
const issuer = "https://deployment-auth.test";
const DEMO_ACCOUNT_IDS = [["qa-admin", "admin@demo-academy.school"], ["qa-teacher", "teacher@demo-academy.school"], ["qa-parent", "parent@demo-academy.school"]] as const;
const TRACKED: TableNames[] = [
  "schools", "schoolGroups", "schoolGroupBranches", "persons", "users", "branchMemberships", "membershipDirectGrants", "classes", "subjects",
  "classSubjects", "teacherAssignments", "families", "familyMembers", "students", "studentSubjectSelections", "assessmentRecords", "gradingBands",
  "feePlans", "studentInvoices", "ledgerEntries", "billingPayments", "feeClearancePolicies", "opsProcurementLogs", "knowledgeTopics",
  "agentMcpCredentials", "agentChangeSets", "issuedReportCards", "classResultPublications", "classResultReleaseWaves",
  "classResultPublicationStudents", "auditEvents", "academicSessions", "academicTerms", "paymentAllocations",
  "schoolCapabilityGrants", "schoolSiteProfiles", "schoolSiteRevisions", "schoolSiteAuditEvents",
];

afterEach(() => { vi.unstubAllEnvs(); });

function stubGate(overrides: Record<string, string> = {}) {
  const env = {
    CONVEX_CLOUD_URL: "https://content-poodle-172.eu-west-1.convex.cloud", DEMO_SEED_DEPLOYMENT_ENV: "development",
    DEMO_SEED_OPERATOR_TOKEN: gateArgs.operatorToken, DEMO_SEED_DEPLOYMENT_IDENTITY: gateArgs.targetIdentity, ...overrides,
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

function resetAuth() {
  auth.users.clear();
  auth.accounts.clear();
  auth.hashed.length = 0;
  for (const [id, email] of DEMO_ACCOUNT_IDS) {
    auth.users.set(id, { id, email, name: id });
    auth.accounts.set(id, { id: `account-${id}`, providerId: "credential", accountId: id, password: "demo-hash" });
  }
}

const createTestConvex = () => convexTest(schema, modules);
type TestConvex = ReturnType<typeof createTestConvex>;

async function withDemoAcademy() {
  resetAuth();
  const t = createTestConvex();
  const assets = await t.run(async (ctx) => ({
    logoStorageId: await ctx.storage.store(new Blob(["logo"])),
    portraitStorageIds: await Promise.all(DEMO_STUDENTS.map(() => ctx.storage.store(new Blob(["portrait"])))),
  }));
  const demo = internal.functions.academic.seed;
  const runId = await t.mutation(demo.startDemoSeedRunInternal, { seedProfile: "demo", authIssuer: "https://qa-auth.test", adminAuthId: "qa-admin", teacherAuthId: "qa-teacher", portalAuthId: "qa-parent", ...assets });
  await t.mutation(demo.populateDemoFoundationInternal, { runId });
  for (let i = 0; i < 3; i++) await t.mutation(demo.populateDemoStudentsBatchInternal, { runId });
  for (let i = 0; i < 6; i++) await t.mutation(demo.populateDemoAssessmentsBatchInternal, { runId });
  for (let i = 0; i < 3; i++) await t.mutation(demo.populateDemoBillingBatchInternal, { runId });
  const { schoolId } = await t.mutation(demo.populateDemoKnowledgeAndFinalizeInternal, { runId });
  return { t, demoSchoolId: schoolId };
}

const counts = (t: TestConvex) => t.run(async (ctx) => {
  const result: Record<string, number> = {};
  for (const table of TRACKED) result[table] = (await ctx.db.query(table).collect()).length;
  result.storage = (await ctx.db.system.query("_storage").collect()).length;
  return result;
});

const demoRows = (t: TestConvex, schoolId: Id<"schools">) => t.run(async (ctx) => JSON.stringify({
  school: await ctx.db.get(schoolId),
  users: await ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
  memberships: await ctx.db.query("branchMemberships").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
  students: await ctx.db.query("students").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
  invoices: await ctx.db.query("studentInvoices").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
  issued: await ctx.db.query("issuedReportCards").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
}));

const as = (t: TestConvex, key: keyof typeof V2QA_ACCOUNTS, sessionId?: string) => {
  const subject = `auth-${V2QA_ACCOUNTS[key].email.split("@")[0]}`;
  return t.withIdentity({ subject, issuer, tokenIdentifier: `${issuer}|${subject}`, ...(sessionId ? { sessionId } : {}) });
};

describe("V2 QA fixture seed gate", () => {
  test.each([
    ["another cloud", { CONVEX_CLOUD_URL: "https://scrupulous-chinchilla-25.convex.cloud" }, {}],
    ["a non-development target", { DEMO_SEED_DEPLOYMENT_ENV: "preview" }, {}],
    ["a missing operator token", { DEMO_SEED_OPERATOR_TOKEN: " " }, {}],
    ["a wrong operator token", {}, { operatorToken: "wrong" }],
    ["a wrong target identity", {}, { targetIdentity: "wrong" }],
    ["a short fixture password", {}, { fixturePassword: "short-pass" }],
  ])("denies %s without writing anything", async (_label, env, args) => {
    resetAuth();
    stubGate(env);
    const t = createTestConvex();
    await expect(t.action(seed, { ...gateArgs, fixturePassword: password, ...args })).rejects.toThrow("Exact isolated QA operator gate failed");
    expect(await t.run((ctx) => ctx.db.query("schools").collect())).toEqual([]);
    expect(auth.hashed).toEqual([]);
    expect([...auth.users.keys()].sort()).toEqual(DEMO_ACCOUNT_IDS.map(([id]) => id).sort());
  });

  test("refuses internal reconciliation on a different deployment", async () => {
    stubGate({ CONVEX_CLOUD_URL: "https://expert-giraffe-253.convex.cloud" });
    const t = createTestConvex();
    const reconcile = internal.functions.academic.v2QaFixtureSeedData;
    await expect(t.mutation(reconcile.reconcileV2QaFoundationInternal, {
      authIssuer: issuer, authIds: { admin: "admin", gate: "gate", ops: "ops", teacher: "teacher", parent: "parent" }, portraitStorageIds: [],
    })).rejects.toThrow("Exact isolated QA operator gate failed");
    await expect(t.mutation(reconcile.reconcileV2QaRecordsInternal, {})).rejects.toThrow("Exact isolated QA operator gate failed");
    expect(await t.run(ctx => ctx.db.query("schools").collect())).toEqual([]);
  });

  test("refuses a fixture slug that is not owned by the fixture group", async () => {
    resetAuth();
    stubGate();
    const t = createTestConvex();
    await t.run((ctx) => ctx.db.insert("schools", { name: "Someone else", slug: V2QA_NORTH_SLUG, status: "active", createdAt: 1, updatedAt: 1 }));
    await expect(t.action(seed, { ...gateArgs, fixturePassword: password })).rejects.toThrow("exists outside v2-qa-group");
    expect(auth.hashed).toEqual([]);
  });
});

describe("V2 QA fixture seed", () => {
  test("adds an isolated two-branch fixture idempotently and leaves Demo Academy untouched", async () => {
    stubGate();
    const { t, demoSchoolId } = await withDemoAcademy();
    const demoBefore = await demoRows(t, demoSchoolId);
    const inspectedBefore = await t.action(inspect, gateArgs);

    const first = await t.action(seed, { ...gateArgs, fixturePassword: password });
    expect(first).toMatchObject({ students: 5, issuedReportCards: 3, releasedReportCards: 2, accountEmails: Object.values(V2QA_ACCOUNTS).map((a) => a.email) });
    expect(JSON.stringify(first)).not.toContain(password);
    const afterFirst = await counts(t);
    const second = await t.action(seed, { ...gateArgs, fixturePassword: password });
    expect(second).toEqual(first);
    expect(await counts(t)).toEqual(afterFirst);

    expect(await demoRows(t, demoSchoolId)).toBe(demoBefore);
    const inspectedAfter = await t.action(inspect, gateArgs);
    expect(inspectedAfter.baselineDigest).toBe(inspectedBefore.baselineDigest);
    expect(inspectedAfter.counts).toEqual(inspectedBefore.counts);
    for (const [id] of DEMO_ACCOUNT_IDS) expect(auth.accounts.get(id)?.password).toBe("demo-hash");
    const slugs = await t.run(async (ctx) => (await ctx.db.query("schools").collect()).map((school) => school.slug).sort());
    expect(slugs).toEqual([DEMO_SCHOOL_SLUG, V2QA_NORTH_SLUG, V2QA_SOUTH_SLUG].sort());
    const qaEmails = await t.run(async (ctx) => (await ctx.db.query("users").collect()).filter((user) => user.schoolId !== demoSchoolId).map((user) => user.email));
    expect(qaEmails.every((email) => email.endsWith("@v2qa.meloschool.test"))).toBe(true);
  }, 120_000);

  test("provides a closed report recovery candidate and one uninvited North Campus guardian", async () => {
    resetAuth();
    stubGate();
    const t = createTestConvex();
    const { northSchoolId: schoolId, southSchoolId } = await t.action(seed, { ...gateArgs, fixturePassword: password });
    const email = `qa-v2-uninvited${V2QA_DOMAIN}`;
    const { tuple, tundeId, guardianId } = await t.run(async ctx => {
      const sessions = await ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", schoolId)).collect();
      const session = sessions.find(row => row.name === "2025/2026");
      const current = sessions.find(row => row.name === "2026/2027");
      const tunde = await ctx.db.query("students").withIndex("by_school_and_admission_number", q =>
        q.eq("schoolId", schoolId).eq("admissionNumber", "V2QA-N-004")).unique();
      if (!session || !current || !tunde?.classId) throw new Error("Missing historical fixture rows");
      const term = await ctx.db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", session._id)).unique();
      if (!term) throw new Error("Missing historical fixture term");
      expect(session).toMatchObject({ isActive: false });
      expect(term).toMatchObject({ name: "Third Term", isActive: false, endDate: Date.parse("2026-07-24T09:00:00Z") });
      expect(term.endDate).toBeLessThan(current.startDate);
      expect((await ctx.db.get(tunde.classId))?.name).toBe("Primary 5 Blue");
      const { classId } = tunde;
      const tuple = { schoolId, sessionId: session._id, termId: term._id, classId };
      const scores = await ctx.db.query("assessmentRecords").withIndex("by_sheet", q => q.eq("schoolId", schoolId)
        .eq("sessionId", session._id).eq("termId", term._id).eq("classId", classId)).collect();
      expect(scores.map(score => score.studentId)).toEqual([tunde._id, tunde._id]);
      expect((await Promise.all(scores.map(async score => (await ctx.db.get(score.subjectId))?.code))).sort()).toEqual(["ENG", "MTH"]);
      expect(await ctx.db.query("issuedReportCards").withIndex("by_class_and_session_and_term", q =>
        q.eq("classId", classId).eq("sessionId", session._id).eq("termId", term._id)).collect()).toEqual([]);
      expect(await ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", southSchoolId)).unique())
        .toMatchObject({ name: "2026/2027" });

      const guardian = await ctx.db.query("users").withIndex("by_email", q => q.eq("email", email)).unique();
      if (!guardian) throw new Error("Missing uninvited guardian");
      expect(guardian).toMatchObject({ schoolId, role: "parent", name: "Nneka Eze" });
      expect(isUnboundPlaceholderAuthId(guardian.authId)).toBe(true);
      expect(guardian.personId).toBeUndefined();
      expect(guardian.authTokenIdentifier).toBeUndefined();
      expect(guardian.portalAccount).toBeUndefined();
      const chidi = await ctx.db.query("students").withIndex("by_school_and_admission_number", q =>
        q.eq("schoolId", schoolId).eq("admissionNumber", "V2QA-N-002")).unique();
      if (!chidi?.familyId) throw new Error("Missing Chidi's family");
      const { familyId } = chidi;
      expect((await ctx.db.get(familyId))?.name).toBe("Eze Family");
      expect(await ctx.db.query("familyMembers").withIndex("by_family", q => q.eq("familyId", familyId)).unique())
        .toMatchObject({ schoolId, parentUserId: guardian._id });
      return { tuple, tundeId: tunde._id, guardianId: guardian._id };
    });
    expect([...auth.users.values()].some(user => user.email === email)).toBe(false);

    const admin = as(t, "admin");
    const diagnostics = await admin.query(api.functions.academic.historicalRecovery.getHistoricalRecoveryDiagnostics, tuple);
    expect(diagnostics.classBlockers).toContainEqual(expect.objectContaining({ code: "policy_missing" }));
    expect(diagnostics.students).toMatchObject([{ studentId: tundeId }]);
    expect(diagnostics.students[0]?.blockers).toContainEqual(expect.objectContaining({ code: "enrollment_missing" }));
    const onboarding = await admin.query(api.functions.academic.parentOnboarding.previewParentOnboardingEmails, { schoolId, asOf: Date.now() });
    expect(onboarding.eligibleCount).toBe(1);
    expect(onboarding.recipients).toEqual([{ userId: guardianId, name: "Nneka Eze", email }]);
    expect(onboarding.excluded.portal_active).toBe(1);
  });

  test("grants isolated capabilities and renders Gate, Ops, release, portal and Agent Control data", async () => {
    resetAuth();
    stubGate();
    const t = createTestConvex();
    const { northSchoolId, southSchoolId } = await t.action(seed, { ...gateArgs, fixturePassword: password });
    const access = async (key: keyof typeof V2QA_ACCOUNTS, schoolId: Id<"schools">) => {
      const result = await as(t, key).query(api.functions.auth.getViewerAccess, { schoolId });
      if (result.state !== "ready") return result.state;
      return [...result.effectiveCapabilities].sort();
    };
    expect(await access("gate", northSchoolId)).toEqual(["gate.reveal_contact", "gate.scan"]);
    expect(await access("ops", northSchoolId)).toEqual(["ops.inventory.manage"]);
    expect(await access("teacher", northSchoolId)).toEqual([...FACTORY_ROLE_DEFINITIONS.classroom_teacher.capabilities].sort());
    expect(await access("admin", northSchoolId)).toEqual([...CAPABILITY_CATALOG].sort());
    expect(await access("admin", southSchoolId)).toEqual([...CAPABILITY_CATALOG].sort());
    expect(await access("parent", northSchoolId)).toEqual([]);
    expect(await access("gate", southSchoolId)).not.toBeInstanceOf(Array);

    const sites = api.functions.sites;
    const siteScope = { schoolId: northSchoolId };
    const siteAdmin = as(t, "admin");
    const site = await siteAdmin.action(sites.management.schoolView, siteScope);
    expect(site).toMatchObject({
      canPreview: true, canReview: true, canEdit: false, canPublish: false, canPublishSensitive: false,
      profile: { status: "draft" }, draft: { version: 1 }, publications: [], domains: [],
    });
    expect(site.profile?.publishedRevisionId).toBeUndefined();
    const preview = await siteAdmin.action(sites.content.previewDraft, siteScope);
    expect(preview.fields).toContainEqual({ fieldId: "school_name", value: { kind: "text", value: "V2 QA North Campus" } });
    const candidate = await siteAdmin.action(sites.evidence.getFieldCandidate, { ...siteScope, fieldId: "school_name" });
    expect(candidate.evidenceClass).toBe("identity");
    await expect(as(t, "teacher").action(sites.management.schoolView, siteScope)).rejects.toThrow("Site settings access denied");
    await expect(siteAdmin.action(sites.management.schoolView, { schoolId: southSchoolId })).rejects.toThrow("Site settings access denied");

    // Branch switching swaps the class list.
    const classNames = async (schoolId: Id<"schools">) => (await as(t, "admin").query(api.functions.academic.academicSetup.listClasses, { schoolId })).map((row) => row.name).sort();
    expect(await classNames(northSchoolId)).toEqual(["JSS 2 - Gold", "Primary 5 - Blue"]);
    expect(await classNames(southSchoolId)).toEqual(["SS 1 - Emerald"]);

    const gate = as(t, "gate", "gate-session");
    const scope = { schoolId: northSchoolId, deviceId: "qa-gate-device" };
    await gate.mutation(api.functions.gate.startGateRosterLease, scope);
    const roster = await gate.query(api.functions.gate.getGateRoster, { ...scope, paginationOpts: { cursor: null, numItems: 20 } });
    const status = Object.fromEntries(roster.page.map((row) => [row.firstName, row.entryStatus]));
    expect(status).toEqual({ Amara: "cleared", Chidi: "hold", Zainab: "hold", Tunde: "cleared" });
    expect(roster.page.every((row) => row.photoUrl !== null && row.hasEmergencyContact)).toBe(true);
    await expect(as(t, "ops", "ops-session").mutation(api.functions.gate.startGateRosterLease, scope)).rejects.toThrow();

    const logs = await as(t, "ops").query(api.functions.opsFinance.listOpsProcurementLogs, { schoolId: northSchoolId, paginationOpts: { cursor: null, numItems: 10 } });
    expect(logs.page.map((row) => row.itemName)).toEqual(["Whiteboard markers"]);
    await expect(as(t, "gate").query(api.functions.opsFinance.listOpsProcurementLogs, { schoolId: northSchoolId, paginationOpts: { cursor: null, numItems: 10 } })).rejects.toThrow();
    await expect(as(t, "teacher").query(api.functions.opsFinance.listOpsProcurementLogs, { schoolId: northSchoolId, paginationOpts: { cursor: null, numItems: 10 } })).rejects.toThrow();

    const { classId, sessionId, termId, amara, chidi, zainab, tunde } = await t.run(async (ctx) => {
      const klass = (await ctx.db.query("classes").withIndex("by_school", (q) => q.eq("schoolId", northSchoolId)).collect()).find((row) => row.name === "JSS 2 Gold");
      const term = (await ctx.db.query("academicTerms").withIndex("by_school", (q) => q.eq("schoolId", northSchoolId)).collect()).find((row) => row.isActive);
      const student = async (admissionNumber: string) => (await ctx.db.query("students").withIndex("by_school_and_admission_number", (q) => q.eq("schoolId", northSchoolId).eq("admissionNumber", admissionNumber)).unique())?._id;
      const [amara, chidi, zainab, tunde] = await Promise.all(["V2QA-N-001", "V2QA-N-002", "V2QA-N-003", "V2QA-N-004"].map(student));
      if (!klass || !term || !amara || !chidi || !zainab || !tunde) throw new Error("Missing fixture rows");
      return { classId: klass._id, sessionId: term.sessionId, termId: term._id, amara, chidi, zainab, tunde };
    });
    const tuple = { schoolId: northSchoolId, classId, sessionId, termId };
    const certification = await as(t, "admin").query(api.functions.academic.bulkReportCertification.previewClassCertification, tuple);
    expect(Object.fromEntries(certification.rows.map((row) => [row.studentId, row.status]))).toEqual({ [amara]: "already_certified", [chidi]: "already_certified", [zainab]: "blocked" });
    const release = await as(t, "admin").query(api.functions.academic.resultPartialRelease.previewPartialClassRelease, tuple);
    expect(Object.fromEntries(release.rows.map((row) => [row.studentId, row.state]))).toEqual({ [amara]: "published", [chidi]: "ready_to_publish", [zainab]: "pending" });

    const parent = as(t, "parent");
    const reports = await parent.query(api.functions.portalResultViews.getReleasedTermReportCards, { studentId: amara, sessionId, termId });
    expect(reports.fullTerm).not.toBeNull();
    const topics = await parent.query(api.functions.academic.lessonKnowledgePortal.getPortalTopicIndexData, { studentId: amara });
    expect(topics.topics.map((topic) => topic.title)).toEqual(["Fractions and Ratios"]);
    const billing = await parent.query(api.functions.portal.getBillingData, { studentId: amara });
    const secondTerm = await t.run(ctx => ctx.db.query("academicTerms")
      .withIndex("by_school_and_start_date", q => q.eq("schoolId", northSchoolId).eq("startDate", Date.parse("2027-01-11T09:00:00Z"))).unique());
    if (!secondTerm) throw new Error("Missing second fixture term");
    const secondArgs = { studentId: amara, sessionId: secondTerm.sessionId, termId: secondTerm._id };
    const secondReports = await parent.query(api.functions.portalResultViews.getReleasedTermReportCards, secondArgs);
    expect(secondReports.fullTerm).not.toBeNull();
    const workspace = await parent.query(api.functions.portal.getWorkspaceData, secondArgs);
    expect(workspace.history).toEqual(expect.arrayContaining([
      expect.objectContaining({ sessionName: "2026/2027", termName: "Second Term" }),
      expect.objectContaining({ sessionName: "2026/2027", termName: "First Term" }),
    ]));
    expect(billing.payments).toContainEqual(expect.objectContaining({
      invoiceNumber: "V2QA-N-2026-2-001", provider: "paystack", paymentMethod: "online",
      routingMode: "mode_b_split", grossAmountKobo: 3_550_000, portalServiceFeeKobo: 50_000, amountApplied: 35_000,
    }));
    await expect(parent.query(api.functions.portalResultViews.getReleasedTermReportCards, { studentId: tunde, sessionId, termId }))
      .resolves.toMatchObject({ fullTerm: null });
    await expect(parent.query(api.functions.portalResultViews.getReleasedTermReportCards, { studentId: chidi, sessionId, termId })).rejects.toThrow();

    const agentScope = { schoolId: northSchoolId, paginationOpts: { cursor: null, numItems: 10 } };
    const changeSets = await as(t, "admin").query(api.functions.agentControlChangeSets.listChangeSets, agentScope);
    expect(changeSets.page).toHaveLength(1);
    const activity = await as(t, "admin").query(api.functions.agentControlChangeSets.listAgentAuditEvents, agentScope);
    expect(activity.page.length).toBeGreaterThan(0);
    await expect(as(t, "teacher").query(api.functions.agentControlChangeSets.listAgentAuditEvents, agentScope)).rejects.toThrow();
  }, 120_000);
});
