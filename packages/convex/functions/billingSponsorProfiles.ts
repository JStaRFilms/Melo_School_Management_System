import { MAX_SPONSOR_LINKED_STUDENTS } from "@school/shared/sponsor-profiles";
import { formatClassDisplayName } from "@school/shared/name-format";
import { paginationOptsValidator } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { sponsorProfileFields, sponsorProfileStatus } from "../schema/v2Finance";
import { normalizeDeliverableEmail } from "./academic/emailSender";
import { getReadableUserName } from "./academic/studentNameCompat";
import { financeActor, financePage } from "./billingFinanceAccess";
import { financeAudit, financeKey, fullLedgerReversal } from "./billingLedger";

const scope = { schoolId: v.id("schools") };
const profileScope = { ...scope, sponsorProfileId: v.id("sponsorProfiles") };
const saveArgs = v.object({ ...scope, ...sponsorProfileFields,
  sponsorProfileId: v.optional(v.id("sponsorProfiles")), linkedStudentIds: v.optional(v.array(v.id("students"))),
});
const statusArgs = { ...profileScope, status: sponsorProfileStatus };
const writeCapability = "finance.payments.record_manual";
const readCapability = "finance.reports.view";

async function getSchoolSponsor(ctx: QueryCtx, schoolId: Id<"schools">, id: Id<"sponsorProfiles">) {
  const profile = await ctx.db.get("sponsorProfiles", id);
  return profile?.schoolId === schoolId ? profile : null;
}

async function requireSchoolSponsor(ctx: QueryCtx, schoolId: Id<"schools">, id: Id<"sponsorProfiles">) {
  const profile = await getSchoolSponsor(ctx, schoolId, id);
  if (!profile) throw new ConvexError("Sponsor not found in this school.");
  return profile;
}

export const listSponsorProfiles = query({
  args: { ...scope, status: v.optional(sponsorProfileStatus), search: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { schoolId, status, search, paginationOpts }) => {
    await financeActor(ctx, schoolId, readCapability);
    const term = search?.trim();
    if (term && term.length > 120) throw new ConvexError("Search using up to 120 characters.");
    const options = financePage(paginationOpts);
    const profiles = ctx.db.query("sponsorProfiles");
    const result = term
      ? await profiles.withSearchIndex("search_name", q => {
        const matching = q.search("name", term).eq("schoolId", schoolId);
        return status ? matching.eq("status", status) : matching;
      }).paginate(options)
      : await (status
        ? profiles.withIndex("by_school_and_status", q => q.eq("schoolId", schoolId).eq("status", status))
        : profiles.withIndex("by_school", q => q.eq("schoolId", schoolId))).order("desc").paginate(options);
    return { ...result, page: result.page.map(({ _id, name, sponsorType, status, linkedStudentIds, totalCreditRecordedMinor }) => ({
      _id, name, sponsorType, status, linkedStudentCount: linkedStudentIds.length, totalCreditRecordedMinor,
    })) };
  },
});

