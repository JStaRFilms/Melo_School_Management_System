import { ConvexError, v } from "convex/values";
import { normalizeOptionalPhone } from "../academic/familyContactPhone";
import { isEmailAddress } from "../foundation/normalize";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { getReadableUserName, resolveStoredUserNameFields } from "../academic/studentNameCompat";
import { mutation, query } from "../../_generated/server";
import type { Doc } from "../../_generated/dataModel";
import {
  admissionsError,
  isApplicationEditable,
  mergeCorrectionScopes,
  normalizeRequiredText,
  recordAdmissionsAudit,
  requireAdmissionsModuleEnabled,
  requireGuardian,
  requireOwnedApplication,
  sha256Hex,
  normalizeSlug,
} from "./shared";
import { getCurrentRetentionPolicy } from "./retention";
import { conditionMatches, parseSerializedValue, validateAnswerForField } from "./validation";

const optionalProfileText = v.optional(v.string());
const optionalProfileTextInput = v.optional(v.union(v.string(), v.null()));

const draftProfileValidator = v.object({
  firstName: v.string(),
  lastName: v.string(),
  middleName: v.optional(v.union(v.string(), v.null())),
  dateOfBirth: v.number(),
  gender: v.optional(v.string()),
  preferredName: v.optional(v.string()),
  nationality: v.optional(v.string()),
  countryOfBirth: v.optional(v.string()),
  address: v.optional(v.string()),
  previousSchool: optionalProfileText,
  lastClass: optionalProfileText,
  emergencyContactName: optionalProfileText,
  emergencyContactPhone: optionalProfileText,
});

const profileInputValidator = draftProfileValidator.extend({
  previousSchool: optionalProfileTextInput,
  lastClass: optionalProfileTextInput,
  emergencyContactName: optionalProfileTextInput,
  emergencyContactPhone: optionalProfileTextInput,
});

const answerInputValidator = v.object({
  fieldKey: v.string(),
  valueType: v.union(v.literal("string"), v.literal("number"), v.literal("boolean"), v.literal("string_array"), v.literal("date")),
  serializedValue: v.string(),
});

const contactInputValidator = v.object({
  fullName: v.string(),
  firstName: v.optional(v.string()),
  middleName: v.optional(v.union(v.string(), v.null())),
  lastName: v.optional(v.string()),
  addressMode: v.optional(v.union(v.literal("residential"), v.literal("different"))),
  relationship: v.string(),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  address: v.optional(v.string()),
});

const draftFieldDefinitionValidator = v.object({
  fieldKey: v.string(),
  sectionKey: v.string(),
  kind: v.string(),
  label: v.string(),
  helpText: v.union(v.string(), v.null()),
  requiredMode: v.string(),
  dataClass: v.string(),
  purpose: v.union(v.string(), v.null()),
  validationJson: v.string(),
  conditionalRuleJson: v.union(v.string(), v.null()),
  order: v.number(),
});

const draftRequirementDefinitionValidator = v.object({
  requirementId: v.id("admissionsDocumentRequirements"),
  requirementKey: v.string(),
  category: v.string(),
  label: v.string(),
  requiredMode: v.string(),
  acceptedMimeTypes: v.array(v.string()),
  maxBytes: v.number(),
  maxFiles: v.number(),
  sensitivity: v.string(),
  purpose: v.string(),
  conditionJson: v.union(v.string(), v.null()),
  order: v.number(),
});

function normalizedName(firstName: string, lastName: string, middleName?: string) {
  return [firstName, middleName, lastName].filter(Boolean).join(" ").trim().toLowerCase().replace(/\s+/g, " ");
}

function assertDraftMutationKey(value: string) {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(value)) throw new ConvexError("A bounded draft mutation key is required");
}

function nextOptionalProfileText(value: string | null | undefined, existing: string | undefined, label: string, limit: number) {
  if (value === undefined) return existing;
  const normalized = value?.trim().replace(/\s+/g, " ");
  if (!normalized) return undefined;
  if (normalized.length > limit) throw new ConvexError(`${label} must be ${limit} characters or fewer`);
  return normalized;
}

function extraProfileFields(profile: Doc<"admissionsApplicantProfiles">) {
  // Omit absent keys so submissions without the new fields keep the legacy digest.
  return {
    ...(profile.previousSchool ? { previousSchool: profile.previousSchool } : {}),
    ...(profile.lastClass ? { lastClass: profile.lastClass } : {}),
    ...(profile.emergencyContactName && profile.emergencyContactPhone
      ? { emergencyContactName: profile.emergencyContactName, emergencyContactPhone: profile.emergencyContactPhone }
      : {}),
  };
}

function canonicalApplicantProfile(profile: Doc<"admissionsApplicantProfiles">) {
  return { firstName: profile.firstName, lastName: profile.lastName, middleName: profile.middleName ?? null, dateOfBirth: profile.dateOfBirth, gender: profile.gender ?? null, preferredName: profile.preferredName ?? null, nationality: profile.nationality ?? null, countryOfBirth: profile.countryOfBirth ?? null, address: profile.address ?? null, ...extraProfileFields(profile) };
}

function canonicalPrimaryContact(primaryContact: Doc<"admissionsApplicationContacts"> | null, guardian: Doc<"admissionsGuardians">, signer: { signerName: string; signerRelationship: string }) {
  return primaryContact
    ? { fullName: primaryContact.fullName, firstName: primaryContact.firstName ?? null, middleName: primaryContact.middleName ?? null, lastName: primaryContact.lastName ?? null, addressMode: primaryContact.addressMode ?? null, relationship: primaryContact.relationship, email: primaryContact.email ?? guardian.normalizedEmail, phone: primaryContact.phone ?? null, address: primaryContact.address ?? null }
    : { fullName: signer.signerName, relationship: signer.signerRelationship, email: guardian.normalizedEmail, phone: guardian.normalizedPhone ?? null, address: null };
}

