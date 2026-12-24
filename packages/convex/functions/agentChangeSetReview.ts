import { ConvexError, convexToJson } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { operationDigest } from "./admissionsOpsSupport";
import { academicChangeReader, previousTeachersAvailable, type ChangePlan, type UndoStep } from "./agentChangeSetAcademics";
import { operationAccess, type ChangeActor, type ChangeSet, type Operation } from "./agentChangeSetAccess";
import { isSetupOperation, setupChangeReader } from "./agentChangeSetSetup";
import { createdState, isCreatedStep, setupUndoReader } from "./agentChangeSetSetupUndo";
import { quoteInvoiceReduction } from "./invoiceReductionQuote";

export const maxChangeOperations = 25;
type FinanceOp = Extract<Operation, { kind: "propose_invoice_reduction" }>;
export const financeInput = (op: FinanceOp) => ({ invoiceId: op.invoiceId, kind: "discount" as const,
  calculation: { mode: "fixed" as const, amountMinor: op.amountMinor } });

export function validateBatch(operations: Operation[]) {
  if (!operations.length || operations.length > maxChangeOperations) throw new ConvexError("Choose between 1 and 25 changes.");
  if (operations.length > 1 && operations.some(op => op.kind === "propose_invoice_reduction"))
    throw new ConvexError("Submit one invoice reduction per change set, on its own. Finance reviews each invoice separately.");
  const targets = new Set<string>();
  for (const op of operations) {
    if (op.kind === "propose_invoice_reduction" || isSetupOperation(op)) continue;
    const keys = ["subjectId" in op ? `${op.classId}:${op.subjectId}` : op.classId];
    if (op.kind === "deactivate_class_subject" && op.scoreHandling === "move_scores") keys.push(`${op.classId}:${op.targetSubjectId}`);
    for (const key of keys) {
      if (targets.has(key)) throw new ConvexError("A class or subject offering has overlapping changes. Review it in a separate change set.");
      targets.add(key);
    }
  }
  if (operations.some(op => op.kind === "create_class_subject_offering" && targets.has(`${op.classId}:${op.subjectId}`)))
    throw new ConvexError("Create the class subject offering before making other changes to it.");
  const domains = new Set<ChangeSet["domain"]>(operations.map(op => operationAccess[op.kind].domain));
  return domains.size === 1 ? operationAccess[operations[0].kind].domain : "operations" as const;
}

export async function buildChangeReview(ctx: QueryCtx, schoolId: Id<"schools">, credentialId: Id<"agentMcpCredentials">,
  operations: Operation[], now: number) {
  const readAcademic = academicChangeReader(ctx, schoolId, now);
  const readSetup = setupChangeReader(ctx, schoolId, operations);
  const plans: ChangePlan[] = [];
  let financeVersion: string | undefined;
  for (const op of operations) {
    if (isSetupOperation(op)) {
      plans.push(await readSetup(op));
      continue;
    }
    if (op.kind !== "propose_invoice_reduction") {
      plans.push(await readAcademic(op));
      continue;
    }
    try {
      const quote = await quoteInvoiceReduction(ctx, schoolId, financeInput(op));
      financeVersion = quote.snapshot.reviewedVersion;
      plans.push({ evidence: financeVersion, conflict: quote.row.conflict ? "The requested reduction is not available for this invoice." : undefined });
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      plans.push({ evidence: null, conflict: "The invoice or reduction amount is not available in this school." });
    }
  }
  const previewDigest = await operationDigest(JSON.stringify([schoolId, credentialId, convexToJson(operations), plans.map(plan => plan.evidence)]));
  const perOperation = plans.map((plan, operationIndex) => ({ operationIndex, kind: operations[operationIndex].kind,
    disposition: plan.conflict ? "blocked" as const : plan.skipped ? "skipped" as const : "ready" as const,
    message: plan.conflict ?? (plan.skipped ? "This change will be skipped." : null) }));
  const blockingConflicts = perOperation.filter(row => row.disposition === "blocked");
  const scoreImpactWarnings = plans.flatMap((plan, operationIndex) => plan.scoreWarning &&
    (plan.scoreWarning.affectedStudentCount || !plan.scoreWarning.complete) ? [{ operationIndex, ...plan.scoreWarning }] : []);
  const financial = operations.some(op => op.kind === "propose_invoice_reduction");
  const alwaysRequiresApproval = financial || operations.some(op => op.kind === "create_fee_plan_draft" || op.kind === "create_student_record" ||
    (op.kind === "deactivate_class_subject" && op.scoreHandling === "move_scores"));
  const affectedOperationCount = perOperation.filter(row => row.disposition === "ready").length;
  const reversible = !financial && !blockingConflicts.length && affectedOperationCount > 0;
  const summary = { operationCount: operations.length, affectedOperationCount,
    skippedOperationCount: perOperation.filter(row => row.disposition === "skipped").length,
    scoreImpactWarnings, alwaysRequiresApproval, reversible, previewDigest };
  return { summary, perOperation, blockingConflicts, plans, financeVersion };
}

type Review = Awaited<ReturnType<typeof buildChangeReview>>;
type ReviewTarget = Pick<ChangeSet, "schoolId" | "credentialId" | "operations">;

async function appliedDigest(ctx: QueryCtx, row: ReviewTarget, steps: UndoStep[], now: number) {
  // Existing changes keep their original after-digest. Creates compare the exact
  // inserted rows instead of re-running duplication and capacity checks for a new enrollment.
  const existing = row.operations.filter(op => !isSetupOperation(op));
  const review = existing.length ? await buildChangeReview(ctx, row.schoolId, row.credentialId, existing, now) : null;
  if (review?.plans.some(plan => plan.incomplete && !plan.skipped)) return null;
  const previous = review?.summary.previewDigest ?? null;
  const created = steps.filter(isCreatedStep);
  if (!created.length) return previous;
  const state = await Promise.all(created.map(step => createdState(ctx, step)));
  return operationDigest(JSON.stringify([previous, convexToJson(state)]));
}

export async function applyChangeReview(ctx: MutationCtx, row: ReviewTarget, review: Review, actor: ChangeActor, now: number) {
  const steps: UndoStep[] = [];
  for (const plan of review.plans) {
    if (plan.apply) steps.push(...await plan.apply(ctx, actor.userId, now, actor.personId));
  }
  const afterDigest = await appliedDigest(ctx, row, steps, now);
  if (!afterDigest) throw new ConvexError("The updated records could not be verified for Undo.");
  return { afterDigest, steps };
}

export async function undoBlockedReason(ctx: QueryCtx, row: ChangeSet, now: number) {
  if (row.status !== "applied") return "Only applied change sets can be undone.";
  if (!row.rollbackSnapshot?.steps.length) return row.linkedApprovalRequestId
    ? "Finance reviews and reverses reductions through its own approval process." : "This change set has no changes to undo.";
  const { steps, afterDigest } = row.rollbackSnapshot;
  const readUndo = setupUndoReader(ctx, row.schoolId);
  for (const step of steps.filter(isCreatedStep)) {
    const reason = await readUndo(step);
    if (reason) return reason;
  }
  if (await appliedDigest(ctx, row, steps, now) !== afterDigest)
    return "Records changed after this change set was applied. Undo would overwrite newer work.";
  if (!await previousTeachersAvailable(ctx, row.schoolId, steps)) return "A previous teacher is no longer available in this school.";
  return null;
}
