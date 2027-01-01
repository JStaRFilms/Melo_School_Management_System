import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { formatClassDisplayName } from "@school/shared/name-format";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { recordAuditEventHelper } from "./audit";
import { enqueueParentCampaignHelper } from "./comms";
import { resolveParentAudience } from "./commsAudience";
import { prepareCommsTemplate } from "./commsTemplates";
import { normalizeDeliverableEmail } from "./emailSender";
import { normalizeCapability, requireCapability } from "./rbac";
import {
  exclusionFrozenFor,
  isActiveExclusion,
  isPolicyExclusion,
  isReleasedPublication,
  publicationFor,
} from "./resultPublication";
import { getActiveSession } from "./sessionScope";
import {
  classifySessionPhase,
  isGraduatedInClassForSession,
  isStudentPromotionSupersededByDeparture,
  studentPromotionContext,
  type AcademicSessionCache,
  type SessionPhase,
} from "./studentClassMembership";
import { isActiveStudentUser, isCurrentEnrollment } from "./studentEnrollmentCounts";
import { getReadableUserName } from "./studentNameCompat";

const REMINDER_COOLDOWN_HOURS = 24;
const REMINDER_COOLDOWN_MS = REMINDER_COOLDOWN_HOURS * 60 * 60 * 1000;
const MAX_REMINDERS_PER_TERM = 2;

const MAX_CLASSES = 100;
const MAX_CLASS_ROSTER = 200;
const MAX_CLASS_RECEIPTS = 1_000;
const MAX_EXCLUSIONS = 512;
const MAX_SCHOOL_EXCLUSIONS = 4_000;
const MAX_PUBLICATIONS = 500;
const MAX_CLASS_MODES = 500;
const MAX_SCHOOL_RECEIPTS = 4_000;
const MAX_SCHOOL_STUDENTS = 1_000;
const MAX_FAMILY_LINKS = 3_000;
const MAX_LINKS_PER_FAMILY = 30;
const MAX_SCORE_PAGE_SIZE = 50;
const MAX_CLASS_SUBJECT_SELECTIONS = 2_000;
const MAX_SHEET_RECORDS = 300;
const MAX_TEACHER_ASSIGNMENTS_PER_CLASS = 200;

type ReadCtx = QueryCtx | MutationCtx;

export type RemindBlockedReason =
  | "already_opened"
  | "excluded"
  | "not_released"
  | "cooldown"
  | "cap_reached"
  | "no_reachable_parent"
  | null;

type StudentReachability = {
  withLinkedParent: boolean;
  withDeliverableEmail: boolean;
  withActivePortalAccount: boolean;
  reachableForReminder: boolean;
};

type EngagementRow = {
  studentId: Id<"students">;
  parentOpened: boolean;
  firstParentViewedAt: number | null;
  lastParentViewedAt: number | null;
  parentViewCount: number;
  studentViewed: boolean;
  lastPrintedAt: number | null;
  printCount: number;
  reminderCount: number;
  lastRemindedAt: number | null;
  canRemind: boolean;
  remindBlockedReason: RemindBlockedReason;
};

type EngagementSummary = {
  releasedCount: number;
  parentOpenedCount: number;
  studentOnlyOpenedCount: number;
  printedCount: number;
  unopenedCount: number;
  openRatePercent: number | null;
  reachableUnopenedCount: number;
};

const emptyEngagementSummary: EngagementSummary = {
  releasedCount: 0,
  parentOpenedCount: 0,
  studentOnlyOpenedCount: 0,
  printedCount: 0,
  unopenedCount: 0,
  openRatePercent: null,
  reachableUnopenedCount: 0,
};

function emptySkippedCounts() {
  return {
    alreadyOpened: 0,
    cooldown: 0,
    capReached: 0,
    excluded: 0,
    noReachableParent: 0,
  };
}

function validateOptionalNow(now: number | undefined): number | undefined {
  if (now === undefined) return undefined;
  if (!Number.isFinite(now) || now < 0) {
    throw new ConvexError("Provide a valid timestamp.");
  }
  return now;
}

function hasActivePortalCredentials(user: Doc<"users">) {
  // Placeholder authIds prefixed with student:/parent:/migration: represent unprovisioned
  // legacy records rather than real provider-backed portal logins.
  return Boolean(
    user.authTokenIdentifier ||
      (!user.personId && user.authId && !/^(student:|parent:|migration:)/.test(user.authId)),
  );
}

