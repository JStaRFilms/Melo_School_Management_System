import { RateLimiter } from "@convex-dev/rate-limiter";
import { reportConvexError } from "@school/observability/convex";
import { ConvexError, v } from "convex/values";
import { components, internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalAction, internalMutation, mutation, query, type QueryCtx } from "../../_generated/server";
import { normalizeEmailCase } from "../foundation/normalize";
import { requireSchoolModule } from "../foundation/moduleAccess";
import { recordAuditEventHelper } from "./audit";
import { getAuthenticatedSchoolMembership, resolveActiveMembership } from "./auth";
import { formatEmailReplyTo, normalizeDeliverableEmail, portalBaseUrl, resolveConfiguredEmailSender } from "./emailSender";
import { generateInviteToken, hasActiveLinkedStudent, isUnboundPlaceholderAuthId, revokePendingInvitationsForTargetUser, sha256Hex } from "./invitations";
import { requireCapability } from "./rbac";
import { getReadableUserName } from "./studentNameCompat";

const HOUR = 60 * 60_000;
const LINK_TTL_HOURS = 72;
const RESEND_COOLDOWN = 24 * HOUR;
const LEASE = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const MAX_LINKS = 1500;
const MAX_BATCH = 100;
// Bump when the email copy changes so an older review cannot queue new wording.
const TEMPLATE_VERSION = "parent-onboarding-v1";

const limiter = new RateLimiter(components.rateLimiter, {
  parentOnboardingBatch: { kind: "token bucket", rate: 5, period: HOUR, capacity: 5 },
});

const exclusions = ["no_deliverable_email", "no_active_student", "portal_active", "account_change_in_progress", "recently_invited"] as const;
type Exclusion = typeof exclusions[number];

function parentPortalOrigin() {
  return portalBaseUrl(process.env.PORTAL_APP_URL?.trim() || process.env.PORTAL_BASE_URL?.trim());
}

function senderReadiness() {
  const { apiKey, from } = resolveConfiguredEmailSender();
  const portalOrigin = parentPortalOrigin();
  // Booleans only: secret values and sender addresses never leave the server.
  const readiness = { apiKeyConfigured: Boolean(apiKey), senderConfigured: Boolean(from), portalUrlConfigured: Boolean(portalOrigin) };
  return { ...readiness, emailConfigured: readiness.apiKeyConfigured && readiness.senderConfigured && readiness.portalUrlConfigured, portalOrigin };
}

async function onboardingActor(ctx: QueryCtx, schoolId: Id<"schools">) {
  const actor = await getAuthenticatedSchoolMembership(ctx, { schoolId, capability: "enrollment.intakes.manage" });
  await requireCapability(ctx, schoolId, "enrollment.intakes.manage");
  await requireCapability(ctx, schoolId, "comms.parents.send");
  await requireSchoolModule(ctx, schoolId, "familyPortal");
  const school = await ctx.db.get("schools", schoolId);
  if (school?.status !== "active") throw new ConvexError("School workspace unavailable.");
  return { actor, school };
}

function deliverableEmail(parent: Doc<"users">) {
  const email = normalizeEmailCase(parent.email);
  return normalizeDeliverableEmail(email) === email ? email : null;
}

function accountBlocker(parent: Doc<"users">, now: number): Exclusion | null {
  if (!deliverableEmail(parent)) return "no_deliverable_email";
  const state = parent.portalAccount?.state;
  if ((parent.credentialOperationLock && parent.credentialOperationLock.expiresAt > now) ||
    state === "provisioning" || state === "resetting" || state === "reconciliation_required") return "account_change_in_progress";
  if (!isUnboundPlaceholderAuthId(parent.authId) || parent.personId || parent.authTokenIdentifier || state === "provisioned") return "portal_active";
  return null;
}

async function recentlyInvited(ctx: QueryCtx, schoolId: Id<"schools">, parentId: Id<"users">, now: number) {
  const pending = await ctx.db.query("schoolInvitations").withIndex("by_school_target_status", q =>
    q.eq("schoolId", schoolId).eq("targetUserId", parentId).eq("status", "pending")).take(10);
  return pending.some(row => row.expiresAt > now && row.createdAt > now - RESEND_COOLDOWN && row.deliveryState !== "not_configured");
}

