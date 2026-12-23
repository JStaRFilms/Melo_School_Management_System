import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { formatClassDisplayName, normalizeHumanName } from "@school/shared/name-format";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { admissionsOpsScope as scope } from "../schema/v2AdmissionsOps";
import { v2MondayOps } from "../schema/v2MondayOps";
import { checkedInteger, checkSchoolDay, finishOperation, requireAdmissionsOpsModule, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import type { PermissionCapability } from "./academic/rbac";
import { getReadableUserName } from "./academic/studentNameCompat";
import { DEFAULT_SCHOOL_TIMEZONE } from "./academic/emailSender";
import { getActiveSession } from "./academic/sessionScope";
import { activeStaffMembership, isActiveStaff, overlaps } from "./staffAttendanceSupport";

const requireTimetableAccess = (ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, scope, ["mondayOps"], ...capabilities);

const capability = "academic.timetables.manage";
const key = { idempotencyKey: v.string() };
const dayScope = { ...scope, day: v.string() };
const slotInput = { ...dayScope, slotId: v.optional(v.id("classTimetableSlots")), expectedVersion: v.number(),
  classId: v.id("classes"), subjectId: v.id("subjects"), teacherId: v.id("users"),
  startMinute: v.number(), endMinute: v.number(), cancelled: v.boolean() };
const absenceInput = { ...dayScope, teacherId: v.id("users"), expectedVersion: v.number(), absent: v.boolean() };
const coverInput = { ...scope, slotId: v.id("classTimetableSlots"), expectedVersion: v.number(),
  coverTeacherId: v.union(v.id("users"), v.null()) };

type Slot = Doc<"classTimetableSlots">;
type Day = Pick<Slot, "schoolId" | "day">;
type TeacherDay = Day & { teacherId: Id<"users"> };

function isSchoolTeacher(user: Doc<"users"> | null, schoolId: Id<"schools">): user is Doc<"users"> {
  return user !== null && user.schoolId === schoolId && user.role === "teacher" && isActiveStaff(user);
}

async function checkTeacher(ctx: ReadCtx, schoolId: Id<"schools">, teacherId: Id<"users">) {
  const user = await ctx.db.get(teacherId);
  if (!isSchoolTeacher(user, schoolId)) throw new ConvexError("Choose an active teacher in this school.");
  if (!(await activeStaffMembership(ctx, user))) throw new ConvexError("Choose a teacher with an active school membership.");
}

async function checkClassOffering(ctx: ReadCtx, { schoolId, classId, subjectId }: Pick<Slot, "schoolId" | "classId" | "subjectId">) {
  const [classRow, subject, link] = await Promise.all([
    ctx.db.get(classId), ctx.db.get(subjectId),
    ctx.db.query("classSubjects").withIndex("by_class_and_subject", (q) => q.eq("classId", classId).eq("subjectId", subjectId)).first(),
  ]);
  if (!classRow || classRow.schoolId !== schoolId || classRow.isArchived || !subject || subject.schoolId !== schoolId ||
      subject.isArchived || link?.schoolId !== schoolId || link.inactive) throw new ConvexError("Choose an active subject assigned to this class.");
}

async function getSlot(ctx: ReadCtx, schoolId: Id<"schools">, slotId: Id<"classTimetableSlots">) {
  const slot = await ctx.db.get(slotId);
  if (!slot || slot.schoolId !== schoolId) throw new ConvexError("Timetable slot not found in this school.");
  return slot;
}

function verifyVersion(current: { version: number } | null, expectedVersion: number) {
  if ((current?.version ?? 0) !== expectedVersion) throw new ConvexError("The timetable changed. Review it again before saving.");
}

function getAbsence(ctx: ReadCtx, { schoolId, day, teacherId }: TeacherDay) {
  return ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("teacherId", teacherId)).unique();
}

function teacherSlots(ctx: ReadCtx, { schoolId, day, teacherId }: TeacherDay) {
  return ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_teacher_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("teacherId", teacherId));
}

function coverSlots(ctx: ReadCtx, { schoolId, day, teacherId }: TeacherDay) {
  return ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_cover_teacher_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("coverTeacherId", teacherId));
}

