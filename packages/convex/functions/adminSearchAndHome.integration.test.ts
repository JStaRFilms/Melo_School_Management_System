import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import schema from "../schema";
import { paymentLedgerEntry } from "./billingLedger";
import {
  seedReviewedTenantOperator, seedReviewedTenantOperatorWithCapabilities,
} from "./academic/__tests__/securityFixtures";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob("../**/*.ts")).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const { getAdminStaffRecord, searchAdminRecords, quickStudentSearch } = api.functions.adminSearch;
const { getStudentsOverview, getClassRoster } = api.functions.academic.studentWorkspace;
const { getAdminHomeSummary, listAdminNotifications } = api.functions.adminHome;
const emptySearch = { students: [], staff: [], classes: [] };
const identity = (subject: string) => ({ subject, tokenIdentifier: `test|${subject}` });
const stamp = { createdAt: 100, updatedAt: 100 };

async function seedApplication(ctx: MutationCtx, schoolId: Id<"schools">) {
  const tenant = { schoolId, ...stamp };
  const programmeId = await ctx.db.insert("admissionsProgrammes", {
    ...tenant, slug: "primary", name: "Primary", status: "published",
  });
  const intakeId = await ctx.db.insert("admissionsIntakes", {
    ...tenant, programmeId, slug: "current", name: "Current", cycleLabel: "2026",
    opensAt: 100, closesAt: 1000, status: "open",
  });
  const formVersionId = await ctx.db.insert("admissionsFormVersions", {
    ...tenant, programmeId, intakeId, version: 1, schemaVersion: "1", status: "published",
  });
  const declarationVersionId = await ctx.db.insert("admissionsDeclarationVersions", {
    ...tenant, programmeId, version: 1, title: "Declaration", body: "Fixture", bodyDigest: "fixture",
    purpose: "Application", status: "published",
  });
  const productId = await ctx.db.insert("admissionsProducts", {
    ...tenant, intakeId, slug: "apply", name: "Application", slotCount: 1, status: "active",
  });
  const price = { amountMinor: 500, currency: "NGN" };
  const priceId = await ctx.db.insert("admissionsProductPrices", {
    ...tenant, ...price, productId, version: 1, refundPolicyKey: "fixture", feeDisclosure: "Application",
    effectiveFrom: 100, status: "published",
  });
  const guardianId = await ctx.db.insert("admissionsGuardians", {
    ...stamp, authTokenIdentifier: "test|guardian", normalizedEmail: "guardian@example.test", status: "active",
  });
  const sourcePurchaseAttemptId = await ctx.db.insert("admissionsPurchaseAttempts", {
    ...tenant, ...price, guardianId, productId, priceId, reference: "application-fee", idempotencyKey: "purchase",
    provider: "paystack", providerMode: "test", state: "paid", feeDisclosureSnapshot: "Application",
  });
  const entitlementId = await ctx.db.insert("admissionsEntitlements", {
    ...tenant, guardianId, productId, intakeId, sourcePurchaseAttemptId, state: "consumed",
  });
  return ctx.db.insert("admissionsApplications", {
    ...tenant, guardianId, productId, priceId, intakeId, programmeId, entitlementId, formVersionId,
    declarationVersionId, state: "submitted", publicId: "AP-123", currentRevision: 1, draftVersion: 1,
  });
}

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const features = { admissions: true, billing: true, collectionsV2: true, curriculum: true, knowledgeLibrary: true };
    const schoolId = await ctx.db.insert("schools", { ...stamp, name: "North", slug: "north", status: "active", features });
    const south = await ctx.db.insert("schools", { ...stamp, name: "South", slug: "south", status: "active" });
    const owner = await seedReviewedTenantOperator(ctx, [schoolId, south], identity("owner").tokenIdentifier);
    const ownerId = owner.memberships[0].userId;
    const finance = await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("finance").tokenIdentifier,
      ["finance.reports.view", "finance.payments.record_manual", "finance.waivers.request"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("academic").tokenIdentifier,
      ["academic.classes.manage", "academic.report_cards.preview", "enrollment.intakes.manage"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("restricted").tokenIdentifier, ["settings.general.view"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("staff-directory").tokenIdentifier, ["staff.list.view"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("registrar").tokenIdentifier,
      ["enrollment.applications.list", "enrollment.applications.view_basic"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("teacher").tokenIdentifier,
      ["enrollment.intakes.manage"], { role: "teacher" });

    const classId = await ctx.db.insert("classes", { schoolId, ...stamp, name: "Primary 4 Orchid", level: "Primary" });
    const southClass = await ctx.db.insert("classes", { schoolId: south, ...stamp, name: "Primary 4 Cedar", level: "Primary" });
    await ctx.db.insert("classes", { schoolId, ...stamp, name: "Primary 4 Archive", level: "Primary", isArchived: true });
    const dates = { ...stamp, startDate: 100, endDate: 1000, isActive: true };
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, ...dates, name: "2026" });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, ...dates, name: "First term" });

    async function addStudent(name: string, email: string, flags: Pick<Doc<"students">, "isArchived" | "enrollmentStatus"> = {}) {
      const userId = await ctx.db.insert("users", { schoolId, ...stamp, authId: email, role: "student", name, email });
      return ctx.db.insert("students", { schoolId, ...stamp, classId, userId, admissionNumber: email, ...flags });
    }
    const studentId = await addStudent("Ada Okafor", "private-student@example.test");
    await addStudent("Ada Archived", "archived@example.test", { isArchived: true });
    await addStudent("Ada Suspended", "suspended@example.test", { enrollmentStatus: "suspended" });

    async function addStaff(name: string, email: string, status: "active" | "suspended", branch: Id<"schools">) {
      const personId = await ctx.db.insert("persons", { ...stamp, name, email, status: "active" });
      return ctx.db.insert("branchMemberships", {
        schoolId: branch, personId, status, displayTitle: "Year lead", isDefaultBranch: false, joinedAt: 100, updatedAt: 100,
      });
    }
    const canonicalStaff = await addStaff("Amina Stone", "private-staff@example.test", "active", schoolId);
    await addStaff("Amina Suspended", "suspended-staff@example.test", "suspended", schoolId);
    const southStaff = await addStaff("Amina Reed", "south-staff@example.test", "active", south);
    const legacyStaff = await ctx.db.insert("users", {
      schoolId, ...stamp, name: "Amina Moss", email: "legacy-staff@example.test", authId: "legacy-staff", role: "teacher",
    });
    const archivedUser = await ctx.db.insert("users", {
      schoolId, ...stamp, name: "Amina Archived", email: "archived-staff@example.test", authId: "archived-staff",
      role: "teacher", isArchived: true,
    });
    const personId = await ctx.db.insert("persons", {
      ...stamp, name: "Amina Archived", email: "archived-staff@example.test", status: "active",
    });
    await ctx.db.insert("branchMemberships", {
      schoolId, personId, legacyUserId: archivedUser, status: "active", isDefaultBranch: true, joinedAt: 100, updatedAt: 100,
    });

    const invoiceId = await ctx.db.insert("studentInvoices", {
      schoolId, classId, studentId, sessionId, termId, ...stamp, invoiceNumber: "INV-1", feePlanNameSnapshot: "Fees",
      currency: "NGN", lineItems: [], installmentSchedule: [], subtotal: 100, totalAmount: 100,
      discountAmount: 0, waiverAmount: 0, amountPaid: 0, balanceDue: 100, status: "issued",
      dueDate: 1000, issuedAt: 100, issuedBy: ownerId,
    });
    const approvalId = await ctx.db.insert("approvalRequests", {
      schoolId, kind: "waiver", targets: [{ invoiceId, amountMinor: 100, version: "fixture" }],
      requestedAt: 120, requestedBy: finance.memberships[0].userId, reason: "Private reason", idempotencyKey: "review",
    });
    await ctx.db.insert("approvalRequests", {
      schoolId, kind: "discount", targets: [{ invoiceId, amountMinor: 100, version: "fixture" }],
      requestedAt: 130, requestedBy: ownerId, requestedByPersonId: owner.personId, reason: "Own request", idempotencyKey: "own",
    });
    const timelineId = await ctx.db.insert("academicTimelineAuditEvents", {
      schoolId, eventType: "term_activated", entityType: "term", entityId: termId, entityName: "First term",
      before: "false", after: "true", actorLabel: "Principal", createdAt: 140,
    });
    const publication = {
      schoolId, classId, sessionId, termId, releasedBy: ownerId, reviewKey: "review", eligibleCount: 1, certifiedCount: 1, excludedCount: 0,
    };
    const releaseId = await ctx.db.insert("classResultPublications", { ...publication, releasedAt: 160, status: "released" });
    await ctx.db.insert("classResultPublications", { ...publication, releasedAt: 1000, status: "scheduled", scheduledFor: 1000 });
    const applicationId = await seedApplication(ctx, schoolId);
    return { schoolId, south, classId, southClass, sessionId, termId, studentId, canonicalStaff, southStaff, legacyStaff,
      invoiceId, approvalId, timelineId, releaseId, applicationId };
  });
  const viewer = (subject: string) => t.withIdentity(identity(subject));
  return { t, ...ids, viewer };
}

