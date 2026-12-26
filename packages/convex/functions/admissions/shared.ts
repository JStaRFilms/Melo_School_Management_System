import { RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError } from "convex/values";
import { components } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import {
  getContextCapabilities,
  normalizeCapability,
} from "../academic/rbac";
import { resolveActiveMembership } from "../academic/auth";
import { normalizeEmailCase, isEmailAddress } from "../foundation/normalize";
import { sanitizeAuditSummary } from "../academic/audit";

export type AdmissionsContext = QueryCtx | MutationCtx;

export const DAY_MS = 86_400_000;
export const UPLOAD_INTENT_TTL_MS = 15 * 60 * 1000;
export const DOCUMENT_ACCESS_GRANT_TTL_MS = 60 * 1000;
export const MAX_ADMISSIONS_DOCUMENT_BYTES = 20 * 1024 * 1024;
export const ADMISSIONS_UPLOAD_OPERATION = "admissions_document_secure_http_upload";

const admissionsRateLimiter = new RateLimiter(components.rateLimiter, {
  checkoutAttemptCreate: { kind: "fixed window", rate: 5, period: 15 * 60 * 1_000 },
  uploadIntentReserve: { kind: "fixed window", rate: 6, period: 10 * 60 * 1_000 },
  documentAccessGrant: { kind: "fixed window", rate: 20, period: 60 * 1_000 },
});

type AdmissionsRateLimitArgs =
  | { action: "checkout_attempt_create"; schoolId: Id<"schools">; guardianId: Id<"admissionsGuardians"> }
  | { action: "upload_intent_reserve"; schoolId: Id<"schools">; applicationId: Id<"admissionsApplications"> }
  | ({ action: "document_access_grant"; schoolId: Id<"schools">; applicationId: Id<"admissionsApplications"> } & (
    | { actorKind: "guardian"; guardianId: Id<"admissionsGuardians"> }
    | { actorKind: "staff"; actorUserId: Id<"users"> }
  ));

export async function requireAdmissionsModuleEnabled(
  ctx: AdmissionsContext,
  schoolId: Id<"schools">,
) {
  const school = await ctx.db.get(schoolId);
  if (!school || school.status !== "active" || school.features?.admissions !== true) {
    admissionsError("ADMISSIONS_UNAVAILABLE", "Admissions is unavailable");
  }
  return school;
}

export async function consumeAdmissionsRateLimit(
  ctx: MutationCtx,
  args: AdmissionsRateLimitArgs,
) {
  let result: { ok: boolean };
  switch (args.action) {
    case "checkout_attempt_create":
      result = await admissionsRateLimiter.limit(ctx, "checkoutAttemptCreate", {
        key: `${String(args.schoolId)}:guardian:${String(args.guardianId)}`,
      });
      break;
    case "upload_intent_reserve":
      result = await admissionsRateLimiter.limit(ctx, "uploadIntentReserve", {
        key: `${String(args.schoolId)}:application:${String(args.applicationId)}`,
      });
      break;
    case "document_access_grant": {
      const actorKey = args.actorKind === "guardian"
        ? `guardian:${String(args.guardianId)}`
        : `staff:${String(args.actorUserId)}`;
      result = await admissionsRateLimiter.limit(ctx, "documentAccessGrant", {
        key: `${String(args.schoolId)}:${actorKey}:application:${String(args.applicationId)}`,
      });
      break;
    }
  }
  if (!result.ok) admissionsError("RATE_LIMITED", "Please wait before trying again");
}

export function mergeCorrectionScopes(events: Doc<"admissionsReviewEvents">[], snapshotId?: Id<"admissionsSubmissionSnapshots">) {
  const fieldKeys = new Set<string>();
  const requirementIds = new Set<string>();
  let found = false;
  for (const event of events) {
    if (event.eventType !== "changes_requested" || !event.metadataJson || (snapshotId && event.snapshotId !== snapshotId)) continue;
    try {
      const parsed: unknown = JSON.parse(event.metadataJson);
      if (!parsed || typeof parsed !== "object") continue;
      const fields = Reflect.get(parsed, "fieldKeys");
      const requirements = Reflect.get(parsed, "requirementIds");
      if (Array.isArray(fields)) for (const value of fields) if (typeof value === "string") fieldKeys.add(value);
      if (Array.isArray(requirements)) for (const value of requirements) if (typeof value === "string") requirementIds.add(value);
      found = true;
    } catch {
      // Invalid historical metadata never expands the editable correction scope.
    }
  }
  return found ? { fieldKeys: [...fieldKeys], requirementIds: [...requirementIds] } : null;
}

export function admissionsError(code: string, message: string): never {
  throw new ConvexError({ code, message });
}

export function normalizeRequiredText(
  value: string,
  label: string,
  maxLength = 240,
): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new ConvexError(`${label} requires 1–${maxLength} characters`);
  }
  return normalized;
}

