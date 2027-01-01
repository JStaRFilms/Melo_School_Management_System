import { ConvexError, v, type Infer } from "convex/values";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { billingNoticeKind } from "../schema/v2BillingEmail";
import { enqueueCampaign } from "./academic/comms";
import { assertUtcDate, getResendUsage, remainingDailyQuota, campaignDeliveries, scheduleCommsBatch } from "./academic/commsQueue";
import { billingNoticeCopy, billingNoticeMessage, prepareCommsTemplate } from "./academic/commsTemplates";
import { resolveConfiguredEmailSender, schoolSender } from "./academic/emailSender";
import { financeActor } from "./billingFinanceAccess";
import { requireCapability } from "./academic/rbac";
import { requireSchoolModule } from "./foundation/moduleAccess";
import { financeAudit } from "./billingLedger";
import { billingNoticeDeliveryState, billingNoticeTemplateReleased, billingNoticeUnavailable, eligibleBillingDeliveries, isBillingNotice, maxNoticeInvoices, maxNoticeRecipients,
  isContributionNotice, noticeAudience, scopedNoticeAudience, noticeInvoiceState, noticeInvoiceVersion, readBillingEmailSettings } from "./billingNoticeEligibility";
import { contributionActor, readEventContribution } from "./eventContributions";

const noticeScope = v.union(
  v.object({ kind: v.literal("invoice"), invoiceId: v.id("studentInvoices") }),
  v.object({ kind: v.literal("batch"), applicationId: v.id("feePlanApplications") }),
  v.object({ kind: v.literal("class"), classId: v.id("classes"), termId: v.id("academicTerms") }),
  v.object({ kind: v.literal("contribution"), contributionId: v.id("eventContributions") }),
);
const scopeArgs = { schoolId: v.id("schools"), kind: billingNoticeKind, scope: noticeScope };
type NoticeRequest = { schoolId: Id<"schools">; kind: Infer<typeof billingNoticeKind>; scope: Infer<typeof noticeScope> };
const stale = "Invoices, recipients or email details changed. Review them again before queueing.";
const validConfirmation = (key: string, version: string) =>
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(key) && /^[\da-f]{64}$/.test(version);

async function reviewDigest(value: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export const getBillingEmailSettings = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, { schoolId }) => {
    await financeActor(ctx, schoolId, "finance.fee_plans.manage");
    return billingNoticeDeliveryState(ctx, schoolId);
  },
});

export const saveBillingEmailSettings = mutation({
  args: { schoolId: v.id("schools"), enabled: v.boolean(), expectedRevision: v.number() },
  handler: async (ctx, { schoolId, enabled, expectedRevision }) => {
    const actor = await financeActor(ctx, schoolId, "finance.fee_plans.manage");
    const [school, settings] = await Promise.all([ctx.db.get("schools", schoolId), readBillingEmailSettings(ctx, schoolId)]);
    if (school?.status !== "active") throw new ConvexError("School workspace unavailable.");
    if (enabled) await requireSchoolModule(ctx, schoolId, "familyPortal");
    const revision = settings?.billingEmailsRevision ?? 0;
    const alreadySet = (settings?.billingEmailsEnabled === true) === enabled;
    if (revision !== expectedRevision) {
      if (alreadySet && revision === expectedRevision + 1) return billingNoticeDeliveryState(ctx, schoolId);
      throw new ConvexError("Billing email settings changed. Check the current setting before trying again.");
    }
    if (!alreadySet) {
      const now = Date.now();
      const patch = { billingEmailsEnabled: enabled, billingEmailsRevision: revision + 1 };
      const settingsId = settings?._id ?? await ctx.db.insert("schoolBillingSettings", {
        schoolId, invoicePrefix: school.slug.trim().toUpperCase(), defaultCurrency: "NGN",
        preferredProvider: "manual", paymentProviderMode: "test", allowOnlinePayments: false, allowManualPayments: true,
        createdAt: now, updatedAt: now, updatedBy: actor.userId, ...patch,
      });
      if (settings) await ctx.db.patch("schoolBillingSettings", settingsId, patch);
      await financeAudit(ctx, schoolId, actor, enabled ? "enabled_billing_emails" : "disabled_billing_emails",
        "schoolBillingSettings", settingsId, `billing-emails:${revision + 1}`);
    }
    return billingNoticeDeliveryState(ctx, schoolId);
  },
});

