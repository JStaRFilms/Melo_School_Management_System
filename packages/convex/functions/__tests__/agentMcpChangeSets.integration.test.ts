import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import rateLimiterSchema from "../../node_modules/@convex-dev/rate-limiter/src/component/schema";
import schema from "../../schema";
import { seedReviewedTenantOperatorWithCapabilities } from "../academic/__tests__/securityFixtures";
import type { PermissionCapability } from "../academic/rbac";
import type { Operation } from "../agentChangeSetAccess";

const root = new URL("../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../**/*.ts", "!../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const rateModules = import.meta.glob("../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const adminApi = api.functions.agentControlChangeSets;
const time = { createdAt: 1, updatedAt: 1 };
const caps: PermissionCapability[] = ["academic.classes.manage", "academic.subjects.manage", "academic.assessments.adjust", "staff.assignments.manage",
  "finance.waivers.request", "finance.waivers.approve", "finance.reports.view", "audit.branch.view"];
const page = { paginationOpts: { cursor: null, numItems: 10 } };
const denied = { error: { code: -32602 } };
const toolResult = (data: object) => ({ result: { isError: false, structuredContent: data } });
const toolError = (code: string) => ({ result: { isError: true, structuredContent: { code } } });

beforeEach(() => { vi.stubEnv("MELO_AGENT_MCP_ENABLED", "true"); });
afterEach(() => { vi.unstubAllEnvs(); });

async function setup({ auto = false, scored = false }: { auto?: boolean; scored?: boolean } = {}) {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const schoolId = await t.run(ctx => ctx.db.insert("schools", { name: "Example School", slug: "example", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...time }));
  const otherSchoolId = await t.run(ctx => ctx.db.insert("schools", { name: "Other School", slug: "other", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...time }));
  async function person(subject: string, school = schoolId, capabilities = caps, role: "admin" | "teacher" = "admin") {
    const issuer = "https://example.test";
    const tokenIdentifier = `${issuer}|${subject}`;
    const { memberships: [member] } = await t.run(ctx => seedReviewedTenantOperatorWithCapabilities(ctx, [school], tokenIdentifier, capabilities, { role }));
    return { member, auth: t.withIdentity({ subject, issuer, tokenIdentifier }) };
  }
  const operator = await person("operator");
  const reviewer = await person("reviewer");
  await t.run(ctx => ctx.db.patch(reviewer.member.membershipId, { auditModules: ["operations"] }));
  const teacher = await person("teacher", schoolId, [], "teacher");
  const teacherId = teacher.member.userId;
  const ownerAssignment = auto ? await t.run(async ctx => {
    const roleTemplateId = await ctx.db.insert("roleTemplates", { name: "Proprietor", code: "proprietor", capabilities: [], scope: "global", isSystem: true, ...time });
    return ctx.db.insert("membershipRoleAssignments", { membershipId: operator.member.membershipId, roleTemplateId, assignedAt: 1 });
  }) : null;
  const fixture = await t.run(async ({ db }) => {
    const classId = await db.insert("classes", { schoolId, name: "Primary 3", level: "primary", ...time });
    const dates = { startDate: 1, endDate: 10, isActive: true, ...time };
    const sessionId = await db.insert("academicSessions", { schoolId, name: "2026/27", ...dates });
    const termId = await db.insert("academicTerms", { schoolId, sessionId, name: "First term", ...dates });
    const subjectId = await db.insert("subjects", { schoolId, name: "Maths", code: "MATH", ...time });
    const destination = await db.insert("subjects", { schoolId, name: "Further Maths", code: "FURTHER", ...time });
    const offeringId = await db.insert("classSubjects", { schoolId, classId, subjectId, ...time });
    await db.insert("classSubjects", { schoolId, classId, subjectId: destination, ...time });
    const studentUser = await db.insert("users", { schoolId, role: "student", name: "Synthetic Pupil", email: "pupil@example.test", authId: "pupil", ...time });
    const studentId = await db.insert("students", { schoolId, classId, userId: studentUser, admissionNumber: "M-1", ...time });
    const score: Omit<Doc<"assessmentRecords">, "_id" | "_creationTime"> = { schoolId, classId, subjectId, sessionId, termId, studentId,
      ca1: 0, ca2: 0, ca3: 0, examRawScore: 0, examScoreEntered: true, examScaledScore: 0, total: 0, gradeLetter: "F", remark: "Recorded zero",
      examInputModeSnapshot: "raw40", examRawMaxSnapshot: 40, status: "draft", enteredBy: teacherId, updatedBy: teacherId, ...time };
    const scoreId = scored ? await db.insert("assessmentRecords", score) : null;
    const invoiceId = await db.insert("studentInvoices", { schoolId, studentId, classId, sessionId, termId, invoiceNumber: "INV-1",
      feePlanNameSnapshot: "Tuition", currency: "NGN", lineItems: [], installmentSchedule: [], subtotal: 100, waiverAmount: 0, discountAmount: 0,
      totalAmount: 100, amountPaid: 0, balanceDue: 100, status: "issued", dueDate: 10, issuedAt: 1, issuedBy: teacherId, ...time });
    return { classId, sessionId, termId, subjectId, destination, offeringId, scoreId, score, invoiceId };
  });
  async function client(scopes: Doc<"agentMcpCredentials">["scopes"] = ["academics", "people", "finance"], key = "issue") {
    const credential = await operator.auth.action(api.functions.agentControlCredentials.issueMcpCredential, { schoolId, label: "Planning client",
      scopes, ttlHours: 24, executionMode: auto ? "auto_apply_reversible" : "approval_required", idempotencyKey: key });
    async function request(name: string, args: object) {
      return t.fetch("/api/v2/mcp", { method: "POST", headers: { Authorization: `Bearer ${credential.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    }
    const call = async (name: string, args: object = {}) => (await request(name, args)).json();
    const preview = (operations: Operation[]) => call("preview_change_set", { operations });
    async function prepare(operations: Operation[], idempotencyKey = "change", title = "Update class setup") {
      const response = await preview(operations);
      const digest: unknown = response.result?.structuredContent?.previewDigest;
      expect(typeof digest, JSON.stringify(response)).toBe("string");
      if (typeof digest !== "string") throw new Error("Missing digest");
      return { title, operations, idempotencyKey, previewDigest: digest };
    }
    return { request, call, preview, prepare, submit: (args: Awaited<ReturnType<typeof prepare>>) => call("submit_change_set", args), credential };
  }
  const readSets = () => t.run(ctx => ctx.db.query("agentChangeSets").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(10));
  const getTarget = async (key = "change") => {
    const change = (await readSets()).find(row => row.idempotencyKey === key);
    if (!change) throw new Error("Change set missing");
    return { schoolId, changeSetId: change._id };
  };
  const assignment = { kind: "assign_subject_teacher", classId: fixture.classId, subjectId: fixture.subjectId, teacherId } as const;
  const deactivate = { kind: "deactivate_class_subject", classId: fixture.classId, subjectId: fixture.subjectId } as const;
  return { t, schoolId, otherSchoolId, operator, reviewer: reviewer.auth, teacherId, ownerAssignment, fixture, assignment, deactivate, client, readSets, getTarget, person };
}

test("Admin overview reports live proprietor, issuance, and Operations audit access for the selected school", async () => {
  const f = await setup({ auto: true });
  const overview = api.functions.agentControlCredentials.getAgentControlOverview;
  const scope = { schoolId: f.schoolId };
  await expect(f.operator.auth.query(overview, scope)).resolves.toEqual({ enabled: true, isProprietor: true, canIssueCredentials: true, canViewActivity: true });
  await expect(f.reviewer.query(overview, scope)).resolves.toMatchObject({ isProprietor: false, canIssueCredentials: true, canViewActivity: true });
  const { ownerAssignment } = f;
  if (!ownerAssignment) throw new Error("Missing proprietor assignment");
  await f.t.run(ctx => ctx.db.delete(ownerAssignment));
  await expect(f.operator.auth.query(overview, scope)).resolves.toMatchObject({ isProprietor: false, canViewActivity: false });
  await expect(f.operator.auth.query(adminApi.listAgentAuditEvents, { ...scope, ...page })).rejects.toThrow(/don’t have access|don't have access/);
  vi.stubEnv("MELO_AGENT_MCP_ENABLED", "");
  await expect(f.reviewer.query(overview, scope)).resolves.toMatchObject({ enabled: false, canIssueCredentials: false, canViewActivity: true });
  await expect(f.reviewer.query(overview, { schoolId: f.otherSchoolId })).rejects.toThrow();
});

test("reviewed batches apply atomically and Undo restores exact rows; request replays do not repeat effects", async () => {
  const f = await setup();
  const client = await f.client();
  const { classId, offeringId } = f.fixture;
  const classBefore = await f.t.run(ctx => ctx.db.get(classId));
  const offeringBefore = await f.t.run(ctx => ctx.db.get(offeringId));
  const args = await client.prepare([{ ...f.assignment, kind: "upsert_staff_subject_assignment" },
    { kind: "assign_class_form_teacher", classId, teacherId: f.teacherId }]);
  expect(await client.submit(args)).toMatchObject(toolResult({ status: "pending_approval", appliedAutomatically: false }));
  expect(await client.submit(args)).toMatchObject(toolResult({ status: "pending_approval", replayed: true }));
  expect(await client.submit({ ...args, title: "A different request" })).toMatchObject(denied);
  expect(await f.t.run(ctx => ctx.db.get(offeringId))).toEqual(offeringBefore);
  expect(await f.readSets()).toHaveLength(1);
  const target = await f.getTarget();
  expect(await f.reviewer.query(adminApi.previewApproveChangeSet, target)).toMatchObject({ canApprove: true, stale: false });
  const approve = { ...target, idempotencyKey: "approve" };
  expect(await f.reviewer.mutation(adminApi.approveChangeSet, approve)).toMatchObject({ ok: true, replayed: false });
  expect(await f.reviewer.mutation(adminApi.approveChangeSet, approve)).toMatchObject({ ok: true, replayed: true });
  expect(await f.t.run(ctx => ctx.db.get(offeringId))).toMatchObject({ teacherId: f.teacherId });
  expect(await f.t.run(ctx => ctx.db.get(classId))).toMatchObject({ formTeacherId: f.teacherId });
  expect(await f.reviewer.query(adminApi.previewUndoChangeSet, target)).toEqual({ canUndo: true, undoBlockedReason: null });
  const undo = { ...target, idempotencyKey: "undo" };
  expect(await f.reviewer.mutation(adminApi.undoChangeSet, undo)).toMatchObject({ ok: true, replayed: false });
  expect(await f.reviewer.mutation(adminApi.undoChangeSet, undo)).toMatchObject({ ok: true, replayed: true });
  expect(await f.t.run(ctx => ctx.db.get(offeringId))).toEqual(offeringBefore);
  expect(await f.t.run(ctx => ctx.db.get(classId))).toEqual(classBefore);
  expect(await f.t.run(ctx => ctx.db.query("teacherAssignments").take(2))).toEqual([]);
  expect(await f.t.run(ctx => ctx.db.query("classSessionFormTeachers").take(2))).toEqual([]);
  const activity = await f.reviewer.query(adminApi.listAgentAuditEvents, { schoolId: f.schoolId, ...page });
  expect(activity.page.map(row => row.action).filter(action => action.startsWith("agent_mcp.change_set.")))
    .toEqual(["agent_mcp.change_set.undo", "agent_mcp.change_set.approve"]);
  expect(JSON.stringify(activity)).not.toMatch(/Synthetic Pupil|melo_mcp_|example\.test/);
});

test("recorded zeroes require a score decision; keep and skip never modify score rows", async () => {
  const f = await setup({ auto: true, scored: true });
  const client = await f.client();
  const { offeringId, scoreId, classId } = f.fixture;
  if (!scoreId) throw new Error("Test score missing");
  const before = await f.t.run(ctx => ctx.db.get(scoreId));
  expect(await client.preview([f.deactivate])).toMatchObject(toolResult({ scoreImpactWarnings: [{ affectedStudentCount: 1, complete: true }],
    blockingConflicts: [expect.objectContaining({ operationIndex: 0 })] }));
  expect(await client.submit(await client.prepare([f.deactivate]))).toMatchObject(toolError("conflict"));
  const keep = await client.prepare([{ ...f.deactivate, scoreHandling: "keep_scores" }]);
  expect(await client.submit(keep)).toMatchObject(toolResult({ status: "applied", appliedAutomatically: true }));
  expect(await f.t.run(ctx => ctx.db.get(offeringId))).toMatchObject({ inactive: true });
  expect(await client.call("list_subjects", { classId })).toMatchObject(toolResult({ subjects: [{ subjectId: f.fixture.destination }] }));
  expect(await client.call("list_subjects", { classId, includeInactive: true })).toMatchObject(toolResult({ subjects: expect.arrayContaining([
    expect.objectContaining({ subjectId: f.fixture.subjectId, classLinks: [expect.objectContaining({ active: false })] }),
  ]) }));
  expect(await f.t.run(ctx => ctx.db.get(scoreId))).toEqual(before);
  expect(await f.reviewer.mutation(adminApi.undoChangeSet, { ...await f.getTarget(), idempotencyKey: "undo" })).toMatchObject({ ok: true });
  const skip = await client.prepare([{ ...f.deactivate, scoreHandling: "skip" }], "skip");
  expect(await client.submit(skip)).toMatchObject(toolResult({ status: "pending_approval", impactSummary: { skippedOperationCount: 1 } }));
  expect(await f.t.run(ctx => ctx.db.get(offeringId))).not.toHaveProperty("inactive");
});

test("moving draft scores is manual-only; collisions block and a later score edit blocks Undo", async () => {
  const f = await setup({ auto: true, scored: true });
  const client = await f.client();
  const { scoreId, destination, score } = f.fixture;
  if (!scoreId) throw new Error("Test score missing");
  const move = { ...f.deactivate, scoreHandling: "move_scores", targetSubjectId: destination } as const;
  const collision = await f.t.run(ctx => ctx.db.insert("assessmentRecords", { ...score, subjectId: destination }));
  expect(await client.preview([move])).toMatchObject(toolResult({ eligibleForAutoApply: false, alwaysRequiresApproval: true,
    blockingConflicts: [expect.objectContaining({ message: expect.stringMatching(/destination subject already/) })] }));
  await f.t.run(ctx => ctx.db.delete(collision));
  expect(await client.submit(await client.prepare([move]))).toMatchObject(toolResult({ status: "pending_approval", reversible: true }));
  const target = await f.getTarget();
  expect(await f.reviewer.mutation(adminApi.approveChangeSet, { ...target, idempotencyKey: "approve" })).toMatchObject({ ok: true });
  expect(await f.t.run(ctx => ctx.db.get(scoreId))).toMatchObject({ subjectId: destination, examRawScore: 0, examScoreEntered: true });
  expect(await f.reviewer.query(adminApi.previewUndoChangeSet, target)).toMatchObject({ canUndo: true });
  await f.t.run(ctx => ctx.db.patch(scoreId, { ca1: 8, total: 8 }));
  expect(await f.reviewer.mutation(adminApi.undoChangeSet, { ...target, idempotencyKey: "undo" }))
    .toMatchObject({ ok: false, undoBlockedReason: expect.stringMatching(/newer work/) });
  expect(await f.t.run(ctx => ctx.db.get(scoreId))).toMatchObject({ subjectId: destination, total: 8 });
});

test("auto-apply blocks Undo after a newer assignment edit", async () => {
  const f = await setup({ auto: true });
  const client = await f.client();
  expect(await client.preview([f.assignment])).toMatchObject(toolResult({ eligibleForAutoApply: true }));
  expect(await client.submit(await client.prepare([f.assignment]))).toMatchObject(toolResult({ status: "applied", appliedAutomatically: true }));
  await f.t.run(ctx => ctx.db.patch(f.fixture.offeringId, { teacherId: undefined, updatedAt: 10 }));
  const target = await f.getTarget();
  const inbox = await f.reviewer.query(adminApi.listChangeSets, { schoolId: f.schoolId, ...page });
  expect(inbox.page).toMatchObject([expect.objectContaining({ changeSetId: target.changeSetId, status: "applied", hasRollbackSnapshot: true })]);
  expect(await f.reviewer.query(adminApi.previewUndoChangeSet, target)).toMatchObject({ canUndo: false, undoBlockedReason: expect.stringMatching(/newer work/) });
  expect(await f.reviewer.query(adminApi.getChangeSetDetail, target)).toMatchObject({ canUndo: false, undoBlockedReason: expect.stringMatching(/newer work/) });
  expect(await f.reviewer.mutation(adminApi.undoChangeSet, { ...target, idempotencyKey: "undo" })).toMatchObject({ ok: false });
});

test("form-teacher change sets ignore unrelated class score edits", async () => {
  const f = await setup();
  const client = await f.client(["academics"]);
  const op = { kind: "assign_class_form_teacher", classId: f.fixture.classId, teacherId: f.teacherId } as const;
  expect(await client.submit(await client.prepare([op], "form-only"))).toMatchObject(toolResult({ status: "pending_approval" }));
  await f.t.run(ctx => ctx.db.insert("assessmentRecords", f.fixture.score));
  const target = await f.getTarget("form-only");
  expect(await f.reviewer.query(adminApi.getChangeSetDetail, target)).toMatchObject({ stale: false, canApprove: true });
  expect(await f.reviewer.mutation(adminApi.approveChangeSet, { ...target, idempotencyKey: "approve-form" })).toMatchObject({ ok: true });
});

test("Finance approval creates a version-bound request and never posts or reveals its amounts through MCP", async () => {
  const f = await setup({ auto: true });
  const client = await f.client();
  const invoiceId = f.fixture.invoiceId;
  const invoiceBefore = await f.t.run(ctx => ctx.db.get(invoiceId));
  const op = { kind: "propose_invoice_reduction", invoiceId, amountMinor: 1234, reason: "Synthetic reduction" } as const;
  expect(await client.preview([op])).toMatchObject(toolResult({ eligibleForAutoApply: false, reversible: false, alwaysRequiresApproval: true }));
  expect(await client.submit(await client.prepare([op], "change", "NGN 12.34 discount"))).toMatchObject(toolResult({ status: "pending_approval" }));
  const target = await f.getTarget();
  const noFinance = await f.client(["academics"], "restricted");
  expect(await noFinance.call("list_change_sets")).toMatchObject(toolResult({ changeSets: [] }));
  expect(await noFinance.call("get_change_set", { changeSetId: target.changeSetId })).toMatchObject(denied);
  const withoutReports = await setup();
  const reportsClient = await withoutReports.client();
  const reportsOp = { ...op, invoiceId: withoutReports.fixture.invoiceId };
  await reportsClient.submit(await reportsClient.prepare([reportsOp], "change", "NGN 12.34 discount"));
  await withoutReports.t.run(ctx => ctx.db.insert("membershipDirectRestrictions", { membershipId: withoutReports.operator.member.membershipId,
    capability: "finance.reports.view", restrictedAt: 1 }));
  const redacted = await reportsClient.call("list_change_sets");
  expect(redacted).toMatchObject(toolResult({ changeSets: [expect.objectContaining({ title: "Invoice reduction request" })] }));
  expect(JSON.stringify(redacted)).not.toMatch(/NGN|12\.34|amountMinor/);
  const finance = api.functions.billingApprovals;
  const makerOnly = await f.person("maker-only", f.schoolId, ["finance.waivers.request"]);
  await expect(makerOnly.auth.mutation(adminApi.approveChangeSet, { ...target, idempotencyKey: "denied" })).rejects.toThrow(/not found/);
  const noReportApprover = await f.person("no-report-approver", f.schoolId, ["finance.waivers.request", "finance.waivers.approve"]);
  const redactedDetail = await noReportApprover.auth.query(adminApi.getChangeSetDetail, target);
  expect(redactedDetail).toMatchObject({ title: "Invoice reduction request", operations: [{ kind: "propose_invoice_reduction" }] });
  expect(JSON.stringify(redactedDetail)).not.toMatch(/NGN|12\.34|1234|Synthetic reduction|amountMinor|invoiceId/);
  const result = await f.reviewer.mutation(adminApi.approveChangeSet, { ...target, idempotencyKey: "approve" });
  expect(result).toMatchObject({ ok: true, linkedApprovalRequestId: expect.any(String) });
  if (!result.ok || !result.linkedApprovalRequestId) throw new Error("Finance handoff missing");
  const approvalRequestId = result.linkedApprovalRequestId;
  expect(await f.t.run(ctx => ctx.db.get(approvalRequestId))).toMatchObject({ schoolId: f.schoolId, kind: "discount",
    targets: [{ invoiceId, amountMinor: 1234, version: expect.any(String) }], reduction: { reviewedVersion: expect.any(String) } });
  expect(await f.t.run(ctx => ctx.db.get(invoiceId))).toEqual(invoiceBefore);
  expect(await f.t.run(ctx => ctx.db.query("ledgerEntries").take(1))).toEqual([]);
  expect(await f.reviewer.query(finance.previewReliefDecision, { schoolId: f.schoolId, approvalRequestId })).toMatchObject({ canApprove: false });
  expect(await f.reviewer.query(adminApi.previewUndoChangeSet, target)).toMatchObject({ canUndo: false });
});

test("live capability removals and proprietor demotion deny submission, even with a valid preview", async () => {
  const f = await setup();
  const client = await f.client();
  const args = await client.prepare([f.assignment]);
  await f.t.run(ctx => ctx.db.insert("membershipDirectRestrictions", { membershipId: f.operator.member.membershipId,
    capability: "staff.assignments.manage", restrictedAt: 1 }));
  expect(await client.submit(args)).toMatchObject(denied);
  expect(await f.readSets()).toEqual([]);
  const owner = await setup({ auto: true });
  const ownerClient = await owner.client();
  const ownerArgs = await ownerClient.prepare([owner.assignment]);
  const role = owner.ownerAssignment;
  if (!role) throw new Error("Missing proprietor role");
  await owner.t.run(ctx => ctx.db.delete(role));
  expect((await ownerClient.request("submit_change_set", ownerArgs)).status).toBe(401);
  expect(await owner.readSets()).toEqual([]);
});

test("stale submission and approval never change records; rejection is idempotent and tenant scoped", async () => {
  const f = await setup();
  const client = await f.client();
  const args = await client.prepare([f.assignment]);
  await f.t.run(ctx => ctx.db.patch(f.fixture.offeringId, { updatedAt: 10 }));
  expect(await client.submit(args)).toMatchObject(toolError("stale_preview"));
  expect(await client.submit(await client.prepare([f.assignment]))).toMatchObject(toolResult({ status: "pending_approval" }));
  await f.t.run(ctx => ctx.db.patch(f.fixture.offeringId, { updatedAt: 11 }));
  const target = await f.getTarget();
  expect(await f.reviewer.query(adminApi.getChangeSetDetail, target)).toMatchObject({ stale: true, canApprove: false });
  expect(await f.reviewer.mutation(adminApi.approveChangeSet, { ...target, idempotencyKey: "approve" })).toMatchObject({ ok: false, code: "stale_preview" });
  const other = await f.person("other-reviewer", f.otherSchoolId);
  await expect(other.auth.query(adminApi.getChangeSetDetail, { ...target, schoolId: f.otherSchoolId })).rejects.toThrow(/not found/);
  expect(await f.reviewer.query(adminApi.previewRejectChangeSet, target)).toEqual({ canReject: true });
  const reject = { ...target, idempotencyKey: "reject", reason: "Review again" };
  expect(await f.reviewer.mutation(adminApi.rejectChangeSet, reject)).toEqual({ replayed: false });
  expect(await f.reviewer.mutation(adminApi.rejectChangeSet, reject)).toEqual({ replayed: true });
  expect(await client.call("get_change_set", { changeSetId: target.changeSetId })).toMatchObject(toolResult({ status: "rejected" }));
  expect(await f.t.run(ctx => ctx.db.get(f.fixture.offeringId))).not.toHaveProperty("teacherId");
});

test("a bounded scan cannot clear a change if too many academic terms exist", async () => {
  const f = await setup({ auto: true });
  const client = await f.client();
  await f.t.run(async ctx => {
    for (let i = 0; i < 40; i++) await ctx.db.insert("academicTerms", { schoolId: f.schoolId, sessionId: f.fixture.sessionId,
      name: `Historical term ${i}`, startDate: 1, endDate: 10, isActive: false, ...time });
  });
  const op = { ...f.deactivate, scoreHandling: "keep_scores" } as const;
  expect(await client.preview([op])).toMatchObject(toolResult({ eligibleForAutoApply: false,
    scoreImpactWarnings: [{ complete: false }], blockingConflicts: [expect.any(Object)] }));
  expect(await client.submit(await client.prepare([op]))).toMatchObject(toolError("conflict"));
});