async function reviewGuardians(ctx: QueryCtx, school: Doc<"schools">, now: number) {
  const links = await ctx.db.query("familyMembers").withIndex("by_school", q => q.eq("schoolId", school._id)).take(MAX_LINKS + 1);
  if (links.length > MAX_LINKS) throw new ConvexError("This school has too many family links to review together.");
  const activeFamilies = new Map<Id<"families">, boolean>();
  const linkedParents = new Map<Id<"users">, boolean>();
  for (const link of links) {
    let active = activeFamilies.get(link.familyId);
    if (active === undefined) {
      const students = await ctx.db.query("students").withIndex("by_family", q => q.eq("familyId", link.familyId)).take(50);
      active = students.some(student => student.schoolId === school._id && !student.isArchived);
      activeFamilies.set(link.familyId, active);
    }
    linkedParents.set(link.parentUserId, active || linkedParents.get(link.parentUserId) === true);
  }
  const excluded = Object.fromEntries(exclusions.map(reason => [reason, 0])) as Record<Exclusion, number>;
  const eligible: Array<{ userId: Id<"users">; name: string; email: string }> = [];
  for (const [parentId, linked] of linkedParents) {
    const parent = await ctx.db.get("users", parentId);
    if (!parent || parent.schoolId !== school._id || parent.role !== "parent" || parent.isArchived) continue;
    const email = deliverableEmail(parent);
    const reason = accountBlocker(parent, now) ?? (!linked ? "no_active_student" : null) ??
      (await recentlyInvited(ctx, school._id, parent._id, now) ? "recently_invited" : null);
    if (reason || !email) excluded[reason ?? "no_deliverable_email"] += 1;
    else eligible.push({ userId: parent._id, name: getReadableUserName(parent).displayName, email });
  }
  eligible.sort((a, b) => a.userId.localeCompare(b.userId));
  const recipients = eligible.slice(0, MAX_BATCH);
  const readiness = senderReadiness();
  const reviewedVersion = await sha256Hex(JSON.stringify([school._id, school.name, TEMPLATE_VERSION, readiness,
    recipients.map(row => [row.userId, row.email])]));
  return { recipients, readiness, reviewedVersion, eligibleCount: eligible.length, excluded };
}

