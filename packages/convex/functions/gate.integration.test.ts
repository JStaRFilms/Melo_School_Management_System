import { hashPassword } from "better-auth/crypto";
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api, components } from "../_generated/api";
import schema from "../schema";
import { registerBetterAuth } from "./academic/__tests__/betterAuth.fixture";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"])).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const rateModules = import.meta.glob("../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const gate = api.functions.gate;
const deviceId = "front-gate-device";
const password = "Synthetic gate fixture 2026!";
const paging = { cursor: null, numItems: 10 };
const issuer = "https://deployment-auth.test";
const identity = (subject: string) => ({ subject, issuer, tokenIdentifier: `${issuer}|${subject}` });

afterEach(() => {
  vi.unstubAllEnvs();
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
    return { schoolId, foreignSchoolId, studentId, foreignStudentId, guardUserId, membershipId, personId, parentId, familyLinkId, scanGrant, revealGrant, invoiceId };
  });
  const scope = { schoolId: ids.schoolId, deviceId };
  const guard = t.withIdentity({ ...identity("guard"), sessionId: "guard-session" });
  const event = { studentId: ids.studentId, capturedAt: now, captureMethod: "search", direction: "in", clientEventId: "event-one" } as const;
  return { t, ...ids, scope, guard, event, now, stamp };
}

test("projects only Gate data, with a server-issued lease and ledger-backed status", async () => {
  const f = await fixture();
  const lease = await f.guard.mutation(gate.startGateRosterLease, f.scope);
  const args = { ...f.scope, paginationOpts: paging };
  const roster = await f.guard.query(gate.getGateRoster, args);
  expect(lease).toEqual({ syncLeaseHours: 24, leaseExpiresAt: expect.any(Number) });
  expect(roster.page).toEqual([{
    studentId: f.studentId, firstName: "Ada", className: "Primary 1", photoUrl: null, entryStatus: "hold",
    lastNameRedacted: true, hasEmergencyContact: true, leaseExpiresAt: lease.leaseExpiresAt,
  }]);
  expect(JSON.stringify(roster)).not.toMatch(/amount|balance|invoice|sponsor|98765|\bNGN\b|Hidden|ADMISSION-SECRET|parent@example|0805555/i);
  await f.t.run(ctx => ctx.db.patch(f.invoiceId, { status: "paid", balanceDue: 0 }));
  expect((await f.guard.query(gate.getGateRoster, args)).page[0].entryStatus).toBe("cleared");
  const otherSession = f.t.withIdentity({ ...identity("guard"), sessionId: "other-session" });
  await expect(otherSession.query(gate.getGateRoster, args)).rejects.toThrow("Refresh the Gate roster");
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
  const f = await fixture();
  const captureTime = Date.parse("2026-01-02T23:30:00Z");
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