async function activeSlots(rows: ReturnType<typeof teacherSlots>) {
  const slots = await rows.take(1_501);
  if (slots.length > 1_500) throw new ConvexError("This timetable has too many changes for one day. Review it before continuing.");
  return slots.filter((slot) => !slot.cancelled);
}

function overlapsOtherSlot(slot: Slot, args: { startMinute: number; endMinute: number; slotId?: Id<"classTimetableSlots"> }) {
  return slot._id !== args.slotId && overlaps(slot, args);
}

function overlapsAbsence(slot: Slot, absence: Doc<"teacherAbsenceDays"> | null) {
  return absence?.absent === true && overlaps(slot, absence);
}

async function slotImpact(ctx: ReadCtx, args: Omit<Slot, "_id" | "_creationTime" | "version" | "coverTeacherId"> & {
  slotId?: Id<"classTimetableSlots">; expectedVersion: number;
}) {
  const { schoolId, day, classId, subjectId, teacherId, startMinute, endMinute, cancelled } = args;
  const current = args.slotId ? await getSlot(ctx, schoolId, args.slotId) : null;
  verifyVersion(current, args.expectedVersion);
  if (current?.coverTeacherId) throw new ConvexError("Remove the cover assignment before changing this slot.");
  if (cancelled) {
    if (!current || current.cancelled) throw new ConvexError("Choose an active slot to cancel.");
    const { day, classId, subjectId, teacherId, startMinute, endMinute } = current;
    return { current, next: { schoolId, day, classId, subjectId, teacherId, startMinute, endMinute, cancelled, version: current.version + 1 }, conflicts: [] };
  }
  checkSchoolDay(day);
  checkedInteger(startMinute, "Start minute");
  checkedInteger(endMinute, "End minute", startMinute + 1);
  if (endMinute > 1_440) throw new ConvexError("Choose times within the school day.");
  await Promise.all([checkClassOffering(ctx, args), checkTeacher(ctx, schoolId, teacherId)]);
  const [classSlots, lessons, covers] = await Promise.all([
    activeSlots(ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_class_id", (q) =>
      q.eq("schoolId", schoolId).eq("day", day).eq("classId", classId))),
    activeSlots(teacherSlots(ctx, args)), activeSlots(coverSlots(ctx, args)),
  ]);
  const conflicts = [...new Set([...classSlots, ...lessons, ...covers].filter((slot) => overlapsOtherSlot(slot, args)).map((slot) => slot._id))];
  return { current, next: { schoolId, day, classId, subjectId, teacherId, startMinute, endMinute, cancelled, version: args.expectedVersion + 1 }, conflicts };
}

export const previewSaveSlot = query({
  args: slotInput,
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    return slotImpact(ctx, args);
  },
});

export const saveSlot = mutation({
  args: { ...slotInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireTimetableAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "classTimetableSlots", "timetable.slot.save", args);
    if (op.resultId) return { slotId: op.resultId, replayed: true };
    const { current, next, conflicts } = await slotImpact(ctx, args);
    if (conflicts.length) throw new ConvexError("The class or teacher already has a slot at that time.");
    const slotId = current?._id ?? await ctx.db.insert("classTimetableSlots", next);
    if (current) await ctx.db.patch(slotId, next);
    await finishOperation(ctx, actor, op, "classTimetableSlots", slotId, "operations", "timetable.slot.save",
      next.cancelled ? "Cancelled a timetable slot." : "Saved a timetable slot.");
    return { slotId, replayed: false };
  },
});

async function absenceImpact(ctx: ReadCtx, args: TeacherDay & { expectedVersion: number; absent: boolean }) {
  checkSchoolDay(args.day);
  const current = await getAbsence(ctx, args);
  verifyVersion(current, args.expectedVersion);
  if ((current?.absent ?? false) === args.absent) throw new ConvexError("The teacher already has this attendance status for the day.");
  if (args.absent) await checkTeacher(ctx, args.schoolId, args.teacherId);
  const slots = (await activeSlots(teacherSlots(ctx, args))).filter(slot => args.absent || overlapsAbsence(slot, current));
  const conflicts = args.absent
    ? (await activeSlots(coverSlots(ctx, args))).map((slot) => slot._id)
    : slots.filter((slot) => slot.coverTeacherId !== undefined).map((slot) => slot._id);
  return { current, affectedSlotIds: slots.map((slot) => slot._id), conflicts };
}

