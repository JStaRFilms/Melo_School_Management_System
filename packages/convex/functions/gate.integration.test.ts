import { hashPassword } from "better-auth/crypto";
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api, components } from "../_generated/api";
import schema from "../schema";
import { registerBetterAuth } from "./academic/__tests__/betterAuth.fixture";
import { postLedgerEntry } from "./billingLedger";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"])).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const rateModules = import.meta.glob("../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const gate = api.functions.gate;
const clearance = api.functions.feeClearance;
const deviceId = "front-gate-device";
const password = "Synthetic gate fixture 2026!";
const paging = { cursor: null, numItems: 10 };
const issuer = "https://deployment-auth.test";
const identity = (subject: string) => ({ subject, issuer, tokenIdentifier: `${issuer}|${subject}` });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function fixture() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const stamp = { createdAt: now, updatedAt: now };
  const ids = await t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", {
      name: "Gate School", slug: "gate-test", status: "active", timezone: "Africa/Lagos", features: ALL_SCHOOL_MODULE_FEATURES, ...stamp,
    });
    const foreignSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "other", status: "active", ...stamp });
    const guardDetails = { ...stamp, name: "Gate Guard", email: "guard@example.test" };
    const personId = await ctx.db.insert("persons", {
      ...guardDetails, status: "active", primarySchoolId: schoolId, authTokenIdentifier: identity("guard").tokenIdentifier,
    });
    const guardUserId = await ctx.db.insert("users", {
      ...guardDetails, role: "staff", schoolId, personId, authId: "guard", authTokenIdentifier: identity("guard").tokenIdentifier,
    });
    const membershipId = await ctx.db.insert("branchMemberships", {
      schoolId, personId, legacyUserId: guardUserId, status: "active", isDefaultBranch: true, joinedAt: now, updatedAt: now,
    });
    const scanGrant = await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "gate.scan", grantedAt: now });
    const revealGrant = await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "gate.reveal_contact", grantedAt: now });
    for (const [subject, canonical] of [["legacy-admin", false], ["unmanaged-admin", true]] as const) {
      const details = { ...stamp, name: "Unmanaged Admin", email: `${subject}@example.test` };
      const token = identity(subject).tokenIdentifier;
      const adminPersonId = canonical ? await ctx.db.insert("persons", {
        ...details, status: "active", primarySchoolId: schoolId, authTokenIdentifier: token,
      }) : undefined;
      const adminId = await ctx.db.insert("users", {
        ...details, role: "admin", schoolId, personId: adminPersonId, authId: subject, authTokenIdentifier: token,
      });
      if (adminPersonId) await ctx.db.insert("branchMemberships", {
        schoolId, personId: adminPersonId, legacyUserId: adminId, status: "active", isDefaultBranch: true, joinedAt: now, updatedAt: now,
      });
    }
    const parentId = await ctx.db.insert("users", {
      ...stamp, role: "parent", schoolId, name: "Guardian Secret", email: "parent@example.test", phone: "08055550000",
      authId: "parent", authTokenIdentifier: identity("parent").tokenIdentifier,
    });
    const createdBy = guardUserId;
    const familyId = await ctx.db.insert("families", { schoolId, name: "Household", createdBy, updatedBy: createdBy, ...stamp });
    const familyLinkId = await ctx.db.insert("familyMembers", {
      schoolId, familyId, parentUserId: parentId, isPrimaryContact: true, createdBy, updatedBy: createdBy, ...stamp,
    });
    const studentUserId = await ctx.db.insert("users", {
      ...stamp, role: "student", schoolId, name: "Ada Hidden", firstName: "Ada", lastName: "Hidden",
      email: "student@example.test", authId: "student", authTokenIdentifier: identity("student").tokenIdentifier,
    });
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", level: "Primary", ...stamp });
    const studentId = await ctx.db.insert("students", {
      schoolId, familyId, classId, userId: studentUserId, admissionNumber: "ADMISSION-SECRET", ...stamp,
    });
    const foreignStudentId = await ctx.db.insert("students", {
      schoolId: foreignSchoolId, classId, userId: studentUserId, admissionNumber: "FOREIGN", ...stamp,
    });
    const dates = { startDate: now - 60_000, endDate: now + 60_000, isActive: true, ...stamp };
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Current Session", ...dates });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Current Term", ...dates });
    const invoiceId = await ctx.db.insert("studentInvoices", {
      schoolId, classId, studentId, sessionId, termId, invoiceNumber: "INVOICE-SECRET", feePlanNameSnapshot: "Fees",
      currency: "NGN", lineItems: [], installmentSchedule: [], subtotal: 987654, waiverAmount: 0, discountAmount: 0,
      totalAmount: 987654, amountPaid: 2, balanceDue: 987652, status: "partially_paid", dueDate: now - 1000,
      issuedAt: now - 20_000, issuedBy: createdBy, ...stamp,
      collectionFundingMinor: { family: 0, sponsor: 200, grant: 0, loan: 0 },
    });
    return { schoolId, foreignSchoolId, studentId, foreignStudentId, guardUserId, membershipId, personId, parentId, familyLinkId, scanGrant, revealGrant, invoiceId, sessionId, termId };
  });
  const scope = { schoolId: ids.schoolId, deviceId };
  const guard = t.withIdentity({ ...identity("guard"), sessionId: "guard-session" });
  const event = { studentId: ids.studentId, capturedAt: now, captureMethod: "search", direction: "in", clientEventId: "event-one" } as const;
  return { t, ...ids, scope, guard, finance: t.withIdentity(identity("legacy-admin")), event, now, stamp };
}

