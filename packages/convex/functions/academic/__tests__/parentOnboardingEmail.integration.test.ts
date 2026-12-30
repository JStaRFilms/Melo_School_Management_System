import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import rateLimiterSchema from "../../../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { sha256Hex } from "../invitations";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const rateModules = import.meta.glob("../../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const onboarding = api.functions.academic.parentOnboarding;
const invitations = api.functions.academic.invitations;
const claims = internal.functions.academic.invitations;
const HOUR = 60 * 60_000;
const PORTAL = "https://portal.melo.test";
const admin = { subject: "admin-a", tokenIdentifier: "https://auth.melo.test|admin-a" };
const teacher = { subject: "teacher-a", tokenIdentifier: "https://auth.melo.test|teacher-a" };
const otherAdmin = { subject: "admin-b", tokenIdentifier: "https://auth.melo.test|admin-b" };
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  vi.stubEnv("RESEND_API_KEY", "mock-key-never-sent");
  vi.stubEnv("MELO_EMAIL_FROM", "Melo <notices@verified.example>");
  vi.stubEnv("PORTAL_APP_URL", PORTAL);
  vi.stubEnv("CONVEX_SITE_URL", "https://auth.melo.test");
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ id: "provider-one" }), { status: 200 }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

async function fixture() {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const ids = await t.run(async ctx => {
    const staff = async (schoolId: Id<"schools">, who: typeof admin, role: "admin" | "teacher") => {
      const personId = await ctx.db.insert("persons", { name: who.subject, email: `${who.subject}@school.example`, status: "active",
        authTokenIdentifier: who.tokenIdentifier, identityReconciliationState: "resolved", primarySchoolId: schoolId, createdAt: 1, updatedAt: 1 });
      const userId = await ctx.db.insert("users", { schoolId, authId: who.subject, authTokenIdentifier: who.tokenIdentifier, personId,
        name: who.subject, email: `${who.subject}@school.example`, role, isSchoolAdmin: role === "admin", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: userId, status: "active", isDefaultBranch: true, joinedAt: 1, updatedAt: 1 });
      return userId;
    };
    const schoolId = await ctx.db.insert("schools", { name: "Akanni College", slug: "akanni", status: "active", contactEmail: "office@akanni.example", createdAt: 1, updatedAt: 1 });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other School", slug: "other", status: "active", createdAt: 1, updatedAt: 1 });
    const adminId = await staff(schoolId, admin, "admin");
    await staff(schoolId, teacher, "teacher");
    await staff(otherSchoolId, otherAdmin, "admin");
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", level: "Primary", createdAt: 1, updatedAt: 1 });
    const parent = (name: string, email: string, extra: Record<string, unknown> = {}) => ctx.db.insert("users", {
      schoolId, authId: `parent:${name}`, name, email, role: "parent", createdAt: 1, updatedAt: 1, ...extra });
    const family = async (parents: Id<"users">[], archived = false) => {
      const familyId = await ctx.db.insert("families", { schoolId, name: "Family", createdAt: 1, updatedAt: 1, createdBy: adminId, updatedBy: adminId });
      for (const parentUserId of parents) await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId, isPrimaryContact: true, createdAt: 1, updatedAt: 1, createdBy: adminId, updatedBy: adminId });
      const userId = await ctx.db.insert("users", { schoolId, authId: `student:${familyId}`, name: "Ada Studentname", email: `s-${familyId}@student.example`, role: "student", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("students", { schoolId, classId, familyId, userId, admissionNumber: `A-${familyId}`, isArchived: archived, createdAt: 1, updatedAt: 1 });
      return familyId;
    };
    const eligibleId = await parent("Grace Guardian", "grace@family.example");
    const noEmailId = await parent("No Email", "student-login.local");
    const archivedOnlyId = await parent("Past Parent", "past@family.example");
    const activePersonId = await ctx.db.insert("persons", { name: "Active", email: "active@family.example", status: "active", authTokenIdentifier: "https://auth.melo.test|active", identityReconciliationState: "resolved", primarySchoolId: schoolId, createdAt: 1, updatedAt: 1 });
    const activeId = await parent("Active Parent", "active@family.example", { authId: "active", authTokenIdentifier: "https://auth.melo.test|active", personId: activePersonId });
    await family([eligibleId, noEmailId, activeId]);
    await family([archivedOnlyId], true);
    return { schoolId, otherSchoolId, adminId, eligibleId, archivedOnlyId };
  });
  return { t, ...ids, admin: t.withIdentity(admin) };
}

