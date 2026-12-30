import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { ConvexError } from "convex/values";
import { getActiveSession } from "./sessionScope";
import {
  isActiveStudentUser,
  isCurrentEnrollment,
} from "./studentEnrollmentCounts";

async function readStudentPeriodOverlap(
  ctx: QueryCtx | MutationCtx,
  args: { student: Doc<"students">; sessionId: Id<"academicSessions">; termId?: Id<"academicTerms">; read?: MembershipRead },
): Promise<{
  periods: Array<Doc<"studentEnrollmentPeriods">>;
  overlapping: Array<Doc<"studentEnrollmentPeriods">>;
  session: Doc<"academicSessions"> | null;
  term: Doc<"academicTerms"> | null;
}> {
  const periodsQuery = ctx.db.query("studentEnrollmentPeriods").withIndex("by_student", q => q.eq("studentId", args.student._id));
  const [periods, session, term] = await Promise.all([
    args.read ? args.read(periodsQuery, 200) : periodsQuery.take(201),
    ctx.db.get(args.sessionId),
    args.termId ? ctx.db.get(args.termId) : null,
  ]);
  if (periods.length > 200) throw new ConvexError("Enrollment history requires review");
  if (!session || session.schoolId !== args.student.schoolId ||
      (args.termId && (!term || term.schoolId !== session.schoolId || term.sessionId !== session._id))) {
    return { periods, overlapping: [], session: null, term: null };
  }
  const [startDate, endDate] = [new Date(term?.startDate ?? session.startDate), new Date(term?.endDate ?? session.endDate)];
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || startDate > endDate) {
    return { periods, overlapping: [], session, term };
  }
  const start = startDate.toISOString().slice(0, 10);
  const end = endDate.toISOString().slice(0, 10);
  const overlapping = periods.filter(period => period.schoolId === args.student.schoolId &&
    // Unknown starts attest only their recorded context, never a guessed prior session.
    (period.startDay ? period.startDay <= end && (!period.endDay || period.endDay > start) :
      period.sessionId === session._id && (!term || !period.termId || period.termId === term._id)));
  return { periods, overlapping, session, term };
}

export async function studentPeriodClasses(
  ctx: QueryCtx | MutationCtx,
  args: { student: Doc<"students">; sessionId: Id<"academicSessions">; termId?: Id<"academicTerms">; read?: MembershipRead },
): Promise<Id<"classes">[]> {
  const { overlapping } = await readStudentPeriodOverlap(ctx, args);
  return [...new Set(overlapping.map(period => period.classId))];
}

export type AcademicSessionCache = Map<string, Promise<Doc<"academicSessions"> | null>>;
export type PromotionSessionOptions = {
  targetSession?: Doc<"academicSessions"> | null;
  sessionCache?: AcademicSessionCache;
};

function getCachedAcademicSession(
  ctx: QueryCtx | MutationCtx,
  sessionId: Id<"academicSessions">,
  options?: PromotionSessionOptions,
): Promise<Doc<"academicSessions"> | null> {
  if (
    options?.targetSession !== undefined &&
    (options.targetSession === null || options.targetSession._id === sessionId)
  ) {
    return Promise.resolve(options.targetSession);
  }
  const cache = options?.sessionCache;
  if (cache) {
    const key = String(sessionId);
    let pending = cache.get(key);
    if (!pending) {
      pending = ctx.db.get(sessionId);
      cache.set(key, pending);
    }
    return pending;
  }
  return ctx.db.get(sessionId);
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  for (let start = 0; start < items.length; start += batchSize) {
    const end = Math.min(start + batchSize, items.length);
    const slice = items.slice(start, end);
    const batchResults = await Promise.all(slice.map(fn));
    for (let offset = 0; offset < batchResults.length; offset += 1) {
      results[start + offset] = batchResults[offset];
    }
  }
  return results;
}

export async function isStudentPromotionSupersededByDeparture(
  ctx: QueryCtx | MutationCtx,
  promotion: Doc<"studentPromotions">,
  options?: PromotionSessionOptions,
): Promise<boolean> {
  const revision = promotion.enrollmentRevision;
  if (revision === undefined) return false;
  const staged = await ctx.db.query("studentEnrollmentEvents").withIndex("by_student_revision", q =>
    q.eq("studentId", promotion.studentId).eq("revision", revision)).unique();
  const period = staged?.periodId ? await ctx.db.get(staged.periodId) : null;
  const departure = period?.closedByEventId ? await ctx.db.get(period.closedByEventId) : null;
  if (!departure || departure.schoolId !== promotion.schoolId || departure.studentId !== promotion.studentId ||
      departure.revision <= revision || departure.afterStatus === "active") return false;
  const [departureSession, targetSession] = await Promise.all([
    departure.sessionId ? getCachedAcademicSession(ctx, departure.sessionId, options) : Promise.resolve(null),
    getCachedAcademicSession(ctx, promotion.toSessionId, options),
  ]);
  // Compare recorded academic contexts, not today's revision or wall clock.
  // A later activation cannot fulfil a promotion after its participation period closed.
  return !departureSession || departureSession.schoolId !== promotion.schoolId ||
    !!(targetSession?.schoolId === promotion.schoolId && targetSession.startDate > departureSession.startDate);
}

