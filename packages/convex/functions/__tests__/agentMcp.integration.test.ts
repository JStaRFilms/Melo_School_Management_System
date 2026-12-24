import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import rateLimiterSchema from "../../node_modules/@convex-dev/rate-limiter/src/component/schema";
import schema from "../../schema";
import { seedReviewedTenantOperatorWithCapabilities } from "../academic/__tests__/securityFixtures";
import type { PermissionCapability } from "../academic/rbac";

const root = new URL("../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../**/*.ts", "!../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const rateModules = import.meta.glob("../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const credentials = api.functions.agentControlCredentials;
const endpoint = "/api/v2/mcp";
const times = { createdAt: 1, updatedAt: 1 };
const scopes: Doc<"agentMcpCredentials">["scopes"] = ["read", "academics", "people", "finance"];
const fullAccess: PermissionCapability[] = ["settings.general.view", "enrollment.intakes.manage", "academic.classes.manage",
  "academic.subjects.manage", "academic.assessments.adjust", "staff.list.view", "finance.reports.view", "finance.fee_plans.manage", "finance.waivers.approve"];

beforeEach(() => { vi.stubEnv("MELO_AGENT_MCP_ENABLED", "true"); });
afterEach(() => { vi.unstubAllEnvs(); });

async function fixture(capabilities = fullAccess) {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const [schoolId, otherSchoolId] = await t.run((ctx) => Promise.all(["North School", "South School"].map((name) =>
    ctx.db.insert("schools", { name, slug: name.split(" ")[0].toLowerCase(), status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...times }))));
  const identity = { subject: "agent-operator", issuer: "https://legacy-auth.test", tokenIdentifier: "https://legacy-auth.test|agent-operator" };
  const { memberships: [operator] } = await t.run((ctx) => seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity.tokenIdentifier, capabilities));
  const auth = t.withIdentity(identity);
  const issueInput = { schoolId, label: "Planning client", ttlHours: 24, scopes, idempotencyKey: "issue-1" };
  async function issue(overrides: Partial<typeof issueInput> = {}) {
    const result = await auth.action(credentials.issueMcpCredential, { ...issueInput, ...overrides });
    if (!result.token) throw new Error("Credential not issued");
    const token = result.token;
    function post(body: string, extra?: Record<string, string>) {
      return t.fetch(endpoint, { method: "POST", body, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...extra } });
    }
    function request(method: string, params?: unknown, id: string | number | null | undefined = 1) {
      return post(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    }
    async function call(name: string, args: Record<string, unknown> = {}) {
      const response = await request("tools/call", { name, arguments: args });
      return response.json();
    }
    return { ...result, token, post, request, call };
  }
  async function seedSchool(target = schoolId, includeScores = false) {
    return t.run(async (ctx) => {
      const classId = await ctx.db.insert("classes", { schoolId: target, name: "Primary 3 A", level: "primary", classLabel: "A", ...times });
      const subjectId = await ctx.db.insert("subjects", { schoolId: target, name: "Maths", code: "MATH", ...times });
      const dates = { startDate: 1, endDate: 10, isActive: true, ...times };
      const sessionId = await ctx.db.insert("academicSessions", { schoolId: target, name: "2026/27", ...dates });
      const termId = await ctx.db.insert("academicTerms", { schoolId: target, sessionId, name: "First term", ...dates });
      const user = (name: string, role: "student" | "parent" | "teacher") => ctx.db.insert("users", {
        schoolId: target, role, name, email: `${role}@example.test`, authId: `${target}:${role}`, ...times,
      });
      const [guardian, learner, teacherId] = await Promise.all([user("Example Guardian", "parent"), user("Example Student", "student"), user("Example Teacher", "teacher")]);
      await ctx.db.patch(classId, { formTeacherId: teacherId });
      await ctx.db.insert("classSubjects", { schoolId: target, classId, subjectId, teacherId, ...times });
      await ctx.db.insert("teacherAssignments", { schoolId: target, classId, subjectId, teacherId, ...times });
      const familyId = await ctx.db.insert("families", { schoolId: target, name: "Example family", createdBy: teacherId, updatedBy: teacherId, ...times });
      await ctx.db.insert("familyMembers", { schoolId: target, familyId, parentUserId: guardian, relationship: "Parent",
        isPrimaryContact: true, createdBy: teacherId, updatedBy: teacherId, ...times });
      const studentId = await ctx.db.insert("students", { schoolId: target, classId, userId: learner, familyId, admissionNumber: "M-101", ...times });
      if (includeScores) await ctx.db.insert("assessmentRecords", { schoolId: target, classId, subjectId, sessionId, termId, studentId,
        ca1: 0, ca2: 0, ca3: 0, examRawScore: 0, examScaledScore: 0, examScoreEntered: true, total: 0, gradeLetter: "F", remark: "Recorded zero",
        examInputModeSnapshot: "raw40", examRawMaxSnapshot: 40, status: "draft", enteredBy: teacherId, updatedBy: teacherId, ...times });
      const feePlanId = await ctx.db.insert("feePlans", { schoolId: target, name: "Tuition", currency: "NGN", isActive: true,
        lineItems: [{ id: "tuition", label: "Tuition", amount: 100.25, category: "tuition", order: 0 }],
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 30, firstDueDays: 1 }, createdBy: teacherId, updatedBy: teacherId, ...times });
      await ctx.db.insert("feePlanApplications", { schoolId: target, feePlanId, classId, sessionId, termId,
        studentCount: 1, createdInvoiceCount: 1, skippedInvoiceCount: 0, createdBy: teacherId, ...times });
      const invoiceId = await ctx.db.insert("studentInvoices", { schoolId: target, studentId, classId, feePlanId, sessionId, termId,
        invoiceNumber: "INV-1", feePlanNameSnapshot: "Tuition", currency: "NGN", lineItems: [], installmentSchedule: [],
        subtotal: 100.25, waiverAmount: 0, discountAmount: 0, totalAmount: 100.25, amountPaid: 10.1, balanceDue: 90.15,
        status: "partially_paid", dueDate: 10, issuedAt: 1, issuedBy: teacherId, ...times });
      await ctx.db.insert("approvalRequests", { schoolId: target, kind: "waiver", targets: [{ invoiceId, amountMinor: 125, version: "1" }],
        requestedBy: teacherId, requestedAt: 1, reason: "Synthetic reason", idempotencyKey: "relief" });
      return { classId, subjectId, sessionId, termId, studentId, teacherId, familyId };
    });
  }
  return { t, schoolId, otherSchoolId, operator, identity, auth, issueInput, issue, seedSchool };
}

