import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { gateCaptureMethod, gateDirection, gateEntryStatus } from "../schema/v2Gate";
import { DEFAULT_SCHOOL_TIMEZONE } from "./academic/emailSender";
import { activeGateClearancePolicy, gateEntryStatusForStudent } from "./feeClearanceEvaluation";
import { auditGateOperation, gateLeaseExpiry, getGateStudent, leaseDurationMs, requireGateAccess } from "./gateAccess";

const eventInput = v.object({
  studentId: v.id("students"),
  direction: gateDirection,
  clientEventId: v.string(),
  capturedAt: v.number(),
  captureMethod: gateCaptureMethod,
  note: v.optional(v.string()),
});
const offlineEvent = eventInput.extend({ observedEntryStatus: v.optional(gateEntryStatus) });
const batchArgs = {
  schoolId: v.id("schools"),
  deviceId: v.string(),
  events: v.array(offlineEvent),
};
const conflict = v.union(
  v.literal("invalid_event"), v.literal("student_unavailable"), v.literal("event_id_in_use"),
);
const eventRef = { clientEventId: v.string(), studentId: v.id("students") };
const rejected = v.object({ ...eventRef, status: v.literal("conflict"), code: conflict });
const duplicate = v.object({ ...eventRef, status: v.literal("duplicate") });
const posted = v.object({ ...eventRef, status: v.literal("recorded"), eventId: v.id("gateEvents") });
const eventResult = v.union(posted, duplicate, rejected);
type GateEventInput = Infer<typeof offlineEvent>;
type Access = Awaited<ReturnType<typeof requireGateAccess>>;
type DeviceScope = Access & { deviceId?: string };

function validateDeviceId(deviceId: string) {
  if (!deviceId.trim() || deviceId.length > 128) throw new ConvexError("Enter a valid Gate device ID.");
}

function sameEvent(event: GateEventInput, previous: GateEventInput & { clientCapturedAt?: number }) {
  return previous.studentId === event.studentId && previous.direction === event.direction &&
    (previous.clientCapturedAt ?? previous.capturedAt) === event.capturedAt && previous.captureMethod === event.captureMethod &&
    previous.note === event.note;
}

async function planEvent(
  ctx: QueryCtx | MutationCtx,
  scope: DeviceScope,
  event: GateEventInput,
  asOf: number,
  offline: boolean,
) {
  const ref = { clientEventId: event.clientEventId, studentId: event.studentId };
  if (!event.clientEventId.trim() || event.clientEventId.length > 128 || (event.note?.length ?? 0) > 500 ||
      !Number.isSafeInteger(event.capturedAt) || event.capturedAt <= 0) {
    return { ...ref, status: "conflict", code: "invalid_event" } as const;
  }
  const previous = await ctx.db.query("gateEvents")
    .withIndex("by_school_and_client_event_id", q =>
      q.eq("schoolId", scope.schoolId).eq("clientEventId", event.clientEventId)).unique();
  if (previous) {
    return previous.actorMembershipId === scope.membershipId && previous.deviceId === scope.deviceId && sameEvent(event, previous)
      ? { ...ref, status: "duplicate" } as const
      : { ...ref, status: "conflict", code: "event_id_in_use" } as const;
  }
  if (offline && (event.capturedAt < asOf - leaseDurationMs || event.capturedAt > asOf + 60_000)) {
    return { ...ref, status: "conflict", code: "invalid_event" } as const;
  }
  const student = await ctx.db.get(event.studentId);
  if (!student || !await getGateStudent(ctx, scope.schoolId, student)) {
    return { ...ref, status: "conflict", code: "student_unavailable" } as const;
  }
  return { ...ref, status: "ready", student } as const;
}

async function addParentNotices(
  ctx: MutationCtx,
  student: Doc<"students">,
  gateEventId: Id<"gateEvents">,
  event: GateEventInput,
) {
  const family = student.familyId && await ctx.db.get(student.familyId);
  if (!family || family.schoolId !== student.schoolId) return;
  const members = await ctx.db.query("familyMembers")
    .withIndex("by_family", q => q.eq("familyId", family._id)).take(51);
  if (members.length > 50) throw new ConvexError("This student's family links need review.");
  const linkedParents = new Set(members.filter(member => member.schoolId === student.schoolId)
    .map(member => member.parentUserId));
  for (const recipientUserId of linkedParents) {
    const parent = await ctx.db.get(recipientUserId);
    if (parent?.schoolId !== student.schoolId || parent.role !== "parent" || parent.isArchived) continue;
    await ctx.db.insert("gateParentNotices", {
      schoolId: student.schoolId,
      studentId: student._id,
      recipientUserId,
      gateEventId,
      direction: event.direction,
      capturedAt: event.capturedAt,
    });
  }
}

