import { ConvexError, v } from "convex/values";
import { formatClassDisplayName } from "@school/shared/name-format";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { adminPath, adminScopeArgs, resolveAdminReadScope } from "./adminReadScope";
import { getActiveSession, getActiveTerm } from "./academic/sessionScope";
import { classifySessionPhase, getStudentClassForSession, hasHistoricalClassMembershipEvidence, studentMembershipReadBudget, studentPromotionContext } from "./academic/studentClassMembership";
import { getReadableUserName } from "./academic/studentNameCompat";
import { requireCapability } from "./academic/rbac";

const resultLimit = 8;
const searchCandidates = 32;
const directoryLimit = 400;

function isActivePerson(person: Doc<"persons"> | null): person is Doc<"persons"> {
  return person?.status === "active" && person.identityReconciliationState !== "reconciliation_required";
}

async function activeUser(ctx: QueryCtx, user: Doc<"users">) {
  if (user.isArchived || user.employmentStatus === "departed") return false;
  const linkedPersonId = user.personId;
  const memberships = linkedPersonId
    ? await ctx.db.query("branchMemberships").withIndex("by_person_and_school", q =>
      q.eq("personId", linkedPersonId).eq("schoolId", user.schoolId)).take(2)
    : (await ctx.db.query("branchMemberships").withIndex("by_legacy_user", q =>
      q.eq("legacyUserId", user._id)).take(2)).filter(row => row.schoolId === user.schoolId);
  if (memberships.length > 1 || memberships.some(row =>
    row.status !== "active" || (row.legacyUserId !== undefined && row.legacyUserId !== user._id))) return false;
  const personId = user.personId ?? memberships[0]?.personId;
  return personId === undefined || isActivePerson(await ctx.db.get("persons", personId));
}

async function searchUsers(ctx: QueryCtx, schoolId: Id<"schools">, search: string, type: "student" | "staff", nameOnly = false) {
  // These callers already hold the same capability that exposes account email
  // in the student profile or staff directory.
  const indexes = nameOnly ? ["search_name_and_school"] as const : search.includes("@")
    ? ["search_email_and_school"] as const
    : ["search_name_and_school", "search_email_and_school"] as const;
  const needle = search.toLowerCase();
  const hits = await Promise.all(indexes.map(index =>
    ctx.db.query("users")
      .withSearchIndex(index, q => q.search(index === "search_name_and_school" ? "name" : "email", search)
        .eq("schoolId", schoolId))
      .filter(q => q.and(q.neq(q.field("isArchived"), true), type === "student"
        ? q.eq(q.field("role"), "student")
        : q.or(q.eq(q.field("role"), "teacher"), q.eq(q.field("role"), "staff"), q.eq(q.field("role"), "admin"))))
      .take(searchCandidates)
      .then(users => index === "search_email_and_school"
        ? users.filter(user => user.email.toLowerCase().includes(needle))
        : users)));
  return [...new Map(hits.flat().map(user => [user._id, user])).values()];
}

async function searchStudents(ctx: QueryCtx, schoolId: Id<"schools">, search: string, sessionId?: Id<"academicSessions">) {
  const users = await searchUsers(ctx, schoolId, search, "student");
  const results = await Promise.all(users.map(async user => {
    const [active, students] = await Promise.all([
      activeUser(ctx, user),
      ctx.db.query("students").withIndex("by_school_and_user", q =>
        q.eq("schoolId", schoolId).eq("userId", user._id)).take(2),
    ]);
    const student = students[0];
    if (!active || students.length !== 1 || student.isArchived ||
      student.enrollmentStatus === "suspended" || student.enrollmentStatus === "transferred_out") return null;
    const classId = sessionId ? await getStudentClassForSession(ctx, { student, schoolId, sessionId }) : student.classId;
    const klass = await ctx.db.get("classes", classId);
    if (!klass || klass.schoolId !== schoolId || klass.isArchived) return null;
    const params = new URLSearchParams({ studentId: student._id, classId, tab: "profile" });
    if (sessionId) params.set("sessionId", sessionId);
    return {
      id: student._id, label: getReadableUserName(user).displayName, subtitle: formatClassDisplayName(klass),
      branchId: schoolId, classId, sessionId, href: `${adminPath("students")}?${params}`,
    };
  }));
  return results.filter(result => result !== null).slice(0, resultLimit);
}

