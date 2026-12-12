import { RateLimiter } from "@convex-dev/rate-limiter";
import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { action, internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { parentScope, resolveParentAudience, type CommsRecipient } from "./commsAudience";
import { assertUtcDate, campaignDeliveries, cancelCampaignBySourceOrIdHelper, getResendUsage, remainingDailyQuota, scheduleCommsBatch } from "./commsQueue";
import { commsTemplateKey, extractCalendarEventStartsAt, prepareCommsTemplate, type CommsTemplateKey, type ResultReminderContext } from "./commsTemplates";
import { dispatchCommsCampaign } from "./commsTransport";
import { normalizeDeliverableEmail, resolveConfiguredEmailSender, schoolSender } from "./emailSender";
import { requireCapability } from "./rbac";
import { isBillingNotice, suppressIneligibleBillingDeliveries, type BillingNoticeKind } from "../billingNoticeEligibility";
import { financeActor } from "../billingFinanceAccess";

export { cancelCampaignBySourceOrIdHelper } from "./commsQueue";

const testLimiter = new RateLimiter(components.rateLimiter, {
  commsTest: { kind: "token bucket", rate: 1, period: 5 * 60_000, capacity: 1 },
});

async function getSchoolCampaign(ctx: QueryCtx, schoolId: Id<"schools">, campaignId: Id<"commsCampaigns">) {
  const campaign = await ctx.db.get(campaignId);
  if (!campaign || campaign.schoolId !== schoolId) throw new ConvexError("Campaign not found");
  return campaign;
}

export async function enqueueCampaign(ctx: MutationCtx, school: Doc<"schools">, args: {
  createdBy: Id<"users">;
  audienceKind: Doc<"commsCampaigns">["audienceKind"];
  triggerKind: Doc<"commsCampaigns">["triggerKind"];
  sourceType?: string;
  sourceId?: string;
  sourceRevision?: number;
  scheduledFor: number;
  templateKey: CommsTemplateKey | BillingNoticeKind;
  billingNoticeReview?: string;
  billingNoticeInvoiceIds?: Id<"studentInvoices">[];
  eventStartsAt?: number;
  reminderContext?: ResultReminderContext;
  recipients: (CommsRecipient & { billingEmailBindings?: Doc<"commsDeliveries">["billingEmailBindings"] })[];
  skippedNoEmailCount: number;
}) {
  const now = Date.now();
  if (!Number.isFinite(new Date(args.scheduledFor).getTime())) throw new ConvexError("Invalid email schedule");
  if (Boolean(args.sourceType) !== Boolean(args.sourceId)) throw new ConvexError("Provide both email source fields");
  const campaignId = await ctx.db.insert("commsCampaigns", {
    schoolId: school._id, createdBy: args.createdBy, audienceKind: args.audienceKind, triggerKind: args.triggerKind,
    sourceType: args.sourceType, sourceId: args.sourceId, sourceRevision: args.sourceRevision ?? 0,
    scheduledFor: args.scheduledFor, ...schoolSender(school), billingNoticeReview: args.billingNoticeReview,
    billingNoticeInvoiceIds: args.billingNoticeInvoiceIds,
    ...prepareCommsTemplate(school, args.templateKey, args.triggerKind === "test", args.eventStartsAt, args.reminderContext),
    status: !args.recipients.length ? "completed" : args.scheduledFor > now ? "scheduled" : "queued",
    totalRecipients: args.recipients.length, skippedNoEmailCount: args.skippedNoEmailCount,
    sentCount: 0, failedCount: 0, pausedCount: 0, createdAt: now, updatedAt: now,
  });
  for (const recipient of args.recipients) {
    await ctx.db.insert("commsDeliveries", {
      campaignId, schoolId: school._id, audienceKind: args.audienceKind,
      recipientUserId: recipient.userId, recipientEmail: recipient.email, recipientName: recipient.name,
      billingEmailBindings: recipient.billingEmailBindings,
      dedupeKey: `${campaignId}:${recipient.email}`, state: "pending", attemptCount: 0,
      nextAttemptAt: Math.max(now, args.scheduledFor), createdAt: now, updatedAt: now,
    });
  }
  if (args.recipients.length) {
    await ctx.db.patch(campaignId, { scheduledJobId: await scheduleCommsBatch(ctx, campaignId, Math.max(now, args.scheduledFor)) });
  }
  return campaignId;
}

/** Used by trusted tenant mutations after they authorize the originating operation. */
export async function enqueueParentCampaignHelper(ctx: MutationCtx, args: {
  schoolId: Id<"schools">;
  createdBy: Id<"users">;
  triggerKind: Exclude<CommsTemplateKey, "test">;
  sourceType?: string;
  sourceId?: string;
  sourceRevision?: number;
  studentIds?: Id<"students">[] | "all_active";
  scheduledFor: number;
  templateData?: { eventStartsAt?: number; reminderContext?: ResultReminderContext };
}) {
  const [school, actor] = await Promise.all([ctx.db.get(args.schoolId), ctx.db.get(args.createdBy)]);
  if (!school || school.status === "suspended" || !actor || actor.schoolId !== school._id || actor.isArchived) {
    throw new ConvexError("School account not found");
  }
  if (args.studentIds === undefined && args.triggerKind !== "calendar_event") {
    throw new ConvexError("Select students for this result notification.");
  }
  const scope = !args.studentIds || args.studentIds === "all_active"
    ? { kind: "school_active" } as const : { kind: "students" as const, studentIds: args.studentIds };
  const audience = await resolveParentAudience(ctx, school._id, scope);
  return enqueueCampaign(ctx, school, {
    ...args, audienceKind: "parents", templateKey: args.triggerKind,
    // Copy only allowlisted structured metadata. Never serialize caller-supplied template data wholesale.
    eventStartsAt: args.templateData?.eventStartsAt,
    reminderContext: args.templateData?.reminderContext,
    recipients: audience.recipients,
    skippedNoEmailCount: audience.studentsWithoutEmail.length,
  });
}

export const previewParentEmailAudience = query({
  args: { schoolId: v.id("schools"), scope: parentScope, utcDate: v.string() },
  handler: async (ctx, { schoolId, scope, utcDate }) => {
    await requireCapability(ctx, schoolId, ["comms.parents.send", "academic.report_cards.publish_final"]);
    assertUtcDate(utcDate);
    const [school, audience, usage] = await Promise.all([
      ctx.db.get(schoolId), resolveParentAudience(ctx, schoolId, scope), getResendUsage(ctx, utcDate),
    ]);
    if (!school) throw new ConvexError("School not found");
    const config = resolveConfiguredEmailSender();
    const remaining = remainingDailyQuota(usage, config.dailyQuotaLimit);
    const { fromDisplayName, replyToEmail } = schoolSender(school);
    return {
      deliverableGuardianCount: audience.deliverableGuardianCount, uniqueEmailCount: audience.recipients.length,
      studentsWithoutEmail: audience.studentsWithoutEmail, remainingDailyQuota: remaining,
      dailyQuotaLimit: config.dailyQuotaLimit, willExceedDailyQuota: audience.recipients.length > remaining,
      replyToEmail: replyToEmail ?? null, senderDisplayName: fromDisplayName, configuredFromEmail: config.address ?? null,
      emailConfigured: Boolean(config.apiKey && config.address && config.portalBaseUrl),
    };
  },
});

export const listCommsCampaigns = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, { schoolId }) => {
    await requireCapability(ctx, schoolId, "comms.outbox.view");
    const rows = await ctx.db.query("commsCampaigns").withIndex("by_school_and_createdAt", (q) => q.eq("schoolId", schoolId))
      .order("desc").take(50);
    return rows.map(({ billingNoticeReview, billingNoticeInvoiceIds, ...row }) => row);
  },
});