async function digestText(content: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function assertSchoolPeriod(
  ctx: ReadCtx,
  schoolId: Id<"schools">,
  sessionId: Id<"academicSessions">,
  termId: Id<"academicTerms">,
) {
  const [school, session, term] = await Promise.all([
    ctx.db.get(schoolId),
    ctx.db.get(sessionId),
    ctx.db.get(termId),
  ]);
  if (
    !school ||
    school.status !== "active" ||
    !session ||
    !term ||
    session.schoolId !== schoolId ||
    term.schoolId !== schoolId ||
    term.sessionId !== session._id
  ) {
    throw new ConvexError("Invalid school, session or term");
  }
  return { school, session, term };
}

async function assertSchoolClassPeriod(
  ctx: ReadCtx,
  args: {
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
  },
) {
  const [{ school, session, term }, klass] = await Promise.all([
    assertSchoolPeriod(ctx, args.schoolId, args.sessionId, args.termId),
    ctx.db.get(args.classId),
  ]);
  if (!klass || klass.schoolId !== args.schoolId) {
    throw new ConvexError("Class not found in this school");
  }
  return { school, session, term, klass };
}

async function resolveStudentReachabilityMap(
  ctx: ReadCtx,
  schoolId: Id<"schools">,
  students: Doc<"students">[],
): Promise<{ status: "available"; map: Map<Id<"students">, StudentReachability> } | { status: "limit_reached" }> {
  const familyIds = new Set<Id<"families">>();
  for (const student of students) {
    if (student.familyId) familyIds.add(student.familyId);
  }
  const uniqueFamilyIds = [...familyIds];
  const familyDocs = await Promise.all(uniqueFamilyIds.map((familyId) => ctx.db.get(familyId)));
  const validFamilyIds: Id<"families">[] = [];
  for (let i = 0; i < uniqueFamilyIds.length; i += 1) {
    const family = familyDocs[i];
    if (family && family.schoolId === schoolId) {
      validFamilyIds.push(uniqueFamilyIds[i]);
    }
  }

  const familyParentIds = new Map<Id<"families">, Id<"users">[]>();
  let totalLinks = 0;
  const FAMILY_BATCH_SIZE = 32;
  for (let start = 0; start < validFamilyIds.length; start += FAMILY_BATCH_SIZE) {
    const batchIds = validFamilyIds.slice(start, start + FAMILY_BATCH_SIZE);
    const batchLinks = await Promise.all(
      batchIds.map((familyId) =>
        ctx.db
          .query("familyMembers")
          .withIndex("by_family", (q) => q.eq("familyId", familyId))
          .take(MAX_LINKS_PER_FAMILY + 1),
      ),
    );
    for (let i = 0; i < batchIds.length; i += 1) {
      const links = batchLinks[i];
      totalLinks += links.length;
      if (links.length > MAX_LINKS_PER_FAMILY || totalLinks > MAX_FAMILY_LINKS) {
        return { status: "limit_reached" };
      }
      familyParentIds.set(
        batchIds[i],
        links.filter((link) => link.schoolId === schoolId).map((link) => link.parentUserId),
      );
    }
  }

  const allParentIds = [...new Set([...familyParentIds.values()].flat())];
  const parentDocs = await Promise.all(allParentIds.map((id) => ctx.db.get(id)));
  const activeParents = new Map<Id<"users">, Doc<"users">>();
  for (const parent of parentDocs) {
    if (!parent || parent.schoolId !== schoolId || parent.role !== "parent" || parent.isArchived) continue;
    activeParents.set(parent._id, parent);
  }

  const map = new Map<Id<"students">, StudentReachability>();
  for (const student of students) {
    const parentIds = student.familyId ? familyParentIds.get(student.familyId) ?? [] : [];
    const linkedParents = parentIds
      .map((id) => activeParents.get(id))
      .filter((parent): parent is Doc<"users"> => parent !== undefined);
    const withLinkedParent = linkedParents.length > 0;
    const withDeliverableEmail = linkedParents.some((parent) =>
      Boolean(normalizeDeliverableEmail(parent.email)),
    );
    const withActivePortalAccount = linkedParents.some((parent) => hasActivePortalCredentials(parent));
    map.set(student._id, {
      withLinkedParent,
      withDeliverableEmail,
      withActivePortalAccount,
      reachableForReminder: withDeliverableEmail || withActivePortalAccount,
    });
  }
  return { status: "available", map };
}

async function resolveActiveClassStudents(
  ctx: ReadCtx,
  args: {
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    session: Doc<"academicSessions">;
    sessionPhase: SessionPhase;
    termId?: Id<"academicTerms">;
    allowGraduatedInSession?: boolean;
  },
): Promise<{ status: "available"; students: Doc<"students">[] } | { status: "limit_reached" }> {
  if (args.sessionPhase === "historical") {
    const [incoming, outgoing, graduations, selections, issuedCards, issuedNarratives] =
      await Promise.all([
        ctx.db
          .query("studentPromotions")
          .withIndex("by_to_class_and_to_session", (q) =>
            q.eq("toClassId", args.classId).eq("toSessionId", args.session._id),
          )
          .take(MAX_CLASS_ROSTER + 1),
        ctx.db
          .query("studentPromotions")
          .withIndex("by_from_class_and_from_session", (q) =>
            q.eq("fromClassId", args.classId).eq("fromSessionId", args.session._id),
          )
          .take(MAX_CLASS_ROSTER + 1),
        ctx.db
          .query("studentGraduations")
          .withIndex("by_class_and_session", (q) =>
            q.eq("classId", args.classId).eq("sessionId", args.session._id),
          )
          .take(MAX_CLASS_ROSTER + 1),
        ctx.db
          .query("studentSubjectSelections")
          .withIndex("by_class_and_session", (q) =>
            q.eq("classId", args.classId).eq("sessionId", args.session._id),
          )
          .take(MAX_CLASS_SUBJECT_SELECTIONS + 1),
        args.termId
          ? ctx.db
              .query("issuedReportCards")
              .withIndex("by_class_and_session_and_term", (q) =>
                q
                  .eq("classId", args.classId)
                  .eq("sessionId", args.session._id)
                  .eq("termId", args.termId!),
              )
              .filter(q => q.neq(q.field("releaseKind"), "midterm_ca"))
              .take(MAX_CLASS_ROSTER * 3 + 1)
          : Promise.resolve([]),
        args.termId
          ? ctx.db
              .query("issuedNarrativeReports")
              .withIndex("by_classId_and_sessionId_and_termId", (q) =>
                q
                  .eq("classId", args.classId)
                  .eq("sessionId", args.session._id)
                  .eq("termId", args.termId!),
              )
              .take(MAX_CLASS_ROSTER + 1)
          : Promise.resolve([]),
      ]);
    if (
      incoming.length > MAX_CLASS_ROSTER ||
      outgoing.length > MAX_CLASS_ROSTER ||
      graduations.length > MAX_CLASS_ROSTER ||
      selections.length > MAX_CLASS_SUBJECT_SELECTIONS ||
      issuedCards.length > MAX_CLASS_ROSTER * 3 ||
      issuedNarratives.length > MAX_CLASS_ROSTER
    ) {
      return { status: "limit_reached" };
    }

    const directEvidenceIds = new Set<Id<"students">>();
    for (const promo of outgoing) {
      if (promo.schoolId === args.schoolId) directEvidenceIds.add(promo.studentId);
    }
    for (const grad of graduations) {
      if (grad.schoolId === args.schoolId) directEvidenceIds.add(grad.studentId);
    }
    for (const sel of selections) {
      if (sel.schoolId === args.schoolId) directEvidenceIds.add(sel.studentId);
    }
    for (const card of issuedCards) {
      if (card.schoolId === args.schoolId && card.supersededByReportCardId === undefined) {
        directEvidenceIds.add(card.studentId);
      }
    }
    for (const report of issuedNarratives) {
      if (report.schoolId === args.schoolId) directEvidenceIds.add(report.studentId);
    }

    const candidateIds = new Set<Id<"students">>(directEvidenceIds);
    for (const promo of incoming) {
      if (promo.schoolId === args.schoolId) candidateIds.add(promo.studentId);
    }
    if (candidateIds.size > MAX_CLASS_ROSTER) return { status: "limit_reached" };

    const docs = await Promise.all([...candidateIds].map((id) => ctx.db.get(id)));
    const students: Doc<"students">[] = [];
    const incomingOnly: Doc<"students">[] = [];
    for (const student of docs) {
      if (!student || student.schoolId !== args.schoolId || student.isArchived) continue;
      if (directEvidenceIds.has(student._id)) {
        students.push(student);
      } else {
        incomingOnly.push(student);
      }
    }
    const sessionCache: AcademicSessionCache = new Map([
      [String(args.session._id), Promise.resolve(args.session)],
    ]);
    const promoChecks = await Promise.all(
      incomingOnly.map(async (student) => {
        const promosToSession = await ctx.db
          .query("studentPromotions")
          .withIndex("by_student_and_to_session", (q) =>
            q.eq("studentId", student._id).eq("toSessionId", args.session._id),
          )
          .take(101);
        if (promosToSession.length > 100) return "limit_reached" as const;
        const latest = promosToSession
          .filter((p) => p.schoolId === args.schoolId)
          .sort((a, b) => b.createdAt - a.createdAt)[0];
        if (
          latest &&
          latest.toClassId === args.classId &&
          !(await isStudentPromotionSupersededByDeparture(ctx, latest, {
            targetSession: args.session,
            sessionCache,
          }))
        ) {
          return student;
        }
        return null;
      }),
    );
    for (const result of promoChecks) {
      if (result === "limit_reached") return { status: "limit_reached" };
      if (result) students.push(result);
    }
    return { status: "available", students };
  }

  const [current, incoming] = await Promise.all([
    args.sessionPhase === "active"
      ? ctx.db
          .query("students")
          .withIndex("by_school_and_class", (q) =>
            q.eq("schoolId", args.schoolId).eq("classId", args.classId),
          )
          .take(MAX_CLASS_ROSTER + 1)
      : Promise.resolve([]),
    ctx.db
      .query("studentPromotions")
      .withIndex("by_to_class_and_to_session", (q) =>
        q.eq("toClassId", args.classId).eq("toSessionId", args.session._id),
      )
      .take(MAX_CLASS_ROSTER + 1),
  ]);
  if (current.length > MAX_CLASS_ROSTER || incoming.length > MAX_CLASS_ROSTER) {
    return { status: "limit_reached" };
  }
  const byId = new Map<Id<"students">, Doc<"students">>();
  for (const student of current) byId.set(student._id, student);
  const missingIds: Id<"students">[] = [];
  for (const promo of incoming) {
    if (promo.schoolId === args.schoolId && !byId.has(promo.studentId)) {
      missingIds.push(promo.studentId);
    }
  }
  if (byId.size + missingIds.length > MAX_CLASS_ROSTER) return { status: "limit_reached" };
  for (const student of await Promise.all(missingIds.map((id) => ctx.db.get(id)))) {
    if (student && student.schoolId === args.schoolId) byId.set(student._id, student);
  }
  const eligible = [...byId.values()].flatMap((student) => {
    const graduatedInSession = args.allowGraduatedInSession === true && args.sessionPhase === "active" &&
      !student.isArchived && isGraduatedInClassForSession(student, args.classId, args.session._id);
    return isCurrentEnrollment(student) || graduatedInSession ? [{ student, graduatedInSession }] : [];
  });
  const users = await Promise.all(eligible.map(({ student }) => ctx.db.get(student.userId)));
  const sessionCache: AcademicSessionCache = new Map([
    [String(args.session._id), Promise.resolve(args.session)],
  ]);
  const checked = await Promise.all(
    eligible.map(async ({ student, graduatedInSession }, i) => {
      const user = users[i];
      if (!user || !isActiveStudentUser(user, args.schoolId)) return null;
      if (graduatedInSession) return student;
      const latestPromo = await studentPromotionContext(ctx, {
        student,
        schoolId: args.schoolId,
        sessionId: args.session._id,
        targetSession: args.session,
        sessionCache,
      });
      if (latestPromo) {
        return latestPromo.schoolId === args.schoolId && latestPromo.toClassId === args.classId
          ? student
          : null;
      }
      return args.sessionPhase === "active" && student.classId === args.classId ? student : null;
    }),
  );
  const active = checked.filter((student): student is Doc<"students"> => student !== null);
  return { status: "available", students: active };
}

type EvaluatedClassEngagement =
  | {
      status: "not_released";
      reportKind: "graded" | "narrative";
      publication: null;
      summary: EngagementSummary;
      rows: EngagementRow[];
      reachability: Map<Id<"students">, StudentReachability>;
    }
  | {
      status: "limit_reached";
      reportKind: "graded" | "narrative";
      publication: Doc<"classResultPublications"> | null;
      summary: EngagementSummary;
      rows: EngagementRow[];
      reachability: Map<Id<"students">, StudentReachability>;
    }
  | {
      status: "available";
      reportKind: "graded" | "narrative";
      publication: Doc<"classResultPublications"> | null;
      summary: EngagementSummary;
      rows: EngagementRow[];
      reachability: Map<Id<"students">, StudentReachability>;
    };

async function evaluateClassEngagement(
  ctx: ReadCtx,
  args: {
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
    now?: number;
  },
): Promise<EvaluatedClassEngagement> {
  const modeRow = await ctx.db
    .query("classSessionReportModes")
    .withIndex("by_classId_and_sessionId", (q) =>
      q.eq("classId", args.classId).eq("sessionId", args.sessionId),
    )
    .unique();
  const reportKind: "graded" | "narrative" =
    modeRow?.schoolId === args.schoolId && modeRow.mode === "narrative" ? "narrative" : "graded";

  let publication: Doc<"classResultPublications"> | null = null;
  const releasedStudentIds: Id<"students">[] = [];
  const excludedStudentIds: Id<"students">[] = [];

  if (reportKind === "graded") {
    publication = await publicationFor(ctx, args);
    if (!publication || !isReleasedPublication(publication)) {
      return {
        status: "not_released",
        reportKind,
        publication: null,
        summary: emptyEngagementSummary,
        rows: [],
        reachability: new Map(),
      };
    }
    const [inclusions, exclusions] = await Promise.all([
      ctx.db
        .query("classResultPublicationStudents")
        .withIndex("by_publication_and_student", (q) => q.eq("publicationId", publication!._id))
        .take(MAX_CLASS_ROSTER + 1),
      ctx.db
        .query("classResultExclusions")
        .withIndex("by_school_and_session_and_term_and_class", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId)
            .eq("classId", args.classId),
        )
        .filter(q => q.neq(q.field("releaseKind"), "midterm_ca"))
        .take(MAX_EXCLUSIONS + 1),
    ]);
    if (inclusions.length > MAX_CLASS_ROSTER || exclusions.length > MAX_EXCLUSIONS) {
      return {
        status: "limit_reached",
        reportKind,
        publication,
        summary: emptyEngagementSummary,
        rows: [],
        reachability: new Map(),
      };
    }
    const releasedSet = new Set<Id<"students">>();
    for (const row of inclusions) {
      if (!releasedSet.has(row.studentId)) {
        releasedSet.add(row.studentId);
        releasedStudentIds.push(row.studentId);
      }
    }
    const excludedSet = new Set<Id<"students">>();
    for (const ex of exclusions) {
      if (
        isActiveExclusion(ex) &&
        exclusionFrozenFor(ex, publication) &&
        !releasedSet.has(ex.studentId) &&
        !excludedSet.has(ex.studentId)
      ) {
        excludedSet.add(ex.studentId);
        excludedStudentIds.push(ex.studentId);
      }
    }
  } else {
    const narratives = await ctx.db
      .query("issuedNarrativeReports")
      .withIndex("by_classId_and_sessionId_and_termId", (q) =>
        q.eq("classId", args.classId).eq("sessionId", args.sessionId).eq("termId", args.termId),
      )
      .take(MAX_CLASS_ROSTER + 1);
    if (narratives.length > MAX_CLASS_ROSTER) {
      return {
        status: "limit_reached",
        reportKind,
        publication: null,
        summary: emptyEngagementSummary,
        rows: [],
        reachability: new Map(),
      };
    }
    const releasedSet = new Set<Id<"students">>();
    for (const report of narratives) {
      if (report.schoolId !== args.schoolId) continue;
      if (!releasedSet.has(report.studentId)) {
        releasedSet.add(report.studentId);
        releasedStudentIds.push(report.studentId);
      }
    }
    if (!releasedStudentIds.length) {
      return {
        status: "not_released",
        reportKind,
        publication: null,
        summary: emptyEngagementSummary,
        rows: [],
        reachability: new Map(),
      };
    }
  }

  const [receipts, reminders] = await Promise.all([
    ctx.db
      .query("resultViewReceipts")
      .withIndex("by_school_class_term", (q) =>
        q
          .eq("schoolId", args.schoolId)
          .eq("classId", args.classId)
          .eq("sessionId", args.sessionId)
          .eq("termId", args.termId),
      )
      .take(MAX_CLASS_RECEIPTS + 1),
    ctx.db
      .query("resultReminderNotices")
      .withIndex("by_school_class_term", (q) =>
        q
          .eq("schoolId", args.schoolId)
          .eq("classId", args.classId)
          .eq("sessionId", args.sessionId)
          .eq("termId", args.termId),
      )
      .take(MAX_CLASS_ROSTER + 1),
  ]);
  if (receipts.length > MAX_CLASS_RECEIPTS || reminders.length > MAX_CLASS_ROSTER) {
    return {
      status: "limit_reached",
      reportKind,
      publication,
      summary: emptyEngagementSummary,
      rows: [],
      reachability: new Map(),
    };
  }

  const allStudentIds = [...releasedStudentIds, ...excludedStudentIds];
  const rawStudentDocs = await Promise.all(allStudentIds.map((id) => ctx.db.get(id)));
  const studentUsers = await Promise.all(
    rawStudentDocs.map((doc) =>
      doc && doc.schoolId === args.schoolId ? ctx.db.get(doc.userId) : Promise.resolve(null),
    ),
  );
  const activeStudentIdSet = new Set<Id<"students">>();
  const activeStudentDocs: Doc<"students">[] = [];
  for (let i = 0; i < rawStudentDocs.length; i += 1) {
    const doc = rawStudentDocs[i];
    const user = studentUsers[i];
    if (!doc || doc.schoolId !== args.schoolId) continue;
    if (!doc.isArchived && user && isActiveStudentUser(user, args.schoolId)) {
      activeStudentIdSet.add(doc._id);
      activeStudentDocs.push(doc);
    }
  }
  const reachabilityResult = await resolveStudentReachabilityMap(
    ctx,
    args.schoolId,
    activeStudentDocs,
  );
  if (reachabilityResult.status === "limit_reached") {
    return {
      status: "limit_reached",
      reportKind,
      publication,
      summary: emptyEngagementSummary,
      rows: [],
      reachability: new Map(),
    };
  }

  const receiptsByStudent = new Map<Id<"students">, Doc<"resultViewReceipts">[]>();
  for (const receipt of receipts) {
    const list = receiptsByStudent.get(receipt.studentId);
    if (list) list.push(receipt);
    else receiptsByStudent.set(receipt.studentId, [receipt]);
  }
  const reminderByStudent = new Map<Id<"students">, Doc<"resultReminderNotices">>();
  for (const notice of reminders) {
    reminderByStudent.set(notice.studentId, notice);
  }

  const rows: EngagementRow[] = [];
  let parentOpenedCount = 0;
  let studentOnlyOpenedCount = 0;
  let printedCount = 0;
  let unopenedCount = 0;
  let reachableUnopenedCount = 0;

  for (const studentId of releasedStudentIds) {
    const studentReceipts = receiptsByStudent.get(studentId) ?? [];
    const parentReceipts = studentReceipts.filter((r) => r.viewerRole === "parent");
    const studentReceiptsOnly = studentReceipts.filter((r) => r.viewerRole === "student");

    const parentOpened = parentReceipts.length > 0;
    const studentViewed = studentReceiptsOnly.length > 0;
    const firstParentViewedAt = parentOpened
      ? Math.min(...parentReceipts.map((r) => r.firstViewedAt))
      : null;
    const lastParentViewedAt = parentOpened
      ? Math.max(...parentReceipts.map((r) => r.lastViewedAt))
      : null;
    const parentViewCount = parentReceipts.reduce((sum, r) => sum + r.viewCount, 0);
    const printedTimes = parentReceipts
      .map((r) => r.lastPrintedAt)
      .filter((ts): ts is number => ts !== undefined);
    const lastPrintedAt = printedTimes.length ? Math.max(...printedTimes) : null;
    const printCount = parentReceipts.reduce((sum, r) => sum + r.printCount, 0);

    const notice = reminderByStudent.get(studentId);
    const reminderCount = notice?.reminderCount ?? 0;
    const lastRemindedAt = notice?.lastRemindedAt ?? null;
    const isStudentActive = activeStudentIdSet.has(studentId);
    const reach = isStudentActive ? reachabilityResult.map.get(studentId) : undefined;
    const reachableParent = Boolean(reach?.reachableForReminder);

    let remindBlockedReason: RemindBlockedReason = null;
    if (parentOpened) {
      remindBlockedReason = "already_opened";
    } else if (!isStudentActive) {
      remindBlockedReason = "excluded";
    } else if (!reachableParent) {
      remindBlockedReason = "no_reachable_parent";
    } else if (reminderCount >= MAX_REMINDERS_PER_TERM) {
      remindBlockedReason = "cap_reached";
    } else if (
      lastRemindedAt !== null &&
      (args.now === undefined || lastRemindedAt + REMINDER_COOLDOWN_MS > args.now)
    ) {
      remindBlockedReason = "cooldown";
    }

    if (parentOpened) {
      parentOpenedCount += 1;
      if (printCount > 0) printedCount += 1;
    } else {
      unopenedCount += 1;
      if (studentViewed) studentOnlyOpenedCount += 1;
      if (reachableParent) reachableUnopenedCount += 1;
    }

    rows.push({
      studentId,
      parentOpened,
      firstParentViewedAt,
      lastParentViewedAt,
      parentViewCount,
      studentViewed,
      lastPrintedAt,
      printCount,
      reminderCount,
      lastRemindedAt,
      canRemind: remindBlockedReason === null,
      remindBlockedReason,
    });
  }

  for (const studentId of excludedStudentIds) {
    const notice = reminderByStudent.get(studentId);
    rows.push({
      studentId,
      parentOpened: false,
      firstParentViewedAt: null,
      lastParentViewedAt: null,
      parentViewCount: 0,
      studentViewed: false,
      lastPrintedAt: null,
      printCount: 0,
      reminderCount: notice?.reminderCount ?? 0,
      lastRemindedAt: notice?.lastRemindedAt ?? null,
      canRemind: false,
      remindBlockedReason: "excluded",
    });
  }

  const releasedCount = releasedStudentIds.length;
  const openRatePercent =
    releasedCount > 0 ? Math.round((parentOpenedCount / releasedCount) * 100) : null;

  return {
    status: "available",
    reportKind,
    publication,
    summary: {
      releasedCount,
      parentOpenedCount,
      studentOnlyOpenedCount,
      printedCount,
      unopenedCount,
      openRatePercent,
      reachableUnopenedCount,
    },
    rows,
    reachability: reachabilityResult.map,
  };
}

