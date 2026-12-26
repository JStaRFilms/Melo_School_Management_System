import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { postLedgerEntry } from "../billingLedger";
import { nairaToMinor } from "../billingShared";
import { checkedContent, contentCanonical, sha256 } from "../sites/shared";
import { auditMcp } from "../agentControlCredentials";
import { recordAuditEventHelper } from "./audit";
import { FACTORY_ROLE_DEFINITIONS } from "./rbac";
import { buildStudentReportCardWithSignature, insertInitialCertification } from "./reportCards";
import { loadReportCardClassPeriod, loadReportCardPeriod } from "./reportCardLiveContext";
import { activePublicationFor, buildReadiness, insertFrozenPolicyExclusions } from "./resultPublication";
import { withClassResultReadBudget } from "./resultReadBudget";
import { adjustSchoolEnrollmentCount, initializeSchoolEnrollmentCount } from "./studentEnrollmentCounts";

/**
 * Additive synthetic fixtures for real-browser V2 QA on the isolated QA backend.
 * Every row is looked up by a natural key before insert, so reruns reconcile instead
 * of duplicating. Nothing here reads, patches or deletes a school outside the group.
 */
export const V2QA_DOMAIN = "@v2qa.meloschool.test";
export const V2QA_GROUP_SLUG = "v2-qa-group";
export const V2QA_NORTH_SLUG = "v2-qa-north-campus";
export const V2QA_SOUTH_SLUG = "v2-qa-south-campus";
const SCHOOL_SLUGS = [V2QA_NORTH_SLUG, V2QA_SOUTH_SLUG];

export const V2QA_ACCOUNTS = {
  admin: { name: "Ifeoma Adeyemi", email: `qa-v2-admin${V2QA_DOMAIN}` },
  gate: { name: "Musa Bello", email: `qa-v2-gate${V2QA_DOMAIN}` },
  ops: { name: "Ngozi Eke", email: `qa-v2-ops${V2QA_DOMAIN}` },
  teacher: { name: "Tolu Bankole", email: `qa-v2-teacher${V2QA_DOMAIN}` },
  parent: { name: "Chiamaka Obi", email: `qa-v2-parent${V2QA_DOMAIN}` },
} as const;
export type V2QaAccountKey = keyof typeof V2QA_ACCOUNTS;
const ACCOUNT_KEYS = Object.keys(V2QA_ACCOUNTS) as V2QaAccountKey[];
const UNINVITED_GUARDIAN = { name: "Nneka Eze", email: `qa-v2-uninvited${V2QA_DOMAIN}` };

const GATE_CAPABILITIES = ["gate.scan", "gate.reveal_contact"];
const OPS_CAPABILITIES = ["ops.inventory.manage"];
const TEACHER_CAPABILITIES = FACTORY_ROLE_DEFINITIONS.classroom_teacher.capabilities;

const at = (date: string) => Date.parse(`${date}T09:00:00.000Z`);
const CREATED_AT = at("2026-09-01");
const stamp = { createdAt: CREATED_AT, updatedAt: CREATED_AT };
const CURRENT_SESSION = "2026/2027";
const HISTORICAL_SESSION = "2025/2026";
const HISTORICAL_TERM = "Third Term";

const CLASSES = {
  jss2Gold: { school: V2QA_NORTH_SLUG, name: "JSS 2 Gold", level: "Junior Secondary", gradeName: "JSS 2", classLabel: "Gold" },
  primary5Blue: { school: V2QA_NORTH_SLUG, name: "Primary 5 Blue", level: "Primary", gradeName: "Primary 5", classLabel: "Blue" },
  ss1Emerald: { school: V2QA_SOUTH_SLUG, name: "SS 1 Emerald", level: "Senior Secondary", gradeName: "SS 1", classLabel: "Emerald" },
} as const;
type ClassKey = keyof typeof CLASSES;
const SUBJECTS = [["Mathematics", "MTH"], ["English Language", "ENG"]] as const;

export const V2QA_STUDENTS = [
  { admissionNumber: "V2QA-N-001", name: "Amara Obi", classKey: "jss2Gold", family: "obi", gender: "Female" },
  { admissionNumber: "V2QA-N-002", name: "Chidi Eze", classKey: "jss2Gold", family: "eze", gender: "Male" },
  { admissionNumber: "V2QA-N-003", name: "Zainab Musa", classKey: "jss2Gold", family: "musa", gender: "Female" },
  { admissionNumber: "V2QA-N-004", name: "Tunde Obi", classKey: "primary5Blue", family: "obi", gender: "Male" },
  { admissionNumber: "V2QA-S-001", name: "Kemi Ade", classKey: "ss1Emerald", family: "ade", gender: "Female" },
] as const satisfies ReadonlyArray<{ admissionNumber: string; name: string; classKey: ClassKey; family: string; gender: string }>;
const FAMILIES = {
  obi: { name: "Obi Family", phone: "+234 800 555 0101" },
  eze: { name: "Eze Family", phone: "+234 800 555 0102" },
  musa: { name: "Musa Family", phone: "+234 800 555 0103" },
  ade: { name: "Ade Family", phone: "+234 800 555 0104" },
} as const;

// [ca1, ca2, ca3, exam] on raw40. Zainab has no English score, so her report stays blocked.
const SCORES: Record<string, Partial<Record<(typeof SUBJECTS)[number][1], [number, number, number, number]>>> = {
  "V2QA-N-001": { MTH: [18, 17, 16, 34], ENG: [17, 16, 18, 31] },
  "V2QA-N-002": { MTH: [15, 14, 16, 28], ENG: [14, 15, 13, 27] },
  "V2QA-N-003": { MTH: [12, 13, 11, 24] },
};
const BANDS = [
  { minScore: 0, maxScore: 39, gradeLetter: "F", remark: "Needs support" },
  { minScore: 40, maxScore: 49, gradeLetter: "D", remark: "Developing" },
  { minScore: 50, maxScore: 59, gradeLetter: "C", remark: "Satisfactory" },
  { minScore: 60, maxScore: 69, gradeLetter: "B", remark: "Very good" },
  { minScore: 70, maxScore: 100, gradeLetter: "A", remark: "Excellent" },
] as const;
// [admissionNumber, amountPaid] against a 102,000 NGN invoice: one cleared, one partial, one unpaid.
const INVOICES = [["V2QA-N-001", 102000], ["V2QA-N-002", 51000], ["V2QA-N-003", 0]] as const;
const INVOICE_TOTAL = 102000;
const RELEASED_STUDENT = "V2QA-N-001";
const CERTIFIED_STUDENTS = ["V2QA-N-001", "V2QA-N-002"];

const fixtureEmail = (email: string) => email.toLowerCase().endsWith(V2QA_DOMAIN);
const studentEmail = (admissionNumber: string) => `student.${admissionNumber.toLowerCase()}${V2QA_DOMAIN}`;
const splitName = (name: string) => {
  const [firstName, ...rest] = name.split(" ");
  return { firstName, lastName: rest.join(" ") };
};

async function one<T>(rows: Promise<T[]>, what: string) {
  const found = await rows;
  if (found.length > 1) throw new ConvexError(`V2 QA fixture ${what} is ambiguous; review it before reseeding.`);
  return found[0] ?? null;
}

