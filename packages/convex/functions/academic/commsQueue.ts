import { ConvexError, v } from "convex/values";
import { billingNoticeDeliveryState, billingNoticeTemplateReleased, isBillingNotice } from "../billingNoticeEligibility";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { MAX_COMMS_RECIPIENTS } from "./commsAudience";

export const COMMS_BATCH_SIZE = 50;
const COMMS_WRITE_CHUNK_SIZE = 50;
const RECOVERY_LIMIT = 50;
const RECOVERY_SCAN_LIMIT = RECOVERY_LIMIT * 10;
const CANCEL_CAMPAIGN_BATCH = 5;

export async function runChunked<T>(
  items: readonly T[],
  fn: (item: T, index: number) => Promise<unknown>,
  chunkSize = COMMS_WRITE_CHUNK_SIZE,
) {
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    await Promise.all(chunk.map((item, offset) => fn(item, i + offset)));
  }
}

async function canResumeCampaign(ctx: QueryCtx, campaign: Doc<"commsCampaigns">) {
  if (!isBillingNotice(campaign.triggerKind) && !isBillingNotice(campaign.templateKey)) return true;
  if (!billingNoticeTemplateReleased(campaign.triggerKind) || campaign.templateKey !== campaign.triggerKind) return false;
  const state = await billingNoticeDeliveryState(ctx, campaign.schoolId);
  return state.deliveryEnabled && campaign.billingNoticeSnapshot?.settingsRevision === state.revision;
}
export const CANCEL_DELIVERY_BUDGET = 500;

export function utcDateOf(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function assertUtcDate(date: string) {
  const ms = Date.parse(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(ms) || utcDateOf(ms) !== date) {
    throw new ConvexError("Use a UTC date in YYYY-MM-DD format.");
  }
}

export function nextUtcQuotaResume(now: number) {
  const day = new Date(now);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1, 0, 5);
}

export function getResendUsage(ctx: QueryCtx, utcDate: string) {
  return ctx.db.query("commsProviderUsageDaily").withIndex("by_provider_and_utcDate", (q) =>
    q.eq("provider", "resend").eq("utcDate", utcDate)).unique();
}

export function remainingDailyQuota(usage: Doc<"commsProviderUsageDaily"> | null, dailyLimit: number) {
  return Math.max(0, dailyLimit - (usage?.sentCount ?? 0) - (usage?.reservedCount ?? 0) - (usage?.unconfirmedCount ?? 0));
}

export function campaignDeliveries(
  ctx: QueryCtx, campaignId: Id<"commsCampaigns">, state: Doc<"commsDeliveries">["state"], limit = MAX_COMMS_RECIPIENTS,
) {
  return ctx.db.query("commsDeliveries").withIndex("by_campaign_and_state", (q) =>
    q.eq("campaignId", campaignId).eq("state", state)).take(limit);
}

export function scheduleCommsBatch(ctx: MutationCtx, campaignId: Id<"commsCampaigns">, at: number) {
  return ctx.scheduler.runAt(at, internal.functions.academic.comms.processCommsCampaignBatch, { campaignId });
}

const cancellableStatuses = ["scheduled", "queued", "paused_quota"] as const;
const activeCancelStatuses = [...cancellableStatuses, "sending"] as const;

export async function drainCampaignDeliveries(
  ctx: MutationCtx,
  campaignId: Id<"commsCampaigns">,
  budget: number,
  now: number,
) {
  let remainingBudget = budget;
  let moreDeliveries = false;
  if (remainingBudget > 0) {
    const pending = await campaignDeliveries(ctx, campaignId, "pending", remainingBudget + 1);
    const pendingSlice = pending.slice(0, remainingBudget);
    await runChunked(pendingSlice, ({ _id }) => ctx.db.patch(_id, { state: "cancelled", updatedAt: now }));
    remainingBudget -= pendingSlice.length;
    if (pending.length > pendingSlice.length) moreDeliveries = true;
  } else {
    moreDeliveries = true;
  }
  if (!moreDeliveries && remainingBudget > 0) {
    const paused = await campaignDeliveries(ctx, campaignId, "paused_quota", remainingBudget + 1);
    const pausedSlice = paused.slice(0, remainingBudget);
    await runChunked(pausedSlice, ({ _id }) => ctx.db.patch(_id, { state: "cancelled", updatedAt: now }));
    remainingBudget -= pausedSlice.length;
    if (paused.length > pausedSlice.length) moreDeliveries = true;
  } else if (!moreDeliveries) {
    const [extraPaused] = await campaignDeliveries(ctx, campaignId, "paused_quota", 1);
    if (extraPaused) moreDeliveries = true;
  }
  return { remainingBudget, moreDeliveries };
}

