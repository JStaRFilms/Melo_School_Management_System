import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob("../**/*.ts")).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ]),
);
const adminIdentity = {
  subject: "billing-regression-admin",
  tokenIdentifier: "https://auth.school.test|billing-regression-admin",
};

const lineItems = [{ label: "Tuition", amount: 5000, category: "tuition" as const }];
const storedLineItems = [{ id: "tuition", label: "Tuition", amount: 5000, category: "tuition" as const, order: 0, isOptional: false }];

describe("billing registered functions", () => {
  it("allows universal class-default plans while rejecting class-targeted manual extras", async () => {
    const t = convexTest(schema, modules);
    const classId = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", { name: "Billing School", slug: "billing-fee-plans", status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("users", { schoolId, authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin User", email: "admin@billing.test", role: "admin", createdAt: now, updatedAt: now });
      return await ctx.db.insert("classes", { schoolId, name: "Primary 1", gradeName: "Primary 1", level: "Primary", createdAt: now, updatedAt: now });
    });

    const universalPlan = await t.withIdentity(adminIdentity).mutation(api.functions.billing.createFeePlan, {
      name: "Universal Fees",
      billingMode: "class_default",
      lineItems,
    });
    expect(universalPlan).toMatchObject({ billingMode: "class_default", targetClassIds: [] });

    const targetedPlan = await t.withIdentity(adminIdentity).mutation(api.functions.billing.createFeePlan, {
      name: "Primary 1 Fees",
      billingMode: "class_default",
      targetClassIds: [classId],
      lineItems,
    });
    expect(targetedPlan).toMatchObject({ billingMode: "class_default", targetClassIds: [classId] });

    await expect(t.withIdentity(adminIdentity).mutation(api.functions.billing.createFeePlan, {
      name: "Invalid Manual Extra",
      billingMode: "manual_extra",
      targetClassIds: [classId],
      lineItems,
    })).rejects.toThrow(/Manual extra fee plans cannot target classes/);
  });

  it("issues a single fee-plan invoice in the selected branch and blocks duplicate bills even after a class move or cancellation", async () => {
    const t = convexTest(schema, modules);
    const { schoolId, homeId, classId, previousClassId, sessionId, termId, feePlanId, ada, bola } = await t.run(async ctx => {
      const now = Date.now();
      const timestamps = { createdAt: now, updatedAt: now };
      const personId = await ctx.db.insert("persons", { ...timestamps, name: "School Owner", email: "admin@billing.test", authTokenIdentifier: adminIdentity.tokenIdentifier, status: "active" });
      const groupId = await ctx.db.insert("schoolGroups", { ...timestamps, name: "Billing Group", slug: "billing-group", proprietorPersonId: personId, status: "active" });
      async function branch(slug: string, isDefaultBranch: boolean) {
        const schoolId = await ctx.db.insert("schools", { ...timestamps, name: slug, slug, status: "active" });
        const userId = await ctx.db.insert("users", {
          ...timestamps, schoolId, personId, name: "School Owner", email: "admin@billing.test", role: "admin",
          authId: isDefaultBranch ? adminIdentity.subject : `owner-${slug}`,
          authTokenIdentifier: isDefaultBranch ? adminIdentity.tokenIdentifier : undefined,
        });
        await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: userId, isDefaultBranch, status: "active", joinedAt: now, updatedAt: now });
        await ctx.db.insert("schoolGroupBranches", { schoolId, groupId, isHeadquarters: isDefaultBranch, linkedAt: now });
        return { schoolId, userId };
      }
      const home = await branch("billing-home", true);
      const { schoolId, userId } = await branch("billing-second-branch", false);
      const makeClass = (name: string) => ctx.db.insert("classes", { ...timestamps, schoolId, name, gradeName: name, level: "Primary" });
      const classId = await makeClass("Primary 4");
      const previousClassId = await makeClass("Primary 3");
      const period = { ...timestamps, schoolId, startDate: now, endDate: now + 90 * 86_400_000, isActive: true };
      const sessionId = await ctx.db.insert("academicSessions", { ...period, name: "2026/27" });
      const termId = await ctx.db.insert("academicTerms", { ...period, sessionId, name: "First Term" });
      const feePlanId = await ctx.db.insert("feePlans", {
        ...timestamps, schoolId, name: "Tuition", currency: "NGN", lineItems: storedLineItems, isActive: true,
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 }, createdBy: userId, updatedBy: userId,
      });
      async function student(name: string, admissionNumber: string, classId: Id<"classes">, enrollmentStatus: "active" | "withdrawn" = "active") {
        const userId = await ctx.db.insert("users", { ...timestamps, schoolId, authId: `student-${admissionNumber}`, name, email: `${admissionNumber}@example.test`, role: "student" });
        return await ctx.db.insert("students", { ...timestamps, schoolId, classId, userId, admissionNumber, enrollmentStatus });
      }
      await ctx.db.insert("schoolBillingSettings", { ...timestamps, schoolId, invoicePrefix: "BRANCH", defaultCurrency: "NGN",
        defaultDueDays: 30, preferredProvider: "paystack", allowManualPayments: true, allowOnlinePayments: false, updatedBy: userId });
      const ada = await student("Ada Cole", "A-1", previousClassId);
      const bola = await student("Bola Bello", "A-2", classId);
      await student("Chidi Eze", "A-3", classId, "withdrawn");
      return { schoolId, homeId: home.schoolId, classId, previousClassId, sessionId, termId, feePlanId, ada, bola };
    });
    const billing = api.functions.billing;
    const owner = t.withIdentity(adminIdentity);
    const scope = { schoolId, classId, sessionId, termId, feePlanId };
    await expect(t.query(billing.listFeePlanSingleStudentCandidates, scope)).rejects.toThrow(/Unauthorized/);
    await expect(owner.query(billing.listFeePlanSingleStudentCandidates, { ...scope, schoolId: homeId })).rejects.toThrow(/Fee plan not found/);
    await expect(owner.mutation(billing.createInvoiceFromFeePlan, { ...scope, schoolId: homeId, studentId: bola })).rejects.toThrow(/Fee plan not found/);
    expect(await owner.query(billing.listFeePlanSingleStudentCandidates, scope)).toEqual([
      { studentId: bola, name: "Bola Bello", admissionNumber: "A-2", alreadyBilled: false },
    ]);

    const invoice = await owner.mutation(billing.createInvoiceFromFeePlan, { ...scope, classId: previousClassId, studentId: ada });
    expect(invoice).toMatchObject({ schoolId, studentId: ada, classId: previousClassId, status: "issued", dueDate: invoice.issuedAt + 14 * 86_400_000 });
    await t.run(ctx => ctx.db.patch(ada, { classId }));
    expect(await owner.query(billing.listFeePlanSingleStudentCandidates, scope)).toEqual(expect.arrayContaining([
      { studentId: ada, name: "Ada Cole", admissionNumber: "A-1", alreadyBilled: true, invoiceNumber: invoice.invoiceNumber, invoiceCancelled: false },
      { studentId: bola, name: "Bola Bello", admissionNumber: "A-2", alreadyBilled: false },
    ]));
    await expect(owner.mutation(billing.createInvoiceFromFeePlan, { ...scope, studentId: ada })).rejects.toThrow(/already exists/);
    await t.run(ctx => ctx.db.patch(invoice._id, { status: "cancelled" }));
    expect(await owner.query(billing.listFeePlanSingleStudentCandidates, scope)).toContainEqual(
      expect.objectContaining({ studentId: ada, alreadyBilled: true, invoiceNumber: invoice.invoiceNumber, invoiceCancelled: true }),
    );
    await expect(owner.mutation(billing.createInvoiceFromFeePlan, { ...scope, studentId: ada })).rejects.toThrow(/was cancelled/);
    expect(await owner.mutation(billing.applyFeePlanToClassStudents, scope)).toMatchObject({ createdCount: 1, skippedCount: 1 });
    expect(await owner.query(billing.listFeePlanSingleStudentCandidates, scope)).toContainEqual(
      expect.objectContaining({ studentId: bola, alreadyBilled: true, invoiceNumber: expect.any(String) }),
    );
  });

  it("creates a fee plan and tombstones its exact private draft in one transaction", async () => {
    const t = convexTest(schema, modules);
    const schoolId = await t.run(async (ctx) => {
      const now = Date.now();
      const id = await ctx.db.insert("schools", { name: "Draft Billing School", slug: "draft-billing-school", status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("users", { schoolId: id, authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin User", email: "admin@billing.test", role: "admin", isSchoolAdmin: true, createdAt: now, updatedAt: now });
      return id;
    });
    const actor = t.withIdentity(adminIdentity);
    const scope = { schoolId, formKey: "fee_plan_builder" };
    const instance = await actor.mutation(api.functions.academic.drafts.beginFormDraft, { ...scope, schemaVersion: 1 });
    const payload = { bankAccountId: "", name: "Recovered fees", description: "", currency: "NGN", billingMode: "class_default" as const, targetClassIds: [], installmentEnabled: false, installmentCount: "2", intervalDays: "30", firstDueDays: "14", lineItems: [{ label: "Tuition", amount: "5000", category: "tuition" as const, isOptional: false }] };
    const saved = await actor.mutation(api.functions.academic.drafts.saveFormDraft, { schoolId, draftId: instance.draftId, expectedRevision: 0, schemaVersion: 1, payload });
    const plan = await actor.mutation(api.functions.billing.createFeePlan, { name: payload.name, lineItems, draftId: instance.draftId, expectedDraftRevision: saved.revision });
    expect(plan.name).toBe("Recovered fees");
    expect(await actor.query(api.functions.academic.drafts.getFormDraft, scope)).toBeNull();
    expect(await t.run(ctx => ctx.db.get(instance.draftId))).toMatchObject({ status: "committed", payload: {} });
    await expect(actor.mutation(api.functions.academic.drafts.saveFormDraft, { schoolId, draftId: instance.draftId, expectedRevision: saved.revision, schemaVersion: 1, payload })).rejects.toThrow(/already/);

    const stale = await actor.mutation(api.functions.academic.drafts.beginFormDraft, { ...scope, schemaVersion: 1 });
    await actor.mutation(api.functions.academic.drafts.saveFormDraft, { schoolId, draftId: stale.draftId, expectedRevision: 0, schemaVersion: 1, payload: { ...payload, name: "Must roll back" } });
    await expect(actor.mutation(api.functions.billing.createFeePlan, { name: "Must roll back", lineItems, draftId: stale.draftId, expectedDraftRevision: 0 })).rejects.toThrow(/Conflict/);
    const rolledBackPlans = await t.run(ctx => ctx.db.query("feePlans").withIndex("by_school", q => q.eq("schoolId", schoolId)).collect());
    expect(rolledBackPlans.map(row => row.name)).not.toContain("Must roll back");
    expect(await actor.query(api.functions.academic.drafts.getFormDraft, scope)).toMatchObject({ draftId: stale.draftId, revision: 1 });
  });

  it("snapshots overdue fee-plan issuance and rejects inline waivers", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", {
        name: "Snapshot Billing School",
        slug: "snapshot-billing-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Billing Admin",
        email: "admin@snapshot-billing.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const personId = await ctx.db.insert("persons", { name: "Billing Owner", email: "admin@snapshot-billing.test", authTokenIdentifier: adminIdentity.tokenIdentifier, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.patch(adminId, { personId });
      await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: adminId, isDefaultBranch: true, status: "active", joinedAt: now, updatedAt: now });
      const groupId = await ctx.db.insert("schoolGroups", { name: "Synthetic group", slug: "synthetic-billing-group", proprietorPersonId: personId, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolGroupBranches", { schoolId, groupId, isHeadquarters: true, linkedAt: now });
      const classId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 1",
        gradeName: "Primary 1",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const sessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: now,
        endDate: now + 365 * 24 * 60 * 60 * 1000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const termId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId,
        name: "First Term",
        startDate: now,
        endDate: now + 90 * 24 * 60 * 60 * 1000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const studentIds = [];
      for (const [index, name] of ["Ada", "Bola"].entries()) {
        const userId = await ctx.db.insert("users", {
          schoolId,
          authId: `snapshot-student-${index}`,
          authTokenIdentifier: `https://auth.school.test|snapshot-student-${index}`,
          name,
          email: `${name.toLowerCase()}@snapshot-billing.test`,
          role: "student",
          createdAt: now,
          updatedAt: now,
        });
        studentIds.push(
          await ctx.db.insert("students", {
            schoolId,
            classId,
            userId,
            admissionNumber: `SNAP-${index + 1}`,
            enrollmentStatus: "active",
            createdAt: now,
            updatedAt: now,
          })
        );
      }
      const optionalItem = { id: "cardigan", label: "Cardigan", amount: 1250, category: "other" as const, order: 1, isOptional: true };
      const directFeePlanId = await ctx.db.insert("feePlans", {
        schoolId,
        name: "Direct Tuition",
        currency: "NGN",
        billingMode: "class_default",
        targetClassIds: [],
        lineItems: [...storedLineItems, optionalItem, { ...optionalItem, id: "bus", label: "Bus", order: 2, isSelected: true }],
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });
      const bulkFeePlanId = await ctx.db.insert("feePlans", {
        schoolId,
        name: "Bulk Activity Fee",
        allowPartialPayments: true,
        firstPaymentMinMinor: 180_000,
        currency: "NGN",
        billingMode: "class_default",
        targetClassIds: [],
        lineItems: [...storedLineItems, optionalItem],
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });
      const waivedFeePlanId = await ctx.db.insert("feePlans", {
        schoolId,
        name: "Waived Tuition",
        currency: "NGN",
        billingMode: "class_default",
        targetClassIds: [],
        lineItems: storedLineItems,
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });
      const firstBankId = await ctx.db.insert("schoolBankAccounts", {
        schoolId,
        bankName: "First Bank",
        accountNumber: "0123456789",
        accountName: "Snapshot School",
        currency: "NGN",
        isDefault: true,
        status: "active",
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });
      const secondBankId = await ctx.db.insert("schoolBankAccounts", {
        schoolId,
        bankName: "GTBank",
        accountNumber: "9876543210",
        accountName: "Snapshot School New",
        currency: "NGN",
        isDefault: false,
        status: "active",
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });

      return {
        schoolId,
        adminId,
        classId,
        sessionId,
        termId,
        studentIds,
        directFeePlanId,
        bulkFeePlanId,
        waivedFeePlanId,
        firstBankId,
        secondBankId,
      };
    });

    const directInvoice = await t.withIdentity(adminIdentity).mutation(
      api.functions.billing.createInvoiceFromFeePlan,
      {
        feePlanId: ids.directFeePlanId,
        studentId: ids.studentIds[0],
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        dueDate: Date.now() - 1,
      }
    );
    expect(directInvoice).toMatchObject({ status: "overdue", subtotal: 6250, totalAmount: 6250, balanceDue: 6250,
      lineItems: [expect.objectContaining({ id: "tuition" }), expect.objectContaining({ id: "cardigan", isSelected: false }),
        expect.objectContaining({ id: "bus", isSelected: true })], installmentSchedule: [expect.objectContaining({ amount: 6250 })],
    });
    const issuedDirectInvoice = await t.run((ctx) =>
      ctx.db.get("studentInvoices", directInvoice._id)
    );
    expect(issuedDirectInvoice?.paymentInstructionsSnapshot).toMatchObject({
      bankAccountId: ids.firstBankId,
      bankName: "First Bank",
      accountNumber: "0123456789",
    });

    const draftInvoiceId = await t.run((ctx) =>
      ctx.db.insert("studentInvoices", {
        schoolId: ids.schoolId,
        feePlanId: ids.directFeePlanId,
        studentId: ids.studentIds[0],
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        invoiceNumber: "DRAFT-SNAPSHOT-MISUSE",
        feePlanNameSnapshot: "Direct Tuition",
        currency: "NGN",
        lineItems: storedLineItems,
        installmentSchedule: [],
        subtotal: 5000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 5000,
        amountPaid: 0,
        balanceDue: 5000,
        status: "draft",
        dueDate: Date.now() + 24 * 60 * 60 * 1000,
        issuedAt: Date.now(),
        issuedBy: ids.adminId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    );
    await expect(
      t.mutation(internal.functions.academic.bankAccounts.snapshotInvoicePaymentInstructions, {
        invoiceId: draftInvoiceId,
      })
    ).rejects.toThrow(/payable issued invoices/);

    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.patch(ids.firstBankId, { isDefault: false, updatedAt: now });
      await ctx.db.patch(ids.secondBankId, { isDefault: true, updatedAt: now });
    });

    await expect(t.withIdentity(adminIdentity).mutation(api.functions.billing.createInvoiceFromFeePlan, {
      feePlanId: ids.waivedFeePlanId,
      studentId: ids.studentIds[1],
      classId: ids.classId,
      sessionId: ids.sessionId,
      termId: ids.termId,
      waiverAmount: 5000,
    })).rejects.toThrow(/requesting a waiver or discount approval/);

    const bulkResult = await t.withIdentity(adminIdentity).mutation(
      api.functions.billing.applyFeePlanToClassStudents,
      {
        feePlanId: ids.bulkFeePlanId,
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
      }
    );
    expect(bulkResult.createdCount).toBe(2);

    const invoices = await t.run(async (ctx) =>
      await ctx.db
        .query("studentInvoices")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .collect()
    );
    const historicalInvoice = invoices.find((invoice) => invoice._id === directInvoice._id);
    const bulkInvoices = invoices.filter((invoice) => invoice.feePlanId === ids.bulkFeePlanId);

    expect(historicalInvoice?.paymentInstructionsSnapshot).toMatchObject({
      bankAccountId: ids.firstBankId,
      bankName: "First Bank",
      accountNumber: "0123456789",
    });
    // Explicit alternate selection, not whichever account became default most recently.
    const alternatePlan = await t.withIdentity(adminIdentity).mutation(api.functions.billing.createFeePlan, { name: "Synthetic alternate", billingMode: "manual_extra", lineItems });
    const alternateInvoice = await t.withIdentity(adminIdentity).mutation(api.functions.billing.createInvoiceFromFeePlan, { feePlanId: alternatePlan._id, studentId: ids.studentIds[0], classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId, bankAccountId: ids.firstBankId });
    expect(alternateInvoice.paymentInstructions?.bankAccountId).toBe(ids.firstBankId);
    await t.run(ctx => ctx.db.patch(ids.firstBankId, { accountNumber: "1111111111", status: "archived" }));
    const immutable = await t.withIdentity(adminIdentity).query(api.functions.academic.bankAccounts.getInvoicePaymentView, { invoiceId: alternateInvoice._id });
    expect(immutable.paymentInstructions?.accountNumber).toBe("0123456789");
    await t.run(ctx => ctx.db.patch(draftInvoiceId, { status: "issued" }));
    expect(await t.mutation(internal.functions.academic.bankAccounts.snapshotInvoicePaymentInstructions, { invoiceId: draftInvoiceId })).toBeNull();
    expect((await t.withIdentity(adminIdentity).query(api.functions.academic.bankAccounts.getInvoicePaymentView, { invoiceId: draftInvoiceId })).paymentInstructions).toBeNull();
    await t.run(ctx => ctx.db.patch(alternateInvoice._id, { status: "paid", balanceDue: 0, amountPaid: 5000 }));
    expect((await t.withIdentity(adminIdentity).query(api.functions.academic.bankAccounts.getInvoicePaymentView, { invoiceId: alternateInvoice._id })).paymentInstructions).toBeNull();
    expect((await t.withIdentity(adminIdentity).query(api.functions.academic.bankAccounts.getInvoiceReceipt, { invoiceId: directInvoice._id })).paymentInstructions).toBeNull();
    await expect(t.withIdentity({ subject: "snapshot-student-1", tokenIdentifier: "https://auth.school.test|snapshot-student-1" }).query(api.functions.portal.resolvePortalInvoicePaymentContext, { invoiceId: directInvoice._id })).rejects.toThrow();
    expect(bulkInvoices).toHaveLength(2);
    for (const invoice of bulkInvoices) {
      expect(invoice).toMatchObject({ allowPartialPayments: true, firstPaymentMinMinor: 180_000,
        subtotal: 5000, totalAmount: 5000, balanceDue: 5000, installmentSchedule: [expect.objectContaining({ amount: 5000 })],
        lineItems: [expect.objectContaining({ id: "tuition" }), expect.objectContaining({ id: "cardigan", isSelected: false })],
      });
      expect(invoice.paymentInstructionsSnapshot).toMatchObject({
        bankAccountId: ids.secondBankId,
        bankName: "GTBank",
        accountNumber: "9876543210",
      });
    }
  }, 15_000);

  it("allows delegated billing managers without granting revocation to fee-plan-only staff", async () => {
    const t = convexTest(schema, modules);
    const accountantIdentity = {
      subject: "delegated-accountant",
      tokenIdentifier: "https://auth.school.test|delegated-accountant",
    };
    const ids = await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", {
        name: "Delegated Billing School",
        slug: "delegated-billing-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const personId = await ctx.db.insert("persons", {
        name: "Delegated Accountant",
        email: "accountant@billing.test",
        authTokenIdentifier: accountantIdentity.tokenIdentifier,
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const userId = await ctx.db.insert("users", {
        schoolId,
        personId,
        authId: accountantIdentity.subject,
        authTokenIdentifier: accountantIdentity.tokenIdentifier,
        name: "Delegated Accountant",
        email: "accountant@billing.test",
        role: "teacher",
        createdAt: now,
        updatedAt: now,
      });
      const membershipId = await ctx.db.insert("branchMemberships", {
        schoolId,
        personId,
        legacyUserId: userId,
        status: "active",
        isDefaultBranch: true,
        permissionsManagedAt: now,
        joinedAt: now,
        updatedAt: now,
      });
      for (const capability of ["finance.fee_plans.manage", "finance.reports.view"]) {
        await ctx.db.insert("membershipDirectGrants", {
          membershipId,
          capability,
          grantedAt: now,
        });
      }
      const feePlanId = await ctx.db.insert("feePlans", {
        schoolId,
        name: "Delegated plan",
        currency: "NGN",
        billingMode: "class_default",
        targetClassIds: [],
        lineItems: storedLineItems,
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: userId,
        updatedBy: userId,
      });
      return { schoolId, membershipId, feePlanId };
    });
    const accountant = t.withIdentity(accountantIdentity);

    await expect(accountant.query(
      api.functions.billing.listFeePlanClassOptions,
      {},
    )).resolves.toEqual([]);
    await expect(accountant.query(
      api.functions.academic.drafts.getFormDraft,
      { schoolId: ids.schoolId, formKey: "fee_plan_builder" },
    )).resolves.toBeNull();
    await expect(accountant.mutation(api.functions.billing.createFeePlan, {
      name: "Delegated new plan",
      lineItems,
    })).resolves.toMatchObject({ name: "Delegated new plan", isActive: true });
    await expect(accountant.mutation(api.functions.billing.archiveFeePlan, {
      feePlanId: ids.feePlanId,
    })).resolves.toMatchObject({ status: "archived" });
    const delegatedDashboard = await accountant.query(
      api.functions.billing.getBillingDashboard,
      {},
    );
    expect(delegatedDashboard.paymentGateway).toBeNull();
    expect(delegatedDashboard.feePlans).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: ids.feePlanId, isActive: false }),
    ]));
    await expect(accountant.mutation(api.functions.billing.restoreFeePlan, {
      feePlanId: ids.feePlanId,
    })).resolves.toMatchObject({ status: "active" });
    await expect(accountant.mutation(api.functions.billing.revokeFeePlanInvoices, {
      feePlanId: ids.feePlanId,
      reason: "Incorrect amount",
    })).rejects.toThrow(/finance.invoices.issue/);

    await t.run((ctx) => ctx.db.insert("membershipDirectGrants", {
      membershipId: ids.membershipId,
      capability: "finance.invoices.issue",
      grantedAt: Date.now(),
    }));
    await expect(accountant.mutation(api.functions.billing.revokeFeePlanInvoices, {
      feePlanId: ids.feePlanId,
      reason: "Incorrect amount",
    })).resolves.toMatchObject({ revokedCount: 0, hasMore: false });
  });

  it("manages fee-plan deletion, archive, restore, and unpaid invoice revocation", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", {
        name: "Lifecycle Billing School",
        slug: "lifecycle-billing-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Lifecycle Admin",
        email: "admin@lifecycle-billing.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const classId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 1",
        gradeName: "Primary 1",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const sessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: now,
        endDate: now + 365 * 24 * 60 * 60 * 1000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const termId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId,
        name: "First Term",
        startDate: now,
        endDate: now + 90 * 24 * 60 * 60 * 1000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const studentUserId = await ctx.db.insert("users", {
        schoolId,
        authId: "lifecycle-student",
        authTokenIdentifier: "https://auth.school.test|lifecycle-student",
        name: "Lifecycle Student",
        email: "student@lifecycle-billing.test",
        role: "student",
        createdAt: now,
        updatedAt: now,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId,
        classId,
        userId: studentUserId,
        admissionNumber: "LIFE-001",
        enrollmentStatus: "active",
        createdAt: now,
        updatedAt: now,
      });
      return { schoolId, adminId, classId, sessionId, termId, studentId };
    });
    const actor = t.withIdentity(adminIdentity);
    const unusedPlan = await actor.mutation(api.functions.billing.createFeePlan, {
      name: "Unused fees",
      lineItems,
    });
    const applicationOnlyPlan = await actor.mutation(api.functions.billing.createFeePlan, {
      name: "Application-only fees",
      lineItems,
    });
    const usedPlan = await actor.mutation(api.functions.billing.createFeePlan, {
      name: "Used fees",
      lineItems,
    });

    await expect(actor.mutation(api.functions.billing.archiveFeePlan, {
      feePlanId: unusedPlan._id,
    })).resolves.toMatchObject({ status: "archived" });
    await expect(actor.mutation(api.functions.billing.createInvoiceFromFeePlan, {
      feePlanId: unusedPlan._id,
      studentId: ids.studentId,
      classId: ids.classId,
      sessionId: ids.sessionId,
      termId: ids.termId,
    })).rejects.toThrow(/Archived fee plans cannot generate invoices/);
    await expect(actor.mutation(api.functions.billing.restoreFeePlan, {
      feePlanId: unusedPlan._id,
    })).resolves.toMatchObject({ status: "active" });
    await expect(actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: unusedPlan._id,
      expectedName: unusedPlan.name,
    })).resolves.toMatchObject({ status: "deleted" });
    expect(await t.run((ctx) => ctx.db.get(unusedPlan._id))).toBeNull();

    const invoiceIds = await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("feePlanApplications", {
        schoolId: ids.schoolId,
        feePlanId: applicationOnlyPlan._id,
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        studentCount: 0,
        createdInvoiceCount: 0,
        skippedInvoiceCount: 0,
        createdAt: now,
        updatedAt: now,
        createdBy: ids.adminId,
      });
      const baseInvoice = {
        schoolId: ids.schoolId,
        feePlanId: usedPlan._id,
        studentId: ids.studentId,
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        feePlanNameSnapshot: usedPlan.name,
        currency: "NGN",
        lineItems: storedLineItems,
        installmentSchedule: [],
        subtotal: 5000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 5000,
        dueDate: now + 14 * 24 * 60 * 60 * 1000,
        issuedAt: now,
        issuedBy: ids.adminId,
        createdAt: now,
        updatedAt: now,
      };
      for (let index = 0; index < 25; index += 1) {
        await ctx.db.insert("studentInvoices", {
          ...baseInvoice,
          invoiceNumber: `LIFE-PAID-${index + 1}`,
          amountPaid: 5000,
          balanceDue: 0,
          status: "paid",
        });
      }
      const unpaidInvoiceId = await ctx.db.insert("studentInvoices", {
        ...baseInvoice,
        invoiceNumber: "LIFE-UNPAID",
        amountPaid: 0,
        balanceDue: 5000,
        status: "issued",
      });
      const paidInvoiceId = await ctx.db.insert("studentInvoices", {
        ...baseInvoice,
        invoiceNumber: "LIFE-PAID",
        amountPaid: 5000,
        balanceDue: 0,
        status: "paid",
      });
      const waivedInvoiceId = await ctx.db.insert("studentInvoices", {
        ...baseInvoice,
        invoiceNumber: "LIFE-WAIVED",
        waiverAmount: 5000,
        totalAmount: 0,
        amountPaid: 0,
        balanceDue: 0,
        status: "waived",
      });
      const attemptId = await ctx.db.insert("billingPaymentAttempts", {
        schoolId: ids.schoolId,
        invoiceId: unpaidInvoiceId,
        provider: "paystack",
        reference: "life-pending",
        gatewayReference: null,
        authorizationUrl: "https://pay.test/life-pending",
        accessCode: "life-access",
        amount: 5000,
        currency: "NGN",
        status: "link_generated",
        reconciliationSource: null,
        checkoutPayload: {},
        callbackUrl: null,
        paymentId: null,
        gatewayEventId: null,
        lastCheckedAt: null,
        resolvedAt: null,
        resolutionMessage: null,
        createdAt: now,
        updatedAt: now,
      });
      return { unpaidInvoiceId, paidInvoiceId, waivedInvoiceId, attemptId };
    });

    await expect(actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: applicationOnlyPlan._id,
      expectedName: applicationOnlyPlan.name,
    })).resolves.toMatchObject({ status: "archived", hasMore: false });
    await expect(actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: usedPlan._id,
      expectedName: usedPlan.name,
    })).resolves.toMatchObject({ status: "archived", hasMore: false });

    const paginatedUnusedPlan = await actor.mutation(api.functions.billing.createFeePlan, {
      name: "Paginated unused fees",
      lineItems,
    });
    const firstDeletePage = await actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: paginatedUnusedPlan._id,
      expectedName: paginatedUnusedPlan.name,
      runId: null,
    });
    expect(firstDeletePage).toMatchObject({ status: "archived", hasMore: true });
    const otherUnusedPlan = await actor.mutation(api.functions.billing.createFeePlan, {
      name: "Other unused fees",
      lineItems,
    });
    await expect(actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: otherUnusedPlan._id,
      expectedName: otherUnusedPlan.name,
      runId: firstDeletePage.continueRunId,
    })).rejects.toThrow(/Invalid fee-plan lifecycle continuation/);
    await expect(actor.mutation(api.functions.billing.restoreFeePlan, {
      feePlanId: paginatedUnusedPlan._id,
    })).resolves.toMatchObject({ status: "active" });
    await expect(actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: paginatedUnusedPlan._id,
      expectedName: paginatedUnusedPlan.name,
      runId: firstDeletePage.continueRunId,
    })).rejects.toThrow(/Invalid fee-plan lifecycle continuation/);
    const restartedDelete = await actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: paginatedUnusedPlan._id,
      expectedName: paginatedUnusedPlan.name,
      runId: null,
    });
    expect(restartedDelete).toMatchObject({ status: "archived", hasMore: true });
    await expect(actor.mutation(api.functions.billing.deleteUnusedFeePlan, {
      feePlanId: paginatedUnusedPlan._id,
      expectedName: paginatedUnusedPlan.name,
      runId: restartedDelete.continueRunId,
    })).resolves.toMatchObject({ status: "deleted", hasMore: false });

    const dashboard = await actor.query(api.functions.billing.getBillingDashboard, {}) as {
      feePlans: Array<{
        _id: Id<"feePlans">;
        usage?: {
          applicationCount: number;
          invoiceCount: number;
          revocableInvoiceCount: number;
          blockedPaidInvoiceCount: number;
          cancelledInvoiceCount: number;
          canDelete: boolean;
        };
      }>;
    };
    expect(dashboard.feePlans.find((plan) => plan._id === applicationOnlyPlan._id)?.usage).toMatchObject({
      applicationCount: 1,
      invoiceCount: 0,
      canDelete: false,
    });
    expect(dashboard.feePlans.find((plan) => plan._id === usedPlan._id)?.usage).toMatchObject({
      invoiceCount: 28,
      revocableInvoiceCount: 1,
      blockedPaidInvoiceCount: 26,
      canDelete: false,
    });

    const firstPage = await actor.mutation(api.functions.billing.revokeFeePlanInvoices, {
      feePlanId: usedPlan._id,
      reason: "Incorrect fee amount",
      runId: null,
    });
    expect(firstPage).toMatchObject({ revokedCount: 0, hasMore: true });
    const revoked = await actor.mutation(api.functions.billing.revokeFeePlanInvoices, {
      feePlanId: usedPlan._id,
      reason: "Incorrect fee amount",
      runId: firstPage.continueRunId,
    });
    expect(revoked).toMatchObject({ revokedCount: 1, hasMore: false, continueRunId: null });

    const latePayment = await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "life-late-payment",
      eventType: "charge.success",
      reference: "life-pending",
      invoiceId: invoiceIds.unpaidInvoiceId,
      gatewayReference: "life-pending",
      amountReceived: 5000,
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      verificationMessage: "Provider payment verified",
      attemptReconciliationSource: "webhook",
    });
    expect(latePayment.event).toMatchObject({ verificationStatus: "verified" });
    expect(latePayment.invoice).toMatchObject({ status: "cancelled", amountPaid: 0 });
    expect(latePayment.payment).toMatchObject({
      amountApplied: 0,
      unappliedAmount: 5000,
      applicationStatus: "unapplied",
      reconciliationStatus: "flagged",
    });
    const dashboardAfterRevocation = await actor.query(
      api.functions.billing.getBillingDashboard,
      {},
    );
    expect(dashboardAfterRevocation.summary.outstandingBalance).toBe(0);

    const lifecycleState = await t.run(async (ctx) => ({
      plan: await ctx.db.get("feePlans", usedPlan._id as Id<"feePlans">),
      unpaid: await ctx.db.get(invoiceIds.unpaidInvoiceId),
      paid: await ctx.db.get(invoiceIds.paidInvoiceId),
      waived: await ctx.db.get(invoiceIds.waivedInvoiceId),
      attempt: await ctx.db.get(invoiceIds.attemptId),
      audit: await ctx.db.query("auditEvents").withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId)).collect(),
    }));
    expect(lifecycleState.plan?.isActive).toBe(false);
    expect(lifecycleState.unpaid).toMatchObject({
      status: "cancelled",
      revokedBy: ids.adminId,
      revocationReason: "Incorrect fee amount",
    });
    expect(lifecycleState.paid).toMatchObject({ status: "paid", amountPaid: 5000 });
    expect(lifecycleState.waived).toMatchObject({ status: "waived", balanceDue: 0 });
    expect(lifecycleState.attempt).toMatchObject({
      status: "webhook_reconciled",
      paymentId: latePayment.payment?._id,
      resolutionMessage: "Payment received after invoice revocation; recorded as unapplied for manual reconciliation (Provider payment verified)",
    });
    expect(lifecycleState.audit.map((event) => event.action)).toEqual(expect.arrayContaining([
      "fee_plan.archived",
      "fee_plan.restored",
      "fee_plan.deleted_unused",
      "fee_plan.invoices_revoked",
    ]));
    expect(lifecycleState.audit.filter(
      (event) => event.action === "fee_plan.invoices_revoked",
    )).toHaveLength(1);
    expect(lifecycleState.audit.filter(
      (event) => event.action.startsWith("fee_plan."),
    ).every((event) => event.actorEmailSnapshot === "admin@lifecycle-billing.test")).toBe(true);
  });

  it("keeps invoice-less gateway events only on unfiltered dashboards", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Alpha Billing",
        slug: "alpha-billing-events",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Alpha Admin",
        email: "admin@alpha-billing.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const classId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 1",
        gradeName: "Primary 1",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const sessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 100,
        endDate: 300,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const termId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId,
        name: "First Term",
        startDate: 100,
        endDate: 200,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const studentUserId = await ctx.db.insert("users", {
        schoolId,
        authId: "alpha-student",
        authTokenIdentifier: "https://auth.school.test|alpha-student",
        name: "Alpha Student",
        email: "student@alpha-billing.test",
        role: "student",
        createdAt: now,
        updatedAt: now,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId,
        classId,
        userId: studentUserId,
        admissionNumber: "ALPHA-001",
        enrollmentStatus: "active",
        createdAt: now,
        updatedAt: now,
      });
      const feePlanId = await ctx.db.insert("feePlans", {
        schoolId,
        name: "Tuition",
        currency: "NGN",
        billingMode: "class_default",
        targetClassIds: [],
        lineItems: storedLineItems,
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });
      const invoiceId = await ctx.db.insert("studentInvoices", {
        schoolId,
        feePlanId,
        studentId,
        classId,
        sessionId,
        termId,
        invoiceNumber: "ALPHA-INV-001",
        feePlanNameSnapshot: "Tuition",
        currency: "NGN",
        lineItems: storedLineItems,
        installmentSchedule: [],
        subtotal: 5000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 5000,
        amountPaid: 0,
        balanceDue: 5000,
        status: "issued",
        dueDate: 200,
        issuedAt: now,
        issuedBy: adminId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("paymentGatewayEvents", {
        schoolId,
        provider: "paystack",
        eventId: "alpha-invoice-event",
        eventType: "charge.success",
        reference: "alpha-invoice-ref",
        invoiceId,
        signatureValid: true,
        verificationStatus: "verified",
        rawBody: "{}",
        payload: {},
        receivedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("paymentGatewayEvents", {
        schoolId,
        provider: "paystack",
        eventId: "alpha-invoice-less-event",
        eventType: "charge.success",
        reference: "alpha-invoice-less-ref",
        signatureValid: true,
        verificationStatus: "ignored",
        rawBody: "{}",
        payload: {},
        receivedAt: now,
        createdAt: now,
        updatedAt: now,
      });

      const otherSchoolId = await ctx.db.insert("schools", {
        name: "Beta Billing",
        slug: "beta-billing-events",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const otherIdentity = {
        subject: "billing-regression-beta-admin",
        tokenIdentifier: "https://auth.school.test|billing-regression-beta-admin",
      };
      await ctx.db.insert("users", {
        schoolId: otherSchoolId,
        authId: otherIdentity.subject,
        authTokenIdentifier: otherIdentity.tokenIdentifier,
        name: "Beta Admin",
        email: "admin@beta-billing.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("paymentGatewayEvents", {
        schoolId: otherSchoolId,
        provider: "paystack",
        eventId: "beta-invoice-less-event",
        eventType: "charge.success",
        reference: "beta-invoice-less-ref",
        signatureValid: true,
        verificationStatus: "ignored",
        rawBody: "{}",
        payload: {},
        receivedAt: now,
        createdAt: now,
        updatedAt: now,
      });

      return { classId, sessionId, termId, otherIdentity };
    });

    const dashboard = await t.withIdentity(adminIdentity).query(api.functions.billing.getBillingDashboard, {});
    expect(dashboard.gatewayEvents.map((event) => event.eventId)).toEqual([
      "alpha-invoice-event",
      "alpha-invoice-less-event",
    ]);
    expect(dashboard.gatewayEvents[0]).not.toHaveProperty("rawBody");
    expect(dashboard.gatewayEvents[0]).not.toHaveProperty("payload");
    const workspace = await t.withIdentity(adminIdentity).query(api.functions.billing.getBillingDashboard, { omitDiagnosticRows: true });
    expect(workspace).toEqual({
      ...dashboard,
      summary: {
        ...dashboard.summary,
        paymentAttemptCount: 0,
        pendingPaymentAttempts: 0,
        manualAttentionPaymentAttempts: 0,
        gatewayEventCount: 0,
      },
      paymentAttempts: [],
      gatewayEvents: [],
    });

    const filters = [
      { classId: ids.classId },
      { sessionId: ids.sessionId },
      { termId: ids.termId },
      { status: "issued" as const },
      { search: "alpha-inv-001" },
    ];
    for (const filter of filters) {
      const filtered = await t.withIdentity(adminIdentity).query(api.functions.billing.getBillingDashboard, filter);
      expect(filtered.gatewayEvents.map((event) => event.eventId)).toEqual(["alpha-invoice-event"]);
    }

    const otherDashboard = await t.withIdentity(ids.otherIdentity).query(api.functions.billing.getBillingDashboard, {});
    expect(otherDashboard.gatewayEvents.map((event) => event.eventId)).toEqual(["beta-invoice-less-event"]);
  });
});
