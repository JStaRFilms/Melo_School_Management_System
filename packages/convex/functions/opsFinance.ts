import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { admissionsOpsScope, expenseCategory, procurementDecision } from "../schema/v2AdmissionsOps";
import { checkedInteger, countActiveEnrollment, finishOperation, requireAdmissionsOpsModule, requiredText, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import type { PermissionCapability } from "./academic/rbac";

async function requireOpsFinanceAccess(ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) {
  const actor = await requireAdmissionsOpsModule(ctx, scope, ["opsFinance"], ...capabilities);
  const school = await ctx.db.get(scope.schoolId);
  if (!school || (school.status ?? "active") !== "active") {
    throw new ConvexError("This school workspace is inactive.");
  }
  return actor;
}

const expenseWrite = "finance.operating_expenses.manage";
const expenseRead = "finance.reports.view";
const inventory = "ops.inventory.manage";
const review = "finance.procurement.review";
const requestKey = { idempotencyKey: v.string() };
const monthly = { ...admissionsOpsScope, monthKey: v.string() };
const expenseInput = { ...monthly, category: expenseCategory, amountMinor: v.number(), currency: v.literal("NGN"),
  description: v.string(), supplier: v.optional(v.string()), receiptStorageId: v.optional(v.id("_storage")) };
const voidInput = { ...admissionsOpsScope, entryId: v.id("operatingExpenseEntries"), reason: v.string() };
const procurementInput = { ...admissionsOpsScope, itemName: v.string(), category: v.string(), quantity: v.number(), unitPriceMinor: v.number(),
  supplier: v.string(), receiptStorageId: v.optional(v.id("_storage")), notes: v.optional(v.string()) };
const reviewInput = { ...admissionsOpsScope, procurementLogId: v.id("opsProcurementLogs"), decision: procurementDecision, reason: v.string() };

export function checkMonth(monthKey: string) {
  if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new ConvexError("Choose a month in YYYY-MM format.");
}

// A storage ID alone is not proof of tenant ownership. Receipts attach only to existing, clean school assets.
async function checkReceipt(ctx: ReadCtx, actor: Awaited<ReturnType<typeof requireOpsFinanceAccess>>, receiptStorageId?: Id<"_storage">) {
  if (!receiptStorageId) return;
  const asset = await ctx.db.query("schoolAssets").withIndex("by_storage", (q) => q.eq("storageId", receiptStorageId)).unique();
  if (!asset || asset.schoolId !== actor.schoolId || asset.isTrashed || asset.archivedAt !== undefined ||
      asset.validationStatus !== "valid" || asset.scanStatus !== "clean" ||
      (!(actor.userId && asset.uploadedByUserId === actor.userId) && !actor.effective.includes("assets.download.standard"))) {
    throw new ConvexError("Choose a verified receipt you can access in this school's files.");
  }
}

async function expenseFields(ctx: ReadCtx, actor: Awaited<ReturnType<typeof requireOpsFinanceAccess>>, args: Pick<Doc<"operatingExpenseEntries">,
  "monthKey" | "description" | "supplier" | "receiptStorageId" | "amountMinor">) {
  checkMonth(args.monthKey);
  checkedInteger(args.amountMinor, "Amount in kobo", 1);
  const description = requiredText(args.description, "Description", 500);
  const supplier = args.supplier === undefined ? undefined : requiredText(args.supplier, "Supplier", 160);
  await checkReceipt(ctx, actor, args.receiptStorageId);
  return { description, supplier };
}

export const previewRecordOperatingExpense = query({
  args: expenseInput,
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, expenseWrite);
    await expenseFields(ctx, actor, args);
    return { monthKey: args.monthKey, category: args.category, changeMinor: args.amountMinor, currency: args.currency };
  },
});

type ExpenseActor = Awaited<ReturnType<typeof requireOpsFinanceAccess>>;

