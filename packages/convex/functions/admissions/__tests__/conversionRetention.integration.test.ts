import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { expect, it, vi } from "vitest";
import schema from "../../../schema";
import type { Id } from "../../../_generated/dataModel";
import { api, internal } from "../../../_generated/api";
import { seedReviewedTenantOperatorWithCapabilities } from "../../academic/__tests__/securityFixtures";
import { ADMISSIONS_UPLOAD_OPERATION, DAY_MS, sha256Hex } from "../shared";
import { processConversionRef, processRetentionCleanupRef } from "../refs";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const conversionRef = makeFunctionReference<"mutation">("functions/admissions/conversion:executeAcceptedConversion");
const reopenDecisionRef = makeFunctionReference<"mutation">("functions/admissions/staff:reopenDecision");
const setPolicyRef = makeFunctionReference<"mutation">("functions/admissions/retention:setPolicy");
const getPolicyRef = makeFunctionReference<"query">("functions/admissions/retention:getPolicy");
const archiveRef = makeFunctionReference<"mutation">("functions/admissions/retention:archiveDocumentManually");
const deleteRef = makeFunctionReference<"mutation">("functions/admissions/retention:deleteDocumentManually");

type BaseIds = {
  schoolId: Id<"schools">;
  otherSchoolId: Id<"schools">;
  classId: Id<"classes">;
  guardianId: Id<"admissionsGuardians">;
  applicationId: Id<"admissionsApplications">;
  photoDocumentId: Id<"admissionsDocuments">;
  photoDocumentKey: string;
};

async function fixture(submittedProfileFields?: { previousSchool: string; lastClass: string; emergencyContactName: string; emergencyContactPhone: string }) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx): Promise<BaseIds> => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Conversion School", slug: "conversion-school", status: "active", features: { billing: true, curriculum: true, knowledgeLibrary: true, admissions: true, admissionsCapacity: true }, createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other School", slug: "conversion-other", status: "active", createdAt: now, updatedAt: now });
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", gradeName: "Primary 1", level: "primary", createdAt: now, updatedAt: now });
    const operator = await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], "test|conversion-staff", ["enrollment.intakes.manage", "enrollment.decisions.record", "enrollment.admissions.override_number"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [schoolId], "test|conversion-limited", ["enrollment.intakes.manage", "enrollment.decisions.record"]);
    const guardianId = await ctx.db.insert("admissionsGuardians", { authTokenIdentifier: "test|conversion-guardian", betterAuthUserId: "conversion-guardian", normalizedEmail: "conversion.guardian@example.test", emailVerifiedAt: now, status: "active", createdAt: now, updatedAt: now });
    const programmeId = await ctx.db.insert("admissionsProgrammes", { schoolId, slug: "primary", name: "Primary", status: "published", createdAt: now, updatedAt: now });
    const intakeId = await ctx.db.insert("admissionsIntakes", { schoolId, programmeId, slug: "2026", name: "2026", cycleLabel: "2026", targetClassId: classId, opensAt: now - 1, closesAt: now + 100_000, status: "open", createdAt: now, updatedAt: now });
    const formVersionId = await ctx.db.insert("admissionsFormVersions", { schoolId, programmeId, intakeId, version: 1, schemaVersion: "1", status: "published", publishedAt: now, createdAt: now, updatedAt: now });
    const declarationVersionId = await ctx.db.insert("admissionsDeclarationVersions", { schoolId, programmeId, version: 1, title: "Declaration", body: "Body", bodyDigest: "digest", purpose: "attestation", status: "published", publishedAt: now, createdAt: now, updatedAt: now });
    const productId = await ctx.db.insert("admissionsProducts", { schoolId, intakeId, slug: "slot", name: "Slot", slotCount: 1, status: "active", createdAt: now, updatedAt: now });
    const priceId = await ctx.db.insert("admissionsProductPrices", { schoolId, productId, version: 1, amountMinor: 1, currency: "NGN", refundPolicyKey: "none", feeDisclosure: "fee", effectiveFrom: now - 1, status: "published", createdAt: now, updatedAt: now });
    const purchaseId = await ctx.db.insert("admissionsPurchaseAttempts", { schoolId, guardianId, productId, priceId, provider: "paystack", providerMode: "test", reference: "adm_conversion", idempotencyKey: "conversion", amountMinor: 1, currency: "NGN", feeDisclosureSnapshot: "fee", state: "paid", verifiedAt: now, createdAt: now, updatedAt: now });
    const entitlementId = await ctx.db.insert("admissionsEntitlements", { schoolId, guardianId, productId, intakeId, sourcePurchaseAttemptId: purchaseId, state: "consumed", consumedAt: now, createdAt: now, updatedAt: now });
    const applicationId = await ctx.db.insert("admissionsApplications", { schoolId, guardianId, entitlementId, programmeId, intakeId, productId, priceId, formVersionId, declarationVersionId, publicId: "conversion-app", state: "accepted", currentRevision: 1, draftVersion: 1, terminalOutcomeAt: now, createdAt: now, updatedAt: now });
    await ctx.db.patch(entitlementId, { applicationId });
    await ctx.db.insert("admissionsApplicantProfiles", { schoolId, applicationId, firstName: "Ada", lastName: "Okafor", dateOfBirth: Date.UTC(2018, 1, 1), gender: "Female", normalizedName: "ada okafor", createdAt: now, updatedAt: now });
    const snapshotId = await ctx.db.insert("admissionsSubmissionSnapshots", { schoolId, applicationId, revision: 1, formVersionId, declarationVersionId, productPriceId: priceId, requirementsDigest: "requirements", canonicalDigest: "canonical", signerGuardianId: guardianId, signerName: "Grace Okafor", signerRelationship: "Mother", submittedAt: now, declarationAcceptedAt: now, createdAt: now });
    await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId, snapshotId, itemKey: "profile", kind: "profile", valueType: "json", serializedValue: JSON.stringify({ firstName: "Ada", lastName: "Okafor", middleName: null, dateOfBirth: Date.UTC(2018, 1, 1), gender: "Female", address: null, ...submittedProfileFields }), dataClass: "child_confidential", createdAt: now });
    await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId, snapshotId, itemKey: "primaryContact", kind: "contact", valueType: "json", serializedValue: JSON.stringify({ fullName: "Grace Okafor", relationship: "Mother", email: "conversion.guardian@example.test", phone: null, address: null }), dataClass: "personal", createdAt: now });
    const decisionId = await ctx.db.insert("admissionsDecisions", { schoolId, applicationId, version: 1, state: "accepted", decidedBy: operator.memberships[0].userId, decidedAt: now, createdAt: now });
    await ctx.db.patch(applicationId, { latestSnapshotId: snapshotId, currentDecisionId: decisionId });
    const photoStorageId = await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], { type: "image/jpeg" }));
    const photoDocumentKey = "accepted-photo";
    const photoDocumentId = await ctx.db.insert("admissionsDocuments", { schoolId, applicationId, category: "photo", documentKey: photoDocumentKey, storageId: photoStorageId, fileName: "photo.jpg", mimeType: "image/jpeg", byteSize: 4, sha256: "photo-hash", version: 1, state: "accepted", sensitivity: "child_confidential", uploadedByGuardianId: guardianId, retentionHold: false, createdAt: now, updatedAt: now });
    await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId, snapshotId, itemKey: `document:${photoDocumentKey}`, kind: "document_manifest", valueType: "json", serializedValue: JSON.stringify({ documentKey: photoDocumentKey }), dataClass: "child_confidential", createdAt: now });
    const mutableProfile = await ctx.db.query("admissionsApplicantProfiles").withIndex("by_application", (q) => q.eq("applicationId", applicationId)).unique();
    if (mutableProfile) await ctx.db.patch(mutableProfile._id, { firstName: "Tampered", normalizedName: "tampered okafor" });
    return { schoolId, otherSchoolId, classId, guardianId, applicationId, photoDocumentId, photoDocumentKey };
  });
  return { t, staff: t.withIdentity({ tokenIdentifier: "test|conversion-staff", subject: "conversion-staff", issuer: "test", authenticatedAt: Date.now() }), limited: t.withIdentity({ tokenIdentifier: "test|conversion-limited", subject: "conversion-limited", issuer: "test", authenticatedAt: Date.now() }), ...ids };
}

