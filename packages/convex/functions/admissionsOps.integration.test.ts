import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import "./auth";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"])).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module,
  ]),
);
const admissions = api.functions.admissionsCapacity;
const finance = api.functions.opsFinance;
const createStudent = api.functions.academic.studentEnrollment.createStudent;
const dates = { createdAt: 1, updatedAt: 1 };
const page = { paginationOpts: { cursor: null, numItems: 10 } };

async function fixture() {
  const t = convexTest(schema, modules);
  const scope = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", { name: "Melo", slug: "melo", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates });
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", level: "Primary", ...dates });
    const academicSessionId = await ctx.db.insert("academicSessions", {
      schoolId, name: "2026/27", startDate: 1, endDate: 100, isActive: true, ...dates,
    });
    const termId = await ctx.db.insert("academicTerms", {
      schoolId, sessionId: academicSessionId, name: "First term", startDate: 1, endDate: 30, isActive: true, ...dates,
    });
    return { schoolId, classId, academicSessionId, termId };
  });

  async function actor(subject: string, capabilities?: string[]) {
    const issuer = "https://legacy-auth.test";
    const tokenIdentifier = `${issuer}|${subject}`;
    const membershipId = await t.run(async (ctx) => {
      const user = { name: subject, email: `${subject}@melo.test`, authTokenIdentifier: tokenIdentifier, ...dates };
      const userId = await ctx.db.insert("users", { ...user, schoolId: scope.schoolId, authId: subject, role: "admin" });
      const personId = await ctx.db.insert("persons", { ...user, status: "active" });
      const id = await ctx.db.insert("branchMemberships", {
        schoolId: scope.schoolId, personId, legacyUserId: userId, status: "active", isDefaultBranch: true,
        joinedAt: 1, updatedAt: 1, ...(capabilities ? { permissionsManagedAt: 1 } : {}),
      });
      for (const capability of capabilities ?? []) {
        await ctx.db.insert("membershipDirectGrants", { membershipId: id, capability, grantedAt: 1 });
      }
      return id;
    });
    return { session: t.withIdentity({ issuer, subject, tokenIdentifier }), membershipId };
  }

  return { t, ...scope, actor, scope, waitlistScope: { schoolId: scope.schoolId, academicSessionId: scope.academicSessionId, classId: scope.classId } };
}

async function addActiveStudent(
  f: Awaited<ReturnType<typeof fixture>>,
  suffix: string,
  isArchived = false,
) {
  return f.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      schoolId: f.schoolId, authId: suffix, role: "student", name: `Student ${suffix}`, email: `${suffix}@melo.test`, isArchived, ...dates,
    });
    return ctx.db.insert("students", {
      schoolId: f.schoolId, classId: f.classId, userId, admissionNumber: suffix, ...dates,
    });
  });
}

