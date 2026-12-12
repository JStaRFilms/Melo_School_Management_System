import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { financeAdjustment, invoiceReductionInput, siblingReductionRule } from "../schema/v2Finance";
import { financeActor, financeInvoice, financePage, requireUniqueBatch } from "./billingFinanceAccess";
import { financeAudit, financeKey, financeReason, fullLedgerReversal, invoiceVersion, ledgerByKey, postLedgerEntry, requirePositiveMinor } from "./billingLedger";
import { nairaToMinor } from "./billingShared";
import { canManageInvoiceReductions, checkedSiblingRule, currentInvoiceReductionPolicy, directReductionPermission, latestSiblingPolicy, reductionSetupPermission, siblingPostingKey } from "./invoiceReductionRules";
import { quoteInvoiceReduction } from "./invoiceReductionQuote";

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

export const previewInvoiceReduction = query({
  args: { ...scope, input: invoiceReductionInput },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.request");
    if (args.input.calculation.mode === "sibling") await financeActor(ctx, args.schoolId, "finance.reports.view");
    const quote = await quoteInvoiceReduction(ctx, args.schoolId, args.input);
    const canApply = await canManageInvoiceReductions(ctx, args.schoolId, actor, directReductionPermission);
    const canConfigure = await canManageInvoiceReductions(ctx, args.schoolId, actor, reductionSetupPermission);
    const { policy, row, snapshot } = quote;
    const editorUser = args.input.calculation.mode === "sibling" && actor.effectiveCapabilities.includes("enrollment.intakes.manage")
      ? await ctx.db.get("users", actor.userId) : null;
    const canReviewHousehold = editorUser?.schoolId === args.schoolId && (editorUser.role === "admin" || editorUser.isSchoolAdmin === true);
    const directPolicyVersion = args.input.calculation.mode !== "sibling" && canApply && !row.conflict && row.currency === "NGN" && policy?.directEnabled &&
      policy.directCapMinor && row.amountMinor <= policy.directCapMinor ? policy.revision : null;
    return { row, rows: quote.rows, candidates: quote.candidates, siblingScope: quote.siblingScope, snapshot, directPolicyVersion,
      canSetUpDirect: canConfigure && !policy?.directEnabled, canReviewHousehold, eligibleCategories: quote.eligibleCategories,
      tierMinimum: quote.tierMinimum, householdCount: quote.householdCount,
      directStatus: !canApply || args.input.calculation.mode === "sibling" ? "approval_required" as const : !policy?.directEnabled ? "not_enabled" as const
        : row.currency === "NGN" && policy.directCapMinor && row.amountMinor > policy.directCapMinor ? "above_cap" as const
        : directPolicyVersion === null ? "approval_required" as const : "available" as const };
  },
});

export const applyInvoiceReductionDirectly = mutation({
  args: { ...scope, input: invoiceReductionInput, reviewedVersion: v.string(), policyVersion: v.number(),
    reason: v.string(), idempotencyKey: v.string() },
  returns: v.id("ledgerEntries"),
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, directReductionPermission);
    if (!await canManageInvoiceReductions(ctx, args.schoolId, actor, directReductionPermission)) throw new ConvexError("Only the school proprietor can apply this reduction directly.");
    if (args.input.calculation.mode === "sibling") throw new ConvexError("Sibling discounts require a separate approver.");
    const reason = financeReason(args.reason);
    const idempotencyKey = `reduction-direct:${financeKey(args.idempotencyKey)}`;
    const request = JSON.stringify([args.input, args.reviewedVersion, args.policyVersion, reason]);
    const existing = await ledgerByKey(ctx, args.schoolId, idempotencyKey);
    if (existing) {
      if (existing.actorUserId !== actor.userId || existing.request !== request) throw new ConvexError("This request reference has already been used for different details");
      return existing._id;
    }
    const quote = await quoteInvoiceReduction(ctx, args.schoolId, args.input);
    if (quote.row.conflict || quote.snapshot.reviewedVersion !== args.reviewedVersion) {
      throw new ConvexError("Invoice details changed or the rule is no longer current. Review the reduction again.");
    }
    const invoice = await financeInvoice(ctx, args.schoolId, args.input.invoiceId);
    return postLedgerEntry(ctx, { schoolId: args.schoolId, kind: args.input.kind, invoice, amountMinor: quote.row.amountMinor,
      actor, reason, idempotencyKey, request, direct: { policyRevision: args.policyVersion, invoiceVersion: quote.row.version, reduction: quote.snapshot } });
  },
});