type Fixture = { group: Doc<"schoolGroups"> | null; schools: Map<string, Doc<"schools">>; conflicts: string[] };

/** Proves that every existing fixture slug belongs to the fixture group. Never inspects any other school. */
async function loadFixtureSchools(ctx: QueryCtx): Promise<Fixture> {
  const conflicts: string[] = [];
  const group = await one(ctx.db.query("schoolGroups").withIndex("by_slug", q => q.eq("slug", V2QA_GROUP_SLUG)).take(2), "group");
  if (group) {
    const owner = await ctx.db.get(group.proprietorPersonId);
    if (!owner || owner.email !== V2QA_ACCOUNTS.admin.email) conflicts.push(`${V2QA_GROUP_SLUG} is not owned by the fixture admin`);
  }
  const schools = new Map<string, Doc<"schools">>();
  for (const slug of SCHOOL_SLUGS) {
    const school = await one(ctx.db.query("schools").withIndex("by_slug", q => q.eq("slug", slug)).take(2), "school");
    if (!school) continue;
    const links = await ctx.db.query("schoolGroupBranches").withIndex("by_school", q => q.eq("schoolId", school._id)).take(2);
    if (!group || links.length !== 1 || links[0].groupId !== group._id) conflicts.push(`${slug} exists outside ${V2QA_GROUP_SLUG}`);
    schools.set(slug, school);
  }
  return { group, schools, conflicts };
}

async function inspectAccounts(ctx: QueryCtx, fixture: Fixture, emails: string[], authIds: string[]) {
  const conflicts: string[] = [];
  const fixtureSchoolIds = new Set([...fixture.schools.values()].map(school => school._id));
  const outside = (schoolId?: Id<"schools">) => !schoolId || !fixtureSchoolIds.has(schoolId);
  for (const email of new Set([...emails, UNINVITED_GUARDIAN.email])) {
    if (!fixtureEmail(email)) conflicts.push("an account is outside the synthetic domain");
    if ((await ctx.db.query("platformAdmins").withIndex("by_email", q => q.eq("email", email)).take(1)).length) conflicts.push(`${email} is a platform admin`);
    const users = await ctx.db.query("users").withIndex("by_email", q => q.eq("email", email)).take(10);
    if (users.some(user => outside(user.schoolId))) conflicts.push(`${email} is linked to a school outside the fixture`);
    const persons = await ctx.db.query("persons").withIndex("by_email", q => q.eq("email", email)).take(10);
    if (persons.length > 1 || persons.some(person => outside(person.primarySchoolId))) conflicts.push(`${email} has a canonical identity outside the fixture`);
  }
  for (const authId of authIds) {
    if ((await ctx.db.query("platformAdmins").withIndex("by_auth", q => q.eq("authId", authId)).take(1)).length) conflicts.push("an auth id is linked to a platform admin");
    const users = await ctx.db.query("users").withIndex("by_auth", q => q.eq("authId", authId)).take(10);
    if (users.some(user => outside(user.schoolId) || !fixtureEmail(user.email))) conflicts.push("an auth id is linked outside the fixture");
  }
  return conflicts;
}

export const inspectV2QaFixtureTargetsInternal = internalQuery({
  args: { emails: v.array(v.string()), authIds: v.array(v.string()) },
  returns: v.object({ conflicts: v.array(v.string()), missingPortraits: v.number() }),
  handler: async (ctx, args) => {
    const fixture = await loadFixtureSchools(ctx);
    const conflicts = [...fixture.conflicts, ...await inspectAccounts(ctx, fixture, args.emails, args.authIds)];
    let missingPortraits = 0;
    for (const student of V2QA_STUDENTS) {
      const school = fixture.schools.get(CLASSES[student.classKey].school);
      const row = school ? await one(ctx.db.query("students").withIndex("by_school_and_admission_number", q =>
        q.eq("schoolId", school._id).eq("admissionNumber", student.admissionNumber)).take(2), "student") : null;
      if (!row?.photoStorageId) missingPortraits += 1;
    }
    return { conflicts: [...new Set(conflicts)], missingPortraits };
  },
});

async function requireFixture(ctx: QueryCtx) {
  // Internal reconcile calls must also refuse other deployments, even without the public action.
  if (process.env.CONVEX_CLOUD_URL !== "https://content-poodle-172.eu-west-1.convex.cloud" || process.env.DEMO_SEED_DEPLOYMENT_ENV !== "development") {
    throw new ConvexError("Exact isolated QA operator gate failed");
  }
  const fixture = await loadFixtureSchools(ctx);
  if (fixture.conflicts.length) throw new ConvexError(`V2 QA fixture ownership check failed: ${fixture.conflicts.join("; ")}`);
  return fixture;
}

async function requireSeededSchool(ctx: QueryCtx, slug: string) {
  const fixture = await requireFixture(ctx);
  const school = fixture.schools.get(slug);
  if (!school || !fixture.group) throw new ConvexError("Run the V2 QA foundation step first.");
  return school;
}

async function ensureSchool(ctx: MutationCtx, fixture: Fixture, slug: string, name: string, branchLabel: string) {
  const existing = fixture.schools.get(slug);
  if (existing) {
    await ctx.db.patch(existing._id, { features: ALL_SCHOOL_MODULE_FEATURES, status: "active" });
    return existing._id;
  }
  const schoolId = await ctx.db.insert("schools", {
    name, slug, branchLabel, status: "active", timezone: "Africa/Lagos", features: ALL_SCHOOL_MODULE_FEATURES,
    headTeacherName: "Dr. Funmi Okafor", motto: "Synthetic QA data only", ...stamp,
  });
  await initializeSchoolEnrollmentCount(ctx, schoolId);
  return schoolId;
}

