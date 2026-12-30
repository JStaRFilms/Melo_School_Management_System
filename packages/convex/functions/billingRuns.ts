import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { billingRunConflict, billingRunInput, billingRunRow, billingRunStop } from "../schema/v2Finance";
import { studentMembershipReadBudget } from "./academic/studentClassMembership";
import { financeActor, financePage } from "./billingFinanceAccess";
import { financeAudit, financeKey, financeOperationByKey, ledgerByKey, postLedgerEntry } from "./billingLedger";
import { BILLING_RUN_HISTORY_ROWS, BILLING_RUN_STEP, billingRunClasses, billingRunDestination, billingRunEnrollment,
  billingRunPeriod, billingRunVersion, buildBillingRunReview, maskedBillingRunDestination, normalizeBillingRun, type RunActor,
} from "./billingRunReview";
import { generateBillingInvoiceNumber, minorToNaira } from "./billingShared";

const scope = { schoolId: v.id("schools") };
const runTarget = { ...scope, runId: v.id("billingRuns") };
const reviewTarget = { reviewedVersion: v.string() };
const bankDisplay = v.union(v.null(), v.object({
  bankName: v.string(), accountName: v.string(), maskedAccountNumber: v.string(),
}));
const counts = { count: v.number(), pending: v.number(), issued: v.number(), blocked: v.number(), totalMinor: v.number() };
const summary = v.object({
  runId: v.id("billingRuns"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  name: v.string(), idempotencyKey: v.string(), savedAt: v.number(), confirmedAt: v.optional(v.number()), nextStep: v.number(),
  state: v.union(v.literal("review"), v.literal("ready"), v.literal("finished"), v.literal("stopped")),
  stopReason: v.optional(billingRunStop), amountMinor: v.number(), ...counts,
});
const classFields = { classId: v.id("classes"), name: v.string() };
const progress = summary.extend({
  reviewedVersion: v.string(), dueDate: v.number(), lineItems: billingRunInput.fields.lineItems, bankTransferAccount: bankDisplay,
  classes: v.array(v.object({ ...classFields, ...counts, rows: v.array(billingRunRow.omit("enrollmentVersion")) })),
});
const previewResult = v.object({
  ...reviewTarget, name: v.string(), amountMinor: v.number(), dueDate: v.number(), lineItems: billingRunInput.fields.lineItems,
  count: v.number(), conflictCount: v.number(), totalMinor: v.number(), bankTransferAccount: bankDisplay,
  classes: v.array(v.object({ ...classFields, count: v.number(), conflictCount: v.number(), totalMinor: v.number(),
    rows: v.array(v.object({ studentId: v.id("students"), name: v.union(v.string(), v.null()), conflict: v.union(v.null(), billingRunConflict) })),
  })),
});

type Run = Doc<"billingRuns">;
const runActor = (ctx: QueryCtx, schoolId: Run["schoolId"]) => financeActor(ctx, schoolId, "finance.invoices.issue");
const sameActor = (a: RunActor, b: RunActor) => a.userId === b.userId && a.membershipId === b.membershipId && a.personId === b.personId;

async function getRun(ctx: QueryCtx, { schoolId, runId }: { schoolId: Run["schoolId"]; runId: Run["_id"] }, actor: RunActor) {
  const run = await ctx.db.get("billingRuns", runId);
  if (!run || run.schoolId !== schoolId || !sameActor(run.actor, actor)) throw new ConvexError("Bill run not found.");
  return run;
}

function tally(rows: Run["classes"][number]["rows"], amountMinor: number) {
  const issued = rows.filter(row => row.outcome.status === "issued").length;
  const blocked = rows.filter(row => row.outcome.status === "blocked").length;
  return { count: rows.length, issued, blocked, pending: rows.length - issued - blocked, totalMinor: rows.length * amountMinor };
}

function summarize(run: Run) {
  const { _id: runId, sessionId, termId, name, idempotencyKey, savedAt, confirmedAt, nextStep, stopReason, amountMinor } = run;
  const totals = tally(run.classes.flatMap(group => group.rows), amountMinor);
  const state = stopReason ? "stopped" : confirmedAt === undefined ? "review" : totals.pending > 0 ? "ready" : "finished";
  return { runId, sessionId, termId, name, idempotencyKey, savedAt, confirmedAt, nextStep, state, stopReason, amountMinor, ...totals } as const;
}

function project(run: Run) {
  return { ...summarize(run), reviewedVersion: run.reviewedVersion, dueDate: run.dueDate, lineItems: run.lineItems,
    bankTransferAccount: maskedBillingRunDestination(run.destination),
    classes: run.classes.map(({ classId, name, rows }) => ({ classId, name, ...tally(rows, run.amountMinor),
      rows: rows.map(({ studentId, name, outcome }) => ({ studentId, name, outcome })),
    })),
  };
}

export const previewBillingRun = query({
  args: billingRunInput.fields,
  returns: previewResult,
  handler: async (ctx, input) => {
    const actor = await runActor(ctx, input.schoolId);
    const { bill, amountMinor } = normalizeBillingRun(input);
    const review = await buildBillingRunReview(ctx, bill, amountMinor, actor);
    const classes = review.groups.map(({ classId, name, rows }) => {
      const conflicts = rows.filter(row => row.outcome.status === "blocked").length;
      return { classId, name, count: rows.length, conflictCount: conflicts, totalMinor: (rows.length - conflicts) * amountMinor,
        rows: rows.map(({ studentId, name, outcome }) => ({ studentId, name, conflict: outcome.status === "blocked" ? outcome.reason : null })) };
    });
    return { reviewedVersion: review.reviewedVersion, name: bill.name, dueDate: bill.dueDate, lineItems: bill.lineItems, amountMinor,
      count: classes.reduce((count, group) => count + group.count, 0), conflictCount: review.conflictCount,
      totalMinor: classes.reduce((total, group) => total + group.totalMinor, 0),
      classes, bankTransferAccount: maskedBillingRunDestination(review.destination) };
  },
});

const staleReview = () => new ConvexError({ code: "REVIEW_CHANGED", message: "The bill details changed. Review them again before issuing." });

export const saveBillingRunReview = mutation({
  args: { ...billingRunInput.fields, ...reviewTarget, idempotencyKey: v.string() },
  returns: progress,
  handler: async (ctx, { idempotencyKey: key, reviewedVersion, ...input }) => {
    const actor = await runActor(ctx, input.schoolId);
    const idempotencyKey = financeKey(key);
    const { bill, amountMinor } = normalizeBillingRun(input);
    const existing = await ctx.db.query("billingRuns").withIndex("by_school_and_key", q =>
      q.eq("schoolId", bill.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (existing) {
      if (!sameActor(existing.actor, actor) || existing.reviewedVersion !== reviewedVersion ||
          existing.requestVersion !== await billingRunVersion(bill)) throw new ConvexError("This request reference has already been used.");
      return project(existing);
    }
    const review = await buildBillingRunReview(ctx, bill, amountMinor, actor);
    if (review.reviewedVersion !== reviewedVersion || review.conflictCount) throw staleReview();
    const { classes: _selection, ...details } = bill;
    const { groups: classes, requestVersion, periodVersion, destinationVersion, destination } = review;
    const savedAt = Date.now();
    const runId = await ctx.db.insert("billingRuns", { ...details, classes, requestVersion, periodVersion, destinationVersion,
      destination: destination && { ...destination, snapshottedAt: savedAt }, amountMinor,
      actor: { userId: actor.userId, personId: actor.personId, membershipId: actor.membershipId },
      reviewedVersion, idempotencyKey, savedAt, nextStep: 0 });
    await financeAudit(ctx, bill.schoolId, actor, "billing_run_review_saved", "billingRun", runId, runId);
    return project(await getRun(ctx, { schoolId: bill.schoolId, runId }, actor));
  },
});

export const getBillingRun = query({
  args: runTarget,
  returns: progress,
  handler: async (ctx, args) => project(await getRun(ctx, args, await runActor(ctx, args.schoolId))),
});

export const listBillingRuns = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  returns: v.object({ page: v.array(summary), isDone: v.boolean(), continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    pageStatus: v.optional(v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null())),
  }),
  handler: async (ctx, { schoolId, paginationOpts }) => {
    const actor = await runActor(ctx, schoolId);
    const opts = financePage(paginationOpts);
    const result = await ctx.db.query("billingRuns").withIndex("by_school_and_actor", q =>
      q.eq("schoolId", schoolId).eq("actor.userId", actor.userId).eq("actor.membershipId", actor.membershipId)
        .eq("actor.personId", actor.personId)).order("desc").paginate({
      ...opts, numItems: Math.min(opts.numItems, 10), maximumRowsRead: Math.min(opts.maximumRowsRead, 10),
    });
    return { ...result, page: result.page.map(summarize) };
  },
});