function selectReminderTargets(
  evaluation: Extract<EvaluatedClassEngagement, { status: "available" }>,
  requestedStudentIds?: Id<"students">[],
) {
  const rowByStudent = new Map<Id<"students">, EngagementRow>();
  for (const row of evaluation.rows) rowByStudent.set(row.studentId, row);

  const skippedCounts = emptySkippedCounts();
  const eligibleStudentIds: Id<"students">[] = [];
  let portalOnlyStudentCount = 0;

  const targetIds = requestedStudentIds
    ? [...new Set(requestedStudentIds)]
    : evaluation.rows.map((row) => row.studentId);

  if (targetIds.length > MAX_CLASS_ROSTER) {
    throw new ConvexError(`Select at most ${MAX_CLASS_ROSTER} students per reminder batch.`);
  }

  for (const studentId of targetIds) {
    const row = rowByStudent.get(studentId);
    if (!row) {
      skippedCounts.excluded += 1;
      continue;
    }
    if (row.canRemind) {
      eligibleStudentIds.push(studentId);
      const reach = evaluation.reachability.get(studentId);
      if (reach && !reach.withDeliverableEmail && reach.withActivePortalAccount) {
        portalOnlyStudentCount += 1;
      }
      continue;
    }
    switch (row.remindBlockedReason) {
      case "already_opened":
        skippedCounts.alreadyOpened += 1;
        break;
      case "cooldown":
        skippedCounts.cooldown += 1;
        break;
      case "cap_reached":
        skippedCounts.capReached += 1;
        break;
      case "no_reachable_parent":
        skippedCounts.noReachableParent += 1;
        break;
      case "excluded":
      case "not_released":
      default:
        skippedCounts.excluded += 1;
        break;
    }
  }

  return { eligibleStudentIds, portalOnlyStudentCount, skippedCounts };
}

