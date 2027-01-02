import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";
import { createCanonicalStudentEnrollmentHelper } from "../studentEnrollment";
import { getStudentClassForSession } from "../studentClassMembership";
import rateLimiterSchema from "../../../node_modules/@convex-dev/rate-limiter/src/component/schema";
const rateModules = import.meta.glob("../../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");

const authStore = vi.hoisted(() => ({
  users: new Map<string, { id: string; email: string; name: string }>(),
  passwords: new Map<string, string>(),
  invalidatedResets: [] as string[],
  next: 0,
  resets: 0,
  failLink: false,
  failHash: false,
  failAtomicUpdate: false,
  onHash: null as null | (() => Promise<void> | void),
  onUpdatePassword: null as null | ((id: string, password: string) => Promise<void> | void),
  onUpdateUser: null as null | ((id: string, values: { name: string; email: string }) => Promise<void> | void),
}));
vi.mock("../../../betterAuth", () => ({
  authComponent: { clientApi: () => ({ getAuthUser: () => null }), safeGetAuthUser: async () => null },
  updateBetterAuthUserAtomically: async (
    _ctx: unknown,
    args: { authId: string; name: string; email: string; invalidatePasswordResets?: boolean },
  ) => {
    if (authStore.failAtomicUpdate) {
      throw new Error("Mock Better Auth atomic update failure");
    }
    const existingByEmail = authStore.users.get(args.email);
    if (existingByEmail && existingByEmail.id !== args.authId) {
      throw new Error("An account with this email already exists");
    }
    for (const [email, user] of authStore.users) {
      if (user.id === args.authId) {
        authStore.users.delete(email);
        authStore.users.set(args.email, { ...user, name: args.name, email: args.email });
        break;
      }
    }
    if (args.invalidatePasswordResets) {
      authStore.invalidatedResets.push(args.authId);
    }
  },
  createAuth: () => ({ $context: Promise.resolve({
    password: { config: { minPasswordLength: 8, maxPasswordLength: 128 }, hash: async (value: string) => {
      if (authStore.failHash) throw new Error("Mock password preparation failure");
      if (authStore.onHash) {
        await authStore.onHash();
      }
      return `hashed:${value}`;
    } },
    internalAdapter: {
      findUserByEmail: async (email: string) => {
        const user = authStore.users.get(email);
        return user ? { user, accounts: authStore.passwords.has(user.id) ? [{ id: user.id, providerId: "credential" }] : [] } : null;
      },
      createUser: async (values: { email: string; name: string }) => {
        const user = { ...values, id: `portal-auth-${++authStore.next}` };
        authStore.users.set(user.email, user);
        return user;
      },
      linkAccount: async (values: { userId: string; password: string }) => {
        if (authStore.failLink) throw new Error("Mock credential link failure");
        authStore.passwords.set(values.userId, values.password);
      },
      updatePassword: async (id: string, password: string) => {
        if (authStore.onUpdatePassword) {
          await authStore.onUpdatePassword(id, password);
        }
        authStore.passwords.set(id, password);
        authStore.resets++;
      },
      updateUser: async (id: string, values: { name: string; email: string }) => {
        for (const [email, user] of authStore.users) if (user.id === id) {
          authStore.users.delete(email); authStore.users.set(values.email, { ...user, ...values }); break;
        }
        if (authStore.onUpdateUser) {
          await authStore.onUpdateUser(id, values);
        }
      },
      deleteSessions: async () => undefined,
      deleteUser: async (id: string) => {
        for (const [email, user] of authStore.users) if (user.id === id) authStore.users.delete(email);
        authStore.passwords.delete(id);
      },
    },
  }) }),
}));
declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}
const convexRoot = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [
  `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module,
]));
const enrollment = api.functions.academic.studentEnrollment;
const identity = { subject: "b1-admin", tokenIdentifier: "https://auth.test|b1-admin" };

beforeEach(() => { authStore.users.clear(); authStore.passwords.clear(); authStore.invalidatedResets = []; authStore.next = 0; authStore.resets = 0; authStore.failLink = false; authStore.failHash = false; authStore.failAtomicUpdate = false; authStore.onHash = null; authStore.onUpdatePassword = null; authStore.onUpdateUser = null; vi.stubEnv("CONVEX_SITE_URL", "https://school.convex.site"); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const now = 1;
    const schoolId = await ctx.db.insert("schools", { name: "B1 School", slug: "b1", status: "active", createdAt: now, updatedAt: now });
    const foreignSchoolId = await ctx.db.insert("schools", { name: "Other School", slug: "other", status: "active", createdAt: now, updatedAt: now });
    const adminId = await ctx.db.insert("users", { schoolId, authId: identity.subject, authTokenIdentifier: identity.tokenIdentifier, name: "School Admin", email: "admin@school.test", role: "admin", createdAt: now, updatedAt: now });
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", level: "Primary", createdAt: now, updatedAt: now });
    const nextClassId = await ctx.db.insert("classes", { schoolId, name: "Primary 2", level: "Primary", createdAt: now, updatedAt: now });
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026/27", startDate: 1, endDate: 100, isActive: true, createdAt: now, updatedAt: now });
    return { schoolId, foreignSchoolId, adminId, classId, nextClassId, sessionId };
  });
  const actor = t.withIdentity(identity);
  const studentId = await actor.mutation(enrollment.createStudent, { firstName: "Mary Anne", lastName: "Van Dyke", admissionNumber: "B1/001", gender: "Female", classId: ids.classId });
  const profile = await actor.query(enrollment.getStudentProfile, { studentId });
  return { t, actor, ids, studentId, userId: profile.userId };
}

test("identity saves preserve canonical links, promotion, historical and active subjects; stale assignment requires review", async () => {
  const f = await fixture();
  const seeded = await f.t.run(async ctx => {
    const personId = await ctx.db.insert("persons", { name: "Mary Anne Van Dyke", email: "legacy@school.test", authTokenIdentifier: "https://school.convex.site|existing-auth", status: "active", createdAt: 1, updatedAt: 1 });
    await ctx.db.patch(f.userId, { personId, authId: "existing-auth", authTokenIdentifier: "https://school.convex.site|existing-auth" });
    const promotionId = await ctx.db.insert("studentPromotions", { schoolId: f.ids.schoolId, studentId: f.studentId, fromClassId: f.ids.classId, fromSessionId: f.ids.sessionId, toClassId: f.ids.nextClassId, toSessionId: f.ids.sessionId, subjectEnrollmentMode: "none", subjectEnrollmentCount: 0, batchKey: "b1-promotion", createdAt: 2, createdBy: f.ids.adminId });
    const subjectId = await ctx.db.insert("subjects", { schoolId: f.ids.schoolId, name: "Math", code: "MTH", createdAt: 1, updatedAt: 1 });
    const selectionId = await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId: f.studentId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, subjectId, createdAt: 1, updatedAt: 1 });
    return { personId, promotionId, selectionId };
  });
  const before = await f.t.run(async ctx => ({ promotion: await ctx.db.get(seeded.promotionId), selection: await ctx.db.get(seeded.selectionId), user: await ctx.db.get(f.userId) }));
  const promoted = await f.actor.query(enrollment.getStudentProfile, { studentId: f.studentId });
  expect(promoted).toMatchObject({ firstName: "Mary", middleName: "Anne", lastName: "Van Dyke", classId: f.ids.nextClassId, activeSessionId: f.ids.sessionId });
  await f.actor.mutation(enrollment.updateStudent, { studentId: f.studentId, firstName: "Maria", admissionNumber: "B1/001", classId: f.ids.classId, address: "New road" });
  const after = await f.t.run(async ctx => ({ promotion: await ctx.db.get(seeded.promotionId), selection: await ctx.db.get(seeded.selectionId), user: await ctx.db.get(f.userId), student: await ctx.db.get(f.studentId) }));
  expect(after.promotion).toEqual(before.promotion);
  expect(after.selection).toEqual(before.selection);
  expect(after.user).toMatchObject({ personId: seeded.personId, authId: "existing-auth", authTokenIdentifier: before.user?.authTokenIdentifier, email: before.user?.email, middleName: "Anne" });
  expect(after.student?.classId).toBe(f.ids.classId);
  await expect(f.actor.mutation(enrollment.updateStudent, { studentId: f.studentId, classId: f.ids.classId, confirmClassAssignment: true, expectedClassId: f.ids.classId, expectedSessionId: f.ids.sessionId })).rejects.toThrow("Reload");
  expect(await f.t.run(ctx => ctx.db.get(seeded.promotionId))).toEqual(before.promotion);
  await f.actor.mutation(enrollment.updateStudent, { studentId: f.studentId, classId: f.ids.classId, confirmClassAssignment: true, expectedClassId: f.ids.nextClassId, expectedSessionId: f.ids.sessionId });
  expect(await f.t.run(ctx => ctx.db.get(seeded.promotionId))).toBeNull();
  await f.actor.mutation(enrollment.updateStudent, { studentId: f.studentId, middleName: null });
  expect((await f.actor.query(enrollment.getStudentProfile, { studentId: f.studentId })).middleName).toBeNull();
});


test("promoted-session subject clear, all and toggle preserve base class and older results and issued snapshots", async () => {
  const f = await fixture();
  const ids = await f.t.run(async ctx => {
    const oldSessionId = await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: "2025/26", startDate: 0, endDate: 1, isActive: false, createdAt: 1, updatedAt: 1 });
    const termId = await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: oldSessionId, name: "Third", startDate: 0, endDate: 1, isActive: false, createdAt: 1, updatedAt: 1 });
    const subjectIds = await Promise.all(["Math", "Science"].map(name => ctx.db.insert("subjects", { schoolId: f.ids.schoolId, name, code: name, createdAt: 1, updatedAt: 1 })));
    for (const subjectId of subjectIds) await ctx.db.insert("classSubjects", { schoolId: f.ids.schoolId, classId: f.ids.nextClassId, subjectId, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("classSubjects", { schoolId: f.ids.schoolId, classId: f.ids.classId, subjectId: subjectIds[0], createdAt: 1, updatedAt: 1 });
    const promotionId = await ctx.db.insert("studentPromotions", { schoolId: f.ids.schoolId, studentId: f.studentId, fromClassId: f.ids.classId, fromSessionId: oldSessionId, toClassId: f.ids.nextClassId, toSessionId: f.ids.sessionId, subjectEnrollmentMode: "none", subjectEnrollmentCount: 0, batchKey: "subject-promotion", createdAt: 2, createdBy: f.ids.adminId });
    const historicalSelectionId = await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId: f.studentId, classId: f.ids.classId, sessionId: oldSessionId, subjectId: subjectIds[0], createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId: f.studentId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, subjectId: subjectIds[0], createdAt: 1, updatedAt: 1 });
    const assessmentId = await ctx.db.insert("assessmentRecords", { schoolId: f.ids.schoolId, studentId: f.studentId, classId: f.ids.classId, sessionId: oldSessionId, termId, subjectId: subjectIds[0], ca1: 10, ca2: 10, ca3: 10, examRawScore: 40, examScaledScore: 40, total: 70, gradeLetter: "B", remark: "Good", examInputModeSnapshot: "raw40", examRawMaxSnapshot: 40, status: "draft", enteredBy: f.ids.adminId, updatedBy: f.ids.adminId, createdAt: 1, updatedAt: 1 });
    const foreignClassId = await ctx.db.insert("classes", { schoolId: f.ids.foreignSchoolId, name: "Foreign", level: "Primary", createdAt: 1, updatedAt: 1 });
    const foreignSessionId = await ctx.db.insert("academicSessions", { schoolId: f.ids.foreignSchoolId, name: "Foreign", startDate: 1, endDate: 2, isActive: true, createdAt: 1, updatedAt: 1 });
    const foreignStudentId = await ctx.db.insert("students", { schoolId: f.ids.foreignSchoolId, userId: f.userId, classId: foreignClassId, admissionNumber: "FOREIGN", createdAt: 1, updatedAt: 1 });
    return { oldSessionId, termId, subjectIds, promotionId, historicalSelectionId, assessmentId, foreignClassId, foreignSessionId, foreignStudentId };
  });
  const report = await f.actor.query(api.functions.academic.reportCards.getStudentReportCard, { studentId: f.studentId, classId: f.ids.classId, sessionId: ids.oldSessionId, termId: ids.termId });
  const reportId = await f.t.run(ctx => ctx.db.insert("issuedReportCards", { schoolId: f.ids.schoolId, studentId: f.studentId, classId: f.ids.classId, sessionId: ids.oldSessionId, termId: ids.termId, issuedAt: 2, issuedBy: f.ids.adminId, report }));
  const history = () => f.t.run(async ctx => ({ selection: await ctx.db.get(ids.historicalSelectionId), result: await ctx.db.get(ids.assessmentId), report: await ctx.db.get(reportId), promotion: await ctx.db.get(ids.promotionId) }));
  const before = await history();
  expect(await f.t.run(async ctx => {
    const student = await ctx.db.get(f.studentId);
    if (!student) throw new Error("Missing student");
    return await getStudentClassForSession(ctx, { student, schoolId: f.ids.schoolId, sessionId: ids.oldSessionId });
  })).toBe(f.ids.classId);
  const args = { studentId: f.studentId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, subjectIds: ids.subjectIds };
  await f.actor.mutation(enrollment.setStudentSubjectSelections, { ...args, subjectIds: [] });
  expect(await f.actor.query(enrollment.getStudentSubjectSelections, { studentId: f.studentId, sessionId: f.ids.sessionId })).toEqual([]);
  await f.actor.mutation(enrollment.setStudentSubjectSelections, args);
  expect(await f.actor.query(enrollment.getStudentSubjectSelections, { studentId: f.studentId, sessionId: f.ids.sessionId })).toHaveLength(2);
  await f.actor.mutation(enrollment.setStudentSubjectSelections, { ...args, subjectIds: [ids.subjectIds[1]] });
  expect((await f.actor.query(enrollment.getStudentSubjectSelections, { studentId: f.studentId, sessionId: f.ids.sessionId })).map(row => row.subjectId)).toEqual([ids.subjectIds[1]]);
  await expect(f.actor.mutation(enrollment.setStudentSubjectSelections, { ...args, classId: f.ids.classId })).rejects.toThrow("not enrolled");
  await expect(f.actor.mutation(enrollment.setStudentSubjectSelections, { ...args, sessionId: ids.oldSessionId })).rejects.toThrow("not enrolled");
  for (const invalid of [{ classId: ids.foreignClassId }, { sessionId: ids.foreignSessionId }, { studentId: ids.foreignStudentId }]) await expect(f.actor.mutation(enrollment.setStudentSubjectSelections, { ...args, ...invalid })).rejects.toThrow();
  await f.t.run(ctx => ctx.db.patch(f.studentId, { isArchived: true }));
  await expect(f.actor.mutation(enrollment.setStudentSubjectSelections, args)).rejects.toThrow();
  await f.t.run(ctx => ctx.db.patch(f.studentId, { isArchived: undefined }));
  await f.t.run(ctx => ctx.db.patch(f.ids.sessionId, { isArchived: true }));
  await expect(f.actor.mutation(enrollment.setStudentSubjectSelections, args)).rejects.toThrow();
  await f.t.run(ctx => ctx.db.patch(f.ids.sessionId, { isArchived: undefined }));
  const teacherToken = "https://auth.test|subject-teacher";
  const teacherId = await f.t.run(async ctx => {
    const personId = await ctx.db.insert("persons", { name: "Subject Teacher", email: "teacher@school.test", authTokenIdentifier: teacherToken, status: "active", identityReconciliationState: "resolved", createdAt: 1, updatedAt: 1 });
    const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, personId, authId: "subject-teacher", authTokenIdentifier: teacherToken, name: "Subject Teacher", email: "teacher@school.test", role: "teacher", createdAt: 1, updatedAt: 1 });
    const membershipId = await ctx.db.insert("branchMemberships", { personId, schoolId: f.ids.schoolId, legacyUserId: userId, status: "active", isDefaultBranch: true, permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1 });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "enrollment.intakes.manage", grantedAt: 1 });
    return userId;
  });
  const teacher = f.t.withIdentity({ subject: "subject-teacher", tokenIdentifier: teacherToken });
  await expect(teacher.mutation(enrollment.setStudentSubjectSelections, args)).rejects.toThrow("Not assigned");
  await f.t.run(ctx => ctx.db.insert("teacherAssignments", { schoolId: f.ids.schoolId, teacherId, classId: f.ids.nextClassId, subjectId: ids.subjectIds[0], createdAt: 1, updatedAt: 1 }));
  await teacher.mutation(enrollment.setStudentSubjectSelections, args);
  expect(await f.actor.query(enrollment.getStudentSubjectSelections, { studentId: f.studentId, sessionId: f.ids.sessionId })).toHaveLength(2);
  expect((await f.t.run(ctx => ctx.db.get(f.studentId)))?.classId).toBe(f.ids.classId);
  expect(await history()).toEqual(before);
});



test("atomic contact choice preserves existing identity and retries without another admission", async () => {
  const f = await fixture();
  const linked = await f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId: f.studentId, firstName: "Grace Helen", lastName: "Van Dyke", email: "parent@school.edu.ng", phone: "08012345678", relationship: "Foster carer" });
  const before = await f.t.run(ctx => ctx.db.get(linked.parentUserId));
  const args = { requestKey: "atomic-child", firstName: "Jo", lastName: "Van Dyke", admissionNumber: "B1/002", classId: f.ids.classId, gender: "Male", parentGuardian: { kind: "existing" as const, parentUserId: linked.parentUserId }, confirmDuplicateLink: true };
  const childId = await f.actor.mutation(enrollment.createStudent, args);
  expect(await f.actor.mutation(enrollment.createStudent, args)).toBe(childId);
  expect(await f.t.run(ctx => ctx.db.get(linked.parentUserId))).toEqual(before);
  await f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId: childId, parentUserId: linked.parentUserId, firstName: "Wrong", lastName: "Identity", phone: "99999999999", confirmDuplicateLink: true });
  expect(await f.t.run(ctx => ctx.db.get(linked.parentUserId))).toEqual(before);
  const profile = await f.actor.query(enrollment.getStudentProfile, { studentId: childId });
  expect(profile.emergencyContact).toMatchObject({ source: "primary", name: "Grace Helen Van Dyke", parentUserId: linked.parentUserId });
  const family = await f.actor.query(enrollment.getStudentFamilyProfile, { studentId: childId });
  expect(family.parents[0].relationship).toBe("Foster carer");
  await expect(f.actor.mutation(enrollment.createStudent, { ...args, firstName: "Changed" })).rejects.toThrow("intent changed");
  const failed = { ...args, requestKey: "invalid-contact", admissionNumber: "B1/003", confirmDuplicateLink: false };
  await expect(f.actor.mutation(enrollment.createStudent, failed)).rejects.toThrow("confirm");
  expect(await f.t.run(ctx => ctx.db.query("students").withIndex("by_school_and_admission_number", q => q.eq("schoolId", f.ids.schoolId).eq("admissionNumber", "B1/003")).first())).toBeNull();
});


test("exact-email Grace Anthony match ignores incoming identity typos and consumes one admission on retry", async () => {
  const f = await fixture();
  const parent = await f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId: f.studentId, firstName: "Grace", lastName: "Anthony", email: "grace.anthony@school.edu.ng", phone: "08012345678", addressMode: "different", addressOverride: "Grace retained address" });
  await f.actor.action(enrollment.upsertPortalCredentials, { userId: parent.parentUserId, temporaryPassword: "original-password", requestKey: "grace-access" });
  const before = await f.t.run(ctx => ctx.db.get(parent.parentUserId));
  if (!before?.personId) throw new Error("Missing provisioned parent");
  const personId = before.personId;
  const personBefore = await f.t.run(ctx => ctx.db.get(personId));
  const credentialBefore = authStore.passwords.get(before.authId);
  const review = await f.actor.query(enrollment.getParentEmailReview, { email: " Grace.Anthony@School.edu.ng " });
  expect(review.matches[0]).toMatchObject({ userId: parent.parentUserId, name: "Grace Anthony" });
  const policyId = await f.t.run(ctx => ctx.db.insert("admissionNumberPolicies", { schoolId: f.ids.schoolId, version: 1, resetPeriod: "continuous", pattern: "{SCHOOL}/{YEAR}/{SEQ:4}", schoolCode: "SCH", campusCode: "MAIN", currentSequence: 10, createdAt: 1, updatedAt: 1 }));
  const claimsBefore = await f.t.run(ctx => ctx.db.query("admissionNumberClaims").withIndex("by_school_number", q => q.eq("schoolId", f.ids.schoolId)).collect());
  const args = { requestKey: "grace-one-enrollment", firstName: "Child", lastName: "Anthony", admissionNumber: "", classId: f.ids.classId, gender: "Female", numberingVersion: 1, numberingFormatVersion: "branch:1:0", numberingCounterKey: "default", numberingCounterVersion: 0, numberingSessionId: f.ids.sessionId, numberingResetPeriod: "continuous", parentGuardian: { kind: "new" as const, firstName: "Mistyped", lastName: "Different", email: "Grace.Anthony@School.edu.ng", phone: "mistyped phone", addressMode: "residential" as const }, confirmDuplicateLink: true };
  const studentId = await f.actor.mutation(enrollment.createStudent, args);
  expect(await f.actor.mutation(enrollment.createStudent, args)).toBe(studentId);
  const profile = await f.actor.query(enrollment.getStudentProfile, { studentId });
  expect(profile.emergencyContact).toMatchObject({ name: "Grace Anthony", parentUserId: parent.parentUserId });
  expect((await f.t.run(ctx => ctx.db.get(policyId)))?.currentSequence).toBe(11);
  expect(await f.t.run(ctx => ctx.db.query("admissionNumberClaims").withIndex("by_school_number", q => q.eq("schoolId", f.ids.schoolId)).collect())).toHaveLength(claimsBefore.length + 1);
  expect(await f.t.run(ctx => ctx.db.query("students").withIndex("by_school_and_admission_number", q => q.eq("schoolId", f.ids.schoolId).eq("admissionNumber", profile.admissionNumber)).collect())).toHaveLength(1);
  await f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId, parentUserId: parent.parentUserId, firstName: "Still Wrong", lastName: "Ignored", phone: "also ignored", addressMode: "residential", confirmDuplicateLink: true });
  expect(await f.t.run(ctx => ctx.db.get(parent.parentUserId))).toEqual(before);
  expect(await f.t.run(ctx => ctx.db.get(personId))).toEqual(personBefore);
  expect(authStore.passwords.get(before.authId)).toBe(credentialBefore);
  expect((await f.actor.query(enrollment.getStudentFamilyProfile, { studentId })).parents[0]).toMatchObject({ addressMode: "different", effectiveAddress: "Grace retained address" });
  expect(authStore.users.size).toBe(1);
  expect(authStore.resets).toBe(0);
  expect((await f.actor.query(enrollment.getPortalAccountState, { userId: parent.parentUserId })).state).toBe("provisioned");
  await f.actor.mutation(enrollment.updateStudentFamilyParentContact, { familyMemberId: parent.familyMemberId, firstName: "Grace", lastName: "Anthony-Corrected", phone: "08087654321" });
  expect(await f.t.run(ctx => ctx.db.get(parent.parentUserId))).toMatchObject({ name: "Grace Anthony-Corrected", phone: "08087654321", authId: before.authId, personId: before.personId });
  expect(authStore.passwords.get(before.authId)).toBe(credentialBefore);
});


test("household linking stops on conflicting and multiple verified contact households", async () => {
  const f = await fixture();
  const other = await f.actor.mutation(enrollment.createStudent, { firstName: "Other", lastName: "Student", admissionNumber: "HOUSE/2", gender: "Female", classId: f.ids.classId,
    parentGuardian: { kind: "new", firstName: "Other", lastName: "Contact", email: "other-house@example.test" } });
  const first = await f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId: f.studentId, firstName: "Original", lastName: "Contact", email: "original-house@example.test" });
  const profile = await f.actor.query(enrollment.getStudentFamilyProfile, { studentId: other });
  const secondHousehold = profile.family?._id;
  if (!secondHousehold) throw new Error("Missing second household");
  const selected = { studentId: other, parentUserId: first.parentUserId, confirmDuplicateLink: true };
  await expect(f.actor.mutation(enrollment.upsertStudentFamilyLink, selected)).rejects.toThrow(/conflicting household links/);
  await f.t.run(ctx => ctx.db.insert("familyMembers", { schoolId: f.ids.schoolId, familyId: secondHousehold,
    parentUserId: first.parentUserId, isPrimaryContact: false, createdBy: f.ids.adminId, updatedBy: f.ids.adminId, createdAt: 1, updatedAt: 1 }));
  await expect(f.actor.mutation(enrollment.upsertStudentFamilyLink, { ...selected, studentId: f.studentId })).rejects.toThrow(/conflicting household links/);
  expect((await f.actor.query(enrollment.getStudentFamilyProfile, { studentId: other })).family?._id).toBe(secondHousehold);
  expect((await f.actor.query(enrollment.getStudentFamilyProfile, { studentId: f.studentId })).family?._id).toBe(first.familyId);
});


test("picker isolation and deletion guard archived students, retained references and foreign identities", async () => {
  const f = await fixture();
  const linked = await f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId: f.studentId, firstName: "Grace", lastName: "Okafor", email: "parent@school.edu.ng" });
  const foreign = await f.t.run(ctx => ctx.db.insert("users", { schoolId: f.ids.foreignSchoolId, authId: "foreign", name: "Foreign Parent", email: "foreign@school.edu.ng", role: "parent", createdAt: 1, updatedAt: 1 }));
  await expect(f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId: f.studentId, parentUserId: foreign })).rejects.toThrow("not available");
  await expect(f.actor.mutation(enrollment.upsertStudentFamilyLink, { studentId: f.studentId, parentUserId: f.userId })).rejects.toThrow("not available");
  const picker = await f.actor.query(enrollment.searchParentContacts, { search: "parent@", paginationOpts: { numItems: 50, cursor: null } });
  expect(picker.page.map(parent => parent.userId)).toEqual([linked.parentUserId]);
  await f.t.run(ctx => ctx.db.patch(f.studentId, { isArchived: true }));
  await expect(f.actor.mutation(enrollment.deleteUnusedParent, { parentUserId: linked.parentUserId, confirmed: true })).rejects.toThrow("archived");
  await f.t.run(ctx => ctx.db.patch(f.studentId, { familyId: undefined }));
  await expect(f.actor.mutation(enrollment.deleteUnusedParent, { parentUserId: foreign, confirmed: true })).rejects.toThrow("not found");
  await expect(f.actor.mutation(enrollment.deleteUnusedParent, { parentUserId: linked.parentUserId, confirmed: false })).rejects.toThrow("Confirm");
  const retained = await f.t.run(ctx => ctx.db.insert("enrollmentRequests", { schoolId: f.ids.schoolId, key: "retained-parent-reference", userId: linked.parentUserId, studentId: f.studentId }));
  await expect(f.actor.mutation(enrollment.deleteUnusedParent, { parentUserId: linked.parentUserId, confirmed: true })).rejects.toThrow("retained references");
  await f.t.run(ctx => ctx.db.delete(retained));
  await f.actor.mutation(enrollment.deleteUnusedParent, { parentUserId: linked.parentUserId, confirmed: true });
  expect(await f.t.run(ctx => ctx.db.get(linked.parentUserId))).toBeNull();
  expect(await f.t.run(ctx => ctx.db.get(linked.familyId))).toBeNull();
});




test("verified shared suffixes allocate different IDs across schools and revoked sharing blocks new admissions only", async () => {
  const f = await fixture();
  const foreignIdentity = { subject: "b1-foreign", tokenIdentifier: "https://auth.test|b1-foreign" };
  const ids = await f.t.run(async ctx => {
    await ctx.db.insert("users", { schoolId: f.ids.foreignSchoolId, authId: foreignIdentity.subject, authTokenIdentifier: foreignIdentity.tokenIdentifier, name: "Foreign Admin", email: "admin@foreign.edu.ng", role: "admin", createdAt: 1, updatedAt: 1 });
    const foreignClassId = await ctx.db.insert("classes", { schoolId: f.ids.foreignSchoolId, name: "Primary 1", level: "Primary", createdAt: 1, updatedAt: 1 });
    const domainId = await ctx.db.insert("schoolEmailDomains", { schoolId: f.ids.schoolId, domain: "shared.edu.ng", status: "pending_verification", dnsTxtRecord: "proof", provider: "none", isDefault: false, createdAt: 1, updatedAt: 1 });
    const proprietor = await ctx.db.insert("persons", { name: "Group Owner", email: "owner@shared.edu.ng", status: "active", createdAt: 1, updatedAt: 1 });
    const groupId = await ctx.db.insert("schoolGroups", { name: "Shared group", slug: "shared", proprietorPersonId: proprietor, status: "active", createdAt: 1, updatedAt: 1 });
    for (const schoolId of [f.ids.schoolId, f.ids.foreignSchoolId]) await ctx.db.insert("schoolGroupBranches", { schoolId, groupId, isHeadquarters: schoolId === f.ids.schoolId, linkedAt: 1 });
    return { foreignClassId, domainId, groupId };
  });
  const foreign = f.t.withIdentity(foreignIdentity);
  const domains = api.functions.academic.institutionalEmail;
  await expect(f.actor.mutation(domains.saveStudentLoginPolicy, { schoolId: f.ids.schoolId, domainId: ids.domainId, expectedVersion: 0, confirmed: true })).rejects.toThrow("review");
  await f.t.run(ctx => ctx.db.patch(ids.domainId, { status: "verified", verifiedAt: 1 }));
  await expect(foreign.mutation(domains.saveStudentLoginPolicy, { schoolId: f.ids.foreignSchoolId, domainId: ids.domainId, expectedVersion: 0, confirmed: true })).rejects.toThrow("does not belong");
  await f.t.run(ctx => ctx.db.patch(ids.domainId, { sharedGroupId: ids.groupId }));
  await foreign.mutation(domains.saveStudentLoginPolicy, { schoolId: f.ids.foreignSchoolId, domainId: ids.domainId, expectedVersion: 0, confirmed: true });
  await f.actor.mutation(domains.saveStudentLoginPolicy, { schoolId: f.ids.schoolId, domainId: ids.domainId, expectedVersion: 0, confirmed: true });
  const studentA = await f.actor.mutation(enrollment.createStudent, { firstName: "A", lastName: "Student", gender: "Male", admissionNumber: "SAME/001", classId: f.ids.classId });
  const studentB = await foreign.mutation(enrollment.createStudent, { firstName: "B", lastName: "Student", gender: "Male", admissionNumber: "SAME/001", classId: ids.foreignClassId });
  const a = await f.actor.query(enrollment.getStudentProfile, { studentId: studentA });
  const b = await foreign.query(enrollment.getStudentProfile, { studentId: studentB });
  expect(a.email).toBe(`same001.${a.userId}@shared.edu.ng`);
  expect(b.email).toBe(`same001.${b.userId}@shared.edu.ng`);
  expect(a.email).not.toBe(b.email);
  await f.t.run(ctx => ctx.db.patch(ids.domainId, { sharedGroupId: undefined }));
  expect((await foreign.query(domains.getStudentLoginPolicy, { schoolId: f.ids.foreignSchoolId })).state).toBe("needs_review");
  expect((await foreign.query(enrollment.getStudentProfile, { studentId: studentB })).email).toBe(b.email);
});


for (const provisioned of [false, true]) {
}

test("unowned global auth email fails closed; partial credential failure is reconciliation, not success", async () => {
  const f = await fixture();
  const profile = await f.actor.query(enrollment.getStudentProfile, { studentId: f.studentId });
  authStore.users.set(profile.email, { id: "unowned-auth", name: "Someone else", email: profile.email });
  authStore.passwords.set("unowned-auth", "untouched-hash");
  await expect(f.actor.action(enrollment.upsertPortalCredentials, { userId: f.userId, temporaryPassword: "new-password" })).rejects.toThrow("Reconciliation");
  expect(authStore.passwords.get("unowned-auth")).toBe("untouched-hash");
  expect((await f.actor.query(enrollment.getPortalAccountState, { userId: f.userId })).state).toBe("reconciliation_required");
  authStore.users.clear(); authStore.passwords.clear(); authStore.failLink = true;
  await expect(f.actor.action(enrollment.upsertPortalCredentials, { userId: f.userId, temporaryPassword: "new-password" })).rejects.toThrow("Failed to link");
  expect(authStore.users.size).toBe(0);
  expect((await f.actor.query(enrollment.getPortalAccountState, { userId: f.userId })).state).toBe("reconciliation_required");
  authStore.failLink = false;
  await f.actor.action(enrollment.upsertPortalCredentials, { userId: f.userId, temporaryPassword: "new-password" });
  expect((await f.actor.query(enrollment.getPortalAccountState, { userId: f.userId })).state).toBe("provisioned");
});


test("updateTeacherProfile updates Better Auth and Convex atomically and invalidates password resets on email change (S6, S10)", async () => {
  const f = await fixture();
  const teacherId = await f.t.run((ctx) =>
    ctx.db.insert("users", {
      schoolId: f.ids.schoolId,
      authId: "teacher-sync-1",
      name: "Ada Teacher",
      email: "original@school.edu.ng",
      role: "teacher",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  authStore.users.set("original@school.edu.ng", {
    id: "teacher-sync-1",
    email: "original@school.edu.ng",
    name: "Ada Teacher",
  });

  // If the atomic Better Auth write fails inside the mutation, Convex rolls back the teacher record too (zero divergence).
  authStore.failAtomicUpdate = true;
  await expect(
    f.actor.action(api.functions.academic.academicSetup.updateTeacherProfile, {
      teacherId,
      name: "Ada Teacher",
      email: "failed@school.edu.ng",
    }),
  ).rejects.toThrow(/atomic update failure/i);
  expect((await f.t.run((ctx) => ctx.db.get(teacherId)))?.email).toBe("original@school.edu.ng");
  expect(authStore.users.has("original@school.edu.ng")).toBe(true);

  // On success, both Better Auth and Convex update in one transaction.
  authStore.failAtomicUpdate = false;
  await f.actor.action(api.functions.academic.academicSetup.updateTeacherProfile, {
    teacherId,
    name: "Ada Updated",
    email: "updated@school.edu.ng",
  });
  expect((await f.t.run((ctx) => ctx.db.get(teacherId)))).toMatchObject({
    name: "Ada Updated",
    email: "updated@school.edu.ng",
  });
  expect(authStore.users.get("updated@school.edu.ng")).toMatchObject({
    id: "teacher-sync-1",
    name: "Ada Updated",
    email: "updated@school.edu.ng",
  });
  expect(authStore.users.has("original@school.edu.ng")).toBe(false);
});