const policyInput = {
  directEnabled: v.boolean(), directCapMinor: v.optional(v.number()), sibling: v.optional(siblingReductionRule),
};

function checkPolicy(input: { directEnabled: boolean; directCapMinor?: number; sibling?: Doc<"invoiceReductionPolicies">["sibling"] }) {
  if (input.directEnabled && input.directCapMinor === undefined) throw new ConvexError("Enter a positive cap before enabling direct apply.");
  if (input.directCapMinor !== undefined) requirePositiveMinor(input.directCapMinor);
  return { directEnabled: input.directEnabled, directCapMinor: input.directCapMinor,
    sibling: input.sibling && checkedSiblingRule(input.sibling) };
}

export const getInvoiceReductionPolicy = query({
  args: scope,
  handler: async (ctx, { schoolId }) => {
    const actor = await financeActor(ctx, schoolId, reductionSetupPermission);
    if (!await canManageInvoiceReductions(ctx, schoolId, actor, reductionSetupPermission)) return null;
    const [policy, sibling] = await Promise.all([currentInvoiceReductionPolicy(ctx, schoolId), latestSiblingPolicy(ctx, schoolId)]);
    return { revision: policy?.revision ?? 0, directEnabled: policy?.directEnabled ?? false, directCapMinor: policy?.directCapMinor,
      sibling: sibling?.sibling, canConfigure: true };
  },
});

export const previewInvoiceReductionPolicy = query({
  args: { ...scope, ...policyInput, expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, reductionSetupPermission);
    if (!await canManageInvoiceReductions(ctx, args.schoolId, actor, reductionSetupPermission)) throw new ConvexError("Only the school proprietor can set reduction rules.");
    const next = checkPolicy(args);
    const previous = await currentInvoiceReductionPolicy(ctx, args.schoolId);
    if ((previous?.revision ?? 0) !== args.expectedRevision) throw new ConvexError("Reduction settings changed. Reload them before saving.");
    return next;
  },
});