async function noticeActor(ctx: QueryCtx, schoolId: Id<"schools">) {
  const actor = await financeActor(ctx, schoolId, "finance.reports.view");
  await requireCapability(ctx, schoolId, "comms.parents.send");
  await requireSchoolModule(ctx, schoolId, "familyPortal");
  return actor;
}

async function reviewedInvoices(ctx: QueryCtx, { schoolId, kind, scope }: NoticeRequest) {
  if (kind === "bill_cancelled") throw new ConvexError("Queue cancellation notices from the batch review.");
  if ((kind === "new_bill" || kind === "fee_reminder") && scope.kind === "invoice") {
    const invoice = await ctx.db.get("studentInvoices", scope.invoiceId);
    if (!invoice || invoice.schoolId !== schoolId) throw new ConvexError("Invoice not found.");
    const [term, klass] = await Promise.all([ctx.db.get("academicTerms", invoice.termId), ctx.db.get("classes", invoice.classId)]);
    if (!term || term.schoolId !== schoolId || term.sessionId !== invoice.sessionId || klass?.schoolId !== schoolId) {
      throw new ConvexError("The class or billing term is unavailable.");
    }
    return { invoices: [invoice], term, classId: invoice.classId, skippedAtIssue: null };
  }
  const batch = kind === "new_bill" && scope.kind === "batch" ? await ctx.db.get("feePlanApplications", scope.applicationId) : null;
  const target = batch ?? (kind === "fee_reminder" && scope.kind === "class" ? scope : null);
  if (!target || (batch && batch.schoolId !== schoolId)) throw new ConvexError("Choose a billing scope in this school.");
  const [term, klass] = await Promise.all([ctx.db.get("academicTerms", target.termId), ctx.db.get("classes", target.classId)]);
  if (!term || term.schoolId !== schoolId || !klass || klass.schoolId !== schoolId || (batch && term.sessionId !== batch.sessionId)) {
    throw new ConvexError("The class or billing term is unavailable.");
  }
  const termRows = await ctx.db.query("studentInvoices").withIndex("by_school_and_session_term", q =>
    q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id)).take(751);
  if (termRows.length > 750) throw new ConvexError("This term has too many invoices to review together.");
  const invoices = termRows.filter(invoice => batch ? invoice.feePlanApplicationId === batch._id : invoice.classId === target.classId);
  if (batch && (invoices.length !== batch.createdInvoiceCount || invoices.some(invoice => invoice.classId !== target.classId))) {
    throw new ConvexError("The full set of invoices from this issue is unavailable.");
  }
  if (invoices.length > maxNoticeInvoices) throw new ConvexError("This review exceeds 100 invoices. Review a smaller group.");
  return { invoices, term, classId: target.classId, skippedAtIssue: batch?.skippedInvoiceCount ?? null };
}

