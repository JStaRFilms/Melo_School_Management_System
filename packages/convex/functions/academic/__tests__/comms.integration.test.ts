import { convexTest } from "convex-test";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import schema from "../../../schema";
import rateLimiterSchema from "../../../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { cancelCampaignBySourceOrIdHelper, enqueueCampaign, enqueueParentCampaignHelper } from "../comms";
import { formatEmailFrom, formatEmailReplyTo, resolveConfiguredEmailSender } from "../emailSender";
import { billingNoticeMessage } from "../commsTemplates";
import { eligibleBillingDeliveries, noticeAudience, noticeInvoiceVersion, readBillingEmailSettings } from "../../billingNoticeEligibility";
import { seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";
import { readEventContribution } from "../../eventContributions";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const rateModules = import.meta.glob("../../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const comms = api.functions.academic.comms;
const notices = api.functions.billingNotices;
const queue = internal.functions.academic.commsQueue;
const worker = internal.functions.academic.comms.processCommsCampaignBatch;
const dispatch = internal.functions.academic.commsDispatch;
const observability = api.functions.platform.commsObservability;
const fixtureTime = Date.parse("2026-09-10T18:00:00Z");
const utcDate = "2026-09-10";
const midnightResume = Date.parse("2026-09-11T00:05:00Z");
const dates = { utcDate, utcMonth: "2026-09", windowStartMs: Date.parse("2026-08-12T00:00:00Z") };
const stamp = { createdAt: 1, updatedAt: 1 };
const identity = (subject: string) => ({ subject, tokenIdentifier: `test|${subject}` });

type SentEmail = { from: string; to: string[]; reply_to?: string[]; subject: string; text: string; html: string };

function parseBatch(request: RequestInit | undefined): SentEmail[] {
  return JSON.parse(String(request?.body));
}

function providerResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(fixtureTime);
  vi.stubEnv("RESEND_API_KEY", "mock-only-secret");
  vi.stubEnv("MELO_EMAIL_FROM", "Melo <notices@verified.example>");
  vi.stubEnv("PORTAL_BASE_URL", "https://families.example.test");
  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "");
  vi.stubEnv("RESEND_MONTHLY_QUOTA_LIMIT", "");
  vi.stubEnv("MELO_BILLING_EMAILS_DISABLED", "");
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, request) => {
    if (url !== "https://api.resend.com/emails/batch") throw new Error("Unexpected HTTP request");
    const count = parseBatch(request).length;
    return providerResponse(200, { data: Array.from({ length: count }, (_, i) => ({ id: `accepted-${i}` })) });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function fixture() {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const ids = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", {
      ...stamp, name: "Example School & Co", slug: "comms", status: "active", timezone: "America/New_York",
      contactEmail: " FRONTDESK@school.example ", commsSenderDisplayName: "Family Office\r\n<Updates>",
    });
    const otherSchoolId = await ctx.db.insert("schools", { ...stamp, name: "Other School", slug: "other" });
    const adminId = await ctx.db.insert("users", {
      ...stamp, schoolId, authId: "school-admin", authTokenIdentifier: identity("school-admin").tokenIdentifier,
      name: "School Admin", role: "admin", email: "admin@school.example",
    });
    const otherAdminId = await ctx.db.insert("users", { ...stamp, schoolId: otherSchoolId, authId: "other-admin",
      authTokenIdentifier: identity("other-admin").tokenIdentifier, name: "Other Admin", role: "admin", email: "admin@other.example" });
    for (const [authId, isActive] of [["platform-admin", true], ["inactive-platform", false]] as const) {
      await ctx.db.insert("platformAdmins", {
        ...stamp, authId, authTokenIdentifier: identity(authId).tokenIdentifier, email: `${authId}@example.test`, name: authId, isActive,
      });
    }
    const classId = await ctx.db.insert("classes", { ...stamp, schoolId, name: "Primary 1", level: "Primary" });
    const otherClassId = await ctx.db.insert("classes", { ...stamp, schoolId: otherSchoolId, name: "Primary 1", level: "Primary" });
    const sessionId = await ctx.db.insert("academicSessions", { ...stamp, schoolId, name: "2026", isActive: true, startDate: 1, endDate: 100 });
    const termId = await ctx.db.insert("academicTerms", { ...stamp, schoolId, sessionId, name: "Term 1", isActive: true, startDate: 1, endDate: 100 });
    return { schoolId, otherSchoolId, adminId, otherAdminId, classId, otherClassId, sessionId, termId };
  });
  const admin = t.withIdentity(identity("school-admin"));
  const otherAdmin = t.withIdentity(identity("other-admin"));
  const platform = t.withIdentity(identity("platform-admin"));
  const campaign = (id: Id<"commsCampaigns">) => t.run((ctx) => ctx.db.get(id));
  const usage = (date = utcDate) => t.run((ctx) => ctx.db.query("commsProviderUsageDaily").withIndex("by_provider_and_utcDate", (q) =>
    q.eq("provider", "resend").eq("utcDate", date)).unique());
  const deliveries = (campaignId: Id<"commsCampaigns">) => admin.query(comms.getCommsCampaignDeliveries, { campaignId, schoolId: ids.schoolId });
  type EnqueueArgs = Parameters<typeof enqueueParentCampaignHelper>[1];
  const enqueue = (args: Partial<EnqueueArgs> = {}) => t.run((ctx) => enqueueParentCampaignHelper(ctx, {
    schoolId: ids.schoolId, createdBy: ids.adminId, triggerKind: "result_release",
    studentIds: "all_active", scheduledFor: Date.now(), ...args,
  }));
  return { t, admin, otherAdmin, platform, campaign, usage, deliveries, enqueue, ...ids };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function addFamily(f: Fixture, label: string, emails: string[], options: { students?: number; school?: "other" } = {}) {
  const foreign = options.school === "other";
  const schoolId = foreign ? f.otherSchoolId : f.schoolId;
  const classId = foreign ? f.otherClassId : f.classId;
  const actor = foreign ? f.otherAdminId : f.adminId;
  return f.t.run(async (ctx) => {
    const audit = { ...stamp, schoolId, createdBy: actor, updatedBy: actor };
    const familyId = await ctx.db.insert("families", { ...audit, name: label });
    const parents = [];
    for (const [index, email] of emails.entries()) {
      const authId = `${label}-parent-${index}`;
      const parentUserId = await ctx.db.insert("users", { ...stamp, schoolId, authId, email,
        authTokenIdentifier: identity(authId).tokenIdentifier, name: `Parent ${index}`, role: "parent" });
      await ctx.db.insert("familyMembers", { ...audit, familyId, parentUserId, isPrimaryContact: index === 0 });
      parents.push(parentUserId);
    }
    const students = [];
    for (let i = 0; i < (options.students ?? 1); i++) {
      const name = `${label}-student-${i}`;
      const userId = await ctx.db.insert("users", { ...stamp, schoolId, authId: name, name, email: `${name}@school.local`, role: "student" });
      const studentId = await ctx.db.insert("students", { ...stamp, schoolId, classId, familyId, userId,
        admissionNumber: `${label}-${i}`, guardianEmail: "unlinked@school.example" });
      students.push(studentId);
    }
    return { familyId, parents, students };
  });
}

async function billingNoticeFixture() {
  const f = await fixture();
  const family = await addFamily(f, "fee-family", ["shared@family.example", "SHARED@family.example"], { students: 2 });
  const other = await addFamily(f, "other-family", ["other@family.example"]);
  const { schoolId, classId, sessionId, termId } = f;
  const { invoiceIds, applicationId } = await f.t.run(async ctx => {
    await ctx.db.patch("schools", schoolId, { features: ALL_SCHOOL_MODULE_FEATURES });
    const feePlanId = await ctx.db.insert("feePlans", { ...stamp, schoolId, name: "School fees", currency: "NGN", lineItems: [],
      installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 30, firstDueDays: 1 }, isActive: true, createdBy: f.adminId, updatedBy: f.adminId });
    const applicationId = await ctx.db.insert("feePlanApplications", { ...stamp, schoolId, classId, sessionId, termId, feePlanId,
      studentCount: 3, createdInvoiceCount: 2, skippedInvoiceCount: 1, createdBy: f.adminId });
    const invoiceIds = [];
    for (const [i, studentId] of [...family.students, ...other.students, family.students[0], family.students[1]].entries()) {
      invoiceIds.push(await ctx.db.insert("studentInvoices", { ...stamp, schoolId, classId, sessionId, termId, studentId, feePlanId,
        feePlanApplicationId: i < 2 ? applicationId : undefined, invoiceNumber: `INVOICE-PRIVATE-${i}`, feePlanNameSnapshot: "School fees",
        currency: "NGN", lineItems: [], installmentSchedule: [], subtotal: 100, waiverAmount: 0, discountAmount: 0, totalAmount: 100,
        amountPaid: i === 1 ? 20 : 0, balanceDue: i === 1 ? 80 : 100,
        status: i === 1 ? "partially_paid" : i === 3 ? "draft" : i === 4 ? "cancelled" : "issued", dueDate: 100, issuedAt: 1, issuedBy: f.adminId }));
    }
    for (const id of [...family.parents, ...other.parents]) {
      const user = await ctx.db.get("users", id);
      if (!user) throw new Error("Missing fixture guardian");
      const address = user.email.toLowerCase();
      const personId = await ctx.db.insert("persons", { ...stamp, name: user.name, email: address, status: "active", authTokenIdentifier: user.authTokenIdentifier });
      await ctx.db.patch("users", id, { personId });
      await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: id, isDefaultBranch: true, status: "active", joinedAt: 1, updatedAt: 1 });
    }
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("billing-only").tokenIdentifier, ["finance.reports.view"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], identity("mail-only").tokenIdentifier, ["comms.parents.send"]);
    return { invoiceIds, applicationId };
  });
  const settingsArgs = { schoolId };
  const setBillingEmails = async (enabled: boolean) => {
    const current = await f.admin.query(notices.getBillingEmailSettings, settingsArgs);
    return f.admin.mutation(notices.saveBillingEmailSettings, { ...settingsArgs, enabled, expectedRevision: current.revision });
  };
  return { ...f, family, other, invoiceIds, applicationId, setBillingEmails };
}

