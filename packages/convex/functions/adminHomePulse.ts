import { ConvexError, getDocumentSize, type Value } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { adminPath } from "./adminReadScope";
import { computeSchoolCommsHealthHelper, type SchoolCommsHealthSummary } from "./academic/comms";
import { DEFAULT_SCHOOL_TIMEZONE } from "./academic/emailSender";
import {
  exclusionFrozenFor,
  isActiveExclusion,
  isPolicyExclusion,
} from "./academic/resultPublication";

const MAX_CLASSES = 100;
const MAX_CLASS_MODES = 500;
const MAX_PUBLICATIONS = 500;
const MAX_CLASS_ROSTER = 200;
const MAX_SCHOOL_ROSTER_ROWS = 4_000;
const MAX_SCHOOL_RECEIPTS = 4_000;
const MAX_PUBLISHED_REPORTS = 1_000;
// One document can cross this budget by up to 1 MiB. Leave the rest of the
// 16 MiB transaction allowance for the other Home reads, including holds.
const MAX_ACADEMICS_READ_BYTES = 4 * 1024 * 1024;
const MAX_EXCLUSIONS = 750;
const MAX_ATTENDANCE_ROWS = 750;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type HomeQueueItem = {
  kind:
    | "profile_correction"
    | "student_transfer"
    | "leadership_alert"
    | "usage_exception";
  id: string;
  title: string;
  subtitle?: string;
  timestamp: number;
  href: string;
};

export async function pendingProfileCorrections(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  opts: { countLimit: number; queueLimit: number },
): Promise<{ count: number | null; items: HomeQueueItem[] }> {
  const rows = await ctx.db
    .query("profileCorrectionRequests")
    .withIndex("by_schoolId_and_state", (q) =>
      q.eq("schoolId", schoolId).eq("state", "requested"),
    )
    .order("desc")
    .take(opts.countLimit + 1);
  const overflowed = rows.length > opts.countLimit;
  return {
    count: overflowed ? null : rows.length,
    items: rows.slice(0, opts.queueLimit).map((row) => ({
      kind: "profile_correction" as const,
      id: row._id,
      title: "Review profile correction request",
      timestamp: row.updatedAt,
      href: adminPath("student-corrections"),
    })),
  };
}

export async function pendingStudentTransfers(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  opts: { countLimit: number; queueLimit: number },
): Promise<{ count: number | null; items: HomeQueueItem[] }> {
  const link = await ctx.db
    .query("schoolGroupBranches")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .unique();
  const group = link ? await ctx.db.get(link.groupId) : null;
  if (!group || group.status !== "active" || group.studentTransfersEnabled !== true) {
    return { count: 0, items: [] };
  }

  const [outgoing, incoming] = await Promise.all([
    ctx.db
      .query("studentTransfers")
      .withIndex("by_source_school_and_status", (q) =>
        q.eq("sourceSchoolId", schoolId).eq("status", "initiated"),
      )
      .order("desc")
      .take(opts.countLimit + 1),
    ctx.db
      .query("studentTransfers")
      .withIndex("by_destination_school_and_status", (q) =>
        q.eq("destinationSchoolId", schoolId).eq("status", "source_released"),
      )
      .order("desc")
      .take(opts.countLimit + 1),
  ]);

  const overflowed = outgoing.length > opts.countLimit || incoming.length > opts.countLimit;
  const byId = new Map<Id<"studentTransfers">, Doc<"studentTransfers">>();
  for (const row of outgoing.slice(0, opts.countLimit)) byId.set(row._id, row);
  for (const row of incoming.slice(0, opts.countLimit)) byId.set(row._id, row);
  const combined = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);

  return {
    count: overflowed ? null : combined.length,
    items: combined.slice(0, opts.queueLimit).map((transfer) => ({
      kind: "student_transfer" as const,
      id: transfer._id,
      title:
        transfer.sourceSchoolId === schoolId
          ? "Release outgoing student transfer"
          : "Review incoming student transfer",
      subtitle: transfer.studentName,
      timestamp: transfer.updatedAt,
      href: adminPath("student-transfers"),
    })),
  };
}

