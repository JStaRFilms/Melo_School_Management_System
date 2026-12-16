import { ConvexError, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { billingRunActor, billingRunConflict, billingRunInput, billingRunRow } from "../schema/v2Finance";
import { bankTransferSnapshot, maskAccountNumber, resolveInvoiceBankAccount } from "./academic/bankAccounts";
import { getActiveSession } from "./academic/sessionScope";
import { classifySessionPhase, isStudentEnrolledInClassForSession, studentMembershipReadBudget, type MembershipRead } from "./academic/studentClassMembership";
import { getReadableUserName } from "./academic/studentNameCompat";
import { financeReason, requirePositiveMinor } from "./billingLedger";
import { minorToNaira, nairaToMinor } from "./billingShared";

export const BILLING_RUN_STUDENTS = 200;
export const BILLING_RUN_CLASSES = 10;
export const BILLING_RUN_STEP = 25;
export const BILLING_RUN_HISTORY_ROWS = 1500;
const encoder = new TextEncoder();
const encode = (value: unknown) => encoder.encode(JSON.stringify(value));
export const billingRunSize = (value: unknown) => encode(value).byteLength;

export async function billingRunVersion(value: unknown) {
  const hash = await crypto.subtle.digest("SHA-256", encode(value));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export type RunInput = Infer<typeof billingRunInput>;
export type RunActor = Infer<typeof billingRunActor>;
type ReviewRow = Omit<Infer<typeof billingRunRow>, "outcome"> & {
  outcome: { status: "pending" } | { status: "blocked"; reason: Infer<typeof billingRunConflict> };
};
type Scope = Pick<RunInput, "schoolId" | "sessionId" | "termId">;

export function normalizeBillingRun(input: RunInput) {
  const { classes, lineItems } = input;
  if (!classes.length || classes.length > BILLING_RUN_CLASSES || classes.some(group => !group.studentIds.length) ||
      new Set(classes.map(group => group.classId)).size !== classes.length) {
    throw new ConvexError(`Choose 1 to ${BILLING_RUN_CLASSES} different classes with at least one student each.`);
  }
  const studentIds = classes.flatMap(group => group.studentIds);
  if (studentIds.length > BILLING_RUN_STUDENTS) throw new ConvexError(`Choose up to ${BILLING_RUN_STUDENTS} students per bill run.`);
  if (new Set(studentIds).size !== studentIds.length) throw new ConvexError("Select each student only once, even if they appear in more than one class.");
  if (!Number.isSafeInteger(input.dueDate) || input.dueDate <= 0 || !Number.isFinite(new Date(input.dueDate).getTime())) {
    throw new ConvexError("Enter a valid due date.");
  }
  if (!lineItems.length || lineItems.length > 30) throw new ConvexError("Enter 1 to 30 required bill items.");
  let amountMinor = 0;
  const items = lineItems.map(item => {
    requirePositiveMinor(item.amountMinor);
    amountMinor += item.amountMinor;
    if (nairaToMinor(minorToNaira(item.amountMinor)) !== item.amountMinor) throw new ConvexError("The amount is too large.");
    return { label: financeReason(item.label), amountMinor: item.amountMinor, category: item.category };
  });
  requirePositiveMinor(amountMinor * studentIds.length);
  if (nairaToMinor(minorToNaira(amountMinor)) !== amountMinor) throw new ConvexError("The amount is too large.");
  const { schoolId, sessionId, termId, dueDate, bankAccountId } = input;
  // Preserve the reviewed order; it also determines the order in which bills are issued.
  const bill = { schoolId, sessionId, termId, name: financeReason(input.name), dueDate, bankAccountId,
    lineItems: items, classes: classes.map(({ classId, studentIds }) => ({ classId, studentIds })) };
  return { bill, amountMinor };
}

export async function billingRunPeriod(ctx: QueryCtx, { schoolId, sessionId, termId }: Scope) {
  const [session, term, activeSession] = await Promise.all([
    ctx.db.get("academicSessions", sessionId), ctx.db.get("academicTerms", termId), getActiveSession(ctx, schoolId),
  ]);
  if (session?.schoolId !== schoolId || session.isArchived || term?.schoolId !== schoolId || term.isArchived ||
      term.sessionId !== sessionId) return null;
  const version = JSON.stringify([session.name, session.startDate, session.endDate,
    term.name, term.startDate, term.endDate, classifySessionPhase(session, activeSession)]);
  return { session, activeSession, version };
}

export async function billingRunClasses(ctx: QueryCtx, schoolId: Id<"schools">, classIds: Id<"classes">[]) {
  return Promise.all(classIds.map(async classId => {
    const klass = await ctx.db.get("classes", classId);
    return klass?.schoolId === schoolId && !klass.isArchived ? klass : null;
  }));
}

export async function billingRunDestination(ctx: QueryCtx, input: Pick<RunInput, "schoolId" | "bankAccountId">) {
  const account = await resolveInvoiceBankAccount(ctx, input.schoolId, "NGN", input.bankAccountId);
  if (account && [account.bankName, account.accountName, account.accountNumber].some(value => !value.trim())) {
    throw new ConvexError("The bank transfer details are incomplete. Choose another school account.");
  }
  const snapshot = account ? bankTransferSnapshot(account, 0) : null;
  if (billingRunSize(snapshot) > 16 * 1024) throw new ConvexError("The bank transfer details are too long. Choose another school account.");
  return { snapshot, version: await billingRunVersion([snapshot, account?.updatedAt]) };
}

export function maskedBillingRunDestination(snapshot: Doc<"billingRuns">["destination"]) {
  return snapshot ? { bankName: snapshot.bankName, accountName: snapshot.accountName,
    maskedAccountNumber: snapshot.accountNumber.replace(/\s/g, "").length > 4 ? maskAccountNumber(snapshot.accountNumber) : "****" } : null;
}

export async function billingRunEnrollment(ctx: QueryCtx, scope: Scope, period: NonNullable<Awaited<ReturnType<typeof billingRunPeriod>>>,
  classId: Id<"classes">, studentId: Id<"students">, read: MembershipRead) {
  const student = await ctx.db.get("students", studentId);
  const user = student?.schoolId === scope.schoolId ? await ctx.db.get("users", student.userId) : null;
  const name = user?.schoolId === scope.schoolId ? getReadableUserName(user).displayName || "Unnamed student" : null;
  const enrolled = !!student && !!name && await isStudentEnrolledInClassForSession(ctx, {
    schoolId: scope.schoolId, sessionId: scope.sessionId, classId, student, studentUser: user,
    session: period.session, activeSession: period.activeSession, read,
  });
  return { name, enrollmentVersion: enrolled && student ? JSON.stringify([
    student.enrollmentRevision, student.classId, student.currentEnrollmentPeriodId,
  ]) : undefined };
}

export async function buildBillingRunReview(ctx: QueryCtx, bill: RunInput, amountMinor: number, actor: RunActor) {
  const [period, classes, destination, requestVersion] = await Promise.all([
    billingRunPeriod(ctx, bill), billingRunClasses(ctx, bill.schoolId, bill.classes.map(group => group.classId)),
    billingRunDestination(ctx, bill), billingRunVersion(bill),
  ]);
  if (!period) throw new ConvexError("Choose a session and term in this school.");
  const read = studentMembershipReadBudget(BILLING_RUN_HISTORY_ROWS);
  const groups = await Promise.all(bill.classes.map(async ({ classId, studentIds }, index) => {
    const klass = classes[index];
    const rows = await Promise.all(studentIds.map(async (studentId): Promise<ReviewRow> => {
      if (!klass) return { studentId, name: null, outcome: { status: "blocked", reason: "class_unavailable" } };
      const details = await billingRunEnrollment(ctx, bill, period, classId, studentId, read);
      return { studentId, ...details, outcome: details.enrollmentVersion ? { status: "pending" } :
        { status: "blocked", reason: "enrollment_changed" } };
    }));
    return { classId, name: klass?.name ?? "Unavailable class", rows };
  }));
  const conflictCount = groups.reduce((count, group) => count + group.rows.filter(row => row.outcome.status === "blocked").length, 0);
  const evidence = [requestVersion, actor.userId, actor.personId, actor.membershipId, period.version, destination.version, groups];
  if (billingRunSize([evidence, bill, destination.snapshot]) > 256 * 1024) {
    throw new ConvexError("This bill run is too large. Review fewer students at a time.");
  }
  return { groups, conflictCount, amountMinor, requestVersion, reviewedVersion: await billingRunVersion(evidence),
    periodVersion: period.version, destinationVersion: destination.version, destination: destination.snapshot };
}
