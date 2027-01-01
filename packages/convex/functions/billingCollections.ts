import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { getReadableUserName } from "./academic/studentNameCompat";
import { getUnboundStorageUrl, isStorageOwnershipDenied } from "./academic/assetStorageBoundary";
import { formatClassDisplayName } from "@school/shared/name-format";
import { financeActor, financePage, financeStaffActor } from "./billingFinanceAccess";
import { emptyCollectionFunding, receiptStatus } from "./billingLedger";
import { nairaToMinor, normalizeCurrencyCode } from "./billingShared";

const scope = {
  schoolId: v.id("schools"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  currency: v.string(),
};

const emptyTotals = () => ({ subtotalMinor: 0, expectedMinor: 0, collectedMinor: 0, unpaidMinor: 0, discountMinor: 0,
  fundingMinor: { ...emptyCollectionFunding, waiver: 0, legacyUnattributed: 0 } });

function addInvoice(totals: ReturnType<typeof emptyTotals>, invoice: Doc<"studentInvoices">) {
  const collectedMinor = nairaToMinor(invoice.amountPaid);
  totals.subtotalMinor += nairaToMinor(invoice.subtotal);
  totals.expectedMinor += nairaToMinor(invoice.totalAmount);
  totals.collectedMinor += collectedMinor;
  totals.unpaidMinor += nairaToMinor(invoice.balanceDue);
  totals.discountMinor += nairaToMinor(invoice.discountAmount);
  const funding = invoice.collectionFundingMinor ?? emptyCollectionFunding;
  totals.fundingMinor.family += funding.family;
  totals.fundingMinor.sponsor += funding.sponsor;
  totals.fundingMinor.grant += funding.grant;
  totals.fundingMinor.loan += funding.loan;
  totals.fundingMinor.waiver += nairaToMinor(invoice.waiverAmount);
  totals.fundingMinor.legacyUnattributed += collectedMinor - funding.family - funding.sponsor - funding.grant - funding.loan;
}

async function studentLabel(ctx: QueryCtx, invoice: Doc<"studentInvoices">) {
  const student = await ctx.db.get("students", invoice.studentId);
  const user = student?.schoolId === invoice.schoolId ? await ctx.db.get("users", student.userId) : null;
  const displayName = user?.schoolId === invoice.schoolId ? getReadableUserName(user).displayName : null;
  let photoUrl = null;
  if (student?.schoolId === invoice.schoolId && student.photoStorageId) {
    try {
      photoUrl = await getUnboundStorageUrl(ctx, student.photoStorageId);
    } catch (error) {
      if (!isStorageOwnershipDenied(error)) throw error;
    }
  }
  return { displayName, photoUrl };
}

async function studentRow(ctx: QueryCtx, invoice: Doc<"studentInvoices">, totals: ReturnType<typeof emptyTotals>,
  labels?: Map<Id<"students">, ReturnType<typeof studentLabel>>) {
  let label = labels?.get(invoice.studentId);
  if (!label) {
    label = studentLabel(ctx, invoice);
    labels?.set(invoice.studentId, label);
  }
  return { studentId: invoice.studentId, classId: invoice.classId, ...await label,
    status: totals.unpaidMinor === 0 ? "paid" as const : totals.collectedMinor > 0 ? "part_paid" as const : "unpaid" as const,
    ...totals };
}

const COLLECTION_PERIOD_LIMIT = 500;

export const listCollectionTerms = query({
  args: { schoolId: v.id("schools") },
  returns: v.object({
    currency: v.string(),
    terms: v.array(v.object({
      sessionId: v.id("academicSessions"), sessionName: v.string(),
      termId: v.id("academicTerms"), termName: v.string(), active: v.boolean(),
    })),
  }),
  handler: async (ctx, { schoolId }) => {
    await financeActor(ctx, schoolId, "finance.reports.view");
    const [sessions, terms, settings] = await Promise.all([
      ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(COLLECTION_PERIOD_LIMIT + 1),
      ctx.db.query("academicTerms").withIndex("by_school_and_start_date", q => q.eq("schoolId", schoolId)).order("desc").take(COLLECTION_PERIOD_LIMIT + 1),
      ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique(),
    ]);
    if (sessions.length > COLLECTION_PERIOD_LIMIT || terms.length > COLLECTION_PERIOD_LIMIT) {
      throw new ConvexError("Too many academic periods to show a complete term list.");
    }
    const byId = new Map(sessions.filter(session => !session.isArchived).map(session => [session._id, session]));
    return {
      currency: normalizeCurrencyCode(settings?.defaultCurrency),
      terms: terms.flatMap(term => {
        const session = byId.get(term.sessionId);
        if (!session || term.isArchived) return [];
        return [{ sessionId: session._id, sessionName: session.name, termId: term._id, termName: term.name, active: session.isActive && term.isActive }];
      }),
    };
  },
});

export const getCollectionClass = query({
  args: { schoolId: v.id("schools"), classId: v.string() },
  returns: v.union(v.null(), v.object({ id: v.id("classes"), name: v.string() })),
  handler: async (ctx, { schoolId, classId }) => {
    await financeActor(ctx, schoolId, "finance.reports.view");
    const id = ctx.db.normalizeId("classes", classId);
    const row = id ? await ctx.db.get(id) : null;
    return row?.schoolId === schoolId && !row.isArchived
      ? { id: row._id, name: formatClassDisplayName(row) } : null;
  },
});

/** An exact summary for the requested slice. Page larger terms with getCollectionsPage. */
export const getCollectionsOverview = query({
  args: { ...scope, classId: v.optional(v.id("classes")) },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.reports.view");
    const invoices = await ctx.db.query("studentInvoices")
      .withIndex("by_school_and_session_term", q => q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId).eq("termId", args.termId))
      .take(751);
    if (invoices.length > 750) throw new ConvexError("This term exceeds the overview limit. Use paged collections instead.");
    const totals = emptyTotals();
    const classes = new Map<string, { invoice: Doc<"studentInvoices">; totals: ReturnType<typeof emptyTotals>; studentIds: Set<Doc<"studentInvoices">["studentId"]> }>();
    const students = new Map<string, { invoice: Doc<"studentInvoices">; totals: ReturnType<typeof emptyTotals> }>();
    for (const invoice of invoices) {
      if (invoice.currency !== args.currency || invoice.status === "cancelled" || invoice.status === "draft") continue;
      addInvoice(totals, invoice);
      let group = classes.get(invoice.classId);
      if (!group) classes.set(invoice.classId, group = { invoice, totals: emptyTotals(), studentIds: new Set() });
      group.studentIds.add(invoice.studentId);
      addInvoice(group.totals, invoice);
      if (invoice.classId !== args.classId) continue;
      let student = students.get(invoice.studentId);
      if (!student) students.set(invoice.studentId, student = { invoice, totals: emptyTotals() });
      addInvoice(student.totals, invoice);
    }
    const [classRows, studentRows] = await Promise.all([
      Promise.all([...classes.values()].map(async ({ invoice, totals, studentIds }) => {
        const classDoc = await ctx.db.get("classes", invoice.classId);
        return { classId: invoice.classId, className: classDoc?.schoolId === args.schoolId ? formatClassDisplayName(classDoc) : null, studentCount: studentIds.size, ...totals };
      })),
      Promise.all([...students.values()].map(({ invoice, totals }) => studentRow(ctx, invoice, totals))),
    ]);
    return { currency: args.currency, totals, classes: classRows, students: studentRows };
  },
});

