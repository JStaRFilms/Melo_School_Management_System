import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";
import { ensureFactoryRoleTemplate, FACTORY_ROLE_DEFINITIONS, normalizeCapability } from "../../academic/rbac";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const platform = api.functions.platform.schoolGovernance;
const rbac = api.functions.academic.rbac;
const primaryRoleNames = ["principal", "exam_officer", "bursar"].map(code => FACTORY_ROLE_DEFINITIONS[code].name);
const reserved = (capability: string) => ["finance.bank_details.manage", "settings.domains.manage", "assets.group_share.manage"].includes(capability) ||
  capability.startsWith("audit.group.") || capability.startsWith("system.");
const identity = (subject: string) => ({ subject, tokenIdentifier: `https://auth.melo.test|${subject}`, issuer: "https://auth.melo.test" });

async function fixture(status: "pending" | "active" = "active") {
  const t = convexTest(schema, modules);
  const now = 1;
  const dates = { createdAt: now, updatedAt: now };
  const { schoolId, operatorId } = await t.run(async ctx => ({
    schoolId: await ctx.db.insert("schools", { name: "School", slug: "school-governance", status, ...dates }),
    operatorId: await ctx.db.insert("platformAdmins", {
      authId: "operator", authTokenIdentifier: identity("operator").tokenIdentifier,
      email: "operator@example.test", name: "Platform operator", isActive: true, ...dates,
    }),
  }));
  async function addStaff(name: string, role: "admin" | "teacher" | "staff" = "admin") {
    const authTokenIdentifier = identity(name).tokenIdentifier;
    return t.run(async ctx => {
      const contact = { name, email: `${name}@school.test`, authTokenIdentifier };
      const personId = await ctx.db.insert("persons", { ...contact, ...dates, status: "active" });
      const userId = await ctx.db.insert("users", { ...contact, ...dates, schoolId, personId, role, authId: name });
      const membershipId = await ctx.db.insert("branchMemberships", {
        schoolId, personId, legacyUserId: userId, status: "active", isDefaultBranch: true, joinedAt: now, updatedAt: now,
      });
      return { userId, personId, membershipId };
    });
  }
  return { t, schoolId, operatorId, operator: t.withIdentity(identity("operator")), addStaff, dates };
}

