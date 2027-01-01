import type { Id } from "../../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../../_generated/server";
import { ConvexError, v } from "convex/values";
import { getAuthenticatedSchoolMembership } from "./auth";
import { requireCapability } from "./rbac";
import { normalizeHumanName } from "@school/shared/name-format";
import { enqueueParentCampaignHelper } from "./comms";
import { cancelCampaignBySourceOrIdHelper } from "./commsQueue";

const parentNotification = v.optional(v.object({ enabled: v.boolean(), scheduledFor: v.optional(v.number()) }));

async function notifyEventParents(ctx: MutationCtx, args: {
  schoolId: Id<"schools">; userId: Id<"users">; eventId: Id<"schoolEvents">; scheduledFor: number; startDate: number; sourceRevision: number;
}) {
  await requireCapability(ctx, args.schoolId, "comms.parents.send");
  return enqueueParentCampaignHelper(ctx, {
    schoolId: args.schoolId, createdBy: args.userId, triggerKind: "calendar_event",
    studentIds: "all_active", sourceType: "schoolEvents", sourceId: String(args.eventId),
    sourceRevision: args.sourceRevision, scheduledFor: args.scheduledFor, templateData: { eventStartsAt: args.startDate },
  });
}

function normalizeEventTitle(value: string) {
  const normalized = normalizeHumanName(value);
  if (!normalized) {
    throw new ConvexError("Event title is required");
  }

  return normalized;
}

function normalizeOptionalEventText(value?: string | null) {
  if (value === undefined || value === null) {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed || undefined;
}

function assertEventDateRange(startDate: number, endDate: number) {
  if (endDate < startDate) {
    throw new ConvexError("Event end date must be on or after the start date");
  }
}

export const listEvents = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    fromTimestamp: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("schoolEvents"),
      title: v.string(),
      description: v.union(v.string(), v.null()),
      location: v.union(v.string(), v.null()),
      startDate: v.number(),
      endDate: v.number(),
      isAllDay: v.boolean(),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    const { schoolId } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    await requireCapability(ctx, schoolId, "academic.classes.manage");

    const events = await ctx.db
      .query("schoolEvents")
      .withIndex("by_school_and_start", (q) => q.eq("schoolId", schoolId))
      .collect();

    return events
      .filter(
        (event) =>
          !event.isArchived &&
          (args.fromTimestamp === undefined || event.endDate >= args.fromTimestamp)
      )
      .sort((a, b) => a.startDate - b.startDate)
      .map((event) => ({
        _id: event._id,
        title: event.title,
        description: event.description ?? null,
        location: event.location ?? null,
        startDate: event.startDate,
        endDate: event.endDate,
        isAllDay: event.isAllDay,
        createdAt: event.createdAt,
      }));
  },
});

export const createEvent = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    title: v.string(),
    description: v.optional(v.union(v.string(), v.null())),
    location: v.optional(v.union(v.string(), v.null())),
    startDate: v.number(),
    endDate: v.number(),
    isAllDay: v.boolean(),
    parentNotification,
  },
  returns: v.id("schoolEvents"),
  handler: async (ctx, args) => {
    const { userId, schoolId } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    await requireCapability(ctx, schoolId, "academic.classes.manage");

    const title = normalizeEventTitle(args.title);
    const description = normalizeOptionalEventText(args.description);
    const location = normalizeOptionalEventText(args.location);
    assertEventDateRange(args.startDate, args.endDate);

    const now = Date.now();
    const eventId = await ctx.db.insert("schoolEvents", {
      schoolId,
      title,
      ...(description ? { description } : {}),
      ...(location ? { location } : {}),
      startDate: args.startDate,
      endDate: args.endDate,
      isAllDay: args.isAllDay,
      notificationRevision: 1,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
      updatedBy: userId,
    });
    if (args.parentNotification?.enabled) {
      await notifyEventParents(ctx, { schoolId, userId, eventId, startDate: args.startDate,
        scheduledFor: args.parentNotification.scheduledFor ?? now, sourceRevision: 1 });
    }
    return eventId;
  },
});

