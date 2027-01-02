import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { expect, it, vi } from "vitest";
import schema from "../../../schema";
import type { Id } from "../../../_generated/dataModel";
import { internal } from "../../../_generated/api";
import { seedReviewedTenantOperatorWithCapabilities } from "../../academic/__tests__/securityFixtures";
import { getPublicSchoolHeaderRef, listCampaignsRef, listGuardianWorkspaceBySlugRef, listPublishedOfferingsRef, listQueuePageRef, recordVerifiedPaymentRef } from "../refs";
import rateLimiterSchema from "../../../node_modules/@convex-dev/rate-limiter/src/component/schema";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const rateLimiterModules = import.meta.glob("../../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");

const guardianIdentityRef = makeFunctionReference<"mutation", Record<string, never>, { guardianId: Id<"admissionsGuardians">; normalizedEmail: string; emailVerifiedAt: number }>("functions/admissions/guardian:getOrCreateIdentity");
const createCampaignRef = makeFunctionReference<"mutation">("functions/admissions/catalogue:createCampaignDraft");
const approveCampaignPriceTermsRef = makeFunctionReference<"mutation">("functions/admissions/catalogue:approveCampaignPriceTerms");
const approveCampaignPublicationRequirementsRef = makeFunctionReference<"mutation">("functions/admissions/catalogue:approveCampaignPublicationRequirements");
const publishCampaignRef = makeFunctionReference<"mutation">("functions/admissions/catalogue:publishCampaign");
const closeCampaignRef = makeFunctionReference<"mutation">("functions/admissions/catalogue:closeCampaign");
const replacementCampaignRef = makeFunctionReference<"mutation">("functions/admissions/catalogue:createReplacementDraft");
const editCampaignRef = makeFunctionReference<"mutation">("functions/admissions/catalogue:editCampaignDraft");
const offeringRef = makeFunctionReference<"query">("functions/admissions/catalogue:getPublishedOffering");
const createAttemptRef = makeFunctionReference<"mutation">("functions/admissions/payments:createAttempt");
const initializeAttemptRef = makeFunctionReference<"action">("functions/admissions/payments:initializeAttempt");
const verifyReturnRef = makeFunctionReference<"action">("functions/admissions/payments:verifyReturn");
const createApplicationRef = makeFunctionReference<"mutation">("functions/admissions/applications:createOrResume");
const saveDraftRef = makeFunctionReference<"mutation">("functions/admissions/applications:saveDraft");
const getDraftRef = makeFunctionReference<"query">("functions/admissions/applications:getDraft");
const submitRef = makeFunctionReference<"mutation">("functions/admissions/applications:submit");
const getApplicationDetailRef = makeFunctionReference<"query">("functions/admissions/staff:getApplicationDetail");
const revealSensitiveApplicationDetailRef = makeFunctionReference<"mutation">("functions/admissions/staff:revealSensitiveApplicationDetail");
const startReviewRef = makeFunctionReference<"mutation">("functions/admissions/staff:startReview");
const requestChangesRef = makeFunctionReference<"mutation">("functions/admissions/staff:requestChanges");
const decisionRef = makeFunctionReference<"mutation">("functions/admissions/staff:recordDecision");
const markReadyRef = makeFunctionReference<"mutation">("functions/admissions/staff:markReadyForDecision");
const evaluationRef = makeFunctionReference<"mutation">("functions/admissions/staff:recordEvaluation");
const reviewStateRef = makeFunctionReference<"query">("functions/admissions/staff:getLatestReviewState");
const resumeWaitlistedRef = makeFunctionReference<"mutation">("functions/admissions/staff:resumeWaitlisted");
const reopenDecisionRef = makeFunctionReference<"mutation">("functions/admissions/staff:reopenDecision");
const documentReviewRef = makeFunctionReference<"mutation">("functions/admissions/staff:recordDocumentReview");
const documentAccessRef = makeFunctionReference<"mutation">("functions/admissions/staff:getDocumentAccess");
const consumeStaffDocumentAccessGrantRef = makeFunctionReference<"mutation">("functions/admissions/staff:consumeDocumentAccessGrant");
const workflowRef = makeFunctionReference<"query">("functions/admissions/staff:getApplicationWorkflow");
const conversionWorkflowRef = makeFunctionReference<"query">("functions/admissions/staff:getConversionWorkflow");
const ownedApplicationRef = makeFunctionReference<"query">("functions/admissions/applications:getOwnedApplicationByPublicId");

type CampaignIds = {
  programmeId: Id<"admissionsProgrammes">;
  intakeId: Id<"admissionsIntakes">;
  formVersionId: Id<"admissionsFormVersions">;
  declarationVersionId: Id<"admissionsDeclarationVersions">;
  productId: Id<"admissionsProducts">;
  priceId: Id<"admissionsProductPrices">;
  draftRevision: string;
};

async function fixture(withFollowUp = false) {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Admissions School", slug: "admissions-school", status: "active", features: { billing: true, curriculum: true, knowledgeLibrary: true, admissions: true }, createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other School", slug: "other-school", status: "active", createdAt: now, updatedAt: now });
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", gradeName: "Primary 1", level: "primary", createdAt: now, updatedAt: now });
    const staff = await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], "test|admissions-staff", ["enrollment.intakes.manage", "enrollment.applications.list", "enrollment.applications.view_basic", "enrollment.applications.view_sensitive", "enrollment.documents.review", "enrollment.decisions.record", "enrollment.admissions.override_number", "finance.fee_plans.manage"]);
    const limited = await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], "test|limited-staff", ["enrollment.applications.view_basic"]);
    await ctx.db.insert("schoolPaymentProviders", { schoolId, provider: "paystack", mode: "test", isEnabled: true, status: "ready", publicKey: "pk_test", publicKeyMasked: "pk_***", publicKeyFingerprint: "fingerprint", activeSecretMasked: "sk_***", pendingSecretMasked: null, activeSecretId: null, pendingSecretId: null, activeSecretFingerprint: null, pendingSecretFingerprint: null, lastValidatedAt: now, lastValidationMessage: "ready", createdAt: now, updatedAt: now, createdBy: staff.memberships[0].userId, updatedBy: staff.memberships[0].userId });
    return { schoolId, otherSchoolId, classId, staffUserId: staff.memberships[0].userId, limitedUserId: limited.memberships[0].userId };
  });
  const staff = t.withIdentity({ tokenIdentifier: "test|admissions-staff", subject: "admissions-staff", issuer: "test" });
  const freshStaff = t.withIdentity({ tokenIdentifier: "test|admissions-staff", subject: "admissions-staff", issuer: "test", authenticatedAt: Date.now() });
  const limited = t.withIdentity({ tokenIdentifier: "test|limited-staff", subject: "limited-staff", issuer: "test" });
  const guardian = t.withIdentity({ tokenIdentifier: "test|guardian-one", subject: "guardian-one", issuer: "test", email: "guardian@example.test", emailVerified: true });
  const otherGuardian = t.withIdentity({ tokenIdentifier: "test|guardian-two", subject: "guardian-two", issuer: "test", email: "other@example.test", emailVerified: true });
  const campaign = await staff.mutation(createCampaignRef, {
    schoolId: ids.schoolId,
    programmeSlug: "primary",
    programmeName: "Primary",
    intakeSlug: "2026",
    intakeName: "2026 Intake",
    cycleLabel: "2026/27",
    targetClassId: ids.classId,
    opensAt: Date.now() - 10_000,
    closesAt: Date.now() + 1_000_000,
    schemaVersion: "1",
    fields: [{ fieldKey: "reason", sectionKey: "child", kind: "text", label: "Reason", requiredMode: "required", dataClass: "personal", purpose: "Understand the application", validationJson: "{}", order: 1 },
      ...(withFollowUp ? [{ fieldKey: "otherReason", sectionKey: "child", kind: "text", label: "Other reason", requiredMode: "conditional", conditionalRuleJson: JSON.stringify({ fieldKey: "reason", operator: "equals", value: "Other" }), dataClass: "personal", purpose: "Clarify the reason", validationJson: "{}", order: 2 }] : []),
    ],
    requirements: [],
    declarationTitle: "Declaration",
    declarationBody: "I confirm this application is accurate.",
    declarationPurpose: "Application attestation",
    productSlug: "application-slot",
    productName: "Application slot",
    amountMinor: 500_000,
    currency: "NGN",
    refundPolicyKey: "non-refundable",
    feeDisclosure: "Application processing fee",
    effectiveFrom: Date.now() - 10_000,
  }) as CampaignIds;
  const initialDraft = (await staff.query(listCampaignsRef, { schoolId: ids.schoolId, now: Date.now() })).find((item) => item.priceId === campaign.priceId);
  if (!initialDraft) throw new Error("Initial campaign draft missing");
  const priceApproval = await staff.mutation(approveCampaignPriceTermsRef, { schoolId: ids.schoolId, priceId: campaign.priceId, expectedSubjectKey: initialDraft.priceApprovalSubjectKey }) as { approvalEvidenceId: Id<"schoolApprovalEvidence">; subjectKey: string; replayed: boolean };
  expect(priceApproval).toMatchObject({ subjectKey: initialDraft.priceApprovalSubjectKey, replayed: false });
  await staff.mutation(publishCampaignRef, { ...campaign, draftRevision: campaign.draftRevision });
  await guardian.mutation(guardianIdentityRef, {});
  await otherGuardian.mutation(guardianIdentityRef, {});
  return { t, staff, freshStaff, limited, guardian, otherGuardian, campaign, ...ids };
}