/** Picker for Admin student records. Only return the identity needed to select a student. */
export const quickStudentSearch = query({
  args: { ...adminScopeArgs, sessionId: v.optional(v.id("academicSessions")), search: v.string() },
  handler: async (ctx, { schoolId, branchId, sessionId, search }) => {
    if (branchId !== undefined && branchId !== schoolId) throw new ConvexError("Select your current branch.");
    await requireCapability(ctx, schoolId, ["enrollment.intakes.manage", "academic.report_cards.preview"]);
    const needle = search.trim();
    const terms = needle.match(/[\p{L}\p{N}]+/gu);
    if (needle.length > 100 || (terms?.length ?? 0) > 16) throw new ConvexError("Enter a shorter name or admission number.");
    if (needle.length < 2 || !terms?.length) return [];
    const activeSession = await getActiveSession(ctx, schoolId);
    const session = sessionId ? await ctx.db.get(sessionId) : activeSession;
    if (sessionId && (session?.schoolId !== schoolId || session.isArchived)) throw new ConvexError("This session is not available in your branch.");
    const phase = classifySessionPhase(session, activeSession);
    const [nameHits, numberHits] = await Promise.all([
      searchUsers(ctx, schoolId, needle, "student", true),
      Promise.all([...new Set([needle, needle.toUpperCase(), needle.toLowerCase()])].map(prefix =>
        ctx.db.query("students").withIndex("by_school_and_admission_number", q => q.eq("schoolId", schoolId)
          .gte("admissionNumber", prefix).lt("admissionNumber", `${prefix}\uffff`)).take(searchCandidates))),
    ]);
    const byName = await Promise.all(nameHits.map(async user => {
      const rows = await ctx.db.query("students").withIndex("by_school_and_user", q => q.eq("schoolId", schoolId).eq("userId", user._id)).take(2);
      return rows.length === 1 ? rows[0] : null;
    }));
    const candidates = [...new Map([...numberHits.flat(), ...byName].flatMap(student => student ? [[student._id, student] as const] : [])).values()];
    const nameUsers = new Map(nameHits.map(user => [user._id, user]));
    const read = studentMembershipReadBudget();
    const results = [];
    for (const student of candidates) {
      if (results.length === resultLimit) break;
      if (student.isArchived || student.enrollmentStatus === "transferred_out") continue;
      const user = nameUsers.get(student.userId) ?? await ctx.db.get(student.userId);
      if (user?.schoolId !== schoolId || user.role !== "student" || !await activeUser(ctx, user)) continue;
      const context = session ? { student, schoolId, sessionId: session._id } : null;
      const classId = context ? await getStudentClassForSession(ctx, { ...context, preferHistoricalSource: phase === "historical" }) : student.classId;
      const verified = !context || phase === "active" || (phase === "upcoming"
        ? Boolean(await studentPromotionContext(ctx, { ...context, read }))
        : await hasHistoricalClassMembershipEvidence(ctx, { ...context, classId, read }));
      const classDoc = verified ? await ctx.db.get(classId) : null;
      const klass = classDoc?.schoolId === schoolId && (phase === "historical" || !classDoc.isArchived) ? classDoc : null;
      results.push({ studentId: student._id, name: getReadableUserName(user).displayName || "Unnamed student", admissionNumber: student.admissionNumber,
        classId: klass?._id ?? null, className: klass ? formatClassDisplayName(klass) : null });
    }
    return results;
  },
});

async function searchStaff(ctx: QueryCtx, schoolId: Id<"schools">, search: string) {
  const [users, memberships] = await Promise.all([
    searchUsers(ctx, schoolId, search, "staff"),
    ctx.db.query("branchMemberships").withIndex("by_school_and_status", q =>
      q.eq("schoolId", schoolId).eq("status", "active")).take(directoryLimit),
  ]);
  const needle = search.toLowerCase();
  const canonical = await Promise.all(memberships.filter(row => row.legacyUserId === undefined).map(async row => {
    const person = await ctx.db.get("persons", row.personId);
    if (!isActivePerson(person)) return null;
    const label = getReadableUserName(person).displayName;
    if (!label.toLowerCase().includes(needle) && !person.email.toLowerCase().includes(needle)) return null;
    return {
      id: row._id, label, subtitle: row.displayTitle ?? "Staff",
      branchId: schoolId, href: `${adminPath("admin-users")}?membershipId=${row._id}`,
    };
  }));
  const legacy = await Promise.all(users.map(async user => {
    if (!(await activeUser(ctx, user))) return null;
    const roleLabel = user.role === "teacher" ? "Teacher" : user.role === "admin" ? "Administrator" : "Staff";
    return {
      id: user._id, label: getReadableUserName(user).displayName, subtitle: roleLabel,
      branchId: schoolId, href: `${adminPath(user.role === "teacher" ? "teachers" : "admin-users")}?userId=${user._id}`,
    };
  }));
  return [...legacy, ...canonical].filter(result => result !== null).slice(0, resultLimit);
}

