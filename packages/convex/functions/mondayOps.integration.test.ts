import { convexTest } from "convex-test";
import type { FunctionReturnType } from "convex/server";
import { expect, test, vi } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../_generated/api";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import type { PermissionCapability } from "./academic/rbac";
import { seedReviewedTenantOperatorWithCapabilities } from "./academic/__tests__/securityFixtures";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"])).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module,
  ]),
);
const maintenance = api.functions.maintenance;
const timetable = api.functions.classTimetable;
const payroll = api.functions.payroll;
const finance = api.functions.opsFinance;
const agent = api.functions.agentCover;
const credentials = api.functions.agentCoverCredentials;
const rateModules = import.meta.glob("../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const page = { paginationOpts: { cursor: null, numItems: 10 } };
const day = "2026-12-07";
const dates = { createdAt: 1, updatedAt: 1 };

async function fixture() {
  const t = convexTest(schema, modules);
  const schoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "School", slug: "school", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates }));
  const otherSchoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "Other School", slug: "other", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates }));
  async function actor(subject: string, capabilities: PermissionCapability[], options?: { role?: "teacher"; schoolId?: Id<"schools"> }) {
    const issuer = "https://legacy-auth.test";
    const tokenIdentifier = `${issuer}|${subject}`;
    const { memberships: [membership] } = await t.run((ctx) =>
      seedReviewedTenantOperatorWithCapabilities(ctx, [options?.schoolId ?? schoolId], tokenIdentifier, capabilities, options));
    return { session: t.withIdentity({ subject, issuer, tokenIdentifier }), ...membership };
  }
  async function classSubject(name: string) {
    return t.run(async (ctx) => {
      const classId = await ctx.db.insert("classes", { schoolId, name, level: "Primary", ...dates });
      const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Mathematics", code: `M-${name}`, ...dates });
      await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, ...dates });
      return { schoolId, day, classId, subjectId };
    });
  }
  return { t, schoolId, otherSchoolId, actor, classSubject };
}

test("vendor history survives archive, work-order changes are versioned, and revocation blocks replay", async () => {
  const f = await fixture();
  const manager = await f.actor("maintenance", ["ops.maintenance.manage"]);
  const inventory = await f.actor("inventory", ["ops.inventory.manage"]);
  const other = await f.actor("other", ["ops.maintenance.manage"], { schoolId: f.otherSchoolId });
  const { session } = manager;
  const scope = { schoolId: f.schoolId };
  const fields = { ...scope, expectedVersion: 0, name: "Generator engineer", service: "Generator repairs", archived: false };
  await expect(session.query(maintenance.previewSaveVendor, fields)).resolves.toMatchObject({ current: null, next: { version: 1 } });
  await expect(session.query(maintenance.listVendors, { ...scope, archived: false, ...page })).resolves.toMatchObject({ page: [] });
  await expect(inventory.session.mutation(maintenance.saveVendor, { ...fields, idempotencyKey: "vendor" })).rejects.toThrow("permission");
  const { vendorId } = await session.mutation(maintenance.saveVendor, { ...fields, idempotencyKey: "vendor" });
  const request = { ...scope, vendorId, idempotencyKey: "open", description: "Replace starter motor" };
  await expect(other.session.mutation(maintenance.openWorkOrder, { ...request, schoolId: other.schoolId })).rejects.toThrow("Vendor not found");
  const { workOrderId } = await session.mutation(maintenance.openWorkOrder, request);
  const completed = { ...scope, workOrderId, expectedVersion: 1, status: "completed", reason: "Tested under load" } as const;
  await expect(session.query(maintenance.previewChangeWorkOrderStatus, completed)).resolves.toMatchObject({ current: { status: "open" }, nextStatus: "completed" });
  await session.mutation(maintenance.changeWorkOrderStatus, { ...completed, idempotencyKey: "finish" });
  await expect(session.mutation(maintenance.changeWorkOrderStatus, { ...completed, status: "cancelled", idempotencyKey: "stale" })).rejects.toThrow("changed");
  await session.mutation(maintenance.saveVendor, { ...fields, vendorId, expectedVersion: 1, archived: true, idempotencyKey: "archive" });
  await expect(session.mutation(maintenance.openWorkOrder, { ...request, idempotencyKey: "new" })).rejects.toThrow("Restore this vendor");
  await expect(session.query(maintenance.listWorkOrderHistory, { ...scope, workOrderId, ...page })).resolves.toMatchObject({
    page: [{ status: "completed", reason: "Tested under load" }, { status: "open" }],
  });
  await expect(session.mutation(maintenance.openWorkOrder, request)).resolves.toEqual({ workOrderId, replayed: true });
  await expect(session.mutation(maintenance.openWorkOrder, { ...request, description: "Different repair" })).rejects.toThrow("different request");
  await expect(f.t.run((ctx) => ctx.db.query("auditEvents").collect())).resolves.toHaveLength(4);
  await f.t.run((ctx) => ctx.db.patch(manager.membershipId, { status: "suspended" }));
  await expect(session.mutation(maintenance.openWorkOrder, request)).rejects.toThrow("active membership");
});