export function postOperatingExpense(ctx: MutationCtx, actor: ExpenseActor, key: string, expense: Pick<Doc<"operatingExpenseEntries">,
  "branchId" | "monthKey" | "category" | "amountMinor" | "description" | "supplier" | "receiptStorageId" | "source">) {
  return ctx.db.insert("operatingExpenseEntries", {
    ...expense, schoolId: actor.schoolId, currency: "NGN", status: "recorded", idempotencyKey: key,
    recordedByPersonId: actor.personId, recordedByUserId: actor.userId, recordedAt: Date.now(),
  });
}

export const recordOperatingExpense = mutation({
  args: { ...expenseInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, expenseWrite);
    checkedInteger(args.amountMinor, "Amount in kobo", 1);
    const op = await startOperation(ctx, actor, "operatingExpenseEntries", "expense.record", args);
    if (op.resultId) return { entryId: op.resultId, replayed: true };
    const fields = await expenseFields(ctx, actor, args);
    const entryId = await postOperatingExpense(ctx, actor, op.key, { ...args, ...fields });
    await finishOperation(ctx, actor, op, "operatingExpenseEntries", entryId, "finance", "expense.record", "Recorded an operating expense.");
    return { entryId, replayed: false };
  },
});

function expenseReversal(ctx: ReadCtx, entryId: Id<"operatingExpenseEntries">) {
  return ctx.db.query("operatingExpenseEntries").withIndex("by_reverses_entry", (q) => q.eq("reversesEntryId", entryId)).unique();
}

export async function operatingExpenseVoidImpact(ctx: ReadCtx, { schoolId, entryId, reason, source }: {
  schoolId: Id<"schools">; entryId: Id<"operatingExpenseEntries">; reason: string; source?: "payroll";
}) {
  const entry = await ctx.db.get(entryId);
  if (!entry || entry.schoolId !== schoolId || entry.status !== "recorded") throw new ConvexError("Recorded expense not found in this school.");
  if (entry.source !== source) throw new ConvexError("Payroll expenses must be reversed through payroll.");
  const reversal = await expenseReversal(ctx, entryId);
  return { entry, reason: requiredText(reason, "Void reason", 500), voidEntryId: reversal?._id ?? null };
}

export async function postOperatingExpenseVoid(ctx: MutationCtx, actor: ExpenseActor, key: string, args: {
  entryId: Id<"operatingExpenseEntries">; reason: string; source?: "payroll";
}) {
  const { entry, reason, voidEntryId } = await operatingExpenseVoidImpact(ctx, { ...args, schoolId: actor.schoolId });
  if (voidEntryId) throw new ConvexError("This expense has already been voided.");
  return ctx.db.insert("operatingExpenseEntries", {
    schoolId: entry.schoolId, branchId: entry.branchId, monthKey: entry.monthKey, category: entry.category,
    amountMinor: -entry.amountMinor, currency: entry.currency, description: reason, status: "voided", reversesEntryId: entry._id,
    source: entry.source, idempotencyKey: key, recordedByPersonId: actor.personId, recordedByUserId: actor.userId, recordedAt: Date.now(),
  });
}

export const previewVoidOperatingExpense = query({
  args: voidInput,
  handler: async (ctx, args) => {
    await requireOpsFinanceAccess(ctx, args, expenseWrite);
    const { entry, voidEntryId } = await operatingExpenseVoidImpact(ctx, args);
    return { entryId: entry._id, monthKey: entry.monthKey, category: entry.category, currency: entry.currency,
      changeMinor: voidEntryId ? 0 : -entry.amountMinor, voidEntryId };
  },
});

export const voidOperatingExpense = mutation({
  args: { ...voidInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, expenseWrite);
    const op = await startOperation(ctx, actor, "operatingExpenseEntries", "expense.void", args);
    if (op.resultId) return { entryId: op.resultId, replayed: true };
    const entryId = await postOperatingExpenseVoid(ctx, actor, op.key, args);
    await finishOperation(ctx, actor, op, "operatingExpenseEntries", entryId, "finance", "expense.void", `Voided operating expense ${args.entryId}: ${args.reason.trim()}`);
    return { entryId, replayed: false };
  },
});