describe("standalone school governance", () => {
  it.each([undefined, "primary_admin", "proprietor"] as const)("provisions managed access with starting authority %s", async startingAuthority => {
    const { t, schoolId, operator } = await fixture("pending");
    const adminIdentity = identity("new-admin");
    const displayTitle = startingAuthority === "proprietor" ? ` ${"x".repeat(101)} ` : "  Head of IT  ";
    await t.mutation(internal.functions.platform.index.assignSchoolAdminInternal, {
      schoolId, adminName: "New Admin", adminEmail: "admin@school.test", authId: adminIdentity.subject,
      authTokenIdentifier: adminIdentity.tokenIdentifier, actorEmail: "operator@example.test", startingAuthority, displayTitle,
    });
    const admin = t.withIdentity(adminIdentity);
    const workspace = await admin.query(rbac.getPermissionWorkspace, { schoolId });
    const [member] = workspace.members;
    const proprietor = startingAuthority === "proprietor";
    const expectedTitle = proprietor ? "x".repeat(100) : "Head of IT";
    expect(member).toMatchObject({ isProprietor: proprietor, legacyBaseline: false, displayTitle: expectedTitle });
    expect((await operator.query(platform.getSchoolGovernanceStaff, { schoolId, cursor: null }))?.staff)
      .toEqual([expect.objectContaining({
        email: "admin@school.test", administrator: true, currentAuthority: startingAuthority ?? "primary_admin", displayTitle: expectedTitle,
      })]);
    expect([...member.roleNames].sort()).toEqual(proprietor ? [FACTORY_ROLE_DEFINITIONS.proprietor.name] : [...primaryRoleNames].sort());
    const config = await admin.query(rbac.getMemberPermissionConfiguration, { schoolId, membershipId: member.membershipId });
    expect(config.effective).toContain("staff.permissions.manage");
    if (!proprietor) {
      const operationalRoles = Object.entries(FACTORY_ROLE_DEFINITIONS).filter(([code]) => code !== "proprietor");
      expect(config.grants).toEqual(["staff.permissions.manage"]);
      expect(config.ceiling).toEqual(expect.arrayContaining(operationalRoles.flatMap(([, role]) => role.capabilities.map(normalizeCapability))));
      expect(config.ceiling).not.toContain("staff.permissions.manage");
      expect(config.ceiling.some(reserved)).toBe(false);
      expect(config.effective.some(reserved)).toBe(false);
    }
  });

  it("reviews, audits and replays upgrades and transfers without restoring the former owner's legacy access", async () => {
    const { t, schoolId, operatorId, operator, addStaff } = await fixture();
    const itAdmin = await addStaff("it-admin");
    const departing = await addStaff("first-owner");
    const successor = await addStaff("next-owner");
    const teacher = await addStaff("teacher", "teacher");
    await expect(t.withIdentity(identity("it-admin")).query(platform.getSchoolGovernanceStaff, { schoolId, cursor: null })).rejects.toThrow(/Unauthorized|Platform admin/);
    const roster = async () => (await operator.query(platform.getSchoolGovernanceStaff, { schoolId, cursor: null }))?.staff;
    await t.run(ctx => ctx.db.patch(teacher.membershipId, { displayTitle: "Teacher" }));
    expect(await roster()).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: itAdmin.userId, administrator: true, currentAuthority: null, displayTitle: null }),
      expect.objectContaining({ _id: teacher.userId, administrator: false, currentAuthority: null, displayTitle: null }),
    ]));
    async function reviewed(userId: Id<"users">, startingAuthority: "primary_admin" | "proprietor") {
      const selection = { schoolId, userId, startingAuthority, ...(startingAuthority === "primary_admin" ? { displayTitle: "Head of IT" } : {}) };
      const plan = await operator.query(platform.previewStandaloneSchoolGovernanceRole, selection);
      return { ...selection, review: plan.review, reason: "Verified school request", confirmation: "CONFIRM" as const, idempotencyKey: `review-${userId}` };
    }
    // A pre-existing assignment need not carry a stored key when its template still exists.
    await t.run(async ctx => {
      const principal = await ensureFactoryRoleTemplate(ctx, "principal");
      await ctx.db.insert("membershipRoleAssignments", {
        membershipId: itAdmin.membershipId, roleTemplateId: principal._id, assignedAt: 1,
      });
    });
    const upgrade = await reviewed(itAdmin.userId, "primary_admin");
    const result = await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, upgrade);
    expect(await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, upgrade)).toEqual(result);
    await expect(operator.mutation(platform.assignStandaloneSchoolGovernanceRole, { ...upgrade, reason: "Changed request details" })).rejects.toThrow("already been used");
    const initialOwnership = await reviewed(departing.userId, "proprietor");
    const stale = await reviewed(successor.userId, "proprietor");
    await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, initialOwnership);
    expect(await roster()).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: itAdmin.userId, currentAuthority: "primary_admin", displayTitle: "Head of IT" }),
      expect.objectContaining({ _id: departing.userId, currentAuthority: "proprietor", displayTitle: "Proprietor" }),
      expect.objectContaining({ _id: successor.userId, currentAuthority: null, displayTitle: null }),
    ]));
    await expect(operator.mutation(platform.assignStandaloneSchoolGovernanceRole, stale)).rejects.toThrow("access changed");
    const transfer = await reviewed(successor.userId, "proprietor");
    const audit = await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, transfer);
    expect(await roster()).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: departing.userId, currentAuthority: null, displayTitle: null }),
      expect.objectContaining({ _id: successor.userId, currentAuthority: "proprietor", displayTitle: "Proprietor" }),
    ]));
    const workspace = await t.withIdentity(identity("next-owner")).query(rbac.getPermissionWorkspace, { schoolId });
    expect(workspace.members.filter(member => member.isProprietor).map(member => member.membershipId)).toEqual([successor.membershipId]);
    expect(workspace.members.find(member => member.membershipId === itAdmin.membershipId)).toMatchObject({
      displayTitle: "Head of IT", legacyBaseline: false, roleNames: expect.arrayContaining(primaryRoleNames),
    });
    const primary = t.withIdentity(identity("it-admin"));
    await expect(primary.mutation(rbac.saveMemberPermissions, {
      schoolId, targetMembershipId: successor.membershipId, expectedRevision: 1, displayTitle: "Changed title",
      roleTemplateIds: [], grants: [], restrictions: [], reason: "Change owner access",
    })).rejects.toThrow("cannot alter direct grants of the School Proprietor");
    await expect(primary.query(platform.previewStandaloneSchoolGovernanceRole, { schoolId, userId: itAdmin.userId, startingAuthority: "proprietor" }))
      .rejects.toThrow(/Unauthorized|Platform admin/);
    const old = await t.withIdentity(identity("next-owner")).query(rbac.getMemberPermissionConfiguration, { schoolId, membershipId: departing.membershipId });
    expect(old).toMatchObject({ effective: [], legacyBaseline: false });
    const events = await t.run(ctx => ctx.db.query("auditEvents").collect());
    expect(events.filter(event => event.action === "standalone_school_governance_assigned")).toHaveLength(3);
    expect(events.find(event => event._id === audit.auditEventId)).toMatchObject({
      actorPlatformAdminId: operatorId, actorKind: "platform_admin", correlationId: transfer.idempotencyKey,
      beforeSummary: expect.stringContaining(departing.membershipId), safeSummary: expect.stringContaining(transfer.reason),
    });
    await t.run(ctx => ctx.db.insert("membershipDirectRestrictions", {
      membershipId: itAdmin.membershipId, capability: "staff.permissions.manage", restrictedAt: 1,
    }));
    expect(await roster()).toContainEqual(expect.objectContaining({
      _id: itAdmin.userId, currentAuthority: null, displayTitle: "Head of IT",
    }));
  });

  it("lets a promoted Primary Admin certify a report and issue a bill without bank or domain access", async () => {
    const { t, operator, schoolId, addStaff, dates } = await fixture();
    const { userId } = await addStaff("primary");
    const selection = { schoolId, userId, startingAuthority: "primary_admin" as const };
    const { review } = await operator.query(platform.previewStandaloneSchoolGovernanceRole, selection);
    await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, {
      ...selection, review, confirmation: "CONFIRM", reason: "Verified school request", idempotencyKey: "primary-admin-operational",
    });
    const primary = t.withIdentity(identity("primary"));
    const scope = await t.run(async ctx => {
      await ctx.db.patch("schools", schoolId, { features: ALL_SCHOOL_MODULE_FEATURES });
      const classId = await ctx.db.insert("classes", { schoolId, name: "JSS 1", level: "Junior", ...dates });
      const datesInTerm = { startDate: 1, endDate: Date.now() + 100_000, isActive: true, ...dates };
      const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026/27", ...datesInTerm });
      const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First Term", ...datesInTerm });
      const studentUserId = await ctx.db.insert("users", { schoolId, authId: "student", name: "Student", email: "student@school.test", role: "student", ...dates });
      const studentId = await ctx.db.insert("students", { schoolId, classId, userId: studentUserId, admissionNumber: "STU-1", ...dates });
      const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Math", code: "MAT", ...dates });
      await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, ...dates });
      await ctx.db.insert("studentSubjectSelections", { schoolId, studentId, classId, sessionId, subjectId, ...dates });
      await ctx.db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 100, gradeLetter: "A", remark: "Pass", isActive: true, version: 1, updatedBy: userId, ...dates });
      await ctx.db.insert("assessmentRecords", { schoolId, studentId, classId, sessionId, termId, subjectId, ca1: 10, ca2: 10, ca3: 10,
        examRawScore: 40, examScaledScore: 40, total: 70, gradeLetter: "A", remark: "Pass", examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70,
        status: "draft", enteredBy: userId, updatedBy: userId, ...dates });
      return { schoolId, classId, sessionId, termId, studentId };
    });
    const { reportCards, bankAccounts, institutionalEmail } = api.functions.academic;
    const report = await primary.query(reportCards.getStudentReportCard, scope);
    await expect(primary.mutation(reportCards.certifyStudentReportCard, {
      ...scope, confirmation: "STU-1", reviewedKey: reportCardReviewKey(report),
    })).resolves.toBeGreaterThan(0);
    await expect(primary.mutation(api.functions.billing.createFeePlan, {
      schoolId, name: "Tuition", lineItems: [{ label: "Tuition", amount: 125 }],
    })).resolves.toMatchObject({ name: "Tuition" });
    await primary.mutation(api.functions.billingClassBills.issueAdHocClassBill, {
      schoolId, classId: scope.classId, sessionId: scope.sessionId, termId: scope.termId, studentIds: [scope.studentId],
      name: "Term charges", dueDate: Date.now() + 100_000, lineItems: [{ label: "Tuition", amountMinor: 12500, category: "tuition" }],
      idempotencyKey: "primary-admin-bill",
    });
    await expect(primary.query(api.functions.billingCollections.getStudentTermFees, {
      schoolId, sessionId: scope.sessionId, termId: scope.termId, studentId: scope.studentId, currency: "NGN",
    })).resolves.toMatchObject({ totals: { expectedMinor: 12500 } });
    await expect(primary.mutation(bankAccounts.addBankAccount, {
      schoolId, bankName: "Test Bank", accountName: "School", accountNumber: "0123456789", currency: "NGN", isDefault: true,
    })).rejects.toThrow("finance.bank_details.manage");
    await expect(primary.mutation(institutionalEmail.saveStudentLoginPolicy, {
      schoolId, domainId: null, expectedVersion: 0, confirmed: true,
    })).rejects.toThrow("settings.domains.manage");
  });

  it("rejects grouped schools on both preview and write", async () => {
    const { t, operator, schoolId, addStaff, dates } = await fixture();
    const admin = await addStaff("branch-admin");
    const standaloneOwner = await addStaff("local-owner");
    const selection = { schoolId, userId: admin.userId, startingAuthority: "proprietor" as const };
    const initial = { ...selection, userId: standaloneOwner.userId };
    const initialPreview = await operator.query(platform.previewStandaloneSchoolGovernanceRole, initial);
    await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, {
      ...initial, review: initialPreview.review, reason: "Verified school request", confirmation: "CONFIRM", idempotencyKey: "standalone-ownership",
    });
    const { review } = await operator.query(platform.previewStandaloneSchoolGovernanceRole, selection);
    await t.run(async ctx => {
      const groupId = await ctx.db.insert("schoolGroups", { name: "Group", slug: "grouped", proprietorPersonId: admin.personId, status: "active", ...dates });
      await ctx.db.insert("schoolGroupBranches", { schoolId, groupId, isHeadquarters: true, linkedAt: 1 });
    });
    await expect(operator.query(platform.previewStandaloneSchoolGovernanceRole, selection)).rejects.toThrow("/groups");
    await expect(operator.mutation(platform.assignStandaloneSchoolGovernanceRole, {
      ...selection, review, reason: "Verified school request", confirmation: "CONFIRM", idempotencyKey: "group-ownership",
    })).rejects.toThrow("/groups");
    const groupOwner = t.withIdentity(identity("branch-admin"));
    const workspace = await groupOwner.query(rbac.getPermissionWorkspace, { schoolId });
    expect(workspace.members.find(member => member.membershipId === standaloneOwner.membershipId)).toMatchObject({ isProprietor: false, roleNames: [] });
    const access = await groupOwner.query(rbac.getMemberPermissionConfiguration, { schoolId, membershipId: standaloneOwner.membershipId });
    expect(access).toMatchObject({ effective: [], roleTemplateIds: [], legacyBaseline: false });
  });
});
