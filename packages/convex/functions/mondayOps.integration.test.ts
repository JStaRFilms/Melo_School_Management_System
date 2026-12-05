import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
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
const page = { paginationOpts: { cursor: null, numItems: 10 } };
const day = "2026-12-07";
const dates = { createdAt: 1, updatedAt: 1 };

async function fixture() {
  const t = convexTest(schema, modules);
  const schoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "School", slug: "school", status: "active", ...dates }));
  const otherSchoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "Other School", slug: "other", status: "active", ...dates }));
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

test("payroll posts to OpEx once after separate review, and reverses without exposing individual pay to expense readers", async () => {
  const f = await fixture();
  const submitter = (await f.actor("preparer", ["finance.payroll.manage", "finance.payroll.approve", "academic.timetables.manage"])).session;
  const reviewer = (await f.actor("reviewer", ["finance.payroll.approve"])).session;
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
  await expect(reports.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({ totalsMinor: { staff: 103_501 }, totalMinor: 103_501 });
  await expect(reports.query(finance.listOperatingExpenseEntries, { ...monthly, ...page })).resolves.toMatchObject({ page: [] });
  const entryId = await f.t.run(async (ctx) => (await ctx.db.get(obligationId))?.decision?.expenseEntryId);
  if (!entryId) throw new Error("Missing posted expense");
  await expect(reports.mutation(finance.voidOperatingExpense, { ...scope, entryId, reason: "Do not bypass payroll", idempotencyKey: "void" })).rejects.toThrow("through payroll");

  const reversal = { ...scope, obligationId, expectedVersion: 2, reason: "Private correction narrative" };
  await expect(reviewer.query(payroll.previewReverseObligation, reversal)).resolves.toMatchObject({ expenseChangeMinor: -103_501 });
  await reviewer.mutation(payroll.reverseObligation, { ...reversal, idempotencyKey: "reverse" });
  await expect(reviewer.mutation(payroll.reverseObligation, { ...reversal, idempotencyKey: "repeat" })).rejects.toThrow("changed");
  await expect(reports.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({ totalMinor: 0 });
  await expect(f.t.run(async (ctx) => (await ctx.db.query("operatingExpenseEntries").collect()).map(({ amountMinor, description, reversesEntryId }) => ({ amountMinor, description, reversesEntryId })))).resolves.toEqual([
    { amountMinor: 103_501, description: "Approved payroll obligation", reversesEntryId: undefined },
    { amountMinor: -103_501, description: "Reversed payroll obligation", reversesEntryId: entryId },
  ]);
  await expect(submitter.query(payroll.previewSubmitObligation, obligation)).resolves.toMatchObject({ conflicts: [] });
});
