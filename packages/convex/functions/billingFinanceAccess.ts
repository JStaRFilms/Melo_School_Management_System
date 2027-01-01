import { ConvexError } from "convex/values";
import type { PaginationOptions } from "convex/server";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { requireCapability } from "./academic/rbac";
import { financeOperationByKey } from "./billingLedger";
import { requireSchoolModule } from "./foundation/moduleAccess";

export const financeBatchSize = 50;

export function financePage(options: PaginationOptions) {
  if (!Number.isSafeInteger(options.numItems) || options.numItems < 1 || options.numItems > financeBatchSize) {
    throw new ConvexError(`Select up to ${financeBatchSize} records per page`);
  }
  return { ...options, maximumRowsRead: Math.min(options.maximumRowsRead ?? financeBatchSize, financeBatchSize) };
}

export async function financeActor(ctx: QueryCtx, schoolId: Id<"schools">, capability: string) {
  const actor = await requireCapability(ctx, schoolId, capability);
  if (!actor.userId || actor.isPlatformAdmin) throw new ConvexError("School finance access required");
  await requireSchoolModule(ctx, schoolId, "billing", "collectionsV2");
  return { userId: actor.userId, personId: actor.personId, membershipId: actor.membershipId, role: actor.role,
    effectiveCapabilities: actor.effectiveCapabilities };
}

/** Collections pages name students, so a finance capability alone is not enough: the member must also be school staff. */
export async function financeStaffActor(ctx: QueryCtx, schoolId: Id<"schools">, capability: string) {
  const actor = await financeActor(ctx, schoolId, capability);
  if (actor.role !== "admin" && actor.role !== "staff" && actor.role !== "teacher") {
    throw new ConvexError("School staff access is required for Collections.");
  }
  return actor;
}

export async function financeInvoice(ctx: QueryCtx, schoolId: Id<"schools">, id: Id<"studentInvoices">) {
  const invoice = await ctx.db.get("studentInvoices", id);
  if (!invoice || invoice.schoolId !== schoolId) throw new ConvexError("Invoice not found");
  return invoice;
}

export function requireUniqueBatch(ids: readonly string[]) {
  if (!ids.length || ids.length > financeBatchSize || new Set(ids).size !== ids.length) {
    throw new ConvexError(`Select 1 to ${financeBatchSize} different records`);
  }
}

export async function runFinanceBatch(ctx: MutationCtx, schoolId: Id<"schools">, idempotencyKey: string,
  request: string, post: () => Promise<Id<"ledgerEntries">[]>) {
  const existing = await financeOperationByKey(ctx, schoolId, idempotencyKey);
  if (existing) {
    if (existing.request !== request) throw new ConvexError("This request reference has already been used for different details");
    return existing.entryIds;
  }
  const entryIds = await post();
  await ctx.db.insert("financeOperations", { schoolId, idempotencyKey, request, entryIds });
  return entryIds;
}
