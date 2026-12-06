import { ConvexError, v } from "convex/values";
import { mutation, query } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { assertUtcDate, getResendUsage, requestPausedQueueResume, resumePausedCampaign, utcDateOf } from "../academic/commsQueue";
import { resolveConfiguredEmailSender } from "../academic/emailSender";
import { getAuthenticatedPlatformAdmin } from "./auth";

const MAX_BREAKDOWN_DELIVERIES = 5_000;

function totals(usage: Doc<"commsProviderUsageDaily"> | null) {
  return {
    sentCount: usage?.sentCount ?? 0, failedCount: usage?.failedCount ?? 0,
    rateLimitedCount: usage?.rateLimitedCount ?? 0, quotaPausedCount: usage?.quotaPausedCount ?? 0,
    unconfirmedCount: usage?.unconfirmedCount ?? 0,
  };
}

export const getPlatformEmailObservability = query({
  args: { utcDate: v.string(), utcMonth: v.string(), windowStartMs: v.number() },
  handler: async (ctx, { utcDate, utcMonth, windowStartMs }) => {
    await getAuthenticatedPlatformAdmin(ctx);
    assertUtcDate(utcDate);
    const dayEnd = Date.parse(utcDate) + 86_400_000;
    if (utcMonth !== utcDate.slice(0, 7) || !Number.isFinite(windowStartMs) || windowStartMs >= dayEnd) {
      throw new ConvexError("Use a valid reporting month and window start.");
    }
    const [day, month, paused, errors, sends, success, lastError] = await Promise.all([
      getResendUsage(ctx, utcDate),
      ctx.db.query("commsProviderUsageDaily").withIndex("by_provider_and_utcMonth", (q) =>
        q.eq("provider", "resend").eq("utcMonth", utcMonth)).take(31),
      ctx.db.query("commsCampaigns").withIndex("by_status_and_pauseResumeAt", (q) =>
        q.eq("status", "paused_quota")).take(50),
      ctx.db.query("commsCampaigns").withIndex("by_status_and_scheduledFor", (q) =>
        q.eq("status", "completed_with_errors")).order("desc").take(50),
      ctx.db.query("commsDeliveries").withIndex("by_state_and_sentAt", (q) =>
        q.eq("state", "sent").gte("sentAt", windowStartMs).lt("sentAt", dayEnd)).order("desc").take(MAX_BREAKDOWN_DELIVERIES + 1),
      ctx.db.query("commsProviderUsageDaily").withIndex("by_provider_and_lastSuccessAt", (q) =>
        q.eq("provider", "resend").lt("lastSuccessAt", dayEnd)).order("desc").first(),
      ctx.db.query("commsProviderUsageDaily").withIndex("by_provider_and_lastErrorAt", (q) =>
        q.eq("provider", "resend").lt("lastErrorAt", dayEnd)).order("desc").first(),
    ]);
    const breakdown = new Map<Id<"schools">, number>();
    for (const { schoolId } of sends.slice(0, MAX_BREAKDOWN_DELIVERIES)) {
      breakdown.set(schoolId, (breakdown.get(schoolId) ?? 0) + 1);
    }
    const attention = [...paused, ...errors];
    const schoolIds = [...new Set([...breakdown.keys(), ...attention.map(({ schoolId }) => schoolId)])];
    const schoolNames = new Map(await Promise.all(schoolIds.map(async (id) => [id, (await ctx.db.get(id))?.name ?? "Deleted school"] as const)));
    const config = resolveConfiguredEmailSender();
    const monthUsage = totals(null);
    for (const row of month) {
      if (row.utcDate > utcDate) continue;
      for (const key of ["sentCount", "failedCount", "rateLimitedCount", "quotaPausedCount", "unconfirmedCount"] as const) {
        monthUsage[key] += row[key] ?? 0;
      }
    }
    return {
      today: { utcDate, ...totals(day), reservedCount: day?.reservedCount ?? 0, dailyCap: config.dailyQuotaLimit },
      monthToDate: { utcMonth, ...monthUsage, monthlyCap: config.monthlyQuotaLimit },
      attentionCampaigns: attention.map((campaign) => ({
        campaignId: campaign._id, schoolId: campaign.schoolId, schoolName: schoolNames.get(campaign.schoolId),
        triggerKind: campaign.triggerKind, audienceKind: campaign.audienceKind, status: campaign.status,
        scheduledFor: campaign.scheduledFor, pauseResumeAt: campaign.pauseResumeAt, updatedAt: campaign.updatedAt,
        totalRecipients: campaign.totalRecipients, sentCount: campaign.sentCount, failedCount: campaign.failedCount,
        pausedCount: campaign.pausedCount, lastErrorCode: campaign.lastErrorCode,
      })),
      perSchool30Day: [...breakdown].map(([schoolId, sentCount]) => ({ schoolId, schoolName: schoolNames.get(schoolId), sentCount }))
        .sort((a, b) => b.sentCount - a.sentCount),
      perSchool30DayTruncated: sends.length > MAX_BREAKDOWN_DELIVERIES,
      lastSuccessAt: success?.lastSuccessAt ?? null,
      lastErrorAt: lastError?.lastErrorAt ?? null,
      lastErrorCode: lastError?.lastErrorAt === undefined ? null : lastError.lastErrorCode ?? null,
      configuredSenderStatus: {
        domain: config.address?.split("@")[1] ?? null,
        configured: Boolean(config.apiKey && config.address && config.portalBaseUrl),
        hasApiKey: Boolean(config.apiKey),
        hasFromAddress: Boolean(config.address),
        hasPortalBaseUrl: Boolean(config.portalBaseUrl),
      },
    };
  },
});

export const resumePausedCommsQueue = mutation({
  args: { campaignId: v.optional(v.id("commsCampaigns")) },
  handler: async (ctx, { campaignId }) => {
    await getAuthenticatedPlatformAdmin(ctx);
    if (campaignId) {
      const resumed = await resumePausedCampaign(ctx, campaignId);
      if (!resumed) return { scheduledCount: 0, hasMore: false };
    }
    const now = Date.now();
    const usage = await getResendUsage(ctx, utcDateOf(now));
    if (usage?.providerPauseUntil) {
      // Retry after an operator checks Resend. The local cap still applies on claim.
      await ctx.db.patch(usage._id, { providerPauseUntil: undefined, providerPauseCode: undefined, updatedAt: now });
    }
    return campaignId ? { scheduledCount: 1, hasMore: false } : requestPausedQueueResume(ctx, null);
  },
});