it("queues a reviewed cancellation notice only for cancelled issued bills and never duplicates it on retry", async () => {
  const f = await billingNoticeFixture();
  const args = { feePlanApplicationId: f.applicationId, sendNotices: true };
  await f.setBillingEmails(true);
  const preview = await f.admin.query(api.functions.billing.previewCancelFeePlanBatch, args);
  expect(preview).toMatchObject({ counts: { cancellable: 1, paid: 1 }, noticeCount: 1 });
  const request = { ...args, reviewedVersion: preview.reviewedVersion, reason: "Internal staff note", idempotencyKey: crypto.randomUUID() };
  const cancel = () => f.admin.mutation(api.functions.billing.cancelFeePlanBatch, request);
  expect(await cancel()).toEqual({ cancelledCount: 1, noticeCount: 1 });
  expect(await cancel()).toEqual({ cancelledCount: 1, noticeCount: 1 });
  const guardian = f.t.withIdentity(identity("fee-family-parent-0"));
  const portal = await guardian.query(api.functions.portal.getBillingData, { studentId: f.family.students[0] });
  expect(portal.invoices.find(invoice => invoice.invoiceId === f.invoiceIds[0])).toMatchObject({ status: "cancelled", canPayOnline: false, subtotal: 100 });
  await f.t.run(async ctx => {
    const campaign = await ctx.db.query("commsCampaigns").unique();
    if (!campaign) throw new Error("Missing queued cancellation");
    expect(campaign).toMatchObject({ triggerKind: "bill_cancelled", totalRecipients: 1,
      billingNoticeSnapshot: { invoices: [{ invoiceId: f.invoiceIds[0] }] } });
    expect(campaign.billingNoticeSnapshot?.invoices).toHaveLength(1);
    expect(campaign.billingNoticeSnapshot?.message.text).not.toContain("Internal staff note");
    const rows = await ctx.db.query("commsDeliveries").take(2);
    expect(await eligibleBillingDeliveries(ctx, campaign, "bill_cancelled", rows)).toHaveLength(1);
  });
});

async function seedReviewedBillingCampaign(f: Awaited<ReturnType<typeof billingNoticeFixture>>,
  kind: "new_bill" | "fee_reminder", key: string, version: string) {
  return f.t.run(async ctx => {
    const school = await ctx.db.get("schools", f.schoolId);
    if (!school) throw new Error("Missing fixture school");
    const message = billingNoticeMessage(school, kind);
    if (!message) throw new Error("Missing fixture sender");
    const invoices = (await Promise.all(f.invoiceIds.slice(0, 2).map(id => ctx.db.get("studentInvoices", id))))
      .flatMap(row => row ? [row] : []);
    const audience = await noticeAudience(ctx, f.schoolId, kind, invoices);
    const scope = kind === "new_bill" ? ["batch", f.applicationId] : ["class", f.classId, f.termId];
    const settingsRevision = (await readBillingEmailSettings(ctx, f.schoolId))?.billingEmailsRevision ?? 0;
    return enqueueCampaign(ctx, school, {
      createdBy: f.adminId, audienceKind: "parents", templateKey: kind, triggerKind: kind,
      sourceType: "billing_notice", sourceId: key, billingNoticeReview: JSON.stringify([kind, scope, version]),
      billingNoticeSnapshot: { settingsRevision, classId: f.classId, termId: f.termId, sessionId: f.sessionId, message,
        invoices: invoices.map(row => ({ invoiceId: row._id, version: noticeInvoiceVersion(row) })) },
      recipients: audience.filter(row => row.bindings.length).map(({ recipient, bindings }) => ({ ...recipient, billingEmailBindings: bindings })),
      skippedNoEmailCount: 0, scheduledFor: fixtureTime,
    });
  });
}

it("billing notice gate blocks new queue work and preserves only exact authorized replay", async () => {
  const f = await billingNoticeFixture();
  const args = { schoolId: f.schoolId, kind: "new_bill" as const, scope: { kind: "batch" as const, applicationId: f.applicationId } };
  for (const subject of ["billing-only", "mail-only", "other-admin"]) {
    await expect(f.t.withIdentity(identity(subject)).query(notices.previewBillingNotice, { ...args, utcDate })).rejects.toThrow();
  }
  const reviewed = await f.admin.query(notices.previewBillingNotice, { ...args, utcDate });
  expect(reviewed).toMatchObject({ recipientCount: 1, guardianCount: 2, eligibleCount: 2, skippedAtIssue: 1, deliveryEnabled: false });
  expect(reviewed.invoices.map(row => row.invoiceId).sort()).toEqual(f.invoiceIds.slice(0, 2).sort());
  expect(JSON.stringify(reviewed)).not.toContain("shared@family.example");
  const request = { ...args, reviewedVersion: reviewed.reviewedVersion, idempotencyKey: crypto.randomUUID() };
  const writes = () => f.t.run(async ctx => [
    await ctx.db.query("commsCampaigns").take(3), await ctx.db.query("commsDeliveries").take(3),
    await ctx.db.query("auditEvents").take(3), await ctx.db.system.query("_scheduled_functions").take(3),
  ]);
  const before = await writes();
  await expect(f.admin.mutation(notices.queueBillingNotice, request)).rejects.toThrow(/turned off or paused/);
  expect(await writes()).toEqual(before);
  const campaignId = await seedReviewedBillingCampaign(f, "new_bill", request.idempotencyKey, request.reviewedVersion);
  const seeded = await writes();
  expect(await f.admin.mutation(notices.queueBillingNotice, request)).toEqual({ campaignId, recipientCount: 1 });
  await expect(f.admin.mutation(notices.queueBillingNotice, { ...request, reviewedVersion: "0".repeat(64) })).rejects.toThrow(/different review/);
  expect(await writes()).toEqual(seeded);
  const campaign = await f.campaign(campaignId);
  expect(campaign?.billingNoticeSnapshot?.message.text).toContain("View Billing: https://families.example.test/billing");
  expect(campaign?.billingNoticeSnapshot?.message.text).not.toMatch(/PRIVATE|shared@|₦/);
  expect(await f.admin.query(comms.listCommsCampaigns, { schoolId: f.schoolId })).toEqual([
    expect.not.objectContaining({ billingNoticeSnapshot: expect.anything() }),
  ]);
  await f.t.action(worker, { campaignId });
  expect(await f.campaign(campaignId)).toMatchObject({ status: "cancelled", sentCount: 0 });
  expect((await f.t.run(ctx => ctx.db.get("studentInvoices", f.invoiceIds[0])))?.status).toBe("issued");
  expect(fetch).not.toHaveBeenCalled();
});

it("audits school-scoped settings and rechecks the school switch and emergency pause before sending", async () => {
  const f = await billingNoticeFixture();
  const school = { schoolId: f.schoolId };
  const enable = { ...school, enabled: true, expectedRevision: 0 };
  const guardian = f.t.withIdentity(identity("fee-family-parent-0"));
  for (const actor of [f.otherAdmin, guardian, f.platform, f.t.withIdentity(identity("mail-only"))]) {
    await expect(actor.query(notices.getBillingEmailSettings, school)).rejects.toThrow();
    await expect(actor.mutation(notices.saveBillingEmailSettings, enable)).rejects.toThrow();
  }
  expect(await f.admin.query(notices.getBillingEmailSettings, school)).toMatchObject({ billingEmailsEnabled: false, revision: 0 });
  const args = { ...school, kind: "new_bill" as const, scope: { kind: "batch" as const, applicationId: f.applicationId } };
  const review = () => f.admin.query(notices.previewBillingNotice, { ...args, utcDate });
  const queueNotice = (reviewedVersion: string) => f.admin.mutation(notices.queueBillingNotice, {
    ...args, reviewedVersion, idempotencyKey: crypto.randomUUID(),
  });
  const offReview = await review();
  expect(await f.admin.mutation(notices.saveBillingEmailSettings, enable)).toMatchObject({ billingEmailsEnabled: true, revision: 1 });
  expect(await f.admin.mutation(notices.saveBillingEmailSettings, enable)).toMatchObject({ billingEmailsEnabled: true, revision: 1 });
  expect(await f.t.run(ctx => readBillingEmailSettings(ctx, f.schoolId))).not.toHaveProperty("defaultDueDays");
  await expect(queueNotice(offReview.reviewedVersion)).rejects.toThrow(/Review them again/);
  const onReview = await review();
  expect(onReview).toMatchObject({ deliveryEnabled: true, recipientCount: 1 });
  const first = await queueNotice(onReview.reviewedVersion);
  await f.t.action(worker, { campaignId: first.campaignId });
  expect(await f.campaign(first.campaignId)).toMatchObject({ sentCount: 1, status: "completed" });
  const [[, request]] = vi.mocked(fetch).mock.calls;
  expect(parseBatch(request)).toMatchObject([{ to: ["shared@family.example"], text: expect.stringContaining("https://families.example.test/billing") }]);
  const content = parseBatch(request).map(({ subject, text, html }) => [subject, text, html].join(" ")).join(" ");
  expect(content).not.toMatch(/fee-family-student|INVOICE-PRIVATE|₦|bank/i);

  const paused = await queueNotice(onReview.reviewedVersion);
  vi.stubEnv("MELO_BILLING_EMAILS_DISABLED", "true");
  expect(await review()).toMatchObject({ billingEmailsEnabled: true, deliveryEnabled: false });
  await expect(queueNotice(onReview.reviewedVersion)).rejects.toThrow(/turned off or paused/);
  await f.t.action(worker, { campaignId: paused.campaignId });
  expect(await f.campaign(paused.campaignId)).toMatchObject({ status: "cancelled", sentCount: 0 });
  vi.stubEnv("MELO_BILLING_EMAILS_DISABLED", "");

  const staleCampaign = await queueNotice(onReview.reviewedVersion);
  await f.setBillingEmails(false);
  expect(await review()).toMatchObject({ billingEmailsEnabled: false, deliveryEnabled: false });
  await f.setBillingEmails(true);
  await expect(queueNotice(onReview.reviewedVersion)).rejects.toThrow(/Review them again/);
  await f.t.action(worker, { campaignId: staleCampaign.campaignId });
  expect(await f.campaign(staleCampaign.campaignId)).toMatchObject({ status: "cancelled", sentCount: 0 });
  expect(fetch).toHaveBeenCalledTimes(1);
  const events = await f.t.run(ctx => ctx.db.query("auditEvents").take(10));
  expect(events.filter(event => event.targetType === "schoolBillingSettings").map(event => [event.schoolId, event.action])).toEqual([
    [f.schoolId, "enabled_billing_emails"], [f.schoolId, "disabled_billing_emails"], [f.schoolId, "enabled_billing_emails"],
  ]);
});

it("reviews and queues a payment reminder for exactly one invoice", async () => {
  const f = await billingNoticeFixture();
  await f.setBillingEmails(true);
  const invoiceId = f.invoiceIds[1];
  const args = { schoolId: f.schoolId, kind: "fee_reminder" as const, scope: { kind: "invoice" as const, invoiceId } };
  const preview = await f.admin.query(notices.previewBillingNotice, { ...args, utcDate });
  expect(preview).toMatchObject({ subject: expect.stringContaining("school fees are outstanding"),
    invoices: [{ invoiceId, state: "eligible" }], recipientCount: 1 });
  const newBill = await f.admin.query(notices.previewBillingNotice, { ...args, kind: "new_bill", utcDate });
  expect(newBill.reviewedVersion).not.toBe(preview.reviewedVersion);
  const queue = (reviewedVersion: string) => f.admin.mutation(notices.queueBillingNotice, { ...args, reviewedVersion, idempotencyKey: crypto.randomUUID() });
  await expect(queue(newBill.reviewedVersion)).rejects.toThrow(/Review them again/);
  const queued = await queue(preview.reviewedVersion);
  expect(await f.campaign(queued.campaignId)).toMatchObject({ triggerKind: "fee_reminder",
    billingNoticeSnapshot: { invoices: [{ invoiceId }] } });
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { status: "paid", balanceDue: 0 }));
  await expect(queue(preview.reviewedVersion)).rejects.toThrow(/Review them again/);
});