test("projects only Gate data and defaults to Cleared without an enabled milestone", async () => {
  const f = await fixture();
  const profiles = api.functions.billingSponsorProfiles;
  const sponsorProfileId = await f.finance.mutation(profiles.saveSponsorProfile, {
    schoolId: f.schoolId, name: "Sponsor Profile Secret", sponsorType: "organization", contactEmail: "sponsor@example.test",
    linkedStudentIds: [f.studentId], idempotencyKey: "gate-privacy-fixture",
  });
  await expect(f.guard.query(profiles.getSponsorProfileDetail, { schoolId: f.schoolId, sponsorProfileId })).rejects.toThrow("Forbidden");
  const lease = await f.guard.mutation(gate.startGateRosterLease, f.scope);
  const args = { ...f.scope, paginationOpts: paging };
  const roster = await f.guard.query(gate.getGateRoster, args);
  expect(lease).toEqual({ syncLeaseHours: 24, leaseExpiresAt: expect.any(Number) });
  expect(roster.page).toEqual([{
    studentId: f.studentId, firstName: "Ada", className: "Primary 1", photoUrl: null, entryStatus: "cleared",
    lastNameRedacted: true, hasEmergencyContact: true, leaseExpiresAt: lease.leaseExpiresAt,
  }]);
  expect(JSON.stringify(roster)).not.toMatch(/amount|balance|invoice|sponsor|98765|\bNGN\b|Hidden|ADMISSION-SECRET|parent@example|0805555/i);
  const { schoolId, studentId, sessionId, termId } = f;
  const student = api.functions.academic.studentEnrollment;
  await expect(f.guard.query(student.getStudentRecordSummary, { schoolId, studentId })).rejects.toThrow("Forbidden");
  await expect(f.guard.query(student.getStudentRecordAttendance, { schoolId, studentId, sessionId, termId })).rejects.toThrow("Forbidden");
  await expect(f.guard.query(api.functions.billingCollections.getStudentTermFees, { schoolId, studentId, sessionId, termId, currency: "NGN" })).rejects.toThrow("Forbidden");
  const otherSession = f.t.withIdentity({ ...identity("guard"), sessionId: "other-session" });
  await expect(otherSession.query(gate.getGateRoster, args)).rejects.toThrow("Refresh the Gate roster");
}, 30_000);