test("timetable period lookup checks permission, branch and term ownership", async () => {
  const { t, schoolId, otherSchoolId, actor } = await fixture();
  const scheduler = await actor("scheduler", ["academic.timetables.manage"]);
  const teacher = await actor("teacher", [], { role: "teacher" });
  const { sessionId, termId, otherSession, otherTerm } = await t.run(async ctx => {
    const period = { startDate: 100, endDate: 200, isActive: true, ...dates };
    const sessionId = await ctx.db.insert("academicSessions", { ...period, schoolId, name: "School year" });
    const otherSession = await ctx.db.insert("academicSessions", { ...period, schoolId: otherSchoolId, name: "Other year" });
    const termId = await ctx.db.insert("academicTerms", { ...period, schoolId, sessionId, name: "First term" });
    const otherTerm = await ctx.db.insert("academicTerms", { ...period, schoolId: otherSchoolId, sessionId: otherSession, name: "Other term" });
    return { sessionId, termId, otherSession, otherTerm };
  });
  const query = timetable.getTimetableClassPeriod;
  const valid = { schoolId, selection: { sessionId, termId } };
  await expect(scheduler.session.query(query, valid)).resolves.toEqual({
    sessionId, termId, sessionName: "School year", termName: "First term", startDate: 100, endDate: 200,
  });
  await expect(scheduler.session.query(query, { schoolId })).resolves.toMatchObject({ sessionId, termId });
  for (const selection of [{ sessionId, termId: otherTerm }, { sessionId: otherSession, termId: otherTerm }, { sessionId: "invalid", termId }]) {
    await expect(scheduler.session.query(query, { schoolId, selection })).resolves.toBeNull();
  }
  await expect(teacher.session.query(query, valid)).rejects.toThrow("permission");
});

test("a timetable-only scheduler gets scoped display labels without staff directory access", async () => {
  const f = await fixture();
  const { session } = await f.actor("scheduler", ["academic.timetables.manage"]);
  const teacher = await f.actor("teacher", [], { role: "teacher" });
  await f.actor("foreign-teacher", [], { schoolId: f.otherSchoolId, role: "teacher" });
  const { schoolId, classId, subjectId } = await f.classSubject("Primary 1");
  await f.t.run(ctx => ctx.db.patch(schoolId, { timezone: "Africa/Accra" }));
  expect(await session.query(timetable.getTimetableOptions, { schoolId })).toEqual({
    timezone: "Africa/Accra", classes: [{ id: classId, label: "Primary 1" }],
    limits: { classes: false },
  });
  expect((await session.query(timetable.listTimetableTeachers, { schoolId, ...page })).page).toEqual([
    { id: teacher.userId, label: "Reviewed Operator" },
  ]);
  expect(await session.query(timetable.getTimetableTeacher, { schoolId, teacherId: teacher.userId })).toEqual({ id: teacher.userId, label: "Reviewed Operator" });
  expect(await session.query(timetable.listTimetableSubjects, { schoolId, classId })).toEqual({
    options: [{ id: subjectId, label: "Mathematics" }], limitReached: false,
  });
  await expect(session.query(api.functions.academic.academicSetup.listTeachers, { schoolId })).rejects.toThrow();
  await expect(teacher.session.query(timetable.getTimetableOptions, { schoolId })).rejects.toThrow("permission");
  await expect(teacher.session.query(timetable.listTimetableTeachers, { schoolId, ...page })).rejects.toThrow("permission");
  await expect(teacher.session.query(timetable.getTimetableTeacher, { schoolId, teacherId: teacher.userId })).rejects.toThrow("permission");
  await expect(teacher.session.query(timetable.listTimetableSubjects, { schoolId, classId })).rejects.toThrow("permission");
  const slot = { schoolId, day, classId, subjectId, teacherId: teacher.userId, expectedVersion: 0, startMinute: 540, endMinute: 600, cancelled: false };
  const { slotId } = await session.mutation(timetable.saveSlot, { ...slot, idempotencyKey: "scoped-label-slot" });
  const absenceArgs = { schoolId, day, teacherId: teacher.userId };
  const absenceId = await f.t.run(ctx => ctx.db.insert("teacherAbsenceDays", {
    ...absenceArgs, absent: true, version: 1, startMinute: 540, endMinute: 600, reasonCategory: "sick", reasonNote: "Private note",
  }));
  expect((await session.query(timetable.listDaySlots, { schoolId, day, ...page })).page).toMatchObject([{
    _id: slotId, classLabel: "Primary 1", subjectLabel: "Mathematics", teacherLabel: "Reviewed Operator", coverTeacherLabel: null, needsCover: true,
  }]);
  const publicAbsence = { ...absenceArgs, _id: absenceId, _creationTime: expect.any(Number), absent: true, version: 1, teacherLabel: "Reviewed Operator" };
  expect((await session.query(timetable.listDayAbsences, { schoolId, day, ...page })).page).toEqual([publicAbsence]);
  expect(await session.query(timetable.getTeacherDayAbsence, absenceArgs)).toEqual(publicAbsence);
});