describe("admissions capacity", () => {
  it("uses the active term limit, reserves the last seat atomically, and consumes the offer on enrollment", async () => {
    const f = await fixture();
    const { session } = await f.actor("admissions", ["enrollment.intakes.manage", "enrollment.decisions.record"]);
    await session.mutation(admissions.setClassSeatCapacity, {
      ...f.waitlistScope, seatLimit: 5, expectedTuitionMinor: 120_503, idempotencyKey: "session-limit",
    });
    await session.mutation(admissions.setClassSeatCapacity, {
      ...f.scope, seatLimit: 2, expectedTuitionMinor: 120_503, idempotencyKey: "term-limit",
    });
    await addActiveStudent(f, "existing");
    await addActiveStudent(f, "archived", true);
    const entries = await Promise.all(["Ada", "Bola"].map((applicantName, priority) =>
      session.mutation(admissions.addWaitlistEntry, {
        ...f.waitlistScope, applicantName, guardianContact: "guardian@melo.test", priority, idempotencyKey: applicantName,
      }),
    ));
    await expect(session.query(admissions.getClassCapacityOverview, f.waitlistScope)).resolves.toMatchObject({
      activeEnrolled: 1, seatLimit: 2, remainingSeats: 1, waitlistCount: 2, termRevenueForecastMinor: 241_006,
    });

    const offers = await Promise.allSettled(entries.map(({ waitlistEntryId }, i) =>
      session.mutation(admissions.promoteWaitlistOffer, { schoolId: f.schoolId, waitlistEntryId, idempotencyKey: `offer-${i}` }),
    ));
    expect(offers.map((offer) => offer.status).sort()).toEqual(["fulfilled", "rejected"]);
    const offered = offers.find((offer) => offer.status === "fulfilled");
    if (!offered) throw new Error("Missing offer");

    const student = { classId: f.classId, name: "New Student", gender: "female", admissionNumber: "new" };
    await expect(session.mutation(createStudent, student)).rejects.toThrow("This class is full");
    const studentId = await session.mutation(createStudent, { ...student, waitlistEntryId: offered.value.waitlistEntryId });
    await expect(f.t.run((ctx) => ctx.db.get(offered.value.waitlistEntryId))).resolves.toMatchObject({ status: "enrolled", studentId });
    await expect(session.query(admissions.getClassCapacityOverview, f.scope)).resolves.toMatchObject({
      activeEnrolled: 2, reservedSeats: 0, remainingSeats: 0, waitlistCount: 1,
    });
  });

  it("requires a reason and explicit override capability, then records the reason and allows the enrollment", async () => {
    const f = await fixture();
    const officer = (await f.actor("officer", ["enrollment.intakes.manage", "enrollment.decisions.record"])).session;
    const manager = (await f.actor("manager", ["enrollment.capacity.override", "enrollment.decisions.record"])).session;
    await officer.mutation(admissions.setClassSeatCapacity, { ...f.scope, seatLimit: 1, idempotencyKey: "capacity" });
    const { waitlistEntryId: ordinaryId } = await officer.mutation(admissions.addWaitlistEntry, {
      ...f.waitlistScope, applicantName: "Bola", guardianContact: "guardian@melo.test", priority: 0, idempotencyKey: "ordinary",
    });
    await officer.mutation(admissions.promoteWaitlistOffer, { schoolId: f.schoolId, waitlistEntryId: ordinaryId, idempotencyKey: "reserve" });
    const { waitlistEntryId } = await officer.mutation(admissions.addWaitlistEntry, {
      ...f.waitlistScope, applicantName: "Ada", guardianContact: "guardian@melo.test", priority: 1, idempotencyKey: "add",
    });
    const request = { schoolId: f.schoolId, waitlistEntryId, idempotencyKey: "offer" };
    await expect(officer.query(admissions.previewWaitlistOfferPromotion, { schoolId: f.schoolId, waitlistEntryId })).resolves.toMatchObject({
      occupiedAfter: 2, overrideRequired: true, canOverride: false,
    });
    await expect(manager.mutation(admissions.promoteWaitlistOffer, request)).rejects.toThrow("authorized override");
    const override = { ...request, overrideReason: "Approved an additional seat" };
    await expect(officer.mutation(admissions.promoteWaitlistOffer, override)).rejects.toThrow("permission to override");
    await expect(manager.mutation(admissions.promoteWaitlistOffer, override)).resolves.toEqual({ waitlistEntryId, replayed: false });
    await expect(manager.mutation(admissions.promoteWaitlistOffer, override)).resolves.toEqual({ waitlistEntryId, replayed: true });
    const events = await f.t.run((ctx) => ctx.db.query("auditEvents").collect());
    expect(events.filter((event) => event.action === "waitlist.offer" && event.targetId === waitlistEntryId)).toEqual([
      expect.objectContaining({ targetId: waitlistEntryId, safeSummary: expect.stringContaining(override.overrideReason) }),
    ]);
    const enrollment = { classId: f.classId, name: "Ada Student", gender: "female", admissionNumber: "ada", waitlistEntryId };
    await expect(officer.mutation(createStudent, enrollment)).rejects.toThrow("Enroll applicants with reserved seats");
    await officer.mutation(createStudent, { ...enrollment, name: "Bola Student", admissionNumber: "bola", waitlistEntryId: ordinaryId });
    await officer.mutation(createStudent, enrollment);
    await expect(officer.query(admissions.getClassCapacityOverview, f.scope)).resolves.toMatchObject({ activeEnrolled: 2, seatsOverLimit: 1 });
  });
});