export async function studentPromotionContext(
  ctx: QueryCtx | MutationCtx,
  args: {
    student: Doc<"students">;
    schoolId: Id<"schools">;
    sessionId: Id<"academicSessions">;
    read?: MembershipRead;
    targetSession?: Doc<"academicSessions"> | null;
    sessionCache?: AcademicSessionCache;
  },
) {
  const query = ctx.db.query("studentPromotions")
    .withIndex("by_student_and_to_session", q => q.eq("studentId", args.student._id).eq("toSessionId", args.sessionId));
  const promotions = args.read ? await args.read(query, 100) : await query.take(101);
  if (promotions.length > 100) throw new ConvexError("Enrollment history requires review");
  const promotion = pickLatestPromotion(promotions, args.schoolId);
  return promotion && await isCurrentPlacementPromotion(ctx, args.student, promotion, {
    targetSession: args.targetSession,
    sessionCache: args.sessionCache,
  }) ? promotion : undefined;
}

export async function isCurrentPlacementPromotion(
  ctx: AcademicCtx,
  student: Doc<"students">,
  promotion: Doc<"studentPromotions">,
  options?: PromotionSessionOptions,
) {
  if (await isStudentPromotionSupersededByDeparture(ctx, promotion, options)) return false;
  const period = student.currentEnrollmentPeriodId ? await ctx.db.get(student.currentEnrollmentPeriodId) :
    student.enrollmentRevision !== undefined && !isCurrentEnrollment(student) ? await ctx.db.query("studentEnrollmentPeriods")
      .withIndex("by_student", q => q.eq("studentId", student._id)).order("desc").first() : null;
  const openingEvent = period?.openedByEventId ? await ctx.db.get(period.openedByEventId) : null;
  return !openingEvent || openingEvent.type === "admitted" || openingEvent.type === "imported" ||
    (promotion.enrollmentRevision ?? 0) >= openingEvent.revision;
}

type AcademicCtx = QueryCtx | MutationCtx;
type TakeRows<T> = { take(count: number): Promise<T[]>; collect(): Promise<T[]> };
export type MembershipRead = <T>(query: TakeRows<T>, limit: number) => Promise<T[]>;

// A projection may share one budget across every index scan in its session.
// Never let a capped scan appear to be a complete roster or total.
export function studentMembershipReadBudget(maxRows = 14_000): MembershipRead {
  let remaining = maxRows;
  let pending = Promise.resolve();
  return (query, limit) => {
    const result = pending.then(async () => {
      const available = Math.min(remaining, limit);
      const rows = await query.take(available + 1);
      if (rows.length > available) throw new ConvexError("There are too many records to load this student selection.");
      remaining -= rows.length;
      return rows;
    });
    pending = result.then(() => undefined);
    // The returned result still rejects; handle the tail when this was the last read.
    void pending.catch(() => undefined);
    return result;
  };
}

function readMembershipRows<T>(read: MembershipRead | undefined, query: TakeRows<T>, limit: number) {
  return read ? read(query, limit) : query.collect();
}

export type SessionPhase = "active" | "upcoming" | "historical";

export function classifySessionPhase(
  session: Doc<"academicSessions"> | null,
  activeSession: Doc<"academicSessions"> | null,
): SessionPhase {
  if (!session || session.isActive) {
    return "active";
  }
  if (activeSession && session.startDate > activeSession.startDate) {
    return "upcoming";
  }
  return "historical";
}

function pickLatestPromotion(
  promotions: Array<Doc<"studentPromotions">>,
  schoolId: Id<"schools">,
): Doc<"studentPromotions"> | undefined {
  return promotions
    .filter((entry) => entry.schoolId === schoolId)
    .sort(
      (left, right) =>
        right.createdAt - left.createdAt ||
        right._creationTime - left._creationTime,
    )[0];
}

function buildLatestPromotionMap(
  promotions: Array<Doc<"studentPromotions">>,
  schoolId: Id<"schools">,
): Map<string, Doc<"studentPromotions">> {
  const latestByStudent = new Map<string, Doc<"studentPromotions">>();
  for (const promo of promotions) {
    if (promo.schoolId !== schoolId) continue;
    const key = String(promo.studentId);
    const existing = latestByStudent.get(key);
    if (
      !existing ||
      promo.createdAt > existing.createdAt ||
      (promo.createdAt === existing.createdAt &&
        promo._creationTime > existing._creationTime)
    ) {
      latestByStudent.set(key, promo);
    }
  }
  return latestByStudent;
}