export async function pendingUsageExceptions(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  opts: { countLimit: number; queueLimit: number },
): Promise<{ count: number | null; items: HomeQueueItem[] }> {
  const requests = await ctx.db
    .query("usageExceptionRequests")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .order("desc")
    .take(opts.countLimit + 1);
  if (requests.length > opts.countLimit) {
    return { count: null, items: [] };
  }
  const decisions = await Promise.all(
    requests.map((request) =>
      ctx.db
        .query("usageExceptionDecisions")
        .withIndex("by_request", (q) => q.eq("requestId", request._id))
        .unique(),
    ),
  );
  const pending = requests.filter((_, index) => decisions[index] === null);
  return {
    count: pending.length,
    items: pending.slice(0, opts.queueLimit).map((request) => ({
      kind: "usage_exception" as const,
      id: request._id,
      title: "Usage allowance exception pending",
      subtitle: request.meterType,
      timestamp: request.requestedAt,
      href: adminPath("usage"),
    })),
  };
}

export async function activeTermResultHoldCount(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  term: Doc<"academicTerms">,
): Promise<number | null> {
  const [exclusions, publications] = await Promise.all([
    ctx.db
      .query("classResultExclusions")
      .withIndex("by_school_and_session_and_term_and_class", (q) =>
        q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id),
      )
      .filter(q => q.neq(q.field("releaseKind"), "midterm_ca"))
      .take(MAX_EXCLUSIONS + 1),
    ctx.db
      .query("classResultPublications")
      .withIndex("by_school_and_session_and_term_and_class", (q) =>
        q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id),
      )
      .filter(q => q.neq(q.field("releaseKind"), "midterm_ca"))
      .take(MAX_PUBLICATIONS + 1),
  ]);
  if (exclusions.length > MAX_EXCLUSIONS || publications.length > MAX_PUBLICATIONS) {
    return null;
  }

  const releasedPubByClass = new Map<Id<"classes">, Doc<"classResultPublications">>();
  for (const pub of publications) {
    if (pub.status !== undefined && pub.status !== "released") continue;
    const prev = releasedPubByClass.get(pub.classId);
    if (!prev || pub.releasedAt > prev.releasedAt) {
      releasedPubByClass.set(pub.classId, pub);
    }
  }

  const heldStudents = new Set<Id<"students">>();
  // A hold only needs the release evidence for this student, not the class roster. Read each
  // (publication, student) pair once and in parallel; the exclusion cap bounds the reads.
  const releaseEvidence = new Map<string, Promise<boolean>>();
  const evidenceChecks: Promise<void>[] = [];
  for (const ex of exclusions) {
    if (!isActiveExclusion(ex) || isPolicyExclusion(ex) || heldStudents.has(ex.studentId)) continue;
    const pub = releasedPubByClass.get(ex.classId);
    if (!pub) {
      heldStudents.add(ex.studentId);
      continue;
    }
    if (!exclusionFrozenFor(ex, pub)) continue;
    const key = `${pub._id}:${ex.studentId}`;
    let released = releaseEvidence.get(key);
    if (!released) {
      released = ctx.db.query("classResultPublicationStudents")
        .withIndex("by_publication_and_student", (q) => q.eq("publicationId", pub._id).eq("studentId", ex.studentId))
        .first()
        .then((inclusion) => inclusion?.schoolId === schoolId);
      releaseEvidence.set(key, released);
      evidenceChecks.push(released.then((isReleased) => {
        if (!isReleased) heldStudents.add(ex.studentId);
      }));
    }
  }
  await Promise.all(evidenceChecks);
  return heldStudents.size;
}

export type PublishedReportAveragePulse = {
  status: "available" | "none" | "limit_reached";
  averageScore: number | null;
  gradedReportCount: number;
};

export type CloseoutPulse = {
  status: "available" | "limit_reached";
  releasedClasses: number;
  totalClasses: number;
  parentOpenRatePercent: number | null;
};