export const getClassResultEngagement = query({
  args: {
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, args.schoolId, [
      "academic.report_cards.preview",
      "academic.report_cards.publish_final",
    ]);
    const now = validateOptionalNow(args.now);
    await assertSchoolClassPeriod(ctx, args);
    const evaluation = await evaluateClassEngagement(ctx, { ...args, now });
    return {
      status: evaluation.status,
      summary: evaluation.summary,
      rows: evaluation.rows,
    };
  },
});

export const previewResultReminder = query({
  args: {
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    studentIds: v.optional(v.array(v.id("students"))),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, args.schoolId, "academic.report_cards.publish_final");
    const now = validateOptionalNow(args.now);
    const { school } = await assertSchoolClassPeriod(ctx, args);
    const sampleSubject = prepareCommsTemplate(school, "result_reminder", false).subject;

    const evaluation = await evaluateClassEngagement(ctx, {
      schoolId: args.schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
      now,
    });
    if (evaluation.status !== "available") {
      return {
        eligibleStudentCount: 0,
        emailRecipientCount: 0,
        portalOnlyStudentCount: 0,
        skippedCounts: emptySkippedCounts(),
        sampleSubject,
        cooldownHours: REMINDER_COOLDOWN_HOURS,
        maxRemindersPerTerm: MAX_REMINDERS_PER_TERM,
      };
    }

    const { eligibleStudentIds, portalOnlyStudentCount, skippedCounts } = selectReminderTargets(
      evaluation,
      args.studentIds,
    );
    const audience = eligibleStudentIds.length
      ? await resolveParentAudience(ctx, args.schoolId, {
          kind: "students",
          studentIds: eligibleStudentIds,
        })
      : { recipients: [] };

    return {
      eligibleStudentCount: eligibleStudentIds.length,
      emailRecipientCount: audience.recipients.length,
      portalOnlyStudentCount,
      skippedCounts,
      sampleSubject,
      cooldownHours: REMINDER_COOLDOWN_HOURS,
      maxRemindersPerTerm: MAX_REMINDERS_PER_TERM,
    };
  },
});