export function normalizeSlug(value: string, label = "Slug"): string {
  const slug = value.trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) {
    throw new ConvexError(`${label} must be a lowercase URL slug`);
  }
  return slug;
}

export function normalizeEmail(value: string): string {
  const email = normalizeEmailCase(value);
  if (!isEmailAddress(email) || email.length > 240) {
    throw new ConvexError("A valid email address is required");
  }
  return email;
}

export async function sha256Hex(value: string | ArrayBuffer | Uint8Array) {
  const bytes =
    typeof value === "string"
      ? new TextEncoder().encode(value)
      : value instanceof Uint8Array
        ? value
        : new Uint8Array(value);
  const copied = new Uint8Array(bytes.byteLength);
  copied.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copied.buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function storageSha256ToHex(value: string): string {
  return /^[a-f0-9]{64}$/i.test(value)
    ? value.toLowerCase()
    : Array.from(Uint8Array.from(atob(value), (character) => character.charCodeAt(0)),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
}

export function documentStateAllowsAccess(
  document: Doc<"admissionsDocuments">,
  application: Doc<"admissionsApplications"> | null,
) {
  return Boolean(
    application &&
    application._id === document.applicationId &&
    application.schoolId === document.schoolId &&
    application.state !== "archived" &&
    !["quarantined", "archived", "deleted"].includes(document.state),
  );
}

export async function issueDocumentAccessGrant(
  ctx: MutationCtx,
  args: {
    document: Doc<"admissionsDocuments">;
    audience: "apply" | "admin";
    action: "view" | "download";
    reason?: string;
  } & (
    | { actorKind: "guardian"; guardianId: Id<"admissionsGuardians">; actorUserId?: never }
    | { actorKind: "staff"; actorUserId: Id<"users">; guardianId?: never }
  ),
) {
  const token = `${crypto.randomUUID().replaceAll("-", "")}${crypto.randomUUID().replaceAll("-", "")}`;
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + DOCUMENT_ACCESS_GRANT_TTL_MS;
  await consumeAdmissionsRateLimit(ctx, args.actorKind === "guardian" ? {
    action: "document_access_grant",
    schoolId: args.document.schoolId,
    applicationId: args.document.applicationId,
    actorKind: "guardian",
    guardianId: args.guardianId,
  } : {
    action: "document_access_grant",
    schoolId: args.document.schoolId,
    applicationId: args.document.applicationId,
    actorKind: "staff",
    actorUserId: args.actorUserId,
  });
  await ctx.db.insert("admissionsDocumentAccessGrants", {
    schoolId: args.document.schoolId,
    documentId: args.document._id,
    actorKind: args.actorKind,
    ...(args.guardianId ? { guardianId: args.guardianId } : {}),
    ...(args.actorUserId ? { actorUserId: args.actorUserId } : {}),
    audience: args.audience,
    action: args.action,
    tokenHash,
    ...(args.reason ? { reason: args.reason } : {}),
    expiresAt,
    createdAt: now,
  });
  await recordDocumentAccessAudit(ctx, {
    document: args.document,
    actorKind: args.actorKind,
    guardianId: args.guardianId,
    actorUserId: args.actorUserId,
    action: args.action,
    outcome: "granted",
    reason: "ACCESS_GRANT_ISSUED",
  });
  return { status: "available" as const, url: `/api/admissions/documents/${token}`, expiresAt };
}

export async function recordDocumentAccessAudit(
  ctx: MutationCtx,
  args: {
    document: Doc<"admissionsDocuments">;
    actorKind: "guardian" | "staff" | "system";
    guardianId?: Id<"admissionsGuardians">;
    actorUserId?: Id<"users">;
    action: "view" | "download";
    outcome: "granted" | "denied";
    reason?: string;
  },
) {
  await ctx.db.insert("admissionsDocumentAccessAudits", {
    schoolId: args.document.schoolId,
    documentId: args.document._id,
    actorKind: args.actorKind,
    ...(args.guardianId ? { guardianId: args.guardianId } : {}),
    ...(args.actorUserId ? { actorUserId: args.actorUserId } : {}),
    action: args.action,
    outcome: args.outcome,
    ...(args.reason ? { reason: args.reason } : {}),
    createdAt: Date.now(),
  });
}

export async function requireGuardian(
  ctx: AdmissionsContext,
): Promise<Doc<"admissionsGuardians">> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) admissionsError("UNAUTHENTICATED", "Sign in required");
  const guardians = await ctx.db
    .query("admissionsGuardians")
    .withIndex("by_auth_token_identifier", (query) =>
      query.eq("authTokenIdentifier", identity.tokenIdentifier),
    )
    .take(2);
  if (guardians.length !== 1) {
    admissionsError(
      guardians.length ? "RECONCILIATION_REQUIRED" : "VERIFICATION_REQUIRED",
      guardians.length
        ? "Guardian identity requires review"
        : "Create a verified guardian identity first",
    );
  }
  const guardian = guardians[0];
  if (guardian.status !== "active" || guardian.emailVerifiedAt === undefined) {
    admissionsError("VERIFICATION_REQUIRED", "A verified guardian identity is required");
  }
  return guardian;
}