test("requires finance authority, previews without writes, and audits each version once", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId, termId: f.termId };
  const draft = { ...scope, expectedVersion: 0, enabled: true, milestones: [
    { effectiveOn: "2026-02-01", minimumPercent: 100 }, { effectiveOn: "2026-01-03", minimumPercent: 50 },
  ] };
  await expect(f.guard.query(clearance.getFeeClearancePolicy, scope)).rejects.toThrow();
  await expect(f.guard.query(clearance.getTermClearanceOverview, { ...scope, asOf: f.now })).rejects.toThrow();
  await expect(f.guard.query(clearance.previewSaveFeeClearancePolicy, draft)).rejects.toThrow();
  await expect(f.finance.query(clearance.getFeeClearancePolicy, { ...scope, schoolId: f.foreignSchoolId })).rejects.toThrow();
  await expect(f.finance.query(clearance.previewSaveFeeClearancePolicy, { ...draft, milestones: [
    { effectiveOn: "2026-02-30", minimumPercent: 80 },
  ] })).rejects.toThrow(/valid dates/);
  const review = await f.finance.query(clearance.previewSaveFeeClearancePolicy, draft);
  expect(review.milestones.map(row => row.minimumPercent)).toEqual([50, 100]);
  expect(await f.finance.query(clearance.getFeeClearancePolicy, scope)).toEqual({ version: 0, enabled: false, milestones: [] });
  const save = { ...draft, confirmation: review.confirmation, idempotencyKey: "schedule-1" };
  await expect(f.guard.mutation(clearance.saveFeeClearancePolicy, save)).rejects.toThrow();
  await expect(f.finance.mutation(clearance.saveFeeClearancePolicy, { ...save, enabled: false })).rejects.toThrow(/review/i);
  expect(await f.finance.mutation(clearance.saveFeeClearancePolicy, save)).toEqual({ version: 1 });
  const lease = await f.guard.mutation(gate.startGateRosterLease, f.scope);
  expect(await f.guard.query(gate.getGateRosterLeaseExpiry, f.scope)).toBe(lease.leaseExpiresAt);
  await expect(f.finance.mutation(clearance.saveFeeClearancePolicy, { ...save, idempotencyKey: "stale" })).rejects.toThrow(/changed/);
  const disabled = { ...draft, enabled: false, expectedVersion: 1 };
  const second = await f.finance.query(clearance.previewSaveFeeClearancePolicy, disabled);
  await expect(f.finance.mutation(clearance.saveFeeClearancePolicy, { ...disabled, confirmation: second.confirmation,
    idempotencyKey: save.idempotencyKey })).rejects.toThrow(/already used/);
  expect(await f.finance.mutation(clearance.saveFeeClearancePolicy, { ...disabled, confirmation: second.confirmation,
    idempotencyKey: "schedule-2" })).toEqual({ version: 2 });
  expect(await f.finance.mutation(clearance.saveFeeClearancePolicy, save)).toEqual({ version: 1 });
  expect(await f.finance.query(clearance.getFeeClearancePolicy, scope)).toMatchObject({ version: 2, enabled: false });
  expect(await f.guard.query(gate.getGateRosterLeaseExpiry, f.scope)).toBe(0);
  const audits = await f.t.run(ctx => ctx.db.query("auditEvents").take(3));
  expect(audits.map(row => row.action)).toEqual(["fee_clearance.policy_saved", "fee_clearance.policy_saved"]);
}, 30_000);