it("billing notice rejects foreign and missing invoice terms", async () => {
  const f = await billingNoticeFixture();
  const args = { schoolId: f.schoolId, utcDate, kind: "new_bill" as const, scope: { kind: "invoice" as const, invoiceId: f.invoiceIds[0] } };
  const badTerm = await f.t.run(async ctx => {
    const foreign = await ctx.db.insert("academicTerms", { ...stamp, schoolId: f.otherSchoolId, sessionId: f.sessionId,
      name: "Foreign term", startDate: 1, endDate: 10, isActive: true });
    await ctx.db.patch("studentInvoices", f.invoiceIds[0], { termId: foreign });
    return foreign;
  });
  await expect(f.admin.query(notices.previewBillingNotice, args)).rejects.toThrow(/term is unavailable/);
  await f.t.run(ctx => ctx.db.delete("academicTerms", badTerm));
  await expect(f.admin.query(notices.previewBillingNotice, args)).rejects.toThrow(/term is unavailable/);
});

it("billing notice retry previews only unchanged reviewed invoices and exact content, but cannot add work while disabled", async () => {
  const f = await billingNoticeFixture();
  await f.setBillingEmails(true);
  const campaignId = await seedReviewedBillingCampaign(f, "fee_reminder", crypto.randomUUID(), "1".repeat(64));
  const args = { schoolId: f.schoolId, campaignId };
  await f.t.run(async ctx => {
    const [delivery] = await ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", q => q.eq("campaignId", campaignId).eq("state", "pending")).take(1);
    await ctx.db.patch("commsDeliveries", delivery._id, { state: "failed", lastErrorCode: "resend_rejected" });
    const { _id, _creationTime, ...fields } = delivery;
    await ctx.db.insert("commsDeliveries", { ...fields, dedupeKey: "unconfirmed-fixture", state: "failed", lastErrorCode: "provider_unconfirmed" });
    await ctx.db.patch("commsCampaigns", campaignId, { status: "completed_with_errors", failedCount: 2 });
    await ctx.db.patch("studentInvoices", f.invoiceIds[0], { status: "paid", balanceDue: 0 });
  });
  const preview = () => f.admin.query(notices.previewBillingNoticeRetry, args);
  expect(await preview()).toMatchObject({ eligibleCount: 1, unconfirmedCount: 1, deliveryEnabled: true });
  vi.stubEnv("MELO_BILLING_EMAILS_DISABLED", "true");
  const initial = await preview();
  expect(initial).toMatchObject({ eligibleCount: 0, unconfirmedCount: 1, deliveryEnabled: false });
  const exact = { ...args, reviewedVersion: initial.reviewedVersion, idempotencyKey: crypto.randomUUID() };
  const prior = await f.deliveries(campaignId);
  const unchanged = await f.campaign(campaignId);
  for (const subject of ["billing-only", "mail-only", "other-admin"]) {
    const actor = f.t.withIdentity(identity(subject));
    await expect(actor.query(notices.previewBillingNoticeRetry, args)).rejects.toThrow();
    await expect(actor.mutation(notices.retryBillingNotice, exact)).rejects.toThrow();
  }
  await expect(f.admin.mutation(comms.retryFailedCommsDeliveries, args)).rejects.toThrow(/separate review/);
  await expect(f.admin.mutation(notices.retryBillingNotice, exact)).rejects.toThrow(/turned off or paused/);
  expect(await f.deliveries(campaignId)).toEqual(prior);
  expect(await f.campaign(campaignId)).toEqual(unchanged);
  const retryWork = () => f.t.run(async ctx => [await ctx.db.query("billingNoticeRetryReceipts").take(2),
    await ctx.db.query("auditEvents").take(2), await ctx.db.system.query("_scheduled_functions").take(2)]);
  const untouched = await retryWork();
  expect(untouched[0]).toEqual([]);
  expect(untouched[1]).toHaveLength(1);
  await f.t.run(ctx => ctx.db.insert("billingNoticeRetryReceipts", { ...exact, actorId: f.adminId, requeuedCount: 1, unconfirmedCount: 1 }));
  const withReceipt = await retryWork();
  expect(await f.admin.mutation(notices.retryBillingNotice, exact)).toEqual({ requeuedCount: 1, unconfirmedCount: 1 });
  expect(await retryWork()).toEqual(withReceipt);
  expect(await f.campaign(campaignId)).toEqual(unchanged);
  await expect(f.admin.mutation(notices.retryBillingNotice, { ...exact, reviewedVersion: "0".repeat(64) })).rejects.toThrow(/different review/);

  vi.stubEnv("MELO_BILLING_EMAILS_DISABLED", "");
  await f.t.run(ctx => ctx.db.patch("studentInvoices", f.invoiceIds[1], { balanceDue: 79, amountPaid: 21 }));
  expect(await preview()).toMatchObject({ eligibleCount: 0, unconfirmedCount: 1 });
  await f.t.run(ctx => ctx.db.patch("studentInvoices", f.invoiceIds[1], { balanceDue: 80, amountPaid: 20 }));
  vi.stubEnv("PORTAL_BASE_URL", "https://changed.example.test");
  expect(await preview()).toMatchObject({ eligibleCount: 0 });
  vi.stubEnv("PORTAL_BASE_URL", "https://families.example.test");
  await f.t.run(ctx => ctx.db.patch("schools", f.schoolId, { commsSenderDisplayName: "Changed sender" }));
  expect(await preview()).toMatchObject({ eligibleCount: 0 });
  expect(fetch).not.toHaveBeenCalled();
});

it("billing notice includes linked staff guardians in shared mailbox consent without changing academic audiences", async () => {
  const f = await billingNoticeFixture();
  await f.setBillingEmails(true);
  const staffGuardian = f.family.parents[1];
  await f.t.run(ctx => ctx.db.patch("users", staffGuardian, { role: "teacher" }));
  const args = { schoolId: f.schoolId, kind: "new_bill" as const, scope: { kind: "batch" as const, applicationId: f.applicationId }, utcDate };
  expect(await f.admin.query(notices.previewBillingNotice, args)).toMatchObject({ guardianCount: 2, recipientCount: 1 });
  const campaignId = await seedReviewedBillingCampaign(f, "new_bill", crypto.randomUUID(), "1".repeat(64));
  await f.t.run(async ctx => {
    await ctx.db.insert("guardianBillingEmailChoices", { schoolId: f.schoolId, guardianId: staffGuardian, choices: {
      new_bill: { enabled: false, address: "shared@family.example", revision: 1 },
    } });
    const campaign = await ctx.db.get("commsCampaigns", campaignId);
    if (!campaign) throw new Error("Missing fixture campaign");
    const rows = await ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", q => q.eq("campaignId", campaignId).eq("state", "pending")).take(2);
    expect(await eligibleBillingDeliveries(ctx, campaign, "new_bill", rows)).toEqual([]);
  });
  expect(await f.admin.query(notices.previewBillingNotice, args)).toMatchObject({ recipientCount: 0, optedOutGuardianCount: 1 });
  expect(await f.admin.query(comms.previewParentEmailAudience, { schoolId: f.schoolId, utcDate,
    scope: { kind: "students", studentIds: f.family.students } })).toMatchObject({ deliverableGuardianCount: 1, uniqueEmailCount: 1 });
});

it("keeps a guardian's opt-out out of review, queue and provider dispatch, even for a shared address", async () => {
  const f = await billingNoticeFixture();
  await f.setBillingEmails(true);
  const preferences = api.functions.guardianBillingEmail;
  const guardian = f.t.withIdentity(identity("fee-family-parent-1"));
  await f.t.run(ctx => ctx.db.patch("users", f.family.parents[1], { role: "teacher" }));
  const schoolId = f.schoolId;
  const args = { schoolId, kind: "fee_reminder" as const, scope: { kind: "class" as const, classId: f.classId, termId: f.termId } };
  const review = () => f.admin.query(notices.previewBillingNotice, { ...args, utcDate });
  const queueNotice = (reviewedVersion: string) => f.admin.mutation(notices.queueBillingNotice, {
    ...args, reviewedVersion, idempotencyKey: crypto.randomUUID(),
  });
  const setPreference = async (enabled: boolean) => {
    const prefs = await guardian.query(preferences.getOwnBillingEmailChoices, { schoolId });
    const choice = prefs?.choices.find(row => row.category === "fee_reminder");
    if (!choice) throw new Error("Missing guardian preference");
    return guardian.mutation(preferences.setOwnBillingEmailChoice, { schoolId, ...choice, enabled, idempotencyKey: crypto.randomUUID() });
  };

  const before = await review();
  expect(before).toMatchObject({ recipientCount: 2, optedOutGuardianCount: 0 });
  const queued = await queueNotice(before.reviewedVersion);
  await setPreference(false);
  const after = await review();
  expect(after).toMatchObject({ recipientCount: 1, optedOutGuardianCount: 1, skippedStudentCount: 2 });
  expect(JSON.stringify(after)).not.toContain("shared@family.example");
  await expect(queueNotice(before.reviewedVersion)).rejects.toThrow(/Review them again/);
  expect(await queueNotice(after.reviewedVersion)).toMatchObject({ recipientCount: 1 });
  await f.t.action(worker, { campaignId: queued.campaignId });
  expect(await f.campaign(queued.campaignId)).toMatchObject({ billingSkippedCount: 1, sentCount: 1 });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(parseBatch(vi.mocked(fetch).mock.calls[0][1])).toMatchObject([{ to: ["other@family.example"] }]);

  await setPreference(true);
  const restored = await review();
  expect(restored).toMatchObject({ recipientCount: 2, optedOutGuardianCount: 0 });
  expect(restored.reviewedVersion).not.toBe(before.reviewedVersion);
});