describe("OpEx and procurement", () => {
  it("keeps the purchase workspace closed while the school is pending", async () => {
    const f = await fixture();
    const support = await f.actor("support", ["ops.inventory.manage"]);
    await f.t.run(ctx => ctx.db.patch(f.schoolId, { status: "pending" }));

    await expect(support.session.query(finance.listOpsProcurementLogs, { schoolId: f.schoolId, ...page }))
      .rejects.toThrow("This school workspace is inactive.");
  });

  const expense = { monthKey: "2026-12", currency: "NGN", description: "Monthly expense" } as const;

  it("rounds current cost per student to the nearest kobo and offsets expenses with immutable void entries", async () => {
    const f = await fixture();
    const { session } = await f.actor("finance", ["finance.reports.view", "finance.operating_expenses.manage"]);
    const monthly = { schoolId: f.schoolId, monthKey: expense.monthKey };
    const staff = { ...expense, schoolId: f.schoolId, category: "staff", amountMinor: 1001, idempotencyKey: "staff" } as const;
    await expect(session.mutation(finance.recordOperatingExpense, { ...staff, amountMinor: 1.5 })).rejects.toThrow("whole number");
    const attempt = await session.mutation(finance.recordOperatingExpense, staff);
    await expect(session.mutation(finance.recordOperatingExpense, staff)).resolves.toEqual({ ...attempt, replayed: true });
    await expect(session.mutation(finance.recordOperatingExpense, { ...staff, amountMinor: 2000 })).rejects.toThrow("different request");
    await session.mutation(finance.recordOperatingExpense, { ...staff, category: "facilities", amountMinor: 100, idempotencyKey: "facilities" });
    await session.mutation(finance.recordOperatingExpense, { ...staff, category: "other", amountMinor: 300, idempotencyKey: "other" });

    await expect(session.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({
      totalsMinor: { staff: 1001, facilities: 100, other: 300 }, totalMinor: 1401, activeStudentCount: 0, costPerStudentMinor: null,
    });
    await addActiveStudent(f, "one");
    await addActiveStudent(f, "two");
    await expect(session.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({ activeStudentCount: 2, costPerStudentMinor: 701 });

    const correction = { schoolId: f.schoolId, entryId: attempt.entryId, reason: "Duplicate invoice", idempotencyKey: "void-staff" };
    const reversal = await session.mutation(finance.voidOperatingExpense, correction);
    await expect(session.mutation(finance.voidOperatingExpense, correction)).resolves.toEqual({ ...reversal, replayed: true });
    await expect(session.mutation(finance.voidOperatingExpense, { ...correction, idempotencyKey: "second-void" })).rejects.toThrow("already been voided");
    await expect(f.t.run((ctx) => ctx.db.get(attempt.entryId))).resolves.toMatchObject({ status: "recorded", amountMinor: 1001 });
    await expect(f.t.run((ctx) => ctx.db.get(reversal.entryId))).resolves.toMatchObject({
      status: "voided", amountMinor: -1001, reversesEntryId: attempt.entryId,
    });
    await expect(session.query(finance.getUnitEconomicsSummary, monthly)).resolves.toMatchObject({
      totalsMinor: { staff: 0, facilities: 100, other: 300 }, totalMinor: 400, costPerStudentMinor: 200,
    });
  });

  it("isolates ops staff, rejects legacy admin access and requires a separate reviewer", async () => {
    const f = await fixture();
    const support = await f.actor("support", ["ops.inventory.manage"]);
    const dual = await f.actor("dual", ["ops.inventory.manage", "finance.procurement.review"]);
    const financeReviewer = await f.actor("review", ["finance.procurement.review"]);
    const unmanaged = await f.actor("unmanaged");
    const scope = { schoolId: f.schoolId };
    const purchase = { ...scope, itemName: "Cleaning supplies", category: "Facilities", quantity: 3, unitPriceMinor: 2499, supplier: "Local market", idempotencyKey: "purchase" };

    const log = await support.session.mutation(finance.logOpsProcurement, purchase);
    await expect(support.session.mutation(finance.logOpsProcurement, purchase)).resolves.toEqual({ ...log, replayed: true });
    await expect(support.session.query(finance.listOpsProcurementLogs, { ...scope, ...page })).resolves.toMatchObject({
      page: [{ _id: log.procurementLogId, totalMinor: 7497, approvalStatus: "pending" }],
    });
    await expect(support.session.query(finance.getUnitEconomicsSummary, { ...scope, monthKey: expense.monthKey })).rejects.toThrow("permission");
    await expect(support.session.query(admissions.getClassCapacityOverview, f.scope)).rejects.toThrow("permission");
    await expect(unmanaged.session.query(finance.listOpsProcurementLogs, { ...scope, ...page })).rejects.toThrow("permission");

    const approval = (procurementLogId: Id<"opsProcurementLogs">, idempotencyKey: string) => ({
      ...scope, procurementLogId, idempotencyKey, decision: "approved" as const, reason: "Receipt verified",
    });
    await expect(support.session.mutation(finance.reviewOpsProcurement, approval(log.procurementLogId, "support-approval"))).rejects.toThrow("permission");
    const own = await dual.session.mutation(finance.logOpsProcurement, { ...purchase, idempotencyKey: "dual-purchase" });
    await expect(dual.session.mutation(finance.reviewOpsProcurement, approval(own.procurementLogId, "self-approval"))).rejects.toThrow("Another reviewer");
    await expect(financeReviewer.session.mutation(finance.reviewOpsProcurement, approval(log.procurementLogId, "approval"))).resolves.toMatchObject({ replayed: false });

    await f.t.run((ctx) => ctx.db.patch(support.membershipId, { status: "suspended" }));
    await expect(support.session.mutation(finance.logOpsProcurement, purchase)).rejects.toThrow("active membership");
  });

  it("enforces admissionsCapacity and opsFinance module flags on the server", async () => {
    const f = await fixture();
    const operator = await f.actor("operator", ["enrollment.intakes.manage", "finance.operating_expenses.manage"]);
    await f.t.run((ctx) => ctx.db.patch(f.schoolId, {
      features: { ...ALL_SCHOOL_MODULE_FEATURES, admissionsCapacity: false, opsFinance: false },
    }));
    await expect(operator.session.query(admissions.getClassCapacityOverview, f.scope))
      .rejects.toThrow("Seat capacity and waitlists is not enabled");
    await expect(operator.session.query(finance.listOperatingExpenseEntries, { schoolId: f.schoolId, monthKey: "2026-12", ...page }))
      .rejects.toThrow("Operating costs and inventory is not enabled");
    await f.t.run((ctx) => ctx.db.patch(f.schoolId, {
      features: { ...ALL_SCHOOL_MODULE_FEATURES, admissions: false, admissionsCapacity: true },
    }));
    await expect(operator.session.query(admissions.getClassCapacityOverview, f.scope))
      .rejects.toThrow("Online admissions is not enabled");
  });

  it("preserves stored seat limits and atomic offer consumption when admissionsCapacity is later disabled", async () => {
    const f = await fixture();
    const admin = await f.actor("enroller", ["enrollment.intakes.manage", "enrollment.decisions.record"]);
    await admin.session.mutation(admissions.setClassSeatCapacity, {
      ...f.scope, seatLimit: 1, idempotencyKey: "cap-1",
    });
    const { waitlistEntryId } = await admin.session.mutation(admissions.addWaitlistEntry, {
      ...f.waitlistScope, applicantName: "Waiting Student", guardianContact: "waiting@melo.test", priority: 1, idempotencyKey: "wait-1",
    });
    await admin.session.mutation(admissions.promoteWaitlistOffer, {
      schoolId: f.schoolId, waitlistEntryId, idempotencyKey: "offer-1",
    });

    await f.t.run((ctx) => ctx.db.patch(f.schoolId, {
      features: { ...ALL_SCHOOL_MODULE_FEATURES, admissionsCapacity: false },
    }));
    await expect(admin.session.query(admissions.getClassCapacityOverview, f.scope))
      .rejects.toThrow("Seat capacity and waitlists is not enabled");

    // Seat limit and reserved offer remain enforced so disabling the UI/endpoints cannot create stale reservations.
    await expect(admin.session.mutation(createStudent, {
      name: "Unreserved Student",
      admissionNumber: "ADM-unreserved",
      classId: f.classId,
      gender: "female",
    })).rejects.toThrow("This class is full");

    await expect(admin.session.mutation(createStudent, {
      name: "Offered Student",
      admissionNumber: "ADM-offered",
      classId: f.classId,
      gender: "female",
      waitlistEntryId,
    })).resolves.toEqual(expect.any(String));

    const consumed = await f.t.run((ctx) => ctx.db.get(waitlistEntryId));
    expect(consumed?.status).toBe("enrolled");
  });
});
