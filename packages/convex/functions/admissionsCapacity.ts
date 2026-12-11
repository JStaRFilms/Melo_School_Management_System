import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { formatClassDisplayName } from "@school/shared/name-format";
import { admissionsOpsScope, capacityScope, waitlistStatus } from "../schema/v2AdmissionsOps";
import { getActiveSession } from "./academic/sessionScope";
import { activeTermId, assertSeatContext, effectiveCapacity, findActiveApplicationWaitlist, findCapacity, seatUsage, waitlistForStatus } from "./admissions/capacityPolicy";
import { checkedInteger, finishOperation, requireAdmissionsOpsModule, requiredText, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import type { PermissionCapability } from "./academic/rbac";

const requireCapacityAccess = (ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, scope, ["admissions", "admissionsCapacity"], ...capabilities);

const seatScope = { ...capacityScope, termId: v.optional(v.id("academicTerms")) };
const capacityInput = { ...seatScope, seatLimit: v.number(), expectedTuitionMinor: v.optional(v.number()) };
const waitlistTarget = { ...admissionsOpsScope, waitlistEntryId: v.id("admissionsWaitlist") };
const waitlistLinkInput = { ...waitlistTarget, applicationId: v.id("admissionsApplications") };
const requestKey = { idempotencyKey: v.string() };

function forecast(seatLimit: number, tuition?: number) {
  checkedInteger(seatLimit, "Seat limit");
  return tuition === undefined ? null : checkedInteger(seatLimit * checkedInteger(tuition, "Expected tuition"), "Revenue forecast");
}

export const previewSetClassSeatCapacity = query({
  args: capacityInput,
  handler: async (ctx, args) => {
    await requireCapacityAccess(ctx, args, "enrollment.intakes.manage");
    await assertSeatContext(ctx, args);
    const termRevenueForecastMinor = forecast(args.seatLimit, args.expectedTuitionMinor);
    const [existing, usage] = await Promise.all([findCapacity(ctx, args), seatUsage(ctx, args)]);
    return { previousSeatLimit: existing?.seatLimit ?? null, seatLimit: args.seatLimit, termRevenueForecastMinor,
      activeEnrolled: usage.activeEnrolled, reservedSeats: usage.reservedSeats,
      seatsOverLimit: Math.max(0, usage.activeEnrolled + usage.reservedSeats - args.seatLimit) };
  },
});

export const setClassSeatCapacity = mutation({
  args: { ...capacityInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requireCapacityAccess(ctx, args, "enrollment.intakes.manage");
    forecast(args.seatLimit, args.expectedTuitionMinor);
    const op = await startOperation(ctx, actor, "classSeatCapacities", "capacity.set", args);
    if (op.resultId) return { capacityId: op.resultId, replayed: true };
    await assertSeatContext(ctx, args);
    const { schoolId, branchId, academicSessionId, classId, termId, seatLimit, expectedTuitionMinor } = args;
    const prior = await findCapacity(ctx, args);
    const fields = { seatLimit, expectedTuitionMinor, updatedByPersonId: actor.personId, updatedByUserId: actor.userId, updatedAt: Date.now() };
    let capacityId: Id<"classSeatCapacities">;
    if (prior) {
      capacityId = prior._id;
      await ctx.db.patch(capacityId, fields);
    } else capacityId = await ctx.db.insert("classSeatCapacities", { schoolId, branchId, academicSessionId, classId, termId, ...fields });
    await finishOperation(ctx, actor, op, "classSeatCapacities", capacityId, "enrollment", "capacity.set",
      `Class seat limit changed from ${prior?.seatLimit ?? "not set"} to ${seatLimit}.`);
    return { capacityId, replayed: false };
  },
});

const capacityReadCapabilities = ["enrollment.applications.list", "enrollment.intakes.manage"] as const;

export const getCapacityWorkspaceContext = query({
  args: admissionsOpsScope,
  handler: async (ctx, args) => {
    await requireCapacityAccess(ctx, args, ...capacityReadCapabilities);
    const session = await getActiveSession(ctx, args.schoolId);
    if (!session) return null;
    const termId = await activeTermId(ctx, args.schoolId, session._id);
    const [term, classes] = await Promise.all([
      termId ? ctx.db.get(termId) : null,
      ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", args.schoolId)).take(501),
    ]);
    if (classes.length > 500) throw new ConvexError("There are too many classes to show a complete list.");
    return {
      session: { id: session._id, name: session.name },
      term: term ? { id: term._id, name: term.name } : null,
      classes: classes.filter(row => !row.isArchived).map(row => ({ id: row._id, name: formatClassDisplayName(row) }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    };
  },
});

export const getClassCapacityOverview = query({
  args: seatScope,
  handler: async (ctx, args) => {
    await requireCapacityAccess(ctx, args, ...capacityReadCapabilities);
    await assertSeatContext(ctx, args);
    const termId = args.termId ?? await activeTermId(ctx, args.schoolId, args.academicSessionId);
    const [capacity, usage] = await Promise.all([effectiveCapacity(ctx, { ...args, termId }), seatUsage(ctx, args, true)]);
    const occupied = usage.activeEnrolled + usage.reservedSeats;
    return { ...usage, capacityId: capacity?._id ?? null, capacityTermId: capacity?.termId ?? null,
      seatLimit: capacity?.seatLimit ?? null, expectedTuitionMinor: capacity?.expectedTuitionMinor ?? null,
      remainingSeats: capacity ? Math.max(0, capacity.seatLimit - occupied) : null,
      seatsOverLimit: capacity ? Math.max(0, occupied - capacity.seatLimit) : null,
      termRevenueForecastMinor: capacity ? forecast(capacity.seatLimit, capacity.expectedTuitionMinor) : null };
  },
});

export const listWaitlistEntries = query({
  args: { ...capacityScope, status: waitlistStatus, paginationOpts: paginationOptsValidator, selectedEntryId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireCapacityAccess(ctx, args, "enrollment.applications.view_sensitive");
    await assertSeatContext(ctx, args);
    if (args.paginationOpts.numItems > 100) throw new ConvexError("Choose a smaller waitlist page.");
    const canOpenApplication = actor.effective.includes("enrollment.applications.view_basic");
    const projection = async (entry: Doc<"admissionsWaitlist">) => {
      const application = canOpenApplication && entry.applicationId ? await ctx.db.get(entry.applicationId) : null;
      const linked = application?.schoolId === args.schoolId && application.state !== "draft" ? application : null;
      const snapshot = linked?.latestSnapshotId ? await ctx.db.get(linked.latestSnapshotId) : null;
      return {
        id: entry._id, addedAt: entry._creationTime, applicantName: entry.applicantName, status: entry.status,
        linkedApplication: linked && snapshot?.schoolId === args.schoolId && snapshot.applicationId === linked._id
          ? { publicId: linked.publicId, state: linked.state, hasSubmission: true }
          : null,
      };
    };
    const selectedId = args.selectedEntryId ? ctx.db.normalizeId("admissionsWaitlist", args.selectedEntryId) : null;
    const result = await waitlistForStatus(ctx, args, args.status).paginate(args.paginationOpts);
    const selected = selectedId ? result.page.find(entry => entry._id === selectedId) ?? await ctx.db.get(selectedId) : null;
    const page = await Promise.all(result.page.map(projection));
    return { ...result, page, selectedEntry: selected?.schoolId === args.schoolId && selected.classId === args.classId &&
      selected.academicSessionId === args.academicSessionId && selected.status === args.status
      ? page.find(entry => entry.id === selectedId) ?? await projection(selected) : null };
  },
});

async function assertSubmittedWaitlistApplication(ctx: ReadCtx, { schoolId, classId, applicationId }: {
  schoolId: Id<"schools">;
  classId: Id<"classes">;
  applicationId: Id<"admissionsApplications">;
}) {
  const application = await ctx.db.get("admissionsApplications", applicationId);
  if (!application || application.schoolId !== schoolId) throw new ConvexError("Application not found in this school.");
  if (application.state === "draft" || !application.latestSnapshotId)
    throw new ConvexError("The application must be submitted before it can be linked to the waitlist.");
  const [snapshot, intake] = await Promise.all([
    ctx.db.get("admissionsSubmissionSnapshots", application.latestSnapshotId),
    ctx.db.get("admissionsIntakes", application.intakeId),
  ]);
  if (!snapshot || snapshot.schoolId !== schoolId || snapshot.applicationId !== applicationId)
    throw new ConvexError("The application's submission could not be verified.");
  if (!intake || intake.schoolId !== schoolId) throw new ConvexError("The application's intake could not be verified.");
  if (intake.targetClassId && intake.targetClassId !== classId)
    throw new ConvexError("The waitlist class does not match the class set for this intake.");
}

export const addWaitlistEntry = mutation({
  args: { ...capacityScope, ...requestKey, applicantName: v.string(), guardianContact: v.string(),
    applicationId: v.optional(v.id("admissionsApplications")), priority: v.number(), notes: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireCapacityAccess(ctx, args, "enrollment.decisions.record");
    const { idempotencyKey: _key, ...fields } = args;
    const applicantName = requiredText(args.applicantName, "Applicant name", 160);
    const guardianContact = requiredText(args.guardianContact, "Guardian contact", 240);
    const priority = checkedInteger(args.priority, "Priority");
    const notes = args.notes === undefined ? undefined : requiredText(args.notes, "Notes", 500);
    const op = await startOperation(ctx, actor, "admissionsWaitlist", "waitlist.add", args);
    if (op.resultId) return { waitlistEntryId: op.resultId, replayed: true };
    await assertSeatContext(ctx, args);
    if (args.applicationId) {
      const { schoolId, applicationId, academicSessionId } = args;
      await assertSubmittedWaitlistApplication(ctx, { ...args, applicationId });
      const enrolled = await ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", applicationId)).first();
      const existing = await ctx.db.query("admissionsWaitlist").withIndex("by_school_application_session", (q) =>
        q.eq("schoolId", schoolId).eq("applicationId", applicationId).eq("academicSessionId", academicSessionId)).first();
      if (enrolled || existing || await findActiveApplicationWaitlist(ctx, { schoolId, applicationId }))
        throw new ConvexError("This application is already linked to an enrollment or waitlist entry.");
    }
    const waitlistEntryId = await ctx.db.insert("admissionsWaitlist", { ...fields, applicantName, guardianContact, priority, notes, status: "waiting" });
    await finishOperation(ctx, actor, op, "admissionsWaitlist", waitlistEntryId, "enrollment", "waitlist.add", "Added a waitlist entry.");
    return { waitlistEntryId, replayed: false };
  },
});

async function getEntry(ctx: ReadCtx, args: { schoolId: Id<"schools">; waitlistEntryId: Id<"admissionsWaitlist"> }) {
  const entry = await ctx.db.get(args.waitlistEntryId);
  if (!entry || entry.schoolId !== args.schoolId) throw new ConvexError("Waitlist entry not found in this school.");
  return entry;
}

async function assertWaitlistLink(ctx: ReadCtx, entry: Doc<"admissionsWaitlist">, applicationId: Id<"admissionsApplications">) {
  if (entry.applicationId) throw new ConvexError("This waitlist entry is already linked to an application.");
  if (entry.status !== "waiting" && entry.status !== "offered")
    throw new ConvexError("Only waiting applicants or applicants with an open offer can be linked.");
  const { schoolId, classId } = entry;
  await assertSubmittedWaitlistApplication(ctx, { schoolId, classId, applicationId });
  const enrolled = await ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", applicationId)).first();
  if (enrolled) throw new ConvexError("This application has already been used to enroll a student.");
  if (await findActiveApplicationWaitlist(ctx, { schoolId, applicationId }))
    throw new ConvexError("This application is already linked to an active waitlist entry.");
}

export const previewLinkWaitlistApplication = query({
  args: waitlistLinkInput,
  returns: v.object({ waitlistEntryId: v.id("admissionsWaitlist"), applicationId: v.id("admissionsApplications") }),
  handler: async (ctx, args) => {
    await requireCapacityAccess(ctx, args, "enrollment.decisions.record");
    const entry = await getEntry(ctx, args);
    await assertWaitlistLink(ctx, entry, args.applicationId);
    return { waitlistEntryId: entry._id, applicationId: args.applicationId };
  },
});

export const linkWaitlistApplication = mutation({
  args: { ...waitlistLinkInput, ...requestKey },
  returns: v.object({ waitlistEntryId: v.id("admissionsWaitlist"), replayed: v.boolean() }),
  handler: async (ctx, args) => {
    const actor = await requireCapacityAccess(ctx, args, "enrollment.decisions.record");
    const entry = await getEntry(ctx, args);
    const op = await startOperation(ctx, actor, "admissionsWaitlist", "waitlist.link_application", args);
    if (op.resultId) {
      if (op.resultId !== entry._id || entry.applicationId !== args.applicationId)
        throw new ConvexError("This waitlist entry no longer matches the original link.");
      return { waitlistEntryId: entry._id, replayed: true };
    }
    await assertWaitlistLink(ctx, entry, args.applicationId);
    await ctx.db.patch("admissionsWaitlist", entry._id, { applicationId: args.applicationId });
    await finishOperation(ctx, actor, op, "admissionsWaitlist", entry._id, "enrollment", "waitlist.link_application", "Linked a submitted application to the waitlist entry.");
    return { waitlistEntryId: entry._id, replayed: false };
  },
});

async function offerImpact(ctx: ReadCtx, args: { schoolId: Id<"schools">; waitlistEntryId: Id<"admissionsWaitlist"> }) {
  const entry = await getEntry(ctx, args);
  await assertSeatContext(ctx, entry);
  const session = await getActiveSession(ctx, entry.schoolId);
  const isActiveSession = session?._id === entry.academicSessionId;
  const scope = { ...entry, termId: isActiveSession ? await activeTermId(ctx, entry.schoolId, entry.academicSessionId) : undefined };
  const [capacity, { activeEnrolled, reservedSeats }] = await Promise.all([effectiveCapacity(ctx, scope), seatUsage(ctx, scope)]);
  const occupiedAfter = activeEnrolled + reservedSeats + (entry.status === "waiting" ? 1 : 0);
  return { entry, capacity, impact: { status: entry.status, isActiveSession, activeEnrolled, reservedSeats, occupiedAfter,
    seatLimit: capacity?.seatLimit ?? null,
    overrideRequired: entry.status === "waiting" && capacity !== null && occupiedAfter > capacity.seatLimit } };
}

export const previewWaitlistOfferPromotion = query({
  // Each review uses a new subscription so returning from the application cannot reuse a cached preview.
  args: { ...waitlistTarget, reviewRequestId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireCapacityAccess(ctx, args, "enrollment.decisions.record");
    const { impact } = await offerImpact(ctx, args);
    return { ...impact, canOverride: actor.effective.includes("enrollment.capacity.override") };
  },
});

export const promoteWaitlistOffer = mutation({
  args: { ...waitlistTarget, ...requestKey, overrideReason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireCapacityAccess(ctx, args, "enrollment.decisions.record");
    const overrideReason = args.overrideReason === undefined ? undefined : requiredText(args.overrideReason, "Override reason", 500);
    if (overrideReason && !actor.effective.includes("enrollment.capacity.override"))
      throw new ConvexError("You don’t have permission to override class capacity.");
    const op = await startOperation(ctx, actor, "admissionsWaitlist", "waitlist.offer", args);
    if (op.resultId) return { waitlistEntryId: op.resultId, replayed: true };
    const { entry, capacity, impact } = await offerImpact(ctx, args);
    if (entry.status !== "waiting" || !impact.isActiveSession)
      throw new ConvexError("Only waiting applicants in the active session can be offered a seat.");
    if (impact.overrideRequired && !overrideReason) throw new ConvexError("This class is full. An authorized override and reason are required.");
    if (!impact.overrideRequired && overrideReason) throw new ConvexError("This offer does not require an override.");
    await ctx.db.patch(entry._id, { status: "offered", offeredAt: Date.now(), offeredByUserId: actor.userId, offeredByPersonId: actor.personId,
      capacityOverride: impact.overrideRequired && capacity && overrideReason
        ? { capacityId: capacity._id, seatLimit: capacity.seatLimit, reason: overrideReason } : undefined });
    await finishOperation(ctx, actor, op, "admissionsWaitlist", entry._id, "enrollment", "waitlist.offer",
      overrideReason ? `Capacity override (${impact.occupiedAfter} seats against ${impact.seatLimit}): ${overrideReason}` : "Offered and reserved a seat.");
    return { waitlistEntryId: entry._id, replayed: false };
  },
});

export const closeWaitlistEntry = mutation({
  args: { ...waitlistTarget, ...requestKey, status: v.union(v.literal("declined"), v.literal("expired")) },
  handler: async (ctx, args) => {
    const actor = await requireCapacityAccess(ctx, args, "enrollment.decisions.record");
    const op = await startOperation(ctx, actor, "admissionsWaitlist", "waitlist.close", args);
    if (op.resultId) return { waitlistEntryId: op.resultId, replayed: true };
    const entry = await getEntry(ctx, args);
    if (entry.status !== "waiting" && entry.status !== "offered") throw new ConvexError("This waitlist entry is already closed.");
    await ctx.db.patch(entry._id, { status: args.status });
    await finishOperation(ctx, actor, op, "admissionsWaitlist", entry._id, "enrollment", "waitlist.close", `Waitlist entry closed as ${args.status}.`);
    return { waitlistEntryId: entry._id, replayed: false };
  },
});