export const sendResultReminders = mutation({
  args: {
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    studentIds: v.optional(v.array(v.id("students"))),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, args.schoolId, "academic.report_cards.publish_final");
    if (!actor.userId) {
      throw new ConvexError("School staff user account is required to send result reminders.");
    }
    const idempotencyKey = args.idempotencyKey.trim();
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw new ConvexError("Provide an idempotencyKey between 1 and 128 characters.");
    }

    await assertSchoolClassPeriod(ctx, args);
    const normalizedStudentIds = args.studentIds
      ? [...new Set(args.studentIds)].sort()
      : undefined;
    const intentDigest = await digestText(
      JSON.stringify([
        args.schoolId,
        args.classId,
        args.sessionId,
        args.termId,
        normalizedStudentIds ?? "ALL",
      ]),
    );

    const existingBatch = await ctx.db
      .query("resultReminderBatches")
      .withIndex("by_school_and_idempotency_key", (q) =>
        q.eq("schoolId", args.schoolId).eq("idempotencyKey", idempotencyKey),
      )
      .unique();
    if (existingBatch) {
      if (existingBatch.intentDigest !== intentDigest) {
        throw new ConvexError("Idempotency key was already used for a different reminder request.");
      }
      return {
        replayed: true,
        remindedStudentCount: existingBatch.remindedStudentCount,
        emailCampaignId: existingBatch.emailCampaignId ?? null,
        skippedCounts: existingBatch.skippedCounts,
      };
    }

    const now = Date.now();
    const evaluation = await evaluateClassEngagement(ctx, {
      schoolId: args.schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
      now,
    });
    if (evaluation.status === "not_released") {
      throw new ConvexError("Class results are not released yet.");
    }
    if (evaluation.status === "limit_reached") {
      throw new ConvexError("Class roster exceeds atomic reminder bounds.");
    }

    const { eligibleStudentIds, skippedCounts } = selectReminderTargets(
      evaluation,
      normalizedStudentIds,
    );

    const upsertedNoticeIds: Id<"resultReminderNotices">[] = [];
    for (const studentId of eligibleStudentIds) {
      const existingNotice = await ctx.db
        .query("resultReminderNotices")
        .withIndex("by_school_term_student", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId)
            .eq("studentId", studentId),
        )
        .unique();
      if (existingNotice) {
        await ctx.db.patch(existingNotice._id, {
          classId: args.classId,
          reportKind: evaluation.reportKind,
          reminderCount: existingNotice.reminderCount + 1,
          lastRemindedAt: now,
          lastSentByUserId: actor.userId,
          ...(actor.personId ? { lastSentByPersonId: actor.personId } : {}),
          lastIdempotencyKey: idempotencyKey,
          clearedAt: undefined,
        });
        upsertedNoticeIds.push(existingNotice._id);
      } else {
        const noticeId = await ctx.db.insert("resultReminderNotices", {
          schoolId: args.schoolId,
          sessionId: args.sessionId,
          termId: args.termId,
          classId: args.classId,
          studentId,
          reportKind: evaluation.reportKind,
          reminderCount: 1,
          lastRemindedAt: now,
          lastSentByUserId: actor.userId,
          ...(actor.personId ? { lastSentByPersonId: actor.personId } : {}),
          lastIdempotencyKey: idempotencyKey,
        });
        upsertedNoticeIds.push(noticeId);
      }
    }

    let emailCampaignId: Id<"commsCampaigns"> | null = null;
    if (eligibleStudentIds.length > 0) {
      const audience = await resolveParentAudience(ctx, args.schoolId, {
        kind: "students",
        studentIds: eligibleStudentIds,
      });
      if (audience.recipients.length > 0) {
        emailCampaignId = await enqueueParentCampaignHelper(ctx, {
          schoolId: args.schoolId,
          createdBy: actor.userId,
          triggerKind: "result_reminder",
          ...(evaluation.publication
            ? {
                sourceType: "classResultPublications",
                sourceId: String(evaluation.publication._id),
              }
            : {}),
          studentIds: eligibleStudentIds,
          scheduledFor: now,
          templateData: {
            reminderContext: {
              sessionId: String(args.sessionId),
              termId: String(args.termId),
              classId: String(args.classId),
              studentIds: eligibleStudentIds.map(String),
            },
          },
        });
        for (const noticeId of upsertedNoticeIds) {
          await ctx.db.patch(noticeId, { lastCampaignId: emailCampaignId });
        }
      }
    }

    await ctx.db.insert("resultReminderBatches", {
      schoolId: args.schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
      actorUserId: actor.userId,
      idempotencyKey,
      intentDigest,
      remindedStudentCount: eligibleStudentIds.length,
      ...(emailCampaignId ? { emailCampaignId } : {}),
      skippedCounts,
      createdAt: now,
    });

    const actorUser = await ctx.db.get(actor.userId);
    await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId,
      actorKind: "user",
      ...(actor.personId ? { actorPersonId: actor.personId } : {}),
      ...(actor.membershipId ? { actorMembershipId: actor.membershipId } : {}),
      actorEmailSnapshot: actorUser?.email ?? "unknown@school.local",
      module: "academic",
      action: "result_release.send_reminders",
      targetType: "classes",
      targetId: String(args.classId),
      outcome: "success",
      safeSummary: `Queued result reminders for ${eligibleStudentIds.length} students (email campaign: ${emailCampaignId ? "queued" : "none"}).`,
      afterSummary: `reminded=${eligibleStudentIds.length} skippedAlreadyOpened=${skippedCounts.alreadyOpened} skippedCooldown=${skippedCounts.cooldown} skippedCap=${skippedCounts.capReached} skippedExcluded=${skippedCounts.excluded} skippedNoParent=${skippedCounts.noReachableParent}`,
    });

    return {
      replayed: false,
      remindedStudentCount: eligibleStudentIds.length,
      emailCampaignId,
      skippedCounts,
    };
  },
});