export async function loadUsersById(
  ctx: AcademicCtx,
  userIds: Array<Id<"users">>,
): Promise<Map<string, Doc<"users"> | null>> {
  const uniqueIds = [...new Set(userIds.map(String))] as Array<Id<"users">>;
  const docs = await Promise.all(uniqueIds.map((id) => ctx.db.get(id)));
  return new Map(uniqueIds.map((id, index) => [String(id), docs[index]]));
}

async function listSessionAssessmentRecordsForClass(
  ctx: AcademicCtx,
  args: {
    schoolId: Id<"schools">;
    sessionId: Id<"academicSessions">;
    classId: Id<"classes">;
    terms?: Array<Doc<"academicTerms">>;
    read?: MembershipRead;
  },
): Promise<Array<Doc<"assessmentRecords">>> {
  const terms = args.terms ?? await readMembershipRows(args.read, ctx.db
    .query("academicTerms").withIndex("by_session", (q) => q.eq("sessionId", args.sessionId)), 24);
  const schoolTerms = terms.filter((term) => term.schoolId === args.schoolId);
  if (schoolTerms.length === 0) {
    return [];
  }
  const perTerm = await Promise.all(
    schoolTerms.map((term) => readMembershipRows(args.read, ctx.db
      .query("assessmentRecords")
      .withIndex("by_sheet", (q) => q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId)
        .eq("termId", term._id).eq("classId", args.classId)), 4_000)),
  );
  return perTerm.flat();
}

export function isGraduatedInClassForSession(
  student: Pick<
    Doc<"students">,
    "enrollmentStatus" | "graduatingSessionId" | "graduatingClassId" | "classId"
  >,
  classId: Id<"classes">,
  sessionId: Id<"academicSessions">,
): boolean {
  return (
    student.enrollmentStatus === "graduated" &&
    student.graduatingSessionId === sessionId &&
    (student.graduatingClassId ?? student.classId) === classId
  );
}

export async function getStudentClassForSession(
  ctx: AcademicCtx,
  args: {
    student: Doc<"students">;
    schoolId: Id<"schools">;
    sessionId: Id<"academicSessions">;
    preferHistoricalSource?: boolean;
    targetSession?: Doc<"academicSessions"> | null;
    sessionCache?: AcademicSessionCache;
  },
): Promise<Id<"classes">> {
  if (args.preferHistoricalSource) {
    // The outgoing promotion records the class at the end of that session, even
    // if the student has since moved. Enrollment periods can overlap multiple classes.
    const outgoing = await ctx.db.query("studentPromotions")
      .withIndex("by_student_and_from_session", q => q.eq("studentId", args.student._id).eq("fromSessionId", args.sessionId))
      .take(101);
    if (outgoing.length > 100) throw new ConvexError("Enrollment history requires review");
    const promotion = pickLatestPromotion(outgoing, args.schoolId);
    if (promotion) return promotion.fromClassId;
  }
  return (await studentPromotionContext(ctx, args))?.toClassId ?? args.student.classId;
}

/**
 * Checks whether a student has explicit historical evidence of belonging to
 * `classId` in `sessionId` (never falling back to their present-day `student.classId`).
 * Exact class-scoped assessment records remain valid historical evidence even if
 * a promotion record points to another class.
 */