function submittedDocumentVersions(items: Doc<"admissionsSubmissionSnapshotItems">[]) {
  const versions = new Map<string, number>();
  for (const item of items) {
    if (item.kind !== "document_manifest") continue;
    try {
      const parsed: unknown = JSON.parse(item.serializedValue);
      if (!parsed || typeof parsed !== "object") throw new Error("invalid manifest");
      const requirementId = Reflect.get(parsed, "requirementId");
      const version = Reflect.get(parsed, "version");
      if (requirementId !== null && typeof requirementId !== "string") throw new Error("invalid requirement");
      if (!Number.isSafeInteger(version) || Number(version) < 1) throw new Error("invalid version");
      if (typeof requirementId === "string") versions.set(requirementId, Math.max(versions.get(requirementId) ?? 0, Number(version)));
    } catch {
      throw new ConvexError("Submitted document correction evidence is unavailable");
    }
  }
  return versions;
}

function unchangedCorrections(
  scope: NonNullable<ReturnType<typeof mergeCorrectionScopes>>,
  snapshotItems: Doc<"admissionsSubmissionSnapshotItems">[],
  profile: ReturnType<typeof canonicalApplicantProfile> | undefined,
  contact: ReturnType<typeof canonicalPrimaryContact> | undefined,
  requestedEntryLabel: string | undefined,
  answers: ReadonlyMap<string, Doc<"admissionsApplicationAnswers">>,
  documents: Doc<"admissionsDocuments">[],
) {
  const priorVersions = submittedDocumentVersions(snapshotItems);
  const unchangedRequirementIds = scope.requirementIds.filter((requirementId) => !documents.some((document) =>
    document.requirementId === requirementId && (document.state === "uploaded" || document.state === "accepted")
    && document.version > (priorVersions.get(requirementId) ?? 0),
  ));
  const coreValues = new Map([
    ["profile", JSON.stringify(profile)],
    ["primaryContact", JSON.stringify(contact)],
    ["requestedEntryLabel", requestedEntryLabel?.trim()],
  ]);
  const priorItems = new Map(snapshotItems.map((item) => [item.itemKey, item]));
  const unchangedFieldKeys = scope.fieldKeys.filter((fieldKey) => {
    if (coreValues.has(fieldKey)) return priorItems.get(fieldKey)?.serializedValue === coreValues.get(fieldKey);
    const prior = priorItems.get(`answer:${fieldKey}`);
    const answer = answers.get(fieldKey);
    return prior?.serializedValue === answer?.serializedValue && prior?.valueType === answer?.valueType;
  });
  return { unchangedFieldKeys, unchangedRequirementIds };
}