async function ensurePerson(ctx: MutationCtx, account: { name: string; email: string }, token: string, primarySchoolId: Id<"schools">) {
  const byToken = await one(ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", token)).take(2), "person");
  if (byToken) {
    if (byToken.email !== account.email) throw new ConvexError("V2 QA canonical identity changed; review it before reseeding.");
    return byToken._id;
  }
  if ((await ctx.db.query("persons").withIndex("by_email", q => q.eq("email", account.email)).take(1)).length) {
    throw new ConvexError("V2 QA canonical identity is linked to a different sign-in; review it before reseeding.");
  }
  return ctx.db.insert("persons", { authTokenIdentifier: token, name: account.name, email: account.email, status: "active", primarySchoolId, ...stamp });
}

type MemberInput = {
  schoolId: Id<"schools">; personId: Id<"persons">; account: { name: string; email: string };
  authId: string; token?: string; role: Doc<"users">["role"]; isDefaultBranch: boolean; managed: boolean; displayTitle: string;
};

async function ensureMember(ctx: MutationCtx, input: MemberInput) {
  const { schoolId, personId, account } = input;
  let user = await one(ctx.db.query("users").withIndex("by_school_and_email", q => q.eq("schoolId", schoolId).eq("email", account.email)).take(2), "user");
  if (!user) {
    const userId = await ctx.db.insert("users", {
      schoolId, authId: input.authId, authTokenIdentifier: input.token, personId, name: account.name, ...splitName(account.name),
      email: account.email, role: input.role, ...(input.role === "admin" ? { isSchoolAdmin: true } : {}), ...stamp,
    });
    user = await ctx.db.get(userId);
  }
  if (!user || user.personId !== personId || user.role !== input.role || user.authId !== input.authId) {
    throw new ConvexError("V2 QA user row changed; review it before reseeding.");
  }
  let membership = await one(ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", personId).eq("schoolId", schoolId)).take(2), "membership");
  if (!membership) {
    const membershipId = await ctx.db.insert("branchMemberships", {
      personId, schoolId, legacyUserId: user._id, status: "active", isDefaultBranch: input.isDefaultBranch, displayTitle: input.displayTitle,
      ...(input.managed ? { permissionsManagedAt: CREATED_AT } : {}), joinedAt: CREATED_AT, updatedAt: CREATED_AT,
    });
    membership = await ctx.db.get(membershipId);
  }
  if (!membership || membership.legacyUserId !== user._id) throw new ConvexError("V2 QA membership changed; review it before reseeding.");
  return { userId: user._id, membershipId: membership._id };
}

async function ensureGrants(ctx: MutationCtx, membershipId: Id<"branchMemberships">, capabilities: readonly string[], grantedBy: Id<"persons">) {
  for (const capability of capabilities) {
    const existing = await ctx.db.query("membershipDirectGrants").withIndex("by_membership_and_cap", q => q.eq("membershipId", membershipId).eq("capability", capability)).first();
    if (!existing) await ctx.db.insert("membershipDirectGrants", { membershipId, capability, grantedBy, grantedAt: CREATED_AT, reason: "V2 QA fixture" });
  }
}

function fixtureSession(ctx: QueryCtx, schoolId: Id<"schools">, name: string) {
  return one(ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", schoolId))
    .filter(q => q.eq(q.field("name"), name)).take(2), "session");
}

async function ensureCalendar(ctx: MutationCtx, schoolId: Id<"schools">, sessionName = CURRENT_SESSION) {
  const historical = sessionName === HISTORICAL_SESSION;
  const session = await fixtureSession(ctx, schoolId, sessionName);
  const sessionId = session?._id ?? await ctx.db.insert("academicSessions", {
    schoolId, name: sessionName, startDate: at(historical ? "2025-09-08" : "2026-09-07"),
    endDate: at(historical ? "2026-07-24" : "2027-07-23"), isActive: !historical, ...stamp,
  });
  const terms = historical
    ? [[HISTORICAL_TERM, "2026-04-20", "2026-07-24", false]] as const
    : [["First Term", "2026-09-07", "2027-01-08", true], ["Second Term", "2027-01-11", "2027-04-02", false]] as const;
  for (const [name, start, end, isActive] of terms) {
    const existing = await one(ctx.db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", sessionId))
      .filter(q => q.and(q.eq(q.field("schoolId"), schoolId), q.eq(q.field("name"), name))).take(2), "term");
    if (!existing) await ctx.db.insert("academicTerms", {
      schoolId, sessionId, name, startDate: at(start), endDate: at(end), isActive, ...(isActive ? { nextTermBegins: at("2027-01-11"), defaultTimesSchoolOpened: 64 } : {}), ...stamp,
    });
  }
  return { sessionId };
}

async function ensureSiteDraft(ctx: MutationCtx, schoolId: Id<"schools">, userId: Id<"users">) {
  const grants = await ctx.db.query("schoolCapabilityGrants").withIndex("by_school_and_user", q =>
    q.eq("schoolId", schoolId).eq("userId", userId)).take(100);
  for (const capability of ["settings.view", "site.preview", "privacy.approve"] as const) {
    // Do not re-grant an explicit revocation on a rerun.
    if (!grants.some(grant => grant.capability === capability && grant.scope === "school")) {
      await ctx.db.insert("schoolCapabilityGrants", {
        schoolId, userId, capability, scope: "school", grantedByUserId: userId,
        reason: "Synthetic V2 QA site review", isBreakGlass: false, createdAt: CREATED_AT,
      });
    }
  }

  const profile = await ctx.db.query("schoolSiteProfiles").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique();
  if (profile) return;
  const rendererKey = "school-core-synthetic-v1";
  const rendererSchemaVersion = "1";
  const content: Doc<"schoolSiteRevisions">["content"] = {
    fields: [
      { fieldId: "school_name", value: { kind: "text", value: "V2 QA North Campus" } },
      { fieldId: "intro", value: { kind: "text", value: "Welcome to our synthetic school website draft." } },
    ],
    routeSeo: [],
  };
  const draftRevisionId = await ctx.db.insert("schoolSiteRevisions", {
    schoolId, revisionNumber: 0, state: "draft", rendererKey, rendererSchemaVersion, content,
    contentDigest: await sha256(contentCanonical(content)), approvalEvidenceIds: [], expectedDraftVersion: 1, ...stamp,
  });
  const profileId = await ctx.db.insert("schoolSiteProfiles", {
    schoolId, mode: "managed", status: "draft", rendererKey, rendererSchemaVersion, draftRevisionId, ...stamp,
  });
  const createdProfile = await ctx.db.get(profileId);
  if (!createdProfile) throw new ConvexError("V2 QA site profile not found.");
  checkedContent(createdProfile, content);
  await ctx.db.insert("schoolSiteAuditEvents", {
    schoolId, actorUserId: userId, eventType: "draft_saved", outcome: "success",
    summary: "Seeded a private synthetic draft", revisionId: draftRevisionId, createdAt: CREATED_AT,
  });
}

async function ensureClass(ctx: MutationCtx, schoolId: Id<"schools">, key: ClassKey, formTeacherId?: Id<"users">) {
  const { school: _school, ...fields } = CLASSES[key];
  const rows = (await ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(20)).filter(row => row.name === fields.name);
  if (rows.length > 1) throw new ConvexError("V2 QA class is ambiguous; review it before reseeding.");
  return rows[0]?._id ?? ctx.db.insert("classes", { schoolId, ...fields, formTeacherId, isArchived: false, ...stamp });
}

async function ensureSubjects(ctx: MutationCtx, schoolId: Id<"schools">) {
  const rows = await ctx.db.query("subjects").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(20);
  const ids = new Map<string, Id<"subjects">>();
  for (const [name, code] of SUBJECTS) {
    ids.set(code, rows.find(row => row.code === code)?._id ?? await ctx.db.insert("subjects", { schoolId, name, code, isArchived: false, ...stamp }));
  }
  return ids;
}

async function ensureOfferings(ctx: MutationCtx, schoolId: Id<"schools">, classId: Id<"classes">, subjects: Map<string, Id<"subjects">>, teacher?: { userId: Id<"users">; code: string }) {
  for (const [code, subjectId] of subjects) {
    const teacherId = teacher?.code === code ? teacher.userId : undefined;
    const offering = await ctx.db.query("classSubjects").withIndex("by_class_and_subject", q => q.eq("classId", classId).eq("subjectId", subjectId)).first();
    if (!offering) await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, teacherId, ...stamp });
    if (teacherId && !await ctx.db.query("teacherAssignments").withIndex("by_teacher_and_class_and_subject", q => q.eq("teacherId", teacherId).eq("classId", classId).eq("subjectId", subjectId)).first()) {
      await ctx.db.insert("teacherAssignments", { schoolId, teacherId, classId, subjectId, ...stamp });
    }
  }
}