async function drainCancelBatch(ctx: MutationCtx, args: {
  schoolId: Id<"schools">;
  cancelledBy?: Id<"users">;
  cancelReason?: string;
  beforeSourceRevision?: number;
} & ({ campaignId: Id<"commsCampaigns"> } | { sourceType: string; sourceId: string })) {
  const now = Date.now();
  let campaigns: Doc<"commsCampaigns">[];
  let hasMoreCampaigns = false;
  if ("campaignId" in args) {
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.schoolId !== args.schoolId) throw new ConvexError("Campaign not found");
    // Allow draining leftover deliveries on a campaign already flipped to cancelled.
    const canDrain =
      campaign.status === "cancelled" ||
      activeCancelStatuses.some((status) => status === campaign.status);
    campaigns = canDrain ? [campaign] : [];
  } else {
    const matched = (await Promise.all(activeCancelStatuses.map((status) =>
      ctx.db.query("commsCampaigns").withIndex("by_source", (q) => {
        const base = q.eq("schoolId", args.schoolId)
          .eq("sourceType", args.sourceType).eq("sourceId", args.sourceId).eq("status", status);
        return args.beforeSourceRevision !== undefined
          ? base.lt("sourceRevision", args.beforeSourceRevision)
          : base;
      }).take(CANCEL_CAMPAIGN_BATCH + 1),
    ))).flat();
    hasMoreCampaigns = matched.length > CANCEL_CAMPAIGN_BATCH;
    campaigns = matched.slice(0, CANCEL_CAMPAIGN_BATCH);
  }
  let remainingBudget = CANCEL_DELIVERY_BUDGET;
  let cancelledCount = 0;
  for (const campaign of campaigns) {
    // Flip non-cancelled campaigns immediately so no worker can claim remaining recipients.
    if (campaign.status !== "cancelled") {
      await cancelScheduledBatch(ctx, campaign);
      await ctx.db.patch(campaign._id, {
        status: "cancelled", pausedCount: 0, pauseResumeAt: undefined, scheduledJobId: undefined,
        ...(args.cancelledBy ? { cancelledBy: args.cancelledBy } : {}),
        cancelledAt: now, cancelReason: args.cancelReason?.trim().slice(0, 500), updatedAt: now,
      });
      cancelledCount++;
    }
    const drained = await drainCampaignDeliveries(ctx, campaign._id, remainingBudget, now);
    remainingBudget = drained.remainingBudget;
    if (drained.moreDeliveries) {
      await ctx.scheduler.runAfter(0, internal.functions.academic.commsQueue.drainCancelCampaign, {
        schoolId: args.schoolId, campaignId: campaign._id,
        ...(args.cancelledBy ? { cancelledBy: args.cancelledBy } : {}),
        ...(args.cancelReason !== undefined ? { cancelReason: args.cancelReason } : {}),
      });
    }
  }
  if (hasMoreCampaigns && "sourceType" in args) {
    await ctx.scheduler.runAfter(0, internal.functions.academic.commsQueue.drainCancelCampaignsBySource, {
      schoolId: args.schoolId, sourceType: args.sourceType, sourceId: args.sourceId,
      ...(args.cancelledBy ? { cancelledBy: args.cancelledBy } : {}),
      ...(args.cancelReason !== undefined ? { cancelReason: args.cancelReason } : {}),
      ...(args.beforeSourceRevision !== undefined ? { beforeSourceRevision: args.beforeSourceRevision } : {}),
    });
  }
  return { cancelledCount, hasMore: hasMoreCampaigns };
}

