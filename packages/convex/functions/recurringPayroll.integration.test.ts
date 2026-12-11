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
const setup = api.functions.recurringPayrollSetup;
const drafts = api.functions.recurringPayrollDrafts;
const page = { paginationOpts: { cursor: null, numItems: 10 } };
const dates = { createdAt: 1, updatedAt: 1 };

async function fixture() {
  const t = convexTest(schema, modules);
  const schoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "School", slug: "school", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates }));
  const otherSchoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "Other School", slug: "other", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates }));
  async function actor(subject: string, capabilities: PermissionCapability[], tenant = schoolId) {
    const issuer = "https://legacy-auth.test";
    const tokenIdentifier = `${issuer}|${subject}`;
    const { memberships: [membership] } = await t.run((ctx) =>
      seedReviewedTenantOperatorWithCapabilities(ctx, [tenant], tokenIdentifier, capabilities));
    return { session: t.withIdentity({ subject, issuer, tokenIdentifier }), ...membership };
  }
  const manager = await actor("payroll", ["finance.payroll.manage"]);
  const approver = await actor("approver", ["finance.payroll.approve"]);
  const foreign = await actor("foreign", ["finance.payroll.manage"], otherSchoolId);
  const { session } = manager;
  const scope = { schoolId };
  async function staff(name: string) {
    return t.run((ctx) => ctx.db.insert("users", { schoolId, name, authId: name, email: `${name}@school.test`, role: "staff", ...dates }));
  }
  async function group(cadence: "monthly" | "every_28_days", anchorDay: string) {
    const { scheduleId } = await session.mutation(setup.createSchedule, { ...scope, name: cadence, cadence, anchorDay, idempotencyKey: cadence });
    return { ...scope, scheduleId };
  }
  return { t, scope, session, manager, approver, foreign, staff, group };
}

test("calendar months and anchored 28-day periods prepare reviewed drafts without booking anything", async () => {
  const f = await fixture();
  const staff = await f.staff("driver");
  const monthly = await f.group("monthly", "2028-01-01");
  const fourWeeks = await f.group("every_28_days", "2028-01-15");
  const monthlyDetails = { ...f.scope, name: "monthly", cadence: "monthly", anchorDay: "2028-01-01", idempotencyKey: "monthly" } as const;
  await expect(f.session.mutation(setup.createSchedule, monthlyDetails)).resolves.toEqual({ scheduleId: monthly.scheduleId, replayed: true });
  await expect(f.session.query(setup.previewCreateSchedule, { ...f.scope, name: "Invalid", cadence: "monthly", anchorDay: "2028-01-02" }))
    .rejects.toThrow("start date");
  const rate = { payeeKind: "bus_driver", payeeUserId: staff, expectedVersion: 0, effectiveDay: "2028-01-01",
    reason: "Agreed amount", change: { kind: "rate", amountMinor: 125_000 } } as const;
  await f.session.mutation(setup.recordRateChange, { ...monthly, ...rate, idempotencyKey: "monthly-rate" });
  await f.session.mutation(setup.recordRateChange, { ...fourWeeks, ...rate, idempotencyKey: "28-day-rate" });
  const { page: [monthlyPayee] } = await f.session.query(setup.listPayees, { ...monthly, ...page });
  const { page: [otherPayee] } = await f.session.query(setup.listPayees, { ...fourWeeks, ...page });
  const monthlyInput = { ...monthly, expectedVersion: 1, payeeIds: [monthlyPayee._id], periodStartDay: "2028-02-01" };
  await expect(f.session.query(drafts.previewCreateDraft, monthlyInput)).resolves.toMatchObject({ fields: {
    periodEndDay: "2028-02-29", crossMonth: false, lines: [{ amountMinor: 125_000, reviewReasons: [] }],
  } });
  const input = { ...fourWeeks, expectedVersion: 1, payeeIds: [otherPayee._id], periodStartDay: "2028-02-12" };
  await expect(f.session.query(drafts.previewCreateDraft, { ...input, periodStartDay: "2028-02-01" })).rejects.toThrow("start date");
  await expect(f.session.query(drafts.previewCreateDraft, { ...input, payeeIds: [monthlyPayee._id] })).rejects.toThrow("this pay group");
  await expect(f.approver.session.query(drafts.previewCreateDraft, input)).rejects.toThrow("permission");
  const preview = await f.session.query(drafts.previewCreateDraft, input);
  expect(preview.fields).toMatchObject({ periodStartDay: "2028-02-12", periodEndDay: "2028-03-10", crossMonth: true,
    lines: [{ amountMinor: 125_000 }] });
  const request = { ...input, reviewToken: preview.reviewToken, confirmed: true, idempotencyKey: "draft" } as const;
  const result = await f.session.mutation(drafts.createDraft, request);
  await expect(f.session.mutation(drafts.createDraft, request)).resolves.toEqual({ ...result, replayed: true });
  await expect(f.session.mutation(drafts.createDraft, { ...request, idempotencyKey: "duplicate" })).rejects.toThrow("already has a draft");
  const target = { ...f.scope, draftId: result.draftId };
  await expect(f.approver.session.query(drafts.getDraft, target)).resolves.toMatchObject(preview.fields);
  await expect(f.foreign.session.query(drafts.getDraft, { ...target, schoolId: f.foreign.schoolId })).rejects.toThrow("draft in this school");
  await expect(f.t.run(async (ctx) => ({
    obligations: await ctx.db.query("payrollObligations").take(1),
    entries: await ctx.db.query("operatingExpenseEntries").take(1),
    approvals: await ctx.db.query("approvalRequests").take(1),
    jobs: await ctx.db.system.query("_scheduled_functions").take(1),
  }))).resolves.toEqual({ obligations: [], entries: [], approvals: [], jobs: [] });
  expect(await f.t.run((ctx) => ctx.db.query("auditEvents").withIndex("by_school", (q) => q.eq("schoolId", f.scope.schoolId)).take(10)))
    .toContainEqual(expect.objectContaining({ action: "payroll.recurring.draft.create", targetId: result.draftId, safeSummary: "Saved a recurring payroll draft for review." }));
  await f.t.run((ctx) => ctx.db.patch(f.manager.membershipId, { status: "suspended" }));
  await expect(f.session.mutation(drafts.createDraft, request)).rejects.toThrow("active membership");
});