const MAX_COMMS_HEALTH_CAMPAIGNS = 200;
const DEFAULT_COMMS_HEALTH_WINDOW_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type SchoolCommsHealthLatestIssue = {
  campaignId: Id<"commsCampaigns">;
  subject: string;
  status: Doc<"commsCampaigns">["status"];
  updatedAt: number;
};

export type SchoolCommsHealthCampaignSummary = {
  campaignId: Id<"commsCampaigns">;
  triggerKind: Doc<"commsCampaigns">["triggerKind"];
  subject: string;
  status: Doc<"commsCampaigns">["status"];
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  pausedCount: number;
  skippedNoEmailCount: number;
  lastErrorCode: string | null;
  createdAt: number;
  updatedAt: number;
};

export type SchoolCommsHealthSummary = {
  status: "available" | "limit_reached";
  windowDays: number;
  recentCampaignCount: number;
  failedCampaignCount: number;
  pausedQuotaCount: number;
  failedDeliveryCount: number;
  skippedRecipientCount: number;
  latestIssue: SchoolCommsHealthLatestIssue | null;
};

export async function computeSchoolCommsHealthHelper(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  opts: { now: number; windowDays?: number; recentLimit?: number },
): Promise<SchoolCommsHealthSummary & { recentCampaigns: SchoolCommsHealthCampaignSummary[] }> {
  const windowDays = opts.windowDays ?? DEFAULT_COMMS_HEALTH_WINDOW_DAYS;
  if (!Number.isSafeInteger(windowDays) || windowDays < 1 || windowDays > 90) {
    throw new ConvexError("Provide a window between 1 and 90 days.");
  }
  const { now } = opts;
  if (!Number.isFinite(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    throw new ConvexError("Provide a valid timestamp.");
  }
  const cutoff = now - windowDays * MS_PER_DAY;

  const campaigns = await ctx.db
    .query("commsCampaigns")
    .withIndex("by_school_and_createdAt", (q) =>
      q.eq("schoolId", schoolId).gte("createdAt", cutoff),
    )
    .order("desc")
    .take(MAX_COMMS_HEALTH_CAMPAIGNS + 1);

  if (campaigns.length > MAX_COMMS_HEALTH_CAMPAIGNS) {
    return {
      status: "limit_reached",
      windowDays,
      recentCampaignCount: 0,
      failedCampaignCount: 0,
      pausedQuotaCount: 0,
      failedDeliveryCount: 0,
      skippedRecipientCount: 0,
      latestIssue: null,
      recentCampaigns: [],
    };
  }

  let failedCampaignCount = 0;
  let pausedQuotaCount = 0;
  let failedDeliveryCount = 0;
  let skippedRecipientCount = 0;
  let latestUrgentIssue: SchoolCommsHealthLatestIssue | null = null;
  let latestSkippedIssue: SchoolCommsHealthLatestIssue | null = null;

  for (const campaign of campaigns) {
    if (campaign.status === "cancelled") continue;
    const hasFailure = campaign.status === "completed_with_errors" || campaign.failedCount > 0;
    const isPausedQuota = campaign.status === "paused_quota" || campaign.pausedCount > 0;
    if (hasFailure) failedCampaignCount += 1;
    if (isPausedQuota) pausedQuotaCount += 1;
    failedDeliveryCount += campaign.failedCount;
    skippedRecipientCount += campaign.skippedNoEmailCount;

    if (hasFailure || isPausedQuota) {
      if (!latestUrgentIssue || campaign.updatedAt > latestUrgentIssue.updatedAt) {
        latestUrgentIssue = {
          campaignId: campaign._id,
          subject: campaign.subject,
          status: campaign.status,
          updatedAt: campaign.updatedAt,
        };
      }
    } else if (campaign.skippedNoEmailCount > 0) {
      if (!latestSkippedIssue || campaign.updatedAt > latestSkippedIssue.updatedAt) {
        latestSkippedIssue = {
          campaignId: campaign._id,
          subject: campaign.subject,
          status: campaign.status,
          updatedAt: campaign.updatedAt,
        };
      }
    }
  }
  const latestIssue = latestUrgentIssue ?? latestSkippedIssue;

  const recentLimit = Math.min(Math.max(opts.recentLimit ?? 25, 0), 50);
  const recentCampaigns: SchoolCommsHealthCampaignSummary[] = campaigns
    .slice(0, recentLimit)
    .map((campaign) => ({
      campaignId: campaign._id,
      triggerKind: campaign.triggerKind,
      subject: campaign.subject,
      status: campaign.status,
      totalRecipients: campaign.totalRecipients,
      sentCount: campaign.sentCount,
      failedCount: campaign.failedCount,
      pausedCount: campaign.pausedCount,
      skippedNoEmailCount: campaign.skippedNoEmailCount,
      lastErrorCode: campaign.lastErrorCode ?? null,
      createdAt: campaign.createdAt,
      updatedAt: campaign.updatedAt,
    }));

  return {
    status: "available",
    windowDays,
    recentCampaignCount: campaigns.length,
    failedCampaignCount,
    pausedQuotaCount,
    failedDeliveryCount,
    skippedRecipientCount,
    latestIssue,
    recentCampaigns,
  };
}

export const getSchoolCommsHealth = query({
  args: {
    schoolId: v.id("schools"),
    now: v.number(),
    windowDays: v.optional(v.number()),
  },
  handler: async (ctx, { schoolId, now, windowDays }) => {
    await requireCapability(ctx, schoolId, "comms.outbox.view");
    return computeSchoolCommsHealthHelper(ctx, schoolId, { now, windowDays, recentLimit: 25 });
  },
});

const campaignArgs = { schoolId: v.id("schools"), campaignId: v.id("commsCampaigns") };

export const getCommsCampaignDeliveries = query({
  args: campaignArgs,
  handler: async (ctx, { schoolId, campaignId }) => {
    await requireCapability(ctx, schoolId, "comms.outbox.view");
    await getSchoolCampaign(ctx, schoolId, campaignId);
    const rows = await ctx.db.query("commsDeliveries").withIndex("by_campaign_and_dedupeKey", (q) => q.eq("campaignId", campaignId)).take(100);
    return rows.map(({ billingEmailBindings, ...row }) => row);
  },
});

export const listCommsCampaignDeliveries = query({
  args: { ...campaignArgs, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { schoolId, campaignId, paginationOpts }) => {
    await requireCapability(ctx, schoolId, "comms.outbox.view");
    if (paginationOpts.numItems < 1 || paginationOpts.numItems > 100) {
      throw new ConvexError("Select up to 100 recipients per page.");
    }
    await getSchoolCampaign(ctx, schoolId, campaignId);
    const page = await ctx.db.query("commsDeliveries")
      .withIndex("by_campaign_and_dedupeKey", (q) => q.eq("campaignId", campaignId)).paginate(paginationOpts);
    return { ...page, page: page.page.map(({ billingEmailBindings, ...row }) => row) };
  },
});

export const cancelCommsCampaign = mutation({
  args: { ...campaignArgs, reason: v.optional(v.string()) },
  handler: async (ctx, { schoolId, campaignId, reason }) => {
    const { userId } = await requireCapability(ctx, schoolId, "comms.parents.send");
    const campaign = await getSchoolCampaign(ctx, schoolId, campaignId);
    if (!userId || campaign.audienceKind !== "parents" || !["scheduled", "queued", "paused_quota"].includes(campaign.status)) {
      throw new ConvexError("This campaign cannot be cancelled.");
    }
    return cancelCampaignBySourceOrIdHelper(ctx, { schoolId, campaignId, cancelledBy: userId, cancelReason: reason });
  },
});

export const retryFailedCommsDeliveries = mutation({
  args: campaignArgs,
  handler: async (ctx, { schoolId, campaignId }) => {
    const { userId } = await requireCapability(ctx, schoolId, "comms.parents.send");
    const campaign = await getSchoolCampaign(ctx, schoolId, campaignId);
    if (campaign.audienceKind !== "parents") throw new ConvexError("Campaign cannot be retried.");
    if (campaign.triggerKind === "test" && campaign.createdBy !== userId) throw new ConvexError("Campaign cannot be retried.");
    if (campaign.status !== "completed_with_errors") throw new ConvexError("Only finished campaigns with errors can be retried.");
    if (campaign.sourceId && campaign.sourceType === "classResultPublications") {
      const id = ctx.db.normalizeId("classResultPublications", campaign.sourceId);
      const publication = id ? await ctx.db.get(id) : null;
      if (!publication || publication.schoolId !== schoolId || (publication.status !== undefined && publication.status !== "released")) {
        throw new ConvexError("Only emails for a released result can be retried.");
      }
    }
    if (campaign.sourceId && campaign.sourceType === "schoolEvents") {
      const id = ctx.db.normalizeId("schoolEvents", campaign.sourceId);
      const event = id ? await ctx.db.get(id) : null;
      if (!event || event.schoolId !== schoolId || event.isArchived) throw new ConvexError("Only emails for active events can be retried.");
      const expectedStart = extractCalendarEventStartsAt(campaign.templateDataJson);
      if (expectedStart !== null && event.startDate !== expectedStart) {
        throw new ConvexError("Only emails matching the event's current start time can be retried.");
      }
      if ((campaign.sourceRevision ?? 0) < (event.notificationRevision ?? 0)) {
        throw new ConvexError("Only the latest notification for this event can be retried.");
      }
    }
    const failed = await campaignDeliveries(ctx, campaignId, "failed");
    const candidates = failed.filter(({ lastErrorCode }) => lastErrorCode !== "provider_unconfirmed");
    const now = Date.now();
    const kind = campaign.triggerKind;
    if (isBillingNotice(kind)) await financeActor(ctx, schoolId, "finance.reports.view");
    const retryable = isBillingNotice(kind)
      ? await suppressIneligibleBillingDeliveries(ctx, campaign, kind, candidates, now) : candidates;
    const suppressed = candidates.length - retryable.length;
    for (const { _id } of retryable) {
      await ctx.db.patch(_id, { state: "pending", nextAttemptAt: now, lastErrorCode: undefined, updatedAt: now });
    }
    const unconfirmedCount = failed.length - candidates.length;
    if (retryable.length || suppressed) {
      await ctx.db.patch(campaignId, { status: retryable.length ? "queued" : unconfirmedCount ? "completed_with_errors" : "completed",
        failedCount: campaign.failedCount - candidates.length,
        billingSkippedCount: suppressed ? (campaign.billingSkippedCount ?? 0) + suppressed : campaign.billingSkippedCount,
        lastErrorCode: unconfirmedCount > 0 ? campaign.lastErrorCode : undefined,
        scheduledJobId: retryable.length ? await scheduleCommsBatch(ctx, campaignId, now) : undefined, updatedAt: now });
    }
    return { requeuedCount: retryable.length, unconfirmedCount };
  },
});

const testArgs = { schoolId: v.id("schools"), templateKey: commsTemplateKey };

export const enqueueTestNotification = internalMutation({
  args: testArgs,
  handler: async (ctx, { schoolId, templateKey }) => {
    const { userId, personId } = await requireCapability(ctx, schoolId, "comms.parents.send");
    const [user, school] = await Promise.all([userId ? ctx.db.get(userId) : null, ctx.db.get(schoolId)]);
    const email = normalizeDeliverableEmail(user?.email);
    if (!school || !user || !email || user.schoolId !== schoolId || user.isArchived) {
      throw new ConvexError("Your school account must have a valid email address.");
    }
    const config = resolveConfiguredEmailSender();
    if (!config.apiKey || !config.address || !config.portalBaseUrl) throw new ConvexError("Email sending is not configured.");
    await testLimiter.limit(ctx, "commsTest", { key: personId ?? user.authTokenIdentifier ?? user._id, throws: true });
    const now = Date.now();
    return enqueueCampaign(ctx, school, {
      createdBy: user._id, audienceKind: "parents", triggerKind: "test", scheduledFor: now, templateKey,
      eventStartsAt: now, recipients: [{ userId: user._id, email, name: user.name }], skippedNoEmailCount: 0,
    });
  },
});

export const getTestCampaignOutcome = internalQuery({
  args: { campaignId: v.id("commsCampaigns") },
  handler: async (ctx, { campaignId }) => {
    const campaign = await ctx.db.get(campaignId);
    if (!campaign) return null;
    return { status: campaign.status, lastErrorCode: campaign.lastErrorCode ?? null };
  },
});

export const sendTestNotificationEmail = action({
  args: testArgs,
  handler: async (ctx, args): Promise<{
    campaignId: Id<"commsCampaigns">;
    status: Doc<"commsCampaigns">["status"];
    lastErrorCode: string | null;
  }> => {
    const campaignId = await ctx.runMutation(internal.functions.academic.comms.enqueueTestNotification, args);
    await dispatchCommsCampaign(ctx, campaignId);
    const outcome = await ctx.runQuery(internal.functions.academic.comms.getTestCampaignOutcome, { campaignId });
    return {
      campaignId,
      status: outcome?.status ?? "queued",
      lastErrorCode: outcome?.lastErrorCode ?? null,
    };
  },
});

export const processCommsCampaignBatch = internalAction({
  args: { campaignId: v.id("commsCampaigns") },
  handler: async (ctx, { campaignId }): Promise<void> => dispatchCommsCampaign(ctx, campaignId),
});
