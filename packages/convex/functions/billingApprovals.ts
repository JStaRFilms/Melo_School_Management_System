import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { financeAdjustment } from "../schema/v2Finance";
import { financeActor, financeInvoice, financePage, requireUniqueBatch } from "./billingFinanceAccess";
import { financeAudit, financeKey, financeReason, invoiceVersion, postLedgerEntry, requirePositiveMinor } from "./billingLedger";
import { nairaToMinor } from "./billingShared";

const scope = { schoolId: v.id("schools") };
const discountArgs = { ...scope, targets: v.array(financeAdjustment) };
const waiverArgs = { ...scope, target: financeAdjustment };
type Target = { invoiceId: Id<"studentInvoices">; amountMinor: number };

async function previewRelief(ctx: QueryCtx, schoolId: Id<"schools">, kind: "waiver" | "discount", targets: Target[]) {
  requireUniqueBatch(targets.map(target => target.invoiceId));
  const rows = await Promise.all(targets.map(async target => {
    requirePositiveMinor(target.amountMinor);
    const invoice = await financeInvoice(ctx, schoolId, target.invoiceId);
    const beforeMinor = nairaToMinor(invoice.balanceDue);
    let conflict: string | null = null;
    if (invoice.status === "cancelled" || invoice.status === "draft") conflict = "Invoice is not open";
    else if (target.amountMinor > beforeMinor) conflict = "Amount exceeds the unpaid balance";
    if (kind === "discount") {
      const student = await ctx.db.get("students", invoice.studentId);
      const familyId = student?.schoolId === schoolId ? student.familyId : undefined;
      if (!familyId || (await ctx.db.get("families", familyId))?.schoolId !== schoolId) {
        conflict ??= "Student does not have a family record";
      } else {
        const sibling = await ctx.db.query("students").withIndex("by_family", q => q.eq("familyId", familyId))
          .filter(q => q.and(q.eq(q.field("schoolId"), schoolId), q.neq(q.field("_id"), student?._id),
            q.neq(q.field("isArchived"), true), q.or(q.eq(q.field("enrollmentStatus"), undefined), q.eq(q.field("enrollmentStatus"), "active"))))
          .first();
        if (!sibling) conflict ??= "No active sibling is linked to this family";
      }
    }
    return { ...target, invoiceNumber: invoice.invoiceNumber, studentId: invoice.studentId, currency: invoice.currency, beforeMinor,
      afterMinor: conflict ? beforeMinor : beforeMinor - target.amountMinor, version: invoiceVersion(invoice), conflict };
  }));
  return { rows, count: rows.length, conflictCount: rows.filter(row => row.conflict !== null).length };
}

export const previewWaiver = query({
  args: waiverArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.waivers.request");
    return previewRelief(ctx, args.schoolId, "waiver", [args.target]);
  },
});

export const previewSiblingDiscountBatch = query({
  args: discountArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.waivers.request");
    return previewRelief(ctx, args.schoolId, "discount", args.targets);
  },
});

