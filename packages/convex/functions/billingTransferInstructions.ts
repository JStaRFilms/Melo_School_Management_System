import { paginationOptsValidator } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { transferInstructionCounts, transferInstructionDecision, transferInstructionScope, transferInstructionTarget } from "../schema/v2Finance";
import { bankTransferSnapshot, maskAccountNumber } from "./academic/bankAccounts";
import { getContextCapabilities } from "./academic/rbac";
import { financeActor, financePage } from "./billingFinanceAccess";
import { financeAudit, financeKey, financeReason } from "./billingLedger";

// A school ID identifies the branch in the Billing and membership models.
const bankPermission = "finance.bank_details.manage";
const reportPermission = "finance.reports.view";
const maxReview = 500;
const maxTermScan = 1000;
const reviewLifetime = 24 * 60 * 60 * 1000;
const changed = "The invoices or destination changed. Start a fresh review.";
const scope = v.object(transferInstructionScope);
const selection = v.union(v.object({ mode: v.literal("all") }),
  v.object({ mode: v.literal("selected"), invoiceIds: v.array(v.id("studentInvoices")) }));
const reviewInput = { scope, selection, bankAccountId: v.id("schoolBankAccounts") };
const proposalInput = { schoolId: v.id("schools"), proposalId: v.id("transferInstructionProposals") };

type Scope = Infer<typeof scope>;
type Invoice = Doc<"studentInvoices">;
type Proposal = Doc<"transferInstructionProposals">;
type Actor = Awaited<ReturnType<typeof financeActor>>;
type Counts = Infer<typeof transferInstructionCounts>;

async function transferActor(ctx: QueryCtx, schoolId: Id<"schools">) {
  const actor = await financeActor(ctx, schoolId, bankPermission);
  if (!actor.effectiveCapabilities.includes(reportPermission)) throw new ConvexError("Finance report access is required.");
  return actor;
}