test("caps the roster lease at the WAT milestone, records arrival on Hold, and reflects a ledger reversal", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const boundary = Date.parse("2026-01-02T23:00:00Z");
  vi.setSystemTime(boundary - 1000);
  const f = await fixture();
  const scope = { schoolId: f.schoolId, termId: f.termId };
  const draft = { ...scope, expectedVersion: 0, enabled: true,
    milestones: [{ effectiveOn: "2026-01-03", minimumPercent: 50 }] };
  const { confirmation } = await f.finance.query(clearance.previewSaveFeeClearancePolicy, draft);
  await f.finance.mutation(clearance.saveFeeClearancePolicy, { ...draft, confirmation, idempotencyKey: "milestone" });
  const roster = async (rosterScope = f.scope) => (await f.guard.query(gate.getGateRoster, { ...rosterScope, paginationOpts: paging })).page[0];
  expect(await f.guard.mutation(gate.startGateRosterLease, f.scope)).toMatchObject({ leaseExpiresAt: boundary });
  expect(await roster()).toMatchObject({ entryStatus: "cleared", leaseExpiresAt: boundary });
  const overview = (asOf: number) => f.finance.query(clearance.getTermClearanceOverview, { ...scope, asOf });
  expect(await overview(f.now)).toMatchObject({ current: null, nextAt: boundary, counts: { cleared: 1, hold: 0, exempt: 0 } });

  vi.setSystemTime(boundary);
  const result = await f.guard.mutation(gate.recordGateEvent, { ...f.scope, ...f.event, capturedAt: boundary });
  expect(result.status).toBe("recorded");
  const arrival = await f.t.run(ctx => ctx.db.query("gateEvents").first());
  expect(arrival).toMatchObject({ capturedAt: boundary, entryStatusAtCapture: "hold" });
  expect(await f.t.run(ctx => ctx.db.query("attendanceDaily").first())).toMatchObject({ firstArrivalAt: boundary });
  const renewed = { ...f.scope, deviceId: "second-device" };
  await f.guard.mutation(gate.startGateRosterLease, renewed);
  expect(await roster(renewed)).toMatchObject({ entryStatus: "hold", leaseExpiresAt: boundary + 24 * 3600_000 });
  expect(await overview(boundary)).toMatchObject({ current: draft.milestones[0], next: null, counts: { cleared: 0, hold: 1, exempt: 0 } });

  const reversal = { schoolId: f.schoolId, actor: { role: "admin", userId: f.guardUserId }, reason: "Synthetic correction" };
  const entryId = await f.t.run(async ctx => {
    const invoice = await ctx.db.get(f.invoiceId);
    if (!invoice) throw new Error("Missing fixture invoice");
    return postLedgerEntry(ctx, { ...reversal, kind: "payment", invoice, amountMinor: 49_382_500,
      fundingSource: "family", provider: "manual", idempotencyKey: "payment", request: "payment", externalSettlementRef: "payment",
      allowUnapplied: false, receipt: { reference: "payment", paymentMethod: "cash", reconciliationStatus: "unreconciled", receivedAt: boundary,
        payerName: undefined, payerEmail: undefined } });
  });
  expect((await roster(renewed)).entryStatus).toBe("cleared");
  const offline = { ...f.event, clientEventId: "after-lease", capturedAt: boundary, observedEntryStatus: "cleared" as const };
  const replay = (await f.guard.mutation(gate.syncOfflineGateEvents, { ...f.scope, events: [offline] }))[0];
  expect(replay.status).toBe("recorded");
  if (replay.status !== "recorded") throw new Error("Missing recorded replay");
  expect(await f.t.run(ctx => ctx.db.get(replay.eventId))).toMatchObject({ entryStatusAtCapture: "hold" });
  await f.t.run(ctx => postLedgerEntry(ctx, { ...reversal, kind: "reversal", reversesEntryId: entryId,
    idempotencyKey: "reversal", request: "reversal" }));
  expect((await roster(renewed)).entryStatus).toBe("hold");
  await f.t.run(ctx => ctx.db.patch(f.invoiceId, { status: "waived", totalAmount: 0, balanceDue: 0, amountPaid: 0, waiverAmount: 987654 }));
  const exempt = await roster(renewed);
  expect(exempt.entryStatus).toBe("cleared");
  expect(Object.keys(exempt).sort()).toEqual(["className", "entryStatus", "firstName", "hasEmergencyContact", "lastNameRedacted", "leaseExpiresAt", "photoUrl", "studentId"]);
  expect(await overview(boundary)).toMatchObject({ counts: { cleared: 0, hold: 0, exempt: 1 } });
}, 30_000);