async function paidApplication(f: Awaited<ReturnType<typeof fixture>>, key = "purchase-key-1") {
  const attempt = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: key }) as { attemptId: Id<"admissionsPurchaseAttempts">; reference: string; amountMinor: number; currency: string; replayed: boolean };
  const payment = await f.t.mutation(recordVerifiedPaymentRef, { schoolId: f.schoolId, purchaseAttemptId: attempt.attemptId, provider: "paystack", providerMode: "test", providerEventId: `event-${key}`, eventType: "charge.success", bodyDigest: `digest-${key}`, amountMinor: attempt.amountMinor, currency: attempt.currency, receivedAt: Date.now() });
  if (!payment.entitlementId) throw new Error("Expected paid entitlement");
  const application = await f.guardian.mutation(createApplicationRef, { entitlementId: payment.entitlementId }) as { applicationId: Id<"admissionsApplications">; replayed: boolean };
  return { attempt, payment, application };
}

async function addRequiredDocument(f: Awaited<ReturnType<typeof fixture>>, applicationId: Id<"admissionsApplications">, key: string) {
  return await f.t.run(async (ctx) => {
    const now = Date.now();
    const application = await ctx.db.get(applicationId);
    if (!application) throw new Error("Application missing");
    const requirementId = await ctx.db.insert("admissionsDocumentRequirements", { schoolId: f.schoolId, formVersionId: application.formVersionId, requirementKey: key, category: "identity", label: "Identity evidence", requiredMode: "required", acceptedMimeTypes: ["application/pdf"], maxBytes: 100_000, maxFiles: 2, sensitivity: "personal", purpose: "Identity review", order: 2, createdAt: now, updatedAt: now });
    const storageId = await ctx.storage.store(new Blob(["identity evidence"], { type: "application/pdf" }));
    const documentKey = `${key}-v1`;
    await ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId, requirementId, category: "identity", documentKey, storageId, fileName: `${key}.pdf`, mimeType: "application/pdf", byteSize: 17, sha256: `${key}-digest`, version: 1, state: "uploaded", sensitivity: "personal", uploadedByGuardianId: application.guardianId, retentionHold: false, createdAt: now, updatedAt: now });
    return { requirementId, documentKey };
  });
}




it("restores admissions for a verified legacy branch admin without granting access to another school", async () => {
  const f = await fixture();
  const authTokenIdentifier = "test|split-branch-admin";
  const userId = await f.t.run((ctx) => ctx.db.insert("users", {
    schoolId: f.schoolId,
    authId: "split-branch-admin",
    authTokenIdentifier,
    email: "split-branch-admin@example.test",
    name: "Branch Admin",
    role: "admin",
    isSchoolAdmin: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }));
  const admin = f.t.withIdentity({ tokenIdentifier: authTokenIdentifier, subject: "split-branch-admin", issuer: "test" });
  const campaignArgs = { schoolId: f.schoolId, now: Date.now() };
  const queueArgs = { schoolId: f.schoolId, state: "submitted" as const, paginationOpts: { numItems: 20, cursor: null } };

  await expect(admin.query(listCampaignsRef, campaignArgs)).rejects.toThrow("Current school membership is required");
  await expect(admin.query(listQueuePageRef, queueArgs)).rejects.toThrow("Current school membership is required");

  await f.t.mutation(internal.functions.platform.index.reconcileSchoolAdminIdentityInternal, { userId, authTokenIdentifier });

  await expect(admin.query(listCampaignsRef, campaignArgs)).resolves.toEqual([expect.objectContaining({ intakeId: f.campaign.intakeId })]);
  await expect(admin.query(listQueuePageRef, queueArgs)).resolves.toMatchObject({ page: [] });
  await expect(admin.query(listCampaignsRef, { ...campaignArgs, schoolId: f.otherSchoolId })).rejects.toThrow("does not have an active membership");
});




it("fails closed instead of adopting one of two unresolved legacy purchase attempts", async () => {
  const f = await fixture();
  await f.t.run(async (ctx) => {
    const guardian = await ctx.db.query("admissionsGuardians").withIndex("by_auth_token_identifier", (q) => q.eq("authTokenIdentifier", "test|guardian-one")).unique();
    if (!guardian) throw new Error("Guardian missing");
    const now = Date.now();
    const baseAttempt = { schoolId: f.schoolId, guardianId: guardian._id, productId: f.campaign.productId, priceId: f.campaign.priceId, provider: "paystack" as const, providerMode: "test" as const, amountMinor: 500_000, currency: "NGN", feeDisclosureSnapshot: "Application processing fee", state: "verification_pending" as const, createdAt: now, updatedAt: now };
    await ctx.db.insert("admissionsPurchaseAttempts", { ...baseAttempt, reference: "adm_legacy_one", idempotencyKey: "legacy-one" });
    await ctx.db.insert("admissionsPurchaseAttempts", { ...baseAttempt, reference: "adm_legacy_two", idempotencyKey: "legacy-two", createdAt: now + 1, updatedAt: now + 1 });
  });

  await expect(f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "new-client-key" })).rejects.toThrow("PAYMENT_REVIEW_REQUIRED");
  expect(await f.t.run((ctx) => ctx.db.query("admissionsPurchaseGuards").withIndex("by_school_and_guardian_and_product", (q) => q.eq("schoolId", f.schoolId)).take(10))).toEqual([]);
});

it("replays immutable purchase terms and rejects initialization under a different confirmation", async () => {
  const f = await fixture();
  const attempt = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "immutable-terms-original" });
  await f.t.run((ctx) => ctx.db.patch(f.campaign.priceId, { amountMinor: 600_000, currency: "USD", feeDisclosure: "Changed fee", refundPolicyKey: "changed-policy" }));
  const replay = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "immutable-terms-replay" });
  expect(replay).toMatchObject({ attemptId: attempt.attemptId, replayed: true, terms: { amountMinor: 500_000, currency: "NGN", feeDisclosure: "Application processing fee", refundPolicyKey: "non-refundable", termsDigest: attempt.terms.termsDigest } });
  expect(JSON.stringify(replay.terms)).not.toMatch(/priceId|productId|attemptId/);
  const workspace = await f.guardian.query(listGuardianWorkspaceBySlugRef, { schoolSlug: "admissions-school" });
  expect(workspace.attempts[0]).toMatchObject({ reference: attempt.reference, terms: attempt.terms });
  await expect(f.guardian.action(initializeAttemptRef, { reference: attempt.reference, confirmedTermsDigest: "different-confirmed-terms" })).rejects.toThrow("Confirmed payment terms do not match");
  expect(await f.t.run((ctx) => ctx.db.get(attempt.attemptId))).toMatchObject({ state: "created", refundPolicySnapshot: "non-refundable" });
});

it("component-limits concurrent checkout creation without charging idempotent replays", async () => {
  const f = await fixture();
  const results = await Promise.allSettled(Array.from({ length: 6 }, (_, index) =>
    f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: `rate-attempt-${index}` }),
  ));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(6);
  const fulfilled = results.flatMap((result) => result.status === "fulfilled" ? [result.value as { attemptId: Id<"admissionsPurchaseAttempts"> }] : []);
  expect(new Set(fulfilled.map((attempt) => attempt.attemptId)).size).toBe(1);
  const firstAttempt = fulfilled[0];
  if (!firstAttempt) throw new Error("First checkout attempt was unexpectedly denied");
  await expect(f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "rate-attempt-new-client-key" })).resolves.toMatchObject({ attemptId: firstAttempt.attemptId, replayed: true });
  await expect(f.otherGuardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "other-guardian-attempt" })).resolves.toMatchObject({ replayed: false });
  const attempts = await f.t.run((ctx) => ctx.db.query("admissionsPurchaseAttempts").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).take(10));
  expect(attempts.filter((attempt) => attempt.guardianId !== undefined)).toHaveLength(2);
});