async function ensureFamily(ctx: MutationCtx, schoolId: Id<"schools">, name: string, adminUserId: Id<"users">, parentUserId?: Id<"users">) {
  const families = (await ctx.db.query("families").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(20)).filter(row => row.name === name);
  if (families.length > 1) throw new ConvexError("V2 QA family is ambiguous; review it before reseeding.");
  const familyId = families[0]?._id ?? await ctx.db.insert("families", { schoolId, name, createdBy: adminUserId, updatedBy: adminUserId, ...stamp });
  if (parentUserId) {
    const links = await ctx.db.query("familyMembers").withIndex("by_family", q => q.eq("familyId", familyId)).take(10);
    if (!links.some(link => link.parentUserId === parentUserId)) {
      await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId, relationship: "Mother", isPrimaryContact: true, createdBy: adminUserId, updatedBy: adminUserId, ...stamp });
    }
  }
  return familyId;
}

async function ensureUninvitedGuardian(ctx: MutationCtx, schoolId: Id<"schools">) {
  const { email, name } = UNINVITED_GUARDIAN;
  const existing = await one(ctx.db.query("users").withIndex("by_school_and_email", q => q.eq("schoolId", schoolId).eq("email", email)).take(2), "guardian");
  if (existing && existing.role !== "parent") throw new ConvexError("V2 QA guardian role changed; review it before reseeding.");
  return existing?._id ?? ctx.db.insert("users", {
    schoolId, email, name, ...splitName(name), role: "parent", authId: `parent:${schoolId}:qa-v2-uninvited`, ...stamp,
  });
}

const accountIds = v.object({ admin: v.string(), gate: v.string(), ops: v.string(), teacher: v.string(), parent: v.string() });

export const reconcileV2QaFoundationInternal = internalMutation({
  args: { authIssuer: v.string(), authIds: accountIds, portraitStorageIds: v.array(v.id("_storage")) },
  returns: v.object({ northSchoolId: v.id("schools"), southSchoolId: v.id("schools"), unusedStorageIds: v.array(v.id("_storage")) }),
  handler: async (ctx, args) => {
    const fixture = await requireFixture(ctx);
    const conflicts = await inspectAccounts(ctx, fixture, ACCOUNT_KEYS.map(key => V2QA_ACCOUNTS[key].email), Object.values(args.authIds));
    if (conflicts.length) throw new ConvexError(`V2 QA account check failed: ${[...new Set(conflicts)].join("; ")}`);
    const northSchoolId = await ensureSchool(ctx, fixture, V2QA_NORTH_SLUG, "V2 QA North Campus", "North Campus");
    const southSchoolId = await ensureSchool(ctx, fixture, V2QA_SOUTH_SLUG, "V2 QA South Campus", "South Campus");
    const token = (key: V2QaAccountKey) => `${args.authIssuer}|${args.authIds[key]}`;
    const persons = {} as Record<V2QaAccountKey, Id<"persons">>;
    for (const key of ACCOUNT_KEYS) persons[key] = await ensurePerson(ctx, V2QA_ACCOUNTS[key], token(key), northSchoolId);

    const groupId = fixture.group?._id ?? await ctx.db.insert("schoolGroups", {
      name: "V2 QA Schools", slug: V2QA_GROUP_SLUG, proprietorPersonId: persons.admin, status: "active", ...stamp,
    });
    for (const [schoolId, isHeadquarters] of [[northSchoolId, true], [southSchoolId, false]] as const) {
      if (!await ctx.db.query("schoolGroupBranches").withIndex("by_group_and_school", q => q.eq("groupId", groupId).eq("schoolId", schoolId)).first()) {
        await ctx.db.insert("schoolGroupBranches", { groupId, schoolId, isHeadquarters, linkedAt: CREATED_AT });
      }
    }

    const member = (key: V2QaAccountKey, schoolId: Id<"schools">, role: Doc<"users">["role"], displayTitle: string, managed = true) => ensureMember(ctx, {
      schoolId, personId: persons[key], account: V2QA_ACCOUNTS[key], authId: args.authIds[key], token: token(key), role,
      isDefaultBranch: true, managed, displayTitle,
    });
    const admin = await member("admin", northSchoolId, "admin", "Proprietor");
    await ensureSiteDraft(ctx, northSchoolId, admin.userId);
    // A second branch user carries no token, so token lookup stays unambiguous and the membership decides access.
    await ensureMember(ctx, {
      schoolId: southSchoolId, personId: persons.admin, account: V2QA_ACCOUNTS.admin, authId: `${args.authIds.admin}:${V2QA_SOUTH_SLUG}`,
      role: "admin", isDefaultBranch: false, managed: true, displayTitle: "Proprietor",
    });
    const gate = await member("gate", northSchoolId, "staff", "Gate Security");
    const ops = await member("ops", northSchoolId, "staff", "Operations Officer");
    const teacher = await member("teacher", northSchoolId, "teacher", "Mathematics Teacher");
    const parent = await member("parent", northSchoolId, "parent", "Parent", false);
    await ensureGrants(ctx, gate.membershipId, GATE_CAPABILITIES, persons.admin);
    await ensureGrants(ctx, ops.membershipId, OPS_CAPABILITIES, persons.admin);
    await ensureGrants(ctx, teacher.membershipId, TEACHER_CAPABILITIES, persons.admin);
    if (!await ctx.db.query("schoolAdminLeadership").withIndex("by_school", q => q.eq("schoolId", northSchoolId)).first()) {
      await ctx.db.insert("schoolAdminLeadership", { schoolId: northSchoolId, leadAdminUserId: admin.userId, createdAt: CREATED_AT, updatedAt: CREATED_AT, updatedBy: admin.userId });
    }

    const southAdmin = await one(ctx.db.query("users").withIndex("by_school_and_email", q => q.eq("schoolId", southSchoolId).eq("email", V2QA_ACCOUNTS.admin.email)).take(2), "user");
    if (!southAdmin) throw new ConvexError("V2 QA South Campus admin is missing.");
    const calendars = new Map([[V2QA_NORTH_SLUG, await ensureCalendar(ctx, northSchoolId)], [V2QA_SOUTH_SLUG, await ensureCalendar(ctx, southSchoolId)]]);
    await ensureCalendar(ctx, northSchoolId, HISTORICAL_SESSION);
    const uninvitedGuardianId = await ensureUninvitedGuardian(ctx, northSchoolId);
    const schoolIds = new Map([[V2QA_NORTH_SLUG, northSchoolId], [V2QA_SOUTH_SLUG, southSchoolId]]);
    const adminUsers = new Map([[V2QA_NORTH_SLUG, admin.userId], [V2QA_SOUTH_SLUG, southAdmin._id]]);
    const subjects = new Map([[V2QA_NORTH_SLUG, await ensureSubjects(ctx, northSchoolId)], [V2QA_SOUTH_SLUG, await ensureSubjects(ctx, southSchoolId)]]);
    const classIds = {} as Record<ClassKey, Id<"classes">>;
    for (const key of Object.keys(CLASSES) as ClassKey[]) {
      const slug = CLASSES[key].school;
      const schoolId = schoolIds.get(slug);
      const offered = subjects.get(slug);
      if (!schoolId || !offered) throw new ConvexError("V2 QA school setup is incomplete.");
      classIds[key] = await ensureClass(ctx, schoolId, key, key === "jss2Gold" ? teacher.userId : undefined);
      await ensureOfferings(ctx, schoolId, classIds[key], offered, key === "jss2Gold" ? { userId: teacher.userId, code: "MTH" } : undefined);
    }

    const portraits = [...args.portraitStorageIds];
    for (const fixtureStudent of V2QA_STUDENTS) {
      const slug = CLASSES[fixtureStudent.classKey].school;
      const schoolId = schoolIds.get(slug);
      const adminUserId = adminUsers.get(slug);
      const calendar = calendars.get(slug);
      const offered = subjects.get(slug);
      if (!schoolId || !adminUserId || !calendar || !offered) throw new ConvexError("V2 QA school setup is incomplete.");
      const family = FAMILIES[fixtureStudent.family];
      const guardianId = fixtureStudent.family === "obi" ? parent.userId
        : slug === V2QA_NORTH_SLUG && fixtureStudent.family === "eze" ? uninvitedGuardianId : undefined;
      const familyId = await ensureFamily(ctx, schoolId, family.name, adminUserId, guardianId);
      const classId = classIds[fixtureStudent.classKey];
      let student = await one(ctx.db.query("students").withIndex("by_school_and_admission_number", q =>
        q.eq("schoolId", schoolId).eq("admissionNumber", fixtureStudent.admissionNumber)).take(2), "student");
      if (!student) {
        const userId = await ctx.db.insert("users", {
          schoolId, authId: `student:${schoolId}:${fixtureStudent.admissionNumber.toLowerCase()}`, name: fixtureStudent.name,
          ...splitName(fixtureStudent.name), email: studentEmail(fixtureStudent.admissionNumber), role: "student", ...stamp,
        });
        const studentId = await ctx.db.insert("students", {
          schoolId, classId, userId, familyId, admissionNumber: fixtureStudent.admissionNumber, gender: fixtureStudent.gender,
          guardianName: fixtureStudent.family === "obi" ? V2QA_ACCOUNTS.parent.name : `${family.name} Guardian`, guardianPhone: family.phone,
          isArchived: false, enrollmentStatus: "active", ...stamp,
        });
        await adjustSchoolEnrollmentCount(ctx, schoolId, 1);
        student = await ctx.db.get(studentId);
      }
      if (!student || student.classId !== classId) throw new ConvexError("V2 QA student placement changed; review it before reseeding.");
      if (!student.photoStorageId) {
        const photoStorageId = portraits.shift();
        if (photoStorageId) await ctx.db.patch(student._id, { photoStorageId, photoFileName: `${fixtureStudent.admissionNumber.toLowerCase()}.png`, photoContentType: "image/png", photoUpdatedAt: CREATED_AT });
      }
      for (const subjectId of offered.values()) {
        const selections = await ctx.db.query("studentSubjectSelections").withIndex("by_student", q => q.eq("studentId", student._id)).take(20);
        if (!selections.some(row => row.subjectId === subjectId && row.sessionId === calendar.sessionId)) {
          await ctx.db.insert("studentSubjectSelections", { schoolId, studentId: student._id, classId, subjectId, sessionId: calendar.sessionId, ...stamp });
        }
      }
    }
    return { northSchoolId, southSchoolId, unusedStorageIds: portraits };
  },
});