it("lets guardians save versioned school choices without reviving pending or rejected billing mail", async () => {
  const f = await billingNoticeFixture();
  const preferences = api.functions.guardianBillingEmail;
  const actor = f.t.withIdentity(identity("fee-family-parent-0"));
  const coGuardian = f.t.withIdentity(identity("fee-family-parent-1"));
  const school = { schoolId: f.schoolId };
  const otherSchool = { schoolId: f.otherSchoolId };
  const [guardianId] = f.family.parents;
  const foreign = await addFamily(f, "other-school-member", ["shared@family.example"], { school: "other" });
  const personId = await f.t.run(async ctx => {
    const user = await ctx.db.get("users", guardianId);
    if (!user?.personId) throw new Error("Missing guardian profile");
    await ctx.db.patch("schools", f.otherSchoolId, { status: "active" });
    await ctx.db.patch("users", foreign.parents[0], { personId: user.personId, authId: user.authId, authTokenIdentifier: user.authTokenIdentifier });
    await ctx.db.insert("branchMemberships", { ...otherSchool, personId: user.personId, legacyUserId: foreign.parents[0], isDefaultBranch: false,
      status: "active", joinedAt: 1, updatedAt: 1 });
    return user.personId;
  });
  const schools = (studentId: Id<"students">) => actor.query(preferences.listOwnBillingEmailSchools, { studentId });
  expect(await schools(f.family.students[1])).toEqual(expect.arrayContaining([
    expect.objectContaining({ schoolId: f.schoolId, billingStudentId: f.family.students[1] }),
    expect.objectContaining({ schoolId: f.otherSchoolId, billingStudentId: foreign.students[0] }),
  ]));
  expect(await schools(foreign.students[0])).toEqual(expect.arrayContaining([
    expect.objectContaining({ schoolId: f.schoolId, billingStudentId: f.family.students[0] }),
    expect.objectContaining({ schoolId: f.otherSchoolId, billingStudentId: foreign.students[0] }),
  ]));
  expect(await schools(f.other.students[0])).toEqual(expect.arrayContaining([
    expect.objectContaining({ schoolId: f.schoolId, billingStudentId: f.family.students[0] }),
  ]));
  await f.t.run(ctx => ctx.db.patch("students", foreign.students[0], { isArchived: true }));
  expect(await schools(foreign.students[0])).toEqual(expect.arrayContaining([
    expect.objectContaining({ schoolId: f.otherSchoolId, billingStudentId: null }),
  ]));
  const own = async (target = school) => {
    const result = await actor.query(preferences.getOwnBillingEmailChoices, target);
    if (!result) throw new Error("Guardian did not see their choices");
    return result;
  };
  const initial = await own();
  expect(initial).toMatchObject({ canSave: true, deliveryEnabled: false,
    choices: [{ category: "new_bill", enabled: true }, { category: "fee_reminder", enabled: true }, { category: "school_contributions", enabled: false }] });
  expect(JSON.stringify(initial)).not.toContain("shared@family.example");
  const on = { ...school, ...initial.choices[0], enabled: true, idempotencyKey: crypto.randomUUID() };
  await expect(f.admin.mutation(preferences.setOwnBillingEmailChoice, on)).rejects.toThrow();
  await expect(coGuardian.mutation(preferences.setOwnBillingEmailChoice, on)).rejects.toThrow(/changed/);
  await expect(actor.mutation(preferences.setOwnBillingEmailChoice, { ...on, ...otherSchool })).rejects.toThrow(/changed/);
  expect(await coGuardian.query(preferences.getOwnBillingEmailChoices, otherSchool)).toBeNull();
  expect(await actor.mutation(preferences.setOwnBillingEmailChoice, on)).toEqual({ revision: 1 });
  expect((await own(otherSchool)).choices.map(row => row.enabled)).toEqual([true, true, false]);
  expect((await own()).choices.map(row => row.enabled)).toEqual([true, true, false]);
  await f.setBillingEmails(true);

  const campaignId = await seedReviewedBillingCampaign(f, "new_bill", crypto.randomUUID(), "1".repeat(64));
  const pendingEligible = () => f.t.run(async ctx => {
    const campaign = await ctx.db.get("commsCampaigns", campaignId);
    if (!campaign) throw new Error("Missing fixture campaign");
    const pending = await ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", q =>
      q.eq("campaignId", campaignId).eq("state", "pending")).take(2);
    return (await eligibleBillingDeliveries(ctx, campaign, "new_bill", pending)).length;
  });
  expect(await pendingEligible()).toBe(1);
  const off = { ...school, ...(await own()).choices[0], enabled: false, idempotencyKey: crypto.randomUUID() };
  expect(await actor.mutation(preferences.setOwnBillingEmailChoice, off)).toEqual({ revision: 2 });
  expect(await pendingEligible()).toBe(0);
  expect((await own(otherSchool)).choices[0].enabled).toBe(true);
  expect(await f.t.run(ctx => ctx.db.query("guardianBillingEmailChoices").withIndex("by_school_and_guardian", q =>
    q.eq("schoolId", f.schoolId).eq("guardianId", guardianId)).unique())).toMatchObject({ updatedAt: fixtureTime, updatedByUserId: guardianId });
  await expect(actor.mutation(preferences.setOwnBillingEmailChoice, { ...on, enabled: false })).rejects.toThrow(/different choice/);
  expect(await actor.mutation(preferences.setOwnBillingEmailChoice, on)).toEqual({ revision: 1 });
  expect((await own()).choices[0].enabled).toBe(false);
  await expect(actor.mutation(preferences.setOwnBillingEmailChoice, { ...on, idempotencyKey: crypto.randomUUID() })).rejects.toThrow(/changed/);
  const backOn = { ...school, ...(await own()).choices[0], enabled: true, idempotencyKey: crypto.randomUUID() };
  expect(await actor.mutation(preferences.setOwnBillingEmailChoice, backOn)).toEqual({ revision: 3 });
  expect(await pendingEligible()).toBe(0);

  const retryCampaign = await seedReviewedBillingCampaign(f, "new_bill", crypto.randomUUID(), "1".repeat(64));
  await f.t.run(async ctx => {
    const [delivery] = await ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", q =>
      q.eq("campaignId", retryCampaign).eq("state", "pending")).take(1);
    await ctx.db.patch("commsDeliveries", delivery._id, { state: "failed", lastErrorCode: "resend_rejected" });
    await ctx.db.patch("commsCampaigns", retryCampaign, { status: "completed_with_errors", failedCount: 1 });
  });
  const previewRetry = () => f.admin.query(notices.previewBillingNoticeRetry, { ...school, campaignId: retryCampaign });
  expect(await previewRetry()).toMatchObject({ eligibleCount: 1 });
  const oldAddressReview = (await own()).choices[0];
  await f.t.run(ctx => ctx.db.patch("persons", personId, { email: "updated@family.example" }));
  expect(await own()).toMatchObject({ canSave: false, choices: [{ enabled: false }, { enabled: false }, { enabled: false }] });
  expect(await previewRetry()).toMatchObject({ eligibleCount: 0 });
  await expect(actor.mutation(preferences.setOwnBillingEmailChoice, { ...school, ...oldAddressReview, enabled: false,
    idempotencyKey: crypto.randomUUID() })).rejects.toThrow(/address could not be confirmed/);
  await f.t.run(ctx => ctx.db.patch("users", guardianId, { email: "updated@family.example" }));
  await expect(actor.mutation(preferences.setOwnBillingEmailChoice, { ...school, ...oldAddressReview, enabled: true,
    idempotencyKey: crypto.randomUUID() })).rejects.toThrow(/changed/);
  expect((await own()).choices[0].enabled).toBe(false);
  const events = await f.t.run(ctx => ctx.db.query("auditEvents").take(5));
  expect(events.filter(event => event.action === "updated_own_billing_email_choice")).toMatchObject(Array.from({ length: 3 }, () => ({
    schoolId: f.schoolId, actorPersonId: personId, action: "updated_own_billing_email_choice",
  })));
  expect(fetch).not.toHaveBeenCalled();
});

async function contributionFixture() {
  const f = await billingNoticeFixture();
  const eventId = await f.t.run(async ctx => {
    await seedReviewedTenantOperatorWithCapabilities(ctx, [f.schoolId], identity("event-finance").tokenIdentifier,
      ["academic.classes.manage", "finance.reports.view", "comms.parents.send"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [f.schoolId], identity("finance-send").tokenIdentifier,
      ["finance.reports.view", "comms.parents.send"]);
    return ctx.db.insert("schoolEvents", { ...stamp, schoolId: f.schoolId, title: "Private school event", startDate: fixtureTime + 90_000,
      endDate: fixtureTime + 100_000, isAllDay: false, updatedBy: f.adminId });
  });
  const staff = f.t.withIdentity(identity("event-finance"));
  const guardians = f.family.parents.map((_, index) => f.t.withIdentity(identity(`fee-family-parent-${index}`)));
  const apiContribution = api.functions.eventContributions;
  const scope = { schoolId: f.schoolId, eventId };
  const optIn = async () => {
    for (const guardian of guardians) {
      const preferences = api.functions.guardianBillingEmail;
      const read = await guardian.query(preferences.getOwnBillingEmailChoices, { schoolId: f.schoolId });
      const category = read?.choices.find(choice => choice.category === "school_contributions");
      if (!category) throw new Error("Missing guardian contribution preference");
      expect(category.enabled).toBe(false);
      await guardian.mutation(preferences.setOwnBillingEmailChoice, { schoolId: f.schoolId,
        ...category, enabled: true, idempotencyKey: crypto.randomUUID() });
    }
  };
  return { ...f, staff, guardians, scope, apiContribution, optIn };
}

it("required contribution reviews only its exact issued bill and loses eligibility on clearance or unlink", async () => {
  const f = await contributionFixture();
  const kind = "required_contribution" as const;
  const selection = { kind, invoiceId: f.invoiceIds[0] };
  const args = { ...f.scope, selection, asOf: fixtureTime };
  const noEvent = f.t.withIdentity(identity("finance-send"));
  await expect(noEvent.query(f.apiContribution.previewEventContribution, args)).rejects.toThrow();
  await expect(f.staff.query(f.apiContribution.previewEventContribution, { ...args, selection: { kind, invoiceId: f.invoiceIds[3] } }))
    .rejects.toThrow(/issued bill/);
  const link = await f.staff.query(f.apiContribution.previewEventContribution, args);
  const request = { ...f.scope, selection, reviewedVersion: link.reviewedVersion, idempotencyKey: "link-required" };
  const contributionId = await f.staff.mutation(f.apiContribution.saveEventContribution, request);
  expect(await f.staff.mutation(f.apiContribution.saveEventContribution, request)).toBe(contributionId);
  const notice = { schoolId: f.schoolId, kind, scope: { kind: "contribution" as const, contributionId }, utcDate, asOf: fixtureTime };
  expect(await f.staff.query(notices.previewBillingNotice, notice)).toMatchObject({ eligibleCount: 1, recipientCount: 0, deliveryEnabled: false });
  await f.optIn();
  const reviewed = await f.staff.query(notices.previewBillingNotice, notice);
  expect(reviewed).toMatchObject({ eligibleCount: 1, recipientCount: 1, guardianCount: 2, invoices: [{ invoiceId: selection.invoiceId }] });
  expect(reviewed.body).not.toContain("Private school event");
  const { utcDate: _day, asOf: _time, ...queueScope } = notice;
  await expect(f.staff.mutation(notices.queueBillingNotice, { ...queueScope, reviewedVersion: reviewed.reviewedVersion,
    idempotencyKey: crypto.randomUUID() })).rejects.toThrow(/turned off or paused/);
  const { revision: settingsRevision } = await f.setBillingEmails(true);
  const enabled = await f.staff.query(notices.previewBillingNotice, notice);
  expect(enabled).toMatchObject({ billingEmailsEnabled: true, deliveryEnabled: false, recipientCount: 1 });
  await expect(f.staff.mutation(notices.queueBillingNotice, { ...queueScope, reviewedVersion: enabled.reviewedVersion,
    idempotencyKey: crypto.randomUUID() })).rejects.toThrow(/turned off or paused/);
  const campaignId = await f.t.run(async ctx => {
    const [school, invoice] = await Promise.all([ctx.db.get("schools", f.schoolId), ctx.db.get("studentInvoices", selection.invoiceId)]);
    if (!school || !invoice) throw new Error("Missing required contribution fixture");
    const message = billingNoticeMessage(school, kind);
    if (!message) throw new Error("Missing fixture sender");
    expect(message.text).toContain("https://families.example.test/billing");
    expect(JSON.stringify(message)).not.toContain(invoice.invoiceNumber);
    const audience = await noticeAudience(ctx, f.schoolId, kind, [invoice]);
    return enqueueCampaign(ctx, school, { createdBy: f.adminId, audienceKind: "parents", templateKey: kind, triggerKind: kind,
      sourceType: "billing_notice", sourceId: "fixture-required", billingNoticeSnapshot: { settingsRevision, message, contributionId,
        invoices: [{ invoiceId: invoice._id, version: noticeInvoiceVersion(invoice) }] },
      recipients: audience.filter(row => row.bindings.length).map(({ recipient, bindings }) => ({ ...recipient, billingEmailBindings: bindings })),
      skippedNoEmailCount: 0, scheduledFor: fixtureTime });
  });
  const eligible = () => f.t.run(async ctx => {
    const campaign = await ctx.db.get("commsCampaigns", campaignId);
    if (!campaign) throw new Error("Missing campaign");
    const rows = await ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", q =>
      q.eq("campaignId", campaignId).eq("state", "pending")).take(2);
    return (await eligibleBillingDeliveries(ctx, campaign, kind, rows, fixtureTime)).length;
  });
  expect(await eligible()).toBe(1);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", selection.invoiceId, { status: "paid", balanceDue: 0 }));
  expect(await eligible()).toBe(0);
  const revoke = { ...f.scope, selection: { kind, revoke: true as const } };
  const revoked = await f.staff.query(f.apiContribution.previewEventContribution, { ...revoke, asOf: fixtureTime });
  await f.staff.mutation(f.apiContribution.saveEventContribution, { ...revoke, reviewedVersion: revoked.reviewedVersion, idempotencyKey: "revoke-required" });
  expect(await f.t.run(ctx => readEventContribution(ctx, contributionId, f.schoolId, fixtureTime))).toBeNull();
  await f.t.action(worker, { campaignId });
  expect(fetch).not.toHaveBeenCalled();
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(1))).toEqual([]);
});