test("teacher pages skip unrelated members and exclude teachers without active canonical school access", async () => {
  const f = await fixture();
  const { session } = await f.actor("scheduler", ["academic.timetables.manage"]);
  const { schoolId } = f;
  await f.t.run(async ctx => {
    for (let i = 0; i < 625; i++) {
      const email = `student-${i}@example.invalid`;
      const personId = await ctx.db.insert("persons", { ...dates, email, name: "Student", status: "active" });
      const legacyUserId = await ctx.db.insert("users", { ...dates, personId, email, name: "Student", schoolId, role: "student", authId: email });
      await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId, status: "active", isDefaultBranch: true, joinedAt: 1, updatedAt: 1 });
    }
  });
  const suspended = await f.actor("suspended", [], { role: "teacher" });
  const archived = await f.actor("archived", [], { role: "teacher" });
  const departed = await f.actor("departed", [], { role: "teacher" });
  const foreign = await f.actor("foreign", [], { schoolId: f.otherSchoolId, role: "teacher" });
  const eligible = await f.actor("eligible", [], { role: "teacher" });
  await f.t.run(async ctx => {
    await ctx.db.patch(suspended.membershipId, { status: "suspended" });
    await ctx.db.patch(archived.userId, { isArchived: true });
    await ctx.db.patch(departed.userId, { employmentStatus: "departed" });
  });
  const teachers = [];
  let cursor: string | null = null;
  let done = false;
  for (let i = 0; i < 5 && !done; i++) {
    const result: FunctionReturnType<typeof timetable.listTimetableTeachers> = await session.query(timetable.listTimetableTeachers, {
      schoolId, paginationOpts: { cursor, numItems: 1 },
    });
    teachers.push(...result.page);
    cursor = result.continueCursor;
    done = result.isDone;
  }
  expect(done).toBe(true);
  expect(teachers).toEqual([{ id: eligible.userId, label: "Reviewed Operator" }]);
  for (const actor of [suspended, archived, departed, foreign]) {
    await expect(session.query(timetable.getTimetableTeacher, { schoolId, teacherId: actor.userId })).resolves.toBeNull();
  }
});