test("denies missing capabilities, unmanaged admins, foreign records and revoked retries", async () => {
  const f = await fixture();
  const live = { ...f.scope, ...f.event };
  const batch = { ...f.scope, events: [f.event] };
  await expect(f.guard.mutation(gate.recordGateEvent, { ...live, studentId: f.foreignStudentId }))
    .resolves.toMatchObject({ status: "conflict", code: "student_unavailable" });
  await expect(f.guard.mutation(gate.recordGateEvent, { ...live, schoolId: f.foreignSchoolId })).rejects.toThrow();
  for (const subject of ["legacy-admin", "unmanaged-admin"]) {
    const admin = f.t.withIdentity(identity(subject));
    await expect(admin.mutation(gate.recordGateEvent, live)).rejects.toThrow("Gate access requires");
    await expect(admin.mutation(gate.syncOfflineGateEvents, batch)).rejects.toThrow("Gate access requires");
  }
  await f.guard.mutation(gate.recordGateEvent, live);
  await f.t.run(ctx => ctx.db.delete(f.scanGrant));
  await expect(f.guard.mutation(gate.recordGateEvent, live)).rejects.toThrow("do not have permission");
  await expect(f.guard.mutation(gate.syncOfflineGateEvents, batch)).rejects.toThrow("do not have permission");
  await f.t.run(async ctx => {
    await ctx.db.insert("membershipDirectGrants", { membershipId: f.membershipId, capability: "gate.scan", grantedAt: f.now });
    await ctx.db.patch(f.membershipId, { status: "archived" });
  });
  await expect(f.guard.mutation(gate.recordGateEvent, live)).rejects.toThrow("active membership");
  await expect(f.guard.mutation(gate.syncOfflineGateEvents, batch)).rejects.toThrow("active membership");
  await expect(f.guard.query(gate.previewGateSyncBatch, { ...batch, asOf: f.now })).rejects.toThrow("active membership");
}, 30_000);

test("records one attendance update, audit and parent notice per event with out-of-order replay", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const captureTime = Date.parse("2026-01-02T23:30:00Z");
  vi.setSystemTime(captureTime + 60 * 60_000);
  const f = await fixture();
  const arrival = { ...f.event, capturedAt: captureTime };
  const departure = { ...arrival, direction: "out", clientEventId: "departure", capturedAt: captureTime + 40 * 60_000 } as const;
  const earlier = { ...arrival, clientEventId: "earlier", capturedAt: captureTime - 300_000 };
  const batch = { ...f.scope, events: [departure, arrival, earlier, arrival, { ...arrival, direction: "out" as const }] };
  const preview = await f.guard.query(gate.previewGateSyncBatch, { ...batch, asOf: f.now });
  expect(preview.map(row => row.status)).toEqual(["ready", "ready", "ready", "duplicate", "conflict"]);
  expect(await f.t.run(ctx => ctx.db.query("gateEvents").collect())).toEqual([]);

  const results = await f.guard.mutation(gate.syncOfflineGateEvents, batch);
  expect(results.map(row => row.status)).toEqual(["recorded", "recorded", "recorded", "duplicate", "conflict"]);
  const liveRetry = await f.guard.mutation(gate.recordGateEvent, { ...f.scope, ...arrival });
  expect(liveRetry.status).toBe("duplicate");
  expect((await f.guard.mutation(gate.syncOfflineGateEvents, batch)).map(row => row.status))
    .toEqual(["duplicate", "duplicate", "duplicate", "duplicate", "conflict"]);

  const rows = await f.t.run(async ctx => ({
    events: await ctx.db.query("gateEvents").collect(),
    daily: await ctx.db.query("attendanceDaily").collect(),
    notices: await ctx.db.query("gateParentNotices").collect(),
    audit: await ctx.db.query("auditEvents").collect(),
  }));
  expect(rows.events).toHaveLength(3);
  expect(rows.daily).toEqual([expect.objectContaining({
    dateKey: "2026-01-03", firstArrivalAt: earlier.capturedAt, lastDepartureAt: departure.capturedAt,
  })]);
  expect(rows.notices).toHaveLength(3);
  expect(rows.notices.every(notice => notice.recipientUserId === f.parentId)).toBe(true);
  expect(rows.audit).toHaveLength(3);

  const parent = f.t.withIdentity(identity("parent"));
  const portal = await parent.query(api.functions.portal.getWorkspaceData, { studentId: f.studentId });
  expect(portal.notifications.filter(notice => notice.id.startsWith("gate-")).map(notice => notice.title))
    .toEqual(["Departure recorded", "Arrival recorded", "Arrival recorded"]);
  const student = f.t.withIdentity(identity("student"));
  const studentPortal = await student.query(api.functions.portal.getWorkspaceData, { studentId: f.studentId });
  expect(studentPortal.notifications.some(notice => notice.id.startsWith("gate-"))).toBe(false);
  await f.t.run(ctx => ctx.db.delete(f.familyLinkId));
  await expect(parent.query(api.functions.portal.getWorkspaceData, { studentId: f.studentId })).rejects.toThrow();
}, 30_000);