it("returns canonical apply links and rejects stale campaign draft overwrites", async () => {
  const f = await fixture();
  const published = (await f.staff.query(listCampaignsRef, { schoolId: f.schoolId, now: Date.now() }))[0];
  expect(published.applicationLink).toMatchObject({ version: "1", schoolSlug: "admissions-school", intakeSlug: "2026" });
  expect(published.applicationLink.href).toMatch(/\/s\/admissions-school\/i\/2026$/);
  const replacement = await f.staff.mutation(replacementCampaignRef, { schoolId: f.schoolId, programmeId: published.programmeId, intakeId: published.intakeId, productId: published.productId, schemaVersion: published.schemaVersion, fields: published.fields, requirements: published.requirements, declarationTitle: published.declarationTitle, declarationBody: published.declarationBody, declarationPurpose: published.declarationPurpose, amountMinor: published.amountMinor, currency: published.currency, refundPolicyKey: published.refundPolicyKey, feeDisclosure: published.feeDisclosure, effectiveFrom: Date.now() });
  const draft = (await f.staff.query(listCampaignsRef, { schoolId: f.schoolId, now: Date.now() })).find((item) => item.lifecycle === "draft");
  if (!draft) throw new Error("replacement draft missing");
  expect(draft.draftRevision).toBe(replacement.draftRevision);
  const editArgs = { schoolId: f.schoolId, programmeId: draft.programmeId, intakeId: draft.intakeId, formVersionId: draft.formVersionId, declarationVersionId: draft.declarationVersionId, productId: draft.productId, priceId: draft.priceId, programmeSlug: draft.programmeSlug, programmeName: "Primary updated", ...(draft.programmeDescription ? { programmeDescription: draft.programmeDescription } : {}), intakeSlug: draft.intakeSlug, intakeName: draft.intakeName, cycleLabel: draft.cycleLabel, opensAt: draft.opensAt, closesAt: draft.closesAt, schemaVersion: draft.schemaVersion, fields: draft.fields, requirements: draft.requirements, declarationTitle: draft.declarationTitle, declarationBody: draft.declarationBody, declarationPurpose: draft.declarationPurpose, productSlug: draft.productSlug, productName: draft.productName, amountMinor: draft.amountMinor, currency: draft.currency, refundPolicyKey: draft.refundPolicyKey, feeDisclosure: draft.feeDisclosure, effectiveFrom: draft.effectiveFrom, expectedDraftRevision: draft.draftRevision };
  const edited = await f.staff.mutation(editCampaignRef, editArgs);
  expect(edited.draftRevision).not.toBe(draft.draftRevision);
  await expect(f.staff.mutation(editCampaignRef, { ...editArgs, programmeName: "Stale overwrite" })).rejects.toThrow("CAMPAIGN_DRAFT_CONFLICT");
  await expect(f.staff.mutation(publishCampaignRef, { programmeId: draft.programmeId, intakeId: draft.intakeId, formVersionId: draft.formVersionId, declarationVersionId: draft.declarationVersionId, productId: draft.productId, priceId: draft.priceId, draftRevision: draft.draftRevision })).rejects.toThrow("CAMPAIGN_DRAFT_CONFLICT");
  const otherDraft = await f.staff.mutation(createCampaignRef, { schoolId: f.schoolId, programmeSlug: "secondary", programmeName: "Secondary", intakeSlug: "2027", intakeName: "2027 Intake", cycleLabel: draft.cycleLabel, opensAt: draft.opensAt, closesAt: draft.closesAt, schemaVersion: draft.schemaVersion, fields: draft.fields, requirements: draft.requirements, declarationTitle: draft.declarationTitle, declarationBody: draft.declarationBody, declarationPurpose: draft.declarationPurpose, productSlug: "secondary-slot", productName: "Secondary slot", amountMinor: draft.amountMinor, currency: draft.currency, refundPolicyKey: draft.refundPolicyKey, feeDisclosure: draft.feeDisclosure, effectiveFrom: draft.effectiveFrom });
  await expect(f.staff.mutation(editCampaignRef, { ...editArgs, priceId: otherDraft.priceId, expectedDraftRevision: edited.draftRevision })).rejects.toThrow("not found");
  expect((await f.staff.query(listCampaignsRef, { schoolId: f.schoolId, now: Date.now() })).find((item) => item.formVersionId === draft.formVersionId)?.programmeName).toBe("Primary updated");
});

it("publishes only the immutable campaign projection and deduplicates verified payment, entitlement, and application replays", async () => {
  const f = await fixture();
  const offering = await f.t.query(offeringRef, { schoolSlug: "admissions-school", intakeSlug: "2026", now: Date.now() });
  expect(offering).toMatchObject({ available: true, product: { slug: "application-slot" }, price: { amountMinor: 500_000, currency: "NGN" } });
  expect(JSON.stringify(offering)).not.toContain("storageId");

  const firstAttempt = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "same-purchase" }) as { attemptId: Id<"admissionsPurchaseAttempts">; reference: string; amountMinor: number; currency: string };
  const replayAttempt = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "same-purchase" });
  expect(replayAttempt).toMatchObject({ attemptId: firstAttempt.attemptId, reference: firstAttempt.reference, replayed: true });
  const paymentArgs = { schoolId: f.schoolId, purchaseAttemptId: firstAttempt.attemptId, provider: "paystack" as const, providerMode: "test" as const, providerEventId: "provider-event-1", eventType: "charge.success", bodyDigest: "payment-digest", amountMinor: firstAttempt.amountMinor, currency: firstAttempt.currency, receivedAt: Date.now() };
  const paid = await f.t.mutation(recordVerifiedPaymentRef, paymentArgs);
  const paidReplay = await f.t.mutation(recordVerifiedPaymentRef, paymentArgs);
  expect(paid.entitlementId).not.toBeNull();
  expect(paidReplay).toMatchObject({ entitlementId: paid.entitlementId, replayed: true, processed: true });
  expect(await f.t.run((ctx) => ctx.db.query("admissionsEntitlements").withIndex("by_source_purchase_attempt", (q) => q.eq("sourcePurchaseAttemptId", firstAttempt.attemptId)).collect())).toHaveLength(1);
  if (!paid.entitlementId) throw new Error("Expected entitlement");
  const application = await f.guardian.mutation(createApplicationRef, { entitlementId: paid.entitlementId });
  const applicationReplay = await f.guardian.mutation(createApplicationRef, { entitlementId: paid.entitlementId });
  expect(applicationReplay).toMatchObject({ applicationId: application.applicationId, replayed: true });
  await expect(f.otherGuardian.mutation(createApplicationRef, { entitlementId: paid.entitlementId })).rejects.toThrow("not found");

  const mismatchAttempt = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "amount-mismatch" }) as { attemptId: Id<"admissionsPurchaseAttempts"> };
  const mismatch = await f.t.mutation(recordVerifiedPaymentRef, { ...paymentArgs, purchaseAttemptId: mismatchAttempt.attemptId, providerEventId: "provider-event-2", bodyDigest: "other-digest", amountMinor: 1 });
  expect(mismatch).toMatchObject({ entitlementId: null, processed: false });
  expect(await f.t.run((ctx) => ctx.db.query("admissionsEntitlements").withIndex("by_source_purchase_attempt", (q) => q.eq("sourcePurchaseAttemptId", mismatchAttempt.attemptId)).unique())).toBeNull();
  const successAfterConflict = await f.t.mutation(recordVerifiedPaymentRef, { ...paymentArgs, purchaseAttemptId: mismatchAttempt.attemptId, providerEventId: "provider-event-after-conflict", bodyDigest: "conflict-success-digest" });
  expect(successAfterConflict).toMatchObject({ state: "manual_attention", entitlementId: null });
  await f.t.run((ctx) => ctx.db.patch(mismatchAttempt.attemptId, { state: "failed", failureCode: "TEST_RESOLVED" }));

  const liveAttempt = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "live-event-identity" });
  await f.t.run((ctx) => ctx.db.patch(liveAttempt.attemptId, { providerMode: "live" }));
  const livePaid = await f.t.mutation(recordVerifiedPaymentRef, { ...paymentArgs, purchaseAttemptId: liveAttempt.attemptId, providerMode: "live", bodyDigest: "live-payment-digest" });
  expect(livePaid).toMatchObject({ replayed: false, processed: true, state: "paid" });
  expect(livePaid.eventId).not.toBe(paid.eventId);
});