function mockOnboardingEmailDelivery() {
  const priorKey = process.env.RESEND_API_KEY;
  const priorFrom = process.env.MELO_EMAIL_FROM;
  const priorOrigin = process.env.APPLICATION_ORIGIN;
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.MELO_EMAIL_FROM = "Melo <noreply@example.test>";
  process.env.APPLICATION_ORIGIN = "https://apply.example.test";
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: "email-1" }), { status: 200, headers: { "content-type": "application/json" } }));
  return () => {
    fetchMock.mockRestore();
    if (priorKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = priorKey;
    if (priorFrom === undefined) delete process.env.MELO_EMAIL_FROM; else process.env.MELO_EMAIL_FROM = priorFrom;
    if (priorOrigin === undefined) delete process.env.APPLICATION_ORIGIN; else process.env.APPLICATION_ORIGIN = priorOrigin;
  };
}

it("only projects submitted applications in the same school for authorized waitlist readers", async () => {
  const f = await fixture();
  const { scope, linked, statusOnly } = await f.t.run(async ctx => {
    await seedReviewedTenantOperatorWithCapabilities(ctx, [f.schoolId], "test|waitlist", ["enrollment.applications.view_sensitive"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [f.schoolId], "test|waitlist-with-apps", ["enrollment.applications.view_sensitive", "enrollment.applications.view_basic"]);
    const academicSessionId = await ctx.db.insert("academicSessions", {
      schoolId: f.schoolId, name: "Current session", startDate: 1, endDate: 2, isActive: true, createdAt: 1, updatedAt: 1,
    });
    const scope = { schoolId: f.schoolId, classId: f.classId, academicSessionId };
    const app = await ctx.db.get(f.applicationId);
    if (!app) throw new Error("Missing application fixture");
    const { _id, _creationTime, ...fields } = app;
    const draft = await ctx.db.insert("admissionsApplications", { ...fields, publicId: "draft", state: "draft", latestSnapshotId: undefined });
    const foreign = await ctx.db.insert("admissionsApplications", { ...fields, publicId: "foreign", schoolId: f.otherSchoolId });
    const add = (name: string, applicationId: Id<"admissionsApplications">, priority: number) => ctx.db.insert("admissionsWaitlist", {
      ...scope, status: "waiting", applicantName: name, guardianContact: "private@example.test", notes: "private note", applicationId, priority,
    });
    await add("Unsubmitted", draft, 1);
    await add("Outside school", foreign, 2);
    const linked = await add("Linked", f.applicationId, 3);
    const statusOnly = await ctx.db.insert("admissionsWaitlist", { ...scope, status: "offered", applicantName: "Other filter", guardianContact: "private@example.test", priority: 4 });
    return { scope, linked, statusOnly };
  });
  const list = api.functions.admissionsCapacity.listWaitlistEntries;
  const args = { ...scope, status: "waiting" as const, paginationOpts: { cursor: null, numItems: 2 }, selectedEntryId: linked };
  const reader = f.t.withIdentity({ tokenIdentifier: "test|waitlist", subject: "waitlist", issuer: "test" });
  const reviewer = f.t.withIdentity({ tokenIdentifier: "test|waitlist-with-apps", subject: "waitlist-with-apps", issuer: "test" });
  await expect(f.staff.query(list, args)).rejects.toThrow("permission");
  expect((await reader.query(list, args)).selectedEntry?.linkedApplication).toBeNull();
  const result = await reviewer.query(list, args);
  expect(result.page.map(row => row.linkedApplication)).toEqual([null, null]);
  expect(result.selectedEntry).toEqual({ id: linked, addedAt: expect.any(Number), applicantName: "Linked", status: "waiting", linkedApplication: {
    publicId: "conversion-app", state: "accepted", hasSubmission: true,
  } });
  expect((await reviewer.query(list, { ...args, selectedEntryId: statusOnly })).selectedEntry).toBeNull();
});

const capacity = api.functions.admissionsCapacity;

async function waitlistFixture() {
  const f = await fixture();
  const academicSessionId = await f.t.run((ctx) => ctx.db.insert("academicSessions", {
    schoolId: f.schoolId, name: "Current session", startDate: 1, endDate: 2, isActive: true, createdAt: 1, updatedAt: 1,
  }));
  const scope = { schoolId: f.schoolId, classId: f.classId, academicSessionId };
  const entry = { ...scope, applicantName: "Walk-in", guardianContact: "guardian@example.test", priority: 1 };
  const { waitlistEntryId } = await f.staff.mutation(capacity.addWaitlistEntry, { ...entry, idempotencyKey: "walk-in" });
  const link = { schoolId: f.schoolId, applicationId: f.applicationId, waitlistEntryId };
  return { ...f, entry, link };
}

it("validates submitted applications and intake classes without requiring a form for walk-ins", async () => {
  const f = await waitlistFixture();
  const walkIn = await f.t.run((ctx) => ctx.db.get(f.link.waitlistEntryId));
  expect(walkIn).toMatchObject({ status: "waiting" });
  expect(walkIn).not.toHaveProperty("applicationId");
  const ids = await f.t.run(async (ctx) => {
    const application = await ctx.db.get(f.applicationId);
    if (!application?.latestSnapshotId) throw new Error("Missing application fixture");
    const { _id, _creationTime, ...fields } = application;
    const draftId = await ctx.db.insert("admissionsApplications", { ...fields, publicId: "draft", state: "draft", latestSnapshotId: undefined });
    const missingSnapshotId = await ctx.db.insert("admissionsApplications", { ...fields, publicId: "missing-snapshot", latestSnapshotId: undefined });
    const wrongSnapshotId = await ctx.db.insert("admissionsApplications", { ...fields, publicId: "wrong-snapshot" });
    const foreignId = await ctx.db.insert("admissionsApplications", { ...fields, publicId: "foreign", schoolId: f.otherSchoolId });
    const classId = await ctx.db.insert("classes", { schoolId: f.schoolId, name: "Primary 2", level: "primary", createdAt: 1, updatedAt: 1 });
    return { draftId, missingSnapshotId, wrongSnapshotId, foreignId, classId, snapshotId: application.latestSnapshotId, intakeId: application.intakeId };
  });
  const checkLinkRejection = async (applicationId: Id<"admissionsApplications">, message: string) => {
    const args = { ...f.link, applicationId };
    await expect(f.staff.query(capacity.previewLinkWaitlistApplication, args)).rejects.toThrow(message);
    await expect(f.staff.mutation(capacity.linkWaitlistApplication, { ...args, idempotencyKey: "link" })).rejects.toThrow(message);
  };
  const add = { ...f.entry, idempotencyKey: "linked-add" };
  for (const [applicationId, message] of [
    [ids.draftId, "must be submitted"],
    [ids.missingSnapshotId, "must be submitted"],
    [ids.wrongSnapshotId, "submission could not be verified"],
    [ids.foreignId, "Application not found in this school"],
  ] as const) {
    await expect(f.staff.mutation(capacity.addWaitlistEntry, { ...add, applicationId })).rejects.toThrow(message);
    await checkLinkRejection(applicationId, message);
  }
  await f.t.run((ctx) => ctx.db.patch(ids.snapshotId, { schoolId: f.otherSchoolId }));
  await expect(f.staff.mutation(capacity.addWaitlistEntry, { ...add, applicationId: f.applicationId })).rejects.toThrow("submission could not be verified");
  await checkLinkRejection(f.applicationId, "submission could not be verified");
  await f.t.run(async (ctx) => {
    await ctx.db.patch(ids.snapshotId, { schoolId: f.schoolId });
    await ctx.db.patch(ids.intakeId, { targetClassId: ids.classId });
  });
  await expect(f.staff.mutation(capacity.addWaitlistEntry, { ...add, applicationId: f.applicationId })).rejects.toThrow("does not match the class");
  await checkLinkRejection(f.applicationId, "does not match the class");
  await f.t.run((ctx) => ctx.db.patch(ids.intakeId, { targetClassId: undefined }));
  const { waitlistEntryId } = await f.staff.mutation(capacity.addWaitlistEntry, { ...add, applicationId: f.applicationId });
  expect(await f.t.run((ctx) => ctx.db.get(waitlistEntryId))).toMatchObject({ applicationId: f.applicationId, classId: f.classId });
});

it("previews and audits late links, replays exact requests, and rejects duplicate or unauthorized links", async () => {
  const f = await waitlistFixture();
  const { waitlistEntryId, applicationId } = f.link;
  const readEntry = () => f.t.run((ctx) => ctx.db.get(waitlistEntryId));
  const original = await readEntry();
  const { tokenIdentifier, foreignEntryId, otherSessionId, otherApplicationId } = await f.t.run(async (ctx) => {
    const tokenIdentifier = "test|waitlist-read-only";
    await seedReviewedTenantOperatorWithCapabilities(ctx, [f.schoolId], tokenIdentifier, ["enrollment.applications.view_basic"]);
    const foreignEntryId = await ctx.db.insert("admissionsWaitlist", {
      schoolId: f.otherSchoolId, classId: f.classId, academicSessionId: f.entry.academicSessionId,
      applicantName: "Another school", guardianContact: "guardian@example.test", priority: 1, status: "waiting",
    });
    const otherSessionId = await ctx.db.insert("academicSessions", {
      schoolId: f.schoolId, name: "Next session", startDate: 3, endDate: 4, isActive: false, createdAt: 1, updatedAt: 1,
    });
    const app = await ctx.db.get(applicationId);
    if (!app) throw new Error("Missing application fixture");
    const { _id, _creationTime, ...fields } = app;
    const otherApplicationId = await ctx.db.insert("admissionsApplications", { ...fields, publicId: "other-app" });
    return { tokenIdentifier, foreignEntryId, otherSessionId, otherApplicationId };
  });
  const denied = f.t.withIdentity({ tokenIdentifier, subject: "waitlist-read-only", issuer: "test" });
  const request = { ...f.link, idempotencyKey: "link" };
  const foreign = { ...f.link, waitlistEntryId: foreignEntryId };
  await expect(denied.query(capacity.previewLinkWaitlistApplication, f.link)).rejects.toThrow("permission");
  await expect(denied.mutation(capacity.linkWaitlistApplication, request)).rejects.toThrow("permission");
  await expect(f.staff.query(capacity.previewLinkWaitlistApplication, foreign)).rejects.toThrow("Waitlist entry not found in this school");
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, { ...foreign, idempotencyKey: "link" })).rejects.toThrow("Waitlist entry not found in this school");
  const audits = () => f.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter(
    (row) => row.action === "waitlist.link_application" && row.targetId === waitlistEntryId,
  ));
  await expect(f.staff.query(capacity.previewLinkWaitlistApplication, f.link)).resolves.toEqual({ waitlistEntryId, applicationId });
  expect(await readEntry()).toEqual(original);
  expect(await audits()).toEqual([]);
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, request)).resolves.toEqual({ waitlistEntryId, replayed: false });
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, request)).resolves.toEqual({ waitlistEntryId, replayed: true });
  await expect(denied.mutation(capacity.linkWaitlistApplication, request)).rejects.toThrow("permission");
  expect(await readEntry()).toEqual({ ...original, applicationId });
  expect(await audits()).toEqual([expect.objectContaining({ schoolId: f.schoolId, actorMembershipId: expect.any(String), module: "enrollment", outcome: "success" })]);
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, { ...request, applicationId: otherApplicationId })).rejects.toThrow("different request");
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, { ...request, idempotencyKey: "different-key" })).rejects.toThrow("entry is already linked");

  const { waitlistEntryId: secondEntryId } = await f.staff.mutation(capacity.addWaitlistEntry, { ...f.entry, academicSessionId: otherSessionId, idempotencyKey: "second-entry" });
  const secondLink = { ...f.link, waitlistEntryId: secondEntryId };
  await expect(f.staff.query(capacity.previewLinkWaitlistApplication, secondLink)).rejects.toThrow("already linked to an active waitlist entry");
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, { ...secondLink, idempotencyKey: "second-link" })).rejects.toThrow("already linked to an active waitlist entry");
});

