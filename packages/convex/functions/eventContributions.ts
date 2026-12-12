import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { action, internalQuery, mutation, query, type QueryCtx } from "../_generated/server";
import { contributionSelection } from "../schema/v2BillingEmail";
import { resolvePortalStudentContext } from "./academic/portalIdentity";
import { requireCapability } from "./academic/rbac";
import { isCurrentEnrollment } from "./academic/studentEnrollmentCounts";
import { financeActor } from "./billingFinanceAccess";
import { financeAudit, financeKey, invoiceVersion } from "./billingLedger";
import { requireSchoolModule } from "./foundation/moduleAccess";
import { FALLBACK_NIGERIAN_BANKS } from "./foundation/nigerianBanks";

type Selection = Infer<typeof contributionSelection>;
const scope = { schoolId: v.id("schools"), eventId: v.id("schoolEvents"), selection: contributionSelection };
const maxInvitees = 25;
const maxInvitationDays = 30 * 24 * 60 * 60 * 1000;

async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
}

const eventVersion = (event: Doc<"schoolEvents">) => JSON.stringify([event.updatedAt, event.notificationRevision, event.title, event.startDate, event.endDate]);
const normalizeSelection = (selection: Selection): Selection => "studentIds" in selection
  ? { ...selection, studentIds: [...selection.studentIds].sort() } : selection;

export async function contributionActor(ctx: QueryCtx, schoolId: Id<"schools">) {
  const actor = await financeActor(ctx, schoolId, "finance.reports.view");
  await requireCapability(ctx, schoolId, "academic.classes.manage");
  await requireCapability(ctx, schoolId, "comms.parents.send");
  await requireSchoolModule(ctx, schoolId, "familyPortal");
  return actor;
}

function latestContribution(ctx: QueryCtx, schoolId: Id<"schools">, eventId: Id<"schoolEvents">, kind: Selection["kind"]) {
  return ctx.db.query("eventContributions").withIndex("by_school_event_kind", q =>
    q.eq("schoolId", schoolId).eq("eventId", eventId).eq("kind", kind)).order("desc").first();
}

function reviewedDestination(account: Doc<"schoolBankAccounts">) {
  if (account.status !== "active" || account.currency !== "NGN" || !account.verifiedAt ||
      !account.verifiedAccountName?.trim() || !/^\d{10}$/.test(account.accountNumber)) return null;
  const banks = FALLBACK_NIGERIAN_BANKS.filter(bank => bank.code === account.bankCode);
  if (banks.length !== 1 || !banks[0].active) return null;
  return { bankName: banks[0].name, accountName: account.verifiedAccountName, lastFour: account.accountNumber.slice(-4) };
}

async function approvedAccount(ctx: QueryCtx, schoolId: Id<"schools">, id: Id<"schoolBankAccounts">) {
  const account = await ctx.db.get("schoolBankAccounts", id);
  if (account?.schoolId !== schoolId) return null;
  const display = reviewedDestination(account);
  if (!display) return null;
  return { accountNumber: account.accountNumber, display, version: await digest([account._id, account.updatedAt,
    account.verifiedAt, account.bankCode, account.accountNumber, display.bankName, display.accountName, account.currency]) };
}

async function reviewedLearner(ctx: QueryCtx, student: Doc<"students">) {
  const user = await ctx.db.get("users", student.userId);
  return { id: student._id, name: user?.schoolId === student.schoolId ? user.name : null, admissionNumber: student.admissionNumber };
}

async function contributionBill(ctx: QueryCtx, schoolId: Id<"schools">, invoiceId: Id<"studentInvoices">) {
  const invoice = await ctx.db.get("studentInvoices", invoiceId);
  if (invoice?.schoolId !== schoolId || !["issued", "overdue", "partially_paid"].includes(invoice.status) ||
      invoice.revokedAt != null || !Number.isFinite(invoice.balanceDue) || invoice.balanceDue <= 0) return null;
  const [student, term, klass] = await Promise.all([
    ctx.db.get("students", invoice.studentId), ctx.db.get("academicTerms", invoice.termId), ctx.db.get("classes", invoice.classId),
  ]);
  return student?.schoolId === schoolId && isCurrentEnrollment(student) && term?.schoolId === schoolId &&
    term.sessionId === invoice.sessionId && klass?.schoolId === schoolId ? invoice : null;
}