async function version(value: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function period(ctx: QueryCtx, { schoolId, sessionId, termId }: Scope) {
  const [session, term] = await Promise.all([ctx.db.get("academicSessions", sessionId), ctx.db.get("academicTerms", termId)]);
  if (session?.schoolId !== schoolId || term?.schoolId !== schoolId || term.sessionId !== sessionId) return null;
  return `${term.name} · ${session.name}`;
}

function termInvoices(ctx: QueryCtx, { schoolId, sessionId, termId }: Scope) {
  return ctx.db.query("studentInvoices").withIndex("by_school_and_session_term", q =>
    q.eq("schoolId", schoolId).eq("sessionId", sessionId).eq("termId", termId));
}

function inScope(invoice: Invoice | null, scope: Scope): invoice is Invoice {
  return !!invoice && invoice.schoolId === scope.schoolId && invoice.sessionId === scope.sessionId &&
    invoice.termId === scope.termId && invoice.currency === scope.currency;
}

function eligibility(invoice: Invoice): keyof Counts {
  if (invoice.status === "cancelled" || invoice.status === "draft") return "cancelledOrDraft";
  if (invoice.status === "paid") return "paid";
  if (invoice.paymentInstructionsSnapshot) return "alreadyHasInstructions";
  if (invoice.balanceDue > 0 && ["issued", "overdue", "partially_paid"].includes(invoice.status)) return "eligible";
  return "other";
}

function maskedAccount(number: string) {
  return number.replace(/\s/g, "").length > 4 ? maskAccountNumber(number) : "••••";
}

async function destination(ctx: QueryCtx, scope: Scope, bankAccountId: Id<"schoolBankAccounts">) {
  const account = await ctx.db.get("schoolBankAccounts", bankAccountId);
  if (!account || account.schoolId !== scope.schoolId || account.status !== "active" || account.currency !== scope.currency) return null;
  return { account, fingerprint: await version(account), masked: {
    bankName: account.bankName, accountName: account.accountName, maskedAccountNumber: maskedAccount(account.accountNumber),
  } };
}

async function quote(ctx: QueryCtx, args: { scope: Scope; selection: Infer<typeof selection>; bankAccountId: Id<"schoolBankAccounts"> }) {
  const { scope, selection } = args;
  const [termLabel, bank] = await Promise.all([period(ctx, scope), destination(ctx, scope, args.bankAccountId)]);
  if (!termLabel || !bank) throw new ConvexError("Choose a term and an active bank account for this branch and currency.");
  let invoices: Invoice[];
  if (selection.mode === "selected") {
    const { invoiceIds } = selection;
    if (!invoiceIds.length || invoiceIds.length > maxReview || new Set(invoiceIds).size !== invoiceIds.length) {
      throw new ConvexError(`Choose 1 to ${maxReview} different invoices.`);
    }
    const selected = await Promise.all(invoiceIds.map(id => ctx.db.get("studentInvoices", id)));
    invoices = selected.filter(invoice => inScope(invoice, scope));
    if (invoices.length !== selected.length) throw new ConvexError("Some selected invoices are no longer in this branch, term or currency.");
  } else {
    const rows = await termInvoices(ctx, scope).take(maxTermScan + 1);
    invoices = rows.filter(invoice => invoice.currency === scope.currency);
    if (rows.length > maxTermScan || invoices.length > maxReview) {
      return { status: "over_limit" as const, limit: maxReview };
    }
  }
  invoices.sort((a, b) => a._id.localeCompare(b._id));
  const counts: Counts = { eligible: 0, alreadyHasInstructions: 0, paid: 0, cancelledOrDraft: 0, other: 0 };
  const rows = await Promise.all(invoices.map(async invoice => {
    const state = eligibility(invoice);
    counts[state] += 1;
    return { state, invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, version: await version(invoice) };
  }));
  const targets = rows.filter(row => row.state === "eligible").map(({ invoiceId, invoiceNumber, version }) => ({ invoiceId, invoiceNumber, version }));
  return { status: "ready" as const, termLabel, targets, counts, destination: bank.masked, destinationVersion: bank.fingerprint,
    reviewedVersion: await version([scope.schoolId, scope.sessionId, scope.termId, scope.currency, selection.mode, bank.fingerprint, rows]) };
}

export const listTransferInstructionOptions = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, { schoolId }) => {
    await transferActor(ctx, schoolId);
    const [terms, accounts] = await Promise.all([
      ctx.db.query("academicTerms").withIndex("by_school_and_start_date", q => q.eq("schoolId", schoolId)).order("desc").take(100),
      ctx.db.query("schoolBankAccounts").withIndex("by_school_and_status", q => q.eq("schoolId", schoolId).eq("status", "active")).take(100),
    ]);
    const periods = await Promise.all(terms.map(async term => {
      const session = await ctx.db.get("academicSessions", term.sessionId);
      return session?.schoolId === schoolId ? [{ termId: term._id, sessionId: session._id, label: `${term.name} · ${session.name}` }] : [];
    }));
    return { periods: periods.flat(), accounts: accounts.map(account => ({ bankAccountId: account._id, currency: account.currency,
      label: `${account.bankName} · ${maskedAccount(account.accountNumber)} · ${account.accountName}` })) };
  },
});

export const listTransferInstructionInvoices = query({
  args: { scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await transferActor(ctx, args.scope.schoolId);
    if (!await period(ctx, args.scope)) throw new ConvexError("Choose a term in this branch.");
    const page = await termInvoices(ctx, args.scope).order("desc").filter(q => q.eq(q.field("currency"), args.scope.currency))
      .paginate(financePage(args.paginationOpts));
    return { ...page, page: page.page.map(invoice => ({
      invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, state: eligibility(invoice),
    })) };
  },
});

export const previewFillMissingTransferInstructions = query({
  args: reviewInput,
  handler: async (ctx, args) => {
    await transferActor(ctx, args.scope.schoolId);
    const review = await quote(ctx, args);
    if (review.status === "over_limit") return review;
    const { status, termLabel, targets, counts, destination, reviewedVersion } = review;
    return { status, termLabel, targets, counts, destination, reviewedVersion };
  },
});