/** Page through larger terms: merge monetary columns by class and student before assigning statuses. */
export const getCollectionsPage = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.reports.view");
    const page = await ctx.db.query("studentInvoices")
      .withIndex("by_school_and_session_term", q => q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId).eq("termId", args.termId))
      .paginate({ ...args.paginationOpts, numItems: Math.min(args.paginationOpts.numItems, 100), maximumRowsRead: 100 });
    const labels = new Map<Id<"students">, ReturnType<typeof studentLabel>>();
    return { ...page, page: await Promise.all(page.page.filter(invoice => invoice.currency === args.currency &&
      invoice.status !== "cancelled" && invoice.status !== "draft").map(invoice => {
      const totals = emptyTotals();
      addInvoice(totals, invoice);
      return studentRow(ctx, invoice, totals, labels);
    })) };
  },
});

/** Lightweight invoice contributions; a class filter opts in to student labels and photos. */
export const getCollectionsContributionPage = query({
  args: { ...scope, classId: v.optional(v.id("classes")), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { schoolId, sessionId, termId, currency, classId, paginationOpts }) => {
    await financeStaffActor(ctx, schoolId, "finance.reports.view");
    const [session, term, selectedClass] = await Promise.all([
      ctx.db.get(sessionId), ctx.db.get(termId), classId ? ctx.db.get(classId) : null,
    ]);
    if (session?.schoolId !== schoolId || term?.schoolId !== schoolId || term.sessionId !== sessionId ||
        (classId && selectedClass?.schoolId !== schoolId)) throw new ConvexError("Choose a class and term in this school.");
    const result = await ctx.db.query("studentInvoices")
      .withIndex("by_school_and_session_term", (q) => q.eq("schoolId", schoolId).eq("sessionId", sessionId).eq("termId", termId))
      .paginate({ ...financePage(paginationOpts), maximumBytesRead: 2 * 1024 * 1024 });
    const classNames = new Map<Id<"classes">, Promise<string | null>>();
    const students = new Map<Id<"students">, Promise<{ displayName: string | null; photoUrl: string | null }>>();
    const page = await Promise.all(result.page.filter((invoice) => invoice.currency === currency &&
      invoice.status !== "cancelled" && invoice.status !== "draft" && (!classId || invoice.classId === classId)).map(async (invoice) => {
      let className = classNames.get(invoice.classId);
      if (!className) {
        className = (selectedClass ? Promise.resolve(selectedClass) : ctx.db.get(invoice.classId)).then((row) =>
          row?.schoolId === schoolId ? formatClassDisplayName(row) : null);
        classNames.set(invoice.classId, className);
      }
      const totals = emptyTotals();
      addInvoice(totals, invoice);
      let student = students.get(invoice.studentId);
      if (classId && !student) {
        student = studentLabel(ctx, invoice);
        students.set(invoice.studentId, student);
      }
      return { invoiceId: invoice._id, classId: invoice.classId, className: await className, studentId: invoice.studentId,
        student: student ? await student : null, ...totals };
    }));
    return { ...result, page };
  },
});

