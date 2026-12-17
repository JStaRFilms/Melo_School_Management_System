import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../_generated/api";
import schema from "../schema";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"])).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const endpoints = api.functions;
const { academicSetup, schoolBranding, studentEnrollment } = endpoints.academic;
const proprietor = { subject: "owner", issuer: "https://scope.test", tokenIdentifier: "https://scope.test|owner" };
const paginationOpts = { cursor: null, numItems: 10 };

async function fixture() {
  const t = convexTest(schema, modules);
  const { hq, branch, outside } = await t.run(async ctx => {
    const dates = { createdAt: 1, updatedAt: 1 };
    const email = "owner@scope.test";
    const personId = await ctx.db.insert("persons", { name: "Owner", email, authTokenIdentifier: proprietor.tokenIdentifier, status: "active", ...dates });
    const roleTemplateId = await ctx.db.insert("roleTemplates", { name: "Proprietor", code: "proprietor", scope: "global", isSystem: true, capabilities: [], ...dates });
    async function addSchool(name: string) {
      return ctx.db.insert("schools", { name, slug: name.toLowerCase(), status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates });
    }
    async function addBranch(name: string, isDefaultBranch: boolean) {
      const schoolId = await addSchool(name);
      // A proprietor's authority is canonical; the legacy user can have a staff role.
      const userId = await ctx.db.insert("users", { schoolId, personId, name: "Owner", email, authId: proprietor.subject,
        authTokenIdentifier: proprietor.tokenIdentifier, role: isDefaultBranch ? "admin" : "staff", ...dates });
      const membershipId = await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: userId, status: "active",
        isDefaultBranch, permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1 });
      await ctx.db.insert("membershipRoleAssignments", { membershipId, roleTemplateId, assignedAt: 1 });
      const classId = await ctx.db.insert("classes", { schoolId, name: `${name} Class`, level: "Primary", ...dates });
      const period = { schoolId, isActive: true, startDate: 1, endDate: Date.now() + 86_400_000, ...dates };
      const sessionId = await ctx.db.insert("academicSessions", { ...period, name: `${name} Session` });
      const termId = await ctx.db.insert("academicTerms", { ...period, sessionId, name: `${name} Term` });
      const teacherId = await ctx.db.insert("users", { schoolId, name: `${name} Teacher`, role: "teacher", authId: `${name}-teacher`, email: `${name}-teacher@scope.test`, ...dates });
      const studentUserId = await ctx.db.insert("users", { schoolId, name: `${name} Student`, role: "student", authId: `${name}-student`, email: `${name}-student@scope.test`, ...dates });
      const studentId = await ctx.db.insert("students", { schoolId, userId: studentUserId, classId, admissionNumber: `${name}-1`, ...dates });
      const invoiceId = await ctx.db.insert("studentInvoices", {
        schoolId, classId, studentId, sessionId, termId, invoiceNumber: `${name}-BILL`, feePlanNameSnapshot: "Tuition",
        currency: "NGN", lineItems: [], installmentSchedule: [], subtotal: 100, waiverAmount: 0, discountAmount: 0,
        totalAmount: 100, amountPaid: 0, balanceDue: 100, status: "issued", dueDate: period.endDate, issuedAt: 1, issuedBy: userId, ...dates,
      });
      return { schoolId, classId, sessionId, termId, teacherId, studentId, invoiceId, membershipId };
    }
    return { hq: await addBranch("HQ", true), branch: await addBranch("Annex", false), outside: await addSchool("Outside") };
  });
  return { t, viewer: t.withIdentity(proprietor), hq, branch, outside };
}