it("persists safe initialization and verification recovery states", async () => {
  const priorKey = process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY;
  process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY = "admissions-recovery-encryption-key";
  const f = await fixture();
  const ambiguous = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "initialization-unavailable" });
  await expect(f.guardian.action(initializeAttemptRef, { reference: ambiguous.reference, confirmedTermsDigest: ambiguous.terms.termsDigest })).rejects.toThrow("Checkout is unavailable");
  expect(await f.t.run((ctx) => ctx.db.get(ambiguous.attemptId))).toMatchObject({ state: "created" });

  await f.t.run((ctx) => ctx.db.insert("schoolBillingSettings", { schoolId: f.schoolId, invoicePrefix: "INV", defaultCurrency: "NGN", defaultDueDays: 7, preferredProvider: "paystack", paymentProviderMode: "test", allowManualPayments: true, allowOnlinePayments: true, createdAt: Date.now(), updatedAt: Date.now(), updatedBy: f.staffUserId }));
  await f.t.mutation(internal.functions.billingProviders.saveSchoolPaystackGatewayConfigInternal, { schoolId: f.schoolId, userId: f.staffUserId, mode: "test", publicKey: "pk_test", secretKey: "sk_test_secret" });
  await f.t.mutation(internal.functions.billingProviders.markSchoolPaystackGatewayConfigReadyInternal, { schoolId: f.schoolId, mode: "test", userId: f.staffUserId, successMessage: "ready" });
  const initializationFailure = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("raw provider transport detail"));
  await expect(f.guardian.action(initializeAttemptRef, { reference: ambiguous.reference, confirmedTermsDigest: ambiguous.terms.termsDigest })).rejects.toThrow("requires review");
  initializationFailure.mockRestore();
  expect(await f.t.run((ctx) => ctx.db.get(ambiguous.attemptId))).toMatchObject({ state: "manual_attention", failureCode: "PAYMENT_INITIALIZATION_REVIEW_REQUIRED" });
  const recoveredVerification = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ status: true, data: { id: 98, status: "success", reference: ambiguous.reference, amount: ambiguous.amountMinor, currency: ambiguous.currency } }), { status: 200, headers: { "content-type": "application/json" } }));
  await expect(f.guardian.action(verifyReturnRef, { reference: ambiguous.reference })).resolves.toMatchObject({ state: "paid", entitlementId: expect.any(String) });
  recoveredVerification.mockRestore();

  const rejected = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "initialization-rejected" });
  const rejection = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ status: false, message: "provider detail must not escape" }), { status: 400, headers: { "content-type": "application/json" } }));
  await expect(f.guardian.action(initializeAttemptRef, { reference: rejected.reference, confirmedTermsDigest: rejected.terms.termsDigest })).rejects.toThrow("initialization was declined");
  rejection.mockRestore();
  expect(await f.t.run((ctx) => ctx.db.get(rejected.attemptId))).toMatchObject({ state: "failed", failureCode: "PAYMENT_INITIALIZATION_REJECTED" });

  const pending = await f.guardian.mutation(createAttemptRef, { schoolSlug: "admissions-school", productSlug: "application-slot", idempotencyKey: "verification-pending" });
  let providerStatus = "pending";
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => init?.method === "POST"
    ? new Response(JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.test/pending", access_code: "pending" } }), { status: 200, headers: { "content-type": "application/json" } })
    : new Response(JSON.stringify({ status: true, data: { id: 99, status: providerStatus, reference: pending.reference, amount: pending.amountMinor, currency: pending.currency } }), { status: 200, headers: { "content-type": "application/json" } }));
  try {
    await f.guardian.action(initializeAttemptRef, { reference: pending.reference, confirmedTermsDigest: pending.terms.termsDigest });
    await expect(f.guardian.action(verifyReturnRef, { reference: pending.reference })).resolves.toMatchObject({ state: "verification_pending", entitlementId: null });
    expect(await f.t.run((ctx) => ctx.db.get(pending.attemptId))).toMatchObject({ state: "verification_pending", failureCode: "PAYMENT_VERIFICATION_PENDING" });
    providerStatus = "abandoned";
    await expect(f.guardian.action(verifyReturnRef, { reference: pending.reference })).resolves.toMatchObject({ state: "failed", entitlementId: null });
    expect(await f.t.run((ctx) => ctx.db.get(pending.attemptId))).toMatchObject({ state: "failed", failureCode: "PAYMENT_VERIFICATION_FAILED" });
    providerStatus = "success";
    await expect(f.guardian.action(verifyReturnRef, { reference: pending.reference })).resolves.toMatchObject({ state: "paid", entitlementId: expect.any(String) });
  } finally {
    fetchMock.mockRestore();
    if (priorKey === undefined) delete process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY;
    else process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY = priorKey;
  }
}, 15_000);




it("fails closed when requested entry is missing from an otherwise complete draft", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "missing-requested-entry");
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "missing-entry-save", profile: { firstName: "Ada", lastName: "Okafor", dateOfBirth: Date.UTC(2019, 1, 2) }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Learning" }] });
  await expect(f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "missing-entry-submit", signerName: "Grace Okafor", signerRelationship: "Mother", declarationAccepted: true })).rejects.toThrow("requested entry");
});

it("handles draft replay/conflict, immutable resubmission snapshots, and correction scopes", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f);
  const profile = { firstName: "Ada", lastName: "Okafor", dateOfBirth: Date.UTC(2019, 1, 2), gender: "Female" };
  const save = await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "draft-save-001", requestedEntryLabel: "Primary 1", profile, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Learning" }] });
  expect(save).toEqual({ draftVersion: 1, replayed: false });
  expect(await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "draft-save-001", requestedEntryLabel: "Primary 1", profile, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Learning" }] })).toEqual({ draftVersion: 1, replayed: true });
  await expect(f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "draft-save-002", answers: [] })).rejects.toThrow("current version is 1");
  const submitted = await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "submission-001", signerName: "Grace Okafor", signerRelationship: "Mother", declarationAccepted: true });
  const snapshotBefore = await f.t.run((ctx) => ctx.db.get(submitted.snapshotId));
  expect(await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "submission-001", signerName: "Grace Okafor", signerRelationship: "Mother", declarationAccepted: true })).toMatchObject({ snapshotId: submitted.snapshotId, replayed: true });
  await expect(f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 1, mutationKey: "draft-save-003", answers: [] })).rejects.toThrow("locked");
  await f.staff.mutation(startReviewRef, { schoolId: f.schoolId, applicationId: application.applicationId });
  await f.staff.mutation(requestChangesRef, { schoolId: f.schoolId, applicationId: application.applicationId, fieldKeys: ["reason"], requirementIds: [], reasonCode: "CLARIFY", guardianMessage: "Please clarify the reason." });
  await expect(f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 1, mutationKey: "draft-save-004", profile, answers: [] })).rejects.toThrow("requested corrections");
  await expect(f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "unchanged-correction-submit", signerName: "Grace Okafor", signerRelationship: "Mother", declarationAccepted: true })).rejects.toThrow("Update requested items");
  const unchangedSave = await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 1, mutationKey: "unchanged-correction-save", answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Learning" }] });
  await expect(f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: unchangedSave.draftVersion, submissionKey: "unchanged-correction-resubmit", signerName: "Grace Okafor", signerRelationship: "Mother", declarationAccepted: true })).rejects.toThrow("Update requested items");
  expect(await f.guardian.query(getDraftRef, { applicationId: application.applicationId })).toMatchObject({ correction: { unchangedFieldKeys: ["reason"], unchangedRequirementIds: [] } });
  const correction = await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: unchangedSave.draftVersion, mutationKey: "draft-save-005", answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Updated reason" }] });
  expect(await f.guardian.query(getDraftRef, { applicationId: application.applicationId })).toMatchObject({ correction: { unchangedFieldKeys: [] } });
  const resubmitted = await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: correction.draftVersion, submissionKey: "submission-002", signerName: "Grace Okafor", signerRelationship: "Mother", declarationAccepted: true });
  expect(resubmitted.revision).toBe(2);
  expect(await f.t.run((ctx) => ctx.db.get(submitted.snapshotId))).toEqual(snapshotBefore);
  expect(await f.t.run((ctx) => ctx.db.query("admissionsSubmissionSnapshots").withIndex("by_application_and_revision", (q) => q.eq("applicationId", application.applicationId)).collect())).toHaveLength(2);
});

it("requires a newer requested document version before resubmission", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "replacement-required");
  const document = await addRequiredDocument(f, application.applicationId, "replacement-required");
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "replacement-draft", requestedEntryLabel: "Primary 1", profile: { firstName: "Ada", lastName: "Eze", dateOfBirth: Date.UTC(2019, 1, 1) }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "School fit" }] });
  await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "replacement-submit-one", signerName: "Parent Eze", signerRelationship: "Parent", declarationAccepted: true });
  await f.staff.mutation(requestChangesRef, { schoolId: f.schoolId, applicationId: application.applicationId, fieldKeys: [], requirementIds: [document.requirementId], reasonCode: "REPLACE_DOCUMENT", guardianMessage: "Upload a newer identity document." });
  expect(await f.guardian.query(getDraftRef, { applicationId: application.applicationId })).toMatchObject({ correction: { unchangedFieldKeys: [], unchangedRequirementIds: [document.requirementId] } });
  await expect(f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "replacement-submit-two", signerName: "Parent Eze", signerRelationship: "Parent", declarationAccepted: true })).rejects.toThrow("Complete required items");
  await f.t.run(async (ctx) => {
    const applicationRow = await ctx.db.get(application.applicationId);
    if (!applicationRow) throw new Error("Application missing");
    const storageId = await ctx.storage.store(new Blob(["new identity evidence"], { type: "application/pdf" }));
    await ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId: application.applicationId, requirementId: document.requirementId, category: "identity", documentKey: "replacement-required-v2", storageId, fileName: "replacement-v2.pdf", mimeType: "application/pdf", byteSize: 21, sha256: "replacement-v2-digest", version: 2, state: "uploaded", sensitivity: "personal", uploadedByGuardianId: applicationRow.guardianId, retentionHold: false, createdAt: Date.now(), updatedAt: Date.now() });
  });
  expect(await f.guardian.query(getDraftRef, { applicationId: application.applicationId })).toMatchObject({ correction: { unchangedRequirementIds: [] } });
  await expect(f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "replacement-submit-three", signerName: "Parent Eze", signerRelationship: "Parent", declarationAccepted: true })).resolves.toMatchObject({ revision: 2 });
});