test("search matches partial names, authorized email, classes and canonical branch staff", async () => {
  const f = await fixture();
  const search = (value: string) => f.viewer("owner").query(searchAdminRecords, { schoolId: f.schoolId, search: value });
  const students = (await search("Okaf")).students;
  expect(students).toEqual([expect.objectContaining({
    id: f.studentId, label: "Ada Okafor", branchId: f.schoolId, classId: f.classId, sessionId: f.sessionId,
    href: expect.stringContaining(`/academic/students?studentId=${f.studentId}`),
  })]);
  expect((await search("private-student@example.test")).students.map(row => row.id)).toEqual([f.studentId]);
  expect((await search("Amina")).staff.map(row => row.id)).toEqual([f.legacyStaff, f.canonicalStaff]);
  expect((await search("private-staff@example.test")).staff.map(row => row.id)).toEqual([f.canonicalStaff]);
  expect((await search("orch")).classes).toEqual([expect.objectContaining({
    id: f.classId,
    href: `/academic/students?${new URLSearchParams({ schoolId: f.schoolId, classId: f.classId, sessionId: f.sessionId, termId: f.termId })}`,
  })]);
  expect((await search("Ada")).students.map(row => row.id)).toEqual([f.studentId]);
  expect(await search("Archive")).toEqual(emptySearch);
  expect(await search("Suspended")).toEqual(emptySearch);
});