export const getSchoolResultCloseoutSummary = query({
  args: {
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, args.schoolId, [
      "academic.report_cards.preview",
      "academic.report_cards.publish_final",
    ]);
    const [{ session }, activeSession] = await Promise.all([
      assertSchoolPeriod(ctx, args.schoolId, args.sessionId, args.termId),
      getActiveSession(ctx, args.schoolId),
    ]);
    const sessionPhase = classifySessionPhase(session, activeSession);

    const limitReachedResponse = {
      status: "limit_reached" as const,
      totals: {
        classCount: 0,
        studentCount: 0,
        certifiedCount: 0,
        releasedCount: 0,
        excludedCount: 0,
        parentOpenedCount: 0,
        openRatePercent: null as number | null,
      },
      classes: [] as Array<{
        classId: Id<"classes">;
        className: string;
        mode: "graded" | "narrative";
        studentCount: number;
        certifiedCount: number;
        excludedCount: number;
        releaseState: "not_released" | "scheduled" | "released" | "revoked";
        releasedAt: number | null;
        parentOpenedCount: number;
        openRatePercent: number | null;
      }>,
    };

    const [classRows, modeRows, publications, receipts, schoolExclusions] = await Promise.all([
      ctx.db
        .query("classes")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .take(MAX_CLASSES + 1),
      ctx.db
        .query("classSessionReportModes")
        .withIndex("by_schoolId_and_sessionId", (q) =>
          q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId),
        )
        .take(MAX_CLASS_MODES + 1),
      ctx.db
        .query("classResultPublications")
        .withIndex("by_school_and_session_and_term_and_class", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId),
        )
        .filter(q => q.neq(q.field("releaseKind"), "midterm_ca"))
        .take(MAX_PUBLICATIONS + 1),
      ctx.db
        .query("resultViewReceipts")
        .withIndex("by_school_session_term", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId),
        )
        .take(MAX_SCHOOL_RECEIPTS + 1),
      ctx.db
        .query("classResultExclusions")
        .withIndex("by_school_and_session_and_term_and_class", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId),
        )
        .filter(q => q.neq(q.field("releaseKind"), "midterm_ca"))
        .take(MAX_SCHOOL_EXCLUSIONS + 1),
    ]);

    if (
      classRows.length > MAX_CLASSES ||
      modeRows.length > MAX_CLASS_MODES ||
      publications.length > MAX_PUBLICATIONS ||
      receipts.length > MAX_SCHOOL_RECEIPTS ||
      schoolExclusions.length > MAX_SCHOOL_EXCLUSIONS
    ) {
      return limitReachedResponse;
    }

    const exclusionsByClass = new Map<Id<"classes">, Doc<"classResultExclusions">[]>();
    for (const exclusion of schoolExclusions) {
      const list = exclusionsByClass.get(exclusion.classId);
      if (list) list.push(exclusion);
      else exclusionsByClass.set(exclusion.classId, [exclusion]);
    }

    const activeClasses = classRows
      .filter((klass) => !klass.isArchived)
      .sort((a, b) => formatClassDisplayName(a).localeCompare(formatClassDisplayName(b)));

    const narrativeClassIds = new Set<Id<"classes">>();
    for (const mode of modeRows) {
      if (mode.sessionId === args.sessionId && mode.mode === "narrative") {
        narrativeClassIds.add(mode.classId);
      }
    }

    const pubByClass = new Map<
      Id<"classes">,
      {
        released: Doc<"classResultPublications"> | null;
        scheduled: Doc<"classResultPublications"> | null;
        revoked: Doc<"classResultPublications"> | null;
      }
    >();
    for (const pub of publications) {
      if (pub.sessionId !== args.sessionId || pub.termId !== args.termId) continue;
      const entry = pubByClass.get(pub.classId) ?? {
        released: null,
        scheduled: null,
        revoked: null,
      };
      if (pub.status === undefined || pub.status === "released") {
        if (!entry.released || pub.releasedAt > entry.released.releasedAt) entry.released = pub;
      } else if (pub.status === "scheduled") {
        if (!entry.scheduled || (pub.scheduledFor ?? 0) > (entry.scheduled.scheduledFor ?? 0)) {
          entry.scheduled = pub;
        }
      } else if (pub.status === "revoked") {
        if (!entry.revoked || (pub.revokedAt ?? 0) > (entry.revoked.revokedAt ?? 0)) {
          entry.revoked = pub;
        }
      }
      pubByClass.set(pub.classId, entry);
    }

    const parentOpenedByClass = new Map<Id<"classes">, Set<Id<"students">>>();
    for (const receipt of receipts) {
      if (receipt.viewerRole !== "parent") continue;
      let set = parentOpenedByClass.get(receipt.classId);
      if (!set) {
        set = new Set();
        parentOpenedByClass.set(receipt.classId, set);
      }
      set.add(receipt.studentId);
    }

    const classSummaries: typeof limitReachedResponse.classes = [];
    let totalStudents = 0;
    let totalCertified = 0;
    let totalReleased = 0;
    let totalExcluded = 0;
    let totalParentOpened = 0;

    const CLASS_BATCH_SIZE = 8;
    for (let start = 0; start < activeClasses.length; start += CLASS_BATCH_SIZE) {
      const batch = activeClasses.slice(start, start + CLASS_BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async (klass) => {
          const mode: "graded" | "narrative" = narrativeClassIds.has(klass._id)
            ? "narrative"
            : "graded";
          const openedInClass = parentOpenedByClass.get(klass._id) ?? new Set<Id<"students">>();
          const pubs = pubByClass.get(klass._id);

          if (mode === "narrative") {
            const [rosterResult, issued] = await Promise.all([
              resolveActiveClassStudents(ctx, {
                schoolId: args.schoolId,
                classId: klass._id,
                session,
                sessionPhase,
                termId: args.termId,
              }),
              ctx.db
                .query("issuedNarrativeReports")
                .withIndex("by_classId_and_sessionId_and_termId", (q) =>
                  q
                    .eq("classId", klass._id)
                    .eq("sessionId", args.sessionId)
                    .eq("termId", args.termId),
                )
                .take(MAX_CLASS_ROSTER + 1),
            ]);
            if (rosterResult.status === "limit_reached" || issued.length > MAX_CLASS_ROSTER) {
              return "limit_reached" as const;
            }
            const issuedStudents = new Set<Id<"students">>();
            let latestIssuedAt = 0;
            for (const row of issued) {
              if (row.schoolId !== args.schoolId) continue;
              issuedStudents.add(row.studentId);
              if (row.issuedAt > latestIssuedAt) latestIssuedAt = row.issuedAt;
            }
            const certifiedCount = issuedStudents.size;
            const releasedCount = issuedStudents.size;
            let parentOpenedCount = 0;
            let releaseState: "not_released" | "scheduled" | "released" | "revoked" = "not_released";
            let releasedAt: number | null = null;
            if (releasedCount > 0) {
              releaseState = "released";
              releasedAt = latestIssuedAt;
              for (const studentId of issuedStudents) {
                if (openedInClass.has(studentId)) parentOpenedCount += 1;
              }
            }
            return {
              summary: {
                classId: klass._id,
                className: formatClassDisplayName(klass),
                mode,
                studentCount: rosterResult.students.length,
                certifiedCount,
                excludedCount: 0,
                releaseState,
                releasedAt,
                parentOpenedCount,
                openRatePercent:
                  releasedCount > 0 ? Math.round((parentOpenedCount / releasedCount) * 100) : null,
              },
              releasedCount,
            };
          }

          const exclusions = exclusionsByClass.get(klass._id) ?? [];
          if (exclusions.length > MAX_EXCLUSIONS) {
            return "limit_reached" as const;
          }
          const [rosterResult, issuedCards, inclusions] = await Promise.all([
            resolveActiveClassStudents(ctx, {
              schoolId: args.schoolId,
              classId: klass._id,
              session,
              sessionPhase,
              termId: args.termId,
            }),
            ctx.db
              .query("issuedReportCards")
              .withIndex("by_class_and_session_and_term", (q) =>
                q
                  .eq("classId", klass._id)
                  .eq("sessionId", args.sessionId)
                  .eq("termId", args.termId),
              )
              .filter(q => q.neq(q.field("releaseKind"), "midterm_ca"))
              .take(MAX_CLASS_ROSTER * 3 + 1),
            pubs?.released
              ? ctx.db
                  .query("classResultPublicationStudents")
                  .withIndex("by_publication_and_student", (q) =>
                    q.eq("publicationId", pubs.released!._id),
                  )
                  .take(MAX_CLASS_ROSTER + 1)
              : Promise.resolve(null),
          ]);
          if (
            rosterResult.status === "limit_reached" ||
            issuedCards.length > MAX_CLASS_ROSTER * 3 ||
            (inclusions !== null && inclusions.length > MAX_CLASS_ROSTER)
          ) {
            return "limit_reached" as const;
          }

          const activeCertified = new Set<Id<"students">>();
          for (const card of issuedCards) {
            if (card.schoolId !== args.schoolId || card.supersededByReportCardId !== undefined) continue;
            activeCertified.add(card.studentId);
          }
          const certifiedCount = activeCertified.size;
          let releasedCount = 0;
          let excludedCount = 0;
          let parentOpenedCount = 0;
          let releaseState: "not_released" | "scheduled" | "released" | "revoked" = "not_released";
          let releasedAt: number | null = null;

          if (pubs?.released && inclusions !== null) {
            releaseState = "released";
            releasedAt = pubs.released.releasedAt;
            const releasedStudents = new Set<Id<"students">>();
            for (const inc of inclusions) releasedStudents.add(inc.studentId);
            releasedCount = releasedStudents.size;
            const frozenExcluded = new Set<Id<"students">>();
            for (const ex of exclusions) {
              if (
                isActiveExclusion(ex) &&
                exclusionFrozenFor(ex, pubs.released) &&
                !releasedStudents.has(ex.studentId)
              ) {
                frozenExcluded.add(ex.studentId);
              }
            }
            excludedCount = frozenExcluded.size;
            for (const studentId of releasedStudents) {
              if (openedInClass.has(studentId)) parentOpenedCount += 1;
            }
          } else {
            if (pubs?.scheduled) {
              releaseState = "scheduled";
              releasedAt = pubs.scheduled.scheduledFor ?? null;
            } else if (pubs?.revoked) {
              releaseState = "revoked";
              releasedAt = null;
            }
            const manualExcluded = new Set<Id<"students">>();
            for (const ex of exclusions) {
              if (isActiveExclusion(ex) && !isPolicyExclusion(ex)) {
                manualExcluded.add(ex.studentId);
              }
            }
            excludedCount = manualExcluded.size;
          }

          return {
            summary: {
              classId: klass._id,
              className: formatClassDisplayName(klass),
              mode,
              studentCount: rosterResult.students.length,
              certifiedCount,
              excludedCount,
              releaseState,
              releasedAt,
              parentOpenedCount,
              openRatePercent:
                releasedCount > 0 ? Math.round((parentOpenedCount / releasedCount) * 100) : null,
            },
            releasedCount,
          };
        }),
      );

      for (const item of batchResults) {
        if (item === "limit_reached") return limitReachedResponse;
        totalStudents += item.summary.studentCount;
        totalCertified += item.summary.certifiedCount;
        totalReleased += item.releasedCount;
        totalExcluded += item.summary.excludedCount;
        totalParentOpened += item.summary.parentOpenedCount;
        classSummaries.push(item.summary);
      }
    }

    return {
      status: "available" as const,
      totals: {
        classCount: classSummaries.length,
        studentCount: totalStudents,
        certifiedCount: totalCertified,
        releasedCount: totalReleased,
        excludedCount: totalExcluded,
        parentOpenedCount: totalParentOpened,
        openRatePercent:
          totalReleased > 0 ? Math.round((totalParentOpened / totalReleased) * 100) : null,
      },
      classes: classSummaries,
    };
  },
});