test("A proprietor's selected-school reads and writes never fall back to HQ", async () => {
  const { viewer, t, hq, branch, outside } = await fixture();
  const { schoolId, sessionId, termId, classId, invoiceId } = branch;
  const scope = { schoolId };
  await expect(viewer.query(endpoints.auth.getViewerAccess, scope)).resolves.toMatchObject({
    state: "ready", branch: scope, membership: { isProprietor: true }, compatibility: { legacyDefaultSchoolId: hq.schoolId },
  });
  expect((await viewer.query(academicSetup.listClasses, scope)).map(row => row._id)).toEqual([classId]);
  expect((await viewer.query(academicSetup.listTermsBySession, { schoolId, sessionId })).map(row => row._id)).toEqual([termId]);
  await expect(viewer.query(academicSetup.listTermsBySession, { schoolId, sessionId: hq.sessionId })).rejects.toThrow();
  expect((await viewer.query(endpoints.billing.getBillingDashboard, {})).school.id).toBe(hq.schoolId);
  expect((await viewer.query(endpoints.billing.getBillingDashboard, scope)).invoices.map(row => row.invoice._id)).toEqual([invoiceId]);
  expect((await viewer.query(endpoints.billingCollections.getCollectionsContributionPage, { schoolId, sessionId, termId, currency: "NGN", paginationOpts })).page.map(row => row.invoiceId)).toEqual([invoiceId]);
  expect((await viewer.query(academicSetup.listTeachers, scope)).map(row => row._id)).toEqual([branch.teacherId]);
  expect((await viewer.query(studentEnrollment.listStudentEnrollmentDirectory, { schoolId, status: "active", paginationOpts })).page.map(row => row.studentId)).toEqual([branch.studentId]);
  await expect(viewer.query(studentEnrollment.getStudentProfile, { schoolId, studentId: hq.studentId })).rejects.toThrow();
  await expect(viewer.query(schoolBranding.getCurrentSchoolBranding, scope)).resolves.toMatchObject({ schoolId, name: "Annex" });

  const receipt = { schoolId, invoiceId, amountReceived: 25, reference: "ANNEX-25", paymentMethod: "cash" as const };
  const student = { schoolId, classId, name: "New Annex Student", gender: "female", admissionNumber: "ANNEX-NEW" };
  await expect(viewer.mutation(endpoints.billing.recordManualPayment, { ...receipt, invoiceId: hq.invoiceId })).rejects.toThrow();
  await expect(viewer.mutation(studentEnrollment.createStudent, { ...student, classId: hq.classId })).rejects.toThrow();
  await expect(viewer.mutation(endpoints.billing.recordManualPayment, { ...receipt, schoolId: outside })).rejects.toThrow();
  await expect(viewer.mutation(studentEnrollment.createStudent, { ...student, schoolId: outside })).rejects.toThrow();
  await expect(viewer.mutation(schoolBranding.updateSchoolProfile, { schoolId: outside, name: "Not allowed" })).rejects.toThrow();
  await expect(viewer.query(endpoints.billing.getBillingDashboard, { schoolId: outside })).rejects.toThrow();
  await expect(viewer.query(schoolBranding.getCurrentSchoolBranding, { schoolId: outside })).resolves.toBeNull();

  const payment = await viewer.mutation(endpoints.billing.recordManualPayment, receipt);
  expect(payment.invoice).toMatchObject({ schoolId, balanceDue: 75 });
  const studentId = await viewer.mutation(studentEnrollment.createStudent, student);
  await viewer.mutation(schoolBranding.updateSchoolProfile, { schoolId, name: "Annex Updated" });
  await t.run(async ctx => {
    expect(await ctx.db.get("students", studentId)).toMatchObject({ schoolId, classId });
    expect(await ctx.db.get("studentInvoices", hq.invoiceId)).toMatchObject({ balanceDue: 100 });
    expect(await ctx.db.get("schools", hq.schoolId)).toMatchObject({ name: "HQ" });
    expect(await ctx.db.get("schools", schoolId)).toMatchObject({ name: "Annex Updated" });
    await ctx.db.patch("branchMemberships", branch.membershipId, { status: "suspended" });
  });
  await expect(viewer.mutation(endpoints.billing.recordManualPayment, receipt)).rejects.toThrow();
}, 15_000);
