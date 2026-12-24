import { ConvexError, convexToJson, v, type ValidatorJSON } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { agentChangeOperation } from "../schema/v2AgentControl";
import { operationDigest, requiredText } from "./admissionsOpsSupport";
import { activeMcpCredentialActor } from "./agentControlCredentials";
import { canAccessOperation, changeSetAccess, changeSetSummary, operationAccess, visibleChangeSet, type ChangeActor, type Operation } from "./agentChangeSetAccess";
import { applyChangeReview, buildChangeReview, maxChangeOperations, validateBatch } from "./agentChangeSetReview";
import { maxDraftFeeItems } from "./agentChangeSetSetup";
import { pageCursor, pageOptions, type McpArgs, type Scope } from "./agentMcpReadSupport";

type Result = { ok: true; dataJson: string } | { ok: false; message: string; code?: "stale_preview" | "conflict" };
const ok = (data: object): Result => ({ ok: true, dataJson: JSON.stringify(data) });
const invalid = (message = "Invalid change set arguments."): Result => ({ ok: false, message });

function jsonField(field: ValidatorJSON): object {
  switch (field.type) {
    case "id": return { type: "string", minLength: 1, maxLength: 128 };
    case "string": return { type: "string", minLength: 1, maxLength: 240 };
    case "number": return { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
    case "literal": return { const: field.value };
    case "union": return { anyOf: field.value.map(jsonField) };
    case "boolean": return { type: "boolean" };
    case "array": return { type: "array", items: jsonField(field.value), minItems: 1, maxItems: maxDraftFeeItems };
    case "object": return { type: "object", additionalProperties: false,
      properties: Object.fromEntries(Object.entries(field.value).map(([name, entry]) => [name, jsonField(entry.fieldType)])),
      required: Object.entries(field.value).filter(([, entry]) => !entry.optional).map(([name]) => name) };
    default: throw new Error("Unsupported change set input field");
  }
}
const operationSchemas = agentChangeOperation.members.map(variant => ({
  type: "object", additionalProperties: false,
  properties: Object.fromEntries(Object.entries(variant.fields).map(([field, validator]) => [field, jsonField(validator.json)])),
  required: Object.entries(variant.fields).filter(([, validator]) => validator.isOptional === "required").map(([field]) => field),
}));
const operationsSchema = { type: "array", items: { oneOf: operationSchemas }, minItems: 1, maxItems: maxChangeOperations };
const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
const definitions = {
  preview_change_set: { description: "Review the effects and conflicts of up to 25 changes without making them.",
    properties: { operations: operationsSchema }, required: ["operations"] },
  submit_change_set: { description: "Submit an exact preview for review. Only eligible, reversible changes may be applied immediately.",
    properties: { operations: operationsSchema, title: text(120), idempotencyKey: text(128), previewDigest: { ...text(64), pattern: "^[a-f0-9]{64}$" } },
    required: ["operations", "title", "idempotencyKey", "previewDigest"] },
  list_change_sets: { description: "List visible change sets in the current school, newest first.",
    properties: { cursor: text(8192), limit: { type: "integer", minimum: 1, maximum: 25 } }, required: [] },
  get_change_set: { description: "Read the status and impact summary of a change set in this school.",
    properties: { changeSetId: text(128) }, required: ["changeSetId"] },
};
type ChangeTool = keyof typeof definitions;
export const changeToolNames = Object.keys(definitions) as ChangeTool[];
export function isChangeTool(name: string): name is ChangeTool { return Object.hasOwn(definitions, name); }
export function changeToolDefinition(name: ChangeTool) {
  const { description, properties, required } = definitions[name];
  return { name, description, inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations: { readOnlyHint: name !== "submit_change_set", destructiveHint: false, idempotentHint: true } };
}
export function hasChangeTools(scopes: readonly Scope[], effectiveCapabilities: readonly string[], billing: boolean) {
  return (Object.keys(operationAccess) as Operation["kind"][]).some(kind =>
    canAccessOperation({ scopes, effectiveCapabilities }, kind, billing));
}

function requireId<T extends TableNames>(ctx: QueryCtx, table: T, raw: unknown): Id<T> {
  const id = typeof raw === "string" && raw.length <= 128 ? ctx.db.normalizeId(table, raw) : null;
  if (!id) throw new ConvexError("Invalid record reference.");
  return id;
}
function operationText(value: unknown, label: string) {
  if (typeof value !== "string") throw new ConvexError(`${label} is required.`);
  return requiredText(value, label, 240);
}

function positiveInteger(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new ConvexError("Enter a positive whole number.");
  return value;
}

type FeeItem = Extract<Operation, { kind: "create_fee_plan_draft" }>["lineItems"][number];
function readFeeItem(value: unknown): FeeItem {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key =>
    !["label", "amountMinor", "category", "isOptional"].includes(key))) throw new ConvexError("Invalid fee item.");
  const item: McpArgs = { ...value };
  const { category, isOptional } = item;
  if ((category !== undefined && category !== "tuition" && category !== "boarding" && category !== "transport" &&
      category !== "exam" && category !== "activity" && category !== "other") ||
      (isOptional !== undefined && typeof isOptional !== "boolean")) throw new ConvexError("Invalid fee item.");
  return { label: operationText(item.label, "Fee item name"), amountMinor: positiveInteger(item.amountMinor), category, isOptional };
}