it.each(["enrolled", "expired", "declined"] as const)("rejects new links on %s waitlist entries", async (status) => {
  const f = await waitlistFixture();
  await f.t.run((ctx) => ctx.db.patch(f.link.waitlistEntryId, { status }));
  const message = "Only waiting applicants or applicants with an open offer can be linked.";
  await expect(f.staff.query(capacity.previewLinkWaitlistApplication, f.link)).rejects.toThrow(message);
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, { ...f.link, idempotencyKey: "closed-link" })).rejects.toThrow(message);
  expect(await f.t.run((ctx) => ctx.db.get(f.link.waitlistEntryId))).not.toHaveProperty("applicationId");
});

it("rejects linking an application that already has a student record", async () => {
  const f = await waitlistFixture();
  await f.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      schoolId: f.schoolId, authId: "enrolled-student", name: "Enrolled Student", email: "student@example.test", role: "student", createdAt: 1, updatedAt: 1,
    });
    await ctx.db.insert("students", {
      schoolId: f.schoolId, classId: f.classId, userId, sourceApplicationId: f.applicationId, admissionNumber: "ADM/001", createdAt: 1, updatedAt: 1,
    });
  });
  const message = "This application has already been used to enroll a student.";
  await expect(f.staff.query(capacity.previewLinkWaitlistApplication, f.link)).rejects.toThrow(message);
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, { ...f.link, idempotencyKey: "enrolled-link" })).rejects.toThrow(message);
  expect(await f.t.run((ctx) => ctx.db.get(f.link.waitlistEntryId))).not.toHaveProperty("applicationId");
});

it("blocks decision reopening while conversion work is active", async () => {
  const f = await fixture();
  await f.t.run(async (ctx) => {
    const application = await ctx.db.get(f.applicationId);
    if (!application?.currentDecisionId || !application.latestSnapshotId) throw new Error("Accepted application context missing");
    const conversionId = await ctx.db.insert("admissionsConversions", { schoolId: f.schoolId, applicationId: f.applicationId, acceptedDecisionId: application.currentDecisionId, snapshotId: application.latestSnapshotId, idempotencyKey: "active-conversion-reopen", state: "requested", attemptCount: 0, classId: f.classId, familyResolutionKind: "create", createdAt: Date.now(), updatedAt: Date.now() });
    await ctx.db.patch(f.applicationId, { conversionId });
  });

  await expect(f.staff.mutation(reopenDecisionRef, { schoolId: f.schoolId, applicationId: f.applicationId, reasonCode: "MANAGER_REVIEW" })).rejects.toThrow("Conversion work must be resolved");
});

