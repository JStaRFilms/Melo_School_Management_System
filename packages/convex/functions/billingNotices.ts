import { ConvexError, v, type Infer } from "convex/values";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { billingNoticeKind } from "../schema/v2BillingEmail";
import { enqueueCampaign } from "./academic/comms";
import { assertUtcDate, getResendUsage, remainingDailyQuota } from "./academic/commsQueue";
import { billingNoticeCopy, prepareCommsTemplate } from "./academic/commsTemplates";
import { resolveConfiguredEmailSender, schoolSender } from "./academic/emailSender";
import { financeActor } from "./billingFinanceAccess";
import { requireCapability } from "./academic/rbac";
import { requireSchoolModule } from "./foundation/moduleAccess";
import { financeAudit, invoiceVersion } from "./billingLedger";
import { billingNoticeDeliveryEnabled, maxNoticeInvoices, noticeAudience, noticeInvoiceState } from "./billingNoticeEligibility";

const noticeScope = v.union(
  v.object({ kind: v.literal("invoice"), invoiceId: v.id("studentInvoices") }),
  v.object({ kind: v.literal("batch"), applicationId: v.id("feePlanApplications") }),
  v.object({ kind: v.literal("class"), classId: v.id("classes"), termId: v.id("academicTerms") }),
);
const scopeArgs = { schoolId: v.id("schools"), kind: billingNoticeKind, scope: noticeScope };
type NoticeRequest = { schoolId: Id<"schools">; kind: Infer<typeof billingNoticeKind>; scope: Infer<typeof noticeScope> };
const stale = "Invoices or recipients changed. Review the current details before queueing.";

async function noticeActor(ctx: QueryCtx, schoolId: Id<"schools">) {
  const actor = await financeActor(ctx, schoolId, "finance.reports.view");
  await requireCapability(ctx, schoolId, "comms.parents.send");
  await requireSchoolModule(ctx, schoolId, "familyPortal");
  return actor;
}

async function reviewedInvoices(ctx: QueryCtx, { schoolId, kind, scope }: NoticeRequest) {
  if (kind === "new_bill" && scope.kind === "invoice") {
    const invoice = await ctx.db.get("studentInvoices", scope.invoiceId);
    if (!invoice || invoice.schoolId !== schoolId) throw new ConvexError("Invoice not found.");
    const term = await ctx.db.get("academicTerms", invoice.termId);
    return { invoices: [invoice], termName: term?.schoolId === schoolId ? term.name : null, skippedAtIssue: null };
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
  return { invoices, termName: term.name, skippedAtIssue: batch?.skippedInvoiceCount ?? null };
}

async function buildReview(ctx: QueryCtx, args: NoticeRequest, school: Doc<"schools">) {
  const { invoices, termName, skippedAtIssue } = await reviewedInvoices(ctx, args);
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
  const reviewedVersion = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    args.schoolId, args.kind, scopeKey(args.scope), invoices.map(invoice => [invoice._id, invoice.studentId, invoice.issuedAt, invoiceVersion(invoice)]),
    recipients.map(row => [row.email, row.bindings.map(binding => JSON.stringify(binding)).sort()]),
    subject, sender, config.address, config.portalBaseUrl,
  ])))), byte => byte.toString(16).padStart(2, "0")).join("");
  return {
    recipients, invoiceIds: eligible.map(invoice => invoice._id),
    preview: { schoolName: school.name, termName, skippedAtIssue, invoices: invoiceRows, reviewedVersion,
      eligibleCount: eligible.length, recipientCount: recipients.length,
      guardianCount: new Set(recipients.flatMap(row => row.users)).size,
      skippedStudentCount: new Set(eligible.map(invoice => invoice.studentId).filter(id => !coveredStudents.has(id))).size,
      subject, body: billingNoticeCopy[args.kind].body, senderName: sender.fromDisplayName,
      emailConfigured: Boolean(config.apiKey && config.address && config.portalBaseUrl),
      deliveryEnabled: billingNoticeDeliveryEnabled },
  };
}

function scopeKey(scope: NoticeRequest["scope"]) {
  return scope.kind === "invoice" ? [scope.kind, scope.invoiceId] : scope.kind === "batch"
    ? [scope.kind, scope.applicationId] : [scope.kind, scope.classId, scope.termId];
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
  args: { ...scopeArgs, utcDate: v.string() },
  handler: async (ctx, args) => {
    await noticeActor(ctx, args.schoolId);
    assertUtcDate(args.utcDate);
    const school = await ctx.db.get("schools", args.schoolId);
    if (school?.status !== "active") throw new ConvexError("School workspace unavailable.");
    const [{ preview }, usage] = await Promise.all([buildReview(ctx, args, school), getResendUsage(ctx, args.utcDate)]);
    return { ...preview, remainingDailyQuota: remainingDailyQuota(usage, resolveConfiguredEmailSender().dailyQuotaLimit) };
  },
});

export const queueBillingNotice = mutation({
  args: { ...scopeArgs, reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await noticeActor(ctx, args.schoolId);
    const key = args.idempotencyKey;
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(key) || !/^[\da-f]{64}$/.test(args.reviewedVersion)) {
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
    const { preview, recipients, invoiceIds } = await buildReview(ctx, args, school);
    if (preview.reviewedVersion !== args.reviewedVersion) throw new ConvexError(stale);
    if (!preview.emailConfigured || !recipients.length) throw new ConvexError("There are no emails ready to queue for this review.");
    const campaignId = await enqueueCampaign(ctx, school, {
      createdBy: actor.userId, triggerKind: args.kind, audienceKind: "parents", templateKey: args.kind,
      sourceType: "billing_notice", sourceId: key, billingNoticeReview: request, billingNoticeInvoiceIds: invoiceIds,
      scheduledFor: Date.now(), recipients: recipients.map(({ recipient, bindings }) => ({ ...recipient, billingEmailBindings: bindings })),
      skippedNoEmailCount: 0,
    });
    await financeAudit(ctx, school._id, actor, "queued_billing_notice", "commsCampaign", campaignId, key);
    return { campaignId, recipientCount: recipients.length };
  },
});