async function northContext(ctx: QueryCtx) {
  const school = await requireSeededSchool(ctx, V2QA_NORTH_SLUG);
  const schoolId = school._id;
  const byEmail = async (email: string) => {
    const user = await one(ctx.db.query("users").withIndex("by_school_and_email", q => q.eq("schoolId", schoolId).eq("email", email)).take(2), "user");
    const personId = user?.personId;
    if (!user || !personId) throw new ConvexError("Run the V2 QA foundation step first.");
    const membership = await one(ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", personId).eq("schoolId", schoolId)).take(2), "membership");
    if (!membership) throw new ConvexError("Run the V2 QA foundation step first.");
    return { user, membership, personId };
  };
  const [admin, teacher, ops] = [await byEmail(V2QA_ACCOUNTS.admin.email), await byEmail(V2QA_ACCOUNTS.teacher.email), await byEmail(V2QA_ACCOUNTS.ops.email)];
  const session = await fixtureSession(ctx, schoolId, CURRENT_SESSION);
  const historicalSession = await fixtureSession(ctx, schoolId, HISTORICAL_SESSION);
  const terms = await ctx.db.query("academicTerms").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(10);
  const term = terms.find(row => row.isActive && row.sessionId === session?._id);
  const secondTerm = terms.find(row => row.name === "Second Term" && row.sessionId === session?._id);
  const historicalTerm = terms.find(row => row.name === HISTORICAL_TERM && row.sessionId === historicalSession?._id);
  const classes = await ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(20);
  const jss2Gold = classes.find(row => row.name === CLASSES.jss2Gold.name);
  const primary5Blue = classes.find(row => row.name === CLASSES.primary5Blue.name);
  const subjects = await ctx.db.query("subjects").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(20);
  if (!session || !term || !secondTerm || !jss2Gold || !historicalSession || !historicalTerm || !primary5Blue) {
    throw new ConvexError("Run the V2 QA foundation step first.");
  }
  const student = async (admissionNumber: string) => {
    const row = await one(ctx.db.query("students").withIndex("by_school_and_admission_number", q => q.eq("schoolId", schoolId).eq("admissionNumber", admissionNumber)).take(2), "student");
    if (!row) throw new ConvexError("Run the V2 QA foundation step first.");
    return row;
  };
  const historicalPeriod = { schoolId, sessionId: historicalSession._id, termId: historicalTerm._id, classId: primary5Blue._id };
  return { school, schoolId, admin, teacher, ops, session, term, secondTerm, jss2Gold, historicalPeriod, subjects, student };
}

type NorthContext = Awaited<ReturnType<typeof northContext>>;
type ClassPeriod = { schoolId: Id<"schools">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; classId: Id<"classes"> };

async function ensureScores(ctx: MutationCtx, north: NorthContext, period: ClassPeriod, scoresByStudent: typeof SCORES) {
  const { schoolId, admin, teacher } = north;
  const grade = (total: number) => BANDS.find(band => total >= band.minScore && total <= band.maxScore) ?? BANDS[0];
  for (const [admissionNumber, scores] of Object.entries(scoresByStudent)) {
    const student = await north.student(admissionNumber);
    for (const [code, [ca1, ca2, ca3, exam]] of Object.entries(scores)) {
      const subject = north.subjects.find(row => row.code === code);
      if (!subject) throw new ConvexError("V2 QA subject is missing.");
      const existing = await ctx.db.query("assessmentRecords").withIndex("by_student_sheet", q => q.eq("schoolId", schoolId)
        .eq("sessionId", period.sessionId).eq("termId", period.termId).eq("classId", period.classId).eq("subjectId", subject._id).eq("studentId", student._id)).first();
      if (existing) continue;
      const total = ca1 + ca2 + ca3 + exam;
      const author = code === "MTH" ? teacher.user._id : admin.user._id;
      await ctx.db.insert("assessmentRecords", {
        ...period, subjectId: subject._id, studentId: student._id, ca1, ca2, ca3, examRawScore: exam, examScaledScore: exam, total,
        gradeLetter: grade(total).gradeLetter, remark: grade(total).remark, examInputModeSnapshot: "raw40", examRawMaxSnapshot: 40,
        status: "draft", enteredBy: author, updatedBy: author, ...stamp,
      });
    }
  }

}

async function ensureSplitReceipt(ctx: MutationCtx, north: NorthContext, period: ClassPeriod) {
  const { schoolId, admin } = north;
  const invoiceNumber = "V2QA-N-2026-2-001";
  const existing = await ctx.db.query("studentInvoices").withIndex("by_school_and_number", q =>
    q.eq("schoolId", schoolId).eq("invoiceNumber", invoiceNumber)).unique();
  if (existing) return;
  const student = await north.student(RELEASED_STUDENT);
  const amount = 35000;
  const invoiceId = await ctx.db.insert("studentInvoices", {
    ...period, origin: "adhoc", ledgerVersion: 0, studentId: student._id, invoiceNumber, feePlanNameSnapshot: "Second Term Fees",
    currency: "NGN", lineItems: [{ id: "tuition", label: "Tuition", amount, category: "tuition", order: 0 }], installmentSchedule: [],
    subtotal: 0, waiverAmount: 0, discountAmount: 0, totalAmount: 0, amountPaid: 0, balanceDue: 0, status: "issued",
    dueDate: at("2027-02-05"), issuedAt: at("2027-01-11"), issuedBy: admin.user._id, notes: "Synthetic QA invoice.", ...stamp,
  });
  const invoice = await ctx.db.get(invoiceId);
  if (!invoice) throw new ConvexError("V2 QA invoice not found.");
  const actor = { userId: admin.user._id, role: "v2_qa_seed", personId: admin.personId, membershipId: admin.membership._id };
  const amountMinor = nairaToMinor(amount);
  await postLedgerEntry(ctx, {
    kind: "charge", schoolId, invoice, actor, reason: "Synthetic QA Second Term invoice",
    amountMinor, idempotencyKey: `v2qa:charge:${invoiceNumber}`, request: invoiceNumber,
  });
  const reference = "V2QA-SPLIT-SYNTHETIC-001";
  const portalServiceFeeKobo = nairaToMinor(500);
  await postLedgerEntry(ctx, {
    kind: "payment", schoolId, invoice, actor, reason: "Synthetic QA online receipt; no gateway transaction.",
    amountMinor, idempotencyKey: `v2qa:payment:${invoiceNumber}`, request: reference,
    fundingSource: "family", provider: "paystack", providerMode: "test", externalSettlementRef: reference, allowUnapplied: false,
    receipt: {
      reference, paymentMethod: "online", reconciliationStatus: "reconciled", receivedAt: at("2027-01-15"),
      payerName: V2QA_ACCOUNTS.parent.name, payerEmail: V2QA_ACCOUNTS.parent.email,
      splitPaymentMetadata: {
        routingMode: "mode_b_split", grossAmountKobo: amountMinor + portalServiceFeeKobo,
        portalServiceFeeKobo, meloSaasFeeKobo: 0, meloConvenienceFeeKobo: portalServiceFeeKobo,
      },
    },
  });
}

export const reconcileV2QaRecordsInternal = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const north = await northContext(ctx);
    const { schoolId, admin, teacher, ops, session, term, jss2Gold } = north;
    const tuple = { schoolId, sessionId: session._id, termId: term._id, classId: jss2Gold._id };
    if (!await ctx.db.query("schoolAssessmentSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).first()) {
      await ctx.db.insert("schoolAssessmentSettings", { schoolId, examInputMode: "raw40", ca1Max: 20, ca2Max: 20, ca3Max: 20, examContributionMax: 40, isActive: true, ...stamp, updatedBy: admin.user._id });
    }
    if (!await ctx.db.query("gradingBands").withIndex("by_school", q => q.eq("schoolId", schoolId)).first()) {
      for (const band of BANDS) await ctx.db.insert("gradingBands", { schoolId, ...band, isActive: true, version: 1, ...stamp, updatedBy: admin.user._id });
    }
    await ensureScores(ctx, north, tuple, SCORES);
    const secondPeriod = { ...tuple, termId: north.secondTerm._id };
    await ensureScores(ctx, north, secondPeriod, { [RELEASED_STUDENT]: { MTH: [14, 16, 15, 30], ENG: [13, 15, 16, 29] } });
    await ensureSplitReceipt(ctx, north, secondPeriod);
    // Leave the historical policy, enrollment and reports for the recovery workflow.
    await ensureScores(ctx, north, north.historicalPeriod, { "V2QA-N-004": { MTH: [16, 15, 17, 31], ENG: [15, 14, 16, 28] } });

    if (!await ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).first()) {
      await ctx.db.insert("schoolBillingSettings", { schoolId, invoicePrefix: "V2QA", defaultCurrency: "NGN", defaultDueDays: 30, preferredProvider: "manual", paymentProviderMode: "test", allowManualPayments: true, allowOnlinePayments: false, ...stamp, updatedBy: admin.user._id });
    }
    const planName = "JSS 2 Gold First Term Fees";
    const lineItems = [
      { id: "tuition", label: "Tuition", amount: 85000, category: "tuition" as const, order: 0 },
      { id: "learning", label: "Learning resources", amount: 12000, category: "activity" as const, order: 1 },
      { id: "assessment", label: "Assessment", amount: 5000, category: "exam" as const, order: 2 },
    ];
    const plans = (await ctx.db.query("feePlans").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(20)).filter(row => row.name === planName);
    const feePlanId = plans[0]?._id ?? await ctx.db.insert("feePlans", {
      schoolId, name: planName, description: "Synthetic QA fee plan", currency: "NGN", billingMode: "class_default", targetClassIds: [jss2Gold._id], lineItems,
      installmentPolicy: { enabled: true, installmentCount: 2, intervalDays: 30, firstDueDays: 14 }, isActive: true, ...stamp, createdBy: admin.user._id, updatedBy: admin.user._id,
    });
    const applications = await ctx.db.query("feePlanApplications").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(20);
    const feePlanApplicationId = applications.find(row => row.feePlanId === feePlanId)?._id ?? await ctx.db.insert("feePlanApplications", {
      schoolId, feePlanId, classId: jss2Gold._id, sessionId: session._id, termId: term._id, studentCount: INVOICES.length, createdInvoiceCount: INVOICES.length, skippedInvoiceCount: 0, createdAt: CREATED_AT, updatedAt: CREATED_AT, createdBy: admin.user._id,
    });
    for (const [index, [admissionNumber, amountPaid]] of INVOICES.entries()) {
      const invoiceNumber = `V2QA-N-2026-1-${String(index + 1).padStart(3, "0")}`;
      if (await ctx.db.query("studentInvoices").withIndex("by_school_and_number", q => q.eq("schoolId", schoolId).eq("invoiceNumber", invoiceNumber)).first()) continue;
      const student = await north.student(admissionNumber);
      const invoiceId = await ctx.db.insert("studentInvoices", {
        schoolId, feePlanId, feePlanApplicationId, origin: "fee_plan", ledgerVersion: 0, studentId: student._id, classId: jss2Gold._id,
        sessionId: session._id, termId: term._id, invoiceNumber, feePlanNameSnapshot: planName, currency: "NGN", lineItems,
        installmentSchedule: [
          { id: "installment-1", label: "First installment", dueAt: at("2026-10-15"), amount: 51000, isPaid: amountPaid >= 51000 },
          { id: "installment-2", label: "Final installment", dueAt: at("2026-11-15"), amount: 51000, isPaid: amountPaid === INVOICE_TOTAL },
        ],
        subtotal: 0, waiverAmount: 0, discountAmount: 0, totalAmount: 0, amountPaid: 0, balanceDue: 0, status: "issued",
        dueDate: at("2026-11-15"), issuedAt: at("2026-09-14"), issuedBy: admin.user._id, notes: "Synthetic QA invoice. Payments are manual records only.", ...stamp,
      });
      const invoice = await ctx.db.get(invoiceId);
      if (!invoice) throw new ConvexError("V2 QA invoice not found.");
      const actor = { userId: admin.user._id, role: "v2_qa_seed" };
      await postLedgerEntry(ctx, { kind: "charge", schoolId, invoice, actor, reason: "Synthetic QA fee plan invoice", amountMinor: nairaToMinor(INVOICE_TOTAL), idempotencyKey: `v2qa:charge:${invoiceNumber}`, request: invoiceNumber });
      if (amountPaid > 0) {
        const reference = `V2QA-MANUAL-${String(index + 1).padStart(3, "0")}`;
        await postLedgerEntry(ctx, {
          kind: "payment", schoolId, invoice, actor, reason: "Synthetic QA manual payment; no gateway transaction.", amountMinor: nairaToMinor(amountPaid),
          idempotencyKey: `v2qa:payment:${invoiceNumber}`, request: reference, fundingSource: "family", provider: "manual", externalSettlementRef: reference, allowUnapplied: false,
          receipt: { reference, paymentMethod: "bank_transfer", reconciliationStatus: "reconciled", payerName: admissionNumber === RELEASED_STUDENT ? V2QA_ACCOUNTS.parent.name : "Synthetic payer", payerEmail: admissionNumber === RELEASED_STUDENT ? V2QA_ACCOUNTS.parent.email : undefined, receivedAt: at("2026-10-01") + index * 86_400_000 },
        });
      }
    }
    // Full payment clears the Gate; partial or missing payment holds.
    const clearanceKey = "v2qa-fixture-clearance";
    if (!await ctx.db.query("feeClearancePolicies").withIndex("by_school_and_idempotency_key", q => q.eq("schoolId", schoolId).eq("idempotencyKey", clearanceKey)).first()) {
      await ctx.db.insert("feeClearancePolicies", { schoolId, termId: term._id, enabled: true, milestones: [{ effectiveOn: "2026-09-07", minimumPercent: 100 }], version: 1, idempotencyKey: clearanceKey, updatedBy: admin.user._id, updatedAt: CREATED_AT });
    }

    const procurementKey = "v2qa-fixture-procurement-1";
    const logs = await ctx.db.query("opsProcurementLogs").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(50);
    if (!logs.some(row => row.idempotencyKey === procurementKey)) {
      await ctx.db.insert("opsProcurementLogs", {
        schoolId, branchId: schoolId, itemName: "Whiteboard markers", category: "Classroom supplies", quantity: 24, unitPriceMinor: 75000, totalMinor: 1800000,
        supplier: "Synthetic Stationery Ltd", approvalStatus: "pending", idempotencyKey: procurementKey, loggedByUserId: ops.user._id, loggedByPersonId: ops.personId,
        loggedAt: at("2026-10-05"), notes: "Synthetic QA purchase log",
      });
    }

    const topicSlug = "v2qa-jss2-fractions-and-ratios";
    const maths = north.subjects.find(row => row.code === "MTH");
    if (!maths) throw new ConvexError("V2 QA subject is missing.");
    if (!await ctx.db.query("knowledgeTopics").withIndex("by_school_and_slug", q => q.eq("schoolId", schoolId).eq("slug", topicSlug)).first()) {
      const title = "Fractions and Ratios";
      await ctx.db.insert("knowledgeTopics", {
        schoolId, subjectId: maths._id, level: CLASSES.jss2Gold.gradeName, termId: term._id, title, normalizedTitle: title.toLowerCase(), slug: topicSlug,
        summary: "Compare fractions and use ratios in everyday problems.", searchText: `${title} JSS 2 mathematics first term`, status: "active",
        ...stamp, createdBy: teacher.user._id, updatedBy: teacher.user._id,
      });
    }

    const credentialKey = "v2qa-fixture-credential";
    let credential = await ctx.db.query("agentMcpCredentials").withIndex("by_school_and_idempotency_key", q => q.eq("schoolId", schoolId).eq("idempotencyKey", credentialKey)).unique();
    if (!credential) {
      const issuer = admin.user.authTokenIdentifier?.split("|")[0] ?? "";
      const credentialId = await ctx.db.insert("agentMcpCredentials", {
        schoolId, branchId: schoolId, issuedForMembershipId: admin.membership._id, issuedForPersonId: admin.personId,
        issuerIdentity: { tokenIdentifier: admin.user.authTokenIdentifier ?? "", issuer, subject: admin.user.authId },
        label: "QA fixture agent (revoked)", scopes: ["read", "academics"], executionMode: "approval_required",
        // Not a SHA-256 digest, so no presented token can ever match it.
        secretDigest: `v2qa-fixture-disabled:${schoolId}`, tokenPrefix: "melo_mcp_v2qa", idempotencyKey: credentialKey, ttlHours: 24,
        expiresAt: CREATED_AT + 86_400_000, revocation: { personId: admin.personId, at: CREATED_AT + 3_600_000, reason: "Synthetic QA fixture", idempotencyKey: `${credentialKey}:revoke` },
      });
      credential = await ctx.db.get(credentialId);
      if (!credential) throw new ConvexError("V2 QA credential not found.");
      await auditMcp(ctx, credential, "agent_mcp.credential.issue", "success", "Issued an Agent Control credential.");
      await auditMcp(ctx, credential, "agent_mcp.tool.submit_change_set", "success", "Submitted an Agent Control change set for approval.");
    }
    const changeSetKey = "v2qa-fixture-change-set-1";
    if (!await ctx.db.query("agentChangeSets").withIndex("by_school_and_idempotency_key", q => q.eq("schoolId", schoolId).eq("idempotencyKey", changeSetKey)).first()) {
      await ctx.db.insert("agentChangeSets", {
        schoolId, branchId: schoolId, credentialId: credential._id, credentialLabel: credential.label, requestedByMembershipId: admin.membership._id,
        requestedByPersonId: admin.personId, code: "V2QA-1", title: "Add Further Mathematics", domain: "academics",
        operations: [{ kind: "create_subject", name: "Further Mathematics", code: "FMT" }],
        previewSummary: { operationCount: 1, affectedOperationCount: 1, skippedOperationCount: 0, scoreImpactWarnings: [], alwaysRequiresApproval: true, reversible: true, previewDigest: "v2qa-fixture-preview", previewedAt: CREATED_AT },
        status: "pending_approval", appliedAutomatically: false, idempotencyKey: changeSetKey,
      });
    }
    return null;
  },
});