it("converts one accepted application transactionally, reuses canonical admission helpers, and queues onboarding after commit", async () => {
  vi.useFakeTimers();
  const restoreEmail = mockOnboardingEmailDelivery();
  const f = await waitlistFixture();
  const { waitlistEntryId: historicalId } = await f.staff.mutation(capacity.addWaitlistEntry, { ...f.entry, applicationId: f.applicationId, idempotencyKey: "earlier-entry" });
  await f.staff.mutation(capacity.closeWaitlistEntry, { schoolId: f.schoolId, waitlistEntryId: historicalId, status: "expired", idempotencyKey: "close-earlier-entry" });
  await f.staff.mutation(capacity.promoteWaitlistOffer, { schoolId: f.schoolId, waitlistEntryId: f.link.waitlistEntryId, idempotencyKey: "conversion-offer" });
  const linkRequest = { ...f.link, idempotencyKey: "conversion-link" };
  await f.staff.mutation(capacity.linkWaitlistApplication, linkRequest);
  await f.t.run(async (ctx) => {
    const application = await ctx.db.get(f.applicationId);
    if (!application?.latestSnapshotId) throw new Error("accepted snapshot missing");
    const snapshotId = application.latestSnapshotId;
    const profile = await ctx.db.query("admissionsSubmissionSnapshotItems").withIndex("by_snapshot_and_item_key", q => q.eq("snapshotId", snapshotId).eq("itemKey", "profile")).unique();
    if (!profile) throw new Error("Accepted profile missing");
    await ctx.db.patch(profile._id, { serializedValue: JSON.stringify({ firstName: "Ada", middleName: "Grace", lastName: "Van Okafor", dateOfBirth: Date.UTC(2018, 1, 1), gender: "Female", address: "Home road" }) });
    for (let index = 0; index < 200; index += 1) {
      await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId: f.schoolId, snapshotId: application.latestSnapshotId, itemKey: `answer:bounded-${index}`, kind: "answer", valueType: "string", serializedValue: "accepted", dataClass: "personal", createdAt: Date.now() });
    }
  });
  const args = { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "conversion-request-001", classId: f.classId, admissionNumber: "ADM/2026/001", familyResolution: { kind: "create" as const }, photoDocumentKey: f.photoDocumentKey };
  const requested = await f.staff.mutation(conversionRef, args);
  expect(requested).toMatchObject({ state: "requested", replayed: false });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  const converted = await f.t.run((ctx) => ctx.db.query("admissionsConversions").withIndex("by_application", (q) => q.eq("applicationId", f.applicationId)).unique());
  if (!converted?.studentId || !converted.familyId) throw new Error("conversion did not succeed");
  const replay = await f.staff.mutation(conversionRef, args);
  expect(replay).toMatchObject({ conversionId: converted._id, studentId: converted.studentId, familyId: converted.familyId, admissionNumber: "ADM/2026/001", replayed: true, state: "succeeded" });
  expect(await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).unique())).toMatchObject({ _id: converted.studentId, admissionNumber: "ADM/2026/001", enrollmentStatus: "active", familyId: converted.familyId, photoProvenance: "application_upload", photoSourceDocumentId: f.photoDocumentId, photoRetentionHold: true });
  const platformIdentity = { subject: "conversion-platform", tokenIdentifier: "test|conversion-platform", issuer: "test" };
  await f.t.run((ctx) => ctx.db.insert("platformAdmins", {
    authId: platformIdentity.subject, authTokenIdentifier: platformIdentity.tokenIdentifier,
    email: "platform@example.test", name: "Platform operator", isActive: true, createdAt: 1, updatedAt: 1,
  }));
  const platform = f.t.withIdentity(platformIdentity);
  const split = api.functions.academic.splitBilling;
  expect(await platform.query(split.getSchoolReceivablesStatement, { schoolId: f.schoolId })).toMatchObject({
    activeBillableStudents: 1, excludedStudents: 0, balanceComplete: true,
  });
  const summary = await platform.query(split.getPlatformReceivablesSummary, {});
  expect(summary.rows.find((row) => row.schoolId === f.schoolId)).toMatchObject({
    activeBillableStudents: 1, rosterCountComplete: true,
  });
  const convertedStudentId = converted.studentId;
  expect(await f.t.run((ctx) => ctx.db.get(f.link.waitlistEntryId))).toMatchObject({ status: "enrolled", studentId: convertedStudentId });
  await expect(f.staff.mutation(capacity.linkWaitlistApplication, linkRequest)).resolves.toEqual({ waitlistEntryId: f.link.waitlistEntryId, replayed: true });
  expect(await f.t.run((ctx) => ctx.db.get(historicalId))).toMatchObject({ status: "expired" });
  const reopened = await f.staff.query(api.functions.academic.studentEnrollment.getStudentProfile, { studentId: convertedStudentId });
  expect(reopened).toMatchObject({ name: "Ada Grace Van Okafor", firstName: "Ada", middleName: "Grace", lastName: "Van Okafor", gender: "Female", dateOfBirth: Date.UTC(2018, 1, 1), address: "Home road", addressSource: "residential", emergencyContact: { source: "primary", name: "Grace Okafor" }, photoUrl: expect.any(String) });
  expect(await f.t.run(ctx => ctx.db.get(convertedStudentId))).toMatchObject({ photoFileName: "photo.jpg", photoContentType: "image/jpeg", familyId: converted.familyId });
  expect(await f.t.run((ctx) => ctx.db.query("admissionNumberClaims").withIndex("by_school_number", (q) => q.eq("schoolId", f.schoolId).eq("number", "ADM/2026/001")).unique())).not.toBeNull();
  expect(await f.t.run((ctx) => ctx.db.query("families").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).collect())).toHaveLength(1);
  expect(await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).collect())).toHaveLength(1);
  const admissionEvents = await f.t.run(ctx => ctx.db.query("studentEnrollmentEvents").withIndex("by_student_revision", q => q.eq("studentId", convertedStudentId)).collect());
  expect(admissionEvents).toHaveLength(1);
  expect(admissionEvents[0]).toMatchObject({ type: "admitted", effectiveDay: new Date(Date.now()).toISOString().slice(0, 10) });
  expect(await f.t.run((ctx) => ctx.db.query("admissionsCommunicationOutbox").withIndex("by_conversion_and_event_key", (q) => q.eq("conversionId", converted._id).eq("eventKey", "portal_parent_linkage")).unique())).toMatchObject({ state: "sent", recipientGuardianId: f.guardianId, attemptCount: 1, sentAt: expect.any(Number) });
  expect(fetch).toHaveBeenCalledWith("https://api.resend.com/emails", expect.objectContaining({ method: "POST" }));
  await expect(f.staff.mutation(reopenDecisionRef, { schoolId: f.schoolId, applicationId: f.applicationId, reasonCode: "POST_CONVERSION_REVIEW" })).rejects.toThrow("completed conversion");
  restoreEmail();
  vi.useRealTimers();
});

it.each(["school", "guardian"] as const)("keeps queued onboarding private when the %s is suspended", async (suspended) => {
  vi.useFakeTimers();
  try {
    const f = await fixture();
    const { conversionId } = await f.staff.mutation(conversionRef, {
      schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "onboarding-status",
      classId: f.classId, admissionNumber: "STATUS/001", familyResolution: { kind: "create" },
    });
    await f.t.mutation(processConversionRef, { conversionId });
    await f.t.mutation(internal.functions.admissions.conversion.queueOnboarding, { conversionId });
    const outboxId = await f.t.run(async (ctx) => {
      const outbox = await ctx.db.query("admissionsCommunicationOutbox")
        .withIndex("by_conversion_and_event_key", q => q.eq("conversionId", conversionId).eq("eventKey", "portal_parent_linkage"))
        .unique();
      if (!outbox) throw new Error("Missing queued onboarding fixture");
      if (suspended === "school") await ctx.db.patch("schools", f.schoolId, { status: "suspended" });
      else await ctx.db.patch("admissionsGuardians", f.guardianId, { status: "suspended" });
      return outbox._id;
    });
    await expect(f.t.mutation(internal.functions.admissions.conversion.claimOnboardingDelivery, { outboxId, now: Date.now() })).resolves.toBeNull();
    expect(await f.t.run(ctx => ctx.db.get(outboxId))).toMatchObject({ state: "failed", lastErrorCode: "ONBOARDING_DELIVERY_CONTEXT_INVALID" });
  } finally {
    vi.useRealTimers();
  }
});

