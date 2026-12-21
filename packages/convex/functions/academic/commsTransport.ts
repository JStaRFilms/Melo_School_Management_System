import { reportConvexError } from "@school/observability/convex";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import type { ClaimedCommsBatch, CommsBatchOutcome } from "./commsDispatch";
import { renderCommsTemplate } from "./commsTemplates";
import { billingEmailsPaused, billingNoticeTemplateReleased, isBillingNotice } from "../billingNoticeEligibility";
import { formatEmailFrom, formatEmailReplyTo, resolveConfiguredEmailSender } from "./emailSender";

async function sendResendBatch(batch: ClaimedCommsBatch): Promise<CommsBatchOutcome> {
  const { apiKey, address, portalBaseUrl } = resolveConfiguredEmailSender();
  if (!apiKey || !address || !portalBaseUrl) return { kind: "failed", code: "email_not_configured" };
  const { campaign } = batch;
  const isBilling = isBillingNotice(campaign.triggerKind) || isBillingNotice(campaign.templateKey);
  const reviewed = isBilling ? campaign.billingNoticeSnapshot?.message : undefined;
  if (isBilling && (billingEmailsPaused() || !billingNoticeTemplateReleased(campaign.triggerKind) || !reviewed || campaign.triggerKind !== campaign.templateKey ||
    reviewed.fromAddress !== address || reviewed.portalOrigin !== portalBaseUrl || reviewed.subject !== campaign.subject ||
    reviewed.fromDisplayName !== campaign.fromDisplayName || reviewed.replyToEmail !== campaign.replyToEmail)) {
    return { kind: "failed", code: "invalid_template" };
  }
  let content: ReturnType<typeof renderCommsTemplate>;
  try {
    content = reviewed ? { text: reviewed.text, html: reviewed.html } : renderCommsTemplate(campaign, portalBaseUrl);
  } catch {
    return { kind: "failed", code: "invalid_template" };
  }
  const from = formatEmailFrom(address, campaign.fromDisplayName);
  const replyTo = formatEmailReplyTo(campaign.replyToEmail);
  try {
    const response = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": batch.batchKey, "x-batch-validation": "strict" },
      body: JSON.stringify(batch.deliveries.map(({ recipientEmail }) => ({
        from, to: [recipientEmail], reply_to: replyTo, subject: campaign.subject, ...content,
      }))),
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const name = body && typeof body === "object" && "name" in body ? body.name : undefined;
      if (name === "daily_quota_exceeded" || name === "monthly_quota_exceeded") {
        return { kind: "paused", code: "resend_daily_quota", rateLimited: response.status === 429 };
      }
      if (response.status === 429) return { kind: "paused", code: "resend_rate_limited", rateLimited: true };
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 409) {
        return { kind: "failed", code: "resend_rejected" };
      }
    } else if (body && typeof body === "object" && "data" in body && Array.isArray(body.data)) {
      const providerMessageIds: string[] = [];
      const items: unknown[] = body.data;
      for (const item of items) {
        if (!item || typeof item !== "object" || !("id" in item) || typeof item.id !== "string" ||
            !/^[a-zA-Z0-9_-]{1,200}$/.test(item.id)) return { kind: "failed", code: "provider_unconfirmed" };
        providerMessageIds.push(item.id);
      }
      if (providerMessageIds.length === batch.deliveries.length && new Set(providerMessageIds).size === providerMessageIds.length) {
        return { kind: "sent", providerMessageIds };
      }
    }
  } catch {
    // Do not store or report raw provider responses. They can contain addresses or credentials.
  }
  return { kind: "failed", code: "provider_unconfirmed" };
}

export async function dispatchCommsCampaign(ctx: ActionCtx, campaignId: Id<"commsCampaigns">) {
  const batch: ClaimedCommsBatch | null = await ctx.runMutation(internal.functions.academic.commsDispatch.claimCommsBatch, { campaignId });
  if (!batch) return;
  const outcome = await sendResendBatch(batch);
  await ctx.runMutation(internal.functions.academic.commsDispatch.recordCommsBatch, { campaignId, batchKey: batch.batchKey, outcome });
  if (outcome.kind === "failed") {
    const safeMessage = "Email batch failed or could not be confirmed";
    await reportConvexError(new Error(safeMessage), {
      surface: "comms", provider: "resend", functionName: "processCommsCampaignBatch", operation: "send_batch",
      handled: true, operational: true, errorCode: outcome.code, safeMessage,
    });
  }
}
