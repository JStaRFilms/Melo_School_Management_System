import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { expect, it } from "vitest";
import schema from "../../../schema";
import { beginHttpUploadRef, recordHttpUploadStorageRef } from "../refs";
import { sha256Hex } from "../shared";
import rateLimiterSchema from "../../../node_modules/@convex-dev/rate-limiter/src/component/schema";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const rateLimiterModules = import.meta.glob("../../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const guardianIdentityRef = makeFunctionReference<"mutation">("functions/admissions/guardian:getOrCreateIdentity");
const requestUploadRef = makeFunctionReference<"mutation">("functions/admissions/documents:requestUploadIntent");
const finalizeUploadRef = makeFunctionReference<"mutation">("functions/admissions/documents:finalizeUpload");
const ownAccessRef = makeFunctionReference<"mutation">("functions/admissions/documents:getOwnAccess");
const consumeOwnAccessGrantRef = makeFunctionReference<"mutation">("functions/admissions/documents:consumeOwnAccessGrant");

const pdfBytes = new TextEncoder().encode("%PDF-1.7\nsecure admissions document");

async function fixture() {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Storage School", slug: "storage-school", status: "active", features: { billing: true, curriculum: true, knowledgeLibrary: true, admissions: true }, createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "other", status: "active", createdAt: now, updatedAt: now });
    const rateVersionId = await ctx.db.insert("commercialRateVersions", { code: "test", name: "Test", version: 1, effectiveFrom: now - 1, rate: { currency: "NGN", perStudentMinor: 0, setupMinor: 0, minimumMinor: 0, discountBps: 0, bands: [], cadence: "termly", proration: "daily" }, createdAt: now });
    const entitlement = { allowances: [{ meterType: "storage_bytes" as const, baseUnits: 1_000_000, graceUnits: 0 }], warningPercent: 75, criticalPercent: 90, hardStopPercent: 100, maxFileSizeBytes: 1_000_000, maxPagesPerOperation: 20, profiles: [] };
    const entitlementVersionId = await ctx.db.insert("usageEntitlementVersions", { code: "test", name: "Test", version: 1, effectiveFrom: now - 1, entitlement, createdAt: now });
    const contractId = await ctx.db.insert("commercialContracts", { schoolId, rateVersionId, rate: { currency: "NGN", perStudentMinor: 0, setupMinor: 0, minimumMinor: 0, discountBps: 0, bands: [], cadence: "termly", proration: "daily" }, code: "test", version: 1, effectiveFrom: now - 1, effectiveTo: now + 1_000_000, setupHandling: "waived", setupReason: "test", createdAt: now });
    const cycleId = await ctx.db.insert("usageCycles", { schoolId, contractId, entitlementVersionId, code: "test", version: 1, entitlement, startAt: now - 1, endAt: now + 1_000_000, status: "active", createdAt: now });
    await ctx.db.insert("usageMeterAllocations", { schoolId, cycleId, meterType: "storage_bytes", allocatedUnits: 1_000_000, consumedUnits: 0, activeStorageBytes: 0, trashStorageBytes: 0, tempStorageBytes: 0, reservedUnits: 0, resetCadence: "termly", lastResetAt: now, updatedAt: now });
    const guardianId = await ctx.db.insert("admissionsGuardians", { authTokenIdentifier: "test|document-owner", betterAuthUserId: "document-owner", normalizedEmail: "owner@example.test", emailVerifiedAt: now, status: "active", createdAt: now, updatedAt: now });
    const otherGuardianId = await ctx.db.insert("admissionsGuardians", { authTokenIdentifier: "test|document-other", betterAuthUserId: "document-other", normalizedEmail: "other@example.test", emailVerifiedAt: now, status: "active", createdAt: now, updatedAt: now });
    const programmeId = await ctx.db.insert("admissionsProgrammes", { schoolId, slug: "primary", name: "Primary", status: "published", createdAt: now, updatedAt: now });
    const intakeId = await ctx.db.insert("admissionsIntakes", { schoolId, programmeId, slug: "2026", name: "2026", cycleLabel: "2026", opensAt: now - 1, closesAt: now + 100_000, status: "open", createdAt: now, updatedAt: now });
    const formVersionId = await ctx.db.insert("admissionsFormVersions", { schoolId, programmeId, intakeId, version: 1, schemaVersion: "1", status: "published", publishedAt: now, createdAt: now, updatedAt: now });
    const requirementId = await ctx.db.insert("admissionsDocumentRequirements", { schoolId, formVersionId, requirementKey: "birth-certificate", category: "identity", label: "Birth certificate", requiredMode: "required", acceptedMimeTypes: ["application/pdf"], maxBytes: 100_000, maxFiles: 2, sensitivity: "highly_sensitive", purpose: "Age evidence", order: 1, createdAt: now, updatedAt: now });
    const declarationVersionId = await ctx.db.insert("admissionsDeclarationVersions", { schoolId, programmeId, version: 1, title: "Declaration", body: "Text", bodyDigest: "digest", purpose: "attestation", status: "published", publishedAt: now, createdAt: now, updatedAt: now });
    const productId = await ctx.db.insert("admissionsProducts", { schoolId, intakeId, slug: "slot", name: "Slot", slotCount: 1, status: "active", createdAt: now, updatedAt: now });
    const priceId = await ctx.db.insert("admissionsProductPrices", { schoolId, productId, version: 1, amountMinor: 1, currency: "NGN", refundPolicyKey: "none", feeDisclosure: "fee", effectiveFrom: now - 1, status: "published", createdAt: now, updatedAt: now });
    const purchaseId = await ctx.db.insert("admissionsPurchaseAttempts", { schoolId, guardianId, productId, priceId, provider: "paystack", providerMode: "test", reference: "adm_docs", idempotencyKey: "docs", amountMinor: 1, currency: "NGN", feeDisclosureSnapshot: "fee", state: "paid", verifiedAt: now, createdAt: now, updatedAt: now });
    const entitlementId = await ctx.db.insert("admissionsEntitlements", { schoolId, guardianId, productId, intakeId, sourcePurchaseAttemptId: purchaseId, state: "reserved", reservedAt: now, createdAt: now, updatedAt: now });
    const applicationId = await ctx.db.insert("admissionsApplications", { schoolId, guardianId, entitlementId, programmeId, intakeId, productId, priceId, formVersionId, declarationVersionId, publicId: "docs-app", state: "draft", currentRevision: 0, draftVersion: 0, createdAt: now, updatedAt: now });
    await ctx.db.patch(entitlementId, { applicationId });
    const otherEntitlementId = await ctx.db.insert("admissionsEntitlements", { schoolId: otherSchoolId, guardianId: otherGuardianId, productId, intakeId, sourcePurchaseAttemptId: purchaseId, state: "reserved", reservedAt: now, createdAt: now, updatedAt: now });
    const otherApplicationId = await ctx.db.insert("admissionsApplications", { schoolId: otherSchoolId, guardianId: otherGuardianId, entitlementId: otherEntitlementId, programmeId, intakeId, productId, priceId, formVersionId, declarationVersionId, publicId: "other-app", state: "draft", currentRevision: 0, draftVersion: 0, createdAt: now, updatedAt: now });
    return { schoolId, otherSchoolId, guardianId, applicationId, otherApplicationId, requirementId };
  });
  return {
    t,
    owner: t.withIdentity({ tokenIdentifier: "test|document-owner", subject: "document-owner", issuer: "test", email: "owner@example.test", emailVerified: true }),
    other: t.withIdentity({ tokenIdentifier: "test|document-other", subject: "document-other", issuer: "test", email: "other@example.test", emailVerified: true }),
    ...ids,
  };
}