test("manual cover respects partial absence edges, rechecks substitutes and can remove invalid cover", async () => {
  const f = await fixture();
  const { session } = await f.actor("scheduler", ["academic.timetables.manage"]);
  const primary = await f.actor("primary", [], { role: "teacher" });
  const substitute = await f.actor("substitute", [], { role: "teacher" });
  const scope = await f.classSubject("Primary 1");
  const { schoolId } = scope;
  const lesson = { ...scope, teacherId: primary.userId, expectedVersion: 0, cancelled: false };
  const { slotId: first } = await session.mutation(timetable.saveSlot, { ...lesson, startMinute: 540, endMinute: 600, idempotencyKey: "first" });
  const { slotId: second } = await session.mutation(timetable.saveSlot, { ...lesson, startMinute: 600, endMinute: 660, idempotencyKey: "second" });
  const [primaryAbsence, substituteAbsence] = await f.t.run(async ctx => {
    const marked = { schoolId, day, absent: true, version: 1, reasonCategory: "sick", reasonNote: "Confidential" } as const;
    return [await ctx.db.insert("teacherAbsenceDays", { ...marked, teacherId: primary.userId, startMinute: 550, endMinute: 600 }),
      await ctx.db.insert("teacherAbsenceDays", { ...marked, teacherId: substitute.userId, startMinute: 600, endMinute: 650 })];
  });
  const needsCover = async () => (await session.query(timetable.listDaySlots, { schoolId, day, ...page })).page.map(slot => [slot._id, slot.needsCover]);
  expect(await needsCover()).toEqual([[first, true], [second, false]]);
  const assign = { schoolId, slotId: first, expectedVersion: 1, coverTeacherId: substitute.userId };
  const unaffected = { ...assign, slotId: second };
  await expect(session.query(timetable.previewAssignCover, unaffected)).rejects.toThrow("lesson affected by an absence");
  await expect(session.mutation(timetable.assignCover, { ...unaffected, idempotencyKey: "unaffected" })).rejects.toThrow("lesson affected by an absence");
  await expect(session.query(timetable.previewAssignCover, assign)).resolves.toMatchObject({ conflicts: [] });
  await f.t.run(ctx => ctx.db.patch(substituteAbsence, { startMinute: 599, version: 2 }));
  await expect(session.query(timetable.previewAssignCover, assign)).rejects.toThrow("unavailable during the lesson");
  const assigned = { ...assign, idempotencyKey: "assign" };
  await expect(session.mutation(timetable.assignCover, assigned)).rejects.toThrow("unavailable during the lesson");
  await f.t.run(ctx => ctx.db.patch(substituteAbsence, { startMinute: 600, version: 3 }));
  await expect(session.mutation(timetable.assignCover, assigned)).resolves.toEqual({ slotId: first, replayed: false });
  expect(await needsCover()).toEqual([[first, false], [second, false]]);
  await f.t.run(ctx => ctx.db.patch(substituteAbsence, { startMinute: 599, version: 4 }));
  expect(await needsCover()).toEqual([[first, true], [second, false]]);
  await f.t.run(ctx => ctx.db.patch(substituteAbsence, { startMinute: undefined, endMinute: undefined, version: 5 }));
  expect(await needsCover()).toEqual([[first, true], [second, false]]);
  await f.t.run(ctx => ctx.db.patch(primaryAbsence, { startMinute: 600, endMinute: 650, version: 2 }));
  expect(await needsCover()).toEqual([[first, false], [second, true]]);
  const remove = { ...assign, expectedVersion: 2, coverTeacherId: null };
  await expect(session.query(timetable.previewAssignCover, remove)).resolves.toMatchObject({ conflicts: [] });
  await expect(session.mutation(timetable.assignCover, { ...remove, idempotencyKey: "remove" })).resolves.toEqual({ slotId: first, replayed: false });
  const redacted = { _id: primaryAbsence, _creationTime: expect.any(Number), schoolId, day, teacherId: primary.userId,
    absent: true, version: 2, teacherLabel: "Reviewed Operator" };
  expect(await session.query(timetable.getTeacherDayAbsence, { schoolId, day, teacherId: primary.userId })).toEqual(redacted);
  expect((await session.query(timetable.listDayAbsences, { schoolId, day, ...page })).page).toContainEqual(redacted);
  await expect(session.query(timetable.previewSetTeacherAbsence, { schoolId, day, teacherId: primary.userId, expectedVersion: 2, absent: false }))
    .resolves.toMatchObject({ affectedSlotIds: [second], conflicts: [] });
});