export const confirmBillingRun = mutation({
  args: { ...runTarget, ...reviewTarget },
  returns: progress,
  handler: async (ctx, args) => {
    const actor = await runActor(ctx, args.schoolId);
    const run = await getRun(ctx, args, actor);
    if (run.reviewedVersion !== args.reviewedVersion) throw staleReview();
    if (run.confirmedAt !== undefined) return project(run);
    const { schoolId, sessionId, termId, name, dueDate, bankAccountId, lineItems } = run;
    const classes = run.classes.map(({ classId, rows }) => ({ classId, studentIds: rows.map(row => row.studentId) }));
    const { bill } = normalizeBillingRun({ schoolId, sessionId, termId, name, dueDate, bankAccountId, lineItems, classes });
    const review = await buildBillingRunReview(ctx, bill, run.amountMinor, actor)
      .catch(error => { if (error instanceof ConvexError) throw staleReview(); throw error; });
    if (review.reviewedVersion !== run.reviewedVersion || review.conflictCount) throw staleReview();
    const confirmedAt = Date.now();
    await ctx.db.patch("billingRuns", run._id, { confirmedAt });
    await financeAudit(ctx, schoolId, actor, "billing_run_confirmed", "billingRun", run._id, run._id);
    return project({ ...run, confirmedAt });
  },
});

