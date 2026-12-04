import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { isUsableActiveMembership } from "./auth";

type Context = QueryCtx | MutationCtx;

export function assertStaffActive(user: Doc<"users">): void {
  if (user.employmentStatus === "departed")
    throw new ConvexError("Staff member has departed. Use reviewed rehire on the existing identity.");
}

export function effectiveStaffDay(value?: string, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10), result = value ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result)) ||
      new Date(result).toISOString().slice(0, 10) !== result)
    throw new ConvexError("Effective date must be a valid YYYY-MM-DD calendar day");
  if (result > today) throw new ConvexError("Future service dates are not supported");
  return result;
}

export async function staffCanonicalLink(ctx: Context, user: Doc<"users">) {
  const links = await ctx.db.query("branchMemberships").withIndex("by_legacy_user", q => q.eq("legacyUserId", user._id)).take(2);
  if (!user.personId && !links.length) {
    if (user.authTokenIdentifier) {
      const identities = await ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", user.authTokenIdentifier)).take(1);
      if (identities.length) throw new ConvexError("Staff canonical mapping requires reconciliation");
    }
    return null;
  }
  if (!user.personId) throw new ConvexError("Staff identity requires reconciliation");
  const personId = user.personId;
  const person = await ctx.db.get(personId);
  const memberships = await ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", personId).eq("schoolId", user.schoolId)).take(2);
  const membership = memberships[0];
  if (!person || links.length !== 1 || memberships.length !== 1 || !membership ||
      membership.legacyUserId !== user._id || links[0]._id !== membership._id ||
      (user.authTokenIdentifier && person.authTokenIdentifier && user.authTokenIdentifier !== person.authTokenIdentifier))
    throw new ConvexError("Staff identity or membership requires reconciliation");
  if (person.authTokenIdentifier) {
    const tokenIdentifier = person.authTokenIdentifier;
    const identities = await ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", tokenIdentifier)).take(2);
    if (identities.length !== 1) throw new ConvexError("Staff identity is ambiguous");
  }
  return { person, membership };
}

export async function currentStaffServiceContext(ctx: Context, schoolId: Id<"schools">, allowAmbiguous = false) {
  const sessions = (await ctx.db.query("academicSessions").withIndex("by_school_active", q => q.eq("schoolId", schoolId).eq("isActive", true)).take(2)).filter(s => !s.isArchived);
  const terms = (await ctx.db.query("academicTerms").withIndex("by_school_active", q => q.eq("schoolId", schoolId).eq("isActive", true)).take(2)).filter(t => !t.isArchived);
  if (!allowAmbiguous && (sessions.length > 1 || terms.length > 1)) throw new ConvexError("Academic context is ambiguous; review school setup");
  const session = sessions.length === 1 ? sessions[0] : undefined;
  const term = session && terms.length === 1 && terms[0].sessionId === session._id ? terms[0] : undefined;
  return { ...(session ? { sessionId: session._id, sessionName: session.name } : {}),
    ...(term ? { termId: term._id, termName: term.name } : {}) };
}

