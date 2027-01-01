import { ConvexError } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { makeReviewToken } from "../platform/auditMaintenance";

type BranchRequest = {
  groupId: Id<"schoolGroups">;
  idempotencyKey?: string;
  name: string;
  branchLabel?: string;
  slug: string;
  confirmation: string;
};

function assertRequestKey(key: string) {
  if (!/^[\w-]{8,100}$/.test(key)) {
    throw new ConvexError("Use a unique request key of 8–100 letters, digits, underscores or hyphens");
  }
}

export async function inspectGroupBranchRequest(
  ctx: QueryCtx,
  args: BranchRequest,
  actorPlatformAdminId: Id<"platformAdmins">,
  initialAccessIntent: readonly unknown[],
) {
  const { groupId, idempotencyKey } = args;
  if (idempotencyKey === undefined) return null;
  assertRequestKey(idempotencyKey);
  const request = await makeReviewToken([
    args.name.trim(), args.slug.trim().toLowerCase(), args.branchLabel?.trim() || null, args.confirmation,
    initialAccessIntent,
  ]);
  const existing = await ctx.db.query("groupBranchCreationRequests").withIndex("by_group_and_key", q =>
    q.eq("groupId", groupId).eq("idempotencyKey", idempotencyKey)).unique();
  if (existing && (existing.actorPlatformAdminId !== actorPlatformAdminId || existing.request !== request)) {
    throw new ConvexError("This request key has already been used for another branch creation");
  }
  return { receipt: { groupId, actorPlatformAdminId, idempotencyKey, request }, existing };
}

export async function makeBranchCredentialProof(args: BranchRequest, password: string) {
  if (args.idempotencyKey === undefined) return undefined;
  assertRequestKey(args.idempotencyKey);
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new ConvexError("Authentication secret is not configured");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  // Match a retried credential without persisting it or a reusable unkeyed password hash.
  const input = JSON.stringify(["group-branch-admin-credential-v1", args.groupId, args.idempotencyKey, password]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(input)));
  return Array.from(signature, byte => byte.toString(16).padStart(2, "0")).join("");
}

export type GroupBranchRequestReceipt = NonNullable<Awaited<ReturnType<typeof inspectGroupBranchRequest>>>["receipt"];
