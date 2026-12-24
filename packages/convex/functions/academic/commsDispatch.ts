import { v, type Infer } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../../_generated/server";
import {
  CANCEL_DELIVERY_BUDGET, campaignDeliveries, cancelScheduledBatch, COMMS_BATCH_SIZE, drainCampaignDeliveries,
  getResendUsage, nextUtcQuotaResume, remainingDailyQuota, runChunked, scheduleCommsBatch, utcDateOf,
} from "./commsQueue";
import { extractCalendarEventStartsAt, extractResultReminderContext, matchesBillingNoticeMessage } from "./commsTemplates";
import { normalizeDeliverableEmail, resolveConfiguredEmailSender } from "./emailSender";
import { billingNoticeDeliveryState, billingNoticeTemplateReleased, isBillingNotice, suppressIneligibleBillingDeliveries } from "../billingNoticeEligibility";

const BATCH_LEASE_MS = 5 * 60_000;
const RATE_LIMIT_BACKOFF_MS = 60_000;
const providerPauseCode = v.union(v.literal("resend_daily_quota"), v.literal("resend_rate_limited"));
const pauseCode = v.union(v.literal("daily_quota_limit"), providerPauseCode);
const failureCode = v.union(v.literal("email_not_configured"), v.literal("invalid_template"),
  v.literal("resend_rejected"), v.literal("provider_unconfirmed"));
export const commsBatchOutcome = v.union(
  v.object({ kind: v.literal("sent"), providerMessageIds: v.array(v.string()) }),
  v.object({ kind: v.literal("failed"), code: failureCode }),
  v.object({ kind: v.literal("paused"), code: providerPauseCode, rateLimited: v.boolean() }),
);
export type CommsBatchOutcome = Infer<typeof commsBatchOutcome>;

export type ClaimedCommsBatch = {
  campaign: Doc<"commsCampaigns">;
  deliveries: Doc<"commsDeliveries">[];
  batchKey: string;
};

function batchKey(first: Doc<"commsDeliveries">, attemptCount = first.attemptCount) {
  return `melo-comms/${first._id}/${attemptCount}`;
}

async function usageForDay(ctx: MutationCtx, now: number) {
  const utcDate = utcDateOf(now);
  const usage = await getResendUsage(ctx, utcDate);
  if (usage) return usage;
  const daily = {
    provider: "resend" as const, utcDate, utcMonth: utcDate.slice(0, 7),
    sentCount: 0, failedCount: 0, rateLimitedCount: 0, quotaPausedCount: 0, updatedAt: now,
  };
  const _id = await ctx.db.insert("commsProviderUsageDaily", daily);
  return { ...daily, _id, _creationTime: now } satisfies Doc<"commsProviderUsageDaily">;
}

function activeProviderPause(usage: Doc<"commsProviderUsageDaily">, now: number): {
  resumeAt: number; code: Infer<typeof providerPauseCode>;
} | undefined {
  const { providerPauseUntil: resumeAt, providerPauseCode: code } = usage;
  return resumeAt !== undefined && resumeAt > now && (code === "resend_daily_quota" || code === "resend_rate_limited")
    ? { resumeAt, code } : undefined;
}

async function pauseCampaign(ctx: MutationCtx, campaign: Doc<"commsCampaigns">, args: {
  now: number; resumeAt: number; code: Infer<typeof pauseCode>;
  inFlight?: Doc<"commsDeliveries">[];
}) {
  const inFlight = args.inFlight ?? [];
  if (campaign.status === "cancelled") {
    await runChunked(inFlight, ({ _id }) =>
      ctx.db.patch(_id, { state: "cancelled", lastErrorCode: args.code, updatedAt: args.now }),
    );
    await ctx.db.patch(campaign._id, { dispatchUtcDate: undefined, updatedAt: args.now });
    return 0;
  }
  const rows = [...inFlight, ...await campaignDeliveries(ctx, campaign._id, "pending")];
  await runChunked(rows, ({ _id }) =>
    ctx.db.patch(_id, { state: "paused_quota", nextAttemptAt: args.resumeAt, lastErrorCode: args.code, updatedAt: args.now }),
  );
  await cancelScheduledBatch(ctx, campaign);
  const scheduledJobId = await scheduleCommsBatch(ctx, campaign._id, args.resumeAt);
  await ctx.db.patch(campaign._id, {
    status: "paused_quota", pausedCount: campaign.pausedCount + rows.length, dispatchUtcDate: undefined,
    pauseResumeAt: args.resumeAt, lastErrorCode: args.code, scheduledJobId, updatedAt: args.now,
  });
  return rows.length;
}