/** Service periods and immutable evidence commit with the school-local projection. */
export async function recordStaffServiceEvent(ctx: MutationCtx, user: Doc<"users">, args: {
  type: Doc<"staffServiceEvents">["type"]; reason: string; actorUserId?: Id<"users">;
  effectiveDay?: string; operationKey?: string; intentFingerprint?: string;
  review?: Pick<Doc<"staffServiceEvents">, "permissionState" | "permissionDecision" | "previousPermissions" | "proposedPermissions">;
  reviewedEventId?: Id<"staffServiceEvents">;
}) {
  if (user.role !== "teacher" && user.role !== "admin" && user.role !== "staff") throw new ConvexError("Staff role required");
  const now = Date.now(), before = user.employmentStatus ?? "active";
  const departure = args.type === "departed", opening = args.type === "joined" || args.type === "rehired";
  const effectiveDay = effectiveStaffDay(args.effectiveDay, now);
  if ((departure || opening) && user.serviceEffectiveDay && effectiveDay < user.serviceEffectiveDay)
    throw new ConvexError("Effective date precedes the latest service action");
  const link = await staffCanonicalLink(ctx, user);
  const facts = await currentStaffServiceContext(ctx, user.schoolId, args.type === "archive" || args.type === "restore");
  let periodId = user.currentServicePeriodId;
  if (periodId) {
    const period = await ctx.db.get(periodId);
    if (!period || period.schoolId !== user.schoolId || period.userId !== user._id || period.closedByEventId)
      throw new ConvexError("Service period is inconsistent; reviewed repair required");
  }
  if (opening) {
    if (periodId) throw new ConvexError("Staff member already has an open service period");
    periodId = await ctx.db.insert("staffServicePeriods", {
      schoolId: user.schoolId, userId: user._id, personId: user.personId, membershipId: link?.membership._id,
      roleAtStart: user.role, startDay: effectiveDay, startProvenance: "recorded", recordedAt: now, ...facts,
    });
  } else if (departure && !periodId) {
    periodId = await ctx.db.insert("staffServicePeriods", {
      schoolId: user.schoolId, userId: user._id, personId: user.personId, membershipId: link?.membership._id,
      startProvenance: "legacy_unknown", recordedAt: now, ...facts,
    });
  }
  const revision = (user.serviceRevision ?? 0) + 1;
  const afterStatus = departure ? "departed" : opening ? "active" : before;
  const suspendAccess = departure && link?.membership.status === "active";
  const membershipRevision = suspendAccess ? Math.max(now, link.membership.updatedAt + 1) : undefined;
  const eventId = await ctx.db.insert("staffServiceEvents", {
    schoolId: user.schoolId, userId: user._id, personId: user.personId, membershipId: link?.membership._id,
    type: args.type, role: user.role, ...(args.type === "joined" ? {} : { beforeStatus: before }), afterStatus,
    revision, effectiveDay, recordedAt: now, reason: args.reason, actorUserId: args.actorUserId,
    operationKey: args.operationKey ?? `system:${revision}:${args.type}`, intentFingerprint: args.intentFingerprint,
    periodId, suspendedMembershipRevision: membershipRevision, reviewedEventId: args.reviewedEventId, ...args.review, ...facts,
  });
  if (periodId && opening) await ctx.db.patch(periodId, { openedByEventId: eventId });
  if (periodId && departure) await ctx.db.patch(periodId, { endDay: effectiveDay, closedByEventId: eventId });
  if (suspendAccess) {
    const wasDefault = link.membership.isDefaultBranch;
    await ctx.db.patch(link.membership._id, {
      status: "suspended",
      isDefaultBranch: false,
      lifecycleSuspendedByEventId: eventId,
      updatedAt: membershipRevision,
    });
    if (wasDefault) {
      const remainingActive = await ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_status", q => q.eq("personId", link.person._id).eq("status", "active"))
        .take(101);
      const candidates: typeof remainingActive = [];
      for (const candidate of remainingActive) {
        if (candidate._id === link.membership._id) continue;
        if (!(await isUsableActiveMembership(ctx, candidate))) continue;
        candidates.push(candidate);
      }
      if (candidates.length > 0 && !candidates.some(m => m.isDefaultBranch)) {
        let nextDefault = candidates[0];
        for (const candidate of candidates) {
          const candidateSchool = await ctx.db.get(candidate.schoolId);
          if (candidateSchool && (candidateSchool.status ?? "active") === "active") {
            nextDefault = candidate;
            break;
          }
        }
        await ctx.db.patch(nextDefault._id, { isDefaultBranch: true, updatedAt: now });
        await ctx.db.patch(link.person._id, { primarySchoolId: nextDefault.schoolId, updatedAt: now });
      }
    }
  }
  await ctx.db.patch(user._id, {
    employmentStatus: afterStatus, serviceRevision: revision,
    ...(departure || opening ? { serviceEffectiveDay: effectiveDay } : {}),
    currentServicePeriodId: departure ? undefined : periodId,
    reviewedRehireEventId: args.type === "access_reviewed" ? eventId : undefined, updatedAt: now,
  });
  return { eventId, revision, status: afterStatus, periodId: periodId ?? null };
}