function timetableAbsence({ _id, _creationTime, schoolId, teacherId, day, absent, version }: Doc<"teacherAbsenceDays">) {
  return { _id, _creationTime, schoolId, teacherId, day, absent, version };
}

export const previewSetTeacherAbsence = query({
  args: absenceInput,
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    const { current, ...impact } = await absenceImpact(ctx, args);
    return { ...impact, current: current ? timetableAbsence(current) : null };
  },
});

export const setTeacherAbsence = mutation({
  args: { ...absenceInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireTimetableAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "teacherAbsenceDays", "timetable.absence.set", args);
    if (op.resultId) return { absenceId: op.resultId, replayed: true };
    const { current, conflicts } = await absenceImpact(ctx, args);
    if (conflicts.length) throw new ConvexError("Remove the affected cover assignments before changing this absence.");
    const fields = { absent: args.absent, version: args.expectedVersion + 1 };
    const absenceId = current?._id ?? await ctx.db.insert("teacherAbsenceDays", {
      schoolId: args.schoolId, day: args.day, teacherId: args.teacherId, ...fields,
    });
    if (current) await ctx.db.patch(absenceId, {
      ...fields, startMinute: undefined, endMinute: undefined, reasonCategory: undefined, reasonNote: undefined,
    });
    await finishOperation(ctx, actor, op, "teacherAbsenceDays", absenceId, "operations", "timetable.absence.set",
      args.absent ? "Recorded a teacher absence." : "Withdrew a teacher absence.");
    return { absenceId, replayed: false };
  },
});

export async function coverImpact(ctx: ReadCtx, args: { schoolId: Id<"schools">; slotId: Id<"classTimetableSlots">;
  expectedVersion: number; coverTeacherId: Id<"users"> | null }) {
  const current = await getSlot(ctx, args.schoolId, args.slotId);
  verifyVersion(current, args.expectedVersion);
  if (current.cancelled || (current.coverTeacherId ?? null) === args.coverTeacherId) throw new ConvexError("Choose an active slot and a different cover assignment.");
  if (!args.coverTeacherId) return { current, conflicts: [] };
  if (args.coverTeacherId === current.teacherId || !overlapsAbsence(current, await getAbsence(ctx, current))) {
    throw new ConvexError("Cover can only be assigned for a lesson affected by an absence.");
  }
  const substitute = { schoolId: args.schoolId, day: current.day, teacherId: args.coverTeacherId };
  await Promise.all([checkClassOffering(ctx, current), checkTeacher(ctx, args.schoolId, args.coverTeacherId)]);
  if (overlapsAbsence(current, await getAbsence(ctx, substitute))) throw new ConvexError("This cover teacher is unavailable during the lesson.");
  const [lessons, covers] = await Promise.all([activeSlots(teacherSlots(ctx, substitute)), activeSlots(coverSlots(ctx, substitute))]);
  const conflicts = [...new Set([...lessons, ...covers].filter((slot) => overlapsOtherSlot(slot, { ...current, slotId: current._id })).map((slot) => slot._id))];
  return { current, conflicts };
}

export const previewAssignCover = query({
  args: coverInput,
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    return { ...await coverImpact(ctx, args), coverTeacherId: args.coverTeacherId };
  },
});

// Callers authorize the scheduler and bind the request before applying the shared timetable rules.
export async function applyCover(ctx: MutationCtx, args: Parameters<typeof coverImpact>[1]) {
  const { current, conflicts } = await coverImpact(ctx, args);
  if (conflicts.length) throw new ConvexError("This cover teacher already has a slot at that time.");
  await ctx.db.patch(current._id, { coverTeacherId: args.coverTeacherId ?? undefined, version: current.version + 1 });
  return current._id;
}

export const assignCover = mutation({
  args: { ...coverInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireTimetableAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "classTimetableSlots", "timetable.cover.assign", args);
    if (op.resultId) return { slotId: op.resultId, replayed: true };
    const slotId = await applyCover(ctx, args);
    await finishOperation(ctx, actor, op, "classTimetableSlots", slotId, "operations", "timetable.cover.assign",
      args.coverTeacherId ? "Assigned class cover." : "Removed class cover.");
    return { slotId, replayed: false };
  },
});