export async function getOrCreateVerifiedGuardian(ctx: MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) admissionsError("UNAUTHENTICATED", "Sign in required");
  const email = identity.email ? normalizeEmail(identity.email) : null;
  if (!email || identity.emailVerified !== true) {
    admissionsError("VERIFICATION_REQUIRED", "Verify your email before applying");
  }
  const matches = await ctx.db
    .query("admissionsGuardians")
    .withIndex("by_auth_token_identifier", (query) =>
      query.eq("authTokenIdentifier", identity.tokenIdentifier),
    )
    .take(2);
  if (matches.length > 1) {
    admissionsError("RECONCILIATION_REQUIRED", "Guardian identity requires review");
  }
  const now = Date.now();
  if (matches[0]) {
    if (matches[0].status !== "active") {
      admissionsError("FORBIDDEN", "Guardian account is suspended");
    }
    if (matches[0].normalizedEmail !== email) {
      await ctx.db.patch(matches[0]._id, {
        normalizedEmail: email,
        emailVerifiedAt: now,
        betterAuthUserId: identity.subject,
        updatedAt: now,
      });
    }
    const guardian = await ctx.db.get(matches[0]._id);
    if (!guardian) throw new ConvexError("Guardian identity was not persisted");
    return guardian;
  }
  const guardianId = await ctx.db.insert("admissionsGuardians", {
    authTokenIdentifier: identity.tokenIdentifier,
    betterAuthUserId: identity.subject,
    normalizedEmail: email,
    emailVerifiedAt: now,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  const guardian = await ctx.db.get(guardianId);
  if (!guardian) throw new ConvexError("Guardian identity was not persisted");
  return guardian;
}

export async function requireOwnedApplication(
  ctx: AdmissionsContext,
  applicationId: Id<"admissionsApplications">,
) {
  const guardian = await requireGuardian(ctx);
  const application = await ctx.db.get(applicationId);
  if (!application || application.guardianId !== guardian._id) {
    admissionsError("NOT_FOUND_OR_DENIED", "Application not found");
  }
  return { guardian, application };
}

export async function requireAdmissionsStaff(
  ctx: AdmissionsContext,
  schoolId: Id<"schools">,
  requiredCapabilities: readonly string[],
) {
  const membership = await resolveActiveMembership(ctx, schoolId);
  if (membership.isPlatformAdmin || !membership.membershipId || !membership.userId) {
    admissionsError("FORBIDDEN", "Current school membership is required");
  }
  await requireAdmissionsModuleEnabled(ctx, schoolId);
  const capabilities = await getContextCapabilities(ctx, membership);
  const normalized = new Set(capabilities.map(normalizeCapability));
  if (!requiredCapabilities.every((capability) => normalized.has(normalizeCapability(capability)))) {
    admissionsError("FORBIDDEN", "Required enrollment capability is missing");
  }
  return {
    ...membership,
    userId: membership.userId,
    membershipId: membership.membershipId,
    capabilities,
  };
}

/**
 * Metadata keys that always hold PII/secrets: redact the whole value without
 * probing (a bare guardian email has no key=value pattern for the generic
 * rules to catch). Numeric NIN/account values are covered here too.
 */
const ADMISSIONS_AUDIT_PII_KEY =
  /((password|passwd|secret|token|bearer|apikey|api_key|auth|nin|national|account|nuban|phone|mobile|email|passport|medical|health|safeguard|guardian|bank)|(Key|Reference)$)/i;
/**
 * Opaque correlation identifiers (Paystack providerEventId, Convex snapshot
 * ids): digit-masking them breaks payment-event correlation, so masking-only
 * changes are discarded and the exact value is kept. Secret markers still
 * drop the value. Deliberately narrow (*Id only): *Key/*Reference keys fail
 * closed into PII redaction above.
 */
const ADMISSIONS_AUDIT_ID_KEY = /(Id|_id)$/;

/**
 * Shared PII redaction for admissions audit writes (consolidation P1).
 * The admissions audit table stays split from the canonical auditEvents table
 * (different outcome enum with "blocked", per-application indexing, its own
 * retention policy model), so only the sanitizer is shared, not the writer.
 * Callers normalize first (length/required contract), then this helper
 * redacts: validation never depends on secret content, and redaction itself
 * never throws.
 */
export function sanitizeAdmissionsAuditFields(args: {
  entityId: string;
  reasonCode?: string;
  metadata?: Record<string, string | number | boolean | null>;
}): { entityId: string; reasonCode?: string; metadataJson?: string } {
  // Sanitize each metadata VALUE before JSON.stringify: redacting the
  // serialized string can drop quotes or replace the whole payload with a
  // bare marker, producing metadataJson that no longer parses.
  const sanitizeMetadataValue = (
    key: string,
    value: string | number | boolean | null,
  ): string | number | boolean | null => {
    if (typeof value !== "string") {
      return ADMISSIONS_AUDIT_PII_KEY.test(key) ? "[REDACTED_SECRET]" : value;
    }
    if (ADMISSIONS_AUDIT_PII_KEY.test(key)) return "[REDACTED_SECRET]";
    const probe = sanitizeAuditSummary(`${key}=${value}`);
    if (probe === `${key}=${value}`) return value;
    // A secret marker means the whole value is secret-bearing (multiword
    // secrets redact word-by-word, leaving the tail exposed), so drop it
    // entirely. Pure digit-masking keeps the triage-safe remainder, except
    // under identifier keys where the exact value is the correlation key.
    if (probe.includes("[REDACTED_SECRET]")) return "[REDACTED_SECRET]";
    if (!probe.startsWith(`${key}=`)) return "[REDACTED_SECRET]";
    return ADMISSIONS_AUDIT_ID_KEY.test(key)
      ? value
      : probe.slice(key.length + 1);
  };
  const sanitizedMetadata = args.metadata
    ? Object.fromEntries(
        Object.entries(args.metadata).map(([key, value]) => [
          key,
          sanitizeMetadataValue(key, value),
        ]),
      )
    : undefined;
  return {
    entityId: sanitizeAuditSummary(args.entityId),
    ...(args.reasonCode ? { reasonCode: sanitizeAuditSummary(args.reasonCode) } : {}),
    ...(sanitizedMetadata ? { metadataJson: JSON.stringify(sanitizedMetadata) } : {}),
  };
}

export async function recordAdmissionsAudit(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    actorKind: "guardian" | "staff" | "system";
    actorGuardianId?: Id<"admissionsGuardians">;
    actorUserId?: Id<"users">;
    action: string;
    entityType: string;
    entityId: string;
    applicationId?: Id<"admissionsApplications">;
    outcome?: "success" | "denied" | "blocked" | "failed";
    reasonCode?: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
) {
  // Normalize the caller's contract FIRST, then redact: validation must not
  // depend on secret content (an overlong secret-bearing reason must fail the
  // same length check as an overlong ordinary one).
  const sanitized = sanitizeAdmissionsAuditFields({
    entityId: normalizeRequiredText(args.entityId, "Audit entity ID", 200),
    reasonCode: args.reasonCode
      ? normalizeRequiredText(args.reasonCode, "Reason code", 120)
      : undefined,
    metadata: args.metadata,
  });
  return ctx.db.insert("admissionsAuditEvents", {
    schoolId: args.schoolId,
    actorKind: args.actorKind,
    ...(args.actorGuardianId ? { actorGuardianId: args.actorGuardianId } : {}),
    ...(args.actorUserId ? { actorUserId: args.actorUserId } : {}),
    action: normalizeRequiredText(args.action, "Audit action", 120),
    entityType: normalizeRequiredText(args.entityType, "Audit entity type", 80),
    entityId: sanitized.entityId,
    ...(args.applicationId ? { applicationId: args.applicationId } : {}),
    outcome: args.outcome ?? "success",
    ...(sanitized.reasonCode ? { reasonCode: sanitized.reasonCode } : {}),
    ...(sanitized.metadataJson ? { metadataJson: sanitized.metadataJson } : {}),
    createdAt: Date.now(),
  });
}

export function isApplicationEditable(state: Doc<"admissionsApplications">["state"]) {
  return state === "draft" || state === "changes_requested";
}

function numericClaim(identity: unknown, key: string): number | null {
  if (!identity || typeof identity !== "object") return null;
  const value = Reflect.get(identity, key);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export async function freshAuthenticationExpiry(ctx: AdmissionsContext, now = Date.now()) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  const seconds = numericClaim(identity, "auth_time");
  const milliseconds = numericClaim(identity, "authenticatedAt");
  const authenticatedAt = milliseconds ?? (seconds === null ? null : seconds * 1_000);
  if (authenticatedAt === null || authenticatedAt > now || now - authenticatedAt > 5 * 60 * 1_000) return null;
  return Math.floor(authenticatedAt + 5 * 60 * 1_000) + 1;
}

export async function hasFreshAuthentication(ctx: AdmissionsContext, now = Date.now()) {
  return (await freshAuthenticationExpiry(ctx, now)) !== null;
}