test("absence and cover previews find exact conflicts and stale slot commands cannot overwrite newer decisions", async () => {
  const f = await fixture();
  const { session } = await f.actor("scheduler", ["academic.timetables.manage"]);
  const teacher = await f.actor("teacher", [], { role: "teacher" });
  const cover = await f.actor("cover", [], { role: "teacher" });
  const foreignTeacher = await f.actor("foreign", [], { role: "teacher", schoolId: f.otherSchoolId });
  const primary = await f.classSubject("Primary 1");
  const secondary = await f.classSubject("Primary 2");
  const slot = { ...primary, teacherId: teacher.userId, expectedVersion: 0, startMinute: 540, endMinute: 600, cancelled: false };
  await expect(session.query(timetable.previewSaveSlot, { ...slot, teacherId: foreignTeacher.userId })).rejects.toThrow("active teacher");
  await expect(session.query(timetable.previewSaveSlot, { ...slot, day: "2026-02-31" })).rejects.toThrow("valid school day");
  const { slotId } = await session.mutation(timetable.saveSlot, { ...slot, idempotencyKey: "slot" });
  const overlap = { ...slot, teacherId: cover.userId };
  await expect(session.query(timetable.previewSaveSlot, overlap)).resolves.toMatchObject({ conflicts: [slotId] });
  await expect(session.mutation(timetable.saveSlot, { ...overlap, idempotencyKey: "overlap" })).rejects.toThrow("already has a slot");
  const otherSlot = { ...slot, ...secondary, teacherId: cover.userId };
  const { slotId: otherSlotId } = await session.mutation(timetable.saveSlot, { ...otherSlot, idempotencyKey: "other-slot" });
  const absence = { schoolId: f.schoolId, day, teacherId: teacher.userId, absent: true, expectedVersion: 0 };
  await expect(session.query(timetable.previewSetTeacherAbsence, absence)).resolves.toMatchObject({ affectedSlotIds: [slotId], conflicts: [] });
  await session.mutation(timetable.setTeacherAbsence, { ...absence, idempotencyKey: "absence" });
  await expect(session.query(timetable.listDaySlots, { schoolId: f.schoolId, day, ...page })).resolves.toMatchObject({
    page: [{ _id: slotId, needsCover: true }, { _id: otherSlotId, needsCover: false }],
  });
  const assignment = { schoolId: f.schoolId, slotId, expectedVersion: 1, coverTeacherId: cover.userId };
  await expect(session.query(timetable.previewAssignCover, assignment)).resolves.toMatchObject({ conflicts: [otherSlotId] });
  await expect(session.mutation(timetable.assignCover, { ...assignment, idempotencyKey: "cover" })).rejects.toThrow("already has a slot");
  await session.mutation(timetable.saveSlot, { ...otherSlot, slotId: otherSlotId, expectedVersion: 1, cancelled: true, idempotencyKey: "cancel" });
  await session.mutation(timetable.assignCover, { ...assignment, idempotencyKey: "cover" });
  await expect(session.mutation(timetable.saveSlot, { ...slot, slotId, expectedVersion: 1, cancelled: true, idempotencyKey: "stale" })).rejects.toThrow("changed");
  await f.t.run((ctx) => ctx.db.patch(cover.userId, { employmentStatus: "departed" }));
  await expect(session.query(timetable.listDaySlots, { schoolId: f.schoolId, day, ...page })).resolves.toMatchObject({
    page: [{ _id: slotId, coverTeacherId: cover.userId, needsCover: true }, { _id: otherSlotId, cancelled: true }],
  });
  const withdraw = { ...absence, expectedVersion: 1, absent: false };
  await expect(session.query(timetable.previewSetTeacherAbsence, withdraw)).resolves.toMatchObject({ conflicts: [slotId] });
  await expect(session.mutation(timetable.setTeacherAbsence, { ...withdraw, idempotencyKey: "withdraw" })).rejects.toThrow("Remove the affected cover");
  await session.mutation(timetable.assignCover, { ...assignment, expectedVersion: 2, coverTeacherId: null, idempotencyKey: "remove-cover" });
  await session.mutation(timetable.setTeacherAbsence, { ...withdraw, idempotencyKey: "withdraw" });
  await expect(session.query(timetable.listDaySlots, { schoolId: f.schoolId, day, ...page })).resolves.toMatchObject({
    page: [{ _id: slotId, needsCover: false }, { _id: otherSlotId, cancelled: true }],
  });
  await expect(teacher.session.query(timetable.listDayAbsences, { schoolId: f.schoolId, day, ...page })).rejects.toThrow("permission");
});

test("inactive matches do not crowd active payees out of the payroll search", async () => {
  const f = await fixture();
  const manager = await f.actor("preparer", ["finance.payroll.manage"]);
  const reviewer = await f.actor("reviewer", ["finance.payroll.approve"]);
  const scope = { schoolId: f.schoolId, name: "Adanna" };
  const driver = await f.t.run(async (ctx) => {
    const staff = { schoolId: f.schoolId, role: "staff" as const, ...dates };
    await ctx.db.insert("users", { ...staff, role: "teacher", name: "Adanna Teacher", email: "teacher@school.test", authId: "teacher" });
    for (let i = 0; i < 40; i++) {
      const inactive = i % 2 ? { isArchived: true } : { employmentStatus: "departed" as const };
      await ctx.db.insert("users", { ...staff, ...inactive, name: "Adanna", email: `inactive-${i}@school.test`, authId: `inactive-${i}` });
    }
    await ctx.db.insert("users", { ...staff, schoolId: f.otherSchoolId, name: "Adanna Other", email: "other@school.test", authId: "other" });
    return ctx.db.insert("users", { ...staff, name: "Adanna Driver", email: "driver@school.test", authId: "driver" });
  });
  await expect(manager.session.query(payroll.searchPayees, { ...scope, payeeKind: "bus_driver" })).resolves.toEqual([
    { userId: driver, name: "Adanna Driver", role: "staff" },
  ]);
  await expect(reviewer.session.query(payroll.searchPayees, { ...scope, payeeKind: "staff" })).rejects.toThrow("permission");
});