it("atomically turns a needs-replacement document review into a guardian correction", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "document-review-correction");
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "document-review-save", requestedEntryLabel: "Primary 1", profile: { firstName: "Ada", lastName: "Eze", dateOfBirth: Date.UTC(2019, 1, 1) }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Fit" }] });
  await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "document-review-submit", signerName: "Parent Eze", signerRelationship: "Parent", declarationAccepted: true });
  const documentKey = "replacement-document";
  const requirementId = await f.t.run(async (ctx) => { const now = Date.now(); const requirementId = await ctx.db.insert("admissionsDocumentRequirements", { schoolId: f.schoolId, formVersionId: f.campaign.formVersionId, requirementKey: "replacement", category: "identity", label: "Identity document", requiredMode: "optional", acceptedMimeTypes: ["application/pdf"], maxBytes: 1000, maxFiles: 1, sensitivity: "personal", purpose: "Identity review", order: 2, createdAt: now, updatedAt: now }); const applicationRow = await ctx.db.get(application.applicationId); if (!applicationRow) throw new Error("application missing"); const storageId = await ctx.storage.store(new Blob(["document"])); await ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId: application.applicationId, requirementId, category: "identity", documentKey, storageId, fileName: "identity.pdf", mimeType: "application/pdf", byteSize: 8, sha256: "digest", version: 1, state: "uploaded", sensitivity: "personal", uploadedByGuardianId: applicationRow.guardianId, retentionHold: false, createdAt: now, updatedAt: now }); return requirementId; });
  await f.staff.mutation(documentReviewRef, { schoolId: f.schoolId, documentKey, result: "needs_replacement", reasonCode: "BLURRY", guardianMessage: "Please upload a clearer copy." });
  expect(await f.guardian.query(getDraftRef, { applicationId: application.applicationId })).toMatchObject({ state: "changes_requested", correction: { requirementIds: [requirementId], unchangedRequirementIds: [requirementId], reasonCode: "CHANGES_REQUESTED", message: "Please upload a clearer copy." }, safeMessages: ["Please upload a clearer copy."] });
});

it("resumes primary contact and bound definitions and enforces every mutable core correction scope", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "complete-resume");
  await f.guardian.mutation(saveDraftRef, {
    applicationId: application.applicationId,
    expectedVersion: 0,
    mutationKey: "complete-resume-save",
    requestedEntryLabel: "Primary 1",
    profile: { firstName: "Kosi", lastName: "Nwosu", dateOfBirth: Date.UTC(2019, 4, 2) },
    primaryContact: { fullName: "Ada Nwosu", relationship: "Mother", email: "ada@example.test", phone: "+2348000000000", address: "Lagos" },
    answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Community" }],
  });
  await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "complete-resume-submit", signerName: "Ada Nwosu", signerRelationship: "Mother", declarationAccepted: true });
  await f.staff.mutation(requestChangesRef, { schoolId: f.schoolId, applicationId: application.applicationId, fieldKeys: ["profile", "primaryContact", "requestedEntryLabel"], requirementIds: [], reasonCode: "CORE_DETAILS", guardianMessage: "Please update the core details." });
  const resumed = await f.guardian.query(getDraftRef, { applicationId: application.applicationId });
  expect(resumed).toMatchObject({
    state: "changes_requested",
    requestedEntryLabel: "Primary 1",
    primaryContact: { fullName: "Ada Nwosu", relationship: "Mother", email: "ada@example.test", phone: "+2348000000000", address: "Lagos" },
    form: { version: 1, schemaVersion: "1", status: "published", fields: [{ fieldKey: "reason" }] },
    declaration: { version: 1, title: "Declaration", body: "I confirm this application is accurate.", status: "published" },
    correction: { fieldKeys: ["profile", "primaryContact", "requestedEntryLabel"], requirementIds: [], unchangedFieldKeys: ["profile", "primaryContact", "requestedEntryLabel"], unchangedRequirementIds: [], reasonCode: "CHANGES_REQUESTED", message: "Please update the core details." },
  });
  const storedCorrection = await f.t.run((ctx) => ctx.db.query("admissionsReviewEvents").withIndex("by_application_and_created_at", (q) => q.eq("applicationId", application.applicationId)).order("desc").first());
  expect(storedCorrection?.reasonCode).toBe("CORE_DETAILS");
  await expect(f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 1, mutationKey: "outside-core-scope", answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Not allowed" }] })).rejects.toThrow("requested corrections");
  await expect(f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 1, mutationKey: "all-core-scope", requestedEntryLabel: "Primary 2", profile: { firstName: "Kosi", lastName: "Nwosu", dateOfBirth: Date.UTC(2019, 4, 2), preferredName: "K" }, primaryContact: { fullName: "Adaobi Nwosu", relationship: "Mother", email: "adaobi@example.test" }, answers: [] })).resolves.toMatchObject({ draftVersion: 2 });
  expect(await f.guardian.query(getDraftRef, { applicationId: application.applicationId })).toMatchObject({ requestedEntryLabel: "Primary 2", profile: { preferredName: "K" }, primaryContact: { fullName: "Adaobi Nwosu", email: "adaobi@example.test" }, correction: { unchangedFieldKeys: [] } });
});

it("projects legacy two-word first names without rewriting drafts or immutable snapshots", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "legacy-name-read");
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "legacy-name-save", requestedEntryLabel: "Primary 1", profile: { firstName: "Mary Anne", lastName: "Van Dyke", dateOfBirth: Date.UTC(2019, 4, 2) }, primaryContact: { fullName: "Grace Helen Van Anthony", firstName: "Grace Helen", lastName: "Van Anthony", relationship: "Mother", email: "grace@example.test" }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Community" }] });
  const legacyProfile = await f.t.run(async ctx => {
    const profile = await ctx.db.query("admissionsApplicantProfiles").withIndex("by_application", q => q.eq("applicationId", application.applicationId)).unique();
    const contact = await ctx.db.query("admissionsApplicationContacts").withIndex("by_application_and_is_primary", q => q.eq("applicationId", application.applicationId).eq("isPrimary", true)).unique();
    if (!profile || !contact) throw new Error("Missing draft details");
    await ctx.db.patch(profile._id, { firstName: "Mary Anne", middleName: undefined });
    await ctx.db.patch(contact._id, { firstName: "Grace Helen", middleName: undefined });
    return await ctx.db.get(profile._id);
  });
  expect(await f.guardian.query(getDraftRef, { applicationId: application.applicationId })).toMatchObject({ profile: { firstName: "Mary", middleName: "Anne", lastName: "Van Dyke" }, primaryContact: { firstName: "Grace", middleName: "Helen", lastName: "Van Anthony" } });
  expect(await f.t.run(ctx => ctx.db.query("admissionsApplicantProfiles").withIndex("by_application", q => q.eq("applicationId", application.applicationId)).unique())).toEqual(legacyProfile);
  const submitted = await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "legacy-name-submit", signerName: "Grace Helen Van Anthony", signerRelationship: "Mother", declarationAccepted: true });
  const snapshotBefore = await f.t.run(ctx => ctx.db.query("admissionsSubmissionSnapshotItems").withIndex("by_snapshot_and_item_key", q => q.eq("snapshotId", submitted.snapshotId)).collect());
  expect(await f.staff.query(getApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId })).toMatchObject({ profile: { firstName: "Mary", middleName: "Anne", lastName: "Van Dyke" }, primaryContact: { firstName: "Grace", middleName: "Helen", lastName: "Van Anthony" } });
  expect(await f.t.run(ctx => ctx.db.query("admissionsSubmissionSnapshotItems").withIndex("by_snapshot_and_item_key", q => q.eq("snapshotId", submitted.snapshotId)).collect())).toEqual(snapshotBefore);
});