async function ensureReports(ctx: MutationCtx, north: NorthContext, period: ClassPeriod, admissionNumbers: readonly string[]) {
  const { schoolId, admin } = north;
  const secondTerm = period.termId === north.secondTerm._id;
  // Freeze the fixture's grading policy as if the second term had been certified while active.
  const loadClassPeriod = secondTerm ? async () =>
    loadReportCardClassPeriod(ctx, await loadReportCardPeriod(ctx, period), period.classId, { forceActiveGradingPolicy: true }) : undefined;
  for (const admissionNumber of admissionNumbers) {
    const student = await north.student(admissionNumber);
    if (await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", student._id).eq("sessionId", period.sessionId).eq("termId", period.termId)).first()) continue;
    const { report, classTeacherSignatureStorageId } = await buildStudentReportCardWithSignature(ctx, {
      userId: admin.user._id, schoolId, role: "admin", isSchoolAdmin: true, studentId: student._id, sessionId: period.sessionId, termId: period.termId, preferredClassId: period.classId, loadClassPeriod,
    });
    if (report.summary.pendingSubjects > 0) throw new ConvexError("V2 QA certified fixture is missing scores.");
    await insertInitialCertification(ctx, { ...period, userId: admin.user._id, role: "admin", personId: admin.personId, membershipId: admin.membership._id, student, report, classTeacherSignatureStorageId });
  }

  // Chidi stays certified and unpublished in First Term; Zainab stays blocked.
  const released = await north.student(RELEASED_STUDENT);
  const inclusions = await ctx.db.query("classResultPublicationStudents").withIndex("by_school_and_student_and_session_and_term", q =>
    q.eq("schoolId", schoolId).eq("studentId", released._id).eq("sessionId", period.sessionId).eq("termId", period.termId)).take(1);
  if (inclusions.length) return;
  // Readiness only supports active terms. For the inactive synthetic term, use
  // the known fixture roster and its certified report rather than changing the calendar.
  const readiness = secondTerm ? null : await buildReadiness(withClassResultReadBudget(ctx), period);
  const row = readiness?.rows.find(item => item.studentId === released._id);
  const secondTermReport = secondTerm ? await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q =>
    q.eq("studentId", released._id).eq("sessionId", period.sessionId).eq("termId", period.termId)).unique() : null;
  const issuedReportCardId = secondTermReport?.schoolId === schoolId && secondTermReport.classId === period.classId
    ? secondTermReport._id : row?.status === "certified" ? row.issuedReportCardId : undefined;
  if (!issuedReportCardId) throw new ConvexError("V2 QA released fixture is not certified.");
  const cohortCount = V2QA_STUDENTS.filter(student => student.classKey === "jss2Gold").length;
  const active = await activePublicationFor(ctx, period);
  if (active && (active.releaseMode !== "partial" || active.status !== "released")) throw new ConvexError("V2 QA class release requires review.");
  const releasedAt = Date.now();
  let publicationId = active?._id;
  if (!publicationId) {
    publicationId = await ctx.db.insert("classResultPublications", {
      ...period, releaseMode: "partial", status: "released", releasedAt, releasedBy: admin.user._id, releasedByPersonId: admin.personId,
      releasedByMembershipId: admin.membership._id, reviewKey: readiness?.reviewKey ?? "v2qa-second-term-fixture", eligibleCount: readiness?.eligibleCount ?? cohortCount, certifiedCount: 1,
      excludedCount: readiness?.excludedCount ?? 0, notifyParentsOnRelease: false, examCoverageSummary: readiness?.examCoverageSummary ?? undefined,
    });
    if (readiness) await insertFrozenPolicyExclusions(ctx, period, publicationId, readiness.rows, releasedAt);
  }
  const waves = await ctx.db.query("classResultReleaseWaves").withIndex("by_publication_and_wave_number", q => q.eq("publicationId", publicationId)).take(100);
  const remainPendingCount = readiness?.rows.filter(item => item.studentId !== released._id && item.status !== "excluded").length ?? cohortCount - 1;
  const waveId = await ctx.db.insert("classResultReleaseWaves", {
    ...period, publicationId, waveNumber: waves.length + 1, releasedAt, releasedBy: admin.user._id, releasedByPersonId: admin.personId,
    releasedByMembershipId: admin.membership._id, idempotencyKey: `v2qa-fixture-release:${period.termId}:${released.admissionNumber}`, intentDigest: "v2qa-fixture",
    studentIds: [released._id], remainPendingCount,
  });
  await ctx.db.insert("classResultPublicationStudents", { ...period, publicationId, studentId: released._id, releasedAt, issuedReportCardId, releaseWaveId: waveId });
  await recordAuditEventHelper(ctx, {
    schoolId, actorKind: "user", actorPersonId: admin.personId, actorMembershipId: admin.membership._id, actorEmailSnapshot: "admin",
    module: "academic", action: "result_release.publish_wave", targetType: "classResultReleaseWaves", targetId: waveId, outcome: "success",
    alertTier: "tier1_critical", safeSummary: `Published release wave ${waves.length + 1}: 1 report now visible to families, ${remainPendingCount} remaining unpublished`,
  });
}