async function postEvent(
  ctx: MutationCtx,
  scope: DeviceScope,
  event: GateEventInput,
  recordedAt: number,
  dateFormatter: Intl.DateTimeFormat,
  policy: Doc<"feeClearancePolicies"> | null,
  offlineLease: Doc<"gateRosterLeases"> | null | undefined,
): Promise<Infer<typeof eventResult>> {
  const offline = offlineLease !== undefined;
  const plan = await planEvent(ctx, scope, event, recordedAt, offline);
  if (plan.status !== "ready") return plan;
  const { studentId, clientEventId, direction, captureMethod, note } = event;
  const capturedAt = offline ? event.capturedAt : recordedAt;
  const hasLeasedClearance = offlineLease && event.observedEntryStatus === "cleared" &&
    capturedAt >= offlineLease.issuedAt && capturedAt < gateLeaseExpiry(offlineLease, policy);
  // A queued observation can only carry clearance if it had a valid lease and
  // the current ledger still agrees. Attendance remains recordable after expiry.
  const entryStatusAtCapture = offlineLease === undefined || hasLeasedClearance
    ? await gateEntryStatusForStudent(ctx, plan.student, policy, recordedAt)
    : "hold";

  const eventId = await ctx.db.insert("gateEvents", {
    schoolId: scope.schoolId, branchId: scope.schoolId, studentId, direction, clientEventId,
    capturedAt, recordedAt, captureMethod, actorUserId: scope.actorUserId, actorMembershipId: scope.membershipId,
    clientCapturedAt: offline ? undefined : event.capturedAt,
    deviceId: scope.deviceId, entryStatusAtCapture, note,
  });
  const dateParts = new Map(dateFormatter.formatToParts(capturedAt).map(part => [part.type, part.value]));
  const dateKey = `${dateParts.get("year")}-${dateParts.get("month")}-${dateParts.get("day")}`;
  const daily = await ctx.db.query("attendanceDaily")
    .withIndex("by_school_and_student_and_date_key", q =>
      q.eq("schoolId", scope.schoolId).eq("studentId", studentId).eq("dateKey", dateKey)).unique();
  const timestamps = direction === "in"
    ? { firstArrivalAt: Math.min(daily?.firstArrivalAt ?? capturedAt, capturedAt) }
    : { lastDepartureAt: Math.max(daily?.lastDepartureAt ?? capturedAt, capturedAt) };
  if (daily) await ctx.db.patch(daily._id, timestamps);
  else await ctx.db.insert("attendanceDaily", { schoolId: scope.schoolId, studentId, dateKey, ...timestamps });

  await addParentNotices(ctx, plan.student, eventId, { ...event, capturedAt });
  await auditGateOperation(ctx, scope, {
    action: "gate.event_recorded", targetType: "student", targetId: studentId,
    correlationId: eventId, safeSummary: direction === "in" ? "Recorded a Gate arrival." : "Recorded a Gate departure.",
  });
  return { clientEventId, studentId, status: "recorded", eventId };
}

async function schoolDateFormatter(ctx: MutationCtx, schoolId: Id<"schools">) {
  const school = await ctx.db.get(schoolId);
  return new Intl.DateTimeFormat("en", {
    timeZone: school?.timezone || DEFAULT_SCHOOL_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
  });
}

function validateBatch(deviceId: string, events: GateEventInput[]) {
  validateDeviceId(deviceId);
  if (events.length < 1 || events.length > 25) throw new ConvexError("Sync 1 to 25 Gate events at a time.");
}

export const recordGateEvent = mutation({
  args: { schoolId: v.id("schools"), deviceId: v.optional(v.string()), ...eventInput.fields },
  returns: eventResult,
  handler: async (ctx, { schoolId, deviceId, ...event }) => {
    const access = await requireGateAccess(ctx, schoolId);
    if (deviceId !== undefined) validateDeviceId(deviceId);
    const dateFormatter = await schoolDateFormatter(ctx, schoolId);
    const policy = await activeGateClearancePolicy(ctx, schoolId);
    return postEvent(ctx, { ...access, deviceId }, event, Date.now(), dateFormatter, policy, undefined);
  },
});

export const syncOfflineGateEvents = mutation({
  args: batchArgs,
  returns: v.array(eventResult),
  handler: async (ctx, { schoolId, deviceId, events }) => {
    const access = await requireGateAccess(ctx, schoolId);
    validateBatch(deviceId, events);
    const dateFormatter = await schoolDateFormatter(ctx, schoolId);
    const identity = await ctx.auth.getUserIdentity();
    const lease = typeof identity?.sessionId === "string"
      ? await ctx.db.query("gateRosterLeases").withIndex("by_membership_and_session_and_device", q =>
        q.eq("membershipId", access.membershipId).eq("sessionId", String(identity.sessionId)).eq("deviceId", deviceId)).unique()
      : null;
    const recordedAt = Date.now();
    const policy = await activeGateClearancePolicy(ctx, schoolId);
    const results: Infer<typeof eventResult>[] = [];
    for (const event of events) results.push(await postEvent(ctx, { ...access, deviceId }, event, recordedAt, dateFormatter, policy, lease));
    return results;
  },
});

export const previewGateSyncBatch = query({
  args: { ...batchArgs, asOf: v.number() },
  returns: v.array(v.union(v.object({ ...eventRef, status: v.literal("ready") }), duplicate, rejected)),
  handler: async (ctx, { schoolId, deviceId, events, asOf }) => {
    const access = await requireGateAccess(ctx, schoolId);
    validateBatch(deviceId, events);
    if (!Number.isSafeInteger(asOf) || asOf <= 0) throw new ConvexError("Enter a valid preview time.");

    const planned = new Map<string, GateEventInput>();
    const results: Array<Infer<typeof duplicate> | Infer<typeof rejected> | { clientEventId: string; studentId: Id<"students">; status: "ready" }> = [];
    for (const event of events) {
      const plan = await planEvent(ctx, { ...access, deviceId }, event, asOf, true);
      if (plan.status !== "ready") {
        results.push(plan);
        continue;
      }
      const { clientEventId, studentId } = event;
      const previous = planned.get(clientEventId);
      if (!previous) {
        planned.set(clientEventId, event);
        results.push({ clientEventId, studentId, status: "ready" });
      } else if (sameEvent(event, previous)) {
        results.push({ clientEventId, studentId, status: "duplicate" });
      } else {
        results.push({ clientEventId, studentId, status: "conflict", code: "event_id_in_use" });
      }
    }
    return results;
  },
});