export const advanceBillingRun = mutation({
  args: { ...runTarget, expectedStep: v.number() },
  returns: progress,
  handler: async (ctx, args) => {
    const actor = await runActor(ctx, args.schoolId);
    const run = await getRun(ctx, args, actor);
    const { schoolId, sessionId, termId } = run;
    if (!Number.isSafeInteger(args.expectedStep) || args.expectedStep < 0 || args.expectedStep > run.nextStep) {
      throw new ConvexError("Reload the bill run before continuing.");
    }
    if (run.confirmedAt === undefined) throw new ConvexError("Confirm the review before issuing bills.");
    if (args.expectedStep < run.nextStep || run.stopReason || summarize(run).pending === 0) return project(run);

    const [period, destination] = await Promise.all([
      billingRunPeriod(ctx, run), billingRunDestination(ctx, run).catch(error => {
        if (error instanceof ConvexError) return null;
        throw error;
      }),
    ]);
    if (!period || period.version !== run.periodVersion || destination?.version !== run.destinationVersion) {
      const stopReason = !period || period.version !== run.periodVersion ? "period_changed" : "destination_changed";
      for (const { rows } of run.classes) {
        for (const row of rows) {
          if (row.outcome.status === "pending") row.outcome = { status: "blocked", reason: stopReason };
        }
      }
      await ctx.db.patch("billingRuns", run._id, { stopReason, classes: run.classes });
      await financeAudit(ctx, schoolId, actor, `billing_run_stopped_${stopReason}`, "billingRun", run._id, run._id);
      return project({ ...run, stopReason });
    }

    const [classes, school, settings] = await Promise.all([
      billingRunClasses(ctx, schoolId, run.classes.map(group => group.classId)), ctx.db.get("schools", schoolId),
      ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique(),
    ]);
    if (!school) throw new ConvexError("School not found.");
    const read = studentMembershipReadBudget(BILLING_RUN_HISTORY_ROWS);
    const now = Date.now();
    const lineItems = run.lineItems.map(({ label, category, amountMinor }, order) => ({
      id: `item-${order + 1}`, label, category, amount: minorToNaira(amountMinor), order,
    }));
    let remaining = BILLING_RUN_STEP;
    for (const [index, group] of run.classes.entries()) {
      for (const row of group.rows) {
        if (row.outcome.status !== "pending") continue;
        if (!classes[index]) {
          row.outcome = { status: "blocked", reason: "class_unavailable" };
          continue;
        }
        if (remaining === 0) continue;
        remaining--;
        const { enrollmentVersion } = await billingRunEnrollment(ctx, run, period, group.classId, row.studentId, read);
        if (!enrollmentVersion || enrollmentVersion !== row.enrollmentVersion) {
          row.outcome = { status: "blocked", reason: "enrollment_changed" };
          continue;
        }
        const idempotencyKey = `billing-run:${run._id}:${row.studentId}`;
        // A charge and its row outcome commit together. Never make a new invoice for an existing key.
        const [existingLedger, existingOperation] = await Promise.all([
          ledgerByKey(ctx, schoolId, idempotencyKey),
          financeOperationByKey(ctx, schoolId, idempotencyKey),
        ]);
        if (existingLedger || existingOperation) {
          throw new ConvexError("An existing charge needs review before this bill run can continue.");
        }
        const invoiceDoc = {
          schoolId, sessionId, termId, studentId: row.studentId, classId: group.classId,
          origin: "adhoc" as const, ledgerVersion: 0, invoiceNumber: "", feePlanNameSnapshot: run.name, currency: "NGN",
          lineItems, installmentSchedule: [], subtotal: 0, waiverAmount: 0, discountAmount: 0, totalAmount: 0,
          amountPaid: 0, balanceDue: 0, status: "issued" as const, dueDate: run.dueDate,
          issuedAt: now, issuedBy: actor.userId, createdAt: now, updatedAt: now,
          paymentInstructionsSnapshot: run.destination ?? undefined,
        };
        const invoiceId = await ctx.db.insert("studentInvoices", invoiceDoc);
        const invoice: Doc<"studentInvoices"> = { ...invoiceDoc, _id: invoiceId, _creationTime: now };
        await postLedgerEntry(ctx, { kind: "charge", schoolId, invoice, idempotencyKey,
          request: run.reviewedVersion, actor, amountMinor: run.amountMinor, reason: run.name });
        await ctx.db.patch("studentInvoices", invoiceId, {
          invoiceNumber: generateBillingInvoiceNumber({ prefix: settings?.invoicePrefix ?? school.slug.toUpperCase(), invoiceId }),
        });
        row.outcome = { status: "issued", invoiceId };
      }
    }
    const nextStep = run.nextStep + 1;
    await ctx.db.patch("billingRuns", run._id, { classes: run.classes, nextStep });
    await financeAudit(ctx, schoolId, actor, "billing_run_advanced", "billingRun", run._id, `${run._id}:${args.expectedStep}`);
    return project({ ...run, nextStep });
  },
});
