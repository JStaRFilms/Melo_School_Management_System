import { makeFunctionReference, type FunctionReturnType } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import type { PermissionCapability } from "./academic/rbac";
import { seedReviewedTenantOperatorWithCapabilities } from "./academic/__tests__/securityFixtures";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"])).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module,
  ]),
);
const { staffAttendance: arrivals, teacherAbsences: absences, coverSuggestions: cover } = api.functions;
const day = "2026-12-07";
const nextDay = "2026-12-08";
const dates = { createdAt: 1, updatedAt: 1 };
const firstPage = { cursor: null, numItems: 50 };

afterEach(() => { vi.useRealTimers(); });

async function fixture() {
  const t = convexTest(schema, modules);
  const schoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "School", slug: "school", status: "active",
    timezone: "America/New_York", features: ALL_SCHOOL_MODULE_FEATURES, ...dates }));
  const scope = { schoolId };
  async function actor(subject: string, capabilities: PermissionCapability[] = [], role: "admin" | "teacher" = "teacher", target = schoolId) {
    const issuer = "https://legacy-auth.test";
    const tokenIdentifier = `${issuer}|${subject}`;
    const { memberships: [membership] } = await t.run((ctx) => seedReviewedTenantOperatorWithCapabilities(ctx, [target], tokenIdentifier, capabilities, { role }));
    await t.run((ctx) => ctx.db.patch(membership.userId, { name: subject }));
    return { session: t.withIdentity({ subject, issuer, tokenIdentifier }), ...membership };
  }
  const admin = (await actor("admin", ["staff.profiles.edit", "staff.list.view", "academic.timetables.manage"], "admin")).session;
  const { classId, subjectId, otherSubjectId } = await t.run(async (ctx) => {
    const classId = await ctx.db.insert("classes", { ...scope, name: "Primary 1", level: "Primary", ...dates });
    const subjectId = await ctx.db.insert("subjects", { ...scope, name: "Mathematics", code: "M", ...dates });
    const otherSubjectId = await ctx.db.insert("subjects", { ...scope, name: "English", code: "E", ...dates });
    for (const id of [subjectId, otherSubjectId]) await ctx.db.insert("classSubjects", { ...scope, classId, subjectId: id, ...dates });
    return { classId, subjectId, otherSubjectId };
  });
  function slot(teacherId: Id<"users">, startMinute: number, fields?: Partial<Pick<Doc<"classTimetableSlots">, "day" | "coverTeacherId" | "cancelled" | "subjectId" | "version">>) {
    return t.run((ctx) => ctx.db.insert("classTimetableSlots", { ...scope, teacherId, classId, subjectId, day,
      startMinute, endMinute: startMinute + 60, cancelled: false, version: 1, ...fields }));
  }
  return { t, scope, schoolId, admin, actor, slot, subjectId, otherSubjectId };
}