export const requestFillMissingTransferInstructions = mutation({
  args: { ...reviewInput, reviewedVersion: v.string(), targets: v.array(transferInstructionTarget), reason: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const { schoolId } = args.scope;
    const actor = await transferActor(ctx, schoolId);
    const reason = financeReason(args.reason);
    const idempotencyKey = financeKey(args.idempotencyKey);
    if (!args.targets.length || args.targets.length > maxReview) throw new ConvexError("Review the exact invoices before sending a request.");
    const requestVersion = await version([actor.userId, args.scope, args.selection, args.bankAccountId, args.reviewedVersion, args.targets, reason]);
    const prior = await ctx.db.query("transferInstructionProposals").withIndex("by_school_and_key", q =>
      q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (prior) {
      if (prior.requestVersion !== requestVersion) throw new ConvexError("This request reference has already been used for different details.");
      return prior._id;
    }
    const review = await quote(ctx, args);
    const targetKey = (targets: typeof args.targets) => targets.map(t => [t.invoiceId, t.invoiceNumber, t.version]);
    if (review.status !== "ready" || review.reviewedVersion !== args.reviewedVersion ||
        JSON.stringify(targetKey(review.targets)) !== JSON.stringify(targetKey(args.targets))) throw new ConvexError(changed);
    const requestedAt = Date.now();
    const id = await ctx.db.insert("transferInstructionProposals", {
      ...args.scope, selection: args.selection.mode, bankAccountId: args.bankAccountId,
      destination: review.destination, destinationVersion: review.destinationVersion, targets: review.targets, counts: review.counts,
      reviewedVersion: review.reviewedVersion, requestVersion, idempotencyKey, reason, requestedAt, expiresAt: requestedAt + reviewLifetime,
      requestedBy: actor.userId, requestedByPersonId: actor.personId, requestedByMembershipId: actor.membershipId,
    });
    await financeAudit(ctx, schoolId, actor, "requested_invoice_transfer_instructions", "transferInstructionProposal", id, idempotencyKey);
    return id;
  },
});

function ownRequest(proposal: Proposal, actor: Actor) {
  return proposal.requestedBy === actor.userId || (actor.personId !== undefined && actor.personId === proposal.requestedByPersonId);
}

async function requesterCanPublish(ctx: QueryCtx, proposal: Proposal) {
  const user = await ctx.db.get("users", proposal.requestedBy);
  if (!user || user.schoolId !== proposal.schoolId || user.isArchived || user.employmentStatus === "departed") return false;
  const personId = proposal.requestedByPersonId;
  const membershipId = proposal.requestedByMembershipId;
  if (membershipId && personId) {
    const [membership, person] = await Promise.all([ctx.db.get("branchMemberships", membershipId), ctx.db.get("persons", personId)]);
    if (membership?.status !== "active" || membership.schoolId !== proposal.schoolId || membership.personId !== personId ||
        membership.legacyUserId !== user._id || (user.personId && user.personId !== personId) || person?.status !== "active" ||
        person.identityReconciliationState === "reconciliation_required" ||
        (user.authTokenIdentifier && person.authTokenIdentifier && user.authTokenIdentifier !== person.authTokenIdentifier)) return false;
  } else {
    // A formerly legacy requester must re-submit if moved to canonical access.
    if (personId || membershipId || user.personId) return false;
    if (user.authTokenIdentifier && await ctx.db.query("persons").withIndex("by_token_identifier", q =>
      q.eq("authTokenIdentifier", user.authTokenIdentifier)).first()) return false;
  }
  const capabilities = await getContextCapabilities(ctx, { schoolId: proposal.schoolId, userId: user._id, role: user.role,
    isPlatformAdmin: false, personId, membershipId });
  return capabilities.includes(bankPermission) && capabilities.includes(reportPermission);
}

async function approvalState(ctx: QueryCtx, proposal: Proposal) {
  const [termLabel, bank, authorized] = await Promise.all([
    period(ctx, proposal), destination(ctx, proposal, proposal.bankAccountId), requesterCanPublish(ctx, proposal),
  ]);
  if (!authorized || !termLabel || !bank || bank.fingerprint !== proposal.destinationVersion) return null;
  const matches = await Promise.all(proposal.targets.map(async target => {
    const invoice = await ctx.db.get("studentInvoices", target.invoiceId);
    return inScope(invoice, proposal) && eligibility(invoice) === "eligible" && await version(invoice) === target.version;
  }));
  return matches.every(Boolean) ? bank.account : null;
}

function publicDecision(proposal: Proposal) {
  if (!proposal.decision) return null;
  const { kind, reason, decidedAt, updatedCount } = proposal.decision;
  return { kind, reason, decidedAt, updatedCount };
}

export const listTransferInstructionProposals = query({
  args: { schoolId: v.id("schools"), recorded: v.boolean(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { schoolId, recorded, paginationOpts }) => {
    const actor = await transferActor(ctx, schoolId);
    const index = ctx.db.query("transferInstructionProposals").withIndex("by_school_and_decision", q =>
      recorded ? q.eq("schoolId", schoolId).gt("decision", undefined) : q.eq("schoolId", schoolId).eq("decision", undefined));
    const page = await index.order("desc").paginate(financePage(paginationOpts));
    return { ...page, page: page.page.map(p => ({ id: p._id, count: p.counts.eligible, destination: p.destination,
      isRequester: ownRequest(p, actor), expiresAt: p.expiresAt, requestedAt: p.requestedAt, decision: publicDecision(p) })) };
  },
});

export const previewApproveTransferInstructionProposal = query({
  args: proposalInput,
  handler: async (ctx, { schoolId, proposalId }) => {
    const actor = await transferActor(ctx, schoolId);
    const p = await ctx.db.get("transferInstructionProposals", proposalId);
    if (!p || p.schoolId !== schoolId) return null;
    const [termLabel, requester, current] = await Promise.all([
      period(ctx, p), ctx.db.get("users", p.requestedBy), !p.decision && approvalState(ctx, p),
    ]);
    return { termLabel, requestedBy: requester?.name, selection: p.selection, currency: p.currency, reason: p.reason,
      requestedAt: p.requestedAt, expiresAt: p.expiresAt, isRequester: ownRequest(p, actor), matchesReview: Boolean(current),
      reviewedVersion: p.reviewedVersion, destination: p.destination, counts: p.counts,
      targets: p.targets.map(({ invoiceId, invoiceNumber }) => ({ invoiceId, invoiceNumber })), decision: publicDecision(p) };
  },
});

export const decideTransferInstructionProposal = mutation({
  args: { ...proposalInput, reviewedVersion: v.string(), decision: transferInstructionDecision, reason: v.optional(v.string()), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await transferActor(ctx, args.schoolId);
    const p = await ctx.db.get("transferInstructionProposals", args.proposalId);
    if (!p || p.schoolId !== args.schoolId) throw new ConvexError("Request not found.");
    if (ownRequest(p, actor)) throw new ConvexError("A different authorized approver must review this request.");
    if (p.reviewedVersion !== args.reviewedVersion) throw new ConvexError(changed);
    const idempotencyKey = financeKey(args.idempotencyKey);
    const reason = args.decision === "rejected" ? financeReason(args.reason ?? "") : undefined;
    if (p.decision) {
      if (p.decision.idempotencyKey === idempotencyKey && p.decision.kind === args.decision &&
          p.decision.decidedBy === actor.userId && p.decision.reason === reason) return publicDecision(p);
      throw new ConvexError("This request has already been decided.");
    }
    const decidedAt = Date.now();
    if (decidedAt >= p.expiresAt) throw new ConvexError("This request expired. Start a fresh review.");
    if (args.decision === "approved") {
      const bank = await approvalState(ctx, p);
      if (!bank) throw new ConvexError("The invoices, bank account or requester’s access changed. Start a fresh review.");
      const paymentInstructionsSnapshot = bankTransferSnapshot(bank, decidedAt);
      // Validate every target before the first write. The snapshot, decision and audit commit together.
      for (const target of p.targets) await ctx.db.patch("studentInvoices", target.invoiceId, { paymentInstructionsSnapshot });
    }
    const decision = { kind: args.decision, reason, decidedAt, decidedBy: actor.userId, idempotencyKey,
      updatedCount: args.decision === "approved" ? p.targets.length : 0 };
    await ctx.db.patch("transferInstructionProposals", p._id, { decision });
    await financeAudit(ctx, p.schoolId, actor, `${args.decision}_invoice_transfer_instructions`, "transferInstructionProposal", p._id, idempotencyKey);
    return publicDecision({ ...p, decision });
  },
});