test("Students overview and roster count verified setup and keep inactive and other branches out", async () => {
  const f = await fixture();
  const { schoolId, sessionId, classId } = f;
  const scope = { schoolId, sessionId };
  const { readyStudent, emptyClass, teacher } = await f.t.run(async ctx => {
    const actor = await ctx.db.query("users").withIndex("by_school", q => q.eq("schoolId", schoolId)).first();
    if (!actor?.personId) throw new Error("Missing fixture actor");
    const teacher = await ctx.db.insert("users", { ...stamp, schoolId, role: "teacher", name: "Sam Udo", authId: "teacher-fixture", email: "teacher-fixture@example.test" });
    await ctx.db.insert("classSessionFormTeachers", { ...stamp, schoolId, classId, sessionId, formTeacherId: teacher, updatedBy: actor._id });
    const subjectId = await ctx.db.insert("subjects", { ...stamp, schoolId, name: "English", code: "ENG" });
    await ctx.db.insert("classSubjects", { ...stamp, schoolId, classId, subjectId });
    await ctx.db.insert("classSeatCapacities", { updatedAt: stamp.updatedAt, schoolId, branchId: schoolId, classId, academicSessionId: sessionId, seatLimit: 12, updatedByUserId: actor._id, updatedByPersonId: actor.personId });
    // Free-text emergency contacts do not establish a guardian link.
    await ctx.db.patch(f.studentId, { guardianName: "Emergency Contact", guardianPhone: "0000" });
    const familyId = await ctx.db.insert("families", { ...stamp, schoolId, name: "Stone household", createdBy: actor._id, updatedBy: actor._id });
    await ctx.db.insert("familyMembers", { ...stamp, familyId, schoolId, parentUserId: teacher, isPrimaryContact: true, createdBy: actor._id, updatedBy: actor._id });
    const readyUser = await ctx.db.insert("users", { ...stamp, schoolId, role: "student", name: "Zara Stone", authId: "zara", email: "zara@example.test" });
    const readyStudent = await ctx.db.insert("students", { ...stamp, schoolId, classId, userId: readyUser, familyId, admissionNumber: "NO-42" });
    await ctx.db.insert("studentSubjectSelections", { ...stamp, schoolId, classId, sessionId, studentId: readyStudent, subjectId });
    await ctx.db.insert("studentEnrollmentEvents", { schoolId, classId, sessionId, studentId: readyStudent, type: "admitted", beforeStatus: "active", afterStatus: "active", revision: 1, recordedAt: 100, reason: "Fixture", operationKey: "admit" });
    const emptyClass = await ctx.db.insert("classes", { ...stamp, schoolId, name: "Primary 5", level: "Primary" });
    return { readyStudent, emptyClass, teacher };
  });
  const owner = f.viewer("owner");
  expect(await owner.query(getStudentsOverview, scope)).toMatchObject({
    activeStudents: 2, activeClasses: 2, needsSetup: 1, inactive: 1,
    classes: [
      { classId, enrolledCount: 2, formTeacherName: "Sam Udo", seatCapacity: 12, missingSubjectsCount: 1, missingGuardianCount: 1, readiness: "needsSetup" },
      { classId: emptyClass, enrolledCount: 0, seatCapacity: null, readiness: "empty" },
    ],
    sessionSnapshot: { guardianLinked: 1, portalCovered: 0, portalPercent: 0, newIntakes: 1, promoted: 0 },
  });
  expect(await owner.query(getClassRoster, { ...scope, classId })).toMatchObject({
    classSubjectCount: 1, activeStudents: 2, needsSetup: 1, guardianLinked: 1,
    students: [
      { studentId: f.studentId, name: "Ada Okafor", photoUrl: null, hasGuardianLink: false, subjectCount: 0, status: "missingSubjects" },
      { studentId: readyStudent, hasGuardianLink: true, subjectCount: 1, status: "ready" },
    ],
  });
  await f.t.run(async ctx => {
    const authTokenIdentifier = "fixture|teacher-guardian";
    const personId = await ctx.db.insert("persons", { ...stamp, name: "Sam Udo", email: "teacher-fixture@example.test",
      authTokenIdentifier, status: "active", identityReconciliationState: "resolved" });
    await ctx.db.patch(teacher, { personId, authTokenIdentifier });
    await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: teacher, status: "active",
      isDefaultBranch: true, joinedAt: 100, updatedAt: 100 });
  });
  expect(await owner.query(getStudentsOverview, scope)).toMatchObject({ sessionSnapshot: { portalCovered: 1, portalPercent: 50 } });
  await f.t.run(async ctx => {
    const school = await ctx.db.get(schoolId);
    if (!school?.features) throw new Error("Missing fixture school features");
    await ctx.db.patch(schoolId, { features: { ...school.features, familyPortal: false } });
  });
  expect(await owner.query(getStudentsOverview, scope)).toMatchObject({ sessionSnapshot: { portalEnabled: false, portalPercent: null } });
  await expect(owner.query(getClassRoster, { ...scope, classId: f.southClass })).rejects.toThrow(/not available/i);
  await expect(f.viewer("finance").query(getStudentsOverview, scope)).rejects.toThrow();
  await expect(f.viewer("restricted").query(getClassRoster, { ...scope, classId })).rejects.toThrow();
});