async function searchClasses(ctx: QueryCtx, schoolId: Id<"schools">, search: string, sessionId?: Id<"academicSessions">) {
  const [rows, term] = await Promise.all([
    ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(directoryLimit),
    sessionId ? getActiveTerm(ctx, schoolId, sessionId) : null,
  ]);
  const needle = search.toLowerCase();
  return rows.filter(klass => !klass.isArchived &&
    [klass.name, formatClassDisplayName(klass)].some(name => name.toLowerCase().includes(needle)))
    .slice(0, resultLimit).map(klass => {
      const params = new URLSearchParams({ schoolId, classId: klass._id });
      if (sessionId) params.set("sessionId", sessionId);
      if (term) params.set("termId", term._id);
      return {
        id: klass._id, label: formatClassDisplayName(klass), subtitle: klass.level,
        branchId: schoolId, classId: klass._id, sessionId, href: `${adminPath("students")}?${params}`,
      };
    });
}

export const getAdminStaffRecord = query({
  args: { ...adminScopeArgs, recordId: v.union(v.id("users"), v.id("branchMemberships")) },
  handler: async (ctx, { recordId, ...scope }) => {
    const { can } = await resolveAdminReadScope(ctx, scope);
    if (!can("staff.list.view")) throw new ConvexError("Staff directory access is required");
    const membershipId = ctx.db.normalizeId("branchMemberships", recordId);
    if (membershipId) {
      const membership = await ctx.db.get("branchMemberships", membershipId);
      if (membership?.schoolId !== scope.schoolId || membership.status !== "active" || membership.legacyUserId) return null;
      const person = await ctx.db.get("persons", membership.personId);
      return isActivePerson(person) ? { name: getReadableUserName(person).displayName, title: membership.displayTitle ?? "Staff", email: person.email } : null;
    }
    const userId = ctx.db.normalizeId("users", recordId);
    const user = userId ? await ctx.db.get("users", userId) : null;
    if (user?.schoolId !== scope.schoolId || (user.role !== "staff" && user.role !== "teacher" && user.role !== "admin") || !await activeUser(ctx, user)) return null;
    return { name: getReadableUserName(user).displayName, title: user.role === "teacher" ? "Teacher" : user.role === "admin" ? "Administrator" : "Staff", email: user.email };
  },
});

export const searchAdminRecords = query({
  args: { ...adminScopeArgs, search: v.string() },
  handler: async (ctx, args) => {
    const { schoolId } = args;
    const { isSchoolAdmin, can } = await resolveAdminReadScope(ctx, args);
    if (args.search.length > 100) throw new ConvexError("Enter up to 100 characters");
    const search = args.search.trim();
    const terms = search.match(/[\p{L}\p{N}]+/gu);
    if (search.length < 2 || !terms?.length) return { students: [], staff: [], classes: [] };
    if (terms.length > 16) throw new ConvexError("Enter up to 16 search terms");
    const studentAccess = isSchoolAdmin && can("enrollment.intakes.manage");
    const classAccess = isSchoolAdmin && can("academic.classes.manage");
    const sessionId = studentAccess || classAccess ? (await getActiveSession(ctx, schoolId))?._id : undefined;
    const [students, staff, classes] = await Promise.all([
      studentAccess ? searchStudents(ctx, schoolId, search, sessionId) : [],
      can("staff.list.view") ? searchStaff(ctx, schoolId, search) : [],
      classAccess ? searchClasses(ctx, schoolId, search, sessionId) : [],
    ]);
    return { students, staff, classes };
  },
});