export async function cancelCampaignBySourceOrIdHelper(ctx: MutationCtx, args: {
  schoolId: Id<"schools">;
  cancelledBy: Id<"users">;
  cancelReason?: string;
  beforeSourceRevision?: number;
} & ({ campaignId: Id<"commsCampaigns"> } | { sourceType: string; sourceId: string })) {
  const [actor, school] = await Promise.all([ctx.db.get(args.cancelledBy), ctx.db.get(args.schoolId)]);
  if (!school || !actor || actor.schoolId !== args.schoolId || actor.isArchived) {
    throw new ConvexError("School account not found");
  }
  const { cancelledCount } = await drainCancelBatch(ctx, args);
  return { cancelledCount };
}

export const drainCancelCampaign = internalMutation({
  args: {
    schoolId: v.id("schools"),
    campaignId: v.id("commsCampaigns"),
    cancelledBy: v.optional(v.id("users")),
    cancelReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const school = await ctx.db.get(args.schoolId);
    if (!school) return null;
    await drainCancelBatch(ctx, args);
    return null;
  },
});

export const drainCancelCampaignsBySource = internalMutation({
  args: {
    schoolId: v.id("schools"),
    sourceType: v.string(),
    sourceId: v.string(),
    cancelledBy: v.optional(v.id("users")),
    cancelReason: v.optional(v.string()),
    beforeSourceRevision: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const school = await ctx.db.get(args.schoolId);
    if (!school) return null;
    await drainCancelBatch(ctx, args);
    return null;
  },
});

export async function cancelScheduledBatch(ctx: MutationCtx, campaign: Doc<"commsCampaigns">) {
  if (campaign.scheduledJobId) {
    const job = await ctx.db.system.get(campaign.scheduledJobId);
    if (job?.state.kind === "pending") await ctx.scheduler.cancel(campaign.scheduledJobId);
  }
}

export async function resumePausedCampaign(ctx: MutationCtx, campaignId: Id<"commsCampaigns">) {
  const campaign = await ctx.db.get(campaignId);
  if (campaign?.status !== "paused_quota" || !await canResumeCampaign(ctx, campaign)) return false;
  const now = Date.now();
  await cancelScheduledBatch(ctx, campaign);
  await runChunked(await campaignDeliveries(ctx, campaignId, "paused_quota"), ({ _id }) =>
    ctx.db.patch(_id, { state: "pending", nextAttemptAt: now, updatedAt: now }),
  );
  await ctx.db.patch(campaignId, {
    status: "queued", pausedCount: 0, pauseResumeAt: undefined,
    scheduledJobId: await scheduleCommsBatch(ctx, campaignId, now), updatedAt: now,
  });
  return true;
}

export const resumeSinglePausedCampaign = internalMutation({
  args: { campaignId: v.id("commsCampaigns") },
  handler: async (ctx, { campaignId }) => resumePausedCampaign(ctx, campaignId),
});

export async function requestPausedQueueResume(ctx: MutationCtx, cursor: string | null) {
  // Page on the original schedule; a resumed campaign may pause again with a new resume time.
  const page = await ctx.db.query("commsCampaigns").withIndex("by_status_and_scheduledFor", (q) =>
    q.eq("status", "paused_quota")).paginate({ cursor, numItems: RECOVERY_LIMIT, maximumRowsRead: RECOVERY_SCAN_LIMIT });
  let scheduledCount = 0;
  for (const campaign of page.page) {
    if (!await canResumeCampaign(ctx, campaign)) continue;
    await ctx.scheduler.runAfter(0, internal.functions.academic.commsQueue.resumeSinglePausedCampaign, { campaignId: campaign._id });
    scheduledCount++;
  }
  if (!page.isDone) {
    await ctx.scheduler.runAfter(0, internal.functions.academic.commsQueue.resumePausedCampaignPage, { cursor: page.continueCursor });
  }
  return { scheduledCount, hasMore: !page.isDone };
}

export const resumePausedCampaignPage = internalMutation({
  args: { cursor: v.string() },
  handler: async (ctx, { cursor }): Promise<{ scheduledCount: number; hasMore: boolean }> => requestPausedQueueResume(ctx, cursor),
});