async function reviewSelection(ctx: QueryCtx, args: { schoolId: Id<"schools">; eventId: Id<"schoolEvents">; selection: Selection }, now: number) {
  const { schoolId, eventId } = args;
  const selection = normalizeSelection(args.selection);
  const [event, previous] = await Promise.all([ctx.db.get("schoolEvents", eventId), latestContribution(ctx, schoolId, eventId, selection.kind)]);
  if (event?.schoolId !== schoolId || event.isArchived) throw new ConvexError("Event not found in this school.");
  let invoice: Doc<"studentInvoices"> | null = null;
  let inviteFamilies: Doc<"eventContributions">["inviteFamilies"];
  let learners: Awaited<ReturnType<typeof reviewedLearner>>[] = [];
  let destination: Awaited<ReturnType<typeof approvedAccount>> = null;
  if ("invoiceId" in selection) {
    invoice = await contributionBill(ctx, schoolId, selection.invoiceId);
    if (!invoice) throw new ConvexError("Choose an existing issued bill with an unpaid balance.");
    const student = await ctx.db.get("students", invoice.studentId);
    if (student) learners = [await reviewedLearner(ctx, student)];
  } else if ("bankAccountId" in selection) {
    if (!Number.isSafeInteger(selection.expiresAt) || selection.expiresAt <= now || selection.expiresAt - now > maxInvitationDays ||
        !selection.studentIds.length || selection.studentIds.length > maxInvitees || new Set(selection.studentIds).size !== selection.studentIds.length) {
      throw new ConvexError("Choose up to 25 different students and a closing date within 30 days.");
    }
    const students = await Promise.all(selection.studentIds.map(id => ctx.db.get("students", id)));
    const families = await Promise.all(students.map(student => student?.familyId ? ctx.db.get("families", student.familyId) : null));
    if (students.some((student, i) => student?.schoolId !== schoolId || !isCurrentEnrollment(student) || families[i]?.schoolId !== schoolId)) {
      throw new ConvexError("Choose current students with a linked family in this school.");
    }
    inviteFamilies = students.flatMap((student, i) => student && families[i] ? [{ studentId: student._id, familyId: families[i]._id }] : []);
    destination = await approvedAccount(ctx, schoolId, selection.bankAccountId);
    if (!destination) throw new ConvexError("Choose an active, verified school account with a recognized bank code.");
    learners = await Promise.all(students.flatMap(student => student ? [reviewedLearner(ctx, student)] : []));
  } else if (!previous || "revoke" in previous.selection) {
    throw new ConvexError("There is no active contribution to remove.");
  }
  const version = eventVersion(event);
  const reviewedVersion = await digest([schoolId, eventId, previous?._id, version, selection, destination?.version, inviteFamilies, learners,
    invoice && [invoiceVersion(invoice), invoice.studentId, invoice.termId, invoice.classId]]);
  return { event, previousId: previous?._id, version, selection, invoice, destination, inviteFamilies, learners, reviewedVersion };
}

export const getContributionOptions = query({
  args: { schoolId: v.id("schools"), eventId: v.id("schoolEvents"), invoiceNumber: v.optional(v.string()), admissionNumber: v.optional(v.string()) },
  handler: async (ctx, args) => {
    try { await contributionActor(ctx, args.schoolId); }
    catch (error) { if (error instanceof ConvexError) return null; throw error; }
    const event = await ctx.db.get("schoolEvents", args.eventId);
    if (event?.schoolId !== args.schoolId || event.isArchived) return null;
    const invoiceNumber = args.invoiceNumber?.trim();
    const admissionNumber = args.admissionNumber?.trim();
    const [matches, students, accounts, required, optional] = await Promise.all([
      invoiceNumber && invoiceNumber.length <= 200 ? ctx.db.query("studentInvoices").withIndex("by_school_and_number", q =>
        q.eq("schoolId", args.schoolId).eq("invoiceNumber", invoiceNumber)).take(2) : [],
      admissionNumber && admissionNumber.length <= 200 ? ctx.db.query("students").withIndex("by_school_and_admission_number", q =>
        q.eq("schoolId", args.schoolId).eq("admissionNumber", admissionNumber)).take(2) : [],
      ctx.db.query("schoolBankAccounts").withIndex("by_school", q => q.eq("schoolId", args.schoolId)).take(51),
      latestContribution(ctx, args.schoolId, args.eventId, "required_contribution"),
      latestContribution(ctx, args.schoolId, args.eventId, "optional_contribution"),
    ]);
    const invoice = matches.length === 1 ? await contributionBill(ctx, args.schoolId, matches[0]._id) : null;
    const student = students.length === 1 && isCurrentEnrollment(students[0]) ? students[0] : null;
    const studentUser = student ? await ctx.db.get("users", student.userId) : null;
    const verifiedAccounts = accounts.length <= 50 ? accounts.flatMap(account => {
      const display = reviewedDestination(account);
      return display ? [{ id: account._id, bankName: display.bankName, lastFour: display.lastFour }] : [];
    }) : [];
    return { invoice: invoice && { id: invoice._id, number: invoice.invoiceNumber, amount: invoice.balanceDue, currency: invoice.currency },
      student: student && studentUser?.schoolId === args.schoolId ? { id: student._id, name: studentUser.name, admissionNumber: student.admissionNumber } : null,
      accounts: verifiedAccounts,
      hasRequiredLink: Boolean(required && !("revoke" in required.selection)), hasOptionalInvite: Boolean(optional && !("revoke" in optional.selection)) };
  },
});