test("quick student search and roster use target session placement instead of the current class", async () => {
  const f = await fixture();
  const { schoolId, studentId, classId } = f;
  const { nextSessionId, nextClassId } = await f.t.run(async ctx => {
    const student = await ctx.db.get(studentId);
    if (!student) throw new Error("Missing fixture student");
    await ctx.db.patch(studentId, { admissionNumber: "NO-0412" });
    const nextSessionId = await ctx.db.insert("academicSessions", { ...stamp, schoolId, name: "2027", startDate: 1001, endDate: 2000, isActive: false });
    const nextClassId = await ctx.db.insert("classes", { ...stamp, schoolId, name: "Primary 5 Orchid", level: "Primary" });
    await ctx.db.insert("studentPromotions", { schoolId, studentId, fromClassId: classId, fromSessionId: f.sessionId,
      toClassId: nextClassId, toSessionId: nextSessionId, subjectEnrollmentMode: "none", subjectEnrollmentCount: 0,
      batchKey: "fixture", createdAt: 110, createdBy: student.userId });
    return { nextSessionId, nextClassId };
  });
  const owner = f.viewer("owner");
  const scope = { schoolId, sessionId: nextSessionId };
  for (const search of ["Okaf", "no-0412"]) {
    expect(await owner.query(quickStudentSearch, { ...scope, search })).toEqual([
      { studentId, name: "Ada Okafor", admissionNumber: "NO-0412", classId: nextClassId, className: "Primary 5 Orchid" },
    ]);
  }
  await f.t.run(async ctx => {
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("reports-only").tokenIdentifier,
      ["academic.report_cards.preview"]);
    const unverifiedUser = await ctx.db.insert("users", { ...stamp, schoolId, role: "student", name: "Tobi Unverified", authId: "tobi", email: "tobi@example.test" });
    await ctx.db.insert("students", { ...stamp, schoolId, classId, userId: unverifiedUser, admissionNumber: "NO-9999" });
  });
  expect(await owner.query(quickStudentSearch, { ...scope, search: "private-student@example.test" })).toEqual([]);
  expect(await f.viewer("reports-only").query(quickStudentSearch, { ...scope, search: "Okaf" })).toEqual([
    { studentId, name: "Ada Okafor", admissionNumber: "NO-0412", classId: nextClassId, className: "Primary 5 Orchid" },
  ]);
  expect(await owner.query(quickStudentSearch, { ...scope, search: "NO-9999" })).toEqual([
    { studentId: expect.any(String), name: "Tobi Unverified", admissionNumber: "NO-9999", classId: null, className: null },
  ]);
  expect(await owner.query(quickStudentSearch, { schoolId, search: "NO-0412" })).toMatchObject([{ studentId, classId }]);
  expect(await owner.query(quickStudentSearch, { schoolId: f.south, search: "NO-0412" })).toEqual([]);
  await expect(owner.query(quickStudentSearch, { ...scope, branchId: f.south, search: "NO-0412" })).rejects.toThrow();
  await expect(f.viewer("finance").query(quickStudentSearch, { ...scope, search: "NO-0412" })).rejects.toThrow();
  expect(await owner.query(getClassRoster, { ...scope, classId: nextClassId })).toMatchObject({ students: [{ studentId }] });
  expect(await owner.query(getClassRoster, { ...scope, classId })).toMatchObject({ students: [] });
  expect(await owner.query(getStudentsOverview, scope)).toMatchObject({ activeStudents: 1, sessionSnapshot: { promoted: 1 } });

  await f.t.run(async ctx => {
    await ctx.db.patch(f.sessionId, { isActive: false });
    await ctx.db.patch(nextSessionId, { isActive: true });
    await ctx.db.patch(studentId, { classId: nextClassId });
  });
  const historical = { schoolId, sessionId: f.sessionId };
  expect(await owner.query(quickStudentSearch, { ...historical, search: "NO-0412" })).toMatchObject([{ studentId, classId }]);
  expect(await owner.query(quickStudentSearch, { ...historical, search: "NO-9999" })).toEqual([
    { studentId: expect.any(String), name: "Tobi Unverified", admissionNumber: "NO-9999", classId: null, className: null },
  ]);
  expect(await owner.query(getClassRoster, { ...historical, classId })).toMatchObject({ classSubjectCount: null, students: [{ studentId }] });
  expect(await owner.query(getClassRoster, { ...historical, classId: nextClassId })).toMatchObject({ students: [] });
});