export const updateEvent = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    eventId: v.id("schoolEvents"),
    title: v.string(),
    description: v.optional(v.union(v.string(), v.null())),
    location: v.optional(v.union(v.string(), v.null())),
    startDate: v.number(),
    endDate: v.number(),
    isAllDay: v.boolean(),
    parentNotification,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    await requireCapability(ctx, schoolId, "academic.classes.manage");

    const event = await ctx.db.get(args.eventId);
    if (!event || event.schoolId !== schoolId || event.isArchived) {
      throw new ConvexError("Event not found");
    }

    const title = normalizeEventTitle(args.title);
    const description = normalizeOptionalEventText(args.description);
    const location = normalizeOptionalEventText(args.location);
    assertEventDateRange(args.startDate, args.endDate);

    const now = Date.now();
    const supersedesNotifications =
      Boolean(args.parentNotification?.enabled) || args.startDate !== event.startDate;
    const nextNotificationRevision = supersedesNotifications
      ? (event.notificationRevision ?? 0) + 1
      : event.notificationRevision;
    await ctx.db.replace(args.eventId, {
      schoolId: event.schoolId,
      title,
      startDate: args.startDate,
      endDate: args.endDate,
      isAllDay: args.isAllDay,
      ...(nextNotificationRevision !== undefined ? { notificationRevision: nextNotificationRevision } : {}),
      isArchived: event.isArchived ?? false,
      createdAt: event.createdAt,
      updatedAt: now,
      updatedBy: userId,
      ...(event.archivedAt !== undefined ? { archivedAt: event.archivedAt } : {}),
      ...(event.archivedBy !== undefined ? { archivedBy: event.archivedBy } : {}),
      ...(description ? { description } : {}),
      ...(location ? { location } : {}),
    });
    if (args.parentNotification?.enabled) {
      const revision = nextNotificationRevision!;
      await notifyEventParents(ctx, {
        schoolId, userId, eventId: args.eventId, startDate: args.startDate,
        scheduledFor: args.parentNotification.scheduledFor ?? now, sourceRevision: revision,
      });
      await cancelCampaignBySourceOrIdHelper(ctx, {
        schoolId, cancelledBy: userId, sourceType: "schoolEvents", sourceId: String(args.eventId),
        beforeSourceRevision: revision,
        cancelReason: "Event updated with a newer parent notification",
      });
    } else if (args.startDate !== event.startDate) {
      await cancelCampaignBySourceOrIdHelper(ctx, {
        schoolId, cancelledBy: userId, sourceType: "schoolEvents", sourceId: String(args.eventId),
        beforeSourceRevision: nextNotificationRevision,
        cancelReason: "Event start time changed before notification dispatch",
      });
    }
    return null;
  },
});

export const archiveEvent = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    eventId: v.id("schoolEvents"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    await requireCapability(ctx, schoolId, "academic.classes.manage");

    const event = await ctx.db.get(args.eventId);
    if (!event || event.schoolId !== schoolId) {
      throw new ConvexError("Event not found");
    }

    if (event.isArchived) {
      throw new ConvexError("Event is already archived");
    }

    const nextNotificationRevision = (event.notificationRevision ?? 0) + 1;
    await ctx.db.patch(args.eventId, {
      isArchived: true,
      notificationRevision: nextNotificationRevision,
      archivedAt: Date.now(),
      archivedBy: userId,
      updatedAt: Date.now(),
      updatedBy: userId,
    });

    await cancelCampaignBySourceOrIdHelper(ctx, {
      schoolId, cancelledBy: userId, sourceType: "schoolEvents", sourceId: String(args.eventId),
      beforeSourceRevision: nextNotificationRevision,
      cancelReason: "Calendar event archived before notification dispatch",
    });
    return null;
  },
});

export const restoreEvent = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    eventId: v.id("schoolEvents"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.classes.manage" });
    await requireCapability(ctx, schoolId, "academic.classes.manage");

    const event = await ctx.db.get(args.eventId);
    if (!event || event.schoolId !== schoolId) {
      throw new ConvexError("Event not found");
    }

    if (!event.isArchived) {
      throw new ConvexError("Event is not archived");
    }

    await ctx.db.patch(args.eventId, {
      isArchived: false,
      updatedAt: Date.now(),
      updatedBy: userId,
    });

    return null;
  },
});