type DisplaySlotCache = {
  classes: Map<Id<"classes">, Promise<Doc<"classes"> | null>>;
  subjects: Map<Id<"subjects">, Promise<Doc<"subjects"> | null>>;
  users: Map<Id<"users">, Promise<Doc<"users"> | null>>;
  activeMemberships: Map<Id<"users">, Promise<boolean>>;
  dayAbsences?: Map<Id<"users">, Doc<"teacherAbsenceDays">>;
  absences: Map<Id<"users">, Promise<Doc<"teacherAbsenceDays"> | null>>;
};

function createDisplaySlotCache(
  dayAbsences?: Map<Id<"users">, Doc<"teacherAbsenceDays">>,
): DisplaySlotCache {
  return {
    classes: new Map(),
    subjects: new Map(),
    users: new Map(),
    activeMemberships: new Map(),
    dayAbsences,
    absences: new Map(),
  };
}

function memoizeMap<K, V>(map: Map<K, Promise<V>>, key: K, load: () => Promise<V>): Promise<V> {
  let pending = map.get(key);
  if (!pending) {
    pending = load();
    map.set(key, pending);
  }
  return pending;
}

function getCachedUser(ctx: ReadCtx, userId: Id<"users">, cache?: DisplaySlotCache) {
  return cache ? memoizeMap(cache.users, userId, () => ctx.db.get(userId)) : ctx.db.get(userId);
}

function getCachedAbsence(ctx: ReadCtx, key: TeacherDay, cache?: DisplaySlotCache) {
  if (cache?.dayAbsences) {
    return Promise.resolve(cache.dayAbsences.get(key.teacherId) ?? null);
  }
  if (cache) {
    return memoizeMap(cache.absences, key.teacherId, () => getAbsence(ctx, key));
  }
  return getAbsence(ctx, key);
}

async function isActiveTeacherInSchool(
  ctx: ReadCtx,
  schoolId: Id<"schools">,
  teacherId: Id<"users">,
  cache?: DisplaySlotCache,
): Promise<boolean> {
  const user = await getCachedUser(ctx, teacherId, cache);
  if (!isSchoolTeacher(user, schoolId)) return false;
  if (cache) {
    return memoizeMap(cache.activeMemberships, user._id, async () =>
      Boolean(await activeStaffMembership(ctx, user)),
    );
  }
  return Boolean(await activeStaffMembership(ctx, user));
}

async function slotNeedsCover(ctx: ReadCtx, slot: Slot, cache?: DisplaySlotCache) {
  if (slot.cancelled || !overlapsAbsence(slot, await getCachedAbsence(ctx, slot, cache))) return false;
  if (!slot.coverTeacherId) return true;
  const [validCover, coverAbsence] = await Promise.all([
    isActiveTeacherInSchool(ctx, slot.schoolId, slot.coverTeacherId, cache),
    getCachedAbsence(ctx, { ...slot, teacherId: slot.coverTeacherId }, cache),
  ]);
  if (!validCover) return true;
  return overlapsAbsence(slot, coverAbsence);
}

const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, undefined, { numeric: true });
const optionLimit = 500;
const teacherOutput = v.object({ id: v.id("users"), label: v.string() });

async function teacherOption(ctx: ReadCtx, schoolId: Id<"schools">, user: Doc<"users"> | null) {
  return isSchoolTeacher(user, schoolId) && await activeStaffMembership(ctx, user)
    ? { id: user._id, label: getReadableUserName(user).displayName } : null;
}

export const getTimetableOptions = query({
  args: scope,
  returns: v.object({
    timezone: v.string(),
    classes: v.array(v.object({ id: v.id("classes"), label: v.string() })),
    limits: v.object({ classes: v.boolean() }),
  }),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    const { schoolId } = args;
    const [school, classes] = await Promise.all([
      ctx.db.get(schoolId),
      ctx.db.query("classes").withIndex("by_school_and_archived", q => q.eq("schoolId", schoolId).lt("isArchived", true)).take(optionLimit + 1),
    ]);
    let timezone = school?.timezone || DEFAULT_SCHOOL_TIMEZONE;
    try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { timezone = DEFAULT_SCHOOL_TIMEZONE; }
    return { timezone, classes: classes.slice(0, optionLimit).map(row => ({ id: row._id, label: formatClassDisplayName(row) })).sort(byLabel),
      limits: { classes: classes.length > optionLimit } };
  },
});