it("optional contribution uses the verified code for its bank label and withholds an unknown bank", async () => {
  const f = await contributionFixture();
  const bankAccountId = await f.t.run(async ctx => {
    const account = { ...stamp, schoolId: f.schoolId, bankName: "Untrusted bank label", bankCode: "044", accountName: "School Account",
      accountNumber: "1234562840", verifiedAt: fixtureTime, verifiedAccountName: "School Account", status: "active" as const, currency: "NGN" };
    await ctx.db.insert("schoolBankAccounts", { ...account, accountNumber: "1234561111", isDefault: true });
    return ctx.db.insert("schoolBankAccounts", { ...account, isDefault: false });
  });
  const kind = "optional_contribution" as const;
  const selection = { kind, studentIds: [f.family.students[0]], bankAccountId, expiresAt: fixtureTime + 20_000 };
  const args = { ...f.scope, selection, asOf: fixtureTime };
  const preview = await f.staff.query(f.apiContribution.previewEventContribution, args);
  expect(preview).toMatchObject({ invoice: null, destination: { bankName: "Access Bank", lastFour: "2840" },
    learners: [{ id: selection.studentIds[0], name: expect.any(String) }] });
  expect(JSON.stringify(preview)).not.toContain("1234562840");
  expect(await f.staff.query(f.apiContribution.getContributionOptions, f.scope)).toMatchObject({
    accounts: expect.arrayContaining([{ id: bankAccountId, bankName: "Access Bank", lastFour: "2840" }]),
  });
  const save = { ...f.scope, selection, reviewedVersion: preview.reviewedVersion, idempotencyKey: "publish-optional" };
  const contributionId = await f.staff.mutation(f.apiContribution.saveEventContribution, save);
  const list = (studentId = selection.studentIds[0]) => f.guardians[0].action(f.apiContribution.listOwnOptionalContributions, { studentId });
  expect(await list()).toMatchObject([{ contributionId, bankName: "Access Bank", accountNumber: "1234562840" }]);
  expect(await list(f.family.students[1])).toEqual([]);
  const summaryArgs = { studentId: selection.studentIds[0], asOf: fixtureTime };
  expect(await f.guardians[0].query(f.apiContribution.listOwnOptionalContributionSummaries, summaryArgs))
    .toEqual([{ contributionId, eventTitle: "Private school event", expiresAt: selection.expiresAt }]);
  const unrelated = f.t.withIdentity(identity("other-family-parent-0"));
  expect(await unrelated.query(f.apiContribution.listOwnOptionalContributionSummaries, summaryArgs)).toEqual([]);
  await expect(unrelated.action(f.apiContribution.listOwnOptionalContributions, { studentId: selection.studentIds[0] })).rejects.toThrow();
  expect(await unrelated.action(f.apiContribution.listOwnOptionalContributions, { studentId: f.other.students[0] })).toEqual([]);
  const notice = { schoolId: f.schoolId, kind, scope: { kind: "contribution" as const, contributionId }, utcDate, asOf: fixtureTime };
  expect(await f.staff.query(notices.previewBillingNotice, notice)).toMatchObject({ recipientCount: 0, invoices: [] });
  await f.optIn();
  expect(await f.staff.query(notices.previewBillingNotice, notice)).toMatchObject({ recipientCount: 1, deliveryEnabled: false, body: expect.stringMatching(/^Giving is optional/) });
  await f.t.run(ctx => ctx.db.patch("schoolBankAccounts", bankAccountId, { updatedAt: 2, bankCode: "unknown" }));
  expect(await list()).toEqual([]);
  expect(await f.guardians[0].query(f.apiContribution.listOwnOptionalContributionSummaries, summaryArgs)).toEqual([]);
  const options = await f.staff.query(f.apiContribution.getContributionOptions, f.scope);
  expect(options?.accounts.map(account => account.lastFour)).toEqual(["1111"]);
  await expect(f.staff.query(f.apiContribution.previewEventContribution, args)).rejects.toThrow(/recognized bank code/);
  await expect(f.staff.mutation(f.apiContribution.saveEventContribution, { ...save, idempotencyKey: "unknown-bank" }))
    .rejects.toThrow(/recognized bank code/);
  await expect(f.staff.query(notices.previewBillingNotice, notice)).rejects.toThrow(/unavailable/);
  await f.t.run(ctx => ctx.db.patch("schoolBankAccounts", bankAccountId, { updatedAt: 3, bankCode: "044", accountNumber: "1234569999" }));
  const refreshed = await f.staff.query(f.apiContribution.previewEventContribution, args);
  const renewed = await f.staff.mutation(f.apiContribution.saveEventContribution, { ...save,
    reviewedVersion: refreshed.reviewedVersion, idempotencyKey: "review-updated-bank" });
  expect(await list()).toMatchObject([{ contributionId: renewed, accountNumber: "1234569999" }]);
  vi.setSystemTime(selection.expiresAt);
  expect(await list()).toEqual([]);
  expect(await f.t.run(ctx => ctx.db.query("studentInvoices").take(6))).toHaveLength(f.invoiceIds.length);
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(1))).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it("optional contribution lookup ignores over 100 unrelated and superseded invitations", async () => {
  const f = await contributionFixture();
  const studentId = f.family.students[0];
  const expiresAt = fixtureTime + 20_000;
  const bankAccountId = await f.t.run(ctx => ctx.db.insert("schoolBankAccounts", {
    ...stamp, schoolId: f.schoolId, bankName: "Access Bank", bankCode: "044", accountName: "School Account", accountNumber: "1234562840",
    verifiedAt: fixtureTime, verifiedAccountName: "School Account", status: "active", currency: "NGN", isDefault: false,
  }));
  const kind = "optional_contribution" as const;
  const selection = { kind, studentIds: [studentId], bankAccountId, expiresAt };
  const publish = async (choice: typeof selection | { kind: typeof kind; revoke: true }, key: string) => {
    const args = { ...f.scope, selection: choice };
    const { reviewedVersion } = await f.staff.query(f.apiContribution.previewEventContribution, { ...args, asOf: fixtureTime });
    return f.staff.mutation(f.apiContribution.saveEventContribution, { ...args, reviewedVersion, idempotencyKey: key });
  };
  await f.t.run(async ctx => {
    const history = { ...f.scope, kind, selection, eventVersion: "historic", expiresAt: expiresAt - 1,
      actorId: f.adminId, reviewedVersion: "historic" };
    for (let i = 0; i < 101; i++) {
      await ctx.db.insert("eventContributions", { ...history, selection: { ...selection, expiresAt: history.expiresAt }, idempotencyKey: `old-${i}` });
      const eventId = await ctx.db.insert("schoolEvents", { ...stamp, schoolId: f.schoolId, title: "Other event", startDate: fixtureTime,
        endDate: fixtureTime + 90_000, isAllDay: false, updatedBy: f.adminId });
      const otherStudent = f.other.students[0];
      const contributionId = await ctx.db.insert("eventContributions", { ...history, eventId, idempotencyKey: `other-${i}`,
        selection: { ...selection, studentIds: [otherStudent], expiresAt: history.expiresAt } });
      await ctx.db.insert("eventContributionInvitees", { schoolId: f.schoolId, studentId: otherStudent, contributionId, expiresAt: history.expiresAt });
    }
  });
  const previous = await publish(selection, "previous-invitation");
  const current = await publish(selection, "current-invitation");
  const list = () => f.guardians[0].query(f.apiContribution.listOwnOptionalContributionSummaries, { studentId, asOf: fixtureTime });
  const projection = () => f.t.run(ctx => ctx.db.query("eventContributionInvitees").withIndex("by_school_student_expiry", q =>
    q.eq("schoolId", f.schoolId).eq("studentId", studentId)).take(2));
  expect(await list()).toEqual([{ contributionId: current, eventTitle: "Private school event", expiresAt }]);
  expect((await projection()).map(row => row.contributionId)).toEqual([current]);
  expect(await f.guardians[0].action(f.apiContribution.listOwnOptionalContributions, { studentId }))
    .toMatchObject([{ contributionId: current, accountNumber: "1234562840" }]);
  const removed = await publish({ kind, revoke: true }, "revoke-invitation");
  expect(await list()).toEqual([]);
  expect(await projection()).toEqual([]);
  expect(await f.t.run(async ctx => Promise.all([previous, current, removed].map(id => ctx.db.get("eventContributions", id)))))
    .toEqual([expect.any(Object), expect.any(Object), expect.any(Object)]);
});