export const claimCommsBatch = internalMutation({
  args: { campaignId: v.id("commsCampaigns") },
  handler: async (ctx, { campaignId }): Promise<ClaimedCommsBatch | null> => {
    const campaign = await ctx.db.get(campaignId);
    const now = Date.now();
    if (!campaign || campaign.dispatchUtcDate || !["scheduled", "queued", "paused_quota"].includes(campaign.status) ||
      campaign.scheduledFor > now || (campaign.pauseResumeAt ?? 0) > now) return null;

    const [school, pending, paused] = await Promise.all([
      ctx.db.get(campaign.schoolId), campaignDeliveries(ctx, campaignId, "pending", COMMS_BATCH_SIZE),
      campaignDeliveries(ctx, campaignId, "paused_quota", COMMS_BATCH_SIZE),
    ]);
    let sourceInvalidReason: string | null = null;
    if (!school || school.status === "suspended") {
      sourceInvalidReason = "School workspace unavailable";
    } else if (isBillingNotice(campaign.triggerKind) || isBillingNotice(campaign.templateKey)) {
      const state = await billingNoticeDeliveryState(ctx, campaign.schoolId);
      if (!state.deliveryEnabled || !billingNoticeTemplateReleased(campaign.triggerKind)) sourceInvalidReason = "Billing emails are not enabled for delivery.";
      else if (campaign.billingNoticeSnapshot?.settingsRevision !== state.revision ||
        !isBillingNotice(campaign.triggerKind) || !matchesBillingNoticeMessage(campaign, school, campaign.triggerKind)) {
        sourceInvalidReason = "Reviewed billing email details are no longer current.";
      }
    } else if (campaign.sourceId && campaign.sourceType === "classResultPublications") {
      const pubId = ctx.db.normalizeId("classResultPublications", campaign.sourceId);
      const publication = pubId ? await ctx.db.get(pubId) : null;
      if (!publication || publication.schoolId !== campaign.schoolId ||
          (publication.status !== undefined && publication.status !== "released")) {
        sourceInvalidReason = "Result publication is no longer released";
      }
    } else if (campaign.sourceId && campaign.sourceType === "schoolEvents") {
      const eventId = ctx.db.normalizeId("schoolEvents", campaign.sourceId);
      const event = eventId ? await ctx.db.get(eventId) : null;
      const expectedStart = extractCalendarEventStartsAt(campaign.templateDataJson);
      if (!event || event.schoolId !== campaign.schoolId || event.isArchived) {
        sourceInvalidReason = "Calendar event is no longer active";
      } else if ((campaign.sourceRevision ?? 0) < (event.notificationRevision ?? 0)) {
        sourceInvalidReason = "Calendar event notification was superseded";
      } else if (expectedStart !== null && event.startDate !== expectedStart) {
        sourceInvalidReason = "Calendar event start time changed";
      }
    }
    if (sourceInvalidReason) {
      await cancelScheduledBatch(ctx, campaign);
      await ctx.db.patch(campaignId, { status: "cancelled", pausedCount: 0, pauseResumeAt: undefined,
        scheduledJobId: undefined, cancelledAt: now, cancelReason: sourceInvalidReason, updatedAt: now });
      const drained = await drainCampaignDeliveries(ctx, campaignId, CANCEL_DELIVERY_BUDGET, now);
      if (drained.moreDeliveries) {
        await ctx.scheduler.runAfter(0, internal.functions.academic.commsQueue.drainCancelCampaign, {
          schoolId: campaign.schoolId, campaignId, cancelReason: sourceInvalidReason,
        });
      }
      return null;
    }
    if (pending.length + paused.length === 0) {
      await ctx.db.patch(campaignId, { status: campaign.failedCount ? "completed_with_errors" : "completed",
        scheduledJobId: undefined, pauseResumeAt: undefined, pausedCount: 0, updatedAt: now });
      return null;
    }

    const usage = await usageForDay(ctx, now);
    const dailyLimit = resolveConfiguredEmailSender().dailyQuotaLimit;
    const available = remainingDailyQuota(usage, dailyLimit);
    const committedRemaining = Math.max(0, dailyLimit - usage.sentCount - (usage.unconfirmedCount ?? 0));
    const block = activeProviderPause(usage, now);
    if (available === 0 || block) {
      const code = block?.code ?? "daily_quota_limit";
      const resumeAt = available === 0
        ? committedRemaining > 0
          ? Math.max(block?.resumeAt ?? 0, now + RATE_LIMIT_BACKOFF_MS)
          : Math.max(block?.resumeAt ?? 0, nextUtcQuotaResume(now))
        : block?.resumeAt ?? now;
      const pausedCount = await pauseCampaign(ctx, campaign, { now, resumeAt, code });
      await ctx.db.patch(usage._id, { quotaPausedCount: usage.quotaPausedCount + pausedCount,
        lastErrorCode: code, lastErrorAt: now, updatedAt: now });
      return null;
    }

    if (paused.length) {
      // A due automatic resume releases this campaign's whole pause, not just the first batch.
      await runChunked(await campaignDeliveries(ctx, campaignId, "paused_quota"), ({ _id }) =>
        ctx.db.patch(_id, { state: "pending", nextAttemptAt: now, updatedAt: now }),
      );
    }
    const candidates = (paused.length ? await campaignDeliveries(ctx, campaignId, "pending", COMMS_BATCH_SIZE) : pending)
      .slice(0, Math.min(available, COMMS_BATCH_SIZE));
    const kind = campaign.triggerKind;
    const deliveries = kind === "result_reminder"
      ? await filterUnopenedReminderDeliveries(ctx, campaign, candidates, now)
      : isBillingNotice(kind) ? await suppressIneligibleBillingDeliveries(ctx, campaign, kind, candidates, now) : candidates;
    if (isBillingNotice(kind) && deliveries.length < candidates.length) {
      await ctx.db.patch(campaignId, { billingSkippedCount: (campaign.billingSkippedCount ?? 0) + candidates.length - deliveries.length });
    }
    if (!deliveries.length) {
      const [nextPending] = await campaignDeliveries(ctx, campaignId, "pending", 1);
      await ctx.db.patch(campaignId, {
        status: nextPending ? "queued" : campaign.failedCount ? "completed_with_errors" : "completed",
        scheduledJobId: nextPending ? await scheduleCommsBatch(ctx, campaignId, now) : undefined,
        pauseResumeAt: undefined, pausedCount: 0, updatedAt: now,
      });
      return null;
    }
    await runChunked(deliveries, (row) =>
      ctx.db.patch(row._id, { state: "sending", attemptCount: row.attemptCount + 1,
        nextAttemptAt: now + BATCH_LEASE_MS, lastErrorCode: undefined, updatedAt: now }),
    );
    await Promise.all([
      ctx.db.patch(usage._id, { reservedCount: (usage.reservedCount ?? 0) + deliveries.length, updatedAt: now }),
      ctx.db.patch(campaignId, { status: "sending", dispatchUtcDate: usage.utcDate, pausedCount: 0,
        pauseResumeAt: undefined, scheduledJobId: undefined, updatedAt: now }),
    ]);
    return { campaign, deliveries, batchKey: batchKey(deliveries[0], deliveries[0].attemptCount + 1) };
  },
});