test("uses server time online, bounds new offline captures, and still accepts exact replays", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-03T08:00:00Z"));
  const f = await fixture();
  const day = 24 * 60 * 60_000;
  const online = { ...f.scope, ...f.event, capturedAt: f.now - 7 * day };
  expect(await f.guard.mutation(gate.recordGateEvent, online)).toMatchObject({ status: "recorded" });
  expect(await f.t.run(ctx => ctx.db.query("gateEvents").first())).toMatchObject({ capturedAt: f.now, recordedAt: f.now });
  expect(await f.t.run(ctx => ctx.db.query("gateParentNotices").first())).toMatchObject({ capturedAt: f.now });
  expect(await f.t.run(ctx => ctx.db.query("attendanceDaily").first())).toMatchObject({ dateKey: "2026-01-03", firstArrivalAt: f.now });

  const skew = { ...f.event, clientEventId: "skew", capturedAt: f.now + 30_000 };
  const edge = { ...f.event, clientEventId: "edge", capturedAt: f.now - day };
  const old = { ...edge, clientEventId: "too-old", capturedAt: edge.capturedAt - 1 };
  const future = { ...skew, clientEventId: "too-far-ahead", capturedAt: f.now + 60_001 };
  const batch = { ...f.scope, events: [skew, edge, old, future] };
  expect((await f.guard.query(gate.previewGateSyncBatch, { ...batch, asOf: f.now })).map(row => row.status))
    .toEqual(["ready", "ready", "conflict", "conflict"]);
  expect((await f.guard.mutation(gate.syncOfflineGateEvents, batch)).map(row => row.status))
    .toEqual(["recorded", "recorded", "conflict", "conflict"]);

  vi.setSystemTime(f.now + 2 * day);
  expect(await f.guard.mutation(gate.recordGateEvent, online)).toMatchObject({ status: "duplicate" });
  expect(await f.guard.mutation(gate.recordGateEvent, { ...online, capturedAt: f.now })).toMatchObject({ code: "event_id_in_use" });
  expect((await f.guard.mutation(gate.syncOfflineGateEvents, batch)).map(row => row.status))
    .toEqual(["duplicate", "duplicate", "conflict", "conflict"]);
  expect(await f.t.run(ctx => ctx.db.query("gateEvents").take(4))).toHaveLength(3);
}, 30_000);

test("accepts a prior offline clearance only within the roster lease for the current device and session", async () => {
  const f = await fixture();
  const lease = await f.guard.mutation(gate.startGateRosterLease, f.scope);
  const capturedAt = lease.leaseExpiresAt - 24 * 60 * 60_000;
  const cleared = { ...f.event, capturedAt, observedEntryStatus: "cleared" } as const;
  await f.t.run(ctx => ctx.db.patch(f.invoiceId, { status: "paid", balanceDue: 0 }));
  const tooOld = { ...cleared, clientEventId: "old", capturedAt: capturedAt - 1 };
  await f.guard.mutation(gate.syncOfflineGateEvents, { ...f.scope, events: [cleared, tooOld] });
  const events = await f.t.run(ctx => ctx.db.query("gateEvents").collect());
  expect(events.map(event => event.entryStatusAtCapture)).toEqual(["cleared", "hold"]);
}, 30_000);

test("invalidates roster clearance when the school saves a new policy revision", async () => {
  const f = await fixture();
  const lease = await f.guard.mutation(gate.startGateRosterLease, f.scope);
  const draft = { schoolId: f.schoolId, termId: f.termId, expectedVersion: 0, enabled: false, milestones: [] };
  const { confirmation } = await f.finance.query(clearance.previewSaveFeeClearancePolicy, draft);
  await f.finance.mutation(clearance.saveFeeClearancePolicy, { ...draft, confirmation, idempotencyKey: "new-policy" });

  await expect(f.guard.query(gate.getGateRosterLeaseExpiry, f.scope)).resolves.toBe(0);
  const roster = await f.guard.query(gate.getGateRoster, { ...f.scope, paginationOpts: paging });
  expect(roster.page).toMatchObject([{ entryStatus: "hold", leaseExpiresAt: 0 }]);

  const event = { ...f.event, capturedAt: lease.leaseExpiresAt - 24 * 3600_000, observedEntryStatus: "cleared" as const };
  const [result] = await f.guard.mutation(gate.syncOfflineGateEvents, { ...f.scope, events: [event] });
  expect(result.status).toBe("recorded");
  if (result.status !== "recorded") throw new Error("Missing recorded attendance");
  await expect(f.t.run(ctx => ctx.db.get(result.eventId))).resolves.toMatchObject({ entryStatusAtCapture: "hold" });
}, 30_000);