it("keeps onboarding delivery failed when the email provider is not configured", async () => {
  vi.useFakeTimers();
  const priorKey = process.env.RESEND_API_KEY;
  const priorFrom = process.env.MELO_EMAIL_FROM;
  delete process.env.RESEND_API_KEY;
  delete process.env.MELO_EMAIL_FROM;
  const f = await fixture();
  const requested = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "failed-email-delivery", classId: f.classId, admissionNumber: "EMAIL/001", familyResolution: { kind: "create" } });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await f.t.run((ctx) => ctx.db.query("admissionsCommunicationOutbox").withIndex("by_conversion_and_event_key", (q) => q.eq("conversionId", requested.conversionId).eq("eventKey", "portal_parent_linkage")).unique())).toMatchObject({ state: "failed", attemptCount: 5, lastErrorCode: "ONBOARDING_EMAIL_NOT_CONFIGURED" });
  if (priorKey !== undefined) process.env.RESEND_API_KEY = priorKey;
  if (priorFrom !== undefined) process.env.MELO_EMAIL_FROM = priorFrom;
  vi.useRealTimers();
});

it("uses the submitted emergency contact override without copying education history", async () => {
  vi.useFakeTimers();
  const restoreEmail = mockOnboardingEmailDelivery();
  try {
    const f = await fixture({ previousSchool: "Sunrise Nursery", lastClass: "KG 2", emergencyContactName: "Uncle Emeka", emergencyContactPhone: "+234 802 000 1111" });
    await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "emergency-override-conversion", classId: f.classId, admissionNumber: "EMG/001", familyResolution: { kind: "create" } });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    const student = await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).unique());
    if (!student) throw new Error("Conversion did not create a student");
    expect(student).toMatchObject({ emergencyContactMode: "override", guardianName: "Uncle Emeka", guardianPhone: "+234 802 000 1111" });
    expect(student).not.toHaveProperty("previousSchool");
    expect(student).not.toHaveProperty("lastClass");
    expect(await f.staff.query(api.functions.academic.studentEnrollment.getStudentProfile, { studentId: student._id })).toMatchObject({ emergencyContact: { source: "override", name: "Uncle Emeka", phone: "+234 802 000 1111" } });
  } finally {
    restoreEmail();
    vi.useRealTimers();
  }
});

it("requires fresh authentication and a current snapshot-bound accepted paid chain", async () => {
  const f = await fixture();
  const stale = f.t.withIdentity({ tokenIdentifier: "test|conversion-staff", subject: "conversion-staff", issuer: "test", authenticatedAt: Date.now() - 6 * 60_000 });
  const args = { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "conversion-security", classId: f.classId, admissionNumber: "SEC/001", familyResolution: { kind: "create" as const } };
  await expect(stale.mutation(conversionRef, args)).rejects.toThrow("Fresh authentication");
  const current = await f.t.run(async (ctx) => {
    const application = await ctx.db.get(f.applicationId);
    if (!application?.currentDecisionId || !application.latestSnapshotId) throw new Error("accepted context missing");
    return { decisionId: application.currentDecisionId, snapshotId: application.latestSnapshotId };
  });
  const staleSnapshotId = await f.t.run(async (ctx) => {
    const snapshot = await ctx.db.get(current.snapshotId);
    if (!snapshot) throw new Error("snapshot missing");
    return ctx.db.insert("admissionsSubmissionSnapshots", { schoolId: snapshot.schoolId, applicationId: snapshot.applicationId, revision: 0, formVersionId: snapshot.formVersionId, declarationVersionId: snapshot.declarationVersionId, productPriceId: snapshot.productPriceId, requirementsDigest: "stale", canonicalDigest: "stale", signerGuardianId: snapshot.signerGuardianId, signerName: snapshot.signerName, signerRelationship: snapshot.signerRelationship, submittedAt: snapshot.submittedAt - 1, declarationAcceptedAt: snapshot.declarationAcceptedAt, createdAt: snapshot.createdAt - 1 });
  });
  await f.t.run((ctx) => ctx.db.patch(current.decisionId, { snapshotId: staleSnapshotId }));
  await expect(f.staff.mutation(conversionRef, args)).rejects.toThrow("current accepted paid submission");
  await f.t.run(async (ctx) => {
    await ctx.db.patch(current.decisionId, { snapshotId: current.snapshotId });
    const application = await ctx.db.get(f.applicationId);
    if (!application) throw new Error("application missing");
    const entitlement = await ctx.db.get(application.entitlementId);
    if (!entitlement) throw new Error("entitlement missing");
    await ctx.db.patch(entitlement.sourcePurchaseAttemptId, { state: "verification_pending" });
  });
  await expect(f.staff.mutation(conversionRef, args)).rejects.toThrow("current accepted paid submission");
});

it("requires manual-number override authority under governed numbering", async () => {
  const f = await fixture();
  await f.t.run((ctx) => ctx.db.insert("admissionNumberPolicies", { schoolId: f.schoolId, pattern: "{SEQ}", schoolCode: "ADM", campusCode: "MAIN", currentSequence: 0, createdAt: Date.now(), updatedAt: Date.now() }));
  await expect(f.limited.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "unauthorized-number", classId: f.classId, admissionNumber: "MANUAL/001", familyResolution: { kind: "create" } })).rejects.toThrow("override_number");
  expect(await f.t.run((ctx) => ctx.db.query("admissionsConversions").withIndex("by_application", (q) => q.eq("applicationId", f.applicationId)).unique())).toBeNull();
});

it("refreshes reviewed conversion inputs before retrying a retryable failure", async () => {
  const f = await fixture();
  const requested = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "retry-with-current-inputs", classId: f.classId, admissionNumber: "OLD/001", familyResolution: { kind: "create", familyName: "Old Family" }, numberingVersion: 1, numberingFormatVersion: "old-format", numberingCounterKey: "old-counter", numberingCounterVersion: 1, numberingResetPeriod: "continuous" });
  const newClassId = await f.t.run(async (ctx) => {
    await ctx.db.patch(requested.conversionId, { state: "failed_retryable", errorCode: "CONVERSION_RETRY_REQUIRED", leaseExpiresAt: Date.now() - 1 });
    return ctx.db.insert("classes", { schoolId: f.schoolId, name: "Primary 2", gradeName: "Primary 2", level: "primary", createdAt: Date.now(), updatedAt: Date.now() });
  });
  await expect(f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "retry-with-current-inputs", classId: newClassId, admissionNumber: "NEW/002", familyResolution: { kind: "create", familyName: "Current Family" }, numberingVersion: 2, numberingFormatVersion: "current-format", numberingCounterKey: "current-counter", numberingCounterVersion: 3, numberingResetPeriod: "academic_session" })).resolves.toMatchObject({ conversionId: requested.conversionId, state: "requested", replayed: true, errorCode: null });
  expect(await f.t.run((ctx) => ctx.db.get(requested.conversionId))).toMatchObject({ state: "requested", classId: newClassId, requestedAdmissionNumber: "NEW/002", requestedFamilyName: "Current Family", numberingVersion: 2, numberingFormatVersion: "current-format", numberingCounterKey: "current-counter", numberingCounterVersion: 3, numberingResetPeriod: "academic_session" });
});