export const saveInvoiceReductionPolicy = mutation({
  args: { ...scope, ...policyInput, expectedRevision: v.number(), idempotencyKey: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, reductionSetupPermission);
    if (!await canManageInvoiceReductions(ctx, args.schoolId, actor, reductionSetupPermission)) throw new ConvexError("Only the school proprietor can set reduction rules.");
    const next = checkPolicy(args);
    const idempotencyKey = financeKey(args.idempotencyKey);
    const existing = await ctx.db.query("invoiceReductionPolicies").withIndex("by_school_and_key", q =>
      q.eq("schoolId", args.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (existing) {
      if (existing.savedBy !== actor.userId || existing.revision !== args.expectedRevision + 1 ||
          existing.directEnabled !== next.directEnabled || existing.directCapMinor !== next.directCapMinor ||
          JSON.stringify(existing.sibling) !== JSON.stringify(next.sibling)) throw new ConvexError("This request reference has already been used for different details");
      return existing.revision;
    }
    const previous = await currentInvoiceReductionPolicy(ctx, args.schoolId);
    if ((previous?.revision ?? 0) !== args.expectedRevision) throw new ConvexError("Reduction settings changed. Reload them before saving.");
    const now = Date.now();
    if (next.sibling && next.sibling.effectiveAt < now) throw new ConvexError("Set the sibling rule to take effect in the future.");
    const revision = args.expectedRevision + 1;
    const id = await ctx.db.insert("invoiceReductionPolicies", { schoolId: args.schoolId, ...next, revision,
      savedAt: now, savedBy: actor.userId, idempotencyKey });
    await financeAudit(ctx, args.schoolId, actor, "saved_invoice_reduction_policy", "invoiceReductionPolicy", id, idempotencyKey);
    return revision;
  },
});

export const requestReliefApproval = mutation({
  args: { ...scope, relief: v.union(
    v.object({ kind: v.literal("waiver"), target: financeAdjustment, reviewedVersion: v.string() }),
    v.object({ kind: v.literal("discount"), targets: v.array(financeAdjustment) }),
    v.object({ kind: v.literal("invoice_reduction"), input: invoiceReductionInput, reviewedVersion: v.string() }),
  ), reason: v.string(), idempotencyKey: v.string() },
  returns: v.id("approvalRequests"),
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.request");
    const idempotencyKey = financeKey(args.idempotencyKey);
    const reason = financeReason(args.reason);
    const relief = args.relief;
    if (relief.kind === "invoice_reduction" && relief.input.calculation.mode === "sibling") await financeActor(ctx, args.schoolId, "finance.reports.view");
    const kind = relief.kind === "invoice_reduction" ? relief.input.kind : relief.kind;
    const existing = await ctx.db.query("approvalRequests").withIndex("by_school_and_idempotency_key", q =>
      q.eq("schoolId", args.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (existing) {
      const same = relief.kind === "invoice_reduction"
        ? existing.reduction?.reviewedVersion === relief.reviewedVersion && JSON.stringify(existing.reduction.input) === JSON.stringify(relief.input)
        : !existing.reduction && JSON.stringify(existing.targets.map(target => [target.invoiceId, target.amountMinor])) ===
          JSON.stringify((relief.kind === "waiver" ? [relief.target] : relief.targets).map(target => [target.invoiceId, target.amountMinor])) &&
          (relief.kind !== "waiver" || existing.targets[0]?.version === relief.reviewedVersion);
      if (!same || existing.requestedBy !== actor.userId || existing.reason !== reason || existing.kind !== kind) {
        throw new ConvexError("This request reference has already been used for different details");
      }
      return existing._id;
    }
    if (relief.kind === "discount") throw new ConvexError("Review the school's sibling rule or request a student discount instead.");
    const quote = relief.kind === "invoice_reduction" ? await quoteInvoiceReduction(ctx, args.schoolId, relief.input) : undefined;
    const rows = quote ? quote.rows : relief.kind === "waiver" ? (await previewRelief(ctx, args.schoolId, kind, [relief.target])).rows : [];
    if ((quote?.snapshot.reviewedVersion ?? rows[0]?.version) !== relief.reviewedVersion) {
      throw new ConvexError("Invoice details changed. Review the new balance or rule before requesting approval.");
    }
    if (!rows.length || quote?.row.conflict || rows.some(row => row.conflict)) throw new ConvexError("Resolve the invoice conflicts before requesting approval");
    const id = await ctx.db.insert("approvalRequests", {
      schoolId: args.schoolId, kind, idempotencyKey, reason, reduction: quote?.snapshot,
      targets: rows.map(({ invoiceId, amountMinor, version }) => ({ invoiceId, amountMinor, version })),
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

export const listOwnReliefRequests = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.request");
    const page = await ctx.db.query("approvalRequests").withIndex("by_school", q => q.eq("schoolId", args.schoolId))
      .filter(q => q.eq(q.field("requestedBy"), actor.userId)).order("desc").paginate(financePage(args.paginationOpts));
    return { ...page, page: await Promise.all(page.page.map(async approval => {
      const target = approval.targets[0];
      const invoice = target ? await ctx.db.get("studentInvoices", target.invoiceId) : null;
      const posted = await Promise.all((approval.decision?.entryIds ?? []).map(id => ctx.db.get("ledgerEntries", id)));
      const reversed = (await Promise.all(posted.map(entry => entry?.schoolId === args.schoolId ? fullLedgerReversal(ctx, entry) : null))).filter(Boolean).length;
      return { id: approval._id, kind: approval.kind, method: approval.reduction?.input.calculation.mode ?? "fixed",
        invoiceNumber: invoice?.schoolId === args.schoolId ? invoice.invoiceNumber : null,
        currency: invoice?.schoolId === args.schoolId ? invoice.currency : null,
        amountMinor: approval.targets.reduce((sum, item) => sum + item.amountMinor, 0), targetCount: approval.targets.length,
        reason: approval.reason, requestedAt: approval.requestedAt,
        status: reversed ? (reversed === posted.length ? "reversed" as const : "partly_reversed" as const)
          : approval.decision?.kind ?? "pending" as const };
    })) };
  },
});

export const listAppliedInvoiceReductions = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    const page = await ctx.db.query("ledgerEntries").withIndex("by_school", q => q.eq("schoolId", args.schoolId))
      .filter(q => q.or(q.eq(q.field("kind"), "waiver"), q.eq(q.field("kind"), "discount")))
      .order("desc").paginate(financePage(args.paginationOpts));
    return { ...page, page: await Promise.all(page.page.map(async entry => {
      const invoice = entry.invoiceId ? await ctx.db.get("studentInvoices", entry.invoiceId) : null;
      return { entryId: entry._id, kind: entry.kind === "waiver" ? "waiver" as const : "discount" as const,
        method: entry.reduction?.input.calculation.mode ?? "fixed", amountMinor: entry.amountMinor,
        currency: entry.currency, invoiceNumber: invoice?.schoolId === args.schoolId ? invoice.invoiceNumber : null,
        reason: entry.reason, recordedAt: entry.recordedAt, reversed: (await fullLedgerReversal(ctx, entry)) !== null };
    })) };
  },
});

export const previewReliefDecision = query({
  args: { ...scope, approvalRequestId: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    const id = ctx.db.normalizeId("approvalRequests", args.approvalRequestId);
    const approval = id && await ctx.db.get("approvalRequests", id);
    if (!approval || approval.schoolId !== args.schoolId) return null;
    if (approval.reduction?.input.calculation.mode === "sibling") await financeActor(ctx, args.schoolId, "finance.reports.view");
    const preview = await approvalReview(ctx, approval);
    const canDecide = !approval.decision && !isMaker(approval, actor);
    return { approval, canDecide, canApprove: canDecide && preview.current, ...preview };
  },
});

async function approvalReview(ctx: QueryCtx, approval: Doc<"approvalRequests">) {
  if (approval.reduction) {
    const quote = await quoteInvoiceReduction(ctx, approval.schoolId, approval.reduction.input);
    const current = !quote.row.conflict && quote.snapshot.reviewedVersion === approval.reduction.reviewedVersion;
    return { rows: current ? quote.rows : [], current,
      baseMinor: approval.reduction.baseMinor, rateBps: approval.reduction.rateBps, policyRevision: approval.reduction.policyRevision };
  }
  const preview = await previewRelief(ctx, approval.schoolId, approval.kind, approval.targets);
  return { rows: preview.rows, current: approval.kind === "waiver" && !preview.conflictCount &&
    preview.rows.every((row, i) => row.version === approval.targets[i]?.version) };
}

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
    const sibling = approval.reduction?.input.calculation.mode === "sibling";
    if (sibling) await financeActor(ctx, args.schoolId, "finance.reports.view");
    if (approval.decision) {
      if (approval.decision.idempotencyKey === idempotencyKey && approval.decision.kind === args.decision &&
          approval.decision.decidedBy === actor.userId) return approval.decision;
      throw new ConvexError("This request has already been decided");
    }
    const entryIds: Id<"ledgerEntries">[] = [];
    if (args.decision === "approved") {
      if (!(await approvalReview(ctx, approval)).current) {
        throw new ConvexError("Invoice details changed or the rule is no longer current. Request approval again.");
      }
      for (const target of approval.targets) {
        if (!target.amountMinor) continue;
        const invoice = await financeInvoice(ctx, args.schoolId, target.invoiceId);
        entryIds.push(await postLedgerEntry(ctx, {
          kind: approval.kind, invoice, amountMinor: target.amountMinor, reason: approval.reason,
          actor, schoolId: args.schoolId, approvalRequestId: approval._id,
          idempotencyKey: `relief:${approval._id}:${target.invoiceId}`, request: JSON.stringify(target),
        }));
      }
      if (sibling) {
        for (const target of approval.targets.filter(target => target.amountMinor === 0)) {
          await ctx.db.insert("financeOperations", { schoolId: args.schoolId, idempotencyKey: siblingPostingKey(target.invoiceId),
            request: String(approval._id), entryIds });
        }
      }
    }
    const decision = { kind: args.decision, decidedBy: actor.userId, decidedAt: Date.now(), idempotencyKey, entryIds };
    // The decision and every approved ledger effect commit or roll back together.
    await ctx.db.patch("approvalRequests", approval._id, { decision });
    await financeAudit(ctx, args.schoolId, actor, args.decision === "approved" ? "approved_relief" : "rejected_relief", "approvalRequest", approval._id, idempotencyKey);
    return decision;
  },
});