export const getScoreEntryCompletionProgress = query({
  args: {
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.optional(v.id("classes")),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, args.schoolId, [
      "academic.report_cards.preview",
      "academic.report_cards.publish_final",
      "academic.assessments.enter",
    ]);
    const canViewAllClasses =
      actor.isPlatformAdmin ||
      actor.effectiveCapabilities.some((cap) => {
        const normalized = normalizeCapability(cap);
        return (
          normalized === "academic.report_cards.preview" ||
          normalized === "academic.report_cards.publish_final"
        );
      });
    if (args.paginationOpts.numItems < 1 || args.paginationOpts.numItems > MAX_SCORE_PAGE_SIZE) {
      throw new ConvexError(`Select between 1 and ${MAX_SCORE_PAGE_SIZE} class subjects per page.`);
    }
    const [{ session }, activeSession] = await Promise.all([
      assertSchoolPeriod(ctx, args.schoolId, args.sessionId, args.termId),
      getActiveSession(ctx, args.schoolId),
    ]);
    const sessionPhase = classifySessionPhase(session, activeSession);
    if (args.classId) {
      const klass = await ctx.db.get(args.classId);
      if (!klass || klass.schoolId !== args.schoolId) {
        throw new ConvexError("Class not found in this school");
      }
    }

    const pageResult = args.classId
      ? await ctx.db
          .query("classSubjects")
          .withIndex("by_class", (q) => q.eq("classId", args.classId!))
          .paginate(args.paginationOpts)
      : await ctx.db
          .query("classSubjects")
          .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
          .paginate(args.paginationOpts);

    const progress = await readScoreEntryProgress(ctx, args, session, sessionPhase, pageResult.page, canViewAllClasses, actor.userId);
    return { ...pageResult, ...progress, isDone: progress.status === "limit_reached" || pageResult.isDone };
  },
});

// Callers authorize the input offerings before granting oversight access.
export async function readScoreEntryProgress(
  ctx: QueryCtx,
  args: { schoolId: Id<"schools">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms"> },
  session: Doc<"academicSessions">,
  sessionPhase: ReturnType<typeof classifySessionPhase>,
  offerings: Doc<"classSubjects">[],
  canViewAllClasses: boolean,
  userId?: Id<"users">,
) {
  const classCache = new Map<Id<"classes">, Doc<"classes"> | null>();
  const subjectCache = new Map<Id<"subjects">, Doc<"subjects"> | null>();
  const narrativeModeCache = new Map<Id<"classes">, boolean>();
  const umbrellaSubjectCache = new Map<Id<"classes">, Set<Id<"subjects">> | null>();
  const rosterCache = new Map<Id<"classes">, Set<Id<"students">> | null>();
  const selectionCache = new Map<
    Id<"classes">,
    {
      studentsWithAnySelection: Set<Id<"students">>;
      bySubject: Map<Id<"subjects">, Set<Id<"students">>>;
    } | null
  >();
  const assignmentsCache = new Map<Id<"classes">, Doc<"teacherAssignments">[]>();
  const teacherNameCache = new Map<Id<"users">, string | null>();

  const getTeacherName = async (teacherId: Id<"users">) => {
    if (teacherNameCache.has(teacherId)) return teacherNameCache.get(teacherId) ?? null;
    const teacher = await ctx.db.get(teacherId);
    const name =
      teacher && teacher.schoolId === args.schoolId && !teacher.isArchived
        ? getReadableUserName(teacher).displayName
        : null;
    teacherNameCache.set(teacherId, name);
    return name;
  };

  const page: Array<{
    classId: Id<"classes">;
    className: string;
    subjectId: Id<"subjects">;
    subjectName: string;
    teacherNames: string[];
    expectedStudentCount: number;
    recordedScoreCount: number;
    missingScoreCount: number;
    completionPercent: number | null;
    status: "complete" | "in_progress" | "not_started";
  }> = [];
  const limitReachedPage = () => ({
    status: "limit_reached" as const,
    page: [] as typeof page,
    summary: {
      pageIncompleteCount: 0,
    },
  });

  const schoolPageRows = offerings.filter((cs) => cs.schoolId === args.schoolId && !cs.inactive);
  const uniqueClassIds = [...new Set(schoolPageRows.map((cs) => cs.classId))];
  const uniqueSubjectIds = [...new Set(schoolPageRows.map((cs) => cs.subjectId))];

  const [classDocs, subjectDocs] = await Promise.all([
    Promise.all(uniqueClassIds.map((classId) => ctx.db.get(classId))),
    Promise.all(uniqueSubjectIds.map((subjectId) => ctx.db.get(subjectId))),
  ]);
  for (let i = 0; i < uniqueClassIds.length; i += 1) {
    classCache.set(uniqueClassIds[i], classDocs[i]);
  }
  for (let i = 0; i < uniqueSubjectIds.length; i += 1) {
    subjectCache.set(uniqueSubjectIds[i], subjectDocs[i]);
  }

  const activeClassIdsOnPage = uniqueClassIds.filter((classId) => {
    const klass = classCache.get(classId);
    return Boolean(klass && klass.schoolId === args.schoolId && !klass.isArchived);
  });
  const modeDocs = await Promise.all(
    activeClassIdsOnPage.map((classId) =>
      ctx.db
        .query("classSessionReportModes")
        .withIndex("by_classId_and_sessionId", (q) =>
          q.eq("classId", classId).eq("sessionId", args.sessionId),
        )
        .unique(),
    ),
  );
  for (let i = 0; i < activeClassIdsOnPage.length; i += 1) {
    const modeRow = modeDocs[i];
    narrativeModeCache.set(
      activeClassIdsOnPage[i],
      Boolean(modeRow && modeRow.schoolId === args.schoolId && modeRow.mode === "narrative"),
    );
  }

  const candidateRows = schoolPageRows.flatMap((cs) => {
    const klass = classCache.get(cs.classId);
    if (!klass || klass.schoolId !== args.schoolId || klass.isArchived) return [];
    if (narrativeModeCache.get(cs.classId)) return [];
    const subject = subjectCache.get(cs.subjectId);
    if (!subject || subject.schoolId !== args.schoolId || subject.isArchived) return [];
    return [{ cs, klass, subject }];
  });

  const candidateClassIds = [...new Set(candidateRows.map((entry) => entry.cs.classId))];
  await Promise.all(
    candidateClassIds.map(async (classId) => {
      const [aggs, classAssignments] = await Promise.all([
        ctx.db
          .query("classSubjectAggregations")
          .withIndex("by_class", (q) => q.eq("classId", classId))
          .take(MAX_CLASSES + 1),
        ctx.db
          .query("teacherAssignments")
          .withIndex("by_class", (q) => q.eq("classId", classId))
          .take(MAX_TEACHER_ASSIGNMENTS_PER_CLASS),
      ]);
      umbrellaSubjectCache.set(
        classId,
        aggs.length > MAX_CLASSES
          ? null
          : new Set(
              aggs
                .filter((agg) => agg.schoolId === args.schoolId && agg.isActive)
                .map((agg) => agg.umbrellaSubjectId),
            ),
      );
      assignmentsCache.set(classId, classAssignments);
    }),
  );

  const authorizedRows: Array<{
    cs: Doc<"classSubjects">;
    klass: Doc<"classes">;
    subject: Doc<"subjects">;
    teacherIdSet: Set<Id<"users">>;
  }> = [];
  for (const { cs, klass, subject } of candidateRows) {
    const umbrellaSubjects = umbrellaSubjectCache.get(cs.classId);
    if (!umbrellaSubjects) return limitReachedPage();
    if (umbrellaSubjects.has(cs.subjectId)) continue;
    const classAssignments = assignmentsCache.get(cs.classId) ?? [];
    const teacherIdSet = new Set<Id<"users">>();
    if (cs.teacherId) teacherIdSet.add(cs.teacherId);
    for (const assignment of classAssignments) {
      if (assignment.schoolId === args.schoolId && assignment.subjectId === cs.subjectId) {
        teacherIdSet.add(assignment.teacherId);
      }
    }
    if (
      !canViewAllClasses &&
      (!userId || (klass.formTeacherId !== userId && !teacherIdSet.has(userId)))
    ) {
      continue;
    }
    authorizedRows.push({ cs, klass, subject, teacherIdSet });
  }

  const authorizedClassIds = [...new Set(authorizedRows.map((entry) => entry.cs.classId))];
  await Promise.all(
    authorizedClassIds.map(async (classId) => {
      const [roster, selections] = await Promise.all([
        resolveActiveClassStudents(ctx, {
          schoolId: args.schoolId,
          classId,
          session,
          sessionPhase,
          termId: args.termId,
          allowGraduatedInSession: true,
        }),
        ctx.db
          .query("studentSubjectSelections")
          .withIndex("by_class_and_session", (q) =>
            q.eq("classId", classId).eq("sessionId", args.sessionId),
          )
          .take(MAX_CLASS_SUBJECT_SELECTIONS + 1),
      ]);
      const activeStudentIds =
        roster.status === "available"
          ? new Set(roster.students.map((student) => student._id))
          : null;
      rosterCache.set(classId, activeStudentIds);
      if (!activeStudentIds || selections.length > MAX_CLASS_SUBJECT_SELECTIONS) {
        selectionCache.set(classId, null);
      } else {
        const studentsWithAnySelection = new Set<Id<"students">>();
        const bySubject = new Map<Id<"subjects">, Set<Id<"students">>>();
        for (const sel of selections) {
          if (sel.schoolId !== args.schoolId || !activeStudentIds.has(sel.studentId)) continue;
          studentsWithAnySelection.add(sel.studentId);
          let set = bySubject.get(sel.subjectId);
          if (!set) {
            set = new Set();
            bySubject.set(sel.subjectId, set);
          }
          set.add(sel.studentId);
        }
        selectionCache.set(classId, { studentsWithAnySelection, bySubject });
      }
    }),
  );

  for (const { cs } of authorizedRows) {
    if (!rosterCache.get(cs.classId) || !selectionCache.get(cs.classId)) {
      return limitReachedPage();
    }
  }

  const uniqueTeacherIds = [
    ...new Set(authorizedRows.flatMap((entry) => [...entry.teacherIdSet])),
  ];
  await Promise.all(uniqueTeacherIds.map((teacherId) => getTeacherName(teacherId)));

  const sheetRecordsPerRow = await Promise.all(
    authorizedRows.map(({ cs }) =>
      ctx.db
        .query("assessmentRecords")
        .withIndex("by_sheet", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId)
            .eq("classId", cs.classId)
            .eq("subjectId", cs.subjectId),
        )
        .take(MAX_SHEET_RECORDS + 1),
    ),
  );

  for (let i = 0; i < authorizedRows.length; i += 1) {
    const { cs, klass, subject, teacherIdSet } = authorizedRows[i];
    const records = sheetRecordsPerRow[i];
    if (records.length > MAX_SHEET_RECORDS) {
      return limitReachedPage();
    }
    const activeStudentIds = rosterCache.get(cs.classId)!;
    const selectionsInfo = selectionCache.get(cs.classId)!;
    const explicitlySelected = selectionsInfo.bySubject.get(cs.subjectId);
    const expectedSet = new Set<Id<"students">>();
    for (const studentId of activeStudentIds) {
      if (
        explicitlySelected?.has(studentId) ||
        !selectionsInfo.studentsWithAnySelection.has(studentId)
      ) {
        expectedSet.add(studentId);
      }
    }

    const recordedStudents = new Set<Id<"students">>();
    for (const record of records) {
      if (expectedSet.has(record.studentId)) {
        recordedStudents.add(record.studentId);
      }
    }

    const teacherNames = [...teacherIdSet]
      .map((teacherId) => teacherNameCache.get(teacherId) ?? null)
      .filter((name): name is string => Boolean(name))
      .sort((a, b) => a.localeCompare(b));

    const expectedStudentCount = expectedSet.size;
    const recordedScoreCount = recordedStudents.size;
    const missingScoreCount = Math.max(0, expectedStudentCount - recordedScoreCount);
    const completionPercent =
      expectedStudentCount > 0
        ? Math.round((recordedScoreCount / expectedStudentCount) * 100)
        : null;
    const status: "complete" | "in_progress" | "not_started" =
      expectedStudentCount > 0 && missingScoreCount === 0
        ? "complete"
        : recordedScoreCount > 0
          ? "in_progress"
          : "not_started";

    page.push({
      classId: cs.classId,
      className: formatClassDisplayName(klass),
      subjectId: cs.subjectId,
      subjectName: subject.name,
      teacherNames,
      expectedStudentCount,
      recordedScoreCount,
      missingScoreCount,
      completionPercent,
      status,
    });
  }

  const pageIncompleteCount = page.filter((row) => row.status !== "complete").length;

  return {
    status: "available" as const,
    page,
    summary: {
      pageIncompleteCount,
    },
  };
}