function monthlyExpenses(ctx: ReadCtx, { schoolId, monthKey }: { schoolId: Id<"schools">; monthKey: string }) {
  checkMonth(monthKey);
  return ctx.db.query("operatingExpenseEntries").withIndex("by_school_month", (q) => q.eq("schoolId", schoolId).eq("monthKey", monthKey));
}

function visibleMonthlyExpenses(ctx: ReadCtx, args: { schoolId: Id<"schools">; monthKey: string }, actor: ExpenseActor) {
  const includesPayroll = actor.effective.includes("finance.payroll.manage") || actor.effective.includes("finance.payroll.approve");
  const rows = monthlyExpenses(ctx, args);
  return { includesPayroll, rows: includesPayroll ? rows : rows.filter((q) => q.neq(q.field("source"), "payroll")) };
}

export const listOperatingExpenseEntries = query({
  args: { ...monthly, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, expenseRead, expenseWrite);
    const { rows } = visibleMonthlyExpenses(ctx, args, actor);
    const result = await rows.order("desc").paginate({
      ...args.paginationOpts, maximumRowsRead: 1_000,
    });
    return { ...result, page: await Promise.all(result.page.map(async ({ idempotencyKey: _key, ...entry }) => ({
      ...entry, voidEntryId: entry.status === "recorded" ? (await expenseReversal(ctx, entry._id))?._id ?? null : null,
    }))) };
  },
});

export const getUnitEconomicsSummary = query({
  args: monthly,
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, expenseRead);
    const { includesPayroll } = visibleMonthlyExpenses(ctx, args, actor);
    const limit = 3_000;
    const [entries, activeStudentCount] = await Promise.all([
      monthlyExpenses(ctx, args).take(limit + 1), countActiveEnrollment(ctx, args.schoolId),
    ]);
    if (entries.length > limit) throw new ConvexError("This month has too many expense entries to calculate a complete total.");
    const zero = BigInt(0);
    const two = BigInt(2);
    const sums = { staff: zero, facilities: zero, other: zero };
    for (const entry of entries) {
      if (includesPayroll || entry.source !== "payroll") sums[entry.category] += BigInt(entry.amountMinor);
    }
    const totalsMinor = { staff: checkedInteger(Number(sums.staff), "Staff total"),
      facilities: checkedInteger(Number(sums.facilities), "Facilities total"), other: checkedInteger(Number(sums.other), "Other total") };
    const total = sums.staff + sums.facilities + sums.other;
    const totalMinor = checkedInteger(Number(total), "Total expenses");
    const count = BigInt(activeStudentCount);
    return { monthKey: args.monthKey, currency: "NGN" as const, totalsMinor, totalMinor, activeStudentCount, includesPayroll,
      costPerStudentMinor: count === zero ? null : Number((total + count / two) / count) };
  },
});

async function procurementFields(ctx: ReadCtx, actor: Awaited<ReturnType<typeof requireOpsFinanceAccess>>, args: Pick<Doc<"opsProcurementLogs">,
  "itemName" | "category" | "supplier" | "quantity" | "unitPriceMinor" | "receiptStorageId" | "notes">) {
  const itemName = requiredText(args.itemName, "Item name", 160);
  const category = requiredText(args.category, "Category", 80);
  const supplier = requiredText(args.supplier, "Supplier", 160);
  const notes = args.notes === undefined ? undefined : requiredText(args.notes, "Notes", 500);
  const totalMinor = checkedInteger(checkedInteger(args.quantity, "Quantity", 1) * checkedInteger(args.unitPriceMinor, "Unit price in kobo"), "Total price in kobo");
  await checkReceipt(ctx, actor, args.receiptStorageId);
  return { itemName, category, supplier, notes, totalMinor };
}