export function parentOnboardingMessage(args: { schoolName: string; portalOrigin: string; setupUrl: string }) {
  const signInUrl = `${args.portalOrigin}/sign-in`;
  const subject = `${args.schoolName}: set up your Family Portal account`;
  const text = `${args.schoolName} has opened a Family Portal account for you on Melo.

Open this single-use link to choose your own password. It expires in ${LINK_TTL_HOURS} hours, and it stops working once you use it or if the school sends a newer link:
${args.setupUrl}

After setup, sign in at ${signInUrl}. You can change your password at any time from the profile menu by choosing Change password.

The school will never ask for your password. If you did not expect this email, you can ignore it or contact the school.`;
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  const school = escape(args.schoolName);
  const setup = escape(args.setupUrl);
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><meta http-equiv="Content-Type" content="text/html; charset=UTF-8" /><title>${escape(subject)}</title></head>
<body style="margin:0;background:#f5f1e8;color:#29251f;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f1e8;padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;border:1px solid #ded6c8;border-radius:18px;background:#fffdf8;">
<tr><td style="padding:32px 28px;">
<p style="margin:0 0 10px;color:#b07b18;font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;">${school}</p>
<h1 style="margin:0 0 16px;font-family:Georgia,serif;font-size:28px;line-height:1.2;">Set up your Family Portal account</h1>
<p style="margin:0 0 24px;color:#675f54;font-size:15px;line-height:1.7;"><strong style="color:#29251f;">${school}</strong> has opened a Family Portal account for you on Melo. Use the button below to choose your own password.</p>
<a href="${setup}" style="display:inline-block;border-radius:10px;background:#29251f;color:#fffdf8;padding:14px 24px;text-decoration:none;font-size:14px;font-weight:700;">Set up my account</a>
<p style="margin:24px 0 0;padding:14px 16px;border-radius:10px;background:#f7f3eb;border:1px solid #e7dfd0;color:#675f54;font-size:12px;line-height:1.7;"><strong style="color:#29251f;">Single-use link. It expires in ${LINK_TTL_HOURS} hours</strong> and stops working once you use it or if the school sends a newer link. If the button does not work, copy this URL:<br /><span style="word-break:break-all;color:#29251f;">${setup}</span></p>
<p style="margin:20px 0 0;color:#675f54;font-size:14px;line-height:1.7;">After setup, sign in at <a href="${escape(signInUrl)}" style="color:#29251f;">${escape(signInUrl)}</a>. You can change your password at any time from the profile menu by choosing Change password.</p>
</td></tr>
<tr><td style="padding:18px 28px;border-top:1px solid #ebe4d8;color:#82796d;font-size:12px;line-height:1.6;">The school will never ask for your password. If you did not expect this email, you can ignore it or contact the school.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

export const previewParentOnboardingEmails = query({
  args: { schoolId: v.id("schools"), asOf: v.number() },
  handler: async (ctx, { schoolId, asOf }) => {
    const { school } = await onboardingActor(ctx, schoolId);
    if (!Number.isSafeInteger(asOf) || asOf <= 0) throw new ConvexError("Choose a current review time.");
    const review = await reviewGuardians(ctx, school, asOf);
    const { readiness: { portalOrigin, ...readiness } } = review;
    const sample = parentOnboardingMessage({ schoolName: school.name, portalOrigin: portalOrigin ?? "[Family Portal address]", setupUrl: "[single-use setup link]" });
    return {
      schoolName: school.name, reviewedVersion: review.reviewedVersion, ...readiness, portalUrl: portalOrigin ?? null,
      linkExpiresInHours: LINK_TTL_HOURS, maxBatchSize: MAX_BATCH, eligibleCount: review.eligibleCount,
      selectedCount: review.recipients.length, remainingEligibleCount: review.eligibleCount - review.recipients.length,
      excluded: review.excluded, recipients: review.recipients, subject: sample.subject, body: sample.text,
    };
  },
});

export const queueParentOnboardingEmails = mutation({
  args: { schoolId: v.id("schools"), reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, { schoolId, reviewedVersion, idempotencyKey }) => {
    const { actor, school } = await onboardingActor(ctx, schoolId);
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(idempotencyKey) || !/^[\da-f]{64}$/.test(reviewedVersion)) {
      throw new ConvexError("Review the current guardians before sending.");
    }
    const prior = await ctx.db.query("parentOnboardingBatches").withIndex("by_school_and_key", q =>
      q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).take(2);
    if (prior.length) {
      const [batch] = prior;
      if (prior.length !== 1 || batch.actorId !== actor.userId || batch.reviewedVersion !== reviewedVersion) {
        throw new ConvexError("This request reference was already used for a different review.");
      }
      return { batchId: batch._id, queuedCount: batch.queuedCount };
    }
    const now = Date.now();
    const review = await reviewGuardians(ctx, school, now);
    if (!review.readiness.emailConfigured) throw new ConvexError("Email delivery is not set up for the Family Portal yet.");
    if (review.reviewedVersion !== reviewedVersion) throw new ConvexError("Guardians or email details changed. Review them again before sending.");
    if (!review.recipients.length) throw new ConvexError("No guardians are ready for an onboarding email.");
    const quota = await limiter.limit(ctx, "parentOnboardingBatch", { key: schoolId });
    if (!quota.ok) throw new ConvexError("Too many onboarding batches were sent recently. Try again later.");
    const batchId = await ctx.db.insert("parentOnboardingBatches", { schoolId, actorId: actor.userId, idempotencyKey, reviewedVersion,
      queuedCount: review.recipients.length, createdAt: now });
    for (const [index, recipient] of review.recipients.entries()) {
      await revokePendingInvitationsForTargetUser(ctx, { schoolId, targetUserId: recipient.userId, revokedByUserId: actor.userId,
        reason: "Superseded by a parent portal onboarding email" });
      // The real setup token is minted at send time; this placeholder digest has no known preimage.
      const invitationId = await ctx.db.insert("schoolInvitations", { schoolId, targetUserId: recipient.userId, intendedRole: "parent",
        normalizedEmail: recipient.email, tokenHash: await sha256Hex(generateInviteToken()), status: "pending",
        expiresAt: now + LINK_TTL_HOURS * HOUR, createdByUserId: actor.userId, deliveryState: "pending", deliveryAttemptCount: 0,
        onboardingBatchId: batchId, createdAt: now, updatedAt: now });
      // Spread provider calls to stay under Resend's default request rate.
      await ctx.scheduler.runAfter(index * 600, internal.functions.academic.parentOnboarding.dispatchParentOnboardingEmail, { invitationId });
    }
    const [membership, actorUser] = await Promise.all([resolveActiveMembership(ctx, schoolId), ctx.db.get("users", actor.userId)]);
    await recordAuditEventHelper(ctx, {
      schoolId, actorKind: "user", actorPersonId: membership.personId, actorMembershipId: membership.membershipId,
      actorEmailSnapshot: actorUser?.email ?? "school-admin", module: "enrollment", action: "parent_onboarding.queued",
      targetType: "parentOnboardingBatches", targetId: batchId, outcome: "success",
      safeSummary: `Queued ${review.recipients.length} parent portal onboarding emails`, correlationId: idempotencyKey,
      retentionClass: "operational_7yr", alertTier: "tier3_info",
    });
    return { batchId, queuedCount: review.recipients.length };
  },
});