export async function activeTermAcademicsPulse(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  term: Doc<"academicTerms"> | null,
): Promise<{
  publishedReportAverage: PublishedReportAveragePulse;
  closeoutPulse: CloseoutPulse;
}> {
  const limitReached = {
    publishedReportAverage: {
      status: "limit_reached" as const,
      averageScore: null,
      gradedReportCount: 0,
    },
    closeoutPulse: {
      status: "limit_reached" as const,
      releasedClasses: 0,
      totalClasses: 0,
      parentOpenRatePercent: null,
    },
  };

  let bytesRemaining = MAX_ACADEMICS_READ_BYTES;
  function withinReadBudget(row: Record<string, Value>) {
    bytesRemaining -= getDocumentSize(row);
    return bytesRemaining >= 0;
  }
  async function readRows<T extends Record<string, Value>>(query: AsyncIterable<T>, limit: number) {
    const rows: T[] = [];
    for await (const row of query) {
      if (bytesRemaining < 0 || !withinReadBudget(row) || rows.length === limit) return null;
      rows.push(row);
    }
    return rows;
  }

  const classRows = await readRows(ctx.db
    .query("classes")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId)), MAX_CLASSES);
  if (!classRows) return limitReached;
  const activeClasses = classRows.filter((klass) => !klass.isArchived);

  if (!term) {
    return {
      publishedReportAverage: { status: "none", averageScore: null, gradedReportCount: 0 },
      closeoutPulse: {
        status: "available",
        releasedClasses: 0,
        totalClasses: activeClasses.length,
        parentOpenRatePercent: null,
      },
    };
  }

  const [modeRows, publications, receipts] = await Promise.all([
    readRows(ctx.db
      .query("classSessionReportModes")
      .withIndex("by_schoolId_and_sessionId", (q) =>
        q.eq("schoolId", schoolId).eq("sessionId", term.sessionId),
      ), MAX_CLASS_MODES),
    readRows(ctx.db
      .query("classResultPublications")
      .withIndex("by_school_and_session_and_term_and_class", (q) =>
        q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id),
      ).filter(q => q.neq(q.field("releaseKind"), "midterm_ca")), MAX_PUBLICATIONS),
    readRows(ctx.db
      .query("resultViewReceipts")
      .withIndex("by_school_session_term", (q) =>
        q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id),
      ), MAX_SCHOOL_RECEIPTS),
  ]);
  if (!modeRows || !publications || !receipts) return limitReached;

  const narrativeClassIds = new Set<Id<"classes">>();
  for (const mode of modeRows) {
    if (mode.mode === "narrative") narrativeClassIds.add(mode.classId);
  }

  const releasedPubByClass = new Map<Id<"classes">, Doc<"classResultPublications">>();
  for (const pub of publications) {
    if (pub.status !== undefined && pub.status !== "released") continue;
    const prev = releasedPubByClass.get(pub.classId);
    if (!prev || pub.releasedAt > prev.releasedAt) {
      releasedPubByClass.set(pub.classId, pub);
    }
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

  let releasedClasses = 0;
  let totalReleasedStudents = 0;
  let totalParentOpened = 0;
  const releasedReportCardIds = new Set<Id<"issuedReportCards">>();
  let reportAverageLimitReached = false;
  let rosterRowsRead = 0;

  type ClassReadTask =
    | { kind: "narrative"; klass: Doc<"classes"> }
    | { kind: "graded"; klass: Doc<"classes">; pub: Doc<"classResultPublications"> };

  const classReadTasks: ClassReadTask[] = [];
  for (const klass of activeClasses) {
    if (narrativeClassIds.has(klass._id)) {
      classReadTasks.push({ kind: "narrative", klass });
    } else {
      const pub = releasedPubByClass.get(klass._id);
      if (pub) classReadTasks.push({ kind: "graded", klass, pub });
    }
  }

  // Group into bounded chunks (up to 10 classes per chunk, at most 4 narrative classes
  // per chunk because narrative snapshots carry full per-subject comments) so byte and
  // row budgets are checked between chunks and early exit bounds reads accurately.
  const CLASS_CHUNK_SIZE = 10;
  const MAX_CONCURRENT_NARRATIVE_CLASSES = 4;
  const chunks: ClassReadTask[][] = [];
  let currentChunk: ClassReadTask[] = [];
  let narrativeInChunk = 0;
  for (const task of classReadTasks) {
    const isNarrative = task.kind === "narrative";
    if (
      currentChunk.length >= CLASS_CHUNK_SIZE ||
      (isNarrative && narrativeInChunk >= MAX_CONCURRENT_NARRATIVE_CLASSES)
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      narrativeInChunk = 0;
    }
    currentChunk.push(task);
    if (isNarrative) narrativeInChunk += 1;
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  for (const chunk of chunks) {
    if (bytesRemaining < 0 || rosterRowsRead > MAX_SCHOOL_ROSTER_ROWS) {
      return limitReached;
    }
    let chunkLimitReached = false;
    const chunkResults = await Promise.all(
      chunk.map(async (task) => {
        if (task.kind === "narrative") {
          const students = new Set<Id<"students">>();
          const narratives = ctx.db
            .query("issuedNarrativeReports")
            .withIndex("by_classId_and_sessionId_and_termId", (q) =>
              q
                .eq("classId", task.klass._id)
                .eq("sessionId", term.sessionId)
                .eq("termId", term._id),
            );
          let classRowsRead = 0;
          for await (const row of narratives) {
            if (
              chunkLimitReached ||
              !withinReadBudget(row) ||
              ++classRowsRead > MAX_CLASS_ROSTER ||
              ++rosterRowsRead > MAX_SCHOOL_ROSTER_ROWS
            ) {
              chunkLimitReached = true;
              return null;
            }
            if (row.schoolId === schoolId) students.add(row.studentId);
          }
          return {
            kind: "narrative" as const,
            classId: task.klass._id,
            students,
          };
        }

        const inclusions: Doc<"classResultPublicationStudents">[] = [];
        const query = ctx.db
          .query("classResultPublicationStudents")
          .withIndex("by_publication_and_student", (q) =>
            q.eq("publicationId", task.pub._id),
          );
        let classRowsRead = 0;
        for await (const row of query) {
          if (
            chunkLimitReached ||
            !withinReadBudget(row) ||
            ++classRowsRead > MAX_CLASS_ROSTER ||
            ++rosterRowsRead > MAX_SCHOOL_ROSTER_ROWS
          ) {
            chunkLimitReached = true;
            return null;
          }
          inclusions.push(row);
        }
        return {
          kind: "graded" as const,
          classId: task.klass._id,
          inclusions,
        };
      }),
    );

    if (chunkLimitReached) return limitReached;

    for (const entry of chunkResults) {
      if (!entry) return limitReached;
      const openedInClass = parentOpenedByClass.get(entry.classId);
      if (entry.kind === "narrative") {
        if (entry.students.size > 0) {
          releasedClasses += 1;
          totalReleasedStudents += entry.students.size;
          for (const studentId of entry.students) {
            if (openedInClass?.has(studentId)) totalParentOpened += 1;
          }
        }
        continue;
      }

      const students = new Set<Id<"students">>();
      for (const row of entry.inclusions) {
        students.add(row.studentId);
        if (!reportAverageLimitReached) {
          releasedReportCardIds.add(row.issuedReportCardId);
          if (releasedReportCardIds.size > MAX_PUBLISHED_REPORTS) {
            reportAverageLimitReached = true;
          }
        }
      }
      releasedClasses += 1;
      totalReleasedStudents += students.size;
      for (const studentId of students) {
        if (openedInClass?.has(studentId)) totalParentOpened += 1;
      }
    }
  }

  const closeoutPulse: CloseoutPulse = {
    status: "available",
    releasedClasses,
    totalClasses: activeClasses.length,
    parentOpenRatePercent:
      totalReleasedStudents > 0
        ? Math.round((totalParentOpened / totalReleasedStudents) * 100)
        : null,
  };

  if (reportAverageLimitReached) {
    return {
      publishedReportAverage: limitReached.publishedReportAverage,
      closeoutPulse,
    };
  }

  if (releasedReportCardIds.size === 0) {
    return {
      publishedReportAverage: { status: "none", averageScore: null, gradedReportCount: 0 },
      closeoutPulse,
    };
  }

  let scoreSum = 0;
  let gradedReportCount = 0;
  const reportCardIds = [...releasedReportCardIds];
  const MAX_REPORT_CARD_CHUNK = 25;
  const INITIAL_PROBE_CHUNK = 4;
  let observedMaxCardBytes = 0;
  let offset = 0;
  while (offset < reportCardIds.length) {
    const chunkSize =
      observedMaxCardBytes === 0
        ? Math.min(INITIAL_PROBE_CHUNK, reportCardIds.length - offset)
        : Math.max(
            1,
            Math.min(
              MAX_REPORT_CARD_CHUNK,
              Math.floor(bytesRemaining / Math.max(observedMaxCardBytes * 2, 16 * 1024)),
            ),
          );
    const chunk = reportCardIds.slice(offset, offset + chunkSize);
    offset += chunk.length;
    const cards = await Promise.all(chunk.map((id) => ctx.db.get(id)));
    for (const card of cards) {
      if (!card) continue;
      const cardBytes = getDocumentSize(card);
      if (cardBytes > observedMaxCardBytes) observedMaxCardBytes = cardBytes;
      bytesRemaining -= cardBytes;
      if (bytesRemaining < 0) {
        return { publishedReportAverage: limitReached.publishedReportAverage, closeoutPulse };
      }
      if (
        card.schoolId !== schoolId ||
        card.supersededByReportCardId !== undefined ||
        card.report.summary.averageScore === null
      ) {
        continue;
      }
      scoreSum += card.report.summary.averageScore;
      gradedReportCount += 1;
    }
  }

  const publishedReportAverage: PublishedReportAveragePulse =
    gradedReportCount > 0
      ? {
          status: "available",
          averageScore: Math.round((scoreSum / gradedReportCount) * 10) / 10,
          gradedReportCount,
        }
      : { status: "none", averageScore: null, gradedReportCount: 0 };

  return { publishedReportAverage, closeoutPulse };
}

export type GateAttendancePulse = {
  status: "available" | "no_gate_activity" | "limit_reached";
  source: "gate_daily";
  dateKey: string | null;
  presentCount: number;
  expectedCount: number | null;
  ratePercent: number | null;
};

export function formatSchoolDateKey(timestamp: number, timezone?: string | null): string {
  const makeFormatter = (tz: string) =>
    new Intl.DateTimeFormat("en", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = makeFormatter(timezone || DEFAULT_SCHOOL_TIMEZONE);
  } catch {
    formatter = makeFormatter(DEFAULT_SCHOOL_TIMEZONE);
  }
  const parts = new Map(formatter.formatToParts(timestamp).map((part) => [part.type, part.value]));
  return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
}

export function resolveOptionalDateKey(
  args: { dateKey?: string; now?: number },
  timezone?: string | null,
): string | null {
  if (args.dateKey !== undefined) {
    if (!DATE_KEY_PATTERN.test(args.dateKey)) {
      throw new ConvexError("Provide dateKey in YYYY-MM-DD format.");
    }
    return args.dateKey;
  }
  if (args.now !== undefined) {
    if (!Number.isFinite(args.now) || args.now < 0 || !Number.isFinite(new Date(args.now).getTime())) {
      throw new ConvexError("Provide a valid timestamp.");
    }
    return formatSchoolDateKey(args.now, timezone);
  }
  return null;
}

export async function gateAttendancePulse(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  args: { dateKey: string | null; expectedCount: number | null },
): Promise<GateAttendancePulse> {
  if (!args.dateKey) {
    return {
      status: "no_gate_activity",
      source: "gate_daily",
      dateKey: null,
      presentCount: 0,
      expectedCount: args.expectedCount,
      ratePercent: null,
    };
  }

  const rows = await ctx.db
    .query("attendanceDaily")
    .withIndex("by_school_and_date_key", (q) =>
      q.eq("schoolId", schoolId).eq("dateKey", args.dateKey!),
    )
    .take(MAX_ATTENDANCE_ROWS + 1);
  if (rows.length > MAX_ATTENDANCE_ROWS) {
    return {
      status: "limit_reached",
      source: "gate_daily",
      dateKey: args.dateKey,
      presentCount: 0,
      expectedCount: null,
      ratePercent: null,
    };
  }
  if (rows.length === 0) {
    return {
      status: "no_gate_activity",
      source: "gate_daily",
      dateKey: args.dateKey,
      presentCount: 0,
      expectedCount: args.expectedCount,
      ratePercent: null,
    };
  }

  const presentStudents = new Set<Id<"students">>();
  for (const row of rows) {
    if (row.firstArrivalAt !== undefined) {
      presentStudents.add(row.studentId);
    }
  }
  const presentCount = presentStudents.size;
  const ratePercent =
    args.expectedCount !== null && args.expectedCount > 0
      ? Math.min(100, Math.round((presentCount / args.expectedCount) * 100))
      : null;

  return {
    status: "available",
    source: "gate_daily",
    dateKey: args.dateKey,
    presentCount,
    expectedCount: args.expectedCount,
    ratePercent,
  };
}

export async function schoolCommsHealthPulse(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  now: number,
): Promise<SchoolCommsHealthSummary> {
  const { recentCampaigns: _recentCampaigns, ...summary } = await computeSchoolCommsHealthHelper(
    ctx,
    schoolId,
    { now, windowDays: 14, recentLimit: 0 },
  );
  return summary;
}