it("previews all active linked guardians and deduplicates normalized inboxes across students and users", async () => {
  const f = await fixture();
  const first = await addFamily(f, "siblings", [" PARENT@family.example ", "second@family.example", "archived@family.example", "not-email"], { students: 2 });
  const second = await addFamily(f, "another", ["parent@family.example"]);
  const missing = await addFamily(f, "missing", ["not-real@school.local", "wrong-role@family.example"]);
  const transferred = await addFamily(f, "transferred", ["transferred@family.example"]);
  const foreign = await addFamily(f, "foreign", ["foreign@family.example"], { school: "other" });
  await f.t.run(async (ctx) => {
    await ctx.db.patch(first.parents[2], { isArchived: true });
    await ctx.db.patch(missing.parents[1], { role: "teacher" });
    await ctx.db.patch(transferred.students[0], { enrollmentStatus: "transferred_out" });
    await ctx.db.insert("familyMembers", { ...stamp, schoolId: f.schoolId, familyId: first.familyId, parentUserId: foreign.parents[0],
      isPrimaryContact: false, createdBy: f.adminId, updatedBy: f.adminId });
  });
  const base = { schoolId: f.schoolId, utcDate };
  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "1");
  for (const scope of [
    { kind: "school_active" },
    { kind: "class", classId: f.classId, sessionId: f.sessionId, termId: f.termId },
    { kind: "students", studentIds: [...first.students, ...second.students, ...missing.students, first.students[0]] },
  ] as const) {
    const mutableScope = scope.kind === "students" ? { ...scope, studentIds: [...scope.studentIds] } : scope;
    expect(await f.admin.query(comms.previewParentEmailAudience, { ...base, scope: mutableScope })).toEqual({
      deliverableGuardianCount: 3, uniqueEmailCount: 2,
      studentsWithoutEmail: [{ studentId: missing.students[0], name: "missing-student-0", admissionNumber: "missing-0" }],
      remainingDailyQuota: 1, dailyQuotaLimit: 1, willExceedDailyQuota: true,
      replyToEmail: "frontdesk@school.example", senderDisplayName: "Family Office Updates", configuredFromEmail: "notices@verified.example",
      emailConfigured: true,
    });
  }
  const id = await f.enqueue();
  expect(await f.campaign(id)).toMatchObject({ totalRecipients: 2, skippedNoEmailCount: 1, status: "queued" });
  expect((await f.deliveries(id)).map((row) => row.recipientEmail)).toEqual(["parent@family.example", "second@family.example"]);
  await expect(f.admin.query(comms.previewParentEmailAudience, { ...base, scope: { kind: "students", studentIds: foreign.students } })).rejects.toThrow("Student not found");
  await expect(f.admin.query(comms.previewParentEmailAudience, { ...base, scope: { kind: "class", classId: f.otherClassId } })).rejects.toThrow("not found");
  await expect(f.admin.query(comms.previewParentEmailAudience, { ...base, utcDate: "2026-09-31", scope: { kind: "school_active" } })).rejects.toThrow("UTC date");
});

it("keeps preview, outbox, cancellation, retries, and platform reporting within their authorization boundaries", async () => {
  const f = await fixture();
  const family = await addFamily(f, "reader", ["parent@family.example"]);
  const parent = f.t.withIdentity(identity("reader-parent-0"));
  const id = await f.enqueue({ studentIds: family.students });
  const args = { schoolId: f.schoolId, campaignId: id };
  await expect(parent.query(comms.previewParentEmailAudience, { schoolId: f.schoolId, utcDate, scope: { kind: "school_active" } })).rejects.toThrow();
  await expect(parent.query(comms.listCommsCampaigns, { schoolId: f.schoolId })).rejects.toThrow();
  await expect(parent.mutation(comms.cancelCommsCampaign, args)).rejects.toThrow();
  await expect(parent.mutation(comms.retryFailedCommsDeliveries, args)).rejects.toThrow();
  await expect(f.otherAdmin.query(comms.getCommsCampaignDeliveries, { schoolId: f.otherSchoolId, campaignId: id })).rejects.toThrow("Campaign not found");
  await expect(f.otherAdmin.mutation(comms.cancelCommsCampaign, { schoolId: f.otherSchoolId, campaignId: id })).rejects.toThrow("Campaign not found");
  await expect(f.otherAdmin.mutation(comms.retryFailedCommsDeliveries, { schoolId: f.otherSchoolId, campaignId: id })).rejects.toThrow("Campaign not found");
  for (const unauthorized of [f.t, f.admin, f.t.withIdentity(identity("inactive-platform"))]) {
    await expect(unauthorized.query(observability.getPlatformEmailObservability, dates)).rejects.toThrow();
    await expect(unauthorized.mutation(observability.resumePausedCommsQueue, {})).rejects.toThrow();
  }
  await expect(f.platform.query(comms.listCommsCampaigns, { schoolId: f.schoolId })).rejects.toThrow();
  expect((await f.admin.query(comms.listCommsCampaigns, { schoolId: f.schoolId })).map((row) => row._id)).toEqual([id]);
  expect(await f.otherAdmin.query(comms.listCommsCampaigns, { schoolId: f.otherSchoolId })).toEqual([]);

  // Outbox viewer without comms.parents.send can paginate deliveries but cannot retry failed parent sends.
  const viewerId = identity("outbox-viewer-only");
  await f.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      ...stamp, schoolId: f.schoolId, authId: viewerId.subject, authTokenIdentifier: viewerId.tokenIdentifier,
      name: "Outbox Viewer", role: "staff", email: "viewer@school.example",
    });
    const personId = await ctx.db.insert("persons", {
      ...stamp, authTokenIdentifier: viewerId.tokenIdentifier, email: "viewer@school.example",
      name: "Outbox Viewer", status: "active", primarySchoolId: f.schoolId,
    });
    const membershipId = await ctx.db.insert("branchMemberships", {
      personId, schoolId: f.schoolId, status: "active", isDefaultBranch: true,
      legacyUserId: userId, joinedAt: 1, updatedAt: 1,
    });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "comms.outbox.view", grantedAt: 1 });
  });
  const viewer = f.t.withIdentity(viewerId);
  const page = await viewer.query(comms.listCommsCampaignDeliveries, {
    schoolId: f.schoolId, campaignId: id, paginationOpts: { numItems: 1, cursor: null },
  });
  expect(page.page).toHaveLength(1);
  await expect(viewer.mutation(comms.retryFailedCommsDeliveries, args)).rejects.toThrow("comms.parents.send");
});

it("renders only a school-local date and time teaser for calendar emails, with a portal link and safe headers", async () => {
  const f = await fixture();
  await addFamily(f, "family", ["guardian@family.example"]);
  const templateData = { eventStartsAt: Date.parse("2026-09-10T15:15:00Z"), eventTitle: "Secret event title", grade: "Confidential grade" };
  const id = await f.enqueue({ triggerKind: "calendar_event", templateData, studentIds: undefined });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("https://api.resend.com/emails/batch");
  const [message] = parseBatch(init);
  expect(message).toMatchObject({ from: "Family Office Updates <notices@verified.example>",
    to: ["guardian@family.example"], reply_to: ["frontdesk@school.example"],
    subject: "Example School & Co: New event on the school calendar" });
  expect(message.text).toContain("Thursday, 10 September 2026 at 11:15");
  expect(message.text).toContain("https://families.example.test/notifications");
  expect(message.html).toContain("Example School &amp; Co");
  expect(JSON.stringify(message)).not.toMatch(/Secret event title|Confidential grade|family-student|mock-only-secret/);
  expect(await f.campaign(id)).toMatchObject({ status: "completed", sentCount: 1 });
  expect((await f.campaign(id))?.templateDataJson).not.toMatch(/Secret event title|Confidential grade/);
});

it("sends result and amendment links without recipient or student details in the message", async () => {
  const f = await fixture();
  const family = await addFamily(f, "student-secret", ["parent@family.example"]);
  const other = await addFamily(f, "other-family", ["other@family.example"]);
  const release = await f.enqueue({ studentIds: family.students });
  const amendment = await f.enqueue({ studentIds: other.students, triggerKind: "result_amendment" });
  await f.t.action(worker, { campaignId: release });
  await f.t.action(worker, { campaignId: amendment });
  const [first, second] = vi.mocked(fetch).mock.calls.map(([, request]) => parseBatch(request)[0]);
  expect(first).toMatchObject({ to: ["parent@family.example"], text: expect.stringContaining("Results are now available") });
  expect(second).toMatchObject({ to: ["other@family.example"], text: expect.stringContaining("An updated report card") });
  for (const message of [first, second]) {
    expect(message.text).toContain("https://families.example.test/results");
    expect(`${message.html}${message.text}`).not.toMatch(/student-secret|other-family|parent@family.example|other@family.example/);
  }
});

it("claims at most 50 per batch, uses deterministic fenced keys, and pauses the remainder until 00:05 UTC", async () => {
  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "53");
  const f = await fixture();
  for (let group = 0; group < 3; group++) {
    await addFamily(f, `group-${group}`, Array.from({ length: 19 }, (_, i) => `parent-${group}-${i}@family.example`));
  }
  const id = await f.enqueue();
  await Promise.all([f.t.action(worker, { campaignId: id }), f.t.action(worker, { campaignId: id })]);
  expect(fetch).toHaveBeenCalledTimes(1);
  await f.t.action(worker, { campaignId: id });
  await f.t.action(worker, { campaignId: id });
  expect(vi.mocked(fetch).mock.calls.map(([, request]) => parseBatch(request).length)).toEqual([50, 3]);
  const keys = vi.mocked(fetch).mock.calls.map(([, request]) => new Headers(request?.headers).get("idempotency-key"));
  expect(keys[0]).toMatch(/^melo-comms\/[^/]+\/1$/);
  expect(keys[1]).not.toBe(keys[0]);
  expect(await f.campaign(id)).toMatchObject({ status: "paused_quota", pauseResumeAt: midnightResume, sentCount: 53, pausedCount: 4 });
  expect(await f.usage()).toMatchObject({ sentCount: 53, reservedCount: 0, quotaPausedCount: 4, lastErrorCode: "daily_quota_limit" });
  expect((await f.deliveries(id)).filter((row) => row.state === "paused_quota")).toHaveLength(4);
  vi.setSystemTime(midnightResume - 1);
  await f.t.action(worker, { campaignId: id });
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.setSystemTime(midnightResume);
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await f.campaign(id)).toMatchObject({ status: "completed", sentCount: 57, pausedCount: 0 });
  expect(await f.usage("2026-09-11")).toMatchObject({ sentCount: 4, reservedCount: 0 });
});