export const reconcileV2QaReportsInternal = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const north = await northContext(ctx);
    const { schoolId, session, term, jss2Gold } = north;
    const period = { schoolId, sessionId: session._id, termId: term._id, classId: jss2Gold._id };
    await ensureReports(ctx, north, period, CERTIFIED_STUDENTS);
    await ensureReports(ctx, north, { ...period, termId: north.secondTerm._id }, [RELEASED_STUDENT]);
    return null;
  },
});

export const summarizeV2QaFixtureInternal = internalQuery({
  args: {},
  returns: v.object({
    northSchoolId: v.id("schools"), southSchoolId: v.id("schools"), students: v.number(), issuedReportCards: v.number(), releasedReportCards: v.number(),
  }),
  handler: async (ctx) => {
    const north = await requireSeededSchool(ctx, V2QA_NORTH_SLUG);
    const south = await requireSeededSchool(ctx, V2QA_SOUTH_SLUG);
    const count = async (schoolId: Id<"schools">) => (await ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(100)).length;
    return {
      northSchoolId: north._id, southSchoolId: south._id, students: await count(north._id) + await count(south._id),
      issuedReportCards: (await ctx.db.query("issuedReportCards").withIndex("by_school", q => q.eq("schoolId", north._id)).take(100)).length,
      releasedReportCards: (await ctx.db.query("classResultPublicationStudents").withIndex("by_school", q => q.eq("schoolId", north._id)).take(100)).length,
    };
  },
});