test("re-verifies the real Better Auth credential before narrowly revealing and auditing the requested field", async () => {
  const f = await fixture();
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-gate-verification-test-secret");
  registerBetterAuth(f.t);
  f.t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const adapter = components.betterAuth.adapter;
  const name = "Gate Guard";
  const email = "guard@example.test";
  const accountHash = await hashPassword(password);
  const { _id: subject } = await f.t.mutation(adapter.create, {
    input: { model: "user", data: { name, email, emailVerified: true, ...f.stamp } },
  });
  await f.t.mutation(adapter.create, {
    input: { model: "account", data: { userId: subject, accountId: subject, providerId: "credential", password: accountHash, ...f.stamp } },
  });
  const { _id: sessionId } = await f.t.mutation(adapter.create, {
    input: { model: "session", data: { userId: subject, token: "synthetic-session", expiresAt: Date.now() + 300_000, ...f.stamp } },
  });
  await f.t.run(async ctx => {
    await ctx.db.patch(f.personId, { authTokenIdentifier: identity(subject).tokenIdentifier });
    await ctx.db.patch(f.guardUserId, { authId: subject, authTokenIdentifier: identity(subject).tokenIdentifier });
  });
  const guard = f.t.withIdentity({ ...identity(subject), sessionId });
  const request = { schoolId: f.schoolId, studentId: f.studentId, field: "emergencyContact", reason: "emergency" } as const;
  await expect(guard.action(gate.revealGateStudentContact, { ...request, password: "incorrect" })).rejects.toThrow("Incorrect password");
  expect(await f.t.run(ctx => ctx.db.query("auditEvents").collect())).toEqual([]);
  expect(await guard.action(gate.revealGateStudentContact, { ...request, password })).toEqual({
    field: "emergencyContact",
    emergencyContact: { name: "Guardian Secret", phone: "08055550000", email: "parent@example.test" },
  });
  expect(await guard.action(gate.revealGateStudentContact, { ...request, field: "lastName", password })).toEqual({
    field: "lastName", lastName: "Hidden",
  });
  const audit = await f.t.run(ctx => ctx.db.query("auditEvents").collect());
  expect(audit).toHaveLength(2);
  expect(audit[0]).toMatchObject({
    actorMembershipId: f.membershipId, actorPersonId: f.personId, timestamp: expect.any(Number),
    action: "gate.contact_reveal", targetId: f.studentId, safeSummary: "Revealed emergency contact (emergency).",
  });
  expect(JSON.stringify(audit)).not.toContain("08055550000");
  expect(JSON.stringify(audit)).not.toContain(password);
  await f.t.run(ctx => ctx.db.delete(f.revealGrant));
  await expect(guard.action(gate.revealGateStudentContact, { ...request, password })).rejects.toThrow("do not have permission");
  expect(await f.t.run(ctx => ctx.db.query("auditEvents").collect())).toEqual(audit);
}, 30_000);

test("gate operations fail closed when gateAttendance module is disabled", async () => {
  const f = await fixture();
  const guard = f.t.withIdentity(identity("guard"));
  await f.t.run((ctx) => ctx.db.patch(f.schoolId, { features: { ...ALL_SCHOOL_MODULE_FEATURES, gateAttendance: false } }));
  await expect(guard.mutation(gate.startGateRosterLease, { schoolId: f.schoolId, deviceId }))
    .rejects.toThrow("Gate attendance is not enabled");
  await expect(guard.query(gate.getGateRoster, { schoolId: f.schoolId, deviceId, paginationOpts: paging }))
    .rejects.toThrow("Gate attendance is not enabled");
});