async function filterUnopenedReminderDeliveries(
  ctx: MutationCtx,
  campaign: Doc<"commsCampaigns">,
  candidates: Doc<"commsDeliveries">[],
  now: number,
) {
  if (!candidates.length) return [];
  const skipUnverified = async () => {
    await runChunked(candidates, ({ _id }) =>
      ctx.db.patch(_id, { state: "skipped", lastErrorCode: "reminder_context_unavailable", updatedAt: now }),
    );
    return [];
  };
  const reminderContext = extractResultReminderContext(campaign.templateDataJson);
  if (!reminderContext) return skipUnverified();
  const sessionId = ctx.db.normalizeId("academicSessions", reminderContext.sessionId);
  const termId = ctx.db.normalizeId("academicTerms", reminderContext.termId);
  const classId = ctx.db.normalizeId("classes", reminderContext.classId);
  if (!sessionId || !termId || !classId) return skipUnverified();

  const targetStudentIds = reminderContext.studentIds
    .map((id) => ctx.db.normalizeId("students", id))
    .filter((id): id is Id<"students"> => id !== null);
  if (!targetStudentIds.length) return skipUnverified();

  const receipts = await ctx.db
    .query("resultViewReceipts")
    .withIndex("by_school_class_term", (q) =>
      q.eq("schoolId", campaign.schoolId).eq("classId", classId).eq("sessionId", sessionId).eq("termId", termId),
    )
    .take(1001);
  if (receipts.length > 1000) return skipUnverified();

  const openedStudents = new Set<Id<"students">>();
  for (const receipt of receipts) {
    if (receipt.viewerRole === "parent") openedStudents.add(receipt.studentId);
  }
  const unopenedStudentIds = targetStudentIds.filter((id) => !openedStudents.has(id));
  const unopenedParentUserIds = new Set<Id<"users">>();
  const unopenedParentEmails = new Set<string>();
  if (unopenedStudentIds.length) {
    const students = await Promise.all(unopenedStudentIds.map((id) => ctx.db.get(id)));
    const familyIds = new Set<Id<"families">>();
    for (const student of students) {
      if (student && student.schoolId === campaign.schoolId && !student.isArchived && student.familyId) {
        familyIds.add(student.familyId);
      }
    }
    const parentIds = new Set<Id<"users">>();
    const familyIdList = [...familyIds];
    const FAMILY_CHUNK_SIZE = 50;
    for (let i = 0; i < familyIdList.length; i += FAMILY_CHUNK_SIZE) {
      const chunk = familyIdList.slice(i, i + FAMILY_CHUNK_SIZE);
      const familyDocs = await Promise.all(chunk.map((familyId) => ctx.db.get(familyId)));
      const validIds = chunk.filter((_, idx) => familyDocs[idx]?.schoolId === campaign.schoolId);
      const linkBatches = await Promise.all(
        validIds.map((familyId) =>
          ctx.db
            .query("familyMembers")
            .withIndex("by_family", (q) => q.eq("familyId", familyId))
            .take(30),
        ),
      );
      for (const links of linkBatches) {
        for (const link of links) {
          if (link.schoolId === campaign.schoolId) parentIds.add(link.parentUserId);
        }
      }
    }
    for (const parent of await Promise.all([...parentIds].map((id) => ctx.db.get(id)))) {
      if (!parent || parent.schoolId !== campaign.schoolId || parent.role !== "parent" || parent.isArchived) continue;
      unopenedParentUserIds.add(parent._id);
      const email = normalizeDeliverableEmail(parent.email);
      if (email) unopenedParentEmails.add(email);
    }
  }

  const remaining: Doc<"commsDeliveries">[] = [];
  const toSkip: { id: Id<"commsDeliveries">; lastErrorCode: string }[] = [];
  for (const row of candidates) {
    const email = normalizeDeliverableEmail(row.recipientEmail);
    if (!email || !unopenedParentEmails.has(email)) {
      // A linked guardian's ID explains the skip; only a current email can authorize delivery.
      const stillLinked = row.recipientUserId && unopenedParentUserIds.has(row.recipientUserId);
      toSkip.push({
        id: row._id,
        lastErrorCode: stillLinked ? "recipient_no_longer_eligible" : "already_opened",
      });
      continue;
    }
    remaining.push(row);
  }
  await runChunked(toSkip, ({ id, lastErrorCode }) =>
    ctx.db.patch(id, {
      state: "skipped",
      lastErrorCode,
      updatedAt: now,
    }),
  );
  return remaining;
}