test("search never matches records or email outside the viewer's record permissions", async () => {
  const f = await fixture();
  for (const role of ["finance", "restricted"] as const) {
    for (const search of ["Ada", "private-student@example.test", "Amina", "private-staff@example.test", "Orchid"]) {
      expect(await f.viewer(role).query(searchAdminRecords, { schoolId: f.schoolId, search })).toEqual(emptySearch);
    }
  }
  expect((await f.viewer("academic").query(searchAdminRecords, { schoolId: f.schoolId, search: "Ada" })).students).toHaveLength(1);
  expect(await f.viewer("academic").query(searchAdminRecords, { schoolId: f.schoolId, search: "private-staff@example.test" })).toEqual(emptySearch);
  expect((await f.viewer("staff-directory").query(searchAdminRecords, { schoolId: f.schoolId, search: "private-staff@example.test" })).staff).toHaveLength(1);
  expect(await f.viewer("staff-directory").query(searchAdminRecords, { schoolId: f.schoolId, search: "private-student@example.test" })).toEqual(emptySearch);
  expect(await f.viewer("teacher").query(searchAdminRecords, { schoolId: f.schoolId, search: "private-student@example.test" })).toEqual(emptySearch);
});

test("staff profiles verify directory capability and the record's school on direct open", async () => {
  const f = await fixture();
  const read = (viewer: string, recordId: typeof f.canonicalStaff | typeof f.legacyStaff) =>
    f.viewer(viewer).query(getAdminStaffRecord, { schoolId: f.schoolId, recordId });
  expect(await read("staff-directory", f.canonicalStaff)).toMatchObject({ email: "private-staff@example.test" });
  expect(await read("staff-directory", f.legacyStaff)).toMatchObject({ title: "Teacher" });
  expect(await read("staff-directory", f.southStaff)).toBeNull();
  await expect(read("finance", f.canonicalStaff)).rejects.toThrow("Staff directory access is required");
});