/** Paid ownership recovery remains available after module suspension so a verified entitlement is never stranded. */
export const createOrResume = mutation({
  args: { entitlementId: v.id("admissionsEntitlements") },
  returns: v.object({ applicationId: v.id("admissionsApplications"), publicId: v.string(), state: v.string(), replayed: v.boolean() }),
  handler: async (ctx, args) => {
    const { guardian } = await requireOwnedEntitlement(ctx, args.entitlementId);
    const entitlement = await ctx.db.get(args.entitlementId);
    if (!entitlement) throw new ConvexError("Entitlement not found");
    const existing = await ctx.db.query("admissionsApplications").withIndex("by_entitlement", (q) => q.eq("entitlementId", entitlement._id)).unique();
    if (existing) {
      if (existing.guardianId !== guardian._id || existing.schoolId !== entitlement.schoolId) admissionsError("NOT_FOUND_OR_DENIED", "Application not found");
      return { applicationId: existing._id, publicId: existing.publicId, state: existing.state, replayed: true };
    }
    if (entitlement.state !== "available") {
      if (entitlement.applicationId) {
        const linked = await ctx.db.get(entitlement.applicationId);
        if (linked && linked.guardianId === guardian._id) return { applicationId: linked._id, publicId: linked.publicId, state: linked.state, replayed: true };
      }
      admissionsError("APPLICATION_ALREADY_EXISTS", "This application slot is not available");
    }
    const [product, intake] = await Promise.all([ctx.db.get(entitlement.productId), ctx.db.get(entitlement.intakeId)]);
    if (!product || !intake || product.schoolId !== entitlement.schoolId || intake.schoolId !== entitlement.schoolId || product.intakeId !== intake._id) throw new ConvexError("Entitlement campaign context is invalid");
    const forms = await ctx.db.query("admissionsFormVersions").withIndex("by_intake_and_status", (q) => q.eq("intakeId", intake._id).eq("status", "published")).take(2);
    const declarations = await ctx.db.query("admissionsDeclarationVersions").withIndex("by_programme_and_status", (q) => q.eq("programmeId", intake.programmeId).eq("status", "published")).take(2);
    const purchase = await ctx.db.get(entitlement.sourcePurchaseAttemptId);
    if (forms.length !== 1 || declarations.length !== 1 || !purchase || purchase.state !== "paid" || purchase.entitlementId !== entitlement._id) throw new ConvexError("Paid entitlement is not bound to one published application form");
    const now = Date.now();
    const applicationId = await ctx.db.insert("admissionsApplications", {
      schoolId: entitlement.schoolId,
      guardianId: guardian._id,
      entitlementId: entitlement._id,
      programmeId: intake.programmeId,
      intakeId: intake._id,
      productId: product._id,
      priceId: purchase.priceId,
      formVersionId: forms[0]._id,
      declarationVersionId: declarations[0]._id,
      publicId: crypto.randomUUID(),
      state: "draft",
      currentRevision: 0,
      draftVersion: 0,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(entitlement._id, { state: "reserved", applicationId, reservedAt: now, updatedAt: now });
    await recordAdmissionsAudit(ctx, { schoolId: entitlement.schoolId, actorKind: "guardian", actorGuardianId: guardian._id, action: "application.create", entityType: "admissionsApplication", entityId: applicationId, applicationId });
    const application = await ctx.db.get(applicationId);
    if (!application) throw new ConvexError("Application was not persisted");
    return { applicationId, publicId: application.publicId, state: application.state, replayed: false };
  },
});

async function requireOwnedEntitlement(ctx: Parameters<typeof requireOwnedApplication>[0], entitlementId: Doc<"admissionsEntitlements">["_id"]) {
  const guardian = await requireGuardian(ctx);
  const entitlement = await ctx.db.get(entitlementId);
  if (!entitlement || entitlement.guardianId !== guardian._id) admissionsError("NOT_FOUND_OR_DENIED", "Application slot not found");
  return { guardian, entitlement };
}

export const saveDraft = mutation({
  args: {
    applicationId: v.id("admissionsApplications"),
    expectedVersion: v.number(),
    mutationKey: v.string(),
    requestedEntryLabel: v.optional(v.string()),
    profile: v.optional(profileInputValidator),
    primaryContact: v.optional(contactInputValidator),
    answers: v.array(answerInputValidator),
    clearAnswerKeys: v.optional(v.array(v.string())),
  },
  returns: v.object({ draftVersion: v.number(), replayed: v.boolean() }),
  handler: async (ctx, args) => {
    const { guardian, application } = await requireOwnedApplication(ctx, args.applicationId);
    await requireAdmissionsModuleEnabled(ctx, application.schoolId);
    assertDraftMutationKey(args.mutationKey);
    if (!isApplicationEditable(application.state) || application.financialHoldAt !== undefined) admissionsError("APPLICATION_LOCKED", "Submitted or financially held application data is locked");
    const clearAnswerKeys = args.clearAnswerKeys ?? [];
    if (args.answers.length > 100 || clearAnswerKeys.length > 100 || new Set(args.answers.map((answer) => answer.fieldKey)).size !== args.answers.length || new Set(clearAnswerKeys).size !== clearAnswerKeys.length || clearAnswerKeys.some((key) => args.answers.some((answer) => answer.fieldKey === key))) throw new ConvexError("Draft answer changes must be unique and bounded");
    const digest = await sha256Hex(JSON.stringify({ requestedEntryLabel: args.requestedEntryLabel ?? null, profile: args.profile ?? null, primaryContact: args.primaryContact ?? null, answers: args.answers, clearAnswerKeys }));
    if (application.lastDraftMutationKey === args.mutationKey) {
      if (application.lastDraftMutationDigest !== digest) throw new ConvexError("Draft mutation key was replayed with different content");
      return { draftVersion: application.draftVersion, replayed: true };
    }
    if (args.expectedVersion !== application.draftVersion) admissionsError("DRAFT_VERSION_CONFLICT", `Draft changed; current version is ${application.draftVersion}`);
    if (application.state === "changes_requested") {
      const events = await ctx.db.query("admissionsReviewEvents").withIndex("by_application_and_created_at", (q) => q.eq("applicationId", application._id)).order("desc").take(501);
      if (events.length > 500) throw new ConvexError("Application correction history exceeds the supported bound");
      const scope = mergeCorrectionScopes(events, application.latestSnapshotId);
      if (!scope || (args.profile && !scope.fieldKeys.includes("profile")) || (args.primaryContact && !scope.fieldKeys.includes("primaryContact")) || (args.requestedEntryLabel !== undefined && !scope.fieldKeys.includes("requestedEntryLabel")) || args.answers.some((answer) => !scope.fieldKeys.includes(answer.fieldKey)) || clearAnswerKeys.some((key) => !scope.fieldKeys.includes(key))) {
        admissionsError("APPLICATION_LOCKED", "Only requested corrections may be changed");
      }
    }
    const fieldRows = await ctx.db.query("admissionsFormFields").withIndex("by_form_version_and_order", (q) => q.eq("formVersionId", application.formVersionId)).take(101);
    if (fieldRows.length > 100) throw new ConvexError("Application form exceeds the supported field bound");
    const fields = new Map(fieldRows.filter((field) => field.status === "active").map((field) => [field.fieldKey, field]));
    if (args.answers.some((answer) => !fields.has(answer.fieldKey)) || clearAnswerKeys.some((key) => !fields.has(key))) throw new ConvexError("Draft answer does not match the published form");
    for (const answer of args.answers) {
      const field = fields.get(answer.fieldKey);
      if (!field) throw new ConvexError("Application field was not found");
      validateAnswerForField(field, answer.valueType, answer.serializedValue);
    }
    for (const key of clearAnswerKeys) {
      if (fields.get(key)?.requiredMode === "required") throw new ConvexError("A required answer cannot be cleared");
    }
    const now = Date.now();
    if (args.profile) {
      const firstName = normalizeRequiredText(args.profile.firstName, "First name", 100);
      const lastName = normalizeRequiredText(args.profile.lastName, "Last name", 100);
      if (!Number.isSafeInteger(args.profile.dateOfBirth) || args.profile.dateOfBirth <= 0 || args.profile.dateOfBirth >= now) throw new ConvexError("A valid date of birth is required");
      const existingProfile = await ctx.db.query("admissionsApplicantProfiles").withIndex("by_application", (q) => q.eq("applicationId", application._id)).unique();
      const parts = normalizeStructuredPersonName({ firstName, lastName, middleName: args.profile.middleName === undefined ? existingProfile?.middleName : args.profile.middleName });
      const previousSchool = nextOptionalProfileText(args.profile.previousSchool, existingProfile?.previousSchool, "Previous school", 160);
      const lastClass = nextOptionalProfileText(args.profile.lastClass, existingProfile?.lastClass, "Last class", 80);
      const emergencyContactName = nextOptionalProfileText(args.profile.emergencyContactName, existingProfile?.emergencyContactName, "Emergency contact name", 160);
      let emergencyContactPhone = nextOptionalProfileText(args.profile.emergencyContactPhone, existingProfile?.emergencyContactPhone, "Emergency contact phone", 40);
      if (args.profile.emergencyContactPhone !== undefined) {
        try {
          if (emergencyContactPhone && !/^\+?[\d\s().-]+$/.test(emergencyContactPhone)) throw new Error("Invalid phone characters");
          emergencyContactPhone = normalizeOptionalPhone(emergencyContactPhone);
        } catch {
          throw new ConvexError("Emergency contact phone must be a valid phone number with 7 to 15 digits");
        }
      }
      if (Boolean(emergencyContactName) !== Boolean(emergencyContactPhone)) throw new ConvexError("Emergency contact name and phone must be provided together");
      const profile = {
        firstName: parts.firstName ?? firstName,
        lastName: parts.lastName ?? lastName,
        middleName: parts.middleName,
        dateOfBirth: args.profile.dateOfBirth,
        gender: args.profile.gender?.trim().slice(0, 40) || undefined,
        preferredName: args.profile.preferredName?.trim().slice(0, 100) || undefined,
        nationality: args.profile.nationality?.trim().slice(0, 100) || undefined,
        countryOfBirth: args.profile.countryOfBirth?.trim().slice(0, 100) || undefined,
        address: args.profile.address?.trim().slice(0, 500) || undefined,
        previousSchool,
        lastClass,
        emergencyContactName,
        emergencyContactPhone,
        normalizedName: normalizedName(parts.firstName ?? firstName, parts.lastName ?? lastName, parts.middleName),
        updatedAt: now,
      };
      if (existingProfile) await ctx.db.patch(existingProfile._id, profile);
      else await ctx.db.insert("admissionsApplicantProfiles", { schoolId: application.schoolId, applicationId: application._id, ...profile, createdAt: now });
    }
    if (args.primaryContact) {
      const fullName = normalizeRequiredText(args.primaryContact.fullName, "Primary contact name", 160);
      const relationship = normalizeRequiredText(args.primaryContact.relationship, "Primary contact relationship", 80);
      const email = args.primaryContact.email?.trim().toLowerCase() || undefined;
      if (email && !isEmailAddress(email)) throw new ConvexError("Primary contact email is invalid");
      const existingContact = await ctx.db.query("admissionsApplicationContacts").withIndex("by_application_and_contact_key", (q) => q.eq("applicationId", application._id).eq("contactKey", "primary")).unique();
      const names = resolveStoredUserNameFields({ name: fullName, firstName: args.primaryContact.firstName, middleName: args.primaryContact.middleName, lastName: args.primaryContact.lastName,
        fallbackName: existingContact?.fullName, fallbackFirstName: existingContact?.firstName, fallbackMiddleName: existingContact?.middleName, fallbackLastName: existingContact?.lastName });
      const contact = { fullName: names.name, firstName: names.firstName, middleName: names.middleName, lastName: names.lastName,
        addressMode: args.primaryContact.addressMode ?? existingContact?.addressMode, relationship, email,
        phone: args.primaryContact.phone?.trim().slice(0, 40) || undefined,
        address: args.primaryContact.addressMode === "residential" ? undefined : args.primaryContact.address?.trim().slice(0, 500) || undefined, updatedAt: now };
      if (existingContact) await ctx.db.patch(existingContact._id, contact);
      else await ctx.db.insert("admissionsApplicationContacts", { schoolId: application.schoolId, applicationId: application._id, contactKey: "primary", kind: "guardian", ...contact, isApplicantGuardian: true, isPrimary: true, createdAt: now });
    }
    for (const key of clearAnswerKeys) {
      const existing = await ctx.db.query("admissionsApplicationAnswers").withIndex("by_application_and_field_key", (q) => q.eq("applicationId", application._id).eq("fieldKey", key)).unique();
      if (existing) await ctx.db.delete(existing._id);
    }
    for (const answer of args.answers) {
      const field = fields.get(answer.fieldKey);
      if (!field) throw new ConvexError("Application field was not found");
      const existing = await ctx.db.query("admissionsApplicationAnswers").withIndex("by_application_and_field_key", (q) => q.eq("applicationId", application._id).eq("fieldKey", answer.fieldKey)).unique();
      if (existing) await ctx.db.patch(existing._id, { valueType: answer.valueType, serializedValue: answer.serializedValue, valueVersion: existing.valueVersion + 1, updatedAt: now });
      else await ctx.db.insert("admissionsApplicationAnswers", { schoolId: application.schoolId, applicationId: application._id, formFieldId: field._id, fieldKey: field.fieldKey, valueType: answer.valueType, serializedValue: answer.serializedValue, dataClass: field.dataClass, valueVersion: 1, createdAt: now, updatedAt: now });
    }
    const draftVersion = application.draftVersion + 1;
    await ctx.db.patch(application._id, { ...(args.requestedEntryLabel !== undefined ? { requestedEntryLabel: args.requestedEntryLabel.trim().slice(0, 120) || undefined } : {}), draftVersion, lastDraftMutationKey: args.mutationKey, lastDraftMutationDigest: digest, updatedAt: now });
    await recordAdmissionsAudit(ctx, { schoolId: application.schoolId, actorKind: "guardian", actorGuardianId: guardian._id, action: "application.save_draft", entityType: "admissionsApplication", entityId: application._id, applicationId: application._id, metadata: { draftVersion } });
    return { draftVersion, replayed: false };
  },
});

export const submit = mutation({
  args: { applicationId: v.id("admissionsApplications"), expectedVersion: v.number(), submissionKey: v.string(), signerName: v.string(), signerRelationship: v.string(), declarationAccepted: v.boolean() },
  returns: v.object({ snapshotId: v.id("admissionsSubmissionSnapshots"), revision: v.number(), replayed: v.boolean() }),
  handler: async (ctx, args) => {
    const { guardian, application } = await requireOwnedApplication(ctx, args.applicationId);
    await requireAdmissionsModuleEnabled(ctx, application.schoolId);
    assertDraftMutationKey(args.submissionKey);
    if (application.lastSubmissionKey === args.submissionKey && application.latestSnapshotId) return { snapshotId: application.latestSnapshotId, revision: application.currentRevision, replayed: true };
    if (!isApplicationEditable(application.state) || application.financialHoldAt !== undefined) admissionsError("APPLICATION_LOCKED", "Application cannot be submitted in its current state");
    if (args.expectedVersion !== application.draftVersion) admissionsError("DRAFT_VERSION_CONFLICT", `Draft changed; current version is ${application.draftVersion}`);
    if (!args.declarationAccepted) admissionsError("APPLICATION_INCOMPLETE", "The published declaration must be accepted");
    const [profile, primaryContact, fields, answers, requirements, documents, form, declaration, entitlement, intake, programme, product, price] = await Promise.all([
      ctx.db.query("admissionsApplicantProfiles").withIndex("by_application", (q) => q.eq("applicationId", application._id)).unique(),
      ctx.db.query("admissionsApplicationContacts").withIndex("by_application_and_is_primary", (q) => q.eq("applicationId", application._id).eq("isPrimary", true)).unique(),
      ctx.db.query("admissionsFormFields").withIndex("by_form_version_and_order", (q) => q.eq("formVersionId", application.formVersionId)).take(101),
      ctx.db.query("admissionsApplicationAnswers").withIndex("by_application_and_field_key", (q) => q.eq("applicationId", application._id)).take(101),
      ctx.db.query("admissionsDocumentRequirements").withIndex("by_form_version_and_order", (q) => q.eq("formVersionId", application.formVersionId)).take(31),
      ctx.db.query("admissionsDocuments").withIndex("by_application_and_requirement", (q) => q.eq("applicationId", application._id)).take(101),
      ctx.db.get(application.formVersionId),
      ctx.db.get(application.declarationVersionId),
      ctx.db.get(application.entitlementId),
      ctx.db.get(application.intakeId),
      ctx.db.get(application.programmeId),
      ctx.db.get(application.productId),
      ctx.db.get(application.priceId),
    ]);
    const now = Date.now();
    const boundDefinitionsRemainValid = form && declaration && intake && programme && product && price &&
      form.schoolId === application.schoolId && form.programmeId === programme._id && form.intakeId === intake._id && ["published", "retired"].includes(form.status) && form.publishedAt !== undefined &&
      declaration.schoolId === application.schoolId && declaration.programmeId === programme._id && ["published", "retired"].includes(declaration.status) && declaration.publishedAt !== undefined &&
      price.schoolId === application.schoolId && price.productId === product._id && ["published", "retired"].includes(price.status) &&
      programme.schoolId === application.schoolId && intake.schoolId === application.schoolId && intake.programmeId === programme._id && product.schoolId === application.schoolId && product.intakeId === intake._id;
    if (!profile || !application.requestedEntryLabel?.trim() || !boundDefinitionsRemainValid) admissionsError("APPLICATION_INCOMPLETE", "Applicant profile, requested entry, and valid bound definitions are required");
    if (fields.length > 100 || answers.length > 100 || requirements.length > 30 || documents.length > 100) throw new ConvexError("Application exceeds supported submission bounds");
    const answersByKey = new Map(answers.map((answer) => [answer.fieldKey, answer]));
    const parsedAnswers = new Map<string, unknown>();
    for (const answer of answers) {
      const field = fields.find((candidate) => candidate._id === answer.formFieldId && candidate.fieldKey === answer.fieldKey && candidate.status === "active");
      if (!field) throw new ConvexError("Draft answer no longer matches the published form");
      parsedAnswers.set(answer.fieldKey, validateAnswerForField(field, answer.valueType, answer.serializedValue));
    }
    const hasValue = (key: string) => {
      const value = parsedAnswers.get(key);
      return typeof value === "string" ? value.trim().length > 0 : Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null;
    };
    const missingFields = fields.filter((field) => field.status === "active" && (field.requiredMode === "required" || (field.requiredMode === "conditional" && conditionMatches(field.conditionalRuleJson, parsedAnswers))) && !hasValue(field.fieldKey)).map((field) => field.label);
    const activeDocuments = documents.filter((document) => !["deleted", "superseded", "archived"].includes(document.state));
    const missingRequirements = requirements.filter((requirement) => (requirement.requiredMode === "required" || (requirement.requiredMode === "conditional" && conditionMatches(requirement.conditionJson, parsedAnswers))) && !activeDocuments.some((document) => document.requirementId === requirement._id && (document.state === "uploaded" || document.state === "accepted"))).map((requirement) => requirement.label);
    const signerName = normalizeRequiredText(args.signerName, "Signer name", 160);
    const signerRelationship = normalizeRequiredText(args.signerRelationship, "Signer relationship", 80);
    const contact = canonicalPrimaryContact(primaryContact, guardian, { signerName, signerRelationship });
    const canonicalProfile = canonicalApplicantProfile(profile);
    const correctionSnapshotId = application.latestSnapshotId;
    if (application.state === "changes_requested" && correctionSnapshotId) {
      const [events, snapshotItems] = await Promise.all([
        ctx.db.query("admissionsReviewEvents").withIndex("by_application_and_created_at", (q) => q.eq("applicationId", application._id)).order("desc").take(501),
        ctx.db.query("admissionsSubmissionSnapshotItems").withIndex("by_snapshot_and_item_key", (q) => q.eq("snapshotId", correctionSnapshotId)).take(204),
      ]);
      if (events.length > 500 || snapshotItems.length > 203) throw new ConvexError("Application correction evidence exceeds the supported bound");
      const scope = mergeCorrectionScopes(events, correctionSnapshotId);
      if (!scope) admissionsError("APPLICATION_LOCKED", "Application correction scope is unavailable");
      const { unchangedFieldKeys, unchangedRequirementIds } = unchangedCorrections(scope, snapshotItems, canonicalProfile, contact, application.requestedEntryLabel, answersByKey, activeDocuments);
      if (unchangedRequirementIds.length) missingRequirements.push(...requirements.filter((requirement) => unchangedRequirementIds.includes(requirement._id)).map((requirement) => requirement.label));
      const correctionLabel = (fieldKey: string) => fieldKey === "profile" ? "Applicant profile" : fieldKey === "primaryContact" ? "Primary contact" : fieldKey === "requestedEntryLabel" ? "Requested entry" : fields.find((field) => field.fieldKey === fieldKey)?.label ?? "Requested answer";
      if (unchangedFieldKeys.length) admissionsError("APPLICATION_INCOMPLETE", `Update requested items before resubmitting: ${unchangedFieldKeys.map(correctionLabel).join(", ")}`);
    }
    if (missingFields.length || missingRequirements.length) admissionsError("APPLICATION_INCOMPLETE", `Complete required items: ${[...missingFields, ...new Set(missingRequirements)].join(", ")}`);
    if (!entitlement || entitlement.guardianId !== guardian._id || (application.currentRevision === 0 && entitlement.state !== "reserved") || (application.currentRevision > 0 && entitlement.state !== "consumed")) throw new ConvexError("Application entitlement cannot be consumed");
    const revision = application.currentRevision + 1;
    const documentManifest = activeDocuments.map((document) => ({ documentKey: document.documentKey, requirementId: document.requirementId ? String(document.requirementId) : null, category: document.category, mimeType: document.mimeType, byteSize: document.byteSize, sha256: document.sha256, version: document.version, state: document.state })).sort((a, b) => a.documentKey.localeCompare(b.documentKey));
    const requirementsDigest = await sha256Hex(JSON.stringify({ requirements: requirements.map((item) => ({ key: item.requirementKey, mode: item.requiredMode })).sort((a, b) => a.key.localeCompare(b.key)), documents: documentManifest }));
    const canonical = { profile: canonicalProfile, primaryContact: contact, requestedEntryLabel: application.requestedEntryLabel.trim(), answers: answers.map((answer) => ({ fieldKey: answer.fieldKey, valueType: answer.valueType, serializedValue: answer.serializedValue, dataClass: answer.dataClass, valueVersion: answer.valueVersion })).sort((a, b) => a.fieldKey.localeCompare(b.fieldKey)), documents: documentManifest, declaration: { id: String(declaration._id), digest: declaration.bodyDigest } };
    const snapshotId = await ctx.db.insert("admissionsSubmissionSnapshots", { schoolId: application.schoolId, applicationId: application._id, revision, formVersionId: application.formVersionId, declarationVersionId: declaration._id, productPriceId: application.priceId, requirementsDigest, canonicalDigest: await sha256Hex(JSON.stringify(canonical)), signerGuardianId: guardian._id, signerName, signerRelationship, submittedAt: now, declarationAcceptedAt: now, createdAt: now });
    await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId: application.schoolId, snapshotId, itemKey: "profile", kind: "profile", valueType: "json", serializedValue: JSON.stringify(canonical.profile), dataClass: "child_confidential", sourceRowId: String(profile._id), createdAt: now });
    await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId: application.schoolId, snapshotId, itemKey: "primaryContact", kind: "contact", valueType: "json", serializedValue: JSON.stringify(canonical.primaryContact), dataClass: "personal", ...(primaryContact ? { sourceRowId: String(primaryContact._id) } : {}), createdAt: now });
    await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId: application.schoolId, snapshotId, itemKey: "requestedEntryLabel", kind: "application_core", valueType: "string", serializedValue: canonical.requestedEntryLabel, dataClass: "personal", createdAt: now });
    for (const answer of canonical.answers) await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId: application.schoolId, snapshotId, itemKey: `answer:${answer.fieldKey}`, kind: "answer", valueType: answer.valueType, serializedValue: answer.serializedValue, dataClass: answer.dataClass, sourceRowId: String(answersByKey.get(answer.fieldKey)?._id), sourceVersion: answer.valueVersion, createdAt: now });
    for (const document of documentManifest) await ctx.db.insert("admissionsSubmissionSnapshotItems", { schoolId: application.schoolId, snapshotId, itemKey: `document:${document.documentKey}`, kind: "document_manifest", valueType: "json", serializedValue: JSON.stringify(document), dataClass: "child_confidential", createdAt: now });
    await ctx.db.patch(application._id, { state: "submitted", currentRevision: revision, latestSnapshotId: snapshotId, lastSubmissionKey: args.submissionKey, updatedAt: now });
    if (entitlement.state === "reserved") await ctx.db.patch(entitlement._id, { state: "consumed", consumedAt: now, updatedAt: now });
    await recordAdmissionsAudit(ctx, { schoolId: application.schoolId, actorKind: "guardian", actorGuardianId: guardian._id, action: "application.submit", entityType: "admissionsApplication", entityId: application._id, applicationId: application._id, metadata: { revision } });
    return { snapshotId, revision, replayed: false };
  },
});