const FAMILY_RECORD_STUDENT_LIMIT = 50;
const STUDENT_INVOICE_SUMMARY_LIMIT = 200;

/** Read one student's issued fees, and only the portions of receipts applied to those invoices. */
export const getStudentTermFees = query({
  args: { ...scope, studentId: v.id("students") },
  handler: async (ctx, { schoolId, studentId, sessionId, termId, currency }) => {
    await financeActor(ctx, schoolId, "finance.reports.view");
    const [student, session, term] = await Promise.all([
      ctx.db.get("students", studentId), ctx.db.get("academicSessions", sessionId), ctx.db.get("academicTerms", termId),
    ]);
    if (student?.schoolId !== schoolId || session?.schoolId !== schoolId || term?.schoolId !== schoolId || term.sessionId !== sessionId) {
      throw new ConvexError("Choose a student and term in this branch.");
    }
    const candidates = await ctx.db.query("studentInvoices")
      .withIndex("by_student", q => q.eq("studentId", studentId)).order("desc").take(STUDENT_INVOICE_SUMMARY_LIMIT + 1);
    if (candidates.length > STUDENT_INVOICE_SUMMARY_LIMIT) throw new ConvexError("Too many invoices to summarize for this student.");
    const issued = candidates.filter(invoice => invoice.schoolId === schoolId && invoice.sessionId === sessionId &&
      invoice.termId === termId && normalizeCurrencyCode(invoice.currency) === normalizeCurrencyCode(currency) &&
      invoice.status !== "cancelled" && invoice.status !== "draft");
    const totals = emptyTotals();
    const pastDueBilledMinor = issued.reduce((sum, invoice) =>
      invoice.manualOutstandingFee || invoice.invoiceNumber.startsWith("OF-") ? sum + nairaToMinor(invoice.subtotal) : sum, 0);
    const invoiceIds = new Set(issued.map(invoice => invoice._id));
    const classes = new Map<Id<"classes">, Promise<Doc<"classes"> | null>>();
    const allocations = new Map<Id<"billingPayments">, number>();
    const receipts = new Map<Id<"billingPayments">, Doc<"billingPayments">>();
    // Bound the entire read, not only each invoice's slice.
    let remainingRows = 400;
    const invoices = await Promise.all(issued.map(async invoice => {
      addInvoice(totals, invoice);
      let klass = classes.get(invoice.classId);
      if (!klass) classes.set(invoice.classId, klass = ctx.db.get("classes", invoice.classId));
      const classDoc = await klass;
      return { id: invoice._id, number: invoice.invoiceNumber, issuedAt: invoice.issuedAt,
        className: classDoc?.schoolId === schoolId ? formatClassDisplayName(classDoc) : null,
        billedMinor: nairaToMinor(invoice.totalAmount), dueMinor: nairaToMinor(invoice.balanceDue) };
    }));
    const TERM_FEE_CHUNK_SIZE = 16;
    for (let i = 0; i < issued.length; i += TERM_FEE_CHUNK_SIZE) {
      const chunk = issued.slice(i, i + TERM_FEE_CHUNK_SIZE);
      const limit = remainingRows + 1;
      const chunkResults = await Promise.all(
        chunk.map((invoice) =>
          Promise.all([
            ctx.db.query("paymentAllocations").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id)).take(limit),
            ctx.db.query("billingPayments").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id)).take(limit),
          ]),
        ),
      );
      for (const [applied, anchored] of chunkResults) {
        remainingRows -= applied.length + anchored.length;
        if (remainingRows < 0) throw new ConvexError("Too many payment records to summarize for this term.");
        for (const row of applied) if (row.schoolId === schoolId) {
          allocations.set(row.paymentId, (allocations.get(row.paymentId) ?? 0) + nairaToMinor(row.amountApplied));
        }
        for (const row of anchored) if (row.schoolId === schoolId) receipts.set(row._id, row);
      }
    }
    const paymentIds = new Set([...allocations.keys(), ...receipts.keys()]);
    const payments = (await Promise.all([...paymentIds].map(async id => {
      const receipt = receipts.get(id) ?? await ctx.db.get("billingPayments", id);
      if (receipt?.schoolId !== schoolId) return null;
      const status = await receiptStatus(ctx, receipt);
      if (status !== "reconciled" && status !== "successful") return null;
      const amountMinor = receipt.allocationSplit
        ? receipt.allocationSplit.reduce((sum, line) => sum + (invoiceIds.has(line.invoiceId) ? line.amountMinor : 0), 0)
        : allocations.get(id) ?? (invoiceIds.has(receipt.invoiceId) ? nairaToMinor(receipt.amountApplied) : 0);
      return amountMinor > 0 ? { id, reference: receipt.reference, receivedAt: receipt.receivedAt, amountMinor } : null;
    }))).filter(row => row !== null).sort((a, b) => b.receivedAt - a.receivedAt);
    return {
      totals: { ...totals, termAndRegularBilledMinor: totals.subtotalMinor - pastDueBilledMinor, pastDueBilledMinor },
      invoices, payments,
    };
  },
});