async function recordBatch(ctx: MutationCtx, campaign: Doc<"commsCampaigns">, deliveries: Doc<"commsDeliveries">[], outcome: CommsBatchOutcome, now: number) {
  if (!campaign.dispatchUtcDate) return;
  const usage = await getResendUsage(ctx, campaign.dispatchUtcDate);
  if (!usage) throw new Error("Missing email quota reservation");
  const reservedCount = (usage.reservedCount ?? 0) - deliveries.length;
  if (outcome.kind === "paused") {
    const pauseAt = outcome.code === "resend_daily_quota" ? nextUtcQuotaResume(now) : now + RATE_LIMIT_BACKOFF_MS;
    const existing = activeProviderPause(usage, now);
    const extendPause = !existing || pauseAt >= existing.resumeAt;
    const resumeAt = Math.max(pauseAt, existing?.resumeAt ?? 0);
    const pausedCount = await pauseCampaign(ctx, campaign, { resumeAt, now, code: outcome.code, inFlight: deliveries });
    await ctx.db.patch(usage._id, {
      reservedCount, rateLimitedCount: usage.rateLimitedCount + Number(outcome.rateLimited),
      quotaPausedCount: usage.quotaPausedCount + pausedCount, providerPauseUntil: resumeAt,
      providerPauseCode: extendPause ? outcome.code : existing.code,
      lastErrorCode: outcome.code, lastErrorAt: now, updatedAt: now,
    });
    return;
  }

  const sent = outcome.kind === "sent";
  const failedCount = campaign.failedCount + (sent ? 0 : deliveries.length);
  const sentCount = campaign.sentCount + (sent ? deliveries.length : 0);
  const unconfirmed = !sent && outcome.code === "provider_unconfirmed";
  await runChunked(deliveries, (row, i) =>
    ctx.db.patch(row._id, sent
      ? { state: "sent", providerMessageId: outcome.providerMessageIds[i], sentAt: now, updatedAt: now }
      : { state: "failed", lastErrorCode: outcome.code, updatedAt: now }),
  );
  await ctx.db.patch(usage._id, sent
    ? { reservedCount, sentCount: usage.sentCount + deliveries.length, lastSuccessAt: now, updatedAt: now }
    : { reservedCount, failedCount: usage.failedCount + deliveries.length,
      unconfirmedCount: (usage.unconfirmedCount ?? 0) + (unconfirmed ? deliveries.length : 0),
      lastErrorCode: outcome.code, lastErrorAt: now, updatedAt: now });

  const cancelled = campaign.status === "cancelled";
  const [next] = cancelled ? [] : await campaignDeliveries(ctx, campaign._id, "pending", 1);
  const [lastFailure] = sent && failedCount ? await campaignDeliveries(ctx, campaign._id, "failed", 1) : [];
  await ctx.db.patch(campaign._id, {
    status: cancelled ? "cancelled" : next ? "queued" : failedCount ? "completed_with_errors" : "completed",
    scheduledJobId: next ? await scheduleCommsBatch(ctx, campaign._id, now) : undefined,
    dispatchUtcDate: undefined, sentCount, failedCount, updatedAt: now,
    lastErrorCode: sent ? lastFailure?.lastErrorCode : outcome.code,
  });
}