it.each(["Yes", "No"])("keeps sensitive-dependent correction options behind the audited reveal (%s)", async answer => {
  const f = await fixture();
  const { application } = await paidApplication(f, "private-options");
  const args = { schoolId: f.schoolId, applicationId: application.applicationId };
  const requirementId = await f.t.run(async ctx => {
    const now = Date.now();
    const conditionJson = JSON.stringify({ fieldKey: "medical-note", operator: "equals", value: "Yes" });
    await ctx.db.insert("admissionsFormFields", { schoolId: f.schoolId, formVersionId: f.campaign.formVersionId, fieldKey: "medical-note", sectionKey: "health", kind: "text", label: "Medical note", requiredMode: "optional", dataClass: "highly_sensitive", purpose: "Applicant support", validationJson: "{}", order: 2, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("admissionsFormFields", { schoolId: f.schoolId, formVersionId: f.campaign.formVersionId, fieldKey: "support", sectionKey: "health", kind: "text", label: "Support", requiredMode: "conditional", conditionalRuleJson: conditionJson, dataClass: "highly_sensitive", purpose: "Applicant support", validationJson: "{}", order: 3, status: "active", createdAt: now, updatedAt: now });
    return ctx.db.insert("admissionsDocumentRequirements", { schoolId: f.schoolId, formVersionId: f.campaign.formVersionId, requirementKey: "medical-report", category: "medical", label: "Medical report", requiredMode: "conditional", conditionJson, acceptedMimeTypes: ["application/pdf"], maxBytes: 100_000, maxFiles: 1, sensitivity: "highly_sensitive", purpose: "Applicant support", order: 2, createdAt: now, updatedAt: now });
  });
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "staff-detail-save", requestedEntryLabel: "Primary 1", profile: { firstName: "Zara", lastName: "Bello", dateOfBirth: Date.UTC(2019, 5, 1) }, primaryContact: { fullName: "Musa Bello", relationship: "Father", email: "musa@example.test" }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "School community" }, { fieldKey: "medical-note", valueType: "string", serializedValue: answer }, { fieldKey: "support", valueType: "string", serializedValue: "Details" }] });
  if (answer === "Yes") await f.t.run(async ctx => {
    const storedApplication = await ctx.db.get(application.applicationId);
    if (!storedApplication) throw new Error("application missing");
    const sensitiveStorageId = await ctx.storage.store(new Blob(["sensitive"], { type: "application/pdf" }));
    const now = Date.now();
    await ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId: application.applicationId, requirementId, category: "medical", documentKey: "opaque-sensitive-document", storageId: sensitiveStorageId, fileName: "medical.pdf", mimeType: "application/pdf", byteSize: 9, sha256: "sensitive-digest", version: 1, state: "uploaded", sensitivity: "highly_sensitive", uploadedByGuardianId: storedApplication.guardianId, retentionHold: false, createdAt: now, updatedAt: now });
  });
  await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "staff-detail-submit", signerName: "Musa Bello", signerRelationship: "Father", declarationAccepted: true });
  const hidden = { ready: false, acceptanceReady: false, blockers: ["SENSITIVE_REVIEW_REQUIRED"] };
  expect((await f.limited.query(reviewStateRef, args)).readiness).toEqual(hidden);
  const basic = await f.limited.query(workflowRef, args);
  expect(basic.fieldKeys).toEqual(["profile", "primaryContact", "requestedEntryLabel", "reason", "medical-note"]);
  expect(basic.questions.map((q: { fieldKey: string }) => q.fieldKey)).toEqual(["reason", "medical-note"]);
  expect(basic.requirements).toEqual([]);
  const request = { ...args, fieldKeys: ["support"], requirementIds: [], reasonCode: "CHECK", guardianMessage: "Please clarify." };
  await expect(f.freshStaff.mutation(requestChangesRef, request)).rejects.toThrow("Correction field");
  await expect(f.freshStaff.mutation(requestChangesRef, { ...request, fieldKeys: [], requirementIds: [requirementId] })).rejects.toThrow("Correction requirement");
  const { workflow, revealAuditId } = await f.freshStaff.mutation(revealSensitiveApplicationDetailRef, { ...args, reason: "Review support" });
  expect((await f.staff.query(reviewStateRef, { ...args, revealAuditId })).readiness).toEqual(hidden);
  const { readiness } = await f.freshStaff.query(reviewStateRef, { ...args, revealAuditId });
  expect(readiness.blockers).toEqual(answer === "Yes" ? ["DOCUMENT_REVIEW_PENDING:medical-report"] : []);
  expect(readiness.ready).toBe(answer === "No");
  expect(workflow.fieldKeys.includes("support")).toBe(answer === "Yes");
  expect(workflow.requirements).toHaveLength(answer === "Yes" ? 1 : 0);
  await expect(f.staff.mutation(requestChangesRef, { ...request, revealAuditId })).rejects.toThrow("Fresh authentication");
  const result = f.freshStaff.mutation(requestChangesRef, { ...request, requirementIds: [requirementId], revealAuditId });
  if (answer === "Yes") await expect(result).resolves.toBeNull();
  else await expect(result).rejects.toThrow("Correction requirement");

  vi.useFakeTimers();
  try {
    const authenticatedAt = Date.now() - 299_000;
    const reviewer = f.t.withIdentity({ tokenIdentifier: "test|admissions-staff", subject: "admissions-staff", issuer: "test", authenticatedAt });
    const reveal = await reviewer.mutation(revealSensitiveApplicationDetailRef, { ...args, reason: "Check readiness" });
    const reviewArgs = { ...args, revealAuditId: reveal.revealAuditId };
    const lease = () => f.t.run(ctx => ctx.db.query("admissionsRevealLeases").withIndex("by_audit", q => q.eq("auditId", reveal.revealAuditId)).unique());
    expect((await lease())?.expiresAt).toBe(authenticatedAt + 300_001);
    expect((await reviewer.query(reviewStateRef, reviewArgs)).readiness).toEqual(readiness);
    await vi.advanceTimersByTimeAsync(1_002);
    await f.t.finishInProgressScheduledFunctions();
    expect(await lease()).toBeNull();
    expect((await reviewer.query(reviewStateRef, reviewArgs)).readiness).toEqual(hidden);
    expect(await f.t.run(ctx => ctx.db.get(reveal.revealAuditId))).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("returns separate immutable basic and audited sensitive staff detail without storage IDs", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "staff-detail");
  const definitions = await f.t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.patch(f.campaign.formVersionId, { version: 7 });
    await ctx.db.insert("admissionsFormFields", { schoolId: f.schoolId, formVersionId: f.campaign.formVersionId, fieldKey: "medical-note", sectionKey: "health", kind: "text", label: "Medical note", requiredMode: "optional", dataClass: "highly_sensitive", purpose: "Applicant support", validationJson: "{}", order: 2, status: "active", createdAt: now, updatedAt: now });
    const basicRequirementId = await ctx.db.insert("admissionsDocumentRequirements", { schoolId: f.schoolId, formVersionId: f.campaign.formVersionId, requirementKey: "school-report", category: "academic", label: "School report", requiredMode: "optional", acceptedMimeTypes: ["application/pdf"], maxBytes: 100_000, maxFiles: 1, sensitivity: "personal", purpose: "Academic review", order: 1, createdAt: now, updatedAt: now });
    const sensitiveRequirementId = await ctx.db.insert("admissionsDocumentRequirements", { schoolId: f.schoolId, formVersionId: f.campaign.formVersionId, requirementKey: "medical-report", category: "medical", label: "Medical report", requiredMode: "optional", acceptedMimeTypes: ["application/pdf"], maxBytes: 100_000, maxFiles: 1, sensitivity: "highly_sensitive", purpose: "Applicant support", order: 2, createdAt: now, updatedAt: now });
    return { basicRequirementId, sensitiveRequirementId };
  });
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "staff-detail-save", requestedEntryLabel: "Primary 1", profile: { firstName: "Zara", lastName: "Bello", dateOfBirth: Date.UTC(2019, 5, 1) }, primaryContact: { fullName: "Musa Bello", relationship: "Father", email: "musa@example.test" }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "School community" }, { fieldKey: "medical-note", valueType: "string", serializedValue: "Sensitive note" }] });
  await f.t.run(async (ctx) => {
    const now = Date.now();
    const storedApplication = await ctx.db.get(application.applicationId);
    if (!storedApplication) throw new Error("application missing");
    const basicStorageId = await ctx.storage.store(new Blob(["basic"], { type: "application/pdf" }));
    const sensitiveStorageId = await ctx.storage.store(new Blob(["sensitive"], { type: "application/pdf" }));
    await ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId: application.applicationId, requirementId: definitions.basicRequirementId, category: "academic", documentKey: "opaque-basic-document", storageId: basicStorageId, fileName: "report.pdf", mimeType: "application/pdf", byteSize: 5, sha256: "basic-digest", version: 1, state: "uploaded", sensitivity: "personal", uploadedByGuardianId: storedApplication.guardianId, retentionHold: false, createdAt: now, updatedAt: now });
    await ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId: application.applicationId, requirementId: definitions.sensitiveRequirementId, category: "medical", documentKey: "opaque-sensitive-document", storageId: sensitiveStorageId, fileName: "medical.pdf", mimeType: "application/pdf", byteSize: 9, sha256: "sensitive-digest", version: 1, state: "uploaded", sensitivity: "highly_sensitive", uploadedByGuardianId: storedApplication.guardianId, retentionHold: false, createdAt: now, updatedAt: now });
  });
  await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "staff-detail-submit", signerName: "Musa Bello", signerRelationship: "Father", declarationAccepted: true });
  const basic = await f.limited.query(getApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId });
  expect(basic).toMatchObject({ context: { currentRevision: 1, formVersionNumber: 7, intakeName: "2026 Intake", programmeName: "Primary" }, profile: { firstName: "Zara", lastName: "Bello" }, primaryContact: { fullName: "Musa Bello", email: "musa@example.test" }, requestedEntryLabel: "Primary 1", answers: [{ fieldKey: "reason", serializedValue: "School community" }], documents: [{ documentKey: "opaque-basic-document", fileName: "report.pdf" }] });
  expect(JSON.stringify(basic)).not.toContain("storageId");
  expect(JSON.stringify(basic)).not.toContain("basic-digest");
  expect(JSON.stringify(basic)).not.toContain("Sensitive note");
  await expect(f.limited.mutation(revealSensitiveApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId, reason: "Review health support" })).rejects.toThrow("capability");
  await expect(f.staff.mutation(revealSensitiveApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId, reason: "Review health support" })).rejects.toThrow("Fresh authentication");
  const sensitive = await f.freshStaff.mutation(revealSensitiveApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId, reason: "Review health support" });
  expect(sensitive).toMatchObject({ answers: [{ fieldKey: "medical-note", serializedValue: "Sensitive note" }], documents: [{ documentKey: "opaque-sensitive-document", fileName: "medical.pdf" }] });
  expect(JSON.stringify(sensitive)).not.toContain("storageId");
  expect(JSON.stringify(sensitive)).not.toContain("sensitive-digest");

  expect(await f.limited.mutation(documentAccessRef, { schoolId: f.schoolId, documentKey: "opaque-basic-document", action: "view", reason: "Application review" })).toEqual({ status: "unavailable" });
  const permissionAudit = await f.t.run(async (ctx) => {
    const document = await ctx.db.query("admissionsDocuments").withIndex("by_document_key", (q) => q.eq("documentKey", "opaque-basic-document")).unique();
    if (!document) throw new Error("document missing");
    return await ctx.db.query("admissionsDocumentAccessAudits").withIndex("by_document_and_created_at", (q) => q.eq("documentId", document._id)).unique();
  });
  expect(permissionAudit).toMatchObject({ actorKind: "staff", actorUserId: f.limitedUserId, outcome: "denied", reason: "PERMISSION_DENIED" });
  expect(await f.staff.mutation(documentAccessRef, { schoolId: f.otherSchoolId, documentKey: "opaque-basic-document", action: "view", reason: "Cross-tenant request" })).toEqual({ status: "unavailable" });
  expect(await f.t.mutation(documentAccessRef, { schoolId: f.schoolId, documentKey: "opaque-basic-document", action: "view", reason: "Unauthenticated request" })).toEqual({ status: "unavailable" });
  const deniedAuditCount = await f.t.run(async (ctx) => {
    const document = await ctx.db.query("admissionsDocuments").withIndex("by_document_key", (q) => q.eq("documentKey", "opaque-basic-document")).unique();
    if (!document) throw new Error("document missing");
    return (await ctx.db.query("admissionsDocumentAccessAudits").withIndex("by_document_and_created_at", (q) => q.eq("documentId", document._id)).take(10)).length;
  });
  expect(deniedAuditCount).toBe(1);

  const basicGrant = await f.staff.mutation(documentAccessRef, { schoolId: f.schoolId, documentKey: "opaque-basic-document", action: "view", reason: "Application review" }) as { status: "available"; url: string };
  expect(basicGrant.url).toMatch(/^\/api\/admissions\/documents\/[a-f0-9]{64}$/);
  expect(basicGrant.url).not.toMatch(/opaque-basic-document|convex\.cloud|api\/storage/);
  const basicToken = basicGrant.url.split("/").at(-1) ?? "";
  expect(await f.limited.mutation(consumeStaffDocumentAccessGrantRef, { token: basicToken })).toEqual({ status: "unavailable" });
  expect(await f.staff.mutation(consumeStaffDocumentAccessGrantRef, { token: basicToken })).toMatchObject({ status: "available", fileName: "report.pdf", action: "view" });
  expect(await f.staff.mutation(consumeStaffDocumentAccessGrantRef, { token: basicToken })).toEqual({ status: "unavailable" });
  expect(await f.staff.mutation(documentAccessRef, { schoolId: f.schoolId, documentKey: "opaque-sensitive-document", action: "view", reason: "Sensitive application review" })).toEqual({ status: "unavailable" });
  const freshStaff = f.t.withIdentity({ tokenIdentifier: "test|admissions-staff", subject: "admissions-staff", issuer: "test", authenticatedAt: Date.now() });
  const sensitiveGrant = await freshStaff.mutation(documentAccessRef, { schoolId: f.schoolId, documentKey: "opaque-sensitive-document", action: "download", reason: "Sensitive application review" }) as { status: "available"; url: string };
  expect(await freshStaff.mutation(consumeStaffDocumentAccessGrantRef, { token: sensitiveGrant.url.split("/").at(-1) ?? "" })).toMatchObject({ status: "available", fileName: "medical.pdf", action: "download" });
  expect(await f.t.run((ctx) => ctx.db.query("admissionsAuditEvents").withIndex("by_school_and_action_and_created_at", (q) => q.eq("schoolId", f.schoolId).eq("action", "application.reveal_sensitive")).unique())).toMatchObject({ applicationId: application.applicationId, actorUserId: f.staffUserId });

  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.campaign.intakeId, { schoolId: f.otherSchoolId, name: "Private intake" });
    await ctx.db.patch(f.campaign.programmeId, { schoolId: f.otherSchoolId, name: "Private programme" });
    await ctx.db.patch(f.campaign.formVersionId, { schoolId: f.otherSchoolId, version: 99 });
  });
  await expect(f.limited.query(getApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId })).resolves.toMatchObject({
    context: { currentRevision: 1, formVersionNumber: null, intakeName: null, programmeName: null },
  });
});