function readOperation(ctx: QueryCtx, value: unknown): Operation {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("kind" in value)) throw new ConvexError("Invalid change operation.");
  const row: McpArgs = { ...value };
  const { kind } = row;
  const members = agentChangeOperation.members.filter(member => member.fields.kind.value === kind);
  if (!members.some(member => Object.keys(row).every(key => Object.hasOwn(member.fields, key)))) throw new ConvexError("Invalid change operation.");
  if (kind === "propose_invoice_reduction") {
    if (typeof row.amountMinor !== "number" || !Number.isSafeInteger(row.amountMinor) || row.amountMinor <= 0 || typeof row.reason !== "string")
      throw new ConvexError("Provide a positive amount in kobo and a reason.");
    return { kind, invoiceId: requireId(ctx, "studentInvoices", row.invoiceId), amountMinor: row.amountMinor, reason: requiredText(row.reason, "Reason", 240) };
  }
  if (kind === "create_subject") return { kind, name: operationText(row.name, "Subject name"), code: operationText(row.code, "Subject code") };
  if (kind === "create_class") return { kind, name: operationText(row.name, "Class name"), level: operationText(row.level, "Class level"),
    capacity: row.capacity === undefined ? undefined : positiveInteger(row.capacity) };
  if (kind === "create_fee_plan_draft") {
    if (!Array.isArray(row.lineItems) || !row.lineItems.length || row.lineItems.length > maxDraftFeeItems) throw new ConvexError("Invalid fee items.");
    return { kind, name: operationText(row.name, "Fee plan name"), currency: operationText(row.currency, "Currency"), lineItems: row.lineItems.map(readFeeItem) };
  }
  const classId = requireId(ctx, "classes", row.classId);
  if (kind === "create_student_record") return { kind, classId, name: operationText(row.name, "Student name"),
    admissionNumber: operationText(row.admissionNumber, "Admission number"),
    familyId: row.familyId === undefined ? undefined : requireId(ctx, "families", row.familyId) };
  if (kind === "assign_class_form_teacher") return { kind, classId, teacherId: requireId(ctx, "users", row.teacherId) };
  const subjectId = requireId(ctx, "subjects", row.subjectId);
  if (kind === "assign_subject_teacher" || kind === "upsert_staff_subject_assignment")
    return { kind, classId, subjectId, teacherId: requireId(ctx, "users", row.teacherId) };
  if (kind === "reactivate_class_subject" || kind === "create_class_subject_offering") return { kind, classId, subjectId };
  if (kind === "deactivate_class_subject") {
    const { scoreHandling } = row;
    if (scoreHandling === "move_scores") return { kind, classId, subjectId, scoreHandling, targetSubjectId: requireId(ctx, "subjects", row.targetSubjectId) };
    if (row.targetSubjectId === undefined && (scoreHandling === undefined || scoreHandling === "skip" || scoreHandling === "keep_scores"))
      return { kind, classId, subjectId, scoreHandling };
  }
  throw new ConvexError("Invalid score handling or change operation.");
}