it("component-limits concurrent upload intents before reserving denied quota", async () => {
  const f = await fixture();
  const hash = await sha256Hex(pdfBytes);
  const results = await Promise.allSettled(Array.from({ length: 7 }, (_, index) =>
    f.owner.mutation(requestUploadRef, { applicationId: f.applicationId, requirementId: f.requirementId, fileName: `bounded-${index}.pdf`, contentType: "application/pdf", size: pdfBytes.byteLength, sha256: hash }),
  ));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(6);
  const denied = results.filter((result) => result.status === "rejected");
  expect(denied).toHaveLength(1);
  expect(String(denied[0]?.reason)).toContain("Please wait");
  const reservations = await f.t.run((ctx) => ctx.db.query("usageQuotaReservations").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).take(10));
  expect(reservations).toHaveLength(6);
});

it("component-limits concurrent document grants with server-derived actor and application keys", async () => {
  const f = await fixture();
  const documentKey = "grant-rate-document";
  await f.t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([pdfBytes], { type: "application/pdf" }));
    await ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId: f.applicationId, requirementId: f.requirementId, category: "identity", documentKey, storageId, fileName: "grant-rate.pdf", mimeType: "application/pdf", byteSize: pdfBytes.byteLength, sha256: await sha256Hex(pdfBytes), version: 1, state: "uploaded", sensitivity: "personal", uploadedByGuardianId: f.guardianId, retentionHold: false, createdAt: Date.now(), updatedAt: Date.now() });
  });
  expect(await f.owner.mutation(ownAccessRef, { documentKey, action: "view" })).toEqual({ status: "unavailable" });
  const freshOwner = f.t.withIdentity({ tokenIdentifier: "test|document-owner", subject: "document-owner", issuer: "test", email: "owner@example.test", emailVerified: true, authenticatedAt: Date.now() });
  const results = await Promise.allSettled(Array.from({ length: 21 }, () =>
    freshOwner.mutation(ownAccessRef, { documentKey, action: "view" }),
  ));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(20);
  const denied = results.filter((result) => result.status === "rejected");
  expect(denied).toHaveLength(1);
  expect(String(denied[0]?.reason)).toContain("Please wait");
  const grants = await f.t.run((ctx) => ctx.db.query("admissionsDocumentAccessGrants").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).take(25));
  expect(grants).toHaveLength(20);
});