it("rejects duplicate admission numbers and cross-tenant family resolution without partial canonical writes", async () => {
  const duplicate = await fixture();
  await duplicate.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { schoolId: duplicate.schoolId, authId: "student:duplicate", name: "Existing", email: "existing@student.test", role: "student", createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("students", { schoolId: duplicate.schoolId, classId: duplicate.classId, userId, admissionNumber: "DUP/001", createdAt: 1, updatedAt: 1 });
  });
  const duplicateRequest = await duplicate.staff.mutation(conversionRef, { schoolId: duplicate.schoolId, applicationId: duplicate.applicationId, idempotencyKey: "duplicate-request", classId: duplicate.classId, admissionNumber: "DUP/001", familyResolution: { kind: "create" } });
  await duplicate.t.mutation(processConversionRef, { conversionId: duplicateRequest.conversionId });
  expect(await duplicate.t.run((ctx) => ctx.db.query("admissionsConversions").withIndex("by_application", (q) => q.eq("applicationId", duplicate.applicationId)).unique())).toMatchObject({ state: "failed_terminal", errorCode: "CONVERSION_RESOLUTION_REQUIRED" });
  expect(await duplicate.t.run((ctx) => ctx.db.query("families").withIndex("by_school", (q) => q.eq("schoolId", duplicate.schoolId)).collect())).toHaveLength(0);

  const crossTenant = await fixture();
  const foreignFamilyId = await crossTenant.t.run(async (ctx) => {
    const staffUser = await ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", crossTenant.schoolId)).first();
    if (!staffUser) throw new Error("staff missing");
    return ctx.db.insert("families", { schoolId: crossTenant.otherSchoolId, name: "Foreign", createdAt: 1, updatedAt: 1, createdBy: staffUser._id, updatedBy: staffUser._id });
  });
  const crossRequest = await crossTenant.staff.mutation(conversionRef, { schoolId: crossTenant.schoolId, applicationId: crossTenant.applicationId, idempotencyKey: "cross-tenant-request", classId: crossTenant.classId, admissionNumber: "ADM/002", familyResolution: { kind: "existing", familyId: foreignFamilyId } });
  await crossTenant.t.mutation(processConversionRef, { conversionId: crossRequest.conversionId });
  expect(await crossTenant.t.run((ctx) => ctx.db.get(crossRequest.conversionId))).toMatchObject({ state: "failed_terminal" });
  expect(await crossTenant.t.run((ctx) => ctx.db.query("users").withIndex("by_auth_token_identifier", (q) => q.eq("authTokenIdentifier", "test|conversion-guardian")).collect())).toHaveLength(0);
});

it("blocks manual-number conversion on override gate negatives without canonical writes", async () => {
  const cases = [
    { name: "unconfirmed", extra: {} },
    { name: "short-reason", extra: { overrideConfirmed: true, overrideReason: "short", overrideCounterDecision: "keep" as const } },
    { name: "no-decision", extra: { overrideConfirmed: true, overrideReason: "A sufficiently long override reason for review" } },
  ];
  for (const { name, extra } of cases) {
    const f = await fixture();
    await f.t.run((ctx) => ctx.db.insert("admissionNumberPolicies", { schoolId: f.schoolId, pattern: "{SEQ}", schoolCode: "ADM", campusCode: "MAIN", currentSequence: 0, createdAt: Date.now(), updatedAt: Date.now() }));
    const requested = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: `gate-negative-${name}`, classId: f.classId, admissionNumber: "GATE/001", familyResolution: { kind: "create" as const }, ...extra });
    // Authenticated worker: failures must come from the override gates,
    // not from missing scheduler auth.
    await f.staff.mutation(processConversionRef, { conversionId: requested.conversionId });
    expect(await f.t.run((ctx) => ctx.db.get(requested.conversionId))).toMatchObject({ state: "failed_retryable", errorCode: "CONVERSION_RETRY_REQUIRED" });
    expect(await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("families").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("admissionNumberClaims").withIndex("by_school_number", (q) => q.eq("schoolId", f.schoolId).eq("number", "GATE/001")).unique())).toBeNull();
  }
});

it("completes a governed manual-number conversion through the scheduler path", async () => {
  const f = await fixture();
  await f.t.run((ctx) => ctx.db.insert("admissionNumberPolicies", { schoolId: f.schoolId, pattern: "{SEQ}", schoolCode: "ADM", campusCode: "MAIN", currentSequence: 0, createdAt: Date.now(), updatedAt: Date.now() }));
  const requested = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "governed-keep", classId: f.classId, admissionNumber: "GOV/001", familyResolution: { kind: "create" as const }, overrideConfirmed: true, overrideReason: "Board-approved legacy number", overrideCounterDecision: "keep" });
  // Unauthenticated worker models the prod scheduler (no ambient identity):
  // authority must come from the persisted requestedByUserId.
  await f.t.mutation(processConversionRef, { conversionId: requested.conversionId });
  expect(await f.t.run((ctx) => ctx.db.get(requested.conversionId))).toMatchObject({ state: "succeeded", admissionNumber: "GOV/001" });
  expect(await f.t.run((ctx) => ctx.db.query("admissionNumberClaims").withIndex("by_school_number", (q) => q.eq("schoolId", f.schoolId).eq("number", "GOV/001")).unique())).not.toBeNull();
  expect(await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).collect())).toHaveLength(1);
});

it("does not use a persisted authorized requester when an authenticated worker lacks override authority", async () => {
  const f = await fixture();
  await f.t.run((ctx) => ctx.db.insert("admissionNumberPolicies", { schoolId: f.schoolId, pattern: "{SEQ}", schoolCode: "ADM", campusCode: "MAIN", currentSequence: 0, createdAt: Date.now(), updatedAt: Date.now() }));
  const requested = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "authenticated-worker-denied", classId: f.classId, admissionNumber: "GOV/003", familyResolution: { kind: "create" as const }, overrideConfirmed: true, overrideReason: "Board-approved legacy number", overrideCounterDecision: "keep" });
  await f.limited.mutation(processConversionRef, { conversionId: requested.conversionId });
  expect(await f.t.run((ctx) => ctx.db.get(requested.conversionId))).toMatchObject({ state: "failed_retryable", errorCode: "CONVERSION_RETRY_REQUIRED" });
  expect(await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).collect())).toHaveLength(0);
  expect(await f.t.run((ctx) => ctx.db.query("admissionNumberClaims").withIndex("by_school_number", (q) => q.eq("schoolId", f.schoolId).eq("number", "GOV/003")).unique())).toBeNull();
});

it("rejects scheduler-path governed conversion from a cross-tenant or unauthorized persisted requester", async () => {
  for (const name of ["cross-tenant", "revoked-capability", "mislinked-identity", "duplicate-membership", "legacy-shadow-duplicate"] as const) {
    const f = await fixture();
    await f.t.run((ctx) => ctx.db.insert("admissionNumberPolicies", { schoolId: f.schoolId, pattern: "{SEQ}", schoolCode: "ADM", campusCode: "MAIN", currentSequence: 0, createdAt: Date.now(), updatedAt: Date.now() }));
    const requested = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: `governed-${name}`, classId: f.classId, admissionNumber: "GOV/002", familyResolution: { kind: "create" as const }, overrideConfirmed: true, overrideReason: "Board-approved legacy number", overrideCounterDecision: "keep" });
    await f.t.run(async (ctx) => {
      if (name === "cross-tenant") {
        const foreignUserId = await ctx.db.insert("users", { schoolId: f.otherSchoolId, authId: "foreign:requester", name: "Foreign", email: "foreign@example.test", role: "admin", isSchoolAdmin: true, createdAt: 1, updatedAt: 1 });
        await ctx.db.patch(requested.conversionId, { requestedByUserId: foreignUserId });
      } else if (name === "mislinked-identity") {
        const conversion = await ctx.db.get(requested.conversionId as Id<"admissionsConversions">);
        if (!conversion?.requestedByUserId) throw new Error("persisted requester missing");
        const otherPersonId = await ctx.db.insert("persons", { authTokenIdentifier: "test|mislinked", name: "Mislinked", email: "mislinked@test.invalid", status: "active", createdAt: 1, updatedAt: 1 });
        await ctx.db.patch(conversion.requestedByUserId, { personId: otherPersonId });
      } else if (name === "duplicate-membership") {
        const conversion = await ctx.db.get(requested.conversionId as Id<"admissionsConversions">);
        if (!conversion?.requestedByUserId) throw new Error("persisted requester missing");
        const staffUser = await ctx.db.get(conversion.requestedByUserId);
        if (!staffUser?.personId) throw new Error("persisted requester person missing");
        await ctx.db.insert("branchMemberships", { personId: staffUser.personId, schoolId: f.schoolId, legacyUserId: staffUser._id, status: "suspended", isDefaultBranch: false, joinedAt: 1, updatedAt: 1 });
      } else if (name === "legacy-shadow-duplicate") {
        const conversion = await ctx.db.get(requested.conversionId as Id<"admissionsConversions">);
        if (!conversion?.requestedByUserId) throw new Error("persisted requester missing");
        const staffUser = await ctx.db.get(conversion.requestedByUserId);
        if (!staffUser?.personId) throw new Error("persisted requester person missing");
        const personId = staffUser.personId;
        await ctx.db.patch(staffUser._id, { personId: undefined });
        await ctx.db.insert("branchMemberships", { personId, schoolId: f.schoolId, status: "active", isDefaultBranch: false, joinedAt: 1, updatedAt: 1 });
      } else {
        const conversion = await ctx.db.get(requested.conversionId as Id<"admissionsConversions">);
        const staffUser = conversion?.requestedByUserId ? await ctx.db.get(conversion.requestedByUserId) : null;
        if (!staffUser) throw new Error("persisted requester missing");
        const assignments = await ctx.db.query("membershipRoleAssignments").collect();
        const memberships = await ctx.db.query("branchMemberships").collect();
        const target = memberships.find((row) => row.legacyUserId === staffUser._id && row.schoolId === f.schoolId);
        if (!target) throw new Error("persisted requester membership missing");
        for (const row of assignments.filter((row) => row.membershipId === target._id)) await ctx.db.delete(row._id);
      }
    });
    await f.t.mutation(processConversionRef, { conversionId: requested.conversionId });
    // Ambiguous/missing-membership states need human reconciliation (terminal);
    // other authorization failures stay retryable; both fail closed with no writes.
    const terminal = name === "mislinked-identity" || name === "duplicate-membership" || name === "legacy-shadow-duplicate";
    expect(await f.t.run((ctx) => ctx.db.get(requested.conversionId))).toMatchObject(
      terminal
        ? { state: "failed_terminal", errorCode: "CONVERSION_RESOLUTION_REQUIRED" }
        : { state: "failed_retryable", errorCode: "CONVERSION_RETRY_REQUIRED" },
    );
    expect(await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("families").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("admissionNumberClaims").withIndex("by_school_number", (q) => q.eq("schoolId", f.schoolId).eq("number", "GOV/002")).unique())).toBeNull();
  }
});