it("versions evaluations and enforces ready, waitlist, resume, and manager reopen transitions", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "decision-workflow");
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "decision-workflow-save", requestedEntryLabel: "Primary 1", profile: { firstName: "Ada", lastName: "Eze", dateOfBirth: Date.UTC(2019, 1, 1) }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "School fit" }] });
  const submitted = await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "decision-workflow-submit", signerName: "Parent Eze", signerRelationship: "Parent", declarationAccepted: true });
  await expect(f.freshStaff.mutation(decisionRef, { schoolId: f.schoolId, applicationId: application.applicationId, state: "accepted", reasonCode: "EARLY", guardianMessage: "Accepted." })).rejects.toThrow("transition");
  await f.staff.mutation(startReviewRef, { schoolId: f.schoolId, applicationId: application.applicationId });
  expect((await f.staff.query(reviewStateRef, { schoolId: f.schoolId, applicationId: application.applicationId })).decision).toMatchObject({ state: "in_evaluation", version: 1, snapshotId: submitted.snapshotId });
  await f.t.run((ctx) => ctx.db.patch(application.applicationId, { financialHoldAt: Date.now(), financialHoldReason: "TEST_HOLD" }));
  await expect(f.staff.mutation(markReadyRef, { schoolId: f.schoolId, applicationId: application.applicationId })).rejects.toThrow("FINANCIAL_HOLD");
  await f.t.run((ctx) => ctx.db.patch(application.applicationId, { financialHoldAt: undefined, financialHoldReason: undefined }));
  await expect(f.staff.mutation(evaluationRef, { schoolId: f.schoolId, applicationId: application.applicationId, type: "interview", state: "completed", resultCode: "PASS" })).rejects.toThrow("scheduled");
  await expect(f.staff.mutation(evaluationRef, { schoolId: f.schoolId, applicationId: application.applicationId, type: "interview", state: "scheduled", scheduledAt: Date.now() + 10_000, notes: "internal evaluation note" })).resolves.toMatchObject({ version: 1 });
  await expect(f.staff.mutation(markReadyRef, { schoolId: f.schoolId, applicationId: application.applicationId })).rejects.toThrow("EVALUATION_PENDING");
  await expect(f.staff.mutation(evaluationRef, { schoolId: f.schoolId, applicationId: application.applicationId, type: "interview", state: "completed", resultCode: "PASS", score: 84 })).resolves.toMatchObject({ version: 2 });
  await expect(f.staff.mutation(markReadyRef, { schoolId: f.schoolId, applicationId: application.applicationId })).resolves.toMatchObject({ version: 2 });
  await expect(f.freshStaff.mutation(decisionRef, { schoolId: f.schoolId, applicationId: application.applicationId, state: "waitlisted", reasonCode: "CAPACITY", guardianMessage: "The application is waitlisted.", rationale: "internal decision rationale" })).resolves.toMatchObject({ version: 3 });
  expect(await f.t.run((ctx) => ctx.db.get(application.applicationId))).toMatchObject({ state: "waitlisted" });
  const basicWorkflow = await f.limited.query(reviewStateRef, { schoolId: f.schoolId, applicationId: application.applicationId });
  expect(JSON.stringify(basicWorkflow)).not.toMatch(/notes|rationale|internal evaluation note|internal decision rationale/);
  const storedInternalFields = await f.t.run(async (ctx) => {
    const storedApplication = await ctx.db.get(application.applicationId);
    return {
      decision: storedApplication?.currentDecisionId ? await ctx.db.get(storedApplication.currentDecisionId) : null,
      evaluation: (await ctx.db.query("admissionsEvaluations").withIndex("by_application_and_type_and_version", (q) => q.eq("applicationId", application.applicationId).eq("type", "interview")).order("asc").take(1))[0],
    };
  });
  expect(storedInternalFields.decision?.rationale).toBe("internal decision rationale");
  expect(storedInternalFields.evaluation?.notes).toBe("internal evaluation note");
  await expect(f.staff.mutation(resumeWaitlistedRef, { schoolId: f.schoolId, applicationId: application.applicationId, reasonCode: "PLACE_AVAILABLE" })).rejects.toThrow("Fresh authentication");
  await expect(f.freshStaff.mutation(resumeWaitlistedRef, { schoolId: f.schoolId, applicationId: application.applicationId, reasonCode: "PLACE_AVAILABLE" })).resolves.toMatchObject({ version: 4 });
  await f.staff.mutation(markReadyRef, { schoolId: f.schoolId, applicationId: application.applicationId });
  await f.freshStaff.mutation(decisionRef, { schoolId: f.schoolId, applicationId: application.applicationId, state: "accepted", reasonCode: "ACCEPT", guardianMessage: "Accepted." });
  await expect(f.staff.mutation(reopenDecisionRef, { schoolId: f.schoolId, applicationId: application.applicationId, reasonCode: "MANAGER_REVIEW" })).rejects.toThrow("Fresh authentication");
  await expect(f.freshStaff.mutation(reopenDecisionRef, { schoolId: f.schoolId, applicationId: application.applicationId, reasonCode: "MANAGER_REVIEW" })).resolves.toMatchObject({ version: 7 });
  expect(await f.t.run((ctx) => ctx.db.query("admissionsDecisions").withIndex("by_application_and_version", (q) => q.eq("applicationId", application.applicationId)).collect())).toHaveLength(7);
});