export const getTimetableClassPeriod = query({
  args: { ...scope, selection: v.optional(v.object({ sessionId: v.string(), termId: v.string() })) },
  returns: v.union(v.null(), v.object({
    sessionId: v.id("academicSessions"), sessionName: v.string(), termId: v.id("academicTerms"),
    termName: v.string(), startDate: v.number(), endDate: v.number(),
  })),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    const requested = args.selection;
    const sessionId = requested ? ctx.db.normalizeId("academicSessions", requested.sessionId) : null;
    const session = requested ? (sessionId ? await ctx.db.get(sessionId) : null) : await getActiveSession(ctx, args.schoolId);
    if (!session || session.schoolId !== args.schoolId || session.isArchived) return null;
    const termId = requested ? ctx.db.normalizeId("academicTerms", requested.termId) : null;
    const terms = requested ? [] : await ctx.db.query("academicTerms").withIndex("by_school_active", q =>
      q.eq("schoolId", args.schoolId).eq("isActive", true)).take(2);
    const term = termId ? await ctx.db.get(termId) : terms.length === 1 ? terms[0] : null;
    if (!term || term.schoolId !== args.schoolId || term.sessionId !== session._id || term.isArchived) return null;
    return { sessionId: session._id, sessionName: session.name, termId: term._id, termName: term.name,
      startDate: term.startDate, endDate: term.endDate };
  },
});

export const listTimetableTeachers = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(teacherOutput),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    const rows = await ctx.db.query("users").withIndex("by_school", q => q.eq("schoolId", args.schoolId))
      .filter(q => q.and(q.eq(q.field("role"), "teacher"), q.neq(q.field("isArchived"), true), q.neq(q.field("employmentStatus"), "departed")))
      .paginate({ ...args.paginationOpts, numItems: Math.min(args.paginationOpts.numItems, 50), maximumRowsRead: 600, maximumBytesRead: 2_000_000 });
    const options = await Promise.all(rows.page.map(user => teacherOption(ctx, args.schoolId, user)));
    return { ...rows, page: options.filter(row => row !== null) };
  },
});

export const getTimetableTeacher = query({
  args: { ...scope, teacherId: v.string() },
  returns: v.union(teacherOutput, v.null()),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    const id = ctx.db.normalizeId("users", args.teacherId);
    return id ? teacherOption(ctx, args.schoolId, await ctx.db.get(id)) : null;
  },
});

export const listTimetableSubjects = query({
  args: { ...scope, classId: v.id("classes") },
  returns: v.object({ options: v.array(v.object({ id: v.id("subjects"), label: v.string() })), limitReached: v.boolean() }),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    const klass = await ctx.db.get(args.classId);
    if (!klass || klass.schoolId !== args.schoolId || klass.isArchived) throw new ConvexError("Choose an active class in this school.");
    const offerings = await ctx.db.query("classSubjects").withIndex("by_class", q => q.eq("classId", args.classId)).take(optionLimit + 1);
    const ids = [...new Set(offerings.slice(0, optionLimit).filter(row => row.schoolId === args.schoolId && !row.inactive).map(row => row.subjectId))];
    const subjects = await Promise.all(ids.map(id => ctx.db.get(id)));
    return {
      options: subjects.flatMap(row => row && row.schoolId === args.schoolId && !row.isArchived ? [{ id: row._id, label: normalizeHumanName(row.name) }] : []).sort(byLabel),
      limitReached: offerings.length > optionLimit,
    };
  },
});

function teacherLabel(ctx: ReadCtx, schoolId: Id<"schools">, id: Id<"users">, cache?: DisplaySlotCache) {
  return getCachedUser(ctx, id, cache).then(row => row?.schoolId === schoolId && row.role === "teacher" ? getReadableUserName(row).displayName : null);
}

const slotOutput = v.object({
  ...v2MondayOps.classTimetableSlots.validator.fields, _id: v.id("classTimetableSlots"), _creationTime: v.number(),
  needsCover: v.boolean(), classLabel: v.union(v.string(), v.null()), subjectLabel: v.union(v.string(), v.null()),
  teacherLabel: v.union(v.string(), v.null()), coverTeacherLabel: v.union(v.string(), v.null()),
});