export async function hasHistoricalClassMembershipEvidence(
  ctx: AcademicCtx,
  args: {
    student: Doc<"students">;
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    sessionId: Id<"academicSessions">;
    termId?: Id<"academicTerms">;
    read?: MembershipRead;
    session?: Doc<"academicSessions"> | null;
    sessionCache?: AcademicSessionCache;
  },
): Promise<boolean> {
  const { termId, read } = args;
  const [toPromotions, fromPromotions, graduations, selections, records] =
    await Promise.all([
      readMembershipRows(read, ctx.db.query("studentPromotions")
        .withIndex("by_student_and_to_session", (q) => q.eq("studentId", args.student._id).eq("toSessionId", args.sessionId)), 100),
      readMembershipRows(read, ctx.db.query("studentPromotions")
        .withIndex("by_student_and_from_session", (q) => q.eq("studentId", args.student._id).eq("fromSessionId", args.sessionId)), 100),
      readMembershipRows(read, ctx.db.query("studentGraduations")
        .withIndex("by_student_and_session", (q) => q.eq("studentId", args.student._id).eq("sessionId", args.sessionId)), 100),
      ctx.db
        .query("studentSubjectSelections")
        .withIndex("by_student_and_class_and_session", (q) =>
          q
            .eq("studentId", args.student._id)
            .eq("classId", args.classId)
            .eq("sessionId", args.sessionId),
        )
        .take(1),
      readMembershipRows(read, ctx.db.query("assessmentRecords")
        .withIndex("by_student_and_term", (q) => q.eq("schoolId", args.schoolId)
          .eq("studentId", args.student._id).eq("sessionId", args.sessionId)), 300),
    ]);

  // Exact historical marks in this class and session always prove membership.
  if (
    records.some(
      (record) =>
        record.schoolId === args.schoolId && record.classId === args.classId && (!termId || record.termId === termId),
    )
  ) {
    return true;
  }

  const promoOptions: PromotionSessionOptions = {
    targetSession: args.session,
    sessionCache: args.sessionCache,
  };
  const latestToPromo = pickLatestPromotion(toPromotions, args.schoolId);
  const activeToPromo =
    latestToPromo && !(await isStudentPromotionSupersededByDeparture(ctx, latestToPromo, promoOptions))
      ? latestToPromo
      : undefined;
  if (activeToPromo) {
    const preReturnPeriodOverlapsTerm = async (
      period: Doc<"studentEnrollmentPeriods">,
      session: Doc<"academicSessions">,
      term: Doc<"academicTerms">,
    ): Promise<boolean> => {
      if (period.schoolId !== args.schoolId) return false;
      const termStartDay = new Date(term.startDate).toISOString().slice(0, 10);
      const termEndDay = new Date(term.endDate).toISOString().slice(0, 10);
      if (period.startDay) {
        return period.startDay <= termEndDay && (!period.endDay || period.endDay > termStartDay);
      }
      if (!period.endDay || period.endDay > termStartDay) return true;
      const sessionStartDay = Number.isFinite(session.startDate)
        ? new Date(session.startDate).toISOString().slice(0, 10)
        : undefined;
      if (sessionStartDay && period.endDay >= sessionStartDay) {
        return false;
      }
      if (!period.closedByEventId) return true;
      const closedEvent = await ctx.db.get(period.closedByEventId);
      return closedEvent !== null && closedEvent.sessionId === args.sessionId;
    };

    if (await isCurrentPlacementPromotion(ctx, args.student, activeToPromo, promoOptions)) {
      if (activeToPromo.toClassId !== args.classId) return false;
      if (termId && args.student.enrollmentRevision !== undefined) {
        const { periods, session, term } = await readStudentPeriodOverlap(ctx, args);
        if (session && term && Number.isFinite(term.startDate) && Number.isFinite(term.endDate) && periods.length > 0) {
          const latestPeriod = periods[periods.length - 1];
          if (!(await preReturnPeriodOverlapsTerm(latestPeriod, session, term))) {
            return false;
          }
        }
      }
      return true;
    }
    // Student re-enrolled in a later period after this promotion; check overlapping
    // post-promotion periods first (never pre-promotion entry periods).
    const promoRev = activeToPromo.enrollmentRevision ?? 0;
    const { periods, overlapping, session, term } =
      args.student.enrollmentRevision !== undefined
        ? await readStudentPeriodOverlap(ctx, args)
        : { periods: [], overlapping: [], session: await ctx.db.get(args.sessionId), term: termId ? await ctx.db.get(termId) : null };
    const openingEvents = new Map<Id<"studentEnrollmentPeriods">, Doc<"studentEnrollmentEvents"> | null>();
    const isPostPromoPeriod = async (period: Doc<"studentEnrollmentPeriods">) => {
      if (period.schoolId !== args.schoolId || !period.openedByEventId) return false;
      let openingEvent = openingEvents.get(period._id);
      if (openingEvent === undefined) {
        openingEvent = await ctx.db.get(period.openedByEventId);
        openingEvents.set(period._id, openingEvent);
      }
      return openingEvent !== null && openingEvent.revision > promoRev;
    };
    for (const period of overlapping) {
      if (period.classId === args.classId && (await isPostPromoPeriod(period))) {
        return true;
      }
    }
    if (termId) {
      if (session && term && Number.isFinite(term.startDate) && Number.isFinite(term.endDate)) {
        const termStartDay = new Date(term.startDate).toISOString().slice(0, 10);
        let earliestPostPromoStartDay: string | undefined;
        let preReturnOverlapsTerm = false;
        for (const period of periods) {
          if (period.schoolId !== args.schoolId) continue;
          if (await isPostPromoPeriod(period)) {
            if (period.startDay && (!earliestPostPromoStartDay || period.startDay < earliestPostPromoStartDay)) {
              earliestPostPromoStartDay = period.startDay;
            }
          } else if (await preReturnPeriodOverlapsTerm(period, session, term)) {
            preReturnOverlapsTerm = true;
          }
        }
        if (
          earliestPostPromoStartDay &&
          termStartDay < earliestPostPromoStartDay &&
          (periods.length === 0 || preReturnOverlapsTerm)
        ) {
          return activeToPromo.toClassId === args.classId;
        }
      }
    } else if (activeToPromo.toClassId === args.classId) {
      return true;
    }
  } else if (args.student.enrollmentRevision !== undefined) {
    if ((await studentPeriodClasses(ctx, args)).includes(args.classId)) return true;
  }

  if (
    fromPromotions.some(
      (promo) =>
        promo.schoolId === args.schoolId && promo.fromClassId === args.classId,
    )
  ) {
    return true;
  }

  if (
    graduations.some(
      (grad) => grad.schoolId === args.schoolId && grad.classId === args.classId,
    ) ||
    isGraduatedInClassForSession(args.student, args.classId, args.sessionId)
  ) {
    return true;
  }

  if (latestToPromo?.toClassId !== args.classId && selections.some((selection) => selection.schoolId === args.schoolId)) {
    return true;
  }

  return false;
}

