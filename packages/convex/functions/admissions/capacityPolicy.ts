import { ConvexError } from "convex/values";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import type { Doc, Id } from "../../_generated/dataModel";
import { getActiveSession } from "../academic/sessionScope";
import { countActiveEnrollment, type ReadCtx } from "../admissionsOpsSupport";
import { requireSchoolModule } from "../foundation/moduleAccess";

export type SeatScope = Pick<Doc<"classSeatCapacities">, "schoolId" | "academicSessionId" | "classId" | "termId">;

export async function assertSeatContext(ctx: ReadCtx, scope: SeatScope) {
  const [classRow, session, term] = await Promise.all([
    ctx.db.get(scope.classId), ctx.db.get(scope.academicSessionId), scope.termId ? ctx.db.get(scope.termId) : null,
  ]);
  if (!classRow || classRow.schoolId !== scope.schoolId || classRow.isArchived ||
      !session || session.schoolId !== scope.schoolId || session.isArchived ||
      (scope.termId && (!term || term.schoolId !== scope.schoolId || term.sessionId !== session._id || term.isArchived))) {
    throw new ConvexError("Select a class, session and term from this school.");
  }
}

export function findCapacity(ctx: ReadCtx, scope: SeatScope) {
  return ctx.db.query("classSeatCapacities").withIndex("by_school_session_class_term", (q) =>
    q.eq("schoolId", scope.schoolId).eq("academicSessionId", scope.academicSessionId)
      .eq("classId", scope.classId).eq("termId", scope.termId)).unique();
}

export async function effectiveCapacity(ctx: ReadCtx, scope: SeatScope) {
  return await findCapacity(ctx, scope) ?? (scope.termId ? await findCapacity(ctx, { ...scope, termId: undefined }) : null);
}

export async function activeTermId(ctx: ReadCtx, schoolId: Id<"schools">, academicSessionId: Id<"academicSessions">) {
  const active = await ctx.db.query("academicTerms").withIndex("by_school_active", (q) =>
    q.eq("schoolId", schoolId).eq("isActive", true)).take(2);
  if (active.length > 1) throw new ConvexError("Resolve the school's active term before continuing.");
  return active[0]?.sessionId === academicSessionId && !active[0].isArchived ? active[0]._id : undefined;
}

export function waitlistForStatus(ctx: ReadCtx, scope: SeatScope, status: Doc<"admissionsWaitlist">["status"]) {
  return ctx.db.query("admissionsWaitlist").withIndex("by_school_session_class_status_priority", (q) =>
    q.eq("schoolId", scope.schoolId).eq("academicSessionId", scope.academicSessionId).eq("classId", scope.classId).eq("status", status));
}

export async function findActiveApplicationWaitlist(ctx: ReadCtx, scope: {
  schoolId: Id<"schools">;
  applicationId: Id<"admissionsApplications">;
  academicSessionId?: Id<"academicSessions">;
}) {
  const { schoolId, applicationId, academicSessionId } = scope;
  const rows = await ctx.db.query("admissionsWaitlist").withIndex("by_school_application_session", (q) => {
    const application = q.eq("schoolId", schoolId).eq("applicationId", applicationId);
    return academicSessionId === undefined ? application : application.eq("academicSessionId", academicSessionId);
  }).take(101);
  if (rows.length > 100) throw new ConvexError("This application's waitlist history needs review before continuing.");
  const active = rows.filter((entry) => entry.status === "waiting" || entry.status === "offered");
  if (academicSessionId !== undefined && active.length > 1)
    throw new ConvexError("This application has multiple active waitlist entries for this session.");
  return active[0] ?? null;
}

const maxWaitlist = 2_000;

async function offeredSeats(ctx: ReadCtx, scope: SeatScope) {
  const offered = await waitlistForStatus(ctx, scope, "offered").take(maxWaitlist + 1);
  if (offered.length > maxWaitlist) throw new ConvexError("The class waitlist needs review before continuing.");
  return offered;
}