it("uses hashed one-time guardian grants and fails closed across actor, tenant, expiry, replay, and document state", async () => {
  const f = await fixture();
  const hash = await sha256Hex(pdfBytes);
  const intent = await f.owner.mutation(requestUploadRef, { applicationId: f.applicationId, requirementId: f.requirementId, fileName: "sensitive.pdf", contentType: "application/pdf", size: pdfBytes.byteLength, sha256: hash });
  await f.owner.mutation(beginHttpUploadRef, { uploadIntentId: intent.uploadIntentId, uploadToken: intent.uploadToken, uploadAttemptId: "attempt-sensitive-01" });
  const storageId = await f.t.run((ctx) => ctx.storage.store(new Blob([pdfBytes], { type: "application/pdf" })));
  await f.owner.mutation(recordHttpUploadStorageRef, { uploadIntentId: intent.uploadIntentId, uploadToken: intent.uploadToken, uploadAttemptId: "attempt-sensitive-01", storageId });
  const document = await f.owner.mutation(finalizeUploadRef, { uploadIntentId: intent.uploadIntentId });
  expect(await f.owner.mutation(ownAccessRef, { documentKey: document.documentKey, action: "view" })).toEqual({ status: "unavailable" });
  expect(await f.owner.mutation(ownAccessRef, { documentKey: document.documentKey, action: "download" })).toEqual({ status: "unavailable" });

  const fresh = f.t.withIdentity({ tokenIdentifier: "test|document-owner", subject: "document-owner", issuer: "test", email: "owner@example.test", emailVerified: true, authenticatedAt: Date.now() });
  const issue = await fresh.mutation(ownAccessRef, { documentKey: document.documentKey, action: "view" }) as { status: "available"; url: string; expiresAt: number };
  expect(issue.url).toMatch(/^\/api\/admissions\/documents\/[a-f0-9]{64}$/);
  expect(issue.url).not.toContain(document.documentKey);
  expect(issue.url).not.toMatch(/convex\.cloud|api\/storage|storageId/);
  const token = issue.url.split("/").at(-1) ?? "";
  const persisted = await f.t.run((ctx) => ctx.db.query("admissionsDocumentAccessGrants").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).order("desc").first());
  expect(persisted).toMatchObject({ schoolId: f.schoolId, actorKind: "guardian", guardianId: f.guardianId, action: "view", audience: "apply" });
  expect(persisted?.tokenHash).toBe(await sha256Hex(token));
  expect(JSON.stringify(persisted)).not.toContain(token);

  expect(await f.other.mutation(consumeOwnAccessGrantRef, { token })).toEqual({ status: "unavailable" });
  const consumed = await fresh.mutation(consumeOwnAccessGrantRef, { token });
  expect(consumed).toMatchObject({ status: "available", fileName: "sensitive.pdf", contentType: "application/pdf", byteSize: pdfBytes.byteLength, action: "view" });
  expect(JSON.stringify(consumed)).not.toContain(document.documentKey);
  expect(await fresh.mutation(consumeOwnAccessGrantRef, { token })).toEqual({ status: "unavailable" });

  async function issueToken() {
    const result = await fresh.mutation(ownAccessRef, { documentKey: document.documentKey, action: "download" }) as { status: "available"; url: string };
    return result.url.split("/").at(-1) ?? "";
  }
  const expiredToken = await issueToken();
  const expiredTokenHash = await sha256Hex(expiredToken);
  await f.t.run(async (ctx) => {
    const row = await ctx.db.query("admissionsDocumentAccessGrants").withIndex("by_token_hash", (q) => q.eq("tokenHash", expiredTokenHash)).unique();
    if (row) await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 });
  });
  expect(await fresh.mutation(consumeOwnAccessGrantRef, { token: expiredToken })).toEqual({ status: "unavailable" });

  const stateCases = ["quarantined", "archived", "deleted"] as const;
  for (const state of stateCases) {
    const stateToken = await issueToken();
    await f.t.run(async (ctx) => {
      const row = await ctx.db.query("admissionsDocuments").withIndex("by_document_key", (q) => q.eq("documentKey", document.documentKey)).unique();
      if (row) await ctx.db.patch(row._id, { state });
    });
    expect(await fresh.mutation(consumeOwnAccessGrantRef, { token: stateToken })).toEqual({ status: "unavailable" });
    await f.t.run(async (ctx) => {
      const row = await ctx.db.query("admissionsDocuments").withIndex("by_document_key", (q) => q.eq("documentKey", document.documentKey)).unique();
      if (row) await ctx.db.patch(row._id, { state: "uploaded" });
    });
  }

  const wrongAudienceToken = await issueToken();
  const wrongAudienceHash = await sha256Hex(wrongAudienceToken);
  await f.t.run(async (ctx) => {
    const row = await ctx.db.query("admissionsDocumentAccessGrants").withIndex("by_token_hash", (q) => q.eq("tokenHash", wrongAudienceHash)).unique();
    if (row) await ctx.db.patch(row._id, { audience: "admin" });
  });
  expect(await fresh.mutation(consumeOwnAccessGrantRef, { token: wrongAudienceToken })).toEqual({ status: "unavailable" });

  const archivedApplicationToken = await issueToken();
  await f.t.run((ctx) => ctx.db.patch(f.applicationId, { state: "archived" }));
  expect(await fresh.mutation(consumeOwnAccessGrantRef, { token: archivedApplicationToken })).toEqual({ status: "unavailable" });
  await f.t.run((ctx) => ctx.db.patch(f.applicationId, { state: "draft" }));

  const crossTenantToken = await issueToken();
  await f.t.run(async (ctx) => {
    const row = await ctx.db.query("admissionsDocuments").withIndex("by_document_key", (q) => q.eq("documentKey", document.documentKey)).unique();
    if (row) await ctx.db.patch(row._id, { schoolId: f.otherSchoolId });
  });
  expect(await fresh.mutation(consumeOwnAccessGrantRef, { token: crossTenantToken })).toEqual({ status: "unavailable" });

  const audits = await f.t.run(async (ctx) => {
    const row = await ctx.db.query("admissionsDocuments").withIndex("by_document_key", (q) => q.eq("documentKey", document.documentKey)).unique();
    if (!row) throw new Error("document missing");
    return await ctx.db.query("admissionsDocumentAccessAudits").withIndex("by_document_and_created_at", (q) => q.eq("documentId", row._id)).collect();
  });
  expect(audits.some((audit) => audit.outcome === "granted")).toBe(true);
  expect(audits.filter((audit) => audit.outcome === "denied").map((audit) => audit.reason)).toEqual(expect.arrayContaining(["FRESH_AUTH_REQUIRED", "WRONG_ACTOR_OR_AUDIENCE", "ACCESS_GRANT_REPLAYED", "ACCESS_GRANT_EXPIRED", "ACCESS_STATE_DENIED", "ACCESS_CONTEXT_DENIED"]));
});