export const withdraw = mutation({
  args: { applicationId: v.id("admissionsApplications"), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { guardian, application } = await requireOwnedApplication(ctx, args.applicationId);
    await requireAdmissionsModuleEnabled(ctx, application.schoolId);
    if (["accepted", "rejected", "withdrawn", "archived"].includes(application.state)) throw new ConvexError("Application cannot be withdrawn in its current state");
    const now = Date.now();
    const policy = await getCurrentRetentionPolicy(ctx, application.schoolId);
    await ctx.db.patch(application._id, { state: "withdrawn", terminalOutcomeAt: now, ...(policy ? { retentionPolicyId: policy._id } : {}), updatedAt: now });
    await recordAdmissionsAudit(ctx, { schoolId: application.schoolId, actorKind: "guardian", actorGuardianId: guardian._id, action: "application.withdraw", entityType: "admissionsApplication", entityId: application._id, applicationId: application._id, reasonCode: normalizeRequiredText(args.reason, "Withdrawal reason", 240) });
    return null;
  },
});

export const getOwnedApplicationByPublicId = query({
  args: { schoolSlug: v.string(), publicId: v.string() },
  returns: v.union(v.null(), v.object({ applicationId: v.id("admissionsApplications"), publicId: v.string(), state: v.string(), draftVersion: v.number(), currentRevision: v.number(), financialHold: v.boolean(), safeMessages: v.array(v.string()), conversion: v.union(v.null(), v.object({ state: v.union(v.literal("processing"), v.literal("completed"), v.literal("needs_attention")), message: v.string(), admissionNumber: v.union(v.string(), v.null()) })) })),
  handler: async (ctx, args) => {
    const guardian = await requireGuardian(ctx);
    const school = await ctx.db.query("schools").withIndex("by_slug", (q) => q.eq("slug", normalizeSlug(args.schoolSlug, "School slug"))).unique();
    if (!school) return null;
    const application = await ctx.db.query("admissionsApplications").withIndex("by_school_and_public_id", (q) => q.eq("schoolId", school._id).eq("publicId", args.publicId.trim())).unique();
    if (!application || application.guardianId !== guardian._id) return null;
    const [conversion, events, decision] = await Promise.all([
      application.conversionId ? ctx.db.get(application.conversionId) : Promise.resolve(null),
      ctx.db.query("admissionsReviewEvents").withIndex("by_application_and_created_at", (q) => q.eq("applicationId", application._id)).order("desc").take(20),
      application.currentDecisionId ? ctx.db.get(application.currentDecisionId) : Promise.resolve(null),
    ]);
    const reviewMessages = events.flatMap((event) => event.visibility === "guardian" && event.message?.trim() ? [event.message.trim()] : []);
    const safeMessages = [...new Set([...(decision?.guardianMessage ? [decision.guardianMessage] : []), ...reviewMessages])];
    const safeConversion = conversion ? conversion.state === "succeeded"
      ? { state: "completed" as const, message: "Enrollment setup completed.", admissionNumber: conversion.admissionNumber ?? null }
      : conversion.state === "failed_retryable" || conversion.state === "failed_terminal"
        ? { state: "needs_attention" as const, message: "Enrollment setup needs staff attention. The school will contact you if action is required.", admissionNumber: null }
        : { state: "processing" as const, message: "Enrollment setup is in progress.", admissionNumber: null }
      : null;
    return { applicationId: application._id, publicId: application.publicId, state: application.state, draftVersion: application.draftVersion, currentRevision: application.currentRevision, financialHold: application.financialHoldAt !== undefined, safeMessages, conversion: safeConversion };
  },
});