export async function isStudentEnrolledInClassForSession(
  ctx: AcademicCtx,
  args: {
    student: Doc<"students">;
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    sessionId: Id<"academicSessions">;
    session?: Doc<"academicSessions"> | null;
    activeSession?: Doc<"academicSessions"> | null;
    allowGraduatedInSession?: boolean;
    allowHistoricalNonActive?: boolean;
    termId?: Id<"academicTerms">;
    studentUser?: Doc<"users"> | null;
    read?: MembershipRead;
  },
): Promise<boolean> {
  if (args.student.schoolId !== args.schoolId || args.student.isArchived) {
    return false;
  }

  const [session, activeSession] = await Promise.all([
    args.session !== undefined ? Promise.resolve(args.session) : ctx.db.get(args.sessionId),
    args.activeSession !== undefined
      ? Promise.resolve(args.activeSession)
      : getActiveSession(ctx, args.schoolId),
  ]);

  if (!session || session.schoolId !== args.schoolId) {
    return false;
  }

  const phase = classifySessionPhase(session, activeSession);
  if (args.termId && phase !== "upcoming") {
    const term = await ctx.db.get(args.termId);
    if (!term || term.schoolId !== args.schoolId || term.sessionId !== args.sessionId) return false;
    if (!term.isActive && await hasHistoricalClassMembershipEvidence(ctx, args)) return true;
  }

  if (phase === "historical") {
    if (!args.allowHistoricalNonActive) {
      const graduatedInSession =
        args.allowGraduatedInSession === true &&
        isGraduatedInClassForSession(args.student, args.classId, args.sessionId);
      if (!isCurrentEnrollment(args.student) && !graduatedInSession) {
        return false;
      }
      const studentUser = args.studentUser === undefined ? await ctx.db.get(args.student.userId) : args.studentUser;
      if (!isActiveStudentUser(studentUser, args.schoolId)) {
        return false;
      }
    }
    return hasHistoricalClassMembershipEvidence(ctx, {
      student: args.student,
      schoolId: args.schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      read: args.read,
      session,
    });
  }

  if (phase === "upcoming") {
    if (!isCurrentEnrollment(args.student)) {
      return false;
    }
    const studentUser = args.studentUser === undefined ? await ctx.db.get(args.student.userId) : args.studentUser;
    if (!isActiveStudentUser(studentUser, args.schoolId)) {
      return false;
    }
    return (await studentPromotionContext(ctx, { ...args, targetSession: session }))?.toClassId === args.classId;
  }

  // Active session
  const graduatedInSession =
    args.allowGraduatedInSession === true &&
    isGraduatedInClassForSession(args.student, args.classId, args.sessionId);

  if (!isCurrentEnrollment(args.student) && !graduatedInSession) {
    return false;
  }

  const studentUser = args.studentUser === undefined ? await ctx.db.get(args.student.userId) : args.studentUser;
  if (!isActiveStudentUser(studentUser, args.schoolId)) {
    return false;
  }

  if (graduatedInSession) {
    return true;
  }

  return (await getStudentClassForSession(ctx, { ...args, targetSession: session })) === args.classId;
}

/**
 * Returns all currently active enrolled students belonging to a single class
 * for the given session (or current enrollment when no session is provided).
 * Uses the same active / upcoming / historical classification as listClasses.
 */