it("does not reopen a conditional question hidden by the signed answers", async () => {
  const f = await fixture(true);
  const { application } = await paidApplication(f, "conditional-review");
  const { applicationId } = application;
  const args = { schoolId: f.schoolId, applicationId };
  await f.guardian.mutation(saveDraftRef, { applicationId, expectedVersion: 0, mutationKey: "conditional-save", requestedEntryLabel: "Primary 1",
    profile: { firstName: "Ada", lastName: "Eze", dateOfBirth: Date.UTC(2019, 1, 1) },
    answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Location" }] });
  await f.guardian.mutation(submitRef, { applicationId, expectedVersion: 1, submissionKey: "conditional-submit", signerName: "Parent Eze", signerRelationship: "Parent", declarationAccepted: true });
  expect((await f.staff.query(workflowRef, args)).fieldKeys).toEqual(["profile", "primaryContact", "requestedEntryLabel", "reason"]);
  await expect(f.staff.mutation(requestChangesRef, { ...args, fieldKeys: ["otherReason"], requirementIds: [], reasonCode: "CHECK", guardianMessage: "Please check." })).rejects.toThrow("Correction field");
});


it("keeps conversion-only identities and internal status out of basic and guardian projections", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "projection-security");
  expect(await f.limited.query(workflowRef, { schoolId: f.schoolId, applicationId: application.applicationId })).toMatchObject({ fieldKeys: expect.any(Array), requirements: [] });
  await expect(f.limited.query(conversionWorkflowRef, { schoolId: f.schoolId, applicationId: application.applicationId })).rejects.toThrow("capability");
  const owned = await f.guardian.query(ownedApplicationRef, { schoolSlug: "admissions-school", publicId: (await f.t.run((ctx) => ctx.db.get(application.applicationId)))?.publicId ?? "missing" });
  expect(owned).toMatchObject({ safeMessages: [], conversion: null });
  expect(JSON.stringify(owned)).not.toMatch(/familyId|idempotencyKey|errorCode/);
});


it("persists V2 history and emergency profile fields through draft, immutable submission, and authorized review only", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "v2-profile");
  const base = { firstName: "Ife", lastName: "Obi", dateOfBirth: Date.UTC(2019, 3, 3) };
  const save = (mutationKey: string, expectedVersion: number, profile: Record<string, unknown>) => f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion, mutationKey, profile: { ...base, ...profile }, answers: [] });
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "v2-profile-save", requestedEntryLabel: "Primary 1", profile: { ...base, previousSchool: "  Bright   Stars Academy ", lastClass: "KG 2", emergencyContactName: "Uncle Chidi", emergencyContactPhone: " +234 801 234 5678 " }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Relocation" }] });
  const v2Fields = { previousSchool: "Bright Stars Academy", lastClass: "KG 2", emergencyContactName: "Uncle Chidi", emergencyContactPhone: "+234 801 234 5678" };
  expect((await f.guardian.query(getDraftRef, { applicationId: application.applicationId }) as { profile: unknown }).profile).toMatchObject(v2Fields);

  await expect(save("v2-name-only", 1, { emergencyContactName: "Aunt Ada", emergencyContactPhone: null })).rejects.toThrow("provided together");
  await expect(save("v2-clear-one", 1, { emergencyContactName: null })).rejects.toThrow("provided together");
  await expect(save("v2-bad-phone", 1, { emergencyContactPhone: "call me" })).rejects.toThrow("valid phone");
  await expect(save("v2-short-phone", 1, { emergencyContactPhone: "12-34" })).rejects.toThrow("valid phone");
  await expect(save("v2-long-school", 1, { previousSchool: "S".repeat(161) })).rejects.toThrow("160 characters");
  await expect(save("v2-long-class", 1, { lastClass: "C".repeat(81) })).rejects.toThrow("80 characters");

  await save("v2-omit-keeps", 1, { preferredName: "Ify" });
  expect((await f.guardian.query(getDraftRef, { applicationId: application.applicationId }) as { profile: unknown }).profile).toMatchObject({ preferredName: "Ify", ...v2Fields });
  const submitted = await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 2, submissionKey: "v2-profile-submit", signerName: "Ngozi Obi", signerRelationship: "Mother", declarationAccepted: true }) as { snapshotId: Id<"admissionsSubmissionSnapshots"> };
  const snapshotProfile = await f.t.run((ctx) => ctx.db.query("admissionsSubmissionSnapshotItems").withIndex("by_snapshot_and_item_key", (q) => q.eq("snapshotId", submitted.snapshotId).eq("itemKey", "profile")).unique());
  expect(JSON.parse(snapshotProfile?.serializedValue ?? "{}")).toMatchObject(v2Fields);
  expect((await f.limited.query(getApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId }) as { profile: unknown }).profile).toMatchObject(v2Fields);
  const queue = await f.staff.query(listQueuePageRef, { schoolId: f.schoolId, state: "submitted", paginationOpts: { numItems: 20, cursor: null } });
  const owned = await f.guardian.query(ownedApplicationRef, { schoolSlug: "admissions-school", publicId: (await f.t.run((ctx) => ctx.db.get(application.applicationId)))?.publicId ?? "missing" });
  expect(JSON.stringify([queue, owned])).not.toMatch(/Bright Stars|KG 2|Uncle Chidi|801 234/);

  await f.staff.mutation(requestChangesRef, { schoolId: f.schoolId, applicationId: application.applicationId, fieldKeys: ["profile"], requirementIds: [], reasonCode: "EMERGENCY", guardianMessage: "Please review the emergency contact." });
  await save("v2-clear-both", 2, { preferredName: "Ify", emergencyContactName: null, emergencyContactPhone: "" });
  const correctedDraft = await f.guardian.query(getDraftRef, { applicationId: application.applicationId });
  expect(correctedDraft.correction).toMatchObject({ unchangedFieldKeys: [], unchangedRequirementIds: [] });
  const cleared = correctedDraft.profile;
  expect(cleared).toMatchObject({ previousSchool: "Bright Stars Academy", lastClass: "KG 2" });
  expect(cleared).not.toHaveProperty("emergencyContactName");
  expect(cleared).not.toHaveProperty("emergencyContactPhone");
  await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 3, submissionKey: "v2-profile-resubmit", signerName: "Ngozi Obi", signerRelationship: "Mother", declarationAccepted: true });
  expect((await f.staff.query(getApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId }) as { profile: unknown }).profile).toMatchObject({ previousSchool: "Bright Stars Academy", lastClass: "KG 2", emergencyContactName: null, emergencyContactPhone: null });
});

it("keeps legacy profile snapshots byte-identical and still requires a real profile correction", async () => {
  const f = await fixture();
  const { application } = await paidApplication(f, "v2-legacy");
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 0, mutationKey: "v2-legacy-save", requestedEntryLabel: "Primary 1", profile: { firstName: "Bayo", lastName: "Ade", dateOfBirth: Date.UTC(2019, 6, 6), gender: "Male" }, answers: [{ fieldKey: "reason", valueType: "string", serializedValue: "Proximity" }] });
  const submitted = await f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 1, submissionKey: "v2-legacy-submit", signerName: "Tola Ade", signerRelationship: "Father", declarationAccepted: true }) as { snapshotId: Id<"admissionsSubmissionSnapshots"> };
  const snapshotProfile = await f.t.run((ctx) => ctx.db.query("admissionsSubmissionSnapshotItems").withIndex("by_snapshot_and_item_key", (q) => q.eq("snapshotId", submitted.snapshotId).eq("itemKey", "profile")).unique());
  expect(snapshotProfile?.serializedValue).toBe(JSON.stringify({ firstName: "Bayo", lastName: "Ade", middleName: null, dateOfBirth: Date.UTC(2019, 6, 6), gender: "Male", preferredName: null, nationality: null, countryOfBirth: null, address: null }));
  expect((await f.staff.query(getApplicationDetailRef, { schoolId: f.schoolId, applicationId: application.applicationId }) as { profile: unknown }).profile).toMatchObject({ previousSchool: null, lastClass: null, emergencyContactName: null, emergencyContactPhone: null });

  await f.staff.mutation(requestChangesRef, { schoolId: f.schoolId, applicationId: application.applicationId, fieldKeys: ["profile"], requirementIds: [], reasonCode: "PROFILE", guardianMessage: "Please review the profile." });
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 1, mutationKey: "v2-legacy-noop", profile: { firstName: "Bayo", lastName: "Ade", dateOfBirth: Date.UTC(2019, 6, 6), gender: "Male", previousSchool: null, emergencyContactName: null, emergencyContactPhone: null }, answers: [] });
  await expect(f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 2, submissionKey: "v2-legacy-unchanged", signerName: "Tola Ade", signerRelationship: "Father", declarationAccepted: true })).rejects.toThrow("Update requested items");
  await f.guardian.mutation(saveDraftRef, { applicationId: application.applicationId, expectedVersion: 2, mutationKey: "v2-legacy-history", profile: { firstName: "Bayo", lastName: "Ade", dateOfBirth: Date.UTC(2019, 6, 6), gender: "Male", lastClass: "Nursery 2" }, answers: [] });
  await expect(f.guardian.mutation(submitRef, { applicationId: application.applicationId, expectedVersion: 3, submissionKey: "v2-legacy-changed", signerName: "Tola Ade", signerRelationship: "Father", declarationAccepted: true })).resolves.toMatchObject({ revision: 2 });
});