/** Bounded per-student issued fee totals for one authorized household in a term and currency. */
export const getFamilyTermAppliedFees = query({
  args: { ...scope, anchorStudentId: v.id("students") },
  returns: v.object({
    currency: v.string(),
    students: v.array(v.object({
      studentId: v.id("students"),
      hasIssuedInvoices: v.boolean(),
      collectedMinor: v.number(),
      outstandingMinor: v.number(),
      billedMinor: v.number(),
    })),
  }),
  handler: async (ctx, { schoolId, anchorStudentId, sessionId, termId, currency }) => {
    await financeStaffActor(ctx, schoolId, "finance.reports.view");
    const normalizedCurrency = normalizeCurrencyCode(currency);
    const [anchorStudent, session, term] = await Promise.all([
      ctx.db.get(anchorStudentId),
      ctx.db.get(sessionId),
      ctx.db.get(termId),
    ]);
    if (!anchorStudent || anchorStudent.schoolId !== schoolId || anchorStudent.isArchived) {
      throw new ConvexError("Student not found");
    }
    if (!session || session.schoolId !== schoolId || !term || term.schoolId !== schoolId || term.sessionId !== sessionId) {
      throw new ConvexError("Choose a session and term in this school.");
    }
    if (!anchorStudent.familyId) {
      return { currency: normalizedCurrency, students: [] };
    }
    const family = await ctx.db.get(anchorStudent.familyId);
    if (!family || family.schoolId !== schoolId) {
      return { currency: normalizedCurrency, students: [] };
    }
    const familyStudents = await ctx.db
      .query("students")
      .withIndex("by_family", (q) => q.eq("familyId", family._id))
      .take(FAMILY_RECORD_STUDENT_LIMIT + 1);
    if (familyStudents.length > FAMILY_RECORD_STUDENT_LIMIT) {
      throw new ConvexError("Too many linked students in this household to summarize at once.");
    }
    const eligibleStudents = familyStudents.filter(
      (student) => student.schoolId === schoolId && !student.isArchived,
    );
    const students = await Promise.all(
      eligibleStudents.map(async (student) => {
        const rows = await ctx.db
          .query("studentInvoices")
          .withIndex("by_student", (q) => q.eq("studentId", student._id))
          .take(STUDENT_INVOICE_SUMMARY_LIMIT + 1);
        if (rows.length > STUDENT_INVOICE_SUMMARY_LIMIT) {
          throw new ConvexError("Too many invoices on this student account to summarize at once.");
        }
        const issued = rows.filter(
          (invoice) =>
            invoice.schoolId === schoolId &&
            invoice.sessionId === sessionId &&
            invoice.termId === termId &&
            normalizeCurrencyCode(invoice.currency) === normalizedCurrency &&
            invoice.status !== "cancelled" &&
            invoice.status !== "draft",
        );
        return {
          studentId: student._id,
          hasIssuedInvoices: issued.length > 0,
          collectedMinor: issued.reduce((sum, invoice) => sum + nairaToMinor(invoice.amountPaid), 0),
          outstandingMinor: issued.reduce((sum, invoice) => sum + nairaToMinor(invoice.balanceDue), 0),
          billedMinor: issued.reduce((sum, invoice) => sum + nairaToMinor(invoice.totalAmount), 0),
        };
      }),
    );
    return { currency: normalizedCurrency, students };
  },
});
