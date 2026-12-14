import { ConvexError } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordAuditEventHelper } from "../academic/audit";

type Operation = Doc<"auditMaintenanceBatches">["operation"];
type ReviewedBatch = { schoolId: Id<"schools">; idempotencyKey: string; reviewToken: string };

export async function makeReviewToken(input: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function isMaintenanceReplay(ctx: MutationCtx, operation: Operation, args: ReviewedBatch) {
  if (!/^[\w-]{8,100}$/.test(args.idempotencyKey) || !/^[a-f0-9]{64}$/.test(args.reviewToken)) {
    throw new ConvexError("Use a unique operation key (8–100 letters, digits, underscores or hyphens) and the preview's review token.");
  }
  const existing = await ctx.db.query("auditMaintenanceBatches")
    .withIndex("by_school_and_operation_and_key", (q) => q.eq("schoolId", args.schoolId)
      .eq("operation", operation).eq("idempotencyKey", args.idempotencyKey))
    .unique();
  if (!existing) return false;
  if (existing.reviewToken !== args.reviewToken) throw new ConvexError("This operation key was already used for a different review.");
  return true;
}

export async function recordMaintenanceBatch(ctx: MutationCtx, operation: Operation, args: ReviewedBatch,
  module: "commercial" | "auth", safeSummary: string, beforeSummary?: string) {
  const { docId } = await recordAuditEventHelper(ctx, {
    schoolId: args.schoolId,
    actorKind: "system",
    actorEmailSnapshot: "deployment-operator@melo.internal",
    module,
    action: `${module}.${operation}`,
    targetType: "schools",
    targetId: args.schoolId,
    correlationId: args.idempotencyKey,
    outcome: "success",
    safeSummary,
    beforeSummary,
  });
  await ctx.db.insert("auditMaintenanceBatches", {
    schoolId: args.schoolId, operation, idempotencyKey: args.idempotencyKey,
    reviewToken: args.reviewToken, auditEventId: docId,
  });
}