export const previewLogOpsProcurement = query({
  args: procurementInput,
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, inventory);
    const { totalMinor } = await procurementFields(ctx, actor, args);
    return { totalMinor, approvalStatus: "pending" as const };
  },
});

export const logOpsProcurement = mutation({
  args: { ...procurementInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, inventory);
    checkedInteger(args.quantity, "Quantity", 1);
    checkedInteger(args.unitPriceMinor, "Unit price in kobo");
    const op = await startOperation(ctx, actor, "opsProcurementLogs", "procurement.log", args);
    if (op.resultId) return { procurementLogId: op.resultId, replayed: true };
    const fields = await procurementFields(ctx, actor, args);
    const procurementLogId = await ctx.db.insert("opsProcurementLogs", {
      ...args, ...fields, idempotencyKey: op.key, approvalStatus: "pending", loggedByUserId: actor.userId,
      loggedByPersonId: actor.personId, loggedAt: Date.now(),
    });
    await finishOperation(ctx, actor, op, "opsProcurementLogs", procurementLogId, "finance", "procurement.log", "Logged a purchase for review.");
    return { procurementLogId, replayed: false };
  },
});

async function reviewImpact(ctx: ReadCtx, actor: Awaited<ReturnType<typeof requireOpsFinanceAccess>>, args: { procurementLogId: Id<"opsProcurementLogs">; reason: string }) {
  const row = await ctx.db.get(args.procurementLogId);
  if (!row || row.schoolId !== actor.schoolId) throw new ConvexError("Purchase not found in this school.");
  return { row, reason: requiredText(args.reason, "Review reason", 500), isOwnLog: row.loggedByPersonId === actor.personId };
}

export const previewReviewOpsProcurement = query({
  args: reviewInput,
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, review);
    const { row, isOwnLog } = await reviewImpact(ctx, actor, args);
    return { procurementLogId: row._id, currentStatus: row.approvalStatus, decision: args.decision, totalMinor: row.totalMinor,
      canReview: row.approvalStatus === "pending" && !isOwnLog, isOwnLog };
  },
});

export const reviewOpsProcurement = mutation({
  args: { ...reviewInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requireOpsFinanceAccess(ctx, args, review);
    const op = await startOperation(ctx, actor, "opsProcurementLogs", "procurement.review", args);
    if (op.resultId) return { procurementLogId: op.resultId, replayed: true };
    const { row, reason, isOwnLog } = await reviewImpact(ctx, actor, args);
    if (isOwnLog) throw new ConvexError("Another reviewer must review this purchase.");
    if (row.approvalStatus !== "pending") throw new ConvexError("This purchase has already been reviewed.");
    await ctx.db.patch(row._id, { approvalStatus: args.decision, reviewedByPersonId: actor.personId, reviewedAt: Date.now(),
      approvedByUserId: args.decision === "approved" ? actor.userId : undefined, reviewReason: reason });
    await finishOperation(ctx, actor, op, "opsProcurementLogs", row._id, "finance", "procurement.review", `Purchase ${args.decision}: ${reason}`);
    return { procurementLogId: row._id, replayed: false };
  },
});

export const listOpsProcurementLogs = query({
  args: { ...admissionsOpsScope, approvalStatus: v.optional(v.union(v.literal("pending"), procurementDecision)), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireOpsFinanceAccess(ctx, args, inventory, review);
    const approvalStatus = args.approvalStatus;
    const rows = approvalStatus === undefined
      ? ctx.db.query("opsProcurementLogs").withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      : ctx.db.query("opsProcurementLogs").withIndex("by_school_status", (q) => q.eq("schoolId", args.schoolId).eq("approvalStatus", approvalStatus));
    const result = await rows.order("desc").paginate(args.paginationOpts);
    return { ...result, page: result.page.map(({ idempotencyKey: _key, receiptStorageId, ...row }) => ({ ...row, hasReceipt: receiptStorageId !== undefined })) };
  },
});