const approvalPreview = { credentialId: expect.any(String), revoked: false };
const listing = { paginationOpts: { cursor: null, numItems: 10 } };
const invalidParams = { error: { code: -32602 } };

function auditRows(f: Awaited<ReturnType<typeof fixture>>) {
  return f.t.run((ctx) => ctx.db.query("auditEvents").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).take(100));
}

test("off by default, a disabled server also rejects an existing token", async () => {
  const f = await fixture();
  const issued = await f.issue();
  vi.stubEnv("MELO_AGENT_MCP_ENABLED", "");
  expect((await issued.request("ping")).status).toBe(404);
  const { idempotencyKey: _key, ...preview } = f.issueInput;
  await expect(f.auth.query(credentials.previewIssueMcpCredential, preview)).rejects.toThrow(/not enabled/);
  await expect(f.auth.action(credentials.issueMcpCredential, f.issueInput)).rejects.toThrow(/not enabled/);
});

test("validates issuance, grants automatic mode only to the canonical proprietor, and never redisplays a secret", async () => {
  const f = await fixture();
  const { idempotencyKey, ...preview } = f.issueInput;
  await expect(f.auth.query(credentials.previewIssueMcpCredential, preview)).resolves.toMatchObject({ executionMode: "approval_required", ttlHours: 24 });
  for (const ttlHours of [0, 2161, 1.5]) await expect(f.auth.query(credentials.previewIssueMcpCredential, { ...preview, ttlHours })).rejects.toThrow(/lifetime/);
  await expect(f.auth.query(credentials.previewIssueMcpCredential, { ...preview, ttlHours: 2160 })).resolves.toMatchObject({ ttlHours: 2160 });
  await expect(f.auth.query(credentials.previewIssueMcpCredential, { ...preview, ttlHours: 1 })).resolves.toMatchObject({ ttlHours: 1 });
  await expect(f.auth.query(credentials.previewIssueMcpCredential, { ...preview, scopes: ["read", "read"] })).rejects.toThrow(/distinct scopes/);
  await expect(f.auth.action(credentials.issueMcpCredential, { ...f.issueInput, branchId: f.otherSchoolId })).rejects.toThrow(/workspace/);
  const automatic = { ...f.issueInput, executionMode: "auto_apply_reversible" as const };
  await expect(f.auth.action(credentials.issueMcpCredential, automatic)).rejects.toThrow(/proprietor/);
  const ownerAssignment = await f.t.run(async (ctx) => {
    const roleTemplateId = await ctx.db.insert("roleTemplates", { name: "Proprietor", code: "proprietor", capabilities: [], scope: "global", isSystem: true, ...times });
    return ctx.db.insert("membershipRoleAssignments", { membershipId: f.operator.membershipId, roleTemplateId, assignedAt: 1 });
  });
  const issued = await f.auth.action(credentials.issueMcpCredential, automatic);
  expect(issued.token).toMatch(/^melo_mcp_[0-9a-f]{64}$/);
  await expect(f.auth.action(credentials.issueMcpCredential, { ...automatic, scopes: [...scopes].reverse() }))
    .resolves.toMatchObject({ credentialId: issued.credentialId, token: null });
  await expect(f.auth.action(credentials.issueMcpCredential, { ...automatic, ttlHours: 1 })).rejects.toThrow(/different request/);
  const stored = await f.t.run((ctx) => ctx.db.get(issued.credentialId));
  expect(stored?.secretDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(stored?.secretDigest).not.toBe(issued.token);
  const visible = await f.auth.query(credentials.listMcpCredentials, { schoolId: f.schoolId, ...listing });
  expect(visible.page).toHaveLength(1);
  expect(visible.page[0]).not.toHaveProperty("secretDigest");
  expect(JSON.stringify(visible)).not.toContain(issued.token);
  await f.t.run((ctx) => ctx.db.delete(ownerAssignment));
  expect((await f.t.fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${issued.token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) })).status).toBe(401);
  expect((await auditRows(f)).filter((row) => row.action === "agent_mcp.credential.issue")).toHaveLength(1);
});