export async function listActiveStudentsInClassForSession(
  ctx: AcademicCtx,
  args: {
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    session: Doc<"academicSessions"> | null;
    activeSession?: Doc<"academicSessions"> | null;
    read?: MembershipRead;
  },
): Promise<Array<{ student: Doc<"students">; user: Doc<"users"> }>> {
  const { schoolId, classId, session, read } = args;
  const effectiveActiveSession =
    args.activeSession !== undefined
      ? args.activeSession
      : await getActiveSession(ctx, schoolId);
  const phase = classifySessionPhase(session, effectiveActiveSession);
  const isActivePhase = phase === "active";
  const isUpcomingPhase = phase === "upcoming";
  const isHistoricalPhase = phase === "historical";

  const [
    baselineStudents,
    incomingPromotions,
    outgoingPromotions,
    sessionSelections,
    sessionRecords,
  ] = await Promise.all([
    isActivePhase ? readMembershipRows(read, ctx.db.query("students")
      .withIndex("by_school_and_class", (q) => q.eq("schoolId", schoolId).eq("classId", classId)), 400) : [],
    session ? readMembershipRows(read, ctx.db.query("studentPromotions")
      .withIndex("by_to_class_and_to_session", (q) => q.eq("toClassId", classId).eq("toSessionId", session._id)), 400) : [],
    session && isHistoricalPhase ? readMembershipRows(read, ctx.db.query("studentPromotions")
      .withIndex("by_from_class_and_from_session", (q) => q.eq("fromClassId", classId).eq("fromSessionId", session._id)), 400) : [],
    session && isHistoricalPhase ? readMembershipRows(read, ctx.db.query("studentSubjectSelections")
      .withIndex("by_class_and_session", (q) => q.eq("classId", classId).eq("sessionId", session._id)), 4_000) : [],
    session && isHistoricalPhase ? listSessionAssessmentRecordsForClass(ctx, {
      schoolId, sessionId: session._id, classId, read,
    }) : [],
  ]);

  const candidateById = new Map<string, Doc<"students">>();
  for (const student of baselineStudents) {
    if (student.schoolId === schoolId && isCurrentEnrollment(student)) {
      candidateById.set(String(student._id), student);
    }
  }

  const recordStudentIds = new Set<string>();
  for (const record of sessionRecords) {
    if (record.schoolId === schoolId && record.classId === classId) {
      recordStudentIds.add(String(record.studentId));
    }
  }

  const extraIds = new Set<string>();
  for (const promo of [...incomingPromotions, ...outgoingPromotions]) {
    if (promo.schoolId === schoolId && !candidateById.has(String(promo.studentId))) {
      extraIds.add(String(promo.studentId));
    }
  }
  for (const selection of sessionSelections) {
    if (selection.schoolId === schoolId && !candidateById.has(String(selection.studentId))) {
      extraIds.add(String(selection.studentId));
    }
  }
  for (const studentId of recordStudentIds) {
    if (!candidateById.has(studentId)) {
      extraIds.add(studentId);
    }
  }

  if (read && candidateById.size + extraIds.size > 400)
    throw new ConvexError("This class has too many records to load its roster.");
  if (extraIds.size > 0) {
    const extraStudents = await Promise.all(
      Array.from(extraIds).map((id) => ctx.db.get(id as Id<"students">)),
    );
    for (const student of extraStudents) {
      if (student && student.schoolId === schoolId && isCurrentEnrollment(student)) {
        candidateById.set(String(student._id), student);
      }
    }
  }

  const candidates = Array.from(candidateById.values());
  if (candidates.length === 0) {
    return [];
  }

  const usersById = await loadUsersById(
    ctx,
    candidates.map((student) => student.userId),
  );

  const activeCandidates: Array<{ student: Doc<"students">; user: Doc<"users"> }> = [];
  for (const student of candidates) {
    const user = usersById.get(String(student.userId));
    if (user && isActiveStudentUser(user, schoolId)) {
      activeCandidates.push({ student, user });
    }
  }
  if (!session) {
    return activeCandidates;
  }

  const sessionCache: AcademicSessionCache = new Map([
    [String(session._id), Promise.resolve(session)],
  ]);
  const promoOptions: PromotionSessionOptions = {
    targetSession: session,
    sessionCache,
  };

  const checked = await runInBatches(activeCandidates, 25, async ({ student, user }) => {
    if (isHistoricalPhase && recordStudentIds.has(String(student._id))) {
      return { student, user };
    }

    const promotionsToSession = await readMembershipRows(
      read,
      ctx.db
        .query("studentPromotions")
        .withIndex("by_student_and_to_session", (q) =>
          q.eq("studentId", student._id).eq("toSessionId", session._id),
        ),
      100,
    );
    const latestPromo = pickLatestPromotion(promotionsToSession, schoolId);
    if (
      latestPromo &&
      (isHistoricalPhase
        ? !(await isStudentPromotionSupersededByDeparture(ctx, latestPromo, promoOptions))
        : await isCurrentPlacementPromotion(ctx, student, latestPromo, promoOptions))
    ) {
      if (latestPromo.toClassId !== classId) {
        return null;
      }
    } else if (isUpcomingPhase) {
      return null;
    } else if (isActivePhase && student.classId !== classId) {
      return null;
    }

    return { student, user };
  });

  return checked.filter(
    (entry): entry is { student: Doc<"students">; user: Doc<"users"> } => entry !== null,
  );
}

/**
 * Computes canonical per-class student counts for a set of active classes in
 * a target academic session:
 * - Active session (or no session): counts currently active enrolled students
 *   (excluding archived, graduated, withdrawn, suspended, transferred_out, and archived users)
 *   placed in their effective class for the session (respecting studentPromotions).
 * - Upcoming session: counts currently active enrolled students with staged
 *   promotions into each class for that session.
 * - Historical session: counts non-archived students with session evidence
 *   (promotions into/out of the class, graduations, subject selections, or
 *   exact class assessment records).
 */
