import { ConvexError, v, type Infer } from "convex/values";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { snapshotInvoicePaymentInstructionsHelper } from "./academic/bankAccounts";
import { isStudentEnrolledInClassForSession } from "./academic/studentClassMembership";
import { financeActor, requireUniqueBatch, runFinanceBatch } from "./billingFinanceAccess";
import { financeKey, financeReason, postLedgerEntry, requirePositiveMinor } from "./billingLedger";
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
