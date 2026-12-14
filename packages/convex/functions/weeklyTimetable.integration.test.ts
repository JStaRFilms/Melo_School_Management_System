import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../_generated/api";
import schema from "../schema";
import type { PermissionCapability } from "./academic/rbac";
import { seedReviewedTenantOperatorWithCapabilities } from "./academic/__tests__/securityFixtures";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module]));
const weekly = api.functions.weeklyTimetable;
const dated = api.functions.classTimetable;
const dates = { createdAt: 1, updatedAt: 1 };

async function fixture() {
  const t = convexTest(schema, modules);
  const schoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "School", slug: "school", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates }));
  async function actor(subject: string, capabilities: PermissionCapability[], role?: "teacher") {
    const issuer = "https://legacy-auth.test";
    const tokenIdentifier = `${issuer}|${subject}`;
    const { memberships: [membership] } = await t.run((ctx) =>
      seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], tokenIdentifier, capabilities, { role }));
    return { session: t.withIdentity({ subject, issuer, tokenIdentifier }), ...membership };
  }
  const manager = await actor("manager", ["academic.timetables.manage"]);
  const teacher = await actor("teacher", [], "teacher");
  const otherTeacher = await actor("other", [], "teacher");
  const setup = await t.run(async (ctx) => {
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", level: "Primary", ...dates });
    const otherClassId = await ctx.db.insert("classes", { schoolId, name: "Primary 2", level: "Primary", ...dates });
    const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Maths", code: "M", ...dates });
    const classSubjectId = await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, ...dates });
    await ctx.db.insert("classSubjects", { schoolId, classId: otherClassId, subjectId, ...dates });
    await ctx.db.insert("teacherAssignments", { schoolId, classId, subjectId, teacherId: teacher.userId, ...dates });
    return { classId, otherClassId, subjectId, classSubjectId };
  });
  const scope = { schoolId, classId: setup.classId };
  const teacherId = teacher.userId;
  const allocation = { classSubjectId: setup.classSubjectId, teacherId, weeklyMinutes: 150,
    slots: [{ weekday: 0, startMinute: 540, endMinute: 600 }, { weekday: 6, startMinute: 540, endMinute: 600 }] };
  const pattern = { ...scope, expectedVersion: 0, allocations: [allocation] };
  const range = { ...scope, startDay: "2026-12-06", endDay: "2026-12-12", expectedVersion: 1 };
  return { t, ...setup, scope, teacher, otherTeacher, manager, session: manager.session, allocation, pattern, range };
}

test("weekly setup uses existing subjects and assigned staff, previews gaps and leaves manual mode as the default", async () => {
  const f = await fixture();
  expect(await f.session.query(weekly.getClassSetup, f.scope)).toMatchObject({ pattern: null,
    offerings: [{ classSubjectId: f.classSubjectId, teachers: [{ teacherId: f.teacher.userId }] }] });
  await expect(f.otherTeacher.session.query(weekly.getClassSetup, f.scope)).rejects.toThrow("permission");
  const withOtherTeacher = { ...f.pattern, allocations: [{ ...f.allocation, teacherId: f.otherTeacher.userId }] };
  await expect(f.session.query(weekly.previewSavePattern, withOtherTeacher)).rejects.toThrow("assigned teacher");
  await f.t.run(async (ctx) => {
    const { schoolId, classId } = f.scope;
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Active session", isActive: true,
      startDate: Date.parse("2026-09-01"), endDate: Date.parse("2027-07-31"), ...dates });
    await ctx.db.insert("classSessionFormTeachers", { schoolId, classId, sessionId, formTeacherId: f.otherTeacher.userId,
      updatedBy: f.manager.userId, ...dates });
  });
  await expect(f.session.query(weekly.previewSavePattern, withOtherTeacher)).resolves.toMatchObject({
    weekly: [{ teacherId: f.otherTeacher.userId }],
  });
  await expect(f.session.query(weekly.previewSavePattern, { ...f.pattern,
    allocations: [{ ...f.allocation, weeklyMinutes: 90 }] })).rejects.toThrow("exceed");
  await expect(f.session.query(weekly.previewSavePattern, { ...f.pattern,
    allocations: [{ ...f.allocation, slots: [f.allocation.slots[0], f.allocation.slots[0]] }] })).rejects.toThrow("overlapping");
  const { current, weekly: preview } = await f.session.query(weekly.previewSavePattern, f.pattern);
  expect(current).toBeNull();
  expect(preview).toMatchObject([{ weeklyMinutes: 150, placedMinutes: 120, unfilledMinutes: 30 }]);
  await f.session.mutation(weekly.savePattern, { ...f.pattern, idempotencyKey: "pattern" });
  await expect(f.session.query(weekly.previewGenerateLessons, { ...f.range, endDay: "2027-01-06" })).rejects.toThrow("1–31 days");
  const review = await f.session.query(weekly.previewGenerateLessons, f.range);
  expect(review.proposals).toMatchObject([{ day: "2026-12-06" }, { day: "2026-12-12" }]);
  expect(await f.t.run((ctx) => ctx.db.query("classTimetableSlots").take(1))).toEqual([]);
  await f.t.run((ctx) => ctx.db.patch(f.teacher.membershipId, { status: "suspended" }));
  await expect(f.session.mutation(weekly.generateLessons, { ...f.range, reviewToken: review.reviewToken,
    selectedKeys: review.proposals.map(({ key }) => key), confirmed: true, idempotencyKey: "revoked-teacher" })).rejects.toThrow("assigned teacher");
});