export const getSponsorProfileDetail = query({
  args: { ...profileScope, historyPaginationOpts: v.optional(paginationOptsValidator) },
  handler: async (ctx, { schoolId, sponsorProfileId, historyPaginationOpts }) => {
    await financeActor(ctx, schoolId, readCapability);
    const profile = await getSchoolSponsor(ctx, schoolId, sponsorProfileId);
    if (!profile) return null;
    const [linkedStudents, history] = await Promise.all([
      Promise.all(profile.linkedStudentIds.map(async studentId => {
        const student = await ctx.db.get("students", studentId);
        if (!student || student.schoolId !== schoolId) return null;
        const [user, classDoc] = await Promise.all([ctx.db.get("users", student.userId), ctx.db.get("classes", student.classId)]);
        const currentClass = classDoc?.schoolId === schoolId ? classDoc : null;
        return { studentId, admissionNumber: student.admissionNumber,
          name: user?.schoolId === schoolId ? getReadableUserName(user).displayName : null,
          classId: currentClass?._id ?? null, className: currentClass ? formatClassDisplayName(currentClass) : null,
          status: profile.status === "archived" || student.isArchived || user?.isArchived || (student.enrollmentStatus && student.enrollmentStatus !== "active")
            ? "inactive" as const : "active" as const,
        };
      })),
      ctx.db.query("sponsorProfileLedgerEntries").withIndex("by_school_and_profile", q =>
        q.eq("schoolId", schoolId).eq("sponsorProfileId", sponsorProfileId)).order("desc")
        .paginate(financePage(historyPaginationOpts ?? { cursor: null, numItems: 25 })),
    ]);
    const rows = await Promise.all(history.page.map(async ({ entryId, sponsorCreditId }) => {
      const entry = await ctx.db.get("ledgerEntries", entryId);
      if (!entry || entry.schoolId !== schoolId || (entry.kind !== "sponsor_credit" && entry.kind !== "sponsor_allocation")) return null;
      const reversal = await fullLedgerReversal(ctx, entry);
      return { entryId, kind: entry.kind, amountMinor: entry.amountMinor, currency: entry.currency,
        recordedAt: entry.recordedAt, receiptNumber: entry.receiptNumber ?? null, reference: entry.externalReference ?? null,
        studentId: entry.studentId ?? null, invoiceId: entry.invoiceId ?? null, sponsorCreditId,
        reversed: reversal !== null, reversedAt: reversal?.recordedAt ?? null,
      };
    }));
    return { profile, linkedStudents: linkedStudents.filter(row => row !== null),
      history: { ...history, page: rows.filter(row => row !== null) } };
  },
});

function clean(value: string | undefined, max: number, label: string) {
  const text = value?.trim();
  if (text && text.length > max) throw new ConvexError(`${label} must be ${max} characters or fewer.`);
  return text;
}

function normalizeSave(args: Infer<typeof saveArgs>) {
  const name = clean(args.name, 120, "Sponsor name");
  if (!name) throw new ConvexError("Enter a sponsor name.");
  const email = normalizeDeliverableEmail(args.contactEmail);
  if (args.contactEmail?.trim() && !email) throw new ConvexError("Enter a valid contact email address.");
  const ids = args.linkedStudentIds;
  if (ids && (ids.length > MAX_SPONSOR_LINKED_STUDENTS || new Set(ids).size !== ids.length)) {
    throw new ConvexError(`Choose up to ${MAX_SPONSOR_LINKED_STUDENTS} different students.`);
  }
  return { name, sponsorType: args.sponsorType, contactEmail: email ?? args.contactEmail?.trim(),
    contactName: clean(args.contactName, 120, "Contact name"), contactPhone: clean(args.contactPhone, 40, "Contact phone"),
    notes: clean(args.notes, 2000, "Notes"), linkedStudentIds: ids?.slice().sort(),
  };
}

async function reviewSave(ctx: QueryCtx, args: Infer<typeof saveArgs>, input: ReturnType<typeof normalizeSave>) {
  const previous = args.sponsorProfileId ? await requireSchoolSponsor(ctx, args.schoolId, args.sponsorProfileId) : null;
  if (input.linkedStudentIds) {
    const students = await Promise.all(input.linkedStudentIds.map(id => ctx.db.get("students", id)));
    if (students.some(student => student?.schoolId !== args.schoolId)) throw new ConvexError("Choose students from this school.");
  }
  const { contactEmail, contactName, contactPhone, notes } = input;
  const linkedStudentIds = input.linkedStudentIds ?? previous?.linkedStudentIds ?? [];
  const patch = {
    name: input.name, sponsorType: input.sponsorType, linkedStudentIds,
    ...(contactName !== undefined ? { contactName: contactName || undefined } : {}),
    ...(contactEmail !== undefined ? { contactEmail: contactEmail || undefined } : {}),
    ...(contactPhone !== undefined ? { contactPhone: contactPhone || undefined } : {}),
    ...(notes !== undefined ? { notes: notes || undefined } : {}),
  };
  return { previous, patch };
}

