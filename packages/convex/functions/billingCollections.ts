import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { getReadableUserName } from "./academic/studentNameCompat";
import { getUnboundStorageUrl, isStorageOwnershipDenied } from "./academic/assetStorageBoundary";
import { formatClassDisplayName } from "@school/shared/name-format";
import { financeActor, financePage } from "./billingFinanceAccess";
import { emptyCollectionFunding } from "./billingLedger";
import { nairaToMinor } from "./billingShared";

const scope = {
  schoolId: v.id("schools"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  currency: v.string(),
};

const emptyTotals = () => ({ expectedMinor: 0, collectedMinor: 0, unpaidMinor: 0, discountMinor: 0,
  fundingMinor: { ...emptyCollectionFunding, waiver: 0, legacyUnattributed: 0 } });

function addInvoice(totals: ReturnType<typeof emptyTotals>, invoice: Doc<"studentInvoices">) {
  const collectedMinor = nairaToMinor(invoice.amountPaid);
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

async function studentRow(ctx: QueryCtx, invoice: Doc<"studentInvoices">, totals: ReturnType<typeof emptyTotals>) {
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
  return { studentId: invoice.studentId, classId: invoice.classId, displayName, photoUrl,
    status: totals.unpaidMinor === 0 ? "paid" as const : totals.collectedMinor > 0 ? "part_paid" as const : "unpaid" as const,
    ...totals };
}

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
    const classes = new Map<string, { invoice: Doc<"studentInvoices">; totals: ReturnType<typeof emptyTotals> }>();
    const students = new Map<string, { invoice: Doc<"studentInvoices">; totals: ReturnType<typeof emptyTotals> }>();
    for (const invoice of invoices) {
      if (invoice.currency !== args.currency || invoice.status === "cancelled" || invoice.status === "draft") continue;
      addInvoice(totals, invoice);
      let group = classes.get(invoice.classId);
      if (!group) classes.set(invoice.classId, group = { invoice, totals: emptyTotals() });
      addInvoice(group.totals, invoice);
      if (invoice.classId !== args.classId) continue;
      let student = students.get(invoice.studentId);
      if (!student) students.set(invoice.studentId, student = { invoice, totals: emptyTotals() });
      addInvoice(student.totals, invoice);
    }
    return {
      currency: args.currency, totals,
      classes: await Promise.all([...classes.values()].map(async ({ invoice, totals }) => {
        const classDoc = await ctx.db.get("classes", invoice.classId);
        return { classId: invoice.classId, className: classDoc?.schoolId === args.schoolId ? formatClassDisplayName(classDoc) : null, ...totals };
      })),
      students: await Promise.all([...students.values()].map(({ invoice, totals }) => studentRow(ctx, invoice, totals))),
    };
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
    return { ...page, page: await Promise.all(page.page.filter(invoice => invoice.currency === args.currency &&
      invoice.status !== "cancelled" && invoice.status !== "draft").map(invoice => {
      const totals = emptyTotals();
      addInvoice(totals, invoice);
      return studentRow(ctx, invoice, totals);
    })) };
  },
});

/** Lightweight invoice contributions; a class filter opts in to student labels and photos. */
export const getCollectionsContributionPage = query({
  args: { ...scope, classId: v.optional(v.id("classes")), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { schoolId, sessionId, termId, currency, classId, paginationOpts }) => {
    const actor = await financeActor(ctx, schoolId, "finance.reports.view");
    if (actor.role !== "admin" && actor.role !== "staff" && actor.role !== "teacher") {
      throw new ConvexError("School staff access is required for Collections.");
    }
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
        student = studentRow(ctx, invoice, totals).then(({ displayName, photoUrl }) => ({ displayName, photoUrl }));
        students.set(invoice.studentId, student);
      }
      return { invoiceId: invoice._id, classId: invoice.classId, className: await className, studentId: invoice.studentId,
        student: student ? await student : null, ...totals, subtotalMinor: nairaToMinor(invoice.subtotal) };
    }));
    return { ...result, page };
  },
});
