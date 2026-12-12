import { ConvexError, v, type Infer } from "convex/values";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { snapshotInvoicePaymentInstructionsHelper } from "./academic/bankAccounts";
import { isStudentEnrolledInClassForSession } from "./academic/studentClassMembership";
import { getReadableUserName } from "./academic/studentNameCompat";
import { financeActor, requireUniqueBatch, runFinanceBatch } from "./billingFinanceAccess";
import { financeKey, financeReason, invoiceVersion, postLedgerEntry, requirePositiveMinor } from "./billingLedger";
import { oldestFirstPaymentsEnabled } from "./foundation/billingGate";
import { resolveEffectiveSchoolRouting } from "./academic/splitBilling";
import { requireSchoolModule } from "./foundation/moduleAccess";
import { billingLineItemCategoryValidator, generateBillingInvoiceNumber, minorToNaira } from "./billingShared";

const classBillValidator = v.object({
  schoolId: v.id("schools"), classId: v.id("classes"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  studentIds: v.array(v.id("students")), name: v.string(), dueDate: v.number(),
  lineItems: v.array(v.object({ label: v.string(), amountMinor: v.number(), category: billingLineItemCategoryValidator })),
});
type ClassBill = Infer<typeof classBillValidator>;

async function previewBill(ctx: QueryCtx, args: ClassBill) {
  requireUniqueBatch(args.studentIds);
  const name = financeReason(args.name);
  if (!Number.isSafeInteger(args.dueDate) || args.dueDate <= 0) throw new ConvexError("Enter a valid due date");
  if (!args.lineItems.length || args.lineItems.length > 30) throw new ConvexError("Provide 1 to 30 invoice items");
  const [school, classDoc, session, term] = await Promise.all([
    ctx.db.get("schools", args.schoolId), ctx.db.get("classes", args.classId),
    ctx.db.get("academicSessions", args.sessionId), ctx.db.get("academicTerms", args.termId),
  ]);
  if (!school || classDoc?.schoolId !== args.schoolId || session?.schoolId !== args.schoolId ||
      term?.schoolId !== args.schoolId || term.sessionId !== session._id) {
    throw new ConvexError("The class, session and term must belong to this school");
  }
  let amountMinor = 0;
  const lineItems = args.lineItems.map((item, order) => {
    requirePositiveMinor(item.amountMinor);
    amountMinor += item.amountMinor;
    return { id: `item-${order + 1}`, label: financeReason(item.label), category: item.category,
      amount: minorToNaira(item.amountMinor), order };
  });
  requirePositiveMinor(amountMinor * args.studentIds.length);
  const rows = await Promise.all(args.studentIds.map(async studentId => {
    const student = await ctx.db.get("students", studentId);
    const enrolled = student?.schoolId === args.schoolId && !student.isArchived && await isStudentEnrolledInClassForSession(ctx, {
      schoolId: args.schoolId, student, classId: args.classId, sessionId: args.sessionId, session,
    });
    return { studentId, amountMinor, conflict: enrolled ? null : "Student is not enrolled in this class for the selected session" };
  }));
  const count = rows.filter(row => row.conflict === null).length;
  return { name, lineItems, rows, count, conflictCount: rows.length - count, totalMinor: count * amountMinor,
    amountMinor, schoolPrefix: school.slug.toUpperCase() };
}

const arrearsArgs = v.object({
  schoolId: v.id("schools"), studentId: v.id("students"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  sourceReference: v.string(), asOf: v.number(), dueDate: v.number(), amountMinor: v.number(), reason: v.string(),
});
type ArrearsArgs = Infer<typeof arrearsArgs>;

async function previewArrears(ctx: QueryCtx, args: ArrearsArgs) {
  requirePositiveMinor(args.amountMinor);
  if (!Number.isSafeInteger(args.asOf) || args.asOf <= 0 || !Number.isSafeInteger(args.dueDate) || args.dueDate <= 0) {
    throw new ConvexError("Enter valid balance and due dates");
  }
  const sourceReference = financeKey(args.sourceReference);
  const reason = financeReason(args.reason);
  const [student, session, term, history] = await Promise.all([
    ctx.db.get("students", args.studentId), ctx.db.get("academicSessions", args.sessionId), ctx.db.get("academicTerms", args.termId),
    ctx.db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", args.studentId)).take(101),
  ]);
  if (student?.schoolId !== args.schoolId || student.isArchived || session?.schoolId !== args.schoolId ||
      term?.schoolId !== args.schoolId || term.sessionId !== session._id || (await ctx.db.get("classes", student.classId))?.schoolId !== args.schoolId) {
    throw new ConvexError("Choose a student, session and term in this school");
  }
  if (history.length > 100) throw new ConvexError("This student's invoice history is too large to review here");
  const key = sourceReference.toLowerCase();
  const existing = history.filter(invoice => invoice.schoolId === args.schoolId);
  if (existing.some(invoice => invoice.manualOutstandingFee?.sourceReference.toLowerCase() === key ||
      invoice.invoiceNumber.toLowerCase() === key)) {
    throw new ConvexError("This school record already appears in the student's fees");
  }
  const review = existing.filter(invoice => invoice.manualOutstandingFee ||
    (invoice.status !== "draft" && invoice.status !== "cancelled" && invoice.revokedAt == null));
  const evidence = JSON.stringify([{ ...args, sourceReference, reason }, student.classId,
    review.map(invoice => [invoice._id, invoice.invoiceNumber, invoice.sessionId, invoice.termId, invoice.manualOutstandingFee, invoiceVersion(invoice)])]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(evidence));
  return { classId: student.classId, sourceReference, reason,
    existingBills: review.map(invoice => ({ invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, currency: invoice.currency,
      termId: invoice.termId, name: invoice.feePlanNameSnapshot, status: invoice.status, balanceDue: invoice.balanceDue })),
    reviewedVersion: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") };
}

async function canRecordArrears(ctx: QueryCtx, schoolId: ArrearsArgs["schoolId"]) {
  if (!oldestFirstPaymentsEnabled()) return false;
  await requireSchoolModule(ctx, schoolId, "familyPortal");
  const [routing, settings] = await Promise.all([resolveEffectiveSchoolRouting(ctx, schoolId),
    ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique()]);
  return routing.routingMode === "mode_b_split" && Boolean(settings?.allowOnlinePayments && settings.preferredProvider === "paystack" &&
    (settings.paymentProviderMode === "live" ? routing.liveSubaccountCode : routing.testSubaccountCode));
}

export const getDocumentedArrearsOptions = query({
  args: { schoolId: v.id("schools"), admissionNumber: v.optional(v.string()) },
  handler: async (ctx, { schoolId, admissionNumber }) => {
    await financeActor(ctx, schoolId, "finance.invoices.issue");
    const number = admissionNumber?.trim();
    const limit = 500;
    const [sessions, terms, matches] = await Promise.all([
      ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(limit + 1),
      ctx.db.query("academicTerms").withIndex("by_school_and_start_date", q => q.eq("schoolId", schoolId)).order("desc").take(limit + 1),
      number && number.length <= 200 ? ctx.db.query("students").withIndex("by_school_and_admission_number", q =>
        q.eq("schoolId", schoolId).eq("admissionNumber", number)).take(2) : [],
    ]);
    if (sessions.length > limit || terms.length > limit) return { student: null, sessions: [], periodsUnavailable: true };
    const candidate = matches.length === 1 && !matches[0].isArchived ? matches[0] : null;
    const [user, klass] = candidate ? await Promise.all([ctx.db.get("users", candidate.userId), ctx.db.get("classes", candidate.classId)]) : [null, null];
    const student = candidate && user?.schoolId === schoolId && klass?.schoolId === schoolId
      ? { id: candidate._id, name: getReadableUserName(user).displayName, className: klass.name, admissionNumber: candidate.admissionNumber } : null;
    return { student, periodsUnavailable: false, sessions: sessions.filter(session => !session.isArchived)
      .sort((a, b) => b.startDate - a.startDate).map(session => ({ id: session._id, name: session.name,
        terms: terms.filter(term => term.sessionId === session._id && !term.isArchived).map(term => ({ id: term._id, name: term.name })) })) };
  },
});

export const previewDocumentedArrears = query({
  args: arrearsArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    return { ...await previewArrears(ctx, args), canRecord: await canRecordArrears(ctx, args.schoolId) };
  },
});

const recordArrearsArgs = arrearsArgs.extend({ reviewedVersion: v.string(), confirmedNotAlreadyBilled: v.literal(true), idempotencyKey: v.string() });

async function recordArrears(ctx: MutationCtx, args: Infer<typeof recordArrearsArgs>, productCaller = false) {
    const actor = await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    const { idempotencyKey: key, reviewedVersion, confirmedNotAlreadyBilled, ...charge } = args;
    const idempotencyKey = `outstanding-fee:${financeKey(key)}`;
    const request = JSON.stringify([charge, reviewedVersion, confirmedNotAlreadyBilled]);
    return runFinanceBatch(ctx, args.schoolId, idempotencyKey, request, async () => {
      if (productCaller && !await canRecordArrears(ctx, args.schoolId)) throw new ConvexError("Recording outstanding fees is not available yet");
      const preview = await previewArrears(ctx, charge);
      if (preview.reviewedVersion !== reviewedVersion) throw new ConvexError("The existing fees changed. Review them again before recording the charge");
      const now = Date.now();
      if (charge.asOf > now) throw new ConvexError("The balance date cannot be in the future");
      const invoiceId = await ctx.db.insert("studentInvoices", {
        schoolId: charge.schoolId, studentId: charge.studentId, classId: preview.classId, sessionId: charge.sessionId, termId: charge.termId,
        manualOutstandingFee: { sourceReference: preview.sourceReference, asOf: charge.asOf },
        origin: "adhoc", ledgerVersion: 0, invoiceNumber: "", feePlanNameSnapshot: "Manually recorded fees", currency: "NGN",
        lineItems: [{ id: "recorded-fees", label: "Manually recorded fees", amount: minorToNaira(charge.amountMinor), category: "other", order: 0 }],
        installmentSchedule: [], subtotal: 0, waiverAmount: 0, discountAmount: 0, totalAmount: 0, amountPaid: 0, balanceDue: 0,
        status: "issued", dueDate: charge.dueDate, issuedAt: now, issuedBy: actor.userId, createdAt: now, updatedAt: now,
      });
      const invoice = await ctx.db.get("studentInvoices", invoiceId);
      if (!invoice) throw new ConvexError("Fee record not found");
      const entryId = await postLedgerEntry(ctx, { kind: "charge", schoolId: charge.schoolId, invoice,
        idempotencyKey: `charge:${invoiceId}`, request, actor, amountMinor: charge.amountMinor, reason: preview.reason,
        externalReference: preview.sourceReference });
      await ctx.db.patch("studentInvoices", invoiceId, { invoiceNumber: generateBillingInvoiceNumber({ prefix: "OF", invoiceId }) });
      return [entryId];
    });
}

export const recordDocumentedArrears = internalMutation({ args: recordArrearsArgs, handler: (ctx, args) => recordArrears(ctx, args) });

export const confirmDocumentedArrears = mutation({
  args: recordArrearsArgs,
  handler: async (ctx, args) => {
    const [entryId] = await recordArrears(ctx, args, true);
    const entry = await ctx.db.get("ledgerEntries", entryId);
    const invoice = entry?.invoiceId ? await ctx.db.get("studentInvoices", entry.invoiceId) : null;
    if (!invoice) throw new ConvexError("Fee record not found");
    return { invoiceNumber: invoice.invoiceNumber };
  },
});

export const previewAdHocClassBill = query({
  args: classBillValidator,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    return previewBill(ctx, args);
  },
});

export const issueAdHocClassBill = mutation({
  args: { ...classBillValidator.fields, idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    const { idempotencyKey: key, ...bill } = args;
    const idempotencyKey = `adhoc:${financeKey(key)}`;
    const request = JSON.stringify(bill);
    return runFinanceBatch(ctx, args.schoolId, idempotencyKey, request, async () => {
      const preview = await previewBill(ctx, bill);
      if (preview.conflictCount) throw new ConvexError("Resolve enrollment conflicts before issuing bills");
      const settings = await ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", args.schoolId)).unique();
      const now = Date.now();
      const entryIds = [];
      for (const studentId of bill.studentIds) {
        const invoiceId = await ctx.db.insert("studentInvoices", {
          schoolId: args.schoolId, studentId, classId: bill.classId, sessionId: bill.sessionId, termId: bill.termId,
          origin: "adhoc", ledgerVersion: 0, invoiceNumber: "", feePlanNameSnapshot: preview.name, currency: "NGN",
          lineItems: preview.lineItems, installmentSchedule: [], subtotal: 0, waiverAmount: 0, discountAmount: 0,
          totalAmount: 0, amountPaid: 0, balanceDue: 0, status: "issued", dueDate: bill.dueDate,
          issuedAt: now, issuedBy: actor.userId, createdAt: now, updatedAt: now,
        });
        const invoice = await ctx.db.get("studentInvoices", invoiceId);
        if (!invoice) throw new ConvexError("Invoice not found");
        entryIds.push(await postLedgerEntry(ctx, {
          kind: "charge", schoolId: args.schoolId, invoice, idempotencyKey: `charge:${invoiceId}`,
          request: String(invoiceId), actor, amountMinor: preview.amountMinor, reason: preview.name,
        }));
        await ctx.db.patch("studentInvoices", invoiceId, {
          invoiceNumber: generateBillingInvoiceNumber({ prefix: settings?.invoicePrefix ?? preview.schoolPrefix, invoiceId }),
        });
        await snapshotInvoicePaymentInstructionsHelper(ctx, invoiceId);
      }
      return entryIds;
    });
  },
});