export const previewEventContribution = query({
  args: { ...scope, asOf: v.number() },
  handler: async (ctx, args) => {
    await contributionActor(ctx, args.schoolId);
    if (!Number.isSafeInteger(args.asOf) || args.asOf <= 0) throw new ConvexError("Choose a valid review date.");
    const { event, selection, invoice, destination, learners, reviewedVersion } = await reviewSelection(ctx, args, args.asOf);
    return { eventTitle: event.title, selection, learners, reviewedVersion,
      invoice: invoice && { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, studentId: invoice.studentId,
        studentName: learners[0]?.name ?? null, admissionNumber: learners[0]?.admissionNumber,
        balanceDue: invoice.balanceDue, currency: invoice.currency },
      destination: destination?.display ?? null };
  },
});

export const saveEventContribution = mutation({
  args: { ...scope, reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await contributionActor(ctx, args.schoolId);
    const idempotencyKey = financeKey(args.idempotencyKey);
    const prior = await ctx.db.query("eventContributions").withIndex("by_school_and_key", q =>
      q.eq("schoolId", args.schoolId).eq("idempotencyKey", idempotencyKey)).take(2);
    if (prior.length) {
      const [saved] = prior;
      if (prior.length !== 1 || saved.actorId !== actor.userId || saved.eventId !== args.eventId || saved.reviewedVersion !== args.reviewedVersion ||
          JSON.stringify(saved.selection) !== JSON.stringify(normalizeSelection(args.selection))) throw new ConvexError("This request was used for a different contribution review.");
      return saved._id;
    }
    const review = await reviewSelection(ctx, args, Date.now());
    if (review.reviewedVersion !== args.reviewedVersion) throw new ConvexError("The contribution changed. Review it again before saving.");
    const id = await ctx.db.insert("eventContributions", { schoolId: args.schoolId, eventId: args.eventId, kind: review.selection.kind,
      selection: review.selection, eventVersion: review.version, accountVersion: review.destination?.version,
      expiresAt: "expiresAt" in review.selection ? review.selection.expiresAt : undefined,
      inviteFamilies: review.inviteFamilies, idempotencyKey,
      reviewedVersion: review.reviewedVersion, actorId: actor.userId });
    if (review.selection.kind === "optional_contribution") {
      if (review.previousId) {
        const previousId = review.previousId;
        const invitees = await ctx.db.query("eventContributionInvitees").withIndex("by_contribution", q =>
          q.eq("contributionId", previousId)).take(maxInvitees + 1);
        if (invitees.length > maxInvitees) throw new ConvexError("The previous invitation could not be replaced.");
        await Promise.all(invitees.map(row => ctx.db.delete("eventContributionInvitees", row._id)));
      }
      if ("studentIds" in review.selection) {
        const { studentIds, expiresAt } = review.selection;
        await Promise.all(studentIds.map(studentId => ctx.db.insert("eventContributionInvitees", {
          schoolId: args.schoolId, studentId, contributionId: id, expiresAt,
        })));
      }
    }
    await financeAudit(ctx, args.schoolId, actor, "reviewed_event_contribution", "eventContribution", id, idempotencyKey);
    return id;
  },
});