test("branch switching uses only the requested active school membership", async () => {
  const f = await fixture();
  const search = (value: string) => f.viewer("owner").query(searchAdminRecords, {
    schoolId: f.south, branchId: f.south, search: value,
  });
  expect((await search("Amina")).staff.map(row => row.id)).toEqual([f.southStaff]);
  expect((await search("Primary")).classes.map(row => row.id)).toEqual([f.southClass]);
  expect(await search("private-student@example.test")).toEqual(emptySearch);
  await expect(f.viewer("owner").query(searchAdminRecords, { schoolId: f.schoolId, branchId: f.south, search: "Amina" })).rejects.toThrow("FORBIDDEN");
  await expect(f.viewer("finance").query(getAdminHomeSummary, { schoolId: f.south })).rejects.toThrow();
  await expect(f.t.query(listAdminNotifications, { schoolId: f.schoolId })).rejects.toThrow("Sign in required");
  expect(await f.viewer("owner").query(listAdminNotifications, { schoolId: f.south })).toEqual([]);
});

test("home approval counts, queue and notifications hide sibling requests without same-school finance reports access", async () => {
  const f = await fixture();
  const { schoolId, invoiceId } = f;
  const { sibling, discount, legacy } = await f.t.run(async ctx => {
    const token = identity("approver").tokenIdentifier;
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], token, ["finance.waivers.approve"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [f.south], token, ["finance.reports.view"]);
    const waiver = await ctx.db.get("approvalRequests", f.approvalId);
    if (!waiver) throw new Error("Missing fixture approval");
    const { _id, _creationTime, ...fields } = waiver;
    const discount = await ctx.db.insert("approvalRequests", {
      ...fields, kind: "discount", idempotencyKey: "individual-discount", requestedAt: 200,
      reduction: { reviewedVersion: "review", input: { invoiceId, kind: "discount", calculation: { mode: "fixed", amountMinor: 100 } } },
    });
    const sibling = await ctx.db.insert("approvalRequests", {
      ...fields, kind: "discount", idempotencyKey: "sibling-rule", requestedAt: 201,
      reduction: { reviewedVersion: "review", input: { invoiceId, kind: "discount", calculation: { mode: "sibling" } } },
    });
    const legacy = await ctx.db.insert("approvalRequests", {
      ...fields, kind: "discount", idempotencyKey: "legacy-sibling", requestedAt: 202,
    });
    return { sibling, discount, legacy };
  });
  const scope = { schoolId, branchId: schoolId };
  const approver = f.viewer("approver");
  const home = await approver.query(getAdminHomeSummary, scope);
  expect(home.finance?.pendingApprovalCount).toBe(2);
  expect(home.queueCounts?.financeApprovals).toBe(2);
  expect(home.decisionQueue.map(row => row.id)).toEqual([discount, f.approvalId]);
  expect((await approver.query(listAdminNotifications, scope)).map(row => row.id)).toEqual([discount, f.approvalId]);

  const owner = f.viewer("owner");
  const authorized = await owner.query(getAdminHomeSummary, scope);
  expect(authorized.finance?.pendingApprovalCount).toBe(5);
  expect(authorized.queueCounts?.financeApprovals).toBe(4);
  expect(authorized.decisionQueue.filter(row => row.kind === "finance_approval").map(row => row.id)).toEqual([legacy, sibling, discount, f.approvalId]);
  expect((await owner.query(listAdminNotifications, scope)).filter(row => row.kind === "finance_approval").map(row => row.id))
    .toEqual(expect.arrayContaining([legacy, sibling, discount, f.approvalId]));
});

