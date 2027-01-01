import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}

const convexRoot = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob("../../../**/*.ts")).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ]),
);

const adminIdentity = {
  subject: "events-regression-admin",
  tokenIdentifier: "https://auth.school.test|events-regression-admin",
};

describe("school events registered functions", () => {

  it("isolates overlapping event updates (>5 matches) and immediately blocks due superseded campaigns", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const events = api.functions.academic.events;
    const dispatch = internal.functions.academic.commsDispatch;
    const admin = t.withIdentity(adminIdentity);
    try {
      const ids = await t.run(async (ctx) => {
        const stamp = { createdAt: 1, updatedAt: 1 };
        const schoolId = await ctx.db.insert("schools", {
          ...stamp, name: "Events School", slug: "events-revision", status: "active", timezone: "Africa/Lagos",
        });
        const adminId = await ctx.db.insert("users", {
          ...stamp, schoolId, authId: adminIdentity.subject,
          authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Events Admin", email: "admin@events.test", role: "admin",
        });
        const audit = { ...stamp, schoolId, createdBy: adminId, updatedBy: adminId };
        const familyId = await ctx.db.insert("families", { ...audit, name: "Events Family" });
        const parentUserId = await ctx.db.insert("users", {
          ...stamp, schoolId, authId: "events-parent-rev", name: "Parent", email: "parent@events.test", role: "parent",
        });
        await ctx.db.insert("familyMembers", { ...audit, familyId, parentUserId, isPrimaryContact: true });
        const classId = await ctx.db.insert("classes", { ...stamp, schoolId, name: "JSS 1", level: "Junior" });
        const userId = await ctx.db.insert("users", {
          ...stamp, schoolId, authId: "events-student-rev", name: "Student", email: "student@events.test", role: "student",
        });
        await ctx.db.insert("students", {
          ...stamp, schoolId, userId, familyId, classId, admissionNumber: "STU-REV-1", enrollmentStatus: "active",
        });
        return { schoolId, adminId, parentUserId };
      });

      const now = Date.now();
      const startDate = now + 3_600_000;
      const draft = {
        title: "Sports Day", description: "Field", location: "Pitch",
        startDate, endDate: startDate + 3_600_000, isAllDay: false,
      };
      const eventId = await admin.mutation(events.createEvent, draft);

      // Seed 7 due campaigns for this event at revision 1 (plus one legacy row with undefined sourceRevision).
      const oldCampaignIds: Id<"commsCampaigns">[] = [];
      await t.run(async (ctx) => {
        for (let i = 0; i < 7; i++) {
          const cid = await ctx.db.insert("commsCampaigns", {
            schoolId: ids.schoolId, audienceKind: "parents", triggerKind: "calendar_event",
            sourceType: "schoolEvents", sourceId: String(eventId),
            ...(i === 0 ? {} : { sourceRevision: 1 }),
            status: "scheduled", scheduledFor: now, fromDisplayName: "Events School",
            subject: "Events School: New event on the school calendar", templateKey: "calendar_event",
            templateDataJson: JSON.stringify({ schoolName: "Events School", eventDateTime: "Tomorrow", eventStartsAt: startDate }),
            totalRecipients: 1, sentCount: 0, failedCount: 0, pausedCount: 0, skippedNoEmailCount: 0,
            createdBy: ids.adminId, createdAt: now, updatedAt: now,
          });
          await ctx.db.insert("commsDeliveries", {
            campaignId: cid, schoolId: ids.schoolId, audienceKind: "parents",
            recipientUserId: ids.parentUserId, recipientEmail: "parent@events.test", recipientName: "Parent",
            dedupeKey: `${cid}:parent@events.test`, state: "pending", attemptCount: 0,
            nextAttemptAt: now, createdAt: now, updatedAt: now,
          });
          oldCampaignIds.push(cid);
        }
      });

      // Update A: keeps startDate unchanged and creates replacement A; cancels first 5 in-tx, leaves 2 for continuation.
      await admin.mutation(events.updateEvent, {
        ...draft, eventId,
        parentNotification: { enabled: true, scheduledFor: now + 120_000 },
      });

      // S16: Before Update A's continuation runs, a due leftover campaign (6th/7th) cannot claim even with unchanged startDate.
      const uncancelledOld = await t.run(async (ctx) => {
        const docs = await Promise.all(oldCampaignIds.map((id) => ctx.db.get(id)));
        return docs.filter((doc) => doc && doc.status !== "cancelled");
      });
      expect(uncancelledOld.length).toBeGreaterThanOrEqual(1);
      const dueSixth = uncancelledOld[0]!;
      expect(await t.mutation(dispatch.claimCommsBatch, { campaignId: dueSixth._id })).toBeNull();
      expect(await t.run((ctx) => ctx.db.get(dueSixth._id))).toMatchObject({
        status: "cancelled", cancelReason: "Calendar event notification was superseded",
      });

      // S14 (overlapping updates with replacement): Update B runs BEFORE Update A's delayed continuation drains.
      await admin.mutation(events.updateEvent, {
        ...draft, eventId,
        parentNotification: { enabled: true, scheduledFor: now + 240_000 },
      });

      // Drain all immediate background cancellation continuations without reaching future notification schedules.
      for (let i = 0; i < 4; i++) {
        vi.advanceTimersByTime(10);
        await t.finishInProgressScheduledFunctions();
      }

      const afterOverlap = await t.run(async (ctx) =>
        (await ctx.db.query("commsCampaigns").collect()).filter((c) => c.sourceId === String(eventId)),
      );
      const scheduledAfterOverlap = afterOverlap.filter((c) => c.status === "scheduled");
      expect(scheduledAfterOverlap).toHaveLength(1);
      expect(scheduledAfterOverlap[0]).toMatchObject({ scheduledFor: now + 240_000, sourceRevision: 3 });
      for (const oldId of oldCampaignIds) {
        expect(afterOverlap.find((c) => c._id === oldId)?.status).toBe("cancelled");
      }

      // Superseded campaign with unchanged startDate also cannot be retried.
      await t.run((ctx) => ctx.db.patch(dueSixth._id, { status: "completed_with_errors", failedCount: 1 }));
      await expect(
        admin.mutation(api.functions.academic.comms.retryFailedCommsDeliveries, {
          schoolId: ids.schoolId, campaignId: dueSixth._id,
        }),
      ).rejects.toThrow("latest notification");

      // S14 (overlapping drain started WITHOUT a replacement): 7 campaigns at rev 3 -> Update C changes startDate
      // without parentNotification -> Update D schedules a fresh notification before Update C's continuation runs.
      const event2Id = await admin.mutation(events.createEvent, draft);
      await t.run(async (ctx) => {
        for (let i = 0; i < 7; i++) {
          await ctx.db.insert("commsCampaigns", {
            schoolId: ids.schoolId, audienceKind: "parents", triggerKind: "calendar_event",
            sourceType: "schoolEvents", sourceId: String(event2Id), sourceRevision: 1,
            status: "scheduled", scheduledFor: now + 60_000, fromDisplayName: "Events School",
            subject: "Events School: New event on the school calendar", templateKey: "calendar_event",
            templateDataJson: JSON.stringify({ schoolName: "Events School", eventDateTime: "Tomorrow", eventStartsAt: startDate }),
            totalRecipients: 0, sentCount: 0, failedCount: 0, pausedCount: 0, skippedNoEmailCount: 0,
            createdBy: ids.adminId, createdAt: now, updatedAt: now,
          });
        }
      });
      await admin.mutation(events.updateEvent, {
        ...draft, eventId: event2Id, startDate: startDate + 1_800_000,
      });
      await admin.mutation(events.updateEvent, {
        ...draft, eventId: event2Id, startDate: startDate + 1_800_000,
        parentNotification: { enabled: true, scheduledFor: now + 300_000 },
      });
      for (let i = 0; i < 4; i++) {
        vi.advanceTimersByTime(10);
        await t.finishInProgressScheduledFunctions();
      }
      const event2Campaigns = await t.run(async (ctx) =>
        (await ctx.db.query("commsCampaigns").collect()).filter((c) => c.sourceId === String(event2Id)),
      );
      expect(event2Campaigns.filter((c) => c.status === "scheduled")).toMatchObject([
        { scheduledFor: now + 300_000, sourceRevision: 3 },
      ]);
      expect(event2Campaigns.filter((c) => c.status === "cancelled")).toHaveLength(7);
    } finally {
      vi.useRealTimers();
    }
  });
});