test.each([
  { returnDay: "2027-01-15", amountMinor: 100_000, reviewReasons: [] },
  { returnDay: "2027-01-16", amountMinor: null, reviewReasons: ["staff_service_partial"] },
])("checks payroll service coverage when staff return on $returnDay", async ({ returnDay, amountMinor, reviewReasons }) => {
  const f = await fixture();
  const staff = await f.staff("returning");
  const schedule = await f.group("monthly", "2027-01-01");
  await f.session.mutation(setup.recordRateChange, { ...schedule, payeeKind: "staff", payeeUserId: staff, expectedVersion: 0,
    reason: "Agreed amount", effectiveDay: "2027-01-01", change: { kind: "rate", amountMinor: 100_000 }, idempotencyKey: "rate" });
  await f.t.run(async (ctx) => {
    await ctx.db.insert("staffServicePeriods", { ...f.scope, userId: staff, startDay: returnDay,
      startProvenance: "recorded", recordedAt: 1 });
    await ctx.db.insert("staffServicePeriods", { ...f.scope, userId: staff, endDay: "2027-01-15",
      startProvenance: "legacy_unknown", recordedAt: 2 });
  });
  const { page: [payee] } = await f.session.query(setup.listPayees, { ...schedule, ...page });
  const preview = await f.session.query(drafts.previewCreateDraft, { ...schedule, expectedVersion: 1,
    payeeIds: [payee._id], periodStartDay: "2027-01-01" });
  expect(preview.fields.lines).toMatchObject([{ amountMinor, reviewReasons }]);
});