export const recordCommsBatch = internalMutation({
  args: { campaignId: v.id("commsCampaigns"), batchKey: v.string(), outcome: commsBatchOutcome },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign?.dispatchUtcDate) return;
    const deliveries = await campaignDeliveries(ctx, campaign._id, "sending", COMMS_BATCH_SIZE);
    if (!deliveries[0] || batchKey(deliveries[0]) !== args.batchKey) return;
    const outcome = args.outcome.kind === "sent" && args.outcome.providerMessageIds.length !== deliveries.length
      ? { kind: "failed", code: "provider_unconfirmed" } as const : args.outcome;
    await recordBatch(ctx, campaign, deliveries, outcome, Date.now());
  },
});

export const expireCommsBatch = internalMutation({
  args: { campaignId: v.id("commsCampaigns") },
  handler: async (ctx, { campaignId }) => {
    const campaign = await ctx.db.get(campaignId);
    if (!campaign?.dispatchUtcDate) return;
    const deliveries = await campaignDeliveries(ctx, campaignId, "sending", COMMS_BATCH_SIZE);
    const now = Date.now();
    if (deliveries[0] && deliveries[0].nextAttemptAt <= now) {
      // Without provider confirmation we cannot safely release capacity or send these emails again.
      await recordBatch(ctx, campaign, deliveries, { kind: "failed", code: "provider_unconfirmed" }, now);
    }
  },
});