test("an unmanaged legacy admin or a Platform identity cannot use school MCP credentials", async () => {
  const f = await fixture();
  const issued = await f.issue();
  await f.t.run(async (ctx) => {
    const membershipId = f.operator.membershipId;
    const roles = await ctx.db.query("membershipRoleAssignments").withIndex("by_membership", (q) => q.eq("membershipId", membershipId)).take(2);
    for (const role of roles) await ctx.db.delete(role._id);
    await ctx.db.patch(membershipId, { permissionsManagedAt: undefined });
  });
  await expect(f.auth.action(credentials.issueMcpCredential, f.issueInput)).rejects.toThrow(/permission-managed/);
  expect((await issued.request("ping")).status).toBe(401);
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.operator.membershipId, { permissionsManagedAt: 1 });
    await ctx.db.insert("platformAdmins", { authId: f.identity.subject, authTokenIdentifier: f.identity.tokenIdentifier,
      email: "platform@example.test", name: "Platform operator", isActive: true, ...times });
  });
  await expect(f.auth.action(credentials.issueMcpCredential, f.issueInput)).rejects.toThrow(/school membership/);
  expect((await issued.request("ping")).status).toBe(401);
});

test("revoke is immediate and idempotent; expired credentials also return 401", async () => {
  const f = await fixture();
  const issued = await f.issue();
  const second = await f.issue({ idempotencyKey: "expiry" });
  expect((await issued.request("ping")).status).toBe(200);
  const target = { schoolId: f.schoolId, credentialId: issued.credentialId, reason: "No longer used" };
  await expect(f.auth.query(credentials.previewRevokeMcpCredential, target)).resolves.toMatchObject(approvalPreview);
  const input = { ...target, idempotencyKey: "revoke" };
  await expect(f.auth.mutation(credentials.revokeMcpCredential, input)).resolves.toMatchObject({ replayed: false });
  await expect(f.auth.mutation(credentials.revokeMcpCredential, input)).resolves.toMatchObject({ replayed: true });
  await expect(f.auth.mutation(credentials.revokeMcpCredential, { ...input, credentialId: second.credentialId })).rejects.toThrow(/different request/);
  await f.t.run((ctx) => ctx.db.patch(second.credentialId, { expiresAt: Date.now() - 1 }));
  for (const credential of [issued, second]) expect((await credential.request("tools/list")).status).toBe(401);
  expect((await auditRows(f)).filter((row) => row.action === "agent_mcp.credential.revoke")).toHaveLength(1);
});