test("home and notifications show only authorized live decisions and confirmed activity", async () => {
  const f = await fixture();
  const { payment } = await f.viewer("finance").mutation(api.functions.billing.recordManualPayment, {
    invoiceId: f.invoiceId, amountReceived: 25.25, paymentMethod: "cash", reference: "home-confirmed", receivedAt: 110,
  });
  const scope = { schoolId: f.schoolId, lastVisitedAt: 145 };
  const ownerHome = await f.viewer("owner").query(getAdminHomeSummary, scope);
  expect(ownerHome).toMatchObject({
    people: { activeStudentCount: 1 }, academics: { activeClassCount: 1, timelineChanges: [] },
    finance: { pendingApprovalCount: 2, collections: { status: "available", totals: [
      { currency: "NGN", expectedMinor: 10000, collectedMinor: 2525, unpaidMinor: 7475 },
    ] }, recentPayments: [expect.objectContaining({ id: payment._id, amountMinor: 2525 })] },
    admissions: { pendingApplicationCount: 1 },
  });
  expect(ownerHome.decisionQueue.map(row => row.id)).toEqual([f.approvalId, f.applicationId]);

  const financeHome = await f.viewer("finance").query(getAdminHomeSummary, scope);
  expect(financeHome.finance?.recentPayments).toHaveLength(1);
  expect(financeHome.finance).not.toHaveProperty("pendingApprovalCount");
  expect(financeHome).not.toHaveProperty("academics");
  expect(financeHome).not.toHaveProperty("people");
  expect(financeHome).not.toHaveProperty("admissions");
  expect(financeHome.decisionQueue).toEqual([]);
  const academicHome = await f.viewer("academic").query(getAdminHomeSummary, { ...scope, lastVisitedAt: 130 });
  expect(academicHome.academics?.timelineChanges.map(row => row.id)).toEqual([f.timelineId]);
  expect(academicHome).not.toHaveProperty("finance");
  expect(academicHome).not.toHaveProperty("admissions");
  expect(await f.viewer("restricted").query(getAdminHomeSummary, scope)).toEqual({ branchId: f.schoolId, decisionQueue: [] });
  const registrar = await f.viewer("registrar").query(getAdminHomeSummary, scope);
  expect(registrar.decisionQueue).toEqual([expect.objectContaining({
    id: f.applicationId, href: "/admin/admissions/AP-123",
  })]);

  const notifications = (role: string) => f.viewer(role).query(listAdminNotifications, scope);
  expect(await notifications("restricted")).toEqual([]);
  expect(await notifications("finance")).toEqual([expect.objectContaining({ id: payment._id, unread: true })]);
  expect(await notifications("academic")).toEqual([
    expect.objectContaining({ id: f.releaseId, unread: true }), expect.objectContaining({ id: f.timelineId, unread: false }),
  ]);
  expect(await notifications("owner")).toContainEqual(expect.objectContaining({ id: f.approvalId, unread: false }));

  const posted = await f.t.run(ctx => paymentLedgerEntry(ctx, payment._id));
  if (!posted) throw new Error("Missing posted payment");
  await f.viewer("owner").mutation(api.functions.billingCredits.reverseLedgerEntry, {
    schoolId: f.schoolId, entryId: posted._id, idempotencyKey: "home-reversal", reason: "Duplicate payment",
  });
  expect(await notifications("finance")).toEqual([]);
  expect((await f.viewer("finance").query(getAdminHomeSummary, scope)).finance).toMatchObject({
    recentPayments: [], collections: { status: "available", totals: [{ collectedMinor: 0, unpaidMinor: 10000 }] },
  });
});