export const requestReliefApproval = mutation({
  args: { ...scope, relief: v.union(
    v.object({ kind: v.literal("waiver"), target: financeAdjustment, reviewedVersion: v.string() }),
    v.object({ kind: v.literal("discount"), targets: v.array(financeAdjustment) }),
  ), reason: v.string(), idempotencyKey: v.string() },
  returns: v.id("approvalRequests"),
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.request");
    const idempotencyKey = financeKey(args.idempotencyKey);
    const reason = financeReason(args.reason);
    const kind = args.relief.kind;
    const targets = args.relief.kind === "waiver" ? [args.relief.target] : args.relief.targets;
    const existing = await ctx.db.query("approvalRequests").withIndex("by_school_and_idempotency_key", q =>
      q.eq("schoolId", args.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (existing) {
      if (existing.requestedBy !== actor.userId || existing.reason !== reason || existing.kind !== kind ||
          (args.relief.kind === "waiver" && existing.targets[0]?.version !== args.relief.reviewedVersion) ||
          JSON.stringify(existing.targets.map(target => [target.invoiceId, target.amountMinor])) !==
          JSON.stringify(targets.map(target => [target.invoiceId, target.amountMinor]))) {
        throw new ConvexError("This request reference has already been used for different details");
      }
      return existing._id;
    }
    const preview = await previewRelief(ctx, args.schoolId, kind, targets);
    if (args.relief.kind === "waiver" && preview.rows[0]?.version !== args.relief.reviewedVersion) {
      throw new ConvexError("Invoice details changed. Review the new balance before requesting approval.");
    }
    if (preview.conflictCount) throw new ConvexError("Resolve the invoice conflicts before requesting approval");
    const id = await ctx.db.insert("approvalRequests", {
      schoolId: args.schoolId, kind, idempotencyKey, reason,
      targets: preview.rows.map(({ invoiceId, amountMinor, version }) => ({ invoiceId, amountMinor, version })),
      requestedBy: actor.userId, requestedByPersonId: actor.personId, requestedAt: Date.now(),
    });
    await financeAudit(ctx, args.schoolId, actor, "requested_relief_approval", "approvalRequest", id, idempotencyKey);
    return id;
  },
});

export const listReliefApprovals = query({
  args: { ...scope, paginationOpts: paginationOptsValidator, pendingOnly: v.optional(v.boolean()), waiversOnly: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    const approvals = args.pendingOnly
      ? ctx.db.query("approvalRequests").withIndex("by_school_and_decision", q => q.eq("schoolId", args.schoolId).eq("decision", undefined))
      : ctx.db.query("approvalRequests").withIndex("by_school", q => q.eq("schoolId", args.schoolId));
    const scoped = args.waiversOnly ? approvals.filter(q => q.eq(q.field("kind"), "waiver")) : approvals;
    return scoped.order("desc").paginate(financePage(args.paginationOpts));
  },
});

export const previewReliefDecision = query({
  args: { ...scope, approvalRequestId: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    const id = ctx.db.normalizeId("approvalRequests", args.approvalRequestId);
    const approval = id && await ctx.db.get("approvalRequests", id);
    if (!approval || approval.schoolId !== args.schoolId) return null;
    const preview = await previewRelief(ctx, args.schoolId, approval.kind, approval.targets);
    const canDecide = !approval.decision && !isMaker(approval, actor);
    return { approval, canDecide, canApprove: canDecide && !preview.conflictCount &&
        preview.rows.every((row, i) => row.version === approval.targets[i]?.version), ...preview };
  },
});

function isMaker(approval: Doc<"approvalRequests">, actor: { userId: Id<"users">; personId?: Id<"persons"> }) {
  return approval.requestedBy === actor.userId || (actor.personId !== undefined && actor.personId === approval.requestedByPersonId);
}

export const decideReliefApproval = mutation({
  args: { ...scope, approvalRequestId: v.id("approvalRequests"), decision: v.union(v.literal("approved"), v.literal("rejected")), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    const idempotencyKey = financeKey(args.idempotencyKey);
    const approval = await ctx.db.get("approvalRequests", args.approvalRequestId);
    if (!approval || approval.schoolId !== args.schoolId) throw new ConvexError("Approval request not found");
    if (isMaker(approval, actor)) throw new ConvexError("A different person must review this request");
    if (approval.decision) {
      if (approval.decision.idempotencyKey === idempotencyKey && approval.decision.kind === args.decision &&
          approval.decision.decidedBy === actor.userId) return approval.decision;
      throw new ConvexError("This request has already been decided");
    }
    const entryIds: Id<"ledgerEntries">[] = [];
    if (args.decision === "approved") {
      const preview = await previewRelief(ctx, args.schoolId, approval.kind, approval.targets);
      if (preview.conflictCount || preview.rows.some((row, i) => row.version !== approval.targets[i]?.version)) {
        throw new ConvexError("Invoice details changed. Request approval again.");
      }
      for (const target of approval.targets) {
        const invoice = await financeInvoice(ctx, args.schoolId, target.invoiceId);
        entryIds.push(await postLedgerEntry(ctx, {
          kind: approval.kind, invoice, amountMinor: target.amountMinor, reason: approval.reason,
          actor, schoolId: args.schoolId, approvalRequestId: approval._id,
          idempotencyKey: `relief:${approval._id}:${target.invoiceId}`, request: JSON.stringify(target),
        }));
      }
    }
    const decision = { kind: args.decision, decidedBy: actor.userId, decidedAt: Date.now(), idempotencyKey, entryIds };
    // The decision and every approved ledger effect commit or roll back together.
    await ctx.db.patch("approvalRequests", approval._id, { decision });
    await financeAudit(ctx, args.schoolId, actor, args.decision === "approved" ? "approved_relief" : "rejected_relief", "approvalRequest", approval._id, idempotencyKey);
    return decision;
  },
});