test("request and issuance limits are shared across credentials from one person", async () => {
  const f = await fixture();
  const first = await f.issue();
  const second = await f.issue({ idempotencyKey: "issue-2" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (let i = 0; i < 30; i++) expect((await first.request("ping")).status).toBe(200);
    const denied = await second.request("ping");
    expect(denied.status).toBe(429);
    expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  } finally { vi.useRealTimers(); }
  for (const n of [3, 4, 5]) await f.issue({ idempotencyKey: `issue-${n}` });
  await expect(f.auth.action(credentials.issueMcpCredential, { ...f.issueInput, idempotencyKey: "issue-6" })).rejects.toThrow(/Too many/);
});

test("live capability removal hides and denies tools without invalidating unrelated access", async () => {
  const f = await fixture();
  const token = await f.issue();
  await expect((await token.request("tools/list")).json()).resolves.toMatchObject({ result: { tools: expect.arrayContaining([expect.objectContaining({ name: "list_subjects" })]) } });
  await f.t.run((ctx) => ctx.db.insert("membershipDirectRestrictions", { membershipId: f.operator.membershipId, capability: "academic.subjects.manage", restrictedAt: 1 }));
  const list = await (await token.request("tools/list")).json();
  expect(list.result.tools.map((row: { name: string }) => row.name)).not.toContain("list_subjects");
  expect(await token.call("list_subjects")).toMatchObject(invalidParams);
  expect(await token.call("get_school_context")).toMatchObject({ result: { structuredContent: { school: { schoolId: f.schoolId } } } });
  const credential = await f.t.run((ctx) => ctx.db.get(token.credentialId));
  expect(credential?.lastUsedAt).toEqual(expect.any(Number));
  const audits = await auditRows(f);
  expect(audits).toEqual(expect.arrayContaining([expect.objectContaining({ outcome: "denied" }),
    expect.objectContaining({ action: "agent_mcp.tool.get_school_context", outcome: "success" })]));
  expect(JSON.stringify(audits)).not.toContain(token.token);
});

test("tenant and Gate boundaries hold even for foreign IDs, over-scoped requests, and actor demotion", async () => {
  const f = await fixture();
  const [local, foreign] = await Promise.all([f.seedSchool(), f.seedSchool(f.otherSchoolId)]);
  const read = await f.issue({ scopes: ["read", "people"] });
  const summary = await read.call("get_student_summary", { studentId: local.studentId });
  expect(summary.result.structuredContent).toMatchObject({ studentId: local.studentId, enrollmentStatus: "active", guardians: [{ name: "Example Guardian", relationship: "Parent" }] });
  expect(JSON.stringify(summary)).not.toMatch(/fee|amount|balance|sponsor|currency|@example\.test/i);
  for (const name of ["list_fee_plans", "list_billing_summary", "check_subject_score_impact"]) expect(await read.call(name)).toMatchObject(invalidParams);
  expect(await read.call("get_student_summary", { studentId: foreign.studentId })).toMatchObject(invalidParams);
  expect(await read.call("search_students", { classId: foreign.classId })).toMatchObject(invalidParams);
  expect(await read.call("get_school_context", { schoolId: f.otherSchoolId })).toMatchObject(invalidParams);
  expect(await read.call("get_school_context")).toMatchObject({ result: { structuredContent: { branches: [{ branchId: f.schoolId }] } } });
  const finance = await f.issue({ idempotencyKey: "finance" });
  expect((await finance.call("get_student_summary", { studentId: local.studentId })).result.structuredContent.currentTermFees.totals)
    .toMatchObject([{ billedAmountMinor: 10025, paidAmountMinor: 1010, balanceAmountMinor: 9015 }]);
  await f.t.run((ctx) => ctx.db.insert("membershipDirectRestrictions", { membershipId: f.operator.membershipId, capability: "finance.reports.view", restrictedAt: 1 }));
  expect((await finance.call("get_student_summary", { studentId: local.studentId })).result.structuredContent).not.toHaveProperty("currentTermFees");
  const gate = await fixture(["gate.scan", "gate.reveal_contact"]);
  await expect(gate.auth.action(credentials.issueMcpCredential, gate.issueInput)).rejects.toThrow(/access to a tool/);
});

test("pages class rosters and households without leaking another school, contacts or unauthorized finance totals", async () => {
  const f = await fixture();
  const [local, foreign] = await Promise.all([f.seedSchool(), f.seedSchool(f.otherSchoolId)]);
  const otherStudent = await f.t.run(async ({ db }) => {
    await db.patch(local.familyId, { residentialAddress: "Private address" });
    const userId = await db.insert("users", { schoolId: f.schoolId, role: "student", name: "Second Pupil", email: "second@example.test", authId: "second", ...times });
    return db.insert("students", { schoolId: f.schoolId, classId: local.classId, userId,
      familyId: foreign.familyId, admissionNumber: "M-102", enrollmentStatus: "withdrawn", ...times });
  });
  const people = await f.issue({ scopes: ["people"] });
  const { students, nextCursor } = (await people.call("get_class_roster", { classId: local.classId, limit: 1 })).result.structuredContent;
  expect(students).toMatchObject([{ studentId: local.studentId, name: "Example Student", admissionNumber: "M-101", enrollmentStatus: "active",
    household: { familyId: local.familyId, name: "Example family" } }]);
  expect(nextCursor).toEqual(expect.any(String));
  const continued = (await people.call("get_class_roster", { classId: local.classId, limit: 1, cursor: nextCursor })).result.structuredContent;
  expect(continued).toMatchObject({ students: [{ studentId: otherStudent, enrollmentStatus: "withdrawn", household: null }], nextCursor: null });
  expect(JSON.stringify([students, continued])).not.toMatch(/fee|amount|balance|sponsor|currency|@example\.test/i);
  expect(await people.call("get_class_roster", { classId: foreign.classId })).toMatchObject(invalidParams);
  expect(await people.call("get_class_roster", { classId: local.classId, limit: 21 })).toMatchObject(invalidParams);
  const households = (await people.call("list_households", { limit: 1 })).result.structuredContent;
  expect(households).toEqual({ households: [{ familyId: local.familyId, name: "Example family", linkedStudentCount: 1,
    guardians: [{ name: "Example Guardian", relationship: "Parent" }], guardiansComplete: true }], nextCursor: null });
  const finance = await f.issue({ scopes: ["read", "finance"], idempotencyKey: "read-with-finance" });
  const roster = async () => (await finance.call("get_class_roster", { classId: local.classId })).result.structuredContent.students;
  expect(await roster()).toMatchObject([{ currentTermFees: { totals: [{ billedAmountMinor: 10025, paidAmountMinor: 1010, balanceAmountMinor: 9015 }] } }, {}]);
  await f.t.run(ctx => ctx.db.insert("membershipDirectRestrictions", { membershipId: f.operator.membershipId, capability: "finance.reports.view", restrictedAt: 1 }));
  for (const student of await roster()) expect(student).not.toHaveProperty("currentTermFees");
  const gate = await fixture(["gate.scan", "gate.reveal_contact", "settings.general.view"]);
  const gateToken = await gate.issue({ scopes: ["read"] });
  const gateClass = await gate.seedSchool();
  expect(await gateToken.call("get_class_roster", { classId: gateClass.classId })).toMatchObject(invalidParams);
  expect(await gateToken.call("list_households")).toMatchObject(invalidParams);
});

test("lists bounded academic periods and the live assessment editing state", async () => {
  const f = await fixture();
  const [local, foreign] = await Promise.all([f.seedSchool(), f.seedSchool(f.otherSchoolId)]);
  const historic = await f.t.run(async ({ db }) => {
    const sessionId = await db.insert("academicSessions", { schoolId: f.schoolId, name: "Older session", startDate: 0, endDate: 1, isActive: false, ...times });
    await db.insert("academicTerms", { schoolId: f.schoolId, sessionId, name: "Archived term", startDate: 0, endDate: 1, isActive: false, isArchived: true, ...times });
    await db.insert("assessmentEditingPolicies", { schoolId: f.schoolId, sessionId: local.sessionId, termId: local.termId,
      editingWindowEnabled: false, finalizationEnabled: true, finalizeAt: 10, updatedBy: local.teacherId, ...times });
    return sessionId;
  });
  const c = await f.issue({ scopes: ["academics"] });
  const read = async (args: Record<string, unknown>) => (await c.call("list_academic_periods", args)).result.structuredContent;
  const current = await read({ limit: 1 });
  expect(current).toMatchObject({ activeSessionId: local.sessionId, activeTermId: local.termId,
    assessmentEditing: { hasPolicy: true, canEdit: false, lockReason: "finalized" },
    sessions: [{ sessionId: local.sessionId, active: true, startDate: 1, endDate: 10, termsComplete: true,
      terms: [{ termId: local.termId, active: true, startDate: 1, endDate: 10 }] }], nextCursor: expect.any(String) });
  const past = await read({ limit: 1, cursor: current.nextCursor });
  expect(past).toMatchObject({ sessions: [{ sessionId: historic, active: false, terms: [{ archived: true }] }], nextCursor: null });
  expect(JSON.stringify({ current, past })).not.toContain(foreign.sessionId);
});

test("projects class, subject, staff, student, plan, billing and approval summaries", async () => {
  const f = await fixture();
  const local = await f.seedSchool();
  const client = await f.issue();
  const projection = async (name: string, args?: Record<string, unknown>) => (await client.call(name, args)).result.structuredContent;
  await expect(projection("list_classes")).resolves.toMatchObject({ sessionId: local.sessionId,
    classes: [{ classId: local.classId, activeStudentCount: 1, currentSubjectCount: 1, formTeacher: { userId: local.teacherId } }] });
  await expect(projection("list_subjects", { classId: local.classId })).resolves.toMatchObject({ subjects: [{ subjectId: local.subjectId, active: true,
    classLinks: [{ classId: local.classId, teacher: { userId: local.teacherId } }] }] });
  await expect(projection("list_staff")).resolves.toMatchObject({ staff: expect.arrayContaining([expect.objectContaining({ userId: local.teacherId,
    teachingAssignments: [{ classId: local.classId, className: expect.any(String), subjectId: local.subjectId, subjectName: "Maths" }] })]) });
  for (const filter of [{ admissionNumber: "M-101" }, { name: "Example Student" }, { classId: local.classId, enrollmentStatus: "active" }])
    await expect(projection("search_students", filter)).resolves.toMatchObject({ students: [expect.objectContaining({ studentId: local.studentId })] });
  await expect(projection("list_fee_plans")).resolves.toMatchObject({ termId: local.termId, applications: [{ items: [{ amountMinor: 10025 }] }] });
  await expect(projection("list_billing_summary")).resolves.toMatchObject({ pageTotals: [{ currency: "NGN", billedAmountMinor: 10025 }], completeTerm: true });
  await expect(projection("list_pending_approvals")).resolves.toMatchObject({ approvals: [{ kind: "waiver" }] });
});

test("score impact distinguishes a recorded zero, scoped absence, and incomplete evidence", async () => {
  const f = await fixture();
  const ids = await f.seedSchool(f.schoolId, true);
  const client = await f.issue();
  const empty = await f.t.run((ctx) => ctx.db.insert("subjects", { schoolId: f.schoolId, name: "Art", code: "ART", ...times }));
  expect((await client.call("check_subject_score_impact", { subjectId: ids.subjectId, classId: ids.classId, termId: ids.termId })).result.structuredContent)
    .toMatchObject({ disposition: "has_existing_scores_requires_decision", affectedStudentCount: 1, complete: true, options: ["keep_scores", "move_scores", "skip"],
      breakdown: [{ classId: ids.classId, termId: ids.termId, affectedStudentCount: 1 }] });
  expect((await client.call("check_subject_score_impact", { subjectId: empty })).result.structuredContent)
    .toMatchObject({ disposition: "safe_to_deactivate", affectedStudentCount: 0, complete: true });
  await f.t.run(async (ctx) => {
    const schoolId = f.schoolId;
    for (let i = 0; i <= 400; i++) await ctx.db.insert("reportCardManualAdjustments", { schoolId,
      classId: ids.classId, subjectId: ids.subjectId, sessionId: ids.sessionId, termId: ids.termId, studentId: ids.studentId,
      includedTerms: ["current"], reason: "Synthetic adjustment", createdBy: ids.teacherId, updatedBy: ids.teacherId, ...times });
  });
  expect((await client.call("check_subject_score_impact", { subjectId: empty })).result.structuredContent).toMatchObject({ disposition: "review_incomplete", complete: false });
});

test("implements JSON-RPC handshakes, notifications, errors and HTTP hardening", async () => {
  const f = await fixture();
  const c = await f.issue();
  for (const protocolVersion of ["2025-03-26", "2024-11-05", "1999-01-01"]) {
    const response = await c.request("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "Test", version: "1" } }, "init");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await response.json()).toMatchObject({ jsonrpc: "2.0", id: "init", result: {
      protocolVersion: protocolVersion === "1999-01-01" ? "2025-03-26" : protocolVersion,
      capabilities: { tools: { listChanged: false } }, serverInfo: { name: "melo-school-mcp", version: "1.0.0" },
    } });
  }
  for (const method of ["notifications/initialized", "notifications/custom"]) {
    const notification = await c.post(JSON.stringify({ jsonrpc: "2.0", method }));
    expect(notification.status).toBe(202);
    expect(await notification.text()).toBe("");
  }
  expect(await (await c.request("ping", undefined, null)).json()).toEqual({ jsonrpc: "2.0", id: null, result: {} });
  const list = await (await c.request("tools/list")).json();
  expect(list.result.tools).toHaveLength(17);
  expect(list.result.tools[0]).toMatchObject({ inputSchema: { type: "object", additionalProperties: false }, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } });
  const result = (await c.call("get_school_context")).result;
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  expect(result.isError).toBe(false);
  expect(await (await c.post("{")).json()).toMatchObject({ error: { code: -32700 }, id: null });
  expect(await (await c.post('{"jsonrpc":"1.0","method":"ping"}')).json()).toMatchObject({ error: { code: -32600 } });
  expect(await (await c.request("unknown")).json()).toMatchObject({ error: { code: -32601 } });
  expect(await (await c.request("tools/call", { name: "list_staff", arguments: { limit: 500 } })).json()).toMatchObject(invalidParams);
  expect(await (await c.request("tools/call", { name: "check_subject_score_impact", arguments: {} })).json()).toMatchObject(invalidParams);
  expect((await c.post(" ".repeat(65537))).status).toBe(413);
  expect((await c.post("{}", { "Content-Type": "text/plain" })).status).toBe(415);
  expect((await c.post("{}", { Origin: "https://untrusted.test" })).status).toBe(403);
  expect((await c.post(JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 2 }), { "MCP-Protocol-Version": "1999-01-01" })).status).toBe(400);
  expect((await c.post("{}", { Authorization: "Bearer invalid" })).status).toBe(401);
  expect((await f.t.fetch(endpoint, { method: "GET" })).status).toBe(405);
});