export async function seatUsage(ctx: ReadCtx, scope: SeatScope, includeWaiting = false) {
  const [activeEnrolled, offered, waiting] = await Promise.all([
    countActiveEnrollment(ctx, scope.schoolId, scope.classId),
    offeredSeats(ctx, scope),
    includeWaiting ? waitlistForStatus(ctx, scope, "waiting").take(maxWaitlist + 1) : [],
  ]);
  if (waiting.length > maxWaitlist)
    throw new ConvexError("The class waitlist needs review before continuing.");
  return { activeEnrolled, reservedSeats: offered.length, waitlistCount: waiting.length };
}

/** Runs in the same mutation as canonical student creation and offer consumption. */
export async function checkEnrollmentCapacity(ctx: ReadCtx, args: {
  schoolId: Id<"schools">;
  classId: Id<"classes">;
  sourceApplicationId?: Id<"admissionsApplications">;
  waitlistEntryId?: Id<"admissionsWaitlist">;
}) {
  const school = await ctx.db.get("schools", args.schoolId);
  const features = resolveSchoolModuleFeatures(school?.features);
  if (!features.admissions || !features.admissionsCapacity) {
    if (args.waitlistEntryId) {
      await requireSchoolModule(ctx, args.schoolId, "admissions", "admissionsCapacity");
    }
    return null;
  }
  const session = await getActiveSession(ctx, args.schoolId);
  if (!session) {
    if (args.waitlistEntryId || await ctx.db.query("classSeatCapacities").withIndex("by_school", (q) => q.eq("schoolId", args.schoolId)).first())
      throw new ConvexError("Set an active academic session before enrolling a student.");
    return null;
  }
  const scope = { schoolId: args.schoolId, classId: args.classId, academicSessionId: session._id };
  const entry = args.waitlistEntryId ? await ctx.db.get(args.waitlistEntryId)
    : args.sourceApplicationId ? await findActiveApplicationWaitlist(ctx, { ...scope, applicationId: args.sourceApplicationId }) : null;
  if ((args.waitlistEntryId && !entry) || (entry && (
    entry.schoolId !== args.schoolId || entry.classId !== args.classId || entry.academicSessionId !== session._id ||
    entry.applicationId !== args.sourceApplicationId || entry.status !== "offered"
  ))) throw new ConvexError("An open offer for this applicant and class is required.");

  const hasCapacity = await ctx.db.query("classSeatCapacities").withIndex("by_school_session_class_term", (q) =>
    q.eq("schoolId", scope.schoolId).eq("academicSessionId", scope.academicSessionId).eq("classId", scope.classId)).first();
  if (!hasCapacity) return entry;
  const capacity = await effectiveCapacity(ctx, { ...scope, termId: await activeTermId(ctx, args.schoolId, session._id) });
  if (!capacity) return entry;
  const [activeEnrolled, offered] = await Promise.all([
    countActiveEnrollment(ctx, scope.schoolId, scope.classId),
    offeredSeats(ctx, scope),
  ]);
  const matchesOverride = (entry: Doc<"admissionsWaitlist">) =>
    entry.capacityOverride?.capacityId === capacity._id && entry.capacityOverride.seatLimit === capacity.seatLimit;
  const seatsAfter = activeEnrolled + (entry ? 0 : offered.length) + 1;
  if (entry && matchesOverride(entry)) {
    // An overflow offer must leave room for every standard offer already made.
    const standardReservations = offered.filter((entry) => !matchesOverride(entry)).length;
    if (standardReservations > 0 && seatsAfter + standardReservations > capacity.seatLimit)
      throw new ConvexError("Enroll applicants with reserved seats before using this capacity override.");
  } else if (seatsAfter > capacity.seatLimit) {
    throw new ConvexError("This class is full. Review the waitlist and authorize a capacity override before enrolling.");
  }
  return entry;
}