test("generation detects stale class, teacher and cover collisions without modifying manual rows", async () => {
  const f = await fixture();
  await f.session.mutation(weekly.savePattern, { ...f.pattern, idempotencyKey: "pattern" });
  const preview = await f.session.query(weekly.previewGenerateLessons, f.range);
  const request = { ...f.range, reviewToken: preview.reviewToken, selectedKeys: preview.proposals.map(({ key }) => key), confirmed: true } as const;
  const day = f.range.startDay;
  const slot = { ...f.scope, day, subjectId: f.subjectId, startMinute: 540, endMinute: 600, cancelled: false, version: 1 };
  const [classSlot, teacherSlot, coverSlot] = await f.t.run(async (ctx) => [
    await ctx.db.insert("classTimetableSlots", { ...slot, teacherId: f.otherTeacher.userId }),
    await ctx.db.insert("classTimetableSlots", { ...slot, classId: f.otherClassId, teacherId: f.teacher.userId }),
    await ctx.db.insert("classTimetableSlots", { ...slot, classId: f.otherClassId, teacherId: f.otherTeacher.userId, coverTeacherId: f.teacher.userId }),
  ]);
  await expect(f.session.mutation(weekly.generateLessons, { ...request, idempotencyKey: "stale" })).rejects.toThrow("dated timetable changed");
  const refreshed = await f.session.query(weekly.previewGenerateLessons, f.range);
  expect(refreshed.proposals[0].conflicts).toEqual(expect.arrayContaining([
    { slotId: classSlot, version: 1, classConflict: true, teacherConflict: false },
    { slotId: teacherSlot, version: 1, classConflict: false, teacherConflict: true },
    { slotId: coverSlot, version: 1, classConflict: false, teacherConflict: true },
  ]));
  await expect(f.session.mutation(weekly.generateLessons, { ...request, reviewToken: refreshed.reviewToken,
    idempotencyKey: "blocked" })).rejects.toThrow("without conflicts");
  expect(await f.t.run((ctx) => ctx.db.query("classTimetableSlots").take(10))).toHaveLength(3);
  const clean = { ...request, reviewToken: refreshed.reviewToken, selectedKeys: [refreshed.proposals[1].key], idempotencyKey: "generate" };
  const result = await f.session.mutation(weekly.generateLessons, clean);
  expect(result.slotIds).toHaveLength(1);
  await expect(f.session.mutation(weekly.generateLessons, clean)).resolves.toEqual({ ...result, replayed: true });
  expect(await f.t.run((ctx) => ctx.db.get(coverSlot))).toMatchObject({ coverTeacherId: f.teacher.userId, version: 1 });
  const [slotId] = result.slotIds;
  await f.session.mutation(dated.saveSlot, { ...f.scope, slotId, expectedVersion: 1, teacherId: f.teacher.userId,
    subjectId: f.subjectId, startMinute: 540, endMinute: 600, cancelled: true, idempotencyKey: "cancel", day: f.range.endDay });
  const afterCancel = await f.session.query(weekly.previewGenerateLessons, f.range);
  expect(afterCancel.proposals[1].previousSlotId).toBe(slotId);
  await expect(f.session.mutation(weekly.generateLessons, { ...clean, reviewToken: afterCancel.reviewToken,
    idempotencyKey: "duplicate" })).rejects.toThrow("only new lessons");
  await f.session.mutation(weekly.savePattern, { ...f.pattern, expectedVersion: 1, idempotencyKey: "new-pattern" });
  await expect(f.session.mutation(weekly.generateLessons, { ...clean, idempotencyKey: "stale-pattern" })).rejects.toThrow("weekly timetable changed");
  expect(await f.t.run((ctx) => ctx.db.query("auditEvents").withIndex("by_school", (q) => q.eq("schoolId", f.scope.schoolId)).take(10)))
    .toContainEqual(expect.objectContaining({ action: "timetable.weekly.generate", targetId: result.runId }));
  await f.t.run((ctx) => ctx.db.patch(f.manager.membershipId, { status: "suspended" }));
  await expect(f.session.mutation(weekly.generateLessons, clean)).rejects.toThrow("active membership");
});