it("reserves quota across campaigns and rejects a stale record without freeing another claim", async () => {
  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "2");
  const f = await fixture();
  await addFamily(f, "limited", ["one@family.example", "two@family.example"]);
  const first = await f.enqueue();
  const second = await f.enqueue();
  const claimOne = await f.t.mutation(dispatch.claimCommsBatch, { campaignId: first });
  expect(claimOne?.deliveries).toHaveLength(2);
  await f.t.action(worker, { campaignId: second });
  expect(await f.campaign(second)).toMatchObject({
    status: "paused_quota", pausedCount: 2, pauseResumeAt: fixtureTime + 60_000,
  });
  await f.t.mutation(dispatch.recordCommsBatch, { campaignId: first, batchKey: "stale", outcome: { kind: "sent", providerMessageIds: ["a", "b"] } });
  expect(await f.usage()).toMatchObject({ sentCount: 0, reservedCount: 2 });
  if (!claimOne) throw new Error("Expected a claim");
  const outcome = { kind: "sent", providerMessageIds: ["a", "b"] } as const;
  for (let i = 0; i < 2; i++) {
    await f.t.mutation(dispatch.recordCommsBatch, { campaignId: first, batchKey: claimOne.batchKey,
      outcome: { ...outcome, providerMessageIds: [...outcome.providerMessageIds] } });
  }
  expect(await f.usage()).toMatchObject({ sentCount: 2, reservedCount: 0 });
  expect(await f.campaign(first)).toMatchObject({ sentCount: 2, status: "completed" });
});

it.each([
  { status: 429, name: "rate_limit_exceeded", code: "resend_rate_limited", delay: 60_000, responses: 1 },
  { status: 429, name: "daily_quota_exceeded", code: "resend_daily_quota", delay: midnightResume - fixtureTime, responses: 1 },
  { status: 403, name: "daily_quota_exceeded", code: "resend_daily_quota", delay: midnightResume - fixtureTime, responses: 0 },
])("pauses on Resend $status $name, records only safe metadata, and recovers via cron", async ({ status, name, code, delay, responses }) => {
  const f = await fixture();
  await addFamily(f, "limited", ["guardian@family.example"]);
  const first = await f.enqueue();
  const second = await f.enqueue();
  vi.mocked(fetch).mockResolvedValueOnce(providerResponse(status, { name, message: "contains private provider details" }));
  await f.t.action(worker, { campaignId: first });
  await f.t.action(worker, { campaignId: second });
  expect(fetch).toHaveBeenCalledTimes(1);
  for (const id of [first, second]) {
    const paused = await f.campaign(id);
    expect(paused).toMatchObject({ status: "paused_quota", pauseResumeAt: fixtureTime + delay, lastErrorCode: code });
    if (!paused?.scheduledJobId) throw new Error("Expected a scheduled resume");
    const jobId = paused.scheduledJobId;
    await f.t.run((ctx) => ctx.scheduler.cancel(jobId));
  }
  expect(await f.usage()).toMatchObject({ rateLimitedCount: responses, quotaPausedCount: 2, failedCount: 0, lastErrorAt: fixtureTime, lastErrorCode: code });
  const report = await f.platform.query(observability.getPlatformEmailObservability, dates);
  expect(report.attentionCampaigns.map(({ schoolName, status }) => ({ schoolName, status })))
    .toEqual(Array.from({ length: 2 }, () => ({ schoolName: "Example School & Co", status: "paused_quota" })));
  expect(JSON.stringify(report)).not.toMatch(/guardian@|private provider|mock-only-secret/);
  vi.setSystemTime(fixtureTime + delay);
  await f.t.mutation(queue.recoverCommsQueue, {});
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(await f.campaign(first)).toMatchObject({ status: "completed" });
  expect(await f.campaign(second)).toMatchObject({ status: "completed" });
});

it("cancels future or paused parent campaigns and can cancel the unsent tail by source while a batch is in flight", async () => {
  const f = await fixture();
  await addFamily(f, "parents", ["one@family.example", "two@family.example"]);
  const future = await f.enqueue({ scheduledFor: fixtureTime + 60_000 });
  const scheduledJobId = (await f.campaign(future))?.scheduledJobId;
  if (!scheduledJobId) throw new Error("Expected scheduled job");
  await f.t.action(worker, { campaignId: future });
  await f.admin.mutation(comms.cancelCommsCampaign, { schoolId: f.schoolId, campaignId: future, reason: "Schedule changed" });
  expect(await f.t.run((ctx) => ctx.db.system.get(scheduledJobId))).toMatchObject({ state: { kind: "canceled" } });
  expect(await f.campaign(future)).toMatchObject({ status: "cancelled", cancelReason: "Schedule changed", cancelledBy: f.adminId });
  expect((await f.deliveries(future)).every((row) => row.state === "cancelled")).toBe(true);

  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "0");
  const paused = await f.enqueue();
  await f.t.action(worker, { campaignId: paused });
  await f.admin.mutation(comms.cancelCommsCampaign, { schoolId: f.schoolId, campaignId: paused });
  expect(await f.campaign(paused)).toMatchObject({ status: "cancelled", pausedCount: 0 });
  expect((await f.deliveries(paused)).every((row) => row.state === "cancelled")).toBe(true);

  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "1");
  const publicationId = await f.t.run((ctx) =>
    ctx.db.insert("classResultPublications", {
      schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId, classId: f.classId,
      releasedAt: fixtureTime, releasedBy: f.adminId, reviewKey: "rev-source",
      eligibleCount: 1, certifiedCount: 1, excludedCount: 0, status: "released",
    }),
  );
  const source = { sourceType: "classResultPublications", sourceId: String(publicationId) };
  const sending = await f.enqueue(source);
  const claimed = await f.t.mutation(dispatch.claimCommsBatch, { campaignId: sending });
  if (!claimed) throw new Error("Expected scheduled claim");
  await f.t.run((ctx) => cancelCampaignBySourceOrIdHelper(ctx, { schoolId: f.schoolId, cancelledBy: f.adminId, ...source }));
  await f.t.mutation(dispatch.recordCommsBatch, { campaignId: sending, batchKey: claimed.batchKey, outcome: { kind: "sent", providerMessageIds: ["a"] } });
  expect(await f.campaign(sending)).toMatchObject({ status: "cancelled", sentCount: 1 });
  expect((await f.deliveries(sending)).map((row) => row.state).sort()).toEqual(["cancelled", "sent"]);
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).not.toHaveBeenCalled();

  // Bounded background source cancellation drains more than one batch without rolling back the caller.
  const bulkPubId = await f.t.run((ctx) =>
    ctx.db.insert("classResultPublications", {
      schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId, classId: f.classId,
      releasedAt: fixtureTime, releasedBy: f.adminId, reviewKey: "rev-bulk",
      eligibleCount: 1, certifiedCount: 1, excludedCount: 0, status: "revoked",
    }),
  );
  const bulkSource = { sourceType: "classResultPublications", sourceId: String(bulkPubId) };
  const bulkIds = [];
  for (let i = 0; i < 8; i++) {
    bulkIds.push(await f.enqueue({ ...bulkSource, scheduledFor: fixtureTime + 60_000 }));
  }
  await f.t.run((ctx) => cancelCampaignBySourceOrIdHelper(ctx, { schoolId: f.schoolId, cancelledBy: f.adminId, ...bulkSource }));
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  for (const cid of bulkIds) {
    expect(await f.campaign(cid)).toMatchObject({ status: "cancelled" });
  }

  // S15 & S14: A campaign with >500 pending deliveries flips to cancelled immediately (blocking claims)
  // while draining remaining deliveries in the background without touching newer-revision campaigns.
  const currentNow = Date.now();
  const eventId = await f.t.run((ctx) =>
    ctx.db.insert("schoolEvents", {
      schoolId: f.schoolId, title: "Open Day", startDate: currentNow + 3_600_000,
      endDate: currentNow + 7_200_000, isAllDay: false, notificationRevision: 2, isArchived: false,
      createdAt: currentNow, updatedAt: currentNow, updatedBy: f.adminId,
    }),
  );
  const eventSource = { sourceType: "schoolEvents", sourceId: String(eventId) };
  const largeCampaign = await f.enqueue({
    ...eventSource, sourceRevision: 1, triggerKind: "calendar_event", scheduledFor: currentNow + 60_000,
    templateData: { eventStartsAt: currentNow + 3_600_000 },
  });
  const replacementCampaign = await f.enqueue({
    ...eventSource, sourceRevision: 2, triggerKind: "calendar_event", scheduledFor: currentNow + 120_000,
    templateData: { eventStartsAt: currentNow + 3_600_000 },
  });
  await f.t.run(async (ctx) => {
    for (let i = 0; i < 505; i++) {
      await ctx.db.insert("commsDeliveries", {
        campaignId: largeCampaign, schoolId: f.schoolId, audienceKind: "parents",
        recipientEmail: `bulk-${i}@family.example`, recipientName: `Bulk ${i}`,
        dedupeKey: `${largeCampaign}:bulk-${i}@family.example`, state: "pending",
        attemptCount: 0, nextAttemptAt: fixtureTime, createdAt: fixtureTime, updatedAt: fixtureTime,
      });
    }
  });
  await f.t.run((ctx) => cancelCampaignBySourceOrIdHelper(ctx, {
    schoolId: f.schoolId, cancelledBy: f.adminId, ...eventSource, beforeSourceRevision: 2,
  }));
  // Immediately non-dispatchable before background drain finishes.
  expect(await f.campaign(largeCampaign)).toMatchObject({ status: "cancelled" });
  expect(await f.t.mutation(dispatch.claimCommsBatch, { campaignId: largeCampaign })).toBeNull();
  // Drain immediate background cancellation jobs without advancing wall-clock to replacementCampaign's future schedule.
  vi.advanceTimersByTime(10);
  await f.t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(10);
  await f.t.finishInProgressScheduledFunctions();
  const remainingPending = await f.t.run((ctx) =>
    ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", (q) =>
      q.eq("campaignId", largeCampaign).eq("state", "pending")).take(1),
  );
  expect(remainingPending).toHaveLength(0);
  expect(await f.campaign(replacementCampaign)).toMatchObject({ status: "scheduled" });
});

it("recovers a due scheduled campaign after its original job was lost and completes an empty audience without a job", async () => {
  const f = await fixture();
  const empty = await f.enqueue();
  expect(await f.campaign(empty)).toMatchObject({ status: "completed", totalRecipients: 0 });
  expect((await f.campaign(empty))?.scheduledJobId).toBeUndefined();
  await addFamily(f, "scheduled", ["one@family.example"]);
  const due = await f.enqueue({ scheduledFor: fixtureTime + 60_000 });
  const job = (await f.campaign(due))?.scheduledJobId;
  if (!job) throw new Error("Expected scheduled job");
  await f.t.run((ctx) => ctx.scheduler.cancel(job));
  await f.t.mutation(queue.recoverCommsQueue, {});
  expect(fetch).not.toHaveBeenCalled();
  vi.setSystemTime(fixtureTime + 60_000);
  await f.t.mutation(queue.recoverCommsQueue, {});
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await f.campaign(due)).toMatchObject({ status: "completed", sentCount: 1 });
});