export const previewSaveSponsorProfile = query({
  args: saveArgs.fields,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, writeCapability);
    const { previous, patch } = await reviewSave(ctx, args, normalizeSave(args));
    const priorStudents = previous?.linkedStudentIds ?? [];
    return { name: patch.name, sponsorProfileId: previous?._id ?? null, status: previous?.status ?? "active",
      linkedStudentCount: patch.linkedStudentIds.length,
      addedStudentIds: patch.linkedStudentIds.filter(id => !priorStudents.includes(id)),
      removedStudentIds: priorStudents.filter(id => !patch.linkedStudentIds.includes(id)),
    };
  },
});

async function writeSponsorProfile(ctx: MutationCtx, schoolId: Id<"schools">, idempotencyKey: string, request: unknown,
  actor: Awaited<ReturnType<typeof financeActor>>, write: () => Promise<{ id: Id<"sponsorProfiles">; action?: string }>) {
  const key = financeKey(idempotencyKey);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(request)));
  const requestHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const existing = await ctx.db.query("sponsorProfileOperations").withIndex("by_school_and_key", q =>
    q.eq("schoolId", schoolId).eq("idempotencyKey", key)).unique();
  if (existing) {
    if (existing.requestHash !== requestHash) throw new ConvexError("This request reference has already been used for different details.");
    return existing.sponsorProfileId;
  }
  const { id, action } = await write();
  await ctx.db.insert("sponsorProfileOperations", { schoolId, idempotencyKey: key, requestHash, sponsorProfileId: id });
  if (action) await financeAudit(ctx, schoolId, actor, action, "sponsorProfile", id, key);
  return id;
}

export const saveSponsorProfile = mutation({
  args: saveArgs.extend({ idempotencyKey: v.string() }).fields,
  returns: v.id("sponsorProfiles"),
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, writeCapability);
    const input = normalizeSave(args);
    return writeSponsorProfile(ctx, args.schoolId, args.idempotencyKey, ["save", args.sponsorProfileId, input], actor, async () => {
      const { previous, patch } = await reviewSave(ctx, args, input);
      const now = Date.now();
      const changes = { ...patch, updatedAt: now, updatedBy: actor.userId };
      if (previous) {
        await ctx.db.patch("sponsorProfiles", previous._id, changes);
        return { id: previous._id, action: "sponsor_profile_updated" };
      }
      const id = await ctx.db.insert("sponsorProfiles", { ...changes, schoolId: args.schoolId, status: "active",
        totalCreditRecordedMinor: 0, createdAt: now, createdBy: actor.userId });
      return { id, action: "sponsor_profile_created" };
    });
  },
});

export const previewSetSponsorProfileStatus = query({
  args: statusArgs,
  handler: async (ctx, { schoolId, sponsorProfileId, status }) => {
    await financeActor(ctx, schoolId, writeCapability);
    const profile = await requireSchoolSponsor(ctx, schoolId, sponsorProfileId);
    return { sponsorProfileId, currentStatus: profile.status, status, linkedStudentCount: profile.linkedStudentIds.length };
  },
});

export const setSponsorProfileStatus = mutation({
  args: { ...statusArgs, idempotencyKey: v.string() },
  returns: v.id("sponsorProfiles"),
  handler: async (ctx, { schoolId, sponsorProfileId, status, idempotencyKey }) => {
    const actor = await financeActor(ctx, schoolId, writeCapability);
    return writeSponsorProfile(ctx, schoolId, idempotencyKey, ["status", sponsorProfileId, status], actor, async () => {
      const profile = await requireSchoolSponsor(ctx, schoolId, sponsorProfileId);
      if (profile.status === status) return { id: profile._id };
      await ctx.db.patch("sponsorProfiles", profile._id, { status, updatedAt: Date.now(), updatedBy: actor.userId });
      return { id: profile._id, action: status === "archived" ? "sponsor_profile_archived" : "sponsor_profile_restored" };
    });
  },
});