async function buildReview(ctx: QueryCtx, args: NoticeRequest, school: Doc<"schools">, now?: number) {
  const state = await billingNoticeDeliveryState(ctx, school._id);
  const settingsRevision = state.revision;
  const deliveryState = { billingEmailsEnabled: state.billingEmailsEnabled, paused: state.paused,
    deliveryEnabled: state.deliveryEnabled && billingNoticeTemplateReleased(args.kind) };
  if (args.scope.kind === "contribution" && isContributionNotice(args.kind)) {
    const contributionId = args.scope.contributionId;
    if (!Number.isSafeInteger(now) || now === undefined || now <= 0) throw new ConvexError("Choose a current review date.");
    const source = await readEventContribution(ctx, contributionId, school._id, now);
    if (!source || args.kind !== source.kind) throw new ConvexError("The contribution is unavailable. Review the event, bill or account again.");
    const targets = source.kind === "required_contribution" ? [{ studentId: source.invoice.studentId, invoiceId: source.invoice._id }]
      : source.studentIds.map(studentId => ({ studentId }));
    const audience = await scopedNoticeAudience(ctx, school._id, args.kind, targets);
    const recipients = audience.filter(row => row.bindings.length);
    const sourceInvoices = source.kind === "required_contribution" ? [{ invoiceId: source.invoice._id, version: noticeInvoiceVersion(source.invoice) }] : [];
    const message = billingNoticeMessage(school, args.kind);
    const reviewedVersion = await reviewDigest([school._id, args.kind, settingsRevision, deliveryState, contributionId, sourceInvoices, targets,
      recipients.map(row => [row.email, row.bindings.map(binding => JSON.stringify(binding)).sort()]), message]);
    const covered = new Set(recipients.flatMap(row => row.bindings.map(binding => binding.studentId ?? source.studentIds[0])));
    const config = resolveConfiguredEmailSender();
    return { recipients, snapshot: message ? { settingsRevision, contributionId, message, invoices: sourceInvoices } : null,
      preview: { schoolName: school.name, termName: source.event.title, skippedAtIssue: null,
        invoices: source.kind === "required_contribution" ? [{ invoiceId: source.invoice._id, number: source.invoice.invoiceNumber, state: "eligible" as const }] : [],
        reviewedVersion, eligibleCount: targets.length, recipientCount: recipients.length,
        guardianCount: new Set(recipients.flatMap(row => row.users)).size,
        optedOutGuardianCount: new Set(audience.flatMap(row => row.optedOut)).size,
        skippedStudentCount: targets.filter(target => !covered.has(target.studentId)).length,
        subject: prepareCommsTemplate(school, args.kind, false).subject, body: billingNoticeCopy[args.kind].body,
        senderName: schoolSender(school).fromDisplayName, emailConfigured: Boolean(config.apiKey && config.address && config.portalBaseUrl),
        ...deliveryState } };
  }
  if (args.scope.kind === "contribution" || isContributionNotice(args.kind)) throw new ConvexError("Choose a matching contribution review.");
  const { invoices, term, classId, skippedAtIssue } = await reviewedInvoices(ctx, args);
  invoices.sort((a, b) => a._id.localeCompare(b._id));
  const invoiceRows = invoices.map(invoice => ({ invoiceId: invoice._id, number: invoice.invoiceNumber, state: noticeInvoiceState(invoice) }));
  const eligible = invoices.filter(invoice => noticeInvoiceState(invoice) === "eligible");
  const audience = await noticeAudience(ctx, args.schoolId, args.kind, eligible);
  const recipients = audience.filter(row => row.bindings.length);
  const sender = schoolSender(school);
  const subject = prepareCommsTemplate(school, args.kind, false).subject;
  const config = resolveConfiguredEmailSender();
  const covered = new Set(recipients.flatMap(row => row.bindings.map(binding => binding.invoiceId)));
  const coveredStudents = new Set(eligible.filter(invoice => covered.has(invoice._id)).map(invoice => invoice.studentId));
  const message = billingNoticeMessage(school, args.kind);
  const period = { classId, termId: term._id, sessionId: term.sessionId };
  const reviewedVersion = await reviewDigest([
    args.schoolId, args.kind, settingsRevision, deliveryState, scopeKey(args.scope), period,
    invoices.map(invoice => [invoice._id, noticeInvoiceVersion(invoice)]),
    recipients.map(row => [row.email, row.bindings.map(binding => JSON.stringify(binding)).sort()]), message,
  ]);
  return {
    recipients, snapshot: message ? { settingsRevision, ...period, message, invoices: eligible.map(invoice => ({ invoiceId: invoice._id, version: noticeInvoiceVersion(invoice) })) } : null,
    preview: { schoolName: school.name, termName: term.name, skippedAtIssue, invoices: invoiceRows, reviewedVersion,
      eligibleCount: eligible.length, recipientCount: recipients.length,
      guardianCount: new Set(recipients.flatMap(row => row.users)).size,
      optedOutGuardianCount: new Set(audience.flatMap(row => row.optedOut)).size,
      skippedStudentCount: new Set(eligible.map(invoice => invoice.studentId).filter(id => !coveredStudents.has(id))).size,
      subject, body: billingNoticeCopy[args.kind].body, senderName: sender.fromDisplayName,
      emailConfigured: Boolean(config.apiKey && config.address && config.portalBaseUrl),
      ...deliveryState },
  };
}