it("retries confirmed provider rejections but holds unconfirmed sends against the daily quota", async () => {
  const f = await fixture();
  await addFamily(f, "retry", ["guardian@family.example"]);
  const rejected = await f.enqueue();
  vi.mocked(fetch).mockResolvedValueOnce(providerResponse(422, { message: "sensitive@provider.example" }));
  await f.t.action(worker, { campaignId: rejected });
  expect(await f.campaign(rejected)).toMatchObject({ status: "completed_with_errors", failedCount: 1, lastErrorCode: "resend_rejected" });
  expect(await f.admin.mutation(comms.retryFailedCommsDeliveries, { schoolId: f.schoolId, campaignId: rejected })).toEqual({ requeuedCount: 1, unconfirmedCount: 0 });
  await f.t.action(worker, { campaignId: rejected });
  expect((await f.deliveries(rejected))[0]).toMatchObject({ state: "sent", attemptCount: 2, providerMessageId: "accepted-0" });
  expect(await f.campaign(rejected)).toMatchObject({ status: "completed", failedCount: 0, sentCount: 1 });

  const ambiguous = await f.enqueue();
  vi.mocked(fetch).mockRejectedValueOnce(new Error("network error with private values"));
  await f.t.action(worker, { campaignId: ambiguous });
  expect(await f.admin.mutation(comms.retryFailedCommsDeliveries, { schoolId: f.schoolId, campaignId: ambiguous })).toEqual({ requeuedCount: 0, unconfirmedCount: 1 });
  expect(await f.usage()).toMatchObject({ sentCount: 1, failedCount: 2, unconfirmedCount: 1, reservedCount: 0, lastErrorCode: "provider_unconfirmed" });
  expect(JSON.stringify(await f.campaign(ambiguous))).not.toContain("network error");
});

it("does not retry rejected mail after its release is revoked or its event is archived", async () => {
  const f = await fixture();
  await addFamily(f, "recalled", ["guardian@family.example"]);
  const [publicationId, eventId] = await f.t.run(async ctx => Promise.all([
    ctx.db.insert("classResultPublications", { schoolId: f.schoolId, classId: f.classId, sessionId: f.sessionId, termId: f.termId,
      releasedAt: fixtureTime, releasedBy: f.adminId, reviewKey: "test", eligibleCount: 1, certifiedCount: 1, excludedCount: 0 }),
    ctx.db.insert("schoolEvents", { ...stamp, schoolId: f.schoolId, title: "Test", startDate: fixtureTime,
      endDate: fixtureTime + 60_000, isAllDay: false, updatedBy: f.adminId }),
  ]));
  const resultEmail = await f.enqueue({ sourceType: "classResultPublications", sourceId: publicationId });
  const calendarEmail = await f.enqueue({ sourceType: "schoolEvents", sourceId: eventId,
    triggerKind: "calendar_event", templateData: { eventStartsAt: fixtureTime } });
  vi.mocked(fetch).mockResolvedValue(providerResponse(422, {}));
  for (const campaignId of [resultEmail, calendarEmail]) {
    await f.t.action(worker, { campaignId });
    expect(await f.campaign(campaignId)).toMatchObject({ status: "completed_with_errors" });
  }
  await f.t.run(async ctx => {
    await ctx.db.patch(publicationId, { status: "revoked" });
    await ctx.db.patch(eventId, { isArchived: true });
  });
  await expect(f.admin.mutation(comms.retryFailedCommsDeliveries, { schoolId: f.schoolId, campaignId: resultEmail }))
    .rejects.toThrow("Only emails for a released result can be retried.");
  await expect(f.admin.mutation(comms.retryFailedCommsDeliveries, { schoolId: f.schoolId, campaignId: calendarEmail }))
    .rejects.toThrow("Only emails for active events can be retried.");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("recovers an abandoned claim without submitting it again or dropping its quota charge", async () => {
  const f = await fixture();
  await addFamily(f, "lease", ["guardian@family.example"]);
  const id = await f.enqueue();
  await f.t.mutation(dispatch.claimCommsBatch, { campaignId: id });
  vi.setSystemTime(fixtureTime + 6 * 60_000);
  await f.t.mutation(queue.recoverCommsQueue, {});
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).not.toHaveBeenCalled();
  expect(await f.campaign(id)).toMatchObject({ status: "completed_with_errors", failedCount: 1, lastErrorCode: "provider_unconfirmed" });
  expect(await f.usage()).toMatchObject({ reservedCount: 0, unconfirmedCount: 1, sentCount: 0 });
});

it("limits test emails to the signed-in school account and rate limits repeat requests", async () => {
  const f = await fixture();
  await addFamily(f, "audience", ["guardian@family.example"]);
  const args = { schoolId: f.schoolId, templateKey: "calendar_event" } as const;
  await expect(f.t.action(comms.sendTestNotificationEmail, args)).rejects.toThrow();
  await expect(f.otherAdmin.action(comms.sendTestNotificationEmail, args)).rejects.toThrow();
  const { campaignId } = await f.admin.action(comms.sendTestNotificationEmail, args);
  const [message] = parseBatch(vi.mocked(fetch).mock.calls[0][1]);
  expect(message).toMatchObject({ to: ["admin@school.example"], subject: expect.stringMatching(/^\[TEST\] /) });
  expect(await f.campaign(campaignId)).toMatchObject({ triggerKind: "test", totalRecipients: 1, status: "completed" });
  await expect(f.admin.action(comms.sendTestNotificationEmail, { ...args, templateKey: "result_release" })).rejects.toThrow(/rate.?limit/i);
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("reports UTC totals and school counts, lets platform admins resume, and still enforces the local cap", async () => {
  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "1");
  vi.stubEnv("RESEND_MONTHLY_QUOTA_LIMIT", "42");
  const f = await fixture();
  const parent = await addFamily(f, "one", ["one@family.example"]);
  const foreign = await addFamily(f, "other", ["other@family.example"], { school: "other" });
  const one = await f.enqueue({ studentIds: parent.students });
  const two = await f.enqueue({ schoolId: f.otherSchoolId, createdBy: f.otherAdminId, studentIds: foreign.students });
  await f.t.action(worker, { campaignId: one });
  await f.t.action(worker, { campaignId: two });
  await f.t.run((ctx) => ctx.db.insert("commsProviderUsageDaily", { provider: "resend", utcDate: "2026-09-09", utcMonth: "2026-09",
    sentCount: 5, failedCount: 2, rateLimitedCount: 0, quotaPausedCount: 0, updatedAt: fixtureTime - 100_000 }));
  expect(await f.platform.query(observability.getPlatformEmailObservability, dates)).toMatchObject({
    today: { sentCount: 1, dailyCap: 1, quotaPausedCount: 1 }, monthToDate: { sentCount: 6, failedCount: 2, monthlyCap: 42 },
    lastErrorAt: fixtureTime, lastSuccessAt: fixtureTime, lastErrorCode: "daily_quota_limit",
    configuredSenderStatus: { domain: "verified.example", configured: true },
    attentionCampaigns: [{ campaignId: two, schoolName: "Other School", status: "paused_quota" }],
    perSchool30Day: [{ schoolName: "Example School & Co", sentCount: 1 }], perSchool30DayTruncated: false,
  });
  expect(await f.platform.mutation(observability.resumePausedCommsQueue, { campaignId: two })).toMatchObject({ scheduledCount: 1 });
  expect(await f.campaign(two)).toMatchObject({ status: "queued", pausedCount: 0 });
  expect((await f.otherAdmin.query(comms.getCommsCampaignDeliveries, { schoolId: f.otherSchoolId, campaignId: two }))[0].state).toBe("pending");
  await f.t.action(worker, { campaignId: two });
  expect(await f.campaign(two)).toMatchObject({ status: "paused_quota" });
  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "2");
  expect(await f.platform.mutation(observability.resumePausedCommsQueue, {})).toMatchObject({ scheduledCount: 1 });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await f.campaign(two)).toMatchObject({ status: "completed", sentCount: 1 });
});

it("billing notice recovery and quota resume skip gated campaigns without crowding out ordinary mail", async () => {
  const f = await billingNoticeFixture();
  const billing = await seedReviewedBillingCampaign(f, "fee_reminder", crypto.randomUUID(), "1".repeat(64));
  const ordinary = await f.enqueue({ triggerKind: "calendar_event", templateData: { eventStartsAt: fixtureTime } });
  await f.t.run(async ctx => {
    for (const id of [billing, ordinary]) {
      const campaign = await ctx.db.get("commsCampaigns", id);
      if (!campaign?.scheduledJobId) throw new Error("Missing fixture job");
      await ctx.scheduler.cancel(campaign.scheduledJobId);
      const [delivery] = await ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", q => q.eq("campaignId", id).eq("state", "pending")).take(1);
      await ctx.db.patch("commsDeliveries", delivery._id, { state: "paused_quota" });
      await ctx.db.patch("commsCampaigns", id, { status: "paused_quota", pausedCount: 1, pauseResumeAt: fixtureTime, scheduledJobId: undefined });
    }
    const campaign = await ctx.db.get("commsCampaigns", billing);
    if (!campaign) throw new Error("Missing fixture campaign");
    const { _id, _creationTime, ...fields } = campaign;
    for (let i = 0; i < 55; i++) await ctx.db.insert("commsCampaigns", { ...fields, scheduledFor: fixtureTime - 1 });
  });
  const paused = await f.campaign(billing);
  expect(await f.t.mutation(queue.resumeSinglePausedCampaign, { campaignId: billing })).toBe(false);
  // Page past disabled schools instead of claiming that this first page resumed the queue.
  expect(await f.platform.mutation(observability.resumePausedCommsQueue, {})).toMatchObject({ scheduledCount: 0, hasMore: true });
  await f.t.mutation(queue.recoverCommsQueue, {});
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await f.campaign(billing)).toEqual(paused);
  expect((await f.deliveries(billing))[0].state).toBe("paused_quota");
  expect(await f.campaign(ordinary)).toMatchObject({ status: "completed", sentCount: 2 });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(parseBatch(vi.mocked(fetch).mock.calls[0][1])[0].subject).toMatch(/calendar/i);
});

it("rejects unsafe sender configuration and formats display names and optional replies without injecting headers", async () => {
  expect(formatEmailFrom("notice@verified.example", 'Office, "Team"\r\n<>')).toBe('"Office, \\"Team\\"" <notice@verified.example>');
  expect(formatEmailReplyTo(" HELP@school.example ")).toEqual(["help@school.example"]);
  expect(formatEmailReplyTo("help@school.example\r\nBcc: other@school.example")).toBeUndefined();
  expect(resolveConfiguredEmailSender()).toMatchObject({ dailyQuotaLimit: 100, monthlyQuotaLimit: 3000 });
  vi.stubEnv("MELO_EMAIL_FROM", "Melo <notice@verified.example>\r\nCc: unsafe@school.example");
  vi.stubEnv("PORTAL_BASE_URL", "javascript:alert(1)");
  vi.stubEnv("RESEND_DAILY_QUOTA_LIMIT", "23x");
  expect(resolveConfiguredEmailSender()).toMatchObject({ address: undefined, from: undefined, portalBaseUrl: undefined, dailyQuotaLimit: 100 });
  const f = await fixture();
  await addFamily(f, "unconfigured", ["parent@family.example"]);
  const id = await f.enqueue();
  await f.t.action(worker, { campaignId: id });
  expect(fetch).not.toHaveBeenCalled();
  expect(await f.campaign(id)).toMatchObject({ status: "completed_with_errors", lastErrorCode: "email_not_configured" } satisfies Partial<Doc<"commsCampaigns">>);
});