test("changes invalidate open previews but preserve chosen historical amounts and identify exceptions without prorating", async () => {
  const f = await fixture();
  const [steady, newPay, serviceJoin] = await Promise.all([f.staff("steady"), f.staff("new-pay"), f.staff("service-join")]);
  const schedule = await f.group("monthly", "2027-01-01");
  const recorded = { ...schedule, payeeKind: "staff", expectedVersion: 0, reason: "Initial agreement", effectiveDay: "2027-01-01",
    change: { kind: "rate", amountMinor: 100_000 } } as const;
  const { rateId: initialRate } = await f.session.mutation(setup.recordRateChange, { ...recorded, payeeUserId: steady, idempotencyKey: "steady" });
  await f.session.mutation(setup.recordRateChange, { ...recorded, payeeUserId: newPay, effectiveDay: "2027-02-05", idempotencyKey: "mid-start" });
  await f.session.mutation(setup.recordRateChange, { ...recorded, payeeUserId: serviceJoin, idempotencyKey: "service" });
  await f.t.run((ctx) => ctx.db.insert("staffServicePeriods", { ...f.scope, userId: serviceJoin, startDay: "2027-02-08",
    startProvenance: "recorded", recordedAt: 1 }));
  const { page: roster } = await f.session.query(setup.listPayees, { ...schedule, ...page });
  const payeeIds = roster.map(({ _id }) => _id);
  const feb = { ...schedule, expectedVersion: 1, payeeIds, periodStartDay: "2027-02-01" };
  const before = await f.session.query(drafts.previewCreateDraft, feb);
  expect(before.fields.lines.find((line) => line.payeeUserId === steady)?.amountMinor).toBe(100_000);
  const jan = { ...feb, periodStartDay: "2027-01-01" };
  const janPreview = await f.session.query(drafts.previewCreateDraft, jan);
  expect(janPreview.fields.excludedPayeeIds).toEqual(roster.filter((row) => row.payeeUserId === newPay).map(({ _id }) => _id));
  const { draftId } = await f.session.mutation(drafts.createDraft, { ...jan, reviewToken: janPreview.reviewToken, confirmed: true, idempotencyKey: "jan" });
  const rateChange = { ...recorded, payeeUserId: steady, effectiveDay: "2027-02-15", expectedVersion: 1,
    reason: "Changed agreement", change: { kind: "rate", amountMinor: 200_000 } } as const;
  const { rateId: bumped } = await f.session.mutation(setup.recordRateChange, { ...rateChange, idempotencyKey: "bump" });
  await expect(f.session.mutation(setup.recordRateChange, { ...rateChange, idempotencyKey: "stale-rate" })).rejects.toThrow("changed");
  const end = { ...recorded, payeeUserId: steady, effectiveDay: "2027-02-28", expectedVersion: 2, change: { kind: "end" } } as const;
  await f.session.mutation(setup.recordRateChange, { ...end, idempotencyKey: "end" });
  await expect(f.session.mutation(drafts.createDraft, { ...feb, reviewToken: before.reviewToken, confirmed: true,
    idempotencyKey: "stale-feb" })).rejects.toThrow("changed");
  const febPreview = await f.session.query(drafts.previewCreateDraft, feb);
  expect(febPreview.fields.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({ payeeUserId: steady, amountMinor: null, rateAtStart: expect.objectContaining({ rateId: initialRate }),
      changes: [expect.objectContaining({ rateId: bumped }), expect.objectContaining({ change: { kind: "end" } })],
      reviewReasons: ["rate_changes_mid_period", "pay_ends_mid_period"] }),
    expect.objectContaining({ payeeUserId: newPay, amountMinor: null, rateAtStart: null, reviewReasons: ["pay_starts_mid_period"] }),
    expect.objectContaining({ payeeUserId: serviceJoin, amountMinor: null, reviewReasons: ["staff_service_partial"] }),
  ]));
  const mar = await f.session.query(drafts.previewCreateDraft, { ...feb, periodStartDay: "2027-03-01" });
  expect(mar.fields.excludedPayeeIds).toEqual(roster.filter((row) => row.payeeUserId === steady).map(({ _id }) => _id));
  const history = await f.session.query(setup.listPayHistory, { ...schedule, payeeUserId: steady, ...page });
  expect(history.history.page.map(({ change }) => change)).toEqual([
    { kind: "end" }, { kind: "rate", amountMinor: 200_000 }, { kind: "rate", amountMinor: 100_000 },
  ]);
  await expect(f.session.query(drafts.getDraft, { ...f.scope, draftId })).resolves.toMatchObject({ lines: expect.arrayContaining([
    expect.objectContaining({ payeeUserId: steady, amountMinor: 100_000, changes: [], rateAtStart: expect.objectContaining({ rateId: initialRate }) }),
  ]) });
  const discard = { ...f.scope, draftId, expectedVersion: 1 };
  await expect(f.session.query(drafts.previewDiscardDraft, discard)).resolves.toMatchObject({ discarded: false });
  await f.session.mutation(drafts.discardDraft, { ...discard, idempotencyKey: "discard-jan" });
  const janAgain = await f.session.query(drafts.previewCreateDraft, jan);
  expect(janAgain.reviewToken).not.toBe(janPreview.reviewToken);
  await expect(f.session.query(drafts.getDraft, { ...f.scope, draftId })).resolves.toMatchObject({
    discarded: true, lines: janPreview.fields.lines,
  });
  await f.session.mutation(setup.setSchedulePaused, { ...schedule, expectedVersion: 1, paused: true, idempotencyKey: "pause" });
  await expect(f.session.query(drafts.previewCreateDraft, feb)).rejects.toThrow("pay group changed");
  await expect(f.session.query(drafts.previewCreateDraft, { ...feb, expectedVersion: 2 })).rejects.toThrow("Resume this pay group");
});