export async function readEventContribution(ctx: QueryCtx, id: Id<"eventContributions">, schoolId: Id<"schools">, now: number) {
  const row = await ctx.db.get("eventContributions", id);
  if (row?.schoolId !== schoolId || "revoke" in row.selection || row.kind !== row.selection.kind) return null;
  const [event, latest] = await Promise.all([ctx.db.get("schoolEvents", row.eventId), latestContribution(ctx, schoolId, row.eventId, row.kind)]);
  if (latest?._id !== row._id || event?.schoolId !== schoolId || event.isArchived || eventVersion(event) !== row.eventVersion) return null;
  if ("invoiceId" in row.selection) {
    const invoice = await contributionBill(ctx, schoolId, row.selection.invoiceId);
    return invoice ? { kind: "required_contribution" as const, event, invoice, studentIds: [invoice.studentId] } : null;
  }
  const invite = row.selection;
  if (!Number.isSafeInteger(now) || invite.expiresAt !== row.expiresAt || invite.expiresAt <= now ||
      !invite.studentIds.length || invite.studentIds.length > maxInvitees ||
      row.inviteFamilies?.length !== invite.studentIds.length || row.inviteFamilies.some((target, i) => target.studentId !== invite.studentIds[i])) return null;
  const destination = await approvedAccount(ctx, schoolId, invite.bankAccountId);
  if (!destination || destination.version !== row.accountVersion) return null;
  const studentIds = (await Promise.all(row.inviteFamilies.map(async ({ studentId, familyId }) => {
    const [student, family] = await Promise.all([ctx.db.get("students", studentId), ctx.db.get("families", familyId)]);
    return student?.schoolId === schoolId && family?.schoolId === schoolId && student.familyId === familyId && isCurrentEnrollment(student) ? studentId : null;
  }))).flatMap(id => id ? [id] : []);
  return { kind: "optional_contribution" as const, event, studentIds, destination, expiresAt: invite.expiresAt };
}

export const listOwnOptionalContributions = action({
  args: { studentId: v.id("students") },
  handler: async (ctx, args): Promise<Array<{ contributionId: Id<"eventContributions">; eventTitle: string; expiresAt: number;
    bankName: string; accountName: string; accountNumber: string }>> =>
    ctx.runQuery(internal.functions.eventContributions.readOwnOptionalContributions, { ...args, asOf: Date.now() }),
});

async function ownOptionalContributions(ctx: QueryCtx, studentId: Id<"students">, asOf: number) {
  const { role, schoolId, student } = await resolvePortalStudentContext(ctx, { studentId });
  if (role !== "parent" || !isCurrentEnrollment(student) || !student.familyId || (await ctx.db.get("families", student.familyId))?.schoolId !== schoolId) return [];
  await requireSchoolModule(ctx, schoolId, "familyPortal", "billing");
  if (!Number.isSafeInteger(asOf) || asOf <= 0) return [];
  const rows = await ctx.db.query("eventContributionInvitees").withIndex("by_school_student_expiry", q =>
    q.eq("schoolId", schoolId).eq("studentId", student._id).gt("expiresAt", asOf)).take(100);
  return (await Promise.all(rows.map(async ({ contributionId }) => {
    const contribution = await readEventContribution(ctx, contributionId, schoolId, asOf);
    if (contribution?.kind !== "optional_contribution" || !contribution.studentIds.includes(student._id)) return null;
    const { display, accountNumber } = contribution.destination;
    return { contributionId, eventTitle: contribution.event.title, expiresAt: contribution.expiresAt,
      bankName: display.bankName, accountName: display.accountName, accountNumber };
  }))).flatMap(row => row ? [row] : []);
}

export const readOwnOptionalContributions = internalQuery({
  args: { studentId: v.id("students"), asOf: v.number() },
  handler: (ctx, args) => ownOptionalContributions(ctx, args.studentId, args.asOf),
});

// The reactive list never returns account details. Opening an invitation rechecks with server time.
export const listOwnOptionalContributionSummaries = query({
  args: { studentId: v.id("students"), asOf: v.number() },
  handler: async (ctx, { studentId, asOf }) => {
    try {
      const rows = await ownOptionalContributions(ctx, studentId, asOf);
      return rows.map(({ contributionId, eventTitle, expiresAt }) => ({ contributionId, eventTitle, expiresAt }));
    } catch (error) {
      if (error instanceof ConvexError) return [];
      throw error;
    }
  },
});