function scopeKey(scope: NoticeRequest["scope"]) {
  return scope.kind === "invoice" ? [scope.kind, scope.invoiceId] : scope.kind === "batch"
    ? [scope.kind, scope.applicationId] : scope.kind === "contribution" ? [scope.kind, scope.contributionId] : [scope.kind, scope.classId, scope.termId];
}

export const listBillingNoticeClasses = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, { schoolId }) => {
    await noticeActor(ctx, schoolId);
    const classes = await ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(501);
    if (classes.length > 500) throw new ConvexError("Too many classes to show a complete list.");
    return classes.filter(row => !row.isArchived).map(row => ({ id: row._id, name: row.name }));
  },
});

export const previewBillingNotice = query({
  args: { ...scopeArgs, utcDate: v.string(), asOf: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await (isContributionNotice(args.kind) ? contributionActor : noticeActor)(ctx, args.schoolId);
    assertUtcDate(args.utcDate);
    const school = await ctx.db.get("schools", args.schoolId);
    if (school?.status !== "active") throw new ConvexError("School workspace unavailable.");
    const [{ preview }, usage] = await Promise.all([buildReview(ctx, args, school, args.asOf), getResendUsage(ctx, args.utcDate)]);
    return { ...preview, remainingDailyQuota: remainingDailyQuota(usage, resolveConfiguredEmailSender().dailyQuotaLimit) };
  },
});

const retryScope = { schoolId: v.id("schools"), campaignId: v.id("commsCampaigns") };

async function retryActor(ctx: QueryCtx, schoolId: Id<"schools">, campaignId: Id<"commsCampaigns">) {
  const campaign = await ctx.db.get("commsCampaigns", campaignId);
  return (campaign?.schoolId === schoolId && isContributionNotice(campaign.triggerKind) ? contributionActor : noticeActor)(ctx, schoolId);
}

async function retryReview(ctx: QueryCtx, schoolId: Id<"schools">, campaignId: Id<"commsCampaigns">, now?: number) {
  const campaign = await ctx.db.get("commsCampaigns", campaignId);
  if (!campaign || campaign.schoolId !== schoolId || campaign.audienceKind !== "parents" || !isBillingNotice(campaign.triggerKind)) {
    throw new ConvexError("Billing email not found.");
  }
  if (campaign.status !== "completed_with_errors") throw new ConvexError("Only finished billing emails with errors can be reviewed for retry.");
  const failures = await campaignDeliveries(ctx, campaignId, "failed", maxNoticeRecipients + 1);
  if (failures.length > maxNoticeRecipients) throw new ConvexError("The complete retry could not be reviewed.");
  const unconfirmedCount = failures.filter(row => row.lastErrorCode === "provider_unconfirmed").length;
  const eligible = await eligibleBillingDeliveries(ctx, campaign, campaign.triggerKind,
    failures.filter(row => row.schoolId === schoolId && row.lastErrorCode === "resend_rejected"), now);
  const { deliveryEnabled: schoolEnabled, revision } = await billingNoticeDeliveryState(ctx, schoolId);
  const deliveryEnabled = schoolEnabled && billingNoticeTemplateReleased(campaign.triggerKind);
  const version = await reviewDigest([schoolId, campaignId, campaign.billingNoticeSnapshot, deliveryEnabled, revision,
    failures.map(row => [row._id, row.recipientEmail, row.lastErrorCode, row.attemptCount, row.updatedAt]), eligible.map(row => row._id)]);
  return { campaign, eligible, unconfirmedCount, version, deliveryEnabled };
}

export const previewBillingNoticeRetry = query({
  args: { ...retryScope, asOf: v.optional(v.number()) },
  handler: async (ctx, { schoolId, campaignId, asOf }) => {
    await retryActor(ctx, schoolId, campaignId);
    const { eligible, unconfirmedCount, version, deliveryEnabled } = await retryReview(ctx, schoolId, campaignId, asOf);
    return { eligibleCount: eligible.length, unconfirmedCount, reviewedVersion: version, deliveryEnabled };
  },
});