export async function getClassStudentCountsForSession(
  ctx: AcademicCtx,
  args: {
    schoolId: Id<"schools">;
    allClassIds: Array<Id<"classes">>;
    activeClassIds: Array<Id<"classes">>;
    targetSession: Doc<"academicSessions"> | null;
    activeSession: Doc<"academicSessions"> | null;
  },
): Promise<Map<string, number>> {
  const { schoolId, allClassIds, activeClassIds, targetSession, activeSession } = args;
  const counts = new Map<string, number>(
    activeClassIds.map((classId) => [String(classId), 0]),
  );

  if (activeClassIds.length === 0) {
    return counts;
  }

  const phase = classifySessionPhase(targetSession, activeSession);

  // Case A: Active session or no target session selected -> current active enrollment
  if (phase === "active") {
    const [students, promotionGroups] = await Promise.all([
      ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .collect(),
      targetSession
        ? Promise.all(
            allClassIds.map((classId) =>
              ctx.db
                .query("studentPromotions")
                .withIndex("by_to_class_and_to_session", (q) =>
                  q.eq("toClassId", classId).eq("toSessionId", targetSession._id),
                )
                .collect(),
            ),
          )
        : Promise.resolve([]),
    ]);

    const currentStudents = students.filter(isCurrentEnrollment);
    if (currentStudents.length === 0) {
      return counts;
    }

    const usersById = await loadUsersById(
      ctx,
      currentStudents.map((student) => student.userId),
    );
    const latestPromoByStudent = targetSession
      ? buildLatestPromotionMap(promotionGroups.flat(), schoolId)
      : new Map<string, Doc<"studentPromotions">>();

    const sessionCache: AcademicSessionCache = new Map();
    if (targetSession) {
      sessionCache.set(String(targetSession._id), Promise.resolve(targetSession));
    }
    const promoOptions: PromotionSessionOptions = {
      targetSession,
      sessionCache,
    };

    const activeStudentsWithPromo: Array<{
      student: Doc<"students">;
      promo: Doc<"studentPromotions">;
    }> = [];
    for (const student of currentStudents) {
      if (!isActiveStudentUser(usersById.get(String(student.userId)), schoolId)) {
        continue;
      }
      const promo = latestPromoByStudent.get(String(student._id));
      if (promo) {
        activeStudentsWithPromo.push({ student, promo });
      } else {
        const key = String(student.classId);
        if (counts.has(key)) {
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }

    const promoResults = await runInBatches(
      activeStudentsWithPromo,
      32,
      async ({ student, promo }) => {
        const isCurrent = await isCurrentPlacementPromotion(ctx, student, promo, promoOptions);
        return isCurrent ? promo.toClassId : student.classId;
      },
    );
    for (const effectiveClassId of promoResults) {
      const key = String(effectiveClassId);
      if (counts.has(key)) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }

    return counts;
  }

  // Case B: Upcoming (future) session -> active students promoted into targetSession
  if (phase === "upcoming" && targetSession) {
    const promotionGroups = await Promise.all(
      allClassIds.map((classId) =>
        ctx.db
          .query("studentPromotions")
          .withIndex("by_to_class_and_to_session", (q) =>
            q.eq("toClassId", classId).eq("toSessionId", targetSession._id),
          )
          .collect(),
      ),
    );
    const latestPromoByStudent = buildLatestPromotionMap(
      promotionGroups.flat(),
      schoolId,
    );
    if (latestPromoByStudent.size === 0) {
      return counts;
    }

    const promotedStudents = (
      await Promise.all(
        Array.from(latestPromoByStudent.keys()).map((studentId) =>
          ctx.db.get(studentId as Id<"students">),
        ),
      )
    ).filter(
      (student): student is Doc<"students"> =>
        Boolean(student && student.schoolId === schoolId && isCurrentEnrollment(student)),
    );

    const usersById = await loadUsersById(
      ctx,
      promotedStudents.map((student) => student.userId),
    );

    const sessionCache: AcademicSessionCache = new Map([
      [String(targetSession._id), Promise.resolve(targetSession)],
    ]);
    const promoOptions: PromotionSessionOptions = {
      targetSession,
      sessionCache,
    };

    const eligiblePromoted: Array<{
      student: Doc<"students">;
      promo: Doc<"studentPromotions">;
    }> = [];
    for (const student of promotedStudents) {
      if (!isActiveStudentUser(usersById.get(String(student.userId)), schoolId)) {
        continue;
      }
      const promo = latestPromoByStudent.get(String(student._id));
      if (promo) eligiblePromoted.push({ student, promo });
    }

    const validClassIds = await runInBatches(
      eligiblePromoted,
      32,
      async ({ student, promo }) =>
        (await isCurrentPlacementPromotion(ctx, student, promo, promoOptions))
          ? promo.toClassId
          : null,
    );
    for (const classId of validClassIds) {
      if (!classId) continue;
      const key = String(classId);
      if (counts.has(key)) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }

    return counts;
  }

  // Case C: Historical (past / non-active) session -> session evidence per class
  if (!targetSession) {
    return counts;
  }

  const sessionTermsPromise = ctx.db
    .query("academicTerms")
    .withIndex("by_session", (q) => q.eq("sessionId", targetSession._id))
    .collect();

  const [toPromoGroups, fromPromoGroups, graduationGroups, selectionGroups, assessmentGroups] =
    await Promise.all([
      Promise.all(
        allClassIds.map((classId) =>
          ctx.db
            .query("studentPromotions")
            .withIndex("by_to_class_and_to_session", (q) =>
              q.eq("toClassId", classId).eq("toSessionId", targetSession._id),
            )
            .collect(),
        ),
      ),
      Promise.all(
        activeClassIds.map((classId) =>
          ctx.db
            .query("studentPromotions")
            .withIndex("by_from_class_and_from_session", (q) =>
              q.eq("fromClassId", classId).eq("fromSessionId", targetSession._id),
            )
            .collect(),
        ),
      ),
      Promise.all(
        activeClassIds.map((classId) =>
          ctx.db
            .query("studentGraduations")
            .withIndex("by_class_and_session", (q) =>
              q.eq("classId", classId).eq("sessionId", targetSession._id),
            )
            .collect(),
        ),
      ),
      Promise.all(
        activeClassIds.map((classId) =>
          ctx.db
            .query("studentSubjectSelections")
            .withIndex("by_class_and_session", (q) =>
              q.eq("classId", classId).eq("sessionId", targetSession._id),
            )
            .collect(),
        ),
      ),
      sessionTermsPromise.then((sessionTerms) =>
        Promise.all(
          activeClassIds.map((classId) =>
            listSessionAssessmentRecordsForClass(ctx, {
              schoolId,
              sessionId: targetSession._id,
              classId,
              terms: sessionTerms,
            }),
          ),
        ),
      ),
    ]);

  const latestToPromoByStudent = buildLatestPromotionMap(
    toPromoGroups.flat(),
    schoolId,
  );
  const studentIdsByClass = new Map<string, Set<string>>(
    activeClassIds.map((classId) => [String(classId), new Set<string>()]),
  );
  const allReferencedStudentIds = new Set<string>();

  for (const [studentId, promo] of latestToPromoByStudent.entries()) {
    const classSet = studentIdsByClass.get(String(promo.toClassId));
    if (classSet) {
      classSet.add(studentId);
      allReferencedStudentIds.add(studentId);
    }
  }
  for (const promo of fromPromoGroups.flat()) {
    if (promo.schoolId !== schoolId) continue;
    const studentId = String(promo.studentId);
    if (latestToPromoByStudent.has(studentId)) continue;
    const classSet = studentIdsByClass.get(String(promo.fromClassId));
    if (classSet) {
      classSet.add(studentId);
      allReferencedStudentIds.add(studentId);
    }
  }
  for (const grad of graduationGroups.flat()) {
    if (grad.schoolId !== schoolId) continue;
    const studentId = String(grad.studentId);
    const classSet = studentIdsByClass.get(String(grad.classId));
    if (classSet) {
      classSet.add(studentId);
      allReferencedStudentIds.add(studentId);
    }
  }
  for (const selection of selectionGroups.flat()) {
    if (selection.schoolId !== schoolId) continue;
    const studentId = String(selection.studentId);
    if (latestToPromoByStudent.has(studentId)) continue;
    const classSet = studentIdsByClass.get(String(selection.classId));
    if (classSet) {
      classSet.add(studentId);
      allReferencedStudentIds.add(studentId);
    }
  }
  // Exact historical marks remain valid class evidence even when a promotion points elsewhere.
  for (const record of assessmentGroups.flat()) {
    if (record.schoolId !== schoolId) continue;
    const studentId = String(record.studentId);
    const classSet = studentIdsByClass.get(String(record.classId));
    if (classSet) {
      classSet.add(studentId);
      allReferencedStudentIds.add(studentId);
    }
  }

  if (allReferencedStudentIds.size === 0) {
    return counts;
  }

  const studentDocs = await runInBatches(
    Array.from(allReferencedStudentIds),
    50,
    (id) => ctx.db.get(id as Id<"students">),
  );
  const validStudentIds = new Set<string>();
  for (const student of studentDocs) {
    if (student && student.schoolId === schoolId && student.isArchived !== true) {
      validStudentIds.add(String(student._id));
    }
  }

  for (const [classId, studentIds] of studentIdsByClass.entries()) {
    let classCount = 0;
    for (const studentId of studentIds) {
      if (validStudentIds.has(studentId)) {
        classCount += 1;
      }
    }
    counts.set(classId, classCount);
  }

  return counts;
}