export const getPortalReachabilitySummary = query({
  args: {
    schoolId: v.id("schools"),
    classId: v.optional(v.id("classes")),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, args.schoolId, [
      "academic.report_cards.preview",
      "enrollment.intakes.manage",
    ]);
    const school = await ctx.db.get(args.schoolId);
    if (!school || school.status !== "active") {
      throw new ConvexError("School not found");
    }

    const limitReachedResponse = {
      status: "limit_reached" as const,
      totalStudents: 0,
      withLinkedParent: 0,
      withDeliverableEmail: 0,
      withActivePortalAccount: 0,
      unreachableCount: 0,
      ...(args.classId
        ? {}
        : {
            byClass: [] as Array<{
              classId: Id<"classes">;
              className: string;
              totalStudents: number;
              reachableCount: number;
              unreachableCount: number;
            }>,
          }),
    };

    let rawStudents: Doc<"students">[];
    if (args.classId) {
      const klass = await ctx.db.get(args.classId);
      if (!klass || klass.schoolId !== args.schoolId || klass.isArchived) {
        throw new ConvexError("Class not found in this school");
      }
      rawStudents = await ctx.db
        .query("students")
        .withIndex("by_school_and_class", (q) =>
          q.eq("schoolId", args.schoolId).eq("classId", args.classId!),
        )
        .take(MAX_SCHOOL_STUDENTS + 1);
    } else {
      rawStudents = await ctx.db
        .query("students")
        .withIndex("by_school_and_archived", (q) =>
          q.eq("schoolId", args.schoolId).lt("isArchived", true),
        )
        .take(MAX_SCHOOL_STUDENTS + 1);
    }
    if (rawStudents.length > MAX_SCHOOL_STUDENTS) return limitReachedResponse;

    const enrolled = rawStudents.filter(isCurrentEnrollment);
    const studentUsers = await Promise.all(enrolled.map((student) => ctx.db.get(student.userId)));
    const activeStudents = enrolled.filter((_, index) => {
      const user = studentUsers[index];
      return Boolean(user && isActiveStudentUser(user, args.schoolId));
    });

    const reachResult = await resolveStudentReachabilityMap(ctx, args.schoolId, activeStudents);
    if (reachResult.status === "limit_reached") return limitReachedResponse;

    let withLinkedParent = 0;
    let withDeliverableEmail = 0;
    let withActivePortalAccount = 0;
    let unreachableCount = 0;
    const perClass = new Map<
      Id<"classes">,
      { totalStudents: number; reachableCount: number; unreachableCount: number }
    >();

    for (const student of activeStudents) {
      const reach = reachResult.map.get(student._id) ?? {
        withLinkedParent: false,
        withDeliverableEmail: false,
        withActivePortalAccount: false,
        reachableForReminder: false,
      };
      if (reach.withLinkedParent) withLinkedParent += 1;
      if (reach.withDeliverableEmail) withDeliverableEmail += 1;
      if (reach.withActivePortalAccount) withActivePortalAccount += 1;
      if (!reach.reachableForReminder) unreachableCount += 1;

      if (!args.classId) {
        const bucket = perClass.get(student.classId) ?? {
          totalStudents: 0,
          reachableCount: 0,
          unreachableCount: 0,
        };
        bucket.totalStudents += 1;
        if (reach.reachableForReminder) bucket.reachableCount += 1;
        else bucket.unreachableCount += 1;
        perClass.set(student.classId, bucket);
      }
    }

    if (args.classId) {
      return {
        status: "available" as const,
        totalStudents: activeStudents.length,
        withLinkedParent,
        withDeliverableEmail,
        withActivePortalAccount,
        unreachableCount,
      };
    }

    const classRows = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .take(MAX_CLASSES + 1);
    if (classRows.length > MAX_CLASSES) return limitReachedResponse;

    const byClass = classRows
      .filter((klass) => !klass.isArchived)
      .map((klass) => {
        const bucket = perClass.get(klass._id) ?? {
          totalStudents: 0,
          reachableCount: 0,
          unreachableCount: 0,
        };
        return {
          classId: klass._id,
          className: formatClassDisplayName(klass),
          ...bucket,
        };
      })
      .sort((a, b) => a.className.localeCompare(b.className));

    return {
      status: "available" as const,
      totalStudents: activeStudents.length,
      withLinkedParent,
      withDeliverableEmail,
      withActivePortalAccount,
      unreachableCount,
      byClass,
    };
  },
});