it("rejects a second claim on an already-claimed number without canonical writes", async () => {
  const f = await fixture();
  await f.t.run((ctx) => ctx.db.insert("admissionNumberClaims", { schoolId: f.schoolId, number: "CLAIMED/001", createdAt: Date.now() }));
  const requested = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "double-claim", classId: f.classId, admissionNumber: "CLAIMED/001", familyResolution: { kind: "create" as const } });
  await f.t.mutation(processConversionRef, { conversionId: requested.conversionId });
  expect(await f.t.run((ctx) => ctx.db.get(requested.conversionId))).toMatchObject({ state: "failed_terminal", errorCode: "CONVERSION_RESOLUTION_REQUIRED" });
  expect(await f.t.run((ctx) => ctx.db.query("students").withIndex("by_source_application", (q) => q.eq("sourceApplicationId", f.applicationId)).collect())).toHaveLength(0);
  expect(await f.t.run((ctx) => ctx.db.query("families").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).collect())).toHaveLength(0);
});

async function addRetentionDocument(f: Awaited<ReturnType<typeof fixture>>, args: { key: string; applicationId?: Id<"admissionsApplications">; hold?: boolean }) {
  const bytes = new TextEncoder().encode(`retention-${args.key}`);
  const reservationKey = `retention:${args.key}`;
  await f.t.mutation(internal.functions.academic.metering.allocateQuota, { schoolId: f.schoolId, meterType: "storage_bytes", allocatedUnits: 1_000_000 });
  await f.t.mutation(internal.functions.academic.metering.reserveUsageQuota, { schoolId: f.schoolId, meterType: "storage_bytes", unitsRequested: bytes.byteLength, idempotencyKey: reservationKey, operationName: ADMISSIONS_UPLOAD_OPERATION });
  const storageId = await f.t.run((ctx) => ctx.storage.store(new Blob([bytes], { type: "application/pdf" })));
  await f.t.mutation(internal.functions.academic.metering.commitUsageQuota, { schoolId: f.schoolId, meterType: "storage_bytes", idempotencyKey: reservationKey, operationName: ADMISSIONS_UPLOAD_OPERATION, description: "retention test", actualUnits: bytes.byteLength, measurementMetadata: { source: "convex_storage_metadata", measuredAt: Date.now(), reference: args.key } });
  const applicationId = args.applicationId ?? f.applicationId;
  const documentId = await f.t.run((ctx) => ctx.db.insert("admissionsDocuments", { schoolId: f.schoolId, applicationId, category: "supporting", documentKey: args.key, storageId, fileName: `${args.key}.pdf`, mimeType: "application/pdf", byteSize: bytes.byteLength, sha256: "stored", version: 1, state: "uploaded", sensitivity: "child_confidential", retentionHold: args.hold ?? false, quotaReservationKey: reservationKey, storageAccountingInitializedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now() }));
  return { documentId, storageId, bytes: bytes.byteLength };
}

it("enforces prospective never/minimum/archive/delete timing, holds, workflow/photo blockers, and idempotent manual/cron cleanup", async () => {
  const f = await fixture();
  expect(await f.staff.query(getPolicyRef, { schoolId: f.schoolId })).toMatchObject({ mode: "never", version: 0 });
  const neverPolicy = await f.staff.mutation(setPolicyRef, { schoolId: f.schoolId, mode: "never", expectedVersion: 0 });
  await expect(f.staff.mutation(setPolicyRef, { schoolId: f.schoolId, mode: "archive", archiveAfterDays: 29, expectedVersion: 1 })).rejects.toThrow("at least 30 days");
  const policy = await f.staff.mutation(setPolicyRef, { schoolId: f.schoolId, mode: "archive", archiveAfterDays: 30, expectedVersion: 1 });
  const terminalAt = Date.now() - 31 * DAY_MS;
  await f.t.run((ctx) => ctx.db.patch(f.applicationId, { state: "rejected", terminalOutcomeAt: terminalAt, retentionPolicyId: policy.policyId, currentDecisionId: undefined }));
  const laterPolicy = await f.staff.mutation(setPolicyRef, { schoolId: f.schoolId, mode: "never", expectedVersion: 2 });
  expect(laterPolicy.version).toBe(3);
  expect(await f.t.run((ctx) => ctx.db.query("admissionsRetentionJobs").withIndex("by_school_and_policy_key", (q) => q.eq("schoolId", f.schoolId).eq("policyKey", "document_cleanup")).unique())).toMatchObject({ policyVersion: "2", state: "running" });
  const clock = vi.spyOn(Date, "now");

  const priorVersionCronDocument = await addRetentionDocument(f, { key: "prior-version-cron" });
  const cronNow = terminalAt + 100 * DAY_MS;
  for (let offset = 0; offset < 3; offset += 1) await f.t.mutation(processRetentionCleanupRef, { now: cronNow + offset * 2, limit: 20 });
  expect(await f.t.run((ctx) => ctx.db.get(priorVersionCronDocument.documentId))).toMatchObject({ state: "archived" });

  const due = await addRetentionDocument(f, { key: "due-document" });
  await expect(f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: "due-document", now: terminalAt + 100 * DAY_MS })).rejects.toThrow("Unexpected field");
  clock.mockReturnValue(terminalAt + 31 * DAY_MS);
  const archived = await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: "due-document" });
  expect(archived).toMatchObject({ changed: true, state: "archived", blocker: null });
  expect(await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: "due-document" })).toMatchObject({ changed: false, state: "archived", blocker: null });
  clock.mockReturnValue(terminalAt + 60 * DAY_MS);
  expect(await f.staff.mutation(deleteRef, { schoolId: f.schoolId, documentKey: "due-document" })).toMatchObject({ changed: false, blocker: "DELETE_NOT_DUE" });
  clock.mockReturnValue(terminalAt + 62 * DAY_MS);
  const deleted = await f.staff.mutation(deleteRef, { schoolId: f.schoolId, documentKey: "due-document" });
  expect(deleted).toMatchObject({ changed: true, state: "deleted", blocker: null });
  expect(await f.t.run((ctx) => ctx.storage.get(due.storageId))).toBeNull();
  clock.mockReturnValue(terminalAt + 100 * DAY_MS);
  expect(await f.staff.mutation(deleteRef, { schoolId: f.schoolId, documentKey: "due-document" })).toMatchObject({ changed: false, state: "deleted", blocker: null });

  await addRetentionDocument(f, { key: "held-document", hold: true });
  expect(await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: "held-document" })).toMatchObject({ blocker: "LEGAL_OR_RETENTION_HOLD" });
  await addRetentionDocument(f, { key: "workflow-document" });
  const staffUser = await f.t.run((ctx) => ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).first());
  if (!staffUser) throw new Error("staff missing");
  await f.t.run((ctx) => ctx.db.insert("admissionsReviewAssignments", { schoolId: f.schoolId, applicationId: f.applicationId, assigneeUserId: staffUser._id, role: "reviewer", state: "assigned", assignedByUserId: staffUser._id, createdAt: Date.now(), updatedAt: Date.now() }));
  expect(await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: "workflow-document" })).toMatchObject({ changed: true, blocker: null });

  const [noPolicyApplication, neverPolicyApplication] = await f.t.run(async (ctx) => {
    const original = await ctx.db.get(f.applicationId);
    if (!original) throw new Error("application missing");
    const common = { schoolId: original.schoolId, guardianId: original.guardianId, entitlementId: original.entitlementId, programmeId: original.programmeId, intakeId: original.intakeId, productId: original.productId, priceId: original.priceId, formVersionId: original.formVersionId, declarationVersionId: original.declarationVersionId, state: "rejected" as const, currentRevision: 1, draftVersion: 1, terminalOutcomeAt: terminalAt, createdAt: terminalAt, updatedAt: terminalAt };
    return await Promise.all([
      ctx.db.insert("admissionsApplications", { ...common, publicId: "legacy-no-policy" }),
      ctx.db.insert("admissionsApplications", { ...common, publicId: "prospective-never-policy", retentionPolicyId: neverPolicy.policyId }),
    ]);
  });
  await addRetentionDocument(f, { key: "legacy-document", applicationId: noPolicyApplication });
  expect(await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: "legacy-document" })).toMatchObject({ blocker: "NO_PROSPECTIVE_POLICY" });
  await addRetentionDocument(f, { key: "never-document", applicationId: neverPolicyApplication });
  expect(await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: "never-document" })).toMatchObject({ blocker: "POLICY_NEVER" });

  const cron = await f.t.mutation(processRetentionCleanupRef, { now: terminalAt + 100 * DAY_MS, limit: 20 });
  expect(cron.inspected).toBeLessThanOrEqual(20);
  const cronReplay = await f.t.mutation(processRetentionCleanupRef, { now: terminalAt + 100 * DAY_MS, limit: 20 });
  expect(cronReplay.inspected).toBeLessThanOrEqual(20);
  clock.mockRestore();
});