const recoveryStatus = v.union(v.literal("scheduled"), v.literal("queued"), v.literal("paused_quota"));
const recoveryPageArgs = { status: recoveryStatus, asOf: v.number(), cursor: v.union(v.string(), v.null()), remaining: v.number() };

// Each index walk has its own bounded page; status lanes must not share a pagination cursor.
export const readDueCampaignRecoveryPage = internalQuery({
  args: recoveryPageArgs,
  handler: async (ctx, { status, asOf, cursor, remaining }) => {
    const due = status === "paused_quota"
      ? ctx.db.query("commsCampaigns").withIndex("by_status_and_pauseResumeAt", q =>
        q.eq("status", status).gt("pauseResumeAt", undefined).lte("pauseResumeAt", asOf))
      : ctx.db.query("commsCampaigns").withIndex("by_status_and_scheduledFor", q => q.eq("status", status).lte("scheduledFor", asOf));
    const page = await due.paginate({ cursor, numItems: remaining, maximumRowsRead: RECOVERY_SCAN_LIMIT });
    const allowed = await Promise.all(page.page.map(row => canResumeCampaign(ctx, row)));
    // Continue past disabled schools without spending the recovery budget for ordinary email.
    return { ids: page.page.filter((_, index) => allowed[index]).map(row => row._id), cursor: page.isDone ? null : page.continueCursor };
  },
});

async function recoverCampaignPage(ctx: MutationCtx, args: { status: "scheduled" | "queued" | "paused_quota";
  asOf: number; cursor: string | null; remaining: number }) {
  const page = await ctx.runQuery(internal.functions.academic.commsQueue.readDueCampaignRecoveryPage, args);
  for (const id of page.ids) await scheduleCommsBatch(ctx, id, Date.now());
  const remaining = args.remaining - page.ids.length;
  if (remaining > 0 && page.cursor && page.cursor !== args.cursor) {
    await ctx.scheduler.runAfter(0, internal.functions.academic.commsQueue.recoverDueCampaignPage, { ...args, cursor: page.cursor, remaining });
  }
}

export const recoverDueCampaignPage = internalMutation({ args: recoveryPageArgs, handler: recoverCampaignPage });

export const recoverCommsQueue = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const statuses = ["scheduled", "queued", "paused_quota"] as const;
    const [expired, ...laneRows] = await Promise.all([
      ctx.db.query("commsDeliveries").withIndex("by_state_and_nextAttemptAt", (q) =>
        q.eq("state", "sending").lte("nextAttemptAt", now)).take(RECOVERY_LIMIT),
      ...statuses.map((status) =>
        (status === "paused_quota"
          ? ctx.db.query("commsCampaigns").withIndex("by_status_and_pauseResumeAt", (q) =>
            q.eq("status", status).gt("pauseResumeAt", undefined).lte("pauseResumeAt", now))
          : ctx.db.query("commsCampaigns").withIndex("by_status_and_scheduledFor", (q) =>
            q.eq("status", status).lte("scheduledFor", now))
        ).take(RECOVERY_LIMIT + 1),
      ),
    ]);
    for (let i = 0; i < statuses.length; i += 1) {
      const status = statuses[i];
      const rows = laneRows[i];
      if (!rows.length) continue;
      if (rows.length > RECOVERY_LIMIT) {
        // Overflow lane needs a cursor-backed pagination pass so disabled schools don't consume budget.
        await recoverCampaignPage(ctx, { status, asOf: now, cursor: null, remaining: RECOVERY_LIMIT });
        continue;
      }
      const allowed = await Promise.all(rows.map((row) => canResumeCampaign(ctx, row)));
      const schedulable = rows.filter((_, index) => allowed[index]);
      await runChunked(schedulable, (row) => scheduleCommsBatch(ctx, row._id, now));
    }
    const expiredCampaignIds = [...new Set(expired.map((delivery) => delivery.campaignId))];
    await runChunked(expiredCampaignIds, (campaignId) =>
      ctx.scheduler.runAfter(0, internal.functions.academic.commsDispatch.expireCommsBatch, { campaignId }),
    );
  },
});