async function callActor(ctx: QueryCtx, credentialId: Id<"agentMcpCredentials">, now: number) {
  const credential = await ctx.db.get(credentialId);
  const current = credential ? await activeMcpCredentialActor(ctx, credential, now) : null;
  if (!credential || !current) return null;
  return { credential, actor: { ...current, scopes: credential.scopes } satisfies ChangeActor };
}

const input = { credentialId: v.id("agentMcpCredentials"), operations: v.array(agentChangeOperation) };
export const previewChangeSet = internalQuery({
  args: { ...input, now: v.number() },
  handler: async (ctx, { credentialId, operations, now }): Promise<Result> => {
    const caller = await callActor(ctx, credentialId, now);
    if (!caller || !(await changeSetAccess(ctx, caller.actor))(operations)) return invalid("Change set operations are unavailable with this credential.");
    validateBatch(operations);
    const { summary, perOperation, blockingConflicts } = await buildChangeReview(ctx, caller.actor.schoolId, credentialId, operations, now);
    const eligibleForAutoApply = caller.credential.executionMode === "auto_apply_reversible" && summary.reversible && !summary.alwaysRequiresApproval &&
      (!!caller.actor.userId || !operations.some(op => op.kind === "assign_class_form_teacher"));
    return ok({ ...summary, perOperation, blockingConflicts, eligibleForAutoApply, previewedAt: now });
  },
});