it("advances a persisted retention cursor fairly across equally-timestamped blocked documents", async () => {
  const f = await fixture();
  const policy = await f.staff.mutation(setPolicyRef, { schoolId: f.schoolId, mode: "archive", archiveAfterDays: 30, expectedVersion: 0 });
  const terminalAt = Date.now() - 31 * DAY_MS;
  await f.t.run((ctx) => ctx.db.patch(f.applicationId, { state: "rejected", terminalOutcomeAt: terminalAt, retentionPolicyId: policy.policyId, currentDecisionId: undefined }));
  const first = await addRetentionDocument(f, { key: "fair-one", hold: true });
  const second = await addRetentionDocument(f, { key: "fair-two", hold: true });
  await f.t.run(async (ctx) => { await ctx.db.patch(first.documentId, { updatedAt: 1 }); await ctx.db.patch(second.documentId, { updatedAt: 1 }); });
  const now = terminalAt + 100 * DAY_MS;
  expect(await f.t.mutation(processRetentionCleanupRef, { now, limit: 1 })).toMatchObject({ inspected: 1, blocked: 1 });
  expect(await f.t.mutation(processRetentionCleanupRef, { now: now + 2, limit: 1 })).toMatchObject({ inspected: 1, blocked: 1 });
  const job = await f.t.run((ctx) => ctx.db.query("admissionsRetentionJobs").withIndex("by_school_and_policy_key", (q) => q.eq("schoolId", f.schoolId).eq("policyKey", "document_cleanup")).order("desc").first());
  expect(job?.cursor).toContain("creationTime");
});

it("batches up to 25 due documents per job invocation and continues immediately when more remain", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-13T03:00:00.000Z"));
  const f = await fixture();
  const policy = await f.staff.mutation(setPolicyRef, { schoolId: f.schoolId, mode: "archive", archiveAfterDays: 30, expectedVersion: 0 });
  const terminalAt = Date.now() - 31 * DAY_MS;
  await f.t.run((ctx) => ctx.db.patch(f.applicationId, { state: "rejected", terminalOutcomeAt: terminalAt, retentionPolicyId: policy.policyId, currentDecisionId: undefined }));
  const first = await addRetentionDocument(f, { key: "continued-one" });
  const second = await addRetentionDocument(f, { key: "continued-two" });
  expect(await f.t.mutation(processRetentionCleanupRef, { limit: 1 })).toMatchObject({ inspected: 1, archived: 1 });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await f.t.run(async (ctx) => Promise.all([ctx.db.get(first.documentId), ctx.db.get(second.documentId)]))).toMatchObject([{ state: "archived" }, { state: "archived" }]);

  const third = await addRetentionDocument(f, { key: "batched-one" });
  const fourth = await addRetentionDocument(f, { key: "batched-two" });
  await f.t.run(async (ctx) => {
    const job = await ctx.db.query("admissionsRetentionJobs").withIndex("by_school_and_policy_key", (q) => q.eq("schoolId", f.schoolId).eq("policyKey", "document_cleanup")).order("desc").first();
    if (job) await ctx.db.patch(job._id, { scheduledAt: Date.now(), cursor: JSON.stringify({ stateIndex: 0, updatedAt: 0 }) });
  });
  expect(await f.t.mutation(processRetentionCleanupRef, { limit: 25 })).toMatchObject({ archived: 2 });
  expect(await f.t.run(async (ctx) => Promise.all([ctx.db.get(third.documentId), ctx.db.get(fourth.documentId)]))).toMatchObject([{ state: "archived" }, { state: "archived" }]);
  vi.useRealTimers();
});

it("blocks accepted-document retention before conversion and while selected student-photo provenance remains", async () => {
  vi.useFakeTimers();
  const restoreEmail = mockOnboardingEmailDelivery();
  const f = await fixture();
  const policy = await f.staff.mutation(setPolicyRef, { schoolId: f.schoolId, mode: "archive", archiveAfterDays: 30, expectedVersion: 0 });
  const terminalAt = Date.now() - 31 * DAY_MS;
  await f.t.run((ctx) => ctx.db.patch(f.applicationId, { terminalOutcomeAt: terminalAt, retentionPolicyId: policy.policyId }));
  expect(await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: f.photoDocumentKey })).toMatchObject({ blocker: "APPLICATION_NOT_TERMINAL" });
  const converted = await f.staff.mutation(conversionRef, { schoolId: f.schoolId, applicationId: f.applicationId, idempotencyKey: "photo-retention-conversion", classId: f.classId, admissionNumber: "PHOTO/001", familyResolution: { kind: "create" }, photoDocumentKey: f.photoDocumentKey });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await f.t.run((ctx) => ctx.db.query("admissionsCommunicationOutbox").withIndex("by_conversion_and_event_key", (q) => q.eq("conversionId", converted.conversionId).eq("eventKey", "portal_parent_linkage")).unique())).toMatchObject({ state: "sent" });
  expect(await f.staff.mutation(archiveRef, { schoolId: f.schoolId, documentKey: f.photoDocumentKey })).toMatchObject({ blocker: "STUDENT_PHOTO_SOURCE" });
  restoreEmail();
  vi.useRealTimers();
});