async function displaySlot(ctx: ReadCtx, slot: Slot, cache?: DisplaySlotCache) {
  const { schoolId } = slot;
  const [klass, subject, teacher, cover, needsCover] = await Promise.all([
    cache ? memoizeMap(cache.classes, slot.classId, () => ctx.db.get(slot.classId)) : ctx.db.get(slot.classId),
    cache ? memoizeMap(cache.subjects, slot.subjectId, () => ctx.db.get(slot.subjectId)) : ctx.db.get(slot.subjectId),
    teacherLabel(ctx, schoolId, slot.teacherId, cache),
    slot.coverTeacherId ? teacherLabel(ctx, schoolId, slot.coverTeacherId, cache) : null,
    slotNeedsCover(ctx, slot, cache),
  ]);
  return { ...slot, needsCover,
    classLabel: klass?.schoolId === schoolId ? formatClassDisplayName(klass) : null,
    subjectLabel: subject?.schoolId === schoolId ? normalizeHumanName(subject.name) : null,
    teacherLabel: teacher, coverTeacherLabel: cover };
}

export const getTimetableSlot = query({
  args: { ...dayScope, slotId: v.string() },
  returns: v.union(slotOutput, v.null()),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    checkSchoolDay(args.day);
    const id = ctx.db.normalizeId("classTimetableSlots", args.slotId);
    const slot = id ? await ctx.db.get(id) : null;
    return slot?.schoolId === args.schoolId && slot.day === args.day && !slot.cancelled ? displaySlot(ctx, slot) : null;
  },
});

const DAY_ABSENCE_PREFETCH_LIMIT = 1_500;

export const listDaySlots = query({
  args: { ...dayScope, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(slotOutput),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    checkSchoolDay(args.day);
    const { schoolId } = args;
    const [result, prefetchedAbsences] = await Promise.all([
      ctx.db
        .query("classTimetableSlots")
        .withIndex("by_school_and_day_and_start_minute", (q) =>
          q.eq("schoolId", schoolId).eq("day", args.day),
        )
        .paginate({ ...args.paginationOpts, maximumRowsRead: 100 }),
      ctx.db
        .query("teacherAbsenceDays")
        .withIndex("by_school_and_day_and_teacher_id", (q) =>
          q.eq("schoolId", schoolId).eq("day", args.day),
        )
        .take(DAY_ABSENCE_PREFETCH_LIMIT + 1),
    ]);
    const dayAbsences =
      prefetchedAbsences.length <= DAY_ABSENCE_PREFETCH_LIMIT
        ? new Map(prefetchedAbsences.map((row) => [row.teacherId, row]))
        : undefined;
    const cache = createDisplaySlotCache(dayAbsences);
    return {
      ...result,
      page: await Promise.all(result.page.map((slot) => displaySlot(ctx, slot, cache))),
    };
  },
});

const absenceOutput = v.object({
  _id: v.id("teacherAbsenceDays"),
  _creationTime: v.number(),
  schoolId: v.id("schools"),
  teacherId: v.id("users"),
  day: v.string(),
  absent: v.boolean(),
  version: v.number(),
  teacherLabel: v.union(v.string(), v.null()),
});

async function displayAbsence(ctx: ReadCtx, row: Doc<"teacherAbsenceDays">) {
  return { ...timetableAbsence(row), teacherLabel: await teacherLabel(ctx, row.schoolId, row.teacherId) };
}

export const getTeacherDayAbsence = query({
  args: { ...dayScope, teacherId: v.id("users") },
  returns: v.union(absenceOutput, v.null()),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    checkSchoolDay(args.day);
    const row = await getAbsence(ctx, args);
    return row ? displayAbsence(ctx, row) : null;
  },
});

export const listDayAbsences = query({
  args: { ...dayScope, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(absenceOutput),
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    checkSchoolDay(args.day);
    const result = await ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) =>
      q.eq("schoolId", args.schoolId).eq("day", args.day)).paginate({ ...args.paginationOpts, maximumRowsRead: 100 });
    return { ...result, page: await Promise.all(result.page.map(row => displayAbsence(ctx, row))) };
  },
});