export const getDraft = query({
  args: { applicationId: v.id("admissionsApplications") },
  returns: v.object({
    state: v.string(),
    draftVersion: v.number(),
    currentRevision: v.number(),
    safeMessages: v.array(v.string()),
    requestedEntryLabel: v.union(v.string(), v.null()),
    profile: v.union(v.null(), draftProfileValidator),
    primaryContact: v.union(v.null(), contactInputValidator),
    form: v.object({ version: v.number(), schemaVersion: v.string(), status: v.string(), fields: v.array(draftFieldDefinitionValidator), requirements: v.array(draftRequirementDefinitionValidator) }),
    declaration: v.object({ version: v.number(), title: v.string(), body: v.string(), purpose: v.string(), status: v.string() }),
    correction: v.union(v.null(), v.object({
      fieldKeys: v.array(v.string()),
      requirementIds: v.array(v.id("admissionsDocumentRequirements")),
      unchangedFieldKeys: v.optional(v.array(v.string())),
      unchangedRequirementIds: v.optional(v.array(v.id("admissionsDocumentRequirements"))),
      reasonCode: v.literal("CHANGES_REQUESTED"),
      message: v.string(),
      createdAt: v.number(),
    })),
    answers: v.array(v.object({ fieldKey: v.string(), valueType: v.string(), serializedValue: v.string(), valueVersion: v.number() })),
    documents: v.array(v.object({ documentKey: v.string(), requirementId: v.union(v.id("admissionsDocumentRequirements"), v.null()), category: v.string(), state: v.string(), version: v.number() })),
  }),
  handler: async (ctx, args) => {
    const { guardian, application } = await requireOwnedApplication(ctx, args.applicationId);
    const [profile, primaryContact, form, fields, requirements, declaration, answers, documents, guardianEvents, decision] = await Promise.all([
      ctx.db.query("admissionsApplicantProfiles").withIndex("by_application", (q) => q.eq("applicationId", application._id)).unique(),
      ctx.db.query("admissionsApplicationContacts").withIndex("by_application_and_is_primary", (q) => q.eq("applicationId", application._id).eq("isPrimary", true)).unique(),
      ctx.db.get(application.formVersionId),
      ctx.db.query("admissionsFormFields").withIndex("by_form_version_and_order", (q) => q.eq("formVersionId", application.formVersionId)).take(101),
      ctx.db.query("admissionsDocumentRequirements").withIndex("by_form_version_and_order", (q) => q.eq("formVersionId", application.formVersionId)).take(31),
      ctx.db.get(application.declarationVersionId),
      ctx.db.query("admissionsApplicationAnswers").withIndex("by_application_and_field_key", (q) => q.eq("applicationId", application._id)).take(101),
      ctx.db.query("admissionsDocuments").withIndex("by_application_and_requirement", (q) => q.eq("applicationId", application._id)).take(101),
      ctx.db.query("admissionsReviewEvents").withIndex("by_application_and_created_at", (q) => q.eq("applicationId", application._id)).order("desc").take(501),
      application.currentDecisionId ? ctx.db.get(application.currentDecisionId) : Promise.resolve(null),
    ]);
    const latestCorrection = guardianEvents.find((event) => event.visibility === "guardian" && event.eventType === "changes_requested" && (!application.latestSnapshotId || event.snapshotId === application.latestSnapshotId)) ?? null;
    if (!form || form.schoolId !== application.schoolId || !declaration || declaration.schoolId !== application.schoolId || declaration.programmeId !== application.programmeId || fields.length > 100 || requirements.length > 30 || answers.length > 100 || documents.length > 100 || guardianEvents.length > 500) {
      throw new ConvexError("Application-bound form definitions are unavailable");
    }
    const correctionScope = mergeCorrectionScopes(guardianEvents.filter((event) => event.visibility === "guardian"), application.latestSnapshotId);
    const requirementIds = requirements.filter((requirement) => correctionScope?.requirementIds.includes(requirement._id)).map((requirement) => requirement._id);
    let unchanged: { unchangedFieldKeys: string[]; unchangedRequirementIds: Doc<"admissionsDocumentRequirements">["_id"][] } | undefined;
    const snapshotId = application.latestSnapshotId;
    if (application.state === "changes_requested" && snapshotId && latestCorrection && correctionScope) {
      const [snapshotItems, snapshot] = await Promise.all([
        ctx.db.query("admissionsSubmissionSnapshotItems").withIndex("by_snapshot_and_item_key", (q) => q.eq("snapshotId", snapshotId)).take(204),
        ctx.db.get(snapshotId),
      ]);
      if (!snapshot || snapshot.schoolId !== application.schoolId || snapshot.applicationId !== application._id || snapshotItems.length > 203) {
        throw new ConvexError("Application correction evidence is unavailable");
      }
      // Without a saved primary contact, submit uses the signer. Use the prior signer until the next declaration is submitted.
      const progress = unchangedCorrections(correctionScope, snapshotItems, profile ? canonicalApplicantProfile(profile) : undefined,
        canonicalPrimaryContact(primaryContact, guardian, snapshot), application.requestedEntryLabel,
        new Map(answers.map((answer) => [answer.fieldKey, answer])), documents);
      unchanged = { unchangedFieldKeys: progress.unchangedFieldKeys, unchangedRequirementIds: requirementIds.filter((id) => progress.unchangedRequirementIds.includes(id)) };
    }
    const correction = latestCorrection && correctionScope ? {
      fieldKeys: correctionScope.fieldKeys,
      requirementIds,
      ...unchanged,
      reasonCode: "CHANGES_REQUESTED" as const,
      message: latestCorrection.message ?? "Changes were requested.",
      createdAt: latestCorrection.createdAt,
    } : null;
    const profileParts = profile ? normalizeStructuredPersonName(profile) : null;
    const contactName = primaryContact ? getReadableUserName({ name: primaryContact.fullName, ...primaryContact }) : null;
    return {
      state: application.state,
      draftVersion: application.draftVersion,
      currentRevision: application.currentRevision,
      safeMessages: [...new Set([...(decision?.guardianMessage ? [decision.guardianMessage] : []), ...guardianEvents.flatMap((event) => event.visibility === "guardian" && event.message?.trim() ? [event.message.trim()] : [])])],
      requestedEntryLabel: application.requestedEntryLabel ?? null,
      profile: profile ? { firstName: profileParts?.firstName ?? profile.firstName, lastName: profileParts?.lastName ?? profile.lastName, ...(profileParts?.middleName ? { middleName: profileParts.middleName } : {}), dateOfBirth: profile.dateOfBirth, ...(profile.gender ? { gender: profile.gender } : {}), ...(profile.preferredName ? { preferredName: profile.preferredName } : {}), ...(profile.nationality ? { nationality: profile.nationality } : {}), ...(profile.countryOfBirth ? { countryOfBirth: profile.countryOfBirth } : {}), ...(profile.address ? { address: profile.address } : {}), ...extraProfileFields(profile) } : null,
      primaryContact: primaryContact ? { fullName: contactName?.displayName ?? primaryContact.fullName, ...(contactName?.firstName ? { firstName: contactName.firstName } : {}), ...(contactName?.middleName ? { middleName: contactName.middleName } : {}), ...(contactName?.lastName ? { lastName: contactName.lastName } : {}), ...(primaryContact.addressMode ? { addressMode: primaryContact.addressMode } : {}), relationship: primaryContact.relationship, ...(primaryContact.email ? { email: primaryContact.email } : {}), ...(primaryContact.phone ? { phone: primaryContact.phone } : {}), ...(primaryContact.address ? { address: primaryContact.address } : {}) } : null,
      form: {
        version: form.version,
        schemaVersion: form.schemaVersion,
        status: form.status,
        fields: fields.map((field) => ({ fieldKey: field.fieldKey, sectionKey: field.sectionKey, kind: field.kind, label: field.label, helpText: field.helpText ?? null, requiredMode: field.requiredMode, dataClass: field.dataClass, purpose: field.purpose ?? null, validationJson: field.validationJson, conditionalRuleJson: field.conditionalRuleJson ?? null, order: field.order })),
        requirements: requirements.map((requirement) => ({ requirementId: requirement._id, requirementKey: requirement.requirementKey, category: requirement.category, label: requirement.label, requiredMode: requirement.requiredMode, acceptedMimeTypes: requirement.acceptedMimeTypes, maxBytes: requirement.maxBytes, maxFiles: requirement.maxFiles, sensitivity: requirement.sensitivity, purpose: requirement.purpose, conditionJson: requirement.conditionJson ?? null, order: requirement.order })),
      },
      declaration: { version: declaration.version, title: declaration.title, body: declaration.body, purpose: declaration.purpose, status: declaration.status },
      correction,
      answers: answers.map((answer) => ({ fieldKey: answer.fieldKey, valueType: answer.valueType, serializedValue: answer.serializedValue, valueVersion: answer.valueVersion })),
      documents: documents.map((document) => ({ documentKey: document.documentKey, requirementId: document.requirementId ?? null, category: document.category, state: document.state, version: document.version })),
    };
  },
});