function earlyMorning(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

test("previews exact overlapping lessons and saves or withdraws an entire range atomically", async () => {
  const { t, scope, admin, actor, slot } = await fixture();
  const teacher = await actor("Teacher");
  const substitute = await actor("Substitute");
  const morning = await slot(teacher.userId, 540);
  const covered = await slot(teacher.userId, 540, { coverTeacherId: substitute.userId });
  const afternoon = await slot(teacher.userId, 600);
  await slot(teacher.userId, 540, { cancelled: true });
  const nextMorning = await slot(teacher.userId, 540, { day: nextDay });
  const conflict = await slot(substitute.userId, 540, { day: nextDay, coverTeacherId: teacher.userId });
  const range = { ...scope, teacherId: teacher.userId, startDay: day, endDay: nextDay,
    startMinute: 540, endMinute: 600, reasonCategory: "official_duty", reasonNote: " External meeting " } as const;
  const preview = await admin.query(absences.previewTeacherAbsenceRange, range);
  expect(preview.days).toMatchObject([
    { day, existing: null, affectedSlots: [{ slotId: morning, coverage: "uncovered", newlyUncovered: true },
      { slotId: covered, coverage: "already_covered", newlyUncovered: false }], conflicts: [] },
    { day: nextDay, existing: null, affectedSlots: [{ slotId: nextMorning }], conflicts: [conflict] },
  ]);
  const request = { ...range, idempotencyKey: "partial" };
  await expect(admin.mutation(absences.recordTeacherAbsenceRange, request)).rejects.toThrow("conflicting cover");
  expect(await t.run((ctx) => ctx.db.query("teacherAbsenceDays").collect())).toEqual([]);
  await t.run((ctx) => ctx.db.patch(conflict, { coverTeacherId: undefined }));
  const first = await admin.mutation(absences.recordTeacherAbsenceRange, request);
  await expect(admin.mutation(absences.recordTeacherAbsenceRange, request)).resolves.toEqual({ ...first, replayed: true });
  await expect(admin.mutation(absences.recordTeacherAbsenceRange, { ...request, reasonNote: "Different" })).rejects.toThrow("different request");
  expect(await t.run((ctx) => ctx.db.query("staffAttendanceDaily").collect())).toEqual([]);
  expect((await admin.query(absences.previewTeacherAbsenceRange, range)).days).toMatchObject([
    { existing: { reasonCategory: "official_duty", reasonNote: "External meeting" }, affectedSlots: [{ newlyUncovered: false }, { newlyUncovered: false }] },
    { existing: { absent: true, startMinute: 540, endMinute: 600 } },
  ]);
  const { startMinute: _start, endMinute: _end, ...fullDay } = range;
  earlyMorning("2026-12-07T13:00:00Z");
  await teacher.session.mutation(arrivals.recordStaffClockIn, { ...scope, idempotencyKey: "clock" });
  await admin.mutation(absences.recordTeacherAbsenceRange, { ...fullDay, idempotencyKey: "full" });
  const read = { ...scope, day, paginationOpts: firstPage, search: "Teacher" };
  await expect(admin.query(arrivals.listStaffDailyArrivals, read)).resolves.toMatchObject({ page: [
    { name: "Teacher", status: "absent", clockInAt: Date.parse("2026-12-07T13:00:00Z"), reasonCategory: "official_duty" },
  ] });
  await expect(admin.query(arrivals.listStaffDailyArrivals, { ...read, day: nextDay })).resolves.toMatchObject({ page: [{ status: "absent" }] });
  await expect(t.run((ctx) => ctx.db.get(afternoon))).resolves.toMatchObject({ version: 1 });
  const withdraw = { ...fullDay, withdraw: true, idempotencyKey: "withdraw" } as const;
  await expect(admin.mutation(absences.recordTeacherAbsenceRange, withdraw)).rejects.toThrow("conflicting cover");
  await t.run((ctx) => ctx.db.patch(covered, { coverTeacherId: undefined }));
  await admin.mutation(absences.recordTeacherAbsenceRange, withdraw);
  await expect(admin.query(arrivals.listStaffDailyArrivals, read)).resolves.toMatchObject({ page: [{ status: "present" }] });
  await expect(admin.query(arrivals.listStaffDailyArrivals, { ...read, day: nextDay })).resolves.toMatchObject({ page: [{ status: "no_clock_in" }] });
  for (const invalid of [{ endDay: "2027-01-07" }, { endDay: "2026-12-06" }, { startDay: "2026-02-31" },
    { endMinute: 1441 }, { startMinute: 600 }, { startMinute: undefined }]) {
    await expect(admin.query(absences.previewTeacherAbsenceRange, { ...range, ...invalid })).rejects.toThrow();
  }
}, 45_000);

test("keeps absence reasons out of timetable reads and clears a partial window on a manual change", async () => {
  const { scope, admin, actor, slot } = await fixture();
  const teacher = await actor("Teacher");
  const scheduler = (await actor("Scheduler", ["academic.timetables.manage"], "admin")).session;
  const lesson = await slot(teacher.userId, 660);
  const teacherDay = { ...scope, day, teacherId: teacher.userId };
  const range = { ...scope, teacherId: teacher.userId, startDay: day, endDay: day,
    startMinute: 540, endMinute: 600, reasonCategory: "sick", reasonNote: "Private note" } as const;
  await admin.mutation(absences.recordTeacherAbsenceRange, { ...range, idempotencyKey: "partial" });

  const timetable = api.functions.classTimetable;
  const withdraw = { ...teacherDay, absent: false, expectedVersion: 1 };
  const { current } = await scheduler.query(timetable.previewSetTeacherAbsence, withdraw);
  const { page: [listed] } = await scheduler.query(timetable.listDayAbsences, { ...scope, day, paginationOpts: firstPage });
  const { days: [preview] } = await scheduler.query(absences.previewTeacherAbsenceRange, range);
  expect(current).toMatchObject({ absent: true, version: 1 });
  expect(listed).toEqual({ ...current, teacherLabel: "Teacher" });
  expect(preview.existing).toMatchObject({ absent: true, startMinute: 540, endMinute: 600 });
  for (const result of [current, listed, preview.existing]) {
    expect(result).not.toHaveProperty("reasonCategory");
    expect(result).not.toHaveProperty("reasonNote");
  }
  await expect(scheduler.query(cover.previewAutoCoverSuggestions, { ...scope, day, slotIds: [lesson] })).resolves.toMatchObject({ unassignableSlots: [] });

  await scheduler.mutation(timetable.setTeacherAbsence, { ...withdraw, idempotencyKey: "manual-withdraw" });
  await scheduler.mutation(timetable.setTeacherAbsence, { ...teacherDay, absent: true, expectedVersion: 2, idempotencyKey: "manual-full-day" });
  const { page: [staff] } = await admin.query(arrivals.listStaffDailyArrivals, { ...scope, day, search: "Teacher", paginationOpts: firstPage });
  expect(staff).toMatchObject({ status: "absent" });
  expect(staff).not.toHaveProperty("reasonNote");
  await expect(scheduler.query(cover.previewAutoCoverSuggestions, { ...scope, day, slotIds: [lesson] })).resolves.toMatchObject({
    unassignableSlots: [{ slotId: lesson, reason: "no_eligible_teacher" }],
  });
}, 45_000);

test("uses school-local clock time, keeps missing clock-ins distinct, and versions admin overrides", async () => {
  const { t, scope, admin, actor } = await fixture();
  const onTime = await actor("On time");
  const late = await actor("Late");
  const missing = await actor("Missing");
  const reader = await actor("Reader", ["staff.list.view"], "admin");
  const rule = { ...scope, expectedVersion: 0, expectedArrivalMinute: 480, lateGraceMinutes: 5, absentCutoffMinute: 540, idempotencyKey: "rules" };
  const saved = await admin.mutation(arrivals.updateStaffArrivalRules, rule);
  await expect(admin.mutation(arrivals.updateStaffArrivalRules, rule)).resolves.toEqual({ ...saved, replayed: true });
  await expect(admin.mutation(arrivals.updateStaffArrivalRules, { ...rule, idempotencyKey: "stale" })).rejects.toThrow("rules changed");
  await expect(reader.session.mutation(arrivals.updateStaffArrivalRules, rule)).rejects.toThrow("permission");
  await expect(admin.query(arrivals.getStaffArrivalRules, scope)).resolves.toMatchObject({ timezone: "America/New_York", version: 1, absentCutoffMinute: 540 });
  earlyMorning("2026-12-07T13:05:59Z");
  const onTimeRequest = { ...scope, idempotencyKey: "on-time" };
  const clock = await onTime.session.mutation(arrivals.recordStaffClockIn, onTimeRequest);
  await expect(onTime.session.mutation(arrivals.recordStaffClockIn, onTimeRequest)).resolves.toEqual({ ...clock, replayed: true });
  await expect(late.session.mutation(arrivals.recordStaffClockIn, onTimeRequest)).rejects.toThrow("different request");
  vi.setSystemTime(new Date("2026-12-07T13:06:00Z"));
  await late.session.mutation(arrivals.recordStaffClockIn, { ...scope, idempotencyKey: "late" });
  vi.setSystemTime(new Date("2026-12-08T01:00:00Z")); // Still December 7 at school.
  const out = { ...scope, idempotencyKey: "out" };
  await expect(missing.session.mutation(arrivals.recordStaffClockOut, out)).rejects.toThrow("open clock-in");
  const departure = await late.session.mutation(arrivals.recordStaffClockOut, out);
  await expect(late.session.mutation(arrivals.recordStaffClockOut, out)).resolves.toEqual({ ...departure, replayed: true });
  const read = { ...scope, day, paginationOpts: firstPage };
  const { page, counts } = await admin.query(arrivals.listStaffDailyArrivals, read);
  expect(counts).toEqual({ total: 5, noClockIn: 3, present: 1, late: 1, absent: 0, limitReached: false });
  expect(page.find((row) => row.staffUserId === late.userId)).toMatchObject({ status: "late", clockOutAt: Date.now() });
  expect(page.find((row) => row.staffUserId === missing.userId)).toMatchObject({ status: "no_clock_in", staffProfileHref: `/admin/records/staff?userId=${missing.userId}` });
  const annotate = { ...scope, day, staffUserId: missing.userId, expectedVersion: 0, status: "absent", reasonCategory: "sick", reasonNote: "Private note", idempotencyKey: "override" } as const;
  await expect(onTime.session.mutation(arrivals.annotateStaffAttendanceDay, annotate)).rejects.toThrow("permission");
  await admin.mutation(arrivals.annotateStaffAttendanceDay, annotate);
  await expect(admin.mutation(arrivals.annotateStaffAttendanceDay, { ...annotate, idempotencyKey: "stale-override" })).rejects.toThrow("Attendance changed");
  const filter = { ...read, statusFilter: "absent" } as const;
  await expect(admin.query(arrivals.listStaffDailyArrivals, filter)).resolves.toMatchObject({ page: [{ name: "Missing", status: "absent", reasonNote: "Private note" }] });
  const reduced = await reader.session.query(arrivals.listStaffDailyArrivals, filter);
  expect(reduced.page[0]).not.toHaveProperty("reasonNote");
  expect(reduced.page[0]).not.toHaveProperty("email");
  expect(reduced.page[0]).not.toHaveProperty("reasonCategory");
  const audit = await t.run((ctx) => ctx.db.query("auditEvents").collect());
  expect(audit).toHaveLength(5);
  expect(JSON.stringify(audit)).not.toContain("Private note");
  await t.run((ctx) => ctx.db.patch(onTime.membershipId, { status: "suspended" }));
  await expect(onTime.session.mutation(arrivals.recordStaffClockIn, onTimeRequest)).rejects.toThrow("active membership");
});

test("a scheduler can save and withdraw a full-day absence without replacing a staff correction", async () => {
  const { t, scope, admin, actor, slot } = await fixture();
  const teacher = await actor("Teacher");
  const scheduler = (await actor("Scheduler", ["academic.timetables.manage"], "admin")).session;
  const lesson = await slot(teacher.userId, 540);
  const { attendanceId } = await admin.mutation(arrivals.annotateStaffAttendanceDay, {
    ...scope, day, staffUserId: teacher.userId, expectedVersion: 0, status: "present",
    reasonCategory: "official_duty", reasonNote: "Confirmed by staff administrator", idempotencyKey: "correction",
  });
  const correction = await t.run((ctx) => ctx.db.get(attendanceId));
  expect(correction).toMatchObject({ source: "admin_override", status: "present" });

  const range = { ...scope, teacherId: teacher.userId, startDay: day, endDay: day, reasonCategory: "training" } as const;
  const { absenceId } = await scheduler.mutation(absences.recordTeacherAbsenceRange, { ...range, idempotencyKey: "save" });
  await expect(scheduler.query(cover.previewAutoCoverSuggestions, { ...scope, day, slotIds: [lesson] })).resolves.toMatchObject({
    unassignableSlots: [{ slotId: lesson, reason: "no_eligible_teacher" }],
  });
  await expect(t.run((ctx) => ctx.db.get(attendanceId))).resolves.toEqual(correction);

  await scheduler.mutation(absences.recordTeacherAbsenceRange, { ...range, withdraw: true, idempotencyKey: "withdraw" });
  await expect(t.run((ctx) => ctx.db.get(absenceId))).resolves.toMatchObject({ absent: false });
  await expect(t.run((ctx) => ctx.db.get(attendanceId))).resolves.toEqual(correction);
}, 45_000);

test("paginates and filters a 320-person roster without duplicate rows or mistaking missing records for absence", async () => {
  const { t, scope, admin } = await fixture();
  await t.run(async (ctx) => {
    for (let i = 0; i < 320; i++) await ctx.db.insert("users", { ...scope, authId: `staff-${i}`, name: `Staff Person ${i}`, email: `staff-${i}@example.test`, role: "staff", ...dates });
    await ctx.db.insert("users", { ...scope, authId: "student", name: "Staff Person Student", email: "student@example.test", role: "student", ...dates });
  });
  const read = { ...scope, day, statusFilter: "no_clock_in", search: "staff person" } as const;
  await expect(admin.query(arrivals.listStaffDailyArrivals, { ...read, paginationOpts: { cursor: null, numItems: 51 } })).rejects.toThrow("up to 50");
  const seen = new Set();
  let cursor: string | null = null;
  let done = false;
  for (let i = 0; i < 7; i++) {
    const result: FunctionReturnType<typeof arrivals.listStaffDailyArrivals> = await admin.query(
      arrivals.listStaffDailyArrivals, { ...read, paginationOpts: { cursor, numItems: 50 } },
    );
    expect(result.counts).toEqual({ total: 320, noClockIn: 320, present: 0, late: 0, absent: 0, limitReached: false });
    expect(result.page).toHaveLength(i === 6 ? 20 : 50);
    for (const row of result.page) seen.add(row.staffUserId);
    cursor = result.continueCursor;
    done = result.isDone;
  }
  expect(seen.size).toBe(320);
  expect(done).toBe(true);
});

test("reports when cover ranking has more lesson history than it can read", async () => {
  const { t, scope, admin, actor, slot } = await fixture();
  const teacher = await actor("Teacher");
  const lesson = await slot(teacher.userId, 540);
  await admin.mutation(absences.recordTeacherAbsenceRange, { ...scope, teacherId: teacher.userId, startDay: day, endDay: day,
    reasonCategory: "other", idempotencyKey: "absent" });
  const args = { ...scope, day, slotIds: [lesson] };
  await t.run(async (ctx) => {
    const row = await ctx.db.get(lesson);
    if (!row) throw new Error("Missing test lesson");
    const { _id, _creationTime, ...fields } = row;
    for (let count = 0; count < 1500; count++) {
      await ctx.db.insert("classTimetableSlots", { ...fields, day: "2026-12-06" });
    }
  });
  await expect(admin.query(cover.previewAutoCoverSuggestions, args)).resolves.toMatchObject({ limitReached: false });
  await slot(teacher.userId, 540, { day: "2026-12-06" });
  await expect(admin.query(cover.previewAutoCoverSuggestions, args)).resolves.toMatchObject({ limitReached: true });
}, 45_000);

test("ranks eligible cover, keeps manual picks, and rejects stale or conflicting batches without writes", async () => {
  const { t, scope, admin, actor, slot, subjectId, otherSubjectId } = await fixture();
  const absent = await actor("Absent");
  const busyMatch = await actor("Subject teacher with load");
  const lightMatch = await actor("Subject teacher with low load");
  const noMatch = await actor("Unmatched teacher");
  const inactive = await actor("Inactive teacher");
  const foreignSchool = await t.run((ctx) => ctx.db.insert("schools", { name: "Other", slug: "other", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates }));
  const foreign = await actor("Foreign teacher", [], "teacher", foreignSchool);
  await t.run((ctx) => ctx.db.patch(inactive.membershipId, { status: "suspended" }));
  const request = { ...scope, day };
  const early = await slot(absent.userId, 540);
  const parallel = await slot(absent.userId, 540);
  const third = await slot(absent.userId, 600);
  const impossible = await slot(absent.userId, 660);
  const manual = await slot(absent.userId, 720, { coverTeacherId: noMatch.userId });
  const outside = await slot(absent.userId, 780);
  await slot(busyMatch.userId, 720);
  await slot(busyMatch.userId, 660, { subjectId: otherSubjectId });
  await slot(noMatch.userId, 660, { subjectId: otherSubjectId });
  await slot(lightMatch.userId, 540, { day: "2026-12-06", subjectId });
  const absence = { ...scope, startDay: day, endDay: day, reasonCategory: "training" } as const;
  await admin.mutation(absences.recordTeacherAbsenceRange, { ...absence, teacherId: absent.userId, startMinute: 540, endMinute: 780, idempotencyKey: "absent" });
  await admin.mutation(absences.recordTeacherAbsenceRange, { ...absence, teacherId: lightMatch.userId, startMinute: 600, endMinute: 720, idempotencyKey: "partial" });
  await expect(admin.query(cover.previewAutoCoverSuggestions, { ...request, slotIds: [outside, manual] })).resolves.toEqual({ suggestions: [], unassignableSlots: [], preservedManualCount: 1, limitReached: false });
  await expect(noMatch.session.query(cover.previewAutoCoverSuggestions, request)).rejects.toThrow("permission");
  await expect(foreign.session.query(cover.previewAutoCoverSuggestions, request)).rejects.toThrow("membership");
  const preview = await admin.query(cover.previewAutoCoverSuggestions, request);
  expect(preview).toMatchObject({ preservedManualCount: 1, limitReached: false, suggestions: [
    { slotId: early, coverTeacherId: lightMatch.userId, subjectMatch: true, dailyLoad: 0 },
    { slotId: parallel, coverTeacherId: busyMatch.userId, subjectMatch: true, dailyLoad: 2 },
    { slotId: third, coverTeacherId: busyMatch.userId, subjectMatch: true, dailyLoad: 3 },
  ], unassignableSlots: [{ slotId: impossible, reason: "no_eligible_teacher" }] });
  const assignments = preview.suggestions.map(({ slotId, coverTeacherId, expectedVersion }) => ({ slotId, coverTeacherId, expectedVersion }));
  const untypedApply = makeFunctionReference<"mutation">("functions/coverSuggestions:applyAutoCoverSuggestions");
  await expect(admin.mutation(untypedApply, { ...request, assignments, idempotencyKey: "apply" })).rejects.toThrow("approved");
  const apply = { ...request, assignments, approved: true, idempotencyKey: "apply" } as const;
  await expect(noMatch.session.mutation(cover.applyAutoCoverSuggestions, apply)).rejects.toThrow("permission");
  const override = { ...request, staffUserId: busyMatch.userId, reasonCategory: "official_duty", expectedVersion: 0 } as const;
  await admin.mutation(arrivals.annotateStaffAttendanceDay, { ...override, status: "absent", idempotencyKey: "busy-absent" });
  await expect(admin.mutation(cover.applyAutoCoverSuggestions, apply)).rejects.toThrow("absent or already has a lesson");
  await admin.mutation(arrivals.annotateStaffAttendanceDay, { ...override, expectedVersion: 1, status: "present", idempotencyKey: "busy-present" });
  await expect(admin.mutation(cover.applyAutoCoverSuggestions, { ...apply, assignments: [assignments[0], { ...assignments[1], coverTeacherId: lightMatch.userId }] })).rejects.toThrow("already has a lesson");
  await expect(admin.mutation(cover.applyAutoCoverSuggestions, { ...apply, assignments: [assignments[0], { ...assignments[1], expectedVersion: 2 }] })).rejects.toThrow("timetable changed");
  await expect(admin.mutation(cover.applyAutoCoverSuggestions, { ...apply, assignments: [{ ...assignments[0], slotId: manual }] })).rejects.toThrow("still need cover");
  await expect(t.run((ctx) => ctx.db.get(early))).resolves.toMatchObject({ version: 1 });
  const result = await admin.mutation(cover.applyAutoCoverSuggestions, apply);
  await expect(admin.mutation(cover.applyAutoCoverSuggestions, apply)).resolves.toEqual({ ...result, replayed: true });
  await expect(t.run((ctx) => ctx.db.get(manual))).resolves.toMatchObject({ version: 1, coverTeacherId: noMatch.userId });
  await expect(t.run((ctx) => ctx.db.get(early))).resolves.toMatchObject({ version: 2, coverTeacherId: lightMatch.userId });
  const audit = await t.run((ctx) => ctx.db.query("auditEvents").collect());
  expect(audit.filter((event) => event.action === "timetable.auto_cover.apply")).toHaveLength(3);
});