const backoff = (attempt: number) => 60_000 * 2 ** (attempt - 1);

export const claimParentOnboardingEmail = internalMutation({
  args: { invitationId: v.id("schoolInvitations"), tokenHash: v.string(), emailConfigured: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("schoolInvitations", args.invitationId);
    const now = Date.now();
    if (!row?.onboardingBatchId || row.status !== "pending") return null;
    if (row.expiresAt <= now) { await ctx.db.patch("schoolInvitations", row._id, { status: "expired", updatedAt: now }); return null; }
    const lastUpdate = row.deliveryUpdatedAt ?? row.createdAt;
    const due = row.deliveryState === "pending" || (row.deliveryState === "sending" && now - lastUpdate >= LEASE) ||
      (row.deliveryState === "failed" && row.deliveryErrorCode !== "EMAIL_PROVIDER_REJECTED" && now - lastUpdate >= backoff(row.deliveryAttemptCount));
    if (!due) return null;
    if (row.deliveryAttemptCount >= MAX_ATTEMPTS) {
      await ctx.db.patch("schoolInvitations", row._id, { deliveryState: "failed", deliveryErrorCode: "EMAIL_RETRIES_EXHAUSTED", deliveryUpdatedAt: now, updatedAt: now });
      return null;
    }
    const [school, parent] = await Promise.all([ctx.db.get("schools", row.schoolId), ctx.db.get("users", row.targetUserId)]);
    if (!school || school.status !== "active" || !parent || parent.schoolId !== row.schoolId || parent.isArchived ||
      accountBlocker(parent, now) || deliverableEmail(parent) !== row.normalizedEmail || !await hasActiveLinkedStudent(ctx, row.schoolId, parent._id)) {
      await ctx.db.patch("schoolInvitations", row._id, { status: "revoked", revokedAt: now, revokeReason: "Guardian is no longer eligible for onboarding", updatedAt: now });
      return null;
    }
    // Configuration failures are not provider submissions and do not consume an attempt.
    if (!args.emailConfigured) {
      await ctx.db.patch("schoolInvitations", row._id, { deliveryState: "not_configured", deliveryErrorCode: "EMAIL_NOT_CONFIGURED", deliveryUpdatedAt: now, updatedAt: now });
      return null;
    }
    const attemptCount = row.deliveryAttemptCount + 1;
    // Each attempt mints a new link, so an earlier unconfirmed email's link stops working.
    await ctx.db.patch("schoolInvitations", row._id, { tokenHash: args.tokenHash, deliveryState: "sending", deliveryAttemptCount: attemptCount,
      deliveryErrorCode: undefined, deliveryUpdatedAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(LEASE, internal.functions.academic.parentOnboarding.dispatchParentOnboardingEmail, { invitationId: row._id });
    return { to: row.normalizedEmail, schoolName: school.name, replyTo: formatEmailReplyTo(school.contactEmail), attemptCount };
  },
});

export const finishParentOnboardingEmail = internalMutation({
  args: { invitationId: v.id("schoolInvitations"), attemptCount: v.number(), providerId: v.optional(v.string()),
    errorCode: v.optional(v.string()), retryable: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("schoolInvitations", args.invitationId);
    if (!row || row.deliveryState !== "sending" || row.deliveryAttemptCount !== args.attemptCount) return null;
    const now = Date.now();
    // Provider acceptance is recorded as "accepted", never as delivered.
    await ctx.db.patch("schoolInvitations", row._id, args.providerId
      ? { deliveryState: "accepted", deliveryProviderId: args.providerId, deliveryErrorCode: undefined, deliveryUpdatedAt: now, updatedAt: now }
      : { deliveryState: "failed", deliveryErrorCode: args.retryable ? args.errorCode : "EMAIL_PROVIDER_REJECTED", deliveryUpdatedAt: now, updatedAt: now });
    if (!args.providerId && args.retryable && args.attemptCount < MAX_ATTEMPTS) {
      await ctx.scheduler.runAfter(backoff(args.attemptCount), internal.functions.academic.parentOnboarding.dispatchParentOnboardingEmail, { invitationId: row._id });
    }
    return null;
  },
});

export const dispatchParentOnboardingEmail = internalAction({
  args: { invitationId: v.id("schoolInvitations") },
  handler: async (ctx, { invitationId }): Promise<null> => {
    const { apiKey, from } = resolveConfiguredEmailSender();
    const portalOrigin = parentPortalOrigin();
    // The plaintext token exists only in this action and the provider request; Convex stores its SHA-256 digest.
    const token = generateInviteToken();
    const delivery = await ctx.runMutation(internal.functions.academic.parentOnboarding.claimParentOnboardingEmail, {
      invitationId, tokenHash: await sha256Hex(token), emailConfigured: Boolean(apiKey && from && portalOrigin) });
    if (!delivery || !apiKey || !from || !portalOrigin) return null;
    const message = parentOnboardingMessage({ schoolName: delivery.schoolName, portalOrigin, setupUrl: `${portalOrigin}/invite/${token}` });
    let providerId: string | undefined;
    let status: number | null = null;
    try {
      const response = await fetch("https://api.resend.com/emails", { method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json",
          "Idempotency-Key": `parent-onboarding/${invitationId}/${delivery.attemptCount}` },
        body: JSON.stringify({ from, to: [delivery.to], subject: message.subject, html: message.html, text: message.text,
          ...(delivery.replyTo ? { reply_to: delivery.replyTo } : {}) }) });
      status = response.status;
      if (response.ok) {
        const result: unknown = await response.json().catch(() => null);
        if (result && typeof result === "object" && "id" in result && typeof result.id === "string" && result.id.length <= 200) providerId = result.id;
      }
    } catch { /* Never persist or log provider bodies, links or credentials. */ }
    const retryable = !providerId && (status === null || status === 429 || status >= 500 || (status >= 200 && status < 300));
    const errorCode = providerId ? undefined : status === null ? "EMAIL_NETWORK_ERROR" : status < 300 ? "EMAIL_PROVIDER_UNCONFIRMED" : `EMAIL_PROVIDER_HTTP_${status}`;
    if (!providerId && (status === null || status >= 500)) {
      const safeMessage = "Parent onboarding email provider request failed";
      await reportConvexError(new Error(safeMessage), { surface: "parent_onboarding_email", functionName: "dispatchParentOnboardingEmail",
        provider: "resend", operation: "send_email", ...(status ? { statusCode: status } : {}), errorCode, safeMessage, handled: true });
    }
    await ctx.runMutation(internal.functions.academic.parentOnboarding.finishParentOnboardingEmail, {
      invitationId, attemptCount: delivery.attemptCount, ...(providerId ? { providerId } : {}), ...(errorCode ? { errorCode } : {}), retryable });
    return null;
  },
});