async function sentEmails() {
  return vi.mocked(fetch).mock.calls.map(([, init]) => ({ headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) }));
}

function tokenFrom(text: string) {
  const match = text.match(/\/invite\/([\da-f]{48})/);
  if (!match) throw new Error("setup link missing");
  return match[1];
}

async function queue(f: Awaited<ReturnType<typeof fixture>>, n = 1) {
  const preview = await f.admin.query(onboarding.previewParentOnboardingEmails, { schoolId: f.schoolId, asOf: Date.now() });
  const result = await f.admin.mutation(onboarding.queueParentOnboardingEmails, { schoolId: f.schoolId, reviewedVersion: preview.reviewedVersion, idempotencyKey: key(n) });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  return { preview, result };
}

it("denies roles without onboarding capabilities and other schools' admins", async () => {
  const f = await fixture();
  const args = { schoolId: f.schoolId, asOf: Date.now() };
  await expect(f.t.withIdentity(teacher).query(onboarding.previewParentOnboardingEmails, args)).rejects.toThrow();
  await expect(f.t.withIdentity(otherAdmin).query(onboarding.previewParentOnboardingEmails, args)).rejects.toThrow();
  await expect(f.t.withIdentity(otherAdmin).mutation(onboarding.queueParentOnboardingEmails, { schoolId: f.schoolId, reviewedVersion: "a".repeat(64), idempotencyKey: key(1) })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it("previews exact eligibility and reports missing provider settings without queueing", async () => {
  const f = await fixture();
  const ready = await f.admin.query(onboarding.previewParentOnboardingEmails, { schoolId: f.schoolId, asOf: Date.now() });
  expect(ready).toMatchObject({ emailConfigured: true, portalUrl: PORTAL, eligibleCount: 1, selectedCount: 1, linkExpiresInHours: 72,
    excluded: { no_deliverable_email: 1, portal_active: 1, no_active_student: 1, recently_invited: 0, account_change_in_progress: 0 },
    recipients: [{ userId: f.eligibleId, email: "grace@family.example" }] });
  expect(JSON.stringify(ready)).not.toContain("mock-key-never-sent");

  for (const missing of ["RESEND_API_KEY", "MELO_EMAIL_FROM", "PORTAL_APP_URL"]) {
    vi.stubEnv(missing, "");
    const preview = await f.admin.query(onboarding.previewParentOnboardingEmails, { schoolId: f.schoolId, asOf: Date.now() });
    expect(preview.emailConfigured).toBe(false);
    expect(preview).toMatchObject({ apiKeyConfigured: missing !== "RESEND_API_KEY", senderConfigured: missing !== "MELO_EMAIL_FROM", portalUrlConfigured: missing !== "PORTAL_APP_URL" });
    await expect(f.admin.mutation(onboarding.queueParentOnboardingEmails, { schoolId: f.schoolId, reviewedVersion: preview.reviewedVersion, idempotencyKey: key(1) }))
      .rejects.toThrow("Email delivery is not set up");
    vi.stubEnv(missing, missing === "RESEND_API_KEY" ? "mock-key-never-sent" : missing === "MELO_EMAIL_FROM" ? "Melo <notices@verified.example>" : PORTAL);
  }
  expect(await f.t.run(ctx => ctx.db.query("schoolInvitations").take(5))).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it("sends a single-use hashed setup link with no password, student name or amount, and audits without guardian PII", async () => {
  const f = await fixture();
  const { result } = await queue(f);
  expect(result.queuedCount).toBe(1);
  const [email] = await sentEmails();
  expect(email.body).toMatchObject({ from: "Melo <notices@verified.example>", to: ["grace@family.example"], reply_to: ["office@akanni.example"],
    subject: "Akanni College: set up your Family Portal account" });
  expect(email.headers["Idempotency-Key"]).toMatch(/^parent-onboarding\/.+\/1$/);
  const token = tokenFrom(email.body.text);
  expect(email.body.text).toContain(`${PORTAL}/invite/${token}`);
  expect(email.body.text).toContain(`${PORTAL}/sign-in`);
  for (const part of [email.body.text, email.body.html]) {
    expect(part).not.toMatch(/Ada|Studentname|₦|NGN|\d+\.\d{2}|password:/i);
  }

  const invitation = (await f.t.run(ctx => ctx.db.query("schoolInvitations").take(2)))[0];
  expect(invitation).toMatchObject({ status: "pending", deliveryState: "accepted", deliveryProviderId: "provider-one", tokenHash: await sha256Hex(token) });
  const stored = await f.t.run(async ctx => JSON.stringify([await ctx.db.query("schoolInvitations").take(10), await ctx.db.query("auditEvents").take(10),
    await ctx.db.query("parentOnboardingBatches").take(10), await ctx.db.system.query("_scheduled_functions").take(50)]));
  expect(stored).not.toContain(token);
  expect(stored).not.toContain("mock-key-never-sent");
  const audits = await f.t.run(ctx => ctx.db.query("auditEvents").take(10));
  expect(audits).toHaveLength(1);
  expect(audits[0]).toMatchObject({ action: "parent_onboarding.queued", safeSummary: "Queued 1 parent portal onboarding emails" });
  expect(JSON.stringify(audits)).not.toMatch(/grace|Grace Guardian/);

  // Single use: the claim consumes the link and a replay finds nothing.
  const pending = await f.t.query(claims.getPendingInvitationForClaimInternal, { tokenHash: await sha256Hex(token) });
  expect(pending).toMatchObject({ targetUserId: f.eligibleId, normalizedEmail: "grace@family.example" });
  await f.t.mutation(claims.completeNewUserInvitationClaimInternal, { invitationId: invitation._id, authId: "grace-auth" });
  expect(await f.t.query(claims.getPendingInvitationForClaimInternal, { tokenHash: await sha256Hex(token) })).toBeNull();
  await expect(f.t.mutation(claims.completeNewUserInvitationClaimInternal, { invitationId: invitation._id, authId: "grace-auth-2" })).rejects.toThrow("no longer valid");
  expect(await f.t.query(invitations.inspectInvitation, { token, now: Date.now() })).toMatchObject({ state: "accepted" });
  expect((await f.admin.query(onboarding.previewParentOnboardingEmails, { schoolId: f.schoolId, asOf: Date.now() })).excluded.portal_active).toBe(2);
});

it("expires links, invalidates them on re-issue and on guardian unlink", async () => {
  const f = await fixture();
  await queue(f, 1);
  const first = tokenFrom((await sentEmails())[0].body.text);
  expect((await f.admin.query(onboarding.previewParentOnboardingEmails, { schoolId: f.schoolId, asOf: Date.now() })).excluded.recently_invited).toBe(1);
  expect(await f.t.query(invitations.inspectInvitation, { token: first, now: Date.now() + 73 * HOUR })).toMatchObject({ state: "expired" });

  vi.advanceTimersByTime(25 * HOUR);
  await queue(f, 2);
  const second = tokenFrom((await sentEmails())[1].body.text);
  expect(await f.t.query(invitations.inspectInvitation, { token: first, now: Date.now() })).toMatchObject({ state: "revoked" });
  expect(await f.t.query(invitations.inspectInvitation, { token: second, now: Date.now() })).toMatchObject({ state: "pending" });

  await f.t.run(async ctx => {
    for (const link of await ctx.db.query("familyMembers").withIndex("by_parent_user", q => q.eq("parentUserId", f.eligibleId)).take(5)) await ctx.db.delete(link._id);
  });
  expect(await f.t.query(invitations.inspectInvitation, { token: second, now: Date.now() })).toMatchObject({ state: "revoked" });
  expect(await f.t.query(claims.getPendingInvitationForClaimInternal, { tokenHash: await sha256Hex(second) })).toBeNull();
  const latest = (await f.t.run(ctx => ctx.db.query("schoolInvitations").order("desc").take(1)))[0];
  await expect(f.t.mutation(claims.completeNewUserInvitationClaimInternal, { invitationId: latest._id, authId: "grace-auth" })).rejects.toThrow("no longer valid");

  vi.advanceTimersByTime(73 * HOUR);
  await f.t.run(async ctx => {
    const familyId = (await ctx.db.query("families").take(1))[0]._id;
    await ctx.db.insert("familyMembers", { schoolId: f.schoolId, familyId, parentUserId: f.eligibleId, isPrimaryContact: false, createdAt: 1, updatedAt: 1, createdBy: f.adminId, updatedBy: f.adminId });
  });
  await expect(f.t.mutation(claims.completeNewUserInvitationClaimInternal, { invitationId: latest._id, authId: "grace-auth" })).rejects.toThrow("expired");
});

it("replays an idempotency key without duplicate emails and rate-limits batches", async () => {
  const f = await fixture();
  const { preview, result } = await queue(f, 1);
  const replay = await f.admin.mutation(onboarding.queueParentOnboardingEmails, { schoolId: f.schoolId, reviewedVersion: preview.reviewedVersion, idempotencyKey: key(1) });
  expect(replay).toEqual(result);
  await expect(f.admin.mutation(onboarding.queueParentOnboardingEmails, { schoolId: f.schoolId, reviewedVersion: "b".repeat(64), idempotencyKey: key(1) }))
    .rejects.toThrow("already used");
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);

  // Queue without draining the scheduler: worker timers would advance the clock and refill the bucket.
  const requeue = async (n: number) => {
    await f.t.run(async ctx => { for (const row of await ctx.db.query("schoolInvitations").take(20)) await ctx.db.patch(row._id, { status: "revoked" }); });
    const { reviewedVersion } = await f.admin.query(onboarding.previewParentOnboardingEmails, { schoolId: f.schoolId, asOf: Date.now() });
    return f.admin.mutation(onboarding.queueParentOnboardingEmails, { schoolId: f.schoolId, reviewedVersion, idempotencyKey: key(n) });
  };
  for (let n = 2; n <= 5; n += 1) await requeue(n);
  await expect(requeue(6)).rejects.toThrow("Too many onboarding batches");
  expect(await f.t.run(ctx => ctx.db.query("parentOnboardingBatches").take(10))).toHaveLength(5);
});

it("retries provider failures with a fresh link and never marks a failed send as accepted", async () => {
  const f = await fixture();
  vi.mocked(fetch).mockImplementationOnce(async () => new Response("unavailable", { status: 503 }));
  await queue(f);
  const emails = await sentEmails();
  expect(emails).toHaveLength(2);
  expect(emails.map(email => email.headers["Idempotency-Key"].split("/").pop())).toEqual(["1", "2"]);
  const [failedToken, liveToken] = emails.map(email => tokenFrom(email.body.text));
  expect(failedToken).not.toBe(liveToken);
  expect(await f.t.query(invitations.inspectInvitation, { token: failedToken, now: Date.now() })).toEqual({ state: "invalid" });
  const [row] = await f.t.run(ctx => ctx.db.query("schoolInvitations").take(2));
  expect(row).toMatchObject({ deliveryState: "accepted", deliveryAttemptCount: 2, tokenHash: await sha256Hex(liveToken) });

  vi.mocked(fetch).mockImplementation(async () => new Response("bad recipient", { status: 422 }));
  await f.t.run(ctx => ctx.db.patch(row._id, { status: "revoked" }));
  vi.advanceTimersByTime(25 * HOUR);
  await queue(f, 2);
  const latest = (await f.t.run(ctx => ctx.db.query("schoolInvitations").order("desc").take(1)))[0];
  expect(latest).toMatchObject({ deliveryState: "failed", deliveryErrorCode: "EMAIL_PROVIDER_REJECTED", deliveryAttemptCount: 1 });
  expect(latest.deliveryProviderId).toBeUndefined();
});