export const retryBillingNotice = mutation({
  args: { ...retryScope, reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const { schoolId, campaignId, reviewedVersion, idempotencyKey } = args;
    const actor = await retryActor(ctx, schoolId, campaignId);
    if (!validConfirmation(idempotencyKey, reviewedVersion)) throw new ConvexError("Review the failed emails before retrying.");
    const prior = await ctx.db.query("billingNoticeRetryReceipts").withIndex("by_school_and_key", q =>
      q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).take(2);
    if (prior.length) {
      const [receipt] = prior;
      if (prior.length !== 1 || receipt.actorId !== actor.userId || receipt.campaignId !== campaignId || receipt.reviewedVersion !== reviewedVersion) {
        throw new ConvexError("This request reference was already used for a different review.");
      }
      return { requeuedCount: receipt.requeuedCount, unconfirmedCount: receipt.unconfirmedCount };
    }
    const { campaign, eligible, unconfirmedCount, version, deliveryEnabled } = await retryReview(ctx, schoolId, campaignId, Date.now());
    if (!deliveryEnabled) throw new ConvexError(billingNoticeUnavailable);
    if (version !== reviewedVersion) throw new ConvexError(stale);
    const now = Date.now();
    for (const row of eligible) await ctx.db.patch("commsDeliveries", row._id,
      { state: "pending", lastErrorCode: undefined, nextAttemptAt: now, updatedAt: now });
    if (eligible.length) await ctx.db.patch("commsCampaigns", campaignId, {
      status: "queued", failedCount: campaign.failedCount - eligible.length,
      scheduledJobId: await scheduleCommsBatch(ctx, campaignId, now), updatedAt: now,
    });
    const result = { requeuedCount: eligible.length, unconfirmedCount };
    await ctx.db.insert("billingNoticeRetryReceipts", { schoolId, campaignId, actorId: actor.userId, idempotencyKey, reviewedVersion, ...result });
    await financeAudit(ctx, schoolId, actor, "reviewed_billing_notice_retry", "commsCampaign", campaignId, idempotencyKey);
    return result;
  },
});

export const queueBillingNotice = mutation({
  args: { ...scopeArgs, reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await (isContributionNotice(args.kind) ? contributionActor : noticeActor)(ctx, args.schoolId);
    const key = args.idempotencyKey;
    if (!validConfirmation(key, args.reviewedVersion)) {
      throw new ConvexError("Review the current invoices and recipients before queueing.");
    }
    const school = await ctx.db.get("schools", args.schoolId);
    if (school?.status !== "active") throw new ConvexError("School workspace unavailable.");
    const request = JSON.stringify([args.kind, scopeKey(args.scope), args.reviewedVersion]);
    const existing = await ctx.db.query("commsCampaigns").withIndex("by_source", q =>
      q.eq("schoolId", school._id).eq("sourceType", "billing_notice").eq("sourceId", key)).take(2);
    if (existing.length) {
      if (existing.length !== 1 || existing[0].createdBy !== actor.userId || existing[0].billingNoticeReview !== request) {
        throw new ConvexError("This request reference was already used for a different review.");
      }
      return { campaignId: existing[0]._id, recipientCount: existing[0].totalRecipients };
    }
    const { preview, recipients, snapshot } = await buildReview(ctx, args, school, Date.now());
    if (!preview.deliveryEnabled) throw new ConvexError(billingNoticeUnavailable);
    if (preview.reviewedVersion !== args.reviewedVersion) throw new ConvexError(stale);
    if (!snapshot || !preview.emailConfigured || !recipients.length) throw new ConvexError("There are no emails ready to queue for this review.");
    const campaignId = await enqueueCampaign(ctx, school, {
      createdBy: actor.userId, triggerKind: args.kind, audienceKind: "parents", templateKey: args.kind,
      sourceType: "billing_notice", sourceId: key, billingNoticeReview: request, billingNoticeSnapshot: snapshot,
      scheduledFor: Date.now(), recipients: recipients.map(({ recipient, bindings }) => ({ ...recipient, billingEmailBindings: bindings })),
      skippedNoEmailCount: 0,
    });
    await financeAudit(ctx, school._id, actor, "queued_billing_notice", "commsCampaign", campaignId, key);
    return { campaignId, recipientCount: recipients.length };
  },
});