export const submitChangeSet = internalMutation({
  args: { ...input, title: v.string(), idempotencyKey: v.string(), previewDigest: v.string() },
  handler: async (ctx, { credentialId, operations, title, idempotencyKey, previewDigest }): Promise<Result> => {
    const now = Date.now();
    const caller = await callActor(ctx, credentialId, now);
    if (!caller || !(await changeSetAccess(ctx, caller.actor))(operations)) return invalid("Change set operations are unavailable with this credential.");
    const { actor, credential } = caller;
    const domain = validateBatch(operations);
    const prior = await ctx.db.query("agentChangeSets").withIndex("by_school_and_idempotency_key", q =>
      q.eq("schoolId", actor.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (prior) {
      if (prior.credentialId !== credentialId || prior.title !== title || prior.previewSummary.previewDigest !== previewDigest ||
          JSON.stringify(convexToJson(prior.operations)) !== JSON.stringify(convexToJson(operations)))
        return invalid("This request key has already been used for different details.");
      return ok({ ...changeSetSummary(prior, actor), replayed: true });
    }
    const review = await buildChangeReview(ctx, actor.schoolId, credentialId, operations, now);
    if (review.blockingConflicts.length) return { ok: false, message: "Resolve the conflicts before submitting this change set.", code: "conflict" };
    if (review.summary.previewDigest !== previewDigest) return { ok: false, message: "Records changed. Preview the change set again.", code: "stale_preview" };
    const appliedAutomatically = credential.executionMode === "auto_apply_reversible" && review.summary.reversible && !review.summary.alwaysRequiresApproval &&
      (!!actor.userId || !operations.some(op => op.kind === "assign_class_form_teacher"));
    const row = { schoolId: actor.schoolId, branchId: credential.branchId, credentialId, credentialLabel: credential.label,
      requestedByMembershipId: actor.membershipId, requestedByPersonId: actor.personId,
      code: `CS-${(await operationDigest(`${actor.schoolId}:${idempotencyKey}`)).slice(0, 12).toUpperCase()}`,
      title, domain, operations, previewSummary: { ...review.summary, previewedAt: now },
      status: appliedAutomatically ? "applied" as const : "pending_approval" as const, appliedAutomatically, idempotencyKey,
      appliedAt: appliedAutomatically ? now : undefined };
    const rollbackSnapshot = appliedAutomatically ? await applyChangeReview(ctx, row, review, actor, now) : undefined;
    const changeSetId = await ctx.db.insert("agentChangeSets", { ...row, rollbackSnapshot });
    return ok({ ...changeSetSummary({ ...row, _id: changeSetId, _creationTime: now }, actor), replayed: false });
  },
});

export const readChangeSets = internalQuery({
  args: { credentialId: v.id("agentMcpCredentials"), now: v.number(), changeSetId: v.optional(v.id("agentChangeSets")),
    limit: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, { credentialId, now, changeSetId, limit, cursor }): Promise<Result> => {
    const caller = await callActor(ctx, credentialId, now);
    if (!caller) return invalid("Change sets are unavailable with this credential.");
    const { actor } = caller;
    const allowed = await changeSetAccess(ctx, actor);
    const visible = (row: Doc<"agentChangeSets">) => visibleChangeSet(row, actor) && allowed(row.operations);
    if (changeSetId) {
      const row = await ctx.db.get(changeSetId);
      return row && visible(row) ? ok(changeSetSummary(row, actor)) : invalid("Change set not found in this school.");
    }
    const page = await ctx.db.query("agentChangeSets").withIndex("by_school", q => q.eq("schoolId", actor.schoolId))
      .order("desc").paginate(pageOptions({ cursor, limit }, 15));
    return ok({ changeSets: page.page.filter(visible).map(row => changeSetSummary(row, actor)), nextCursor: pageCursor(page) });
  },
});

export async function executeChangeTool(ctx: MutationCtx, credentialId: Id<"agentMcpCredentials">, name: ChangeTool,
  args: McpArgs, now: number): Promise<Result> {
  const { required, properties } = definitions[name];
  if (required.some(key => !Object.hasOwn(args, key)) || Object.keys(args).some(key => !Object.hasOwn(properties, key))) return invalid();
  try {
    if (name === "get_change_set") return await ctx.runQuery(internal.functions.agentMcpChangeSets.readChangeSets,
      { credentialId, now, changeSetId: requireId(ctx, "agentChangeSets", args.changeSetId) });
    if (name === "list_change_sets") {
      const { limit, cursor } = args;
      if ((limit !== undefined && (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 25)) ||
          (cursor !== undefined && (typeof cursor !== "string" || !cursor.length || cursor.length > 8192))) return invalid();
      return await ctx.runQuery(internal.functions.agentMcpChangeSets.readChangeSets, { credentialId, now, limit, cursor });
    }
    if (!Array.isArray(args.operations) || !args.operations.length || args.operations.length > maxChangeOperations) return invalid();
    const operations = args.operations.map((value: unknown) => readOperation(ctx, value));
    validateBatch(operations);
    if (name === "preview_change_set") return await ctx.runQuery(internal.functions.agentMcpChangeSets.previewChangeSet, { credentialId, operations, now });
    const { title, idempotencyKey, previewDigest } = args;
    if (typeof title !== "string" || typeof idempotencyKey !== "string" || typeof previewDigest !== "string" || !/^[a-f0-9]{64}$/.test(previewDigest)) return invalid();
    return await ctx.runMutation(internal.functions.agentMcpChangeSets.submitChangeSet, { credentialId, operations, previewDigest,
      title: requiredText(title, "Title", 120), idempotencyKey: requiredText(idempotencyKey, "Request key", 128) });
  } catch (error) {
    if (error instanceof ConvexError || (error instanceof Error && error.message.includes("InvalidCursor"))) return invalid();
    throw error;
  }
}