test("payroll posts to OpEx once after separate review, and reverses without exposing individual pay to expense readers", async () => {
  const f = await fixture();
  const submitter = (await f.actor("preparer", ["finance.payroll.manage", "finance.payroll.approve", "academic.timetables.manage"])).session;
  const reviewer = (await f.actor("reviewer", ["finance.payroll.approve", "finance.reports.view"])).session;
  const reports = (await f.actor("reports", ["finance.reports.view", "finance.operating_expenses.manage"])).session;
  const teacher = await f.actor("teacher", [], { role: "teacher" });
  const scope = { schoolId: f.schoolId };
  await submitter.mutation(timetable.setTeacherAbsence, { ...scope, day, teacherId: teacher.userId, expectedVersion: 0, absent: true, idempotencyKey: "absence" });
  const obligation = { ...scope, payeeUserId: teacher.userId, payeeKind: "staff", periodStartDay: "2026-12-01",
    periodEndDay: "2026-12-31", currency: "NGN", amountMinor: 103_501, reason: "Agreed salary" } as const;
  const monthly = { ...scope, monthKey: "2026-12" };
  await expect(submitter.query(payroll.previewSubmitObligation, obligation)).resolves.toMatchObject({ fields: { teacherAbsenceDays: [day] }, conflicts: [] });
  const { obligationId } = await submitter.mutation(payroll.submitObligation, { ...obligation, idempotencyKey: "submit" });
  await expect(submitter.query(payroll.previewSubmitObligation, obligation)).resolves.toMatchObject({ conflicts: [obligationId] });
  await expect(reports.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({ totalMinor: 0 });
  await expect(reports.query(payroll.listObligations, { ...monthly, ...page })).rejects.toThrow("permission");

  const review = { ...scope, obligationId, expectedVersion: 1, decision: "approve", reason: "Checked employment record" } as const;
  await expect(submitter.mutation(payroll.reviewObligation, { ...review, idempotencyKey: "approve" })).rejects.toThrow("Another reviewer");
  await expect(reviewer.query(payroll.previewReviewObligation, review)).resolves.toMatchObject({ expenseChangeMinor: 103_501 });
  const decisions = await Promise.all(["approve", "approve"].map((idempotencyKey) =>
    reviewer.mutation(payroll.reviewObligation, { ...review, idempotencyKey }),
  ));
  expect(decisions.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
  await expect(reviewer.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({ includesPayroll: true, totalsMinor: { staff: 103_501 }, totalMinor: 103_501 });
  await expect(reports.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({ includesPayroll: false, totalsMinor: { staff: 0 }, totalMinor: 0 });
  await expect(reports.query(finance.listOperatingExpenseEntries, { ...monthly, ...page })).resolves.toMatchObject({ page: [] });
  const entryId = await f.t.run(async (ctx) => (await ctx.db.get(obligationId))?.decision?.expenseEntryId);
  if (!entryId) throw new Error("Missing posted expense");
  await expect(reports.mutation(finance.voidOperatingExpense, { ...scope, entryId, reason: "Do not bypass payroll", idempotencyKey: "void" })).rejects.toThrow("through payroll");

  const reversal = { ...scope, obligationId, expectedVersion: 2, reason: "Private correction narrative" };
  await expect(reviewer.query(payroll.previewReverseObligation, reversal)).resolves.toMatchObject({ expenseChangeMinor: -103_501 });
  await reviewer.mutation(payroll.reverseObligation, { ...reversal, idempotencyKey: "reverse" });
  await expect(reviewer.mutation(payroll.reverseObligation, { ...reversal, idempotencyKey: "repeat" })).rejects.toThrow("changed");
  await expect(reviewer.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({ totalMinor: 0 });
  await expect(f.t.run(async (ctx) => (await ctx.db.query("operatingExpenseEntries").collect()).map(({ amountMinor, description, reversesEntryId }) => ({ amountMinor, description, reversesEntryId })))).resolves.toEqual([
    { amountMinor: 103_501, description: "Approved payroll obligation", reversesEntryId: undefined },
    { amountMinor: -103_501, description: "Reversed payroll obligation", reversesEntryId: entryId },
  ]);
  await expect(submitter.query(payroll.previewSubmitObligation, obligation)).resolves.toMatchObject({ conflicts: [] });
});

test("the external Class Cover pilot is off by default and approved proposals use the current human's authority", async () => {
  const f = await fixture();
  f.t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const scheduler = await f.actor("scheduler", ["academic.timetables.manage"]);
  const reviewer = await f.actor("reviewer", ["academic.timetables.manage"]);
  const tenantNeighbor = await f.actor("neighbor", ["academic.timetables.manage"], { schoolId: f.otherSchoolId });
  const teacher = await f.actor("teacher", [], { role: "teacher" });
  const substitute = await f.actor("substitute", [], { role: "teacher" });
  const timetableScope = await f.classSubject("Primary 1");
  const scope = { schoolId: f.schoolId };
  const issue = { ...scope, label: "Class Cover pilot", idempotencyKey: "issue" };
  const endpoint = "/api/v2/agent/class-cover";
  vi.stubEnv("MELO_AGENT_COVER_ENABLED", "");
  try {
    await expect(reviewer.session.query(agent.getPilotStatus, scope)).resolves.toEqual({ enabled: false });
    await expect(teacher.session.query(agent.getPilotStatus, scope)).rejects.toThrow("permission");
    await expect(scheduler.session.action(credentials.issueCredential, issue)).rejects.toThrow("not enabled");
    expect((await f.t.fetch(endpoint, { method: "POST" })).status).toBe(404);
    vi.stubEnv("MELO_AGENT_COVER_ENABLED", "true");
    await expect(reviewer.session.query(agent.getPilotStatus, scope)).resolves.toEqual({ enabled: true });
    const { token, credentialId } = await scheduler.session.action(credentials.issueCredential, issue);
    if (!token) throw new Error("Credential not issued");
    expect(token).toMatch(/^melo_cover_[0-9a-f]{64}$/);
    await expect(scheduler.session.action(credentials.issueCredential, issue)).resolves.toMatchObject({ credentialId, token: null });
    const other = await tenantNeighbor.session.action(credentials.issueCredential, { ...issue, schoolId: f.otherSchoolId });
    if (!other.token) throw new Error("Neighbor credential not issued");
    const call = (data: unknown, secret = token) => f.t.fetch(endpoint, {
      method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    const { slotId } = await scheduler.session.mutation(timetable.saveSlot, { ...timetableScope, teacherId: teacher.userId,
      expectedVersion: 0, startMinute: 540, endMinute: 600, cancelled: false, idempotencyKey: "slot" });
    await scheduler.session.mutation(timetable.setTeacherAbsence, { ...scope, day, teacherId: teacher.userId, expectedVersion: 0, absent: true, idempotencyKey: "absent" });
    const target = { slotId, expectedSlotVersion: 1, coverTeacherId: substitute.userId };
    const preview = { ...target, kind: "preview" };
    expect((await call(preview, other.token)).status).toBe(409);
    expect((await call({ ...preview, schoolId: f.schoolId })).status).toBe(400);
    expect((await call({ ...preview, slotId: "x".repeat(3_000) })).status).toBe(400);
    const previewResponse = await call(preview);
    expect(previewResponse.status).toBe(200);
    expect(previewResponse.headers.get("Cache-Control")).toBe("no-store");
    expect(await previewResponse.json()).toMatchObject({ status: "preview", conflictSlotIds: [] });
    const proposal = { ...target, kind: "propose", idempotencyKey: "proposal" };
    const result = await call(proposal);
    expect(result.status).toBe(201);
    const { proposalId } = await result.json();
    const details = await reviewer.session.query(agent.getProposalDetails, { ...scope, proposalId });
    expect(details).toMatchObject({ lesson: { className: "Primary 1", day, startMinute: 540, endMinute: 600, changed: false } });
    expect(JSON.stringify(details)).not.toContain(token);
    await expect(tenantNeighbor.session.query(agent.getProposalDetails, { schoolId: f.otherSchoolId, proposalId })).rejects.toThrow("not found");
    expect((await call(proposal)).status).toBe(200);
    expect((await call({ ...proposal, expectedSlotVersion: 2 })).status).toBe(409);
    expect((await call({ ...preview, kind: "approve" })).status).toBe(400);
    await expect(f.t.run((ctx) => ctx.db.get(slotId))).resolves.toMatchObject({ version: 1 });
    const review = { ...scope, proposalId, decision: "approved", reason: "Verified availability" } as const;
    await expect(teacher.session.mutation(agent.reviewProposal, { ...review, idempotencyKey: "decision" })).rejects.toThrow("permission");
    const stale = await call({ ...proposal, idempotencyKey: "stale" });
    const { proposalId: staleId } = await stale.json();
    const platformId = await f.t.run((ctx) => ctx.db.insert("platformAdmins", {
      authId: "scheduler", name: "Scheduler", email: "scheduler@test.invalid", isActive: true, ...dates,
    }));
    expect((await call(proposal)).status).toBe(401);
    await expect(reviewer.session.mutation(agent.reviewProposal, { ...review, idempotencyKey: "platform" })).rejects.toThrow("no longer active");
    await f.t.run((ctx) => ctx.db.delete(platformId));
    await f.t.run((ctx) => ctx.db.patch(timetableScope.subjectId, { isArchived: true }));
    await expect(reviewer.session.mutation(agent.reviewProposal, { ...review, idempotencyKey: "archived" })).rejects.toThrow("active subject");
    await f.t.run((ctx) => ctx.db.patch(timetableScope.subjectId, { isArchived: false }));
    await expect(reviewer.session.query(agent.previewReviewProposal, review)).resolves.toMatchObject({ impact: { coverTeacherId: substitute.userId, conflicts: [] } });
    await reviewer.session.mutation(agent.reviewProposal, { ...review, idempotencyKey: "decision" });
    await expect(reviewer.session.mutation(agent.reviewProposal, { ...review, idempotencyKey: "decision" })).resolves.toMatchObject({ replayed: true });
    await expect(reviewer.session.mutation(agent.reviewProposal, { ...review, proposalId: staleId, idempotencyKey: "decision" })).rejects.toThrow("different request");
    await expect(reviewer.session.mutation(agent.reviewProposal, { ...review, proposalId: staleId, idempotencyKey: "outdated" })).rejects.toThrow("changed");
    await expect(reviewer.session.query(agent.getProposalDetails, { ...scope, proposalId: staleId })).resolves.toMatchObject({ lesson: { changed: true } });
    await expect(f.t.run((ctx) => ctx.db.get(slotId))).resolves.toMatchObject({ version: 2, coverTeacherId: substitute.userId });
    const stored = await f.t.run((ctx) => ctx.db.get(credentialId));
    expect(stored?.secretDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(stored?.secretDigest).not.toContain(token);
    const audit = await f.t.run((ctx) => ctx.db.query("auditEvents").collect());
    expect(audit.filter((event) => event.action === "agent_cover.proposal.approved")).toHaveLength(1);
    expect(audit.filter((event) => event.action === "timetable.cover.assign")).toEqual([
      expect.objectContaining({ targetType: "classTimetableSlots", targetId: slotId, actorMembershipId: reviewer.membershipId }),
    ]);
    expect(JSON.stringify(audit)).not.toContain(token);
    await f.t.run((ctx) => ctx.db.patch(scheduler.membershipId, { status: "suspended" }));
    expect((await call(proposal)).status).toBe(401);
    await f.t.run((ctx) => ctx.db.patch(scheduler.membershipId, { status: "active" }));
    for (let i = 0; i < 30; i++) await call(preview);
    expect((await call(preview)).status).toBe(429);
    await f.t.run((ctx) => ctx.db.patch(credentialId, { expiresAt: 1 }));
    expect((await call(proposal)).status).toBe(401);
    await f.t.run((ctx) => ctx.db.patch(credentialId, { expiresAt: Date.now() + 60_000 }));
    const { credentialId: alternateCredentialId } = await reviewer.session.action(credentials.issueCredential, { ...issue, idempotencyKey: "alternate" });
    await reviewer.session.mutation(credentials.revokeCredential, { ...scope, credentialId, idempotencyKey: "revoke" });
    await expect(reviewer.session.mutation(credentials.revokeCredential, { ...scope, credentialId, idempotencyKey: "revoke" })).resolves.toMatchObject({ replayed: true });
    await expect(reviewer.session.mutation(credentials.revokeCredential, { ...scope, credentialId: alternateCredentialId, idempotencyKey: "revoke" })).rejects.toThrow("different request");
    expect((await call(proposal)).status).toBe(401);
    await expect(reviewer.session.mutation(agent.reviewProposal, { ...review, proposalId: staleId, idempotencyKey: "revoked" })).rejects.toThrow("no longer active");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("mondayOps and payroll module flags gate timetable, maintenance, cover credentials, and payroll", async () => {
  const f = await fixture();
  const operator = await f.actor("ops-operator", ["ops.maintenance.manage", "academic.timetables.manage", "finance.payroll.manage"]);
  await f.t.run((ctx) => ctx.db.patch(f.schoolId, {
    features: { ...ALL_SCHOOL_MODULE_FEATURES, mondayOps: false, payroll: false },
  }));
  await expect(operator.session.query(maintenance.listVendors, { schoolId: f.schoolId, archived: false, ...page }))
    .rejects.toThrow("Timetables, cover and maintenance is not enabled");
  await expect(operator.session.query(timetable.listDaySlots, { schoolId: f.schoolId, day, ...page }))
    .rejects.toThrow("Timetables, cover and maintenance is not enabled");
  await expect(operator.session.query(credentials.listCredentials, { schoolId: f.schoolId, ...page }))
    .rejects.toThrow("Timetables, cover and maintenance is not enabled");
  await expect(operator.session.query(payroll.listObligations, { schoolId: f.schoolId, monthKey: "2026-12", ...page }))
    .rejects.toThrow("Staff payroll is not enabled");
});
