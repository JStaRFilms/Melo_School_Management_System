import { schoolCapabilityGrantValidator } from "./functions/sites/accessContract";
import { correctionRequestFields } from "./functions/academic/profileCorrectionContract";
import { commercialRate } from "./functions/foundation/commercialContract";
import { heavyUsageTask, usageEntitlement, usageMeterType } from "./functions/foundation/usageContract";
import { bankMetadata, paymentInstructionsValidator } from "./functions/foundation/bankInstructions";
import { reportCardResultValidator } from "./functions/foundation/reportCardContract";
import { defineSchema, defineTable } from "convex/server";
import { collectionFunding, fundingSource, manualOutstandingFee, oldestFirstReview, receiptAllocationSplit, splitPeriodAllocation, v2Finance } from "./schema/v2Finance";
import { billingEmailBinding, billingNoticeKind, billingNoticeSnapshot, v2BillingEmail } from "./schema/v2BillingEmail";
import { v2ParentOnboarding } from "./schema/v2ParentOnboarding";
import { v2AdmissionsOps } from "./schema/v2AdmissionsOps";
import { v2MondayOps } from "./schema/v2MondayOps";
import { v2WeeklyTimetable } from "./schema/v2WeeklyTimetable";
import { v2StaffAttendance } from "./schema/v2StaffAttendance";
import { v2Payroll } from "./schema/v2Payroll";
import { v2RecurringPayroll } from "./schema/v2RecurringPayroll";
import { v2AgentControl } from "./schema/v2AgentControl";
import { v2AgentCover } from "./schema/v2AgentCover";
import { v2BulkCertification } from "./schema/v2BulkCertification";
import { v2AcademicLeadership } from "./schema/v2AcademicLeadership";
import { v2ReportRelease } from "./schema/v2ReportRelease";
import { v2HistoricalReportRecovery } from "./schema/v2HistoricalReportRecovery";
import { v2TeacherSignatures } from "./schema/v2TeacherSignatures";
import { examCoverageSummaryValidator, midtermSettingsValidator, releaseKindValidator, v2MidtermReports } from "./schema/v2MidtermReports";
import { portalCheckoutPeriod, v2SplitBilling } from "./schema/v2SplitBilling";
import { v2AuditMaintenance } from "./schema/v2AuditMaintenance";
import { v2SchoolGovernance } from "./schema/v2SchoolGovernance";
import { v2Observability } from "./schema/v2Observability";
import { v } from "convex/values";
import { v2Gate } from "./schema/v2Gate";
import { schoolThemeValidator } from "./functions/foundation/brandingContract";
import {
  branchSettingChoiceValidator,
  groupDefaultVersionValidator,
} from "./functions/foundation/groupDefaultsContract";
import {
  admissionsDataClassValidator,
  admissionsDecisionStateValidator,
  admissionsDocumentStateValidator,
  admissionsEntitlementStateValidator,
  admissionsProviderValidator,
  admissionsPurchaseStateValidator,
  applicationStateValidator,
  paymentProviderModeValidator,
  siteRevisionContentValidator,
} from "./functions/foundation/contracts";

import { studentEnrollmentStatus, studentEnrollmentEventType, studentLifecycleContext } from "./functions/academic/studentLifecycleContract";
import { staffEmploymentStatus, staffRole, staffPermissionDecision, staffPermissionConfiguration, staffServiceContext } from "./functions/academic/staffServiceContract";
const classResultExclusionFields = v.object({
  releaseKind: v.optional(releaseKindValidator),
  schoolId: v.id("schools"),
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
  classId: v.id("classes"),
  studentId: v.id("students"),
  reason: v.string(),
});

const assessmentPolicySnapshotValidator = v.object({
  // Reviewed imports carry provenance; a manual edit retains only numeric row policy.
  source: v.optional(v.union(v.literal("factory"), v.literal("branch_legacy"), v.literal("group"), v.literal("branch_override"))),
  mode: v.optional(v.union(v.literal("legacy"), v.literal("inherit"), v.literal("override"))),
  groupVersion: v.optional(v.number()),
  revision: v.optional(v.number()),
  examInputMode: v.optional(v.union(v.literal("raw40"), v.literal("raw60_scaled_to_40"), v.literal("custom"))),
  ca1Max: v.number(),
  ca2Max: v.number(),
  ca3Max: v.number(),
  examContributionMax: v.number(),
  examRawMax: v.number(),
  sessionScoringPolicyVersion: v.optional(v.number()),
});
const gradingPolicySnapshotValidator = v.object({
  version: v.number(),
  bands: v.array(v.object({
    gradeLetter: v.string(), minScore: v.number(), maxScore: v.number(), remark: v.string(),
    gradePoints: v.optional(v.number()), colorHex: v.optional(v.string()),
  })),
});

const knowledgeVisibilityValidator = v.union(
  v.literal("private_owner"),
  v.literal("staff_shared"),
  v.literal("class_scoped"),
  v.literal("student_approved")
);

const knowledgeReviewStatusValidator = v.union(
  v.literal("draft"),
  v.literal("pending_review"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("archived")
);

const knowledgeSourceTypeValidator = v.union(
  v.literal("file_upload"),
  v.literal("text_entry"),
  v.literal("youtube_link"),
  v.literal("generated_draft"),
  v.literal("student_upload"),
  v.literal("imported_curriculum")
);

const knowledgeOwnerRoleValidator = v.union(
  v.literal("teacher"),
  v.literal("admin"),
  v.literal("student"),
  v.literal("system")
);

const knowledgeOutputTypeValidator = v.union(
  v.literal("lesson_plan"),
  v.literal("student_note"),
  v.literal("assignment"),
  v.literal("question_bank_draft"),
  v.literal("cbt_draft")
);

const aiRunOutputTypeValidator = v.union(
  v.literal("lesson_plan"),
  v.literal("student_note"),
  v.literal("assignment"),
  v.literal("question_bank_draft"),
  v.literal("cbt_draft"),
  v.literal("curriculum_extraction")
);

const curriculumImportStatusValidator = v.union(
  v.literal("draft"), v.literal("generating"), v.literal("ready_for_review"),
  v.literal("partially_approved"), v.literal("approved"), v.literal("failed"), v.literal("archived")
);

const curriculumUnitReviewStatusValidator = v.union(
  v.literal("proposed"), v.literal("approved"), v.literal("rejected")
);

const assessmentDraftModeValidator = v.union(
  v.literal("practice_quiz"),
  v.literal("class_test"),
  v.literal("exam_draft")
);

const assessmentQuestionStyleValidator = v.union(
  v.literal("balanced"),
  v.literal("open_ended_heavy"),
  v.literal("mixed_open_ended"),
  v.literal("objective_heavy")
);

const assessmentGenerationSettingsValidator = v.object({
  profileId: v.optional(v.id("assessmentGenerationProfiles")),
  profileName: v.optional(v.string()),
  questionStyle: assessmentQuestionStyleValidator,
  totalQuestions: v.number(),
  questionMix: v.object({
    multiple_choice: v.number(),
    short_answer: v.number(),
    essay: v.number(),
    true_false: v.number(),
    fill_in_the_blank: v.number(),
  }),
  allowTeacherOverrides: v.boolean(),
  overrideReason: v.optional(v.string()),
});

const knowledgeArtifactStatusValidator = v.union(
  v.literal("draft"),
  v.literal("active"),
  v.literal("archived"),
  v.literal("superseded")
);

const knowledgeBindingStatusValidator = v.union(
  v.literal("active"),
  v.literal("revoked")
);

const knowledgeBindingPurposeValidator = v.union(
  v.literal("review_queue"),
  v.literal("supplemental_upload"),
  v.literal("topic_attachment")
);

const knowledgeSearchStatusValidator = v.union(
  v.literal("not_indexed"),
  v.literal("indexing"),
  v.literal("indexed"),
  v.literal("failed")
);

const knowledgeMaterialProcessingStatusValidator = v.union(
  v.literal("awaiting_upload"),
  v.literal("queued"),
  v.literal("extracting"),
  v.literal("ocr_needed"),
  v.literal("ready"),
  v.literal("failed")
);

const knowledgeTemplateScopeValidator = v.union(
  v.literal("subject_and_level"),
  v.literal("subject_only"),
  v.literal("level_only"),
  v.literal("school_default")
);

const knowledgeRevisionKindValidator = v.union(
  v.literal("generated"),
  v.literal("manual_save"),
  v.literal("approval_snapshot"),
  v.literal("publish_snapshot"),
  v.literal("archive_snapshot"),
  v.literal("source_refresh")
);

const knowledgeQuestionDifficultyValidator = v.union(
  v.literal("easy"),
  v.literal("medium"),
  v.literal("hard")
);

const knowledgeQuestionTypeValidator = v.union(
  v.literal("multiple_choice"),
  v.literal("short_answer"),
  v.literal("essay"),
  v.literal("true_false"),
  v.literal("fill_in_the_blank")
);

const knowledgeAIRunStatusValidator = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("succeeded"),
  v.literal("failed"),
  v.literal("cancelled")
);

const knowledgeAuditEventTypeValidator = v.union(
  v.literal("approved"),
  v.literal("promoted"),
  v.literal("published"),
  v.literal("rejected"),
  v.literal("archived"),
  v.literal("overridden"),
  v.literal("topic_attached"),
  v.literal("class_bound"),
  v.literal("visibility_changed"),
  v.literal("created"),
  v.literal("ingestion_started"),
  v.literal("extraction_completed"),
  v.literal("ocr_needed"),
  v.literal("ocr_requested"),
  v.literal("ocr_started"),
  v.literal("ocr_succeeded"),
  v.literal("ocr_failed"),
  v.literal("ingestion_failed"),
  v.literal("retry_requested")
);

const knowledgeTopicStatusValidator = v.union(
  v.literal("draft"),
  v.literal("active"),
  v.literal("retired")
);

const rateLimitActionValidator = v.union(
  v.literal("teacher_lesson_plan_generation"),
  v.literal("teacher_assessment_generation"),
  v.literal("knowledge_material_upload_url"),
  v.literal("knowledge_material_link_registration"),
  v.literal("knowledge_material_ingestion_retry"),
  v.literal("knowledge_material_ocr_retry"),
  v.literal("portal_supplemental_upload_url")
);

export default defineSchema({
  ...v2Finance,
  ...v2BillingEmail,
  ...v2ParentOnboarding,
  ...v2AdmissionsOps,
  ...v2MondayOps,
  ...v2WeeklyTimetable,
  ...v2StaffAttendance,
  ...v2Payroll,
  ...v2RecurringPayroll,
  ...v2AgentCover,
  ...v2AgentControl,
  ...v2BulkCertification,
  ...v2AcademicLeadership,
  ...v2ReportRelease,
  ...v2HistoricalReportRecovery,
  ...v2TeacherSignatures,
  ...v2MidtermReports,
  ...v2Observability,
  ...v2Gate,
  ...v2SplitBilling,
  ...v2AuditMaintenance,
  ...v2SchoolGovernance,
  // Platform super admin accounts (not school-scoped)
  platformAdmins: defineTable({
    authId: v.string(),
    authTokenIdentifier: v.optional(v.string()),
    email: v.string(),
    name: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_auth", ["authId"])
    .index("by_auth_token_identifier", ["authTokenIdentifier"])
    .index("by_email", ["email"]),

  // Stub tables for prerequisite data (from prior FRs)
  schools: defineTable({
    studentLoginDomainId: v.optional(v.id("schoolEmailDomains")),
    studentLoginPolicyVersion: v.optional(v.number()),
    name: v.string(),
    branchLabel: v.optional(v.string()),
    slug: v.string(),
    status: v.optional(v.union(v.literal("pending"), v.literal("active"), v.literal("suspended"))),
    logoStorageId: v.optional(v.id("_storage")),
    logoFileName: v.optional(v.string()),
    logoContentType: v.optional(v.string()),
    logoUpdatedAt: v.optional(v.number()),
    headTeacherName: v.optional(v.string()),
    reportAuthorityTitle: v.optional(v.string()),
    headTeacherSignatureStorageId: v.optional(v.id("_storage")),
    headTeacherSignatureFileName: v.optional(v.string()),
    headTeacherSignatureContentType: v.optional(v.string()),
    headTeacherSignatureUpdatedAt: v.optional(v.number()),
    schoolStampStorageId: v.optional(v.id("_storage")),
    schoolStampFileName: v.optional(v.string()),
    schoolStampContentType: v.optional(v.string()),
    schoolStampUpdatedAt: v.optional(v.number()),
    reportCardTemplateId: v.optional(v.union(v.literal("classic"), v.literal("modern"))),
    motto: v.optional(v.string()),
    theme: v.optional(schoolThemeValidator),
    timezone: v.optional(v.string()),
    defaultReleaseTime: v.optional(v.string()),
    commsSenderDisplayName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    address: v.optional(v.string()),
    features: v.optional(
      v.object({
        billing: v.boolean(),
        curriculum: v.boolean(),
        knowledgeLibrary: v.boolean(),
        admissions: v.boolean(),
        familyPortal: v.optional(v.boolean()),
        collectionsV2: v.optional(v.boolean()),
        bulkCertification: v.optional(v.boolean()),
        admissionsCapacity: v.optional(v.boolean()),
        gateAttendance: v.optional(v.boolean()),
        opsFinance: v.optional(v.boolean()),
        mondayOps: v.optional(v.boolean()),
        payroll: v.optional(v.boolean()),
      })
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_status", ["status"])
    .index("by_logo_storage", ["logoStorageId"])
    .index("by_head_teacher_signature_storage", ["headTeacherSignatureStorageId"])
    .index("by_school_stamp_storage", ["schoolStampStorageId"]),

  schoolEnrollmentCounts: defineTable({
    schoolId: v.id("schools"),
    currentStudentCount: v.number(),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"]),

  // Shared B0 foundation. These tables are additive and intentionally contain
  // contracts/data boundaries only; B1 and B4 own their feature behaviour.
  admissionsGuardians: defineTable({
    authTokenIdentifier: v.string(),
    betterAuthUserId: v.optional(v.string()),
    normalizedEmail: v.string(),
    emailVerifiedAt: v.optional(v.number()),
    normalizedPhone: v.optional(v.string()),
    phoneVerifiedAt: v.optional(v.number()),
    status: v.union(v.literal("active"), v.literal("suspended")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_auth_token_identifier", ["authTokenIdentifier"])
    .index("by_better_auth_user_id", ["betterAuthUserId"])
    .index("by_normalized_email", ["normalizedEmail"]),

  admissionsProgrammes: defineTable({
    schoolId: v.id("schools"),
    slug: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("closed"), v.literal("archived")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_slug", ["schoolId", "slug"])
    .index("by_school_and_status", ["schoolId", "status"]),

  admissionsIntakes: defineTable({
    schoolId: v.id("schools"),
    programmeId: v.id("admissionsProgrammes"),
    slug: v.string(),
    name: v.string(),
    cycleLabel: v.string(),
    targetClassId: v.optional(v.id("classes")),
    opensAt: v.number(),
    closesAt: v.number(),
    startsAt: v.optional(v.number()),
    status: v.union(v.literal("draft"), v.literal("open"), v.literal("paused"), v.literal("closed"), v.literal("archived")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_slug", ["schoolId", "slug"])
    .index("by_school_and_status_and_opens_at", ["schoolId", "status", "opensAt"])
    .index("by_programme_and_status", ["programmeId", "status"]),

  admissionsFormVersions: defineTable({
    schoolId: v.id("schools"),
    programmeId: v.id("admissionsProgrammes"),
    intakeId: v.optional(v.id("admissionsIntakes")),
    version: v.number(),
    schemaVersion: v.string(),
    draftRevision: v.optional(v.number()),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("retired")),
    publishedAt: v.optional(v.number()),
    publishedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_programme", ["schoolId", "programmeId"])
    .index("by_intake_and_status", ["intakeId", "status"])
    .index("by_school_and_programme_and_version", ["schoolId", "programmeId", "version"])
    .index("by_school", ["schoolId"]),

  admissionsFormFields: defineTable({
    schoolId: v.id("schools"),
    formVersionId: v.id("admissionsFormVersions"),
    fieldKey: v.string(),
    sectionKey: v.string(),
    kind: v.string(),
    label: v.string(),
    helpText: v.optional(v.string()),
    requiredMode: v.union(v.literal("required"), v.literal("optional"), v.literal("conditional")),
    dataClass: admissionsDataClassValidator,
    purpose: v.optional(v.string()),
    validationJson: v.string(),
    conditionalRuleJson: v.optional(v.string()),
    approvalEvidenceId: v.optional(v.id("schoolApprovalEvidence")),
    order: v.number(),
    status: v.union(v.literal("active"), v.literal("retired")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_form_version_and_order", ["formVersionId", "order"])
    .index("by_form_version_and_field_key", ["formVersionId", "fieldKey"])
    .index("by_school_and_data_class", ["schoolId", "dataClass"])
    .index("by_school", ["schoolId"]),

  admissionsDocumentRequirements: defineTable({
    schoolId: v.id("schools"),
    formVersionId: v.id("admissionsFormVersions"),
    requirementKey: v.string(),
    category: v.string(),
    label: v.string(),
    requiredMode: v.union(v.literal("required"), v.literal("optional"), v.literal("conditional")),
    acceptedMimeTypes: v.array(v.string()),
    maxBytes: v.number(),
    maxFiles: v.number(),
    sensitivity: admissionsDataClassValidator,
    purpose: v.string(),
    conditionJson: v.optional(v.string()),
    approvalEvidenceId: v.optional(v.id("schoolApprovalEvidence")),
    order: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_form_version_and_order", ["formVersionId", "order"])
    .index("by_form_version_and_requirement_key", ["formVersionId", "requirementKey"])
    .index("by_school_and_category", ["schoolId", "category"])
    .index("by_school", ["schoolId"]),

  admissionsDeclarationVersions: defineTable({
    schoolId: v.id("schools"),
    programmeId: v.id("admissionsProgrammes"),
    version: v.number(),
    title: v.string(),
    body: v.string(),
    bodyDigest: v.string(),
    purpose: v.string(),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("retired")),
    publishedAt: v.optional(v.number()),
    publishedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_programme_and_version", ["schoolId", "programmeId", "version"])
    .index("by_programme_and_status", ["programmeId", "status"])
    .index("by_school", ["schoolId"]),

  admissionsProducts: defineTable({
    schoolId: v.id("schools"),
    intakeId: v.id("admissionsIntakes"),
    slug: v.string(),
    name: v.string(),
    slotCount: v.literal(1),
    status: v.union(v.literal("draft"), v.literal("active"), v.literal("paused"), v.literal("retired")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_intake", ["schoolId", "intakeId"])
    .index("by_school_and_slug", ["schoolId", "slug"])
    .index("by_intake_and_status", ["intakeId", "status"])
    .index("by_school", ["schoolId"]),

  admissionsProductPrices: defineTable({
    schoolId: v.id("schools"),
    productId: v.id("admissionsProducts"),
    version: v.number(),
    amountMinor: v.number(),
    currency: v.string(),
    refundPolicyKey: v.string(),
    feeDisclosure: v.string(),
    effectiveFrom: v.number(),
    effectiveTo: v.optional(v.number()),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("retired")),
    approvalEvidenceId: v.optional(v.id("schoolApprovalEvidence")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_product_and_version", ["productId", "version"])
    .index("by_product_and_status_and_effective_from", ["productId", "status", "effectiveFrom"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school", ["schoolId"]),

  admissionsPurchaseGuards: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("admissionsGuardians"),
    productId: v.id("admissionsProducts"),
    currentAttemptId: v.id("admissionsPurchaseAttempts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_guardian_and_product", ["schoolId", "guardianId", "productId"])
    .index("by_school", ["schoolId"]),

  admissionsPurchaseAttempts: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("admissionsGuardians"),
    productId: v.id("admissionsProducts"),
    priceId: v.id("admissionsProductPrices"),
    provider: admissionsProviderValidator,
    providerMode: paymentProviderModeValidator,
    reference: v.string(),
    idempotencyKey: v.string(),
    amountMinor: v.number(),
    currency: v.string(),
    feeDisclosureSnapshot: v.string(),
    refundPolicySnapshot: v.optional(v.string()),
    state: admissionsPurchaseStateValidator,
    providerAuthorizationReference: v.optional(v.string()),
    providerAuthorizationUrl: v.optional(v.string()),
    verifiedAt: v.optional(v.number()),
    failureCode: v.optional(v.string()),
    entitlementId: v.optional(v.id("admissionsEntitlements")),
    routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"))),
    subaccountCode: v.optional(v.string()),
    schoolAmountKobo: v.optional(v.number()),
    meloConvenienceFeeKobo: v.optional(v.number()),
    estimatedPaystackFeeKobo: v.optional(v.number()),
    grossAmountKobo: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_reference", ["reference"])
    .index("by_school_and_reference", ["schoolId", "reference"])
    .index("by_guardian_and_created_at", ["guardianId", "createdAt"])
    .index("by_school_and_state_and_created_at", ["schoolId", "state", "createdAt"])
    .index("by_school_and_guardian_and_idempotency_key", ["schoolId", "guardianId", "idempotencyKey"])
    .index("by_school", ["schoolId"]),

  admissionsPaymentEvents: defineTable({
    schoolId: v.id("schools"),
    purchaseAttemptId: v.id("admissionsPurchaseAttempts"),
    provider: admissionsProviderValidator,
    providerMode: paymentProviderModeValidator,
    providerEventId: v.string(),
    eventType: v.string(),
    bodyDigest: v.string(),
    signatureValid: v.boolean(),
    verifiedAmountMinor: v.optional(v.number()),
    verifiedCurrency: v.optional(v.string()),
    processingStatus: v.union(v.literal("received"), v.literal("verified"), v.literal("processed"), v.literal("ignored"), v.literal("rejected")),
    processingMessage: v.optional(v.string()),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_provider_and_provider_event_id", ["schoolId", "provider", "providerEventId"])
    .index("by_school_and_provider_mode_and_provider_event_id", {
      fields: ["schoolId", "provider", "providerMode", "providerEventId"],
      staged: true,
    })
    .index("by_purchase_attempt_and_received_at", ["purchaseAttemptId", "receivedAt"])
    .index("by_school_and_processing_status_and_received_at", ["schoolId", "processingStatus", "receivedAt"])
    .index("by_school", ["schoolId"]),

  admissionsEntitlements: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("admissionsGuardians"),
    productId: v.id("admissionsProducts"),
    intakeId: v.id("admissionsIntakes"),
    sourcePurchaseAttemptId: v.id("admissionsPurchaseAttempts"),
    state: admissionsEntitlementStateValidator,
    applicationId: v.optional(v.id("admissionsApplications")),
    reservedAt: v.optional(v.number()),
    consumedAt: v.optional(v.number()),
    voidReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_source_purchase_attempt", ["sourcePurchaseAttemptId"])
    .index("by_guardian_and_state_and_created_at", ["guardianId", "state", "createdAt"])
    .index("by_school_and_guardian_and_created_at", { fields: ["schoolId", "guardianId", "createdAt"], staged: true })
    .index("by_school_and_state_and_created_at", ["schoolId", "state", "createdAt"])
    .index("by_application", ["applicationId"])
    .index("by_school", ["schoolId"]),

  admissionsApplications: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("admissionsGuardians"),
    entitlementId: v.id("admissionsEntitlements"),
    programmeId: v.id("admissionsProgrammes"),
    intakeId: v.id("admissionsIntakes"),
    productId: v.id("admissionsProducts"),
    priceId: v.id("admissionsProductPrices"),
    formVersionId: v.id("admissionsFormVersions"),
    declarationVersionId: v.id("admissionsDeclarationVersions"),
    publicId: v.string(),
    state: applicationStateValidator,
    currentRevision: v.number(),
    latestSnapshotId: v.optional(v.id("admissionsSubmissionSnapshots")),
    currentDecisionId: v.optional(v.id("admissionsDecisions")),
    conversionId: v.optional(v.id("admissionsConversions")),
    requestedEntryLabel: v.optional(v.string()),
    draftVersion: v.number(),
    lastDraftMutationKey: v.optional(v.string()),
    lastDraftMutationDigest: v.optional(v.string()),
    lastSubmissionKey: v.optional(v.string()),
    terminalOutcomeAt: v.optional(v.number()),
    retentionPolicyId: v.optional(v.id("admissionsRetentionPolicies")),
    financialHoldAt: v.optional(v.number()),
    financialHoldReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_entitlement", ["entitlementId"])
    .index("by_school_and_public_id", ["schoolId", "publicId"])
    .index("by_guardian_and_updated_at", ["guardianId", "updatedAt"])
    .index("by_school_and_guardian_and_updated_at", { fields: ["schoolId", "guardianId", "updatedAt"], staged: true })
    .index("by_school_and_state_and_updated_at", ["schoolId", "state", "updatedAt"])
    .index("by_school_and_intake_and_state", ["schoolId", "intakeId", "state"])
    .index("by_school", ["schoolId"]),

  admissionsApplicantProfiles: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    firstName: v.string(),
    lastName: v.string(),
    middleName: v.optional(v.string()),
    dateOfBirth: v.number(),
    gender: v.optional(v.string()),
    preferredName: v.optional(v.string()),
    nationality: v.optional(v.string()),
    countryOfBirth: v.optional(v.string()),
    address: v.optional(v.string()),
    previousSchool: v.optional(v.string()),
    lastClass: v.optional(v.string()),
    emergencyContactName: v.optional(v.string()),
    emergencyContactPhone: v.optional(v.string()),
    normalizedName: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application", ["applicationId"])
    .index("by_school_and_normalized_name_and_date_of_birth", ["schoolId", "normalizedName", "dateOfBirth"])
    .index("by_school", ["schoolId"]),

  admissionsApplicationAnswers: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    formFieldId: v.id("admissionsFormFields"),
    fieldKey: v.string(),
    valueType: v.string(),
    serializedValue: v.string(),
    dataClass: admissionsDataClassValidator,
    valueVersion: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application_and_field_key", ["applicationId", "fieldKey"])
    .index("by_form_field", ["formFieldId"])
    .index("by_school_and_data_class", ["schoolId", "dataClass"])
    .index("by_school", ["schoolId"]),

  admissionsSubmissionSnapshots: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    revision: v.number(),
    formVersionId: v.id("admissionsFormVersions"),
    declarationVersionId: v.id("admissionsDeclarationVersions"),
    productPriceId: v.id("admissionsProductPrices"),
    requirementsDigest: v.string(),
    canonicalDigest: v.string(),
    signerGuardianId: v.id("admissionsGuardians"),
    signerName: v.string(),
    signerRelationship: v.string(),
    submittedAt: v.number(),
    declarationAcceptedAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_application_and_revision", ["applicationId", "revision"])
    .index("by_school_and_submitted_at", ["schoolId", "submittedAt"])
    .index("by_canonical_digest", ["canonicalDigest"])
    .index("by_school", ["schoolId"]),

  admissionsSubmissionSnapshotItems: defineTable({
    schoolId: v.id("schools"),
    snapshotId: v.id("admissionsSubmissionSnapshots"),
    itemKey: v.string(),
    kind: v.string(),
    valueType: v.string(),
    serializedValue: v.string(),
    dataClass: admissionsDataClassValidator,
    sourceRowId: v.optional(v.string()),
    sourceVersion: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_snapshot_and_item_key", ["snapshotId", "itemKey"])
    .index("by_school_and_data_class", ["schoolId", "dataClass"])
    .index("by_snapshot_and_kind", ["snapshotId", "kind"])
    .index("by_school", ["schoolId"]),

  admissionsDocuments: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    requirementId: v.optional(v.id("admissionsDocumentRequirements")),
    category: v.string(),
    documentKey: v.string(),
    storageId: v.id("_storage"),
    fileName: v.string(),
    mimeType: v.string(),
    byteSize: v.number(),
    sha256: v.string(),
    version: v.number(),
    state: admissionsDocumentStateValidator,
    sensitivity: admissionsDataClassValidator,
    uploadedByGuardianId: v.optional(v.id("admissionsGuardians")),
    supersedesDocumentId: v.optional(v.id("admissionsDocuments")),
    retentionHold: v.boolean(),
    quotaReservationKey: v.optional(v.string()),
    storageAccountingInitializedAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application_and_category_and_version", ["applicationId", "category", "version"])
    .index("by_document_key", ["documentKey"])
    .index("by_storage", ["storageId"])
    .index("by_school_and_state_and_updated_at", ["schoolId", "state", "updatedAt"])
    .index("by_application_and_requirement", ["applicationId", "requirementId"])
    .index("by_school", ["schoolId"]),

  admissionsDocumentUploadIntents: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("admissionsGuardians"),
    applicationId: v.id("admissionsApplications"),
    requirementId: v.id("admissionsDocumentRequirements"),
    purpose: v.literal("admissions_document"),
    tokenHash: v.string(),
    quotaReservationKey: v.string(),
    fileName: v.string(),
    contentType: v.string(),
    expectedSize: v.number(),
    expectedSha256: v.string(),
    activeAttemptId: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    documentId: v.optional(v.id("admissionsDocuments")),
    status: v.union(
      v.literal("pending"),
      v.literal("uploading"),
      v.literal("stored"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("expired")
    ),
    failureReason: v.optional(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_storage_id", ["storageId"])
    .index("by_school_id_and_guardian_id", ["schoolId", "guardianId"])
    .index("by_application_id_and_requirement_id", ["applicationId", "requirementId"])
    .index("by_status_and_expires_at", ["status", "expiresAt"])
    .index("by_school", ["schoolId"]),

  admissionsDocumentAccessGrants: defineTable({
    schoolId: v.id("schools"),
    documentId: v.id("admissionsDocuments"),
    actorKind: v.union(v.literal("guardian"), v.literal("staff")),
    guardianId: v.optional(v.id("admissionsGuardians")),
    actorUserId: v.optional(v.id("users")),
    audience: v.union(v.literal("apply"), v.literal("admin")),
    action: v.union(v.literal("view"), v.literal("download")),
    tokenHash: v.string(),
    reason: v.optional(v.string()),
    expiresAt: v.number(),
    consumedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_expires_at", ["expiresAt"])
    .index("by_school", ["schoolId"]),

  admissionsDocumentAccessAudits: defineTable({
    schoolId: v.id("schools"),
    documentId: v.id("admissionsDocuments"),
    actorKind: v.union(v.literal("guardian"), v.literal("staff"), v.literal("system")),
    guardianId: v.optional(v.id("admissionsGuardians")),
    actorUserId: v.optional(v.id("users")),
    action: v.union(v.literal("view"), v.literal("download")),
    outcome: v.union(v.literal("granted"), v.literal("denied")),
    reason: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_document_and_created_at", ["documentId", "createdAt"])
    .index("by_school_and_actor_user_and_created_at", ["schoolId", "actorUserId", "createdAt"])
    .index("by_school", ["schoolId"]),

  admissionsDecisions: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    snapshotId: v.optional(v.id("admissionsSubmissionSnapshots")),
    version: v.number(),
    state: admissionsDecisionStateValidator,
    reasonCode: v.optional(v.string()),
    guardianMessage: v.optional(v.string()),
    rationale: v.optional(v.string()),
    decidedBy: v.id("users"),
    decidedAt: v.number(),
    supersedesDecisionId: v.optional(v.id("admissionsDecisions")),
    createdAt: v.number(),
  })
    .index("by_application_and_version", ["applicationId", "version"])
    .index("by_school_and_state_and_decided_at", ["schoolId", "state", "decidedAt"])
    .index("by_school_and_decided_by_and_decided_at", ["schoolId", "decidedBy", "decidedAt"])
    .index("by_school", ["schoolId"]),

  admissionsConversions: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    acceptedDecisionId: v.id("admissionsDecisions"),
    snapshotId: v.id("admissionsSubmissionSnapshots"),
    idempotencyKey: v.string(),
    state: v.union(v.literal("requested"), v.literal("running"), v.literal("succeeded"), v.literal("failed_retryable"), v.literal("failed_terminal")),
    requestedByUserId: v.optional(v.id("users")),
    attemptCount: v.optional(v.number()),
    leaseExpiresAt: v.optional(v.number()),
    classId: v.optional(v.id("classes")),
    requestedAdmissionNumber: v.optional(v.string()),
    familyResolutionKind: v.optional(v.union(v.literal("create"), v.literal("existing"))),
    requestedFamilyId: v.optional(v.id("families")),
    requestedFamilyName: v.optional(v.string()),
    photoDocumentKey: v.optional(v.string()),
    overrideReason: v.optional(v.string()),
    overrideConfirmed: v.optional(v.boolean()),
    overrideCounterDecision: v.optional(v.union(v.literal("keep"), v.literal("advance"))),
    advanceCounterTo: v.optional(v.number()),
    numberingVersion: v.optional(v.number()),
    numberingFormatVersion: v.optional(v.string()),
    numberingCounterKey: v.optional(v.string()),
    numberingCounterVersion: v.optional(v.number()),
    numberingSessionId: v.optional(v.id("academicSessions")),
    numberingResetPeriod: v.optional(v.string()),
    admissionNumber: v.optional(v.string()),
    familyId: v.optional(v.id("families")),
    familyMemberId: v.optional(v.id("familyMembers")),
    guardianUserId: v.optional(v.id("users")),
    studentUserId: v.optional(v.id("users")),
    studentId: v.optional(v.id("students")),
    errorCode: v.optional(v.string()),
    completedAt: v.optional(v.number()),
    onboardingQueuedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application", ["applicationId"])
    .index("by_school_and_state_and_updated_at", ["schoolId", "state", "updatedAt"])
    .index("by_idempotency_key", ["idempotencyKey"])
    .index("by_student", ["studentId"])
    .index("by_school", ["schoolId"]),

  admissionsApplicationContacts: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    contactKey: v.string(),
    kind: v.union(v.literal("parent"), v.literal("guardian"), v.literal("emergency")),
    addressMode: v.optional(v.union(v.literal("residential"), v.literal("different"))),
    fullName: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    relationship: v.string(),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    address: v.optional(v.string()),
    isApplicantGuardian: v.boolean(),
    isPrimary: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application_and_contact_key", ["applicationId", "contactKey"])
    .index("by_school_and_email", ["schoolId", "email"])
    .index("by_application_and_is_primary", ["applicationId", "isPrimary"])
    .index("by_school", ["schoolId"]),

  admissionsPreviousSchools: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    name: v.string(),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    classLabel: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application_and_end_date", ["applicationId", "endDate"])
    .index("by_school_and_application", ["schoolId", "applicationId"])
    .index("by_school", ["schoolId"]),

  admissionsDocumentReviews: defineTable({
    schoolId: v.id("schools"),
    documentId: v.id("admissionsDocuments"),
    reviewerUserId: v.id("users"),
    result: v.union(v.literal("accepted"), v.literal("rejected"), v.literal("needs_replacement")),
    reasonCode: v.optional(v.string()),
    guardianMessage: v.optional(v.string()),
    internalNote: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_document_and_created_at", ["documentId", "createdAt"])
    .index("by_school_and_reviewer_user_and_created_at", ["schoolId", "reviewerUserId", "createdAt"])
    .index("by_school", ["schoolId"]),

  admissionsReviewAssignments: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    assigneeUserId: v.id("users"),
    role: v.string(),
    state: v.union(v.literal("assigned"), v.literal("completed"), v.literal("cancelled")),
    dueAt: v.optional(v.number()),
    assignedByUserId: v.id("users"),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_assignee_user_and_state", ["schoolId", "assigneeUserId", "state"])
    .index("by_application_and_state", ["applicationId", "state"])
    .index("by_school_and_state_and_due_at", ["schoolId", "state", "dueAt"])
    .index("by_school", ["schoolId"]),

  admissionsReviewEvents: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    snapshotId: v.optional(v.id("admissionsSubmissionSnapshots")),
    actorUserId: v.optional(v.id("users")),
    actorGuardianId: v.optional(v.id("admissionsGuardians")),
    eventType: v.string(),
    visibility: v.union(v.literal("guardian"), v.literal("staff")),
    reasonCode: v.optional(v.string()),
    message: v.optional(v.string()),
    metadataJson: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_application_and_created_at", ["applicationId", "createdAt"])
    .index("by_school_and_event_type_and_created_at", ["schoolId", "eventType", "createdAt"])
    .index("by_school_and_visibility_and_created_at", ["schoolId", "visibility", "createdAt"])
    .index("by_school", ["schoolId"]),

  admissionsEvaluations: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.id("admissionsApplications"),
    type: v.union(v.literal("entrance_assessment"), v.literal("interview")),
    state: v.union(v.literal("scheduled"), v.literal("completed"), v.literal("cancelled")),
    scheduledAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    resultCode: v.optional(v.string()),
    score: v.optional(v.number()),
    evaluatorUserId: v.optional(v.id("users")),
    version: v.number(),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application_and_type_and_version", ["applicationId", "type", "version"])
    .index("by_school_and_state_and_scheduled_at", ["schoolId", "state", "scheduledAt"])
    .index("by_school_and_evaluator_user_and_state", ["schoolId", "evaluatorUserId", "state"])
    .index("by_school", ["schoolId"]),

  admissionsConversionAttempts: defineTable({
    schoolId: v.id("schools"),
    conversionId: v.id("admissionsConversions"),
    attemptNumber: v.number(),
    workerKey: v.string(),
    outcome: v.union(v.literal("succeeded"), v.literal("retryable_failure"), v.literal("terminal_failure")),
    errorCode: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_conversion_and_attempt_number", ["conversionId", "attemptNumber"])
    .index("by_school_and_outcome_and_started_at", ["schoolId", "outcome", "startedAt"])
    .index("by_school", ["schoolId"]),

  admissionsCommunicationOutbox: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.optional(v.id("admissionsApplications")),
    conversionId: v.optional(v.id("admissionsConversions")),
    eventKey: v.string(),
    recipientGuardianId: v.id("admissionsGuardians"),
    channel: v.union(v.literal("email"), v.literal("sms")),
    templateKey: v.string(),
    templateVersion: v.string(),
    state: v.union(v.literal("pending"), v.literal("sending"), v.literal("sent"), v.literal("failed")),
    nextAttemptAt: v.number(),
    attemptCount: v.optional(v.number()),
    lastErrorCode: v.optional(v.string()),
    sentAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_state_and_next_attempt_at", ["schoolId", "state", "nextAttemptAt"])
    .index("by_conversion_and_event_key", ["conversionId", "eventKey"])
    .index("by_application_and_event_key", ["applicationId", "eventKey"])
    .index("by_school", ["schoolId"]),

  admissionsRevealLeases: defineTable({
    schoolId: v.id("schools"),
    auditId: v.id("admissionsAuditEvents"),
    expiresAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_audit", ["auditId"]),

  admissionsAuditEvents: defineTable({
    schoolId: v.id("schools"),
    actorKind: v.union(v.literal("guardian"), v.literal("staff"), v.literal("system")),
    actorGuardianId: v.optional(v.id("admissionsGuardians")),
    actorUserId: v.optional(v.id("users")),
    action: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    applicationId: v.optional(v.id("admissionsApplications")),
    outcome: v.union(v.literal("success"), v.literal("denied"), v.literal("blocked"), v.literal("failed")),
    reasonCode: v.optional(v.string()),
    requestCorrelationId: v.optional(v.string()),
    metadataJson: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_school_and_created_at", ["schoolId", "createdAt"])
    .index("by_application_and_created_at", ["applicationId", "createdAt"])
    .index("by_school_and_actor_user_and_created_at", ["schoolId", "actorUserId", "createdAt"])
    .index("by_school_and_action_and_created_at", ["schoolId", "action", "createdAt"])
    .index("by_school", ["schoolId"]),

  admissionsRetentionPolicies: defineTable({
    schoolId: v.id("schools"),
    version: v.number(),
    mode: v.union(v.literal("never"), v.literal("archive")),
    archiveAfterDays: v.optional(v.number()),
    status: v.union(v.literal("current"), v.literal("superseded")),
    effectiveFrom: v.number(),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_school_id_and_status", ["schoolId", "status"])
    .index("by_school_id_and_version", ["schoolId", "version"])
    .index("by_status_and_effective_from", ["status", "effectiveFrom"])
    .index("by_school", ["schoolId"]),

  admissionsRetentionJobs: defineTable({
    schoolId: v.id("schools"),
    applicationId: v.optional(v.id("admissionsApplications")),
    policyKey: v.string(),
    policyVersion: v.string(),
    state: v.union(v.literal("draft"), v.literal("approved"), v.literal("running"), v.literal("completed"), v.literal("cancelled")),
    scheduledAt: v.number(),
    cursor: v.optional(v.string()),
    dryRunCount: v.optional(v.number()),
    approvedByUserId: v.optional(v.id("users")),
    executedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_state_and_scheduled_at", ["schoolId", "state", "scheduledAt"])
    .index("by_application", ["applicationId"])
    .index("by_school_and_policy_key", ["schoolId", "policyKey"])
    .index("by_state_and_scheduled_at", { fields: ["state", "scheduledAt"], staged: true })
    .index("by_school", ["schoolId"]),

  schoolCapabilityGrants: defineTable(schoolCapabilityGrantValidator)
    .index("by_school_and_user", ["schoolId", "userId"])
    .index("by_school_and_capability", ["schoolId", "capability"])
    .index("by_user_and_capability", ["userId", "capability"])
    .index("by_school", ["schoolId"]),

  schoolApprovalEvidence: defineTable({
    schoolId: v.id("schools"),
    approvalClass: v.union(v.literal("standard"), v.literal("sensitive_public"), v.literal("identity"), v.literal("privacy"), v.literal("finance"), v.literal("legal")),
    subjectType: v.string(),
    subjectKey: v.string(),
    evidenceReference: v.string(),
    approvedByUserId: v.optional(v.id("users")),
    approvedAt: v.number(),
    expiresAt: v.optional(v.number()),
    validity: v.optional(v.literal("until_revoked")),
    sourceKind: v.optional(v.union(v.literal("owner_attestation"), v.literal("document_review"))),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_school_and_approval_class", ["schoolId", "approvalClass"])
    .index("by_school_and_subject_type_and_subject_key", ["schoolId", "subjectType", "subjectKey"])
    .index("by_school_and_expires_at", ["schoolId", "expiresAt"])
    .index("by_school", ["schoolId"]),

  schoolSiteProfiles: defineTable({
    schoolId: v.id("schools"),
    mode: v.union(v.literal("managed"), v.literal("external"), v.literal("none")),
    status: v.union(v.literal("draft"), v.literal("review"), v.literal("published"), v.literal("suspended"), v.literal("retired")),
    rendererKey: v.optional(v.string()),
    rendererSchemaVersion: v.optional(v.string()),
    externalPrimaryUrl: v.optional(v.string()),
    draftRevisionId: v.optional(v.id("schoolSiteRevisions")),
    publishedRevisionId: v.optional(v.id("schoolSiteRevisions")),
    canonicalDomainId: v.optional(v.id("schoolDomains")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_status", ["status"]),

  schoolDomains: defineTable({
    schoolId: v.id("schools"),
    hostname: v.string(),
    surface: v.literal("public"),
    kind: v.union(v.literal("platform_subdomain"), v.literal("custom_domain"), v.literal("school_subdomain")),
    status: v.union(v.literal("requested"), v.literal("verification_pending"), v.literal("verified"), v.literal("routing_pending"), v.literal("certificate_pending"), v.literal("ready"), v.literal("active"), v.literal("suspended"), v.literal("retired")),
    canonicalIntent: v.union(v.literal("canonical"), v.literal("redirect")),
    canonicalDomainId: v.optional(v.id("schoolDomains")),
    ownership: v.union(v.literal("school_managed_dns"), v.literal("platform_managed_dns")),
    ownershipProofPolicy: v.optional(v.literal("persistent_authoritative_v1")),
    verificationTokenHash: v.optional(v.string()),
    nextVerificationCheckAt: v.optional(v.number()),
    verificationRecordName: v.optional(v.string()),
    verificationRecordValue: v.optional(v.string()),
    verificationIssuedAt: v.optional(v.number()),
    verificationExpiresAt: v.optional(v.number()),
    verificationGeneration: v.optional(v.number()),
    providerOperation: v.optional(v.object({ operation: v.union(v.literal("attach"), v.literal("verify")), state: v.union(v.literal("in_flight"), v.literal("uncertain")), generation: v.number(), tokenHash: v.string(), startedAt: v.number(), reconcileAfter: v.number() })),
    ownershipObservation: v.optional(v.object({ generation: v.number(), tokenHash: v.string(), observedAt: v.number() })),
    providerRoutingObservation: v.optional(v.object({ generation: v.number(), observedAt: v.number(), projectId: v.string(), projectDomainVerified: v.boolean(), configuredBy: v.union(v.literal("A"), v.literal("CNAME"), v.literal("dns-01"), v.literal("http"), v.null()), misconfigured: v.boolean() })),
    tlsObservation: v.optional(v.object({ generation: v.number(), observedAt: v.number(), leafFingerprintSha256: v.string(), leafNotAfter: v.number(), deploymentProbeMatched: v.boolean() })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_hostname", ["hostname"])
    .index("by_school_and_surface_and_status", ["schoolId", "surface", "status"])
    .index("by_status_and_next_verification_check_at", ["status", "nextVerificationCheckAt"])
    .index("by_school", ["schoolId"]),

  schoolSiteAssets: defineTable({
    schoolId: v.id("schools"),
    storageId: v.id("_storage"),
    kind: v.union(v.literal("logo"), v.literal("favicon"), v.literal("hero"), v.literal("gallery"), v.literal("staff"), v.literal("facility"), v.literal("document"), v.literal("social_share")),
    fileName: v.string(),
    mediaType: v.string(),
    byteSize: v.number(),
    checksum: v.string(),
    altText: v.optional(v.string()),
    decorative: v.boolean(),
    rightsStatus: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"), v.literal("expired")),
    approvalEvidenceId: v.optional(v.id("schoolApprovalEvidence")),
    rightsExpiresAt: v.optional(v.number()),
    childApplicability: v.optional(v.union(v.literal("no_children"), v.literal("contains_children"), v.literal("unknown"))),
    childConsentEvidenceId: v.optional(v.id("schoolApprovalEvidence")),
    uploadProvenance: v.optional(v.literal("website_direct_upload_v1")),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("retired")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_kind_and_status", ["schoolId", "kind", "status"])
    .index("by_storage", ["storageId"])
    .index("by_school", ["schoolId"]),

  schoolSiteRevisions: defineTable({
    schoolId: v.id("schools"),
    revisionNumber: v.number(),
    state: v.union(v.literal("draft"), v.literal("published"), v.literal("retired")),
    rendererKey: v.string(),
    rendererSchemaVersion: v.string(),
    content: siteRevisionContentValidator,
    contentDigest: v.string(),
    sourceRevisionId: v.optional(v.id("schoolSiteRevisions")),
    approvalEvidenceIds: v.array(v.id("schoolApprovalEvidence")),
    expectedDraftVersion: v.number(),
    publishedAt: v.optional(v.number()),
    publishedByUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_state_and_revision_number", ["schoolId", "state", "revisionNumber"])
    .index("by_school_and_revision_number", ["schoolId", "revisionNumber"])
    .index("by_school", ["schoolId"]),

  schoolSiteAuditEvents: defineTable({
    schoolId: v.id("schools"),
    actorUserId: v.optional(v.id("users")),
    actorPlatformAdminId: v.optional(v.id("platformAdmins")),
    eventType: v.union(v.literal("draft_saved"), v.literal("previewed"), v.literal("published"), v.literal("reverted"), v.literal("domain_changed"), v.literal("asset_approved"), v.literal("grant_changed"), v.literal("asset_uploaded"), v.literal("evidence_recorded")),
    revisionId: v.optional(v.id("schoolSiteRevisions")),
    outcome: v.union(v.literal("success"), v.literal("denied"), v.literal("blocked")),
    summary: v.string(),
    createdAt: v.number(),
  })
    .index("by_school_and_created_at", ["schoolId", "createdAt"])
    .index("by_actor_user_and_created_at", ["actorUserId", "createdAt"])
    .index("by_school", ["schoolId"]),

  // --- Canonical Identity & Multi-Branch Tenancy Kernel (F2) ---
  persons: defineTable({
    // Only a provider-issued token identifier is canonical. Legacy records without
    // one remain inaccessible until an internal reconciliation supplies it.
    authTokenIdentifier: v.optional(v.string()),
    identityReconciliationState: v.optional(
      v.union(v.literal("resolved"), v.literal("reconciliation_required"))
    ),
    email: v.string(),
    name: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("archived")
    ),
    primarySchoolId: v.optional(v.id("schools")),
    selfManagedCredentials: v.optional(v.boolean()),
    credentialResetLock: v.optional(
      v.object({
        operationId: v.string(),
        expiresAt: v.number(),
      })
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token_identifier", ["authTokenIdentifier"])
    .index("by_email", ["email"])
    .index("by_status", ["status"]),

  branchMemberships: defineTable({
    personId: v.id("persons"),
    schoolId: v.id("schools"),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("archived")
    ),
    displayTitle: v.optional(v.string()),
    // Explicit audit visibility; absence grants no module scope to delegated readers.
    auditModules: v.optional(v.array(v.string())),
    // Terminal RBAC cutover: deleting assignments must not restore legacy authority.
    permissionsManagedAt: v.optional(v.number()),
    lifecycleSuspendedByEventId: v.optional(v.id("staffServiceEvents")),
    isDefaultBranch: v.boolean(),
    legacyUserId: v.optional(v.id("users")),
    joinedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_person_and_school", ["personId", "schoolId"])
    .index("by_school_and_person", ["schoolId", "personId"])
    .index("by_person_and_status", ["personId", "status"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_legacy_user", ["legacyUserId"])
    .index("by_school", ["schoolId"]),

  schoolGroups: defineTable({
    name: v.string(),
    slug: v.string(),
    proprietorPersonId: v.id("persons"),
    status: v.union(v.literal("active"), v.literal("archived")),
    studentTransfersEnabled: v.optional(v.boolean()),
    settingsVersion: v.optional(v.number()),
    gradingDefault: v.optional(v.object({
      schoolId: v.id("schools"),
      version: v.number(),
      allowBranchOverride: v.boolean(),
    })),
    admissionNumberDefault: v.optional(v.object({
      pattern: v.string(),
      allowBranchOverride: v.boolean(),
      version: v.number(),
    })),
    brandingDefault: v.optional(v.object({
      theme: schoolThemeValidator,
      allowBranchOverride: v.boolean(),
      version: v.number(),
    })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_proprietor", ["proprietorPersonId"]),

  schoolGroupBranches: defineTable({
    groupId: v.id("schoolGroups"),
    schoolId: v.id("schools"),
    isHeadquarters: v.boolean(),
    gradingMode: v.optional(v.union(v.literal("inherit"), v.literal("override"))),
    admissionNumberFormat: v.optional(v.object({
      mode: v.union(v.literal("inherit"), v.literal("override")),
      revision: v.number(),
    })),
    brandingOverride: v.optional(v.object({
      mode: v.union(v.literal("inherit"), v.literal("override")),
      theme: v.optional(schoolThemeValidator),
      revision: v.number(),
    })),
    linkedAt: v.number(),
  })
    .index("by_group_and_school", ["groupId", "schoolId"])
    .index("by_school", ["schoolId"])
    .index("by_group", ["groupId"]),

  // Immutable, typed shared defaults and explicit branch choices. Admission
  // formats retain their existing dedicated contract; counters remain branch-owned.
  groupSettingVersions: defineTable(groupDefaultVersionValidator)
    .index("by_group_and_domain_and_version", ["groupId", "domain", "version"]),

  branchSettingOverrides: defineTable(branchSettingChoiceValidator)
    .index("by_group_and_school_and_domain_and_revision", [
      "groupId",
      "schoolId",
      "domain",
      "revision",
    ])
    .index("by_school", ["schoolId"]),

  migrationRuns: defineTable({
    sliceId: v.string(),
    batchNumber: v.number(),
    cursor: v.union(v.string(), v.null()),
    processedCount: v.number(),
    failedCount: v.number(),
    status: v.union(
      v.literal("in_progress"),
      v.literal("completed"),
      v.literal("failed")
    ),
    startedAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
    errorMessage: v.optional(v.string()),
  })
    .index("by_slice_and_status", ["sliceId", "status"])
    .index("by_slice_and_batch", ["sliceId", "batchNumber"]),

  identityMigrationIssues: defineTable({
    sliceId: v.string(),
    userId: v.id("users"),
    schoolId: v.id("schools"),
    code: v.union(
      v.literal("missing_canonical_token"),
      v.literal("duplicate_canonical_token"),
      v.literal("mismatched_prelink"),
      v.literal("duplicate_membership"),
      v.literal("migration_error")
    ),
    status: v.union(v.literal("open"), v.literal("resolved")),
    message: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index("by_slice_and_status", ["sliceId", "status"])
    .index("by_user_and_status", ["userId", "status"])
    .index("by_slice_and_user_and_code", ["sliceId", "userId", "code"])
    .index("by_school", ["schoolId"]),

  // --- Granular Capability RBAC & Authority Ceilings (H2) ---
  roleTemplates: defineTable({
    code: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    scope: v.union(v.literal("global"), v.literal("group"), v.literal("branch")),
    schoolId: v.optional(v.id("schools")),
    groupId: v.optional(v.id("schoolGroups")),
    capabilities: v.array(v.string()),
    isSystem: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_scope_and_school", ["scope", "schoolId"])
    .index("by_school", ["schoolId"])
    .index("by_group", ["groupId"]),

  membershipRoleAssignments: defineTable({
    membershipId: v.id("branchMemberships"),
    roleTemplateId: v.id("roleTemplates"),
    roleTemplateKey: v.optional(v.string()),
    // Ownership granted in Platform Schools must not carry into a school group.
    standaloneOwnership: v.optional(v.literal(true)),
    assignedBy: v.optional(v.id("persons")),
    assignedAt: v.number(),
  })
    .index("by_membership", ["membershipId"])
    .index("by_role", ["roleTemplateId"])
    .index("by_membership_and_role", ["membershipId", "roleTemplateId"]),

  membershipDirectGrants: defineTable({
    membershipId: v.id("branchMemberships"),
    capability: v.string(),
    grantedBy: v.optional(v.id("persons")),
    grantedAt: v.number(),
    reason: v.optional(v.string()),
  })
    .index("by_membership", ["membershipId"])
    .index("by_membership_and_cap", ["membershipId", "capability"]),

  membershipDirectRestrictions: defineTable({
    membershipId: v.id("branchMemberships"),
    capability: v.string(),
    restrictedBy: v.optional(v.id("persons")),
    restrictedAt: v.number(),
    reason: v.optional(v.string()),
  })
    .index("by_membership", ["membershipId"])
    .index("by_membership_and_cap", ["membershipId", "capability"]),

  delegationCeilings: defineTable({
    membershipId: v.id("branchMemberships"),
    allowedCapabilities: v.array(v.string()),
    updatedBy: v.optional(v.id("persons")),
    updatedAt: v.number(),
  }).index("by_membership", ["membershipId"]),

  // --- Append-Only Redacted Audit Kernel (F1) ---
  auditEvents: defineTable({
    eventId: v.string(),
    timestamp: v.number(),
    actorPlatformAdminId: v.optional(v.id("platformAdmins")),
    actorKind: v.union(
      v.literal("user"),
      v.literal("platform_admin"),
      v.literal("system")
    ),
    actorPersonId: v.optional(v.id("persons")),
    actorMembershipId: v.optional(v.id("branchMemberships")),
    actorEmailSnapshot: v.string(),
    actorIpHash: v.optional(v.string()),
    schoolId: v.id("schools"),
    groupId: v.optional(v.id("schoolGroups")),
    module: v.string(),
    action: v.string(),
    targetType: v.string(),
    targetId: v.string(),
    outcome: v.union(
      v.literal("success"),
      v.literal("denied"),
      v.literal("failed")
    ),
    safeSummary: v.string(),
    beforeSummary: v.optional(v.string()),
    afterSummary: v.optional(v.string()),
    correlationId: v.string(),
    retentionClass: v.union(
      v.literal("operational_7yr"),
      v.literal("permanent_statutory")
    ),
    alertTier: v.optional(
      v.union(
        v.literal("tier1_critical"),
        v.literal("tier2_warn"),
        v.literal("tier3_info")
      )
    ),
    createdAt: v.number(),
  })
    .index("by_school_and_timestamp", ["schoolId", "timestamp"])
    .index("by_school_and_actorKind_and_timestamp", ["schoolId", "actorKind", "timestamp"])
    .index("by_school_and_groupId_and_timestamp", ["schoolId", "groupId", "timestamp"])
    .index("by_school_group_timestamp_eventId", ["schoolId", "groupId", "timestamp", "eventId"])
    .index("by_group_and_timestamp", ["groupId", "timestamp"])
    .index("by_group_timestamp_eventId", ["groupId", "timestamp", "eventId"])
    .index("by_timestamp", ["timestamp"])
    .index("by_actorKind_and_timestamp", ["actorKind", "timestamp"])
    .index("by_module_and_action", ["module", "action"])
    .index("by_actor_and_timestamp", ["actorPersonId", "timestamp"])
    .index("by_school", ["schoolId"]),

  auditAlerts: defineTable({
    alertId: v.string(),
    schoolId: v.id("schools"),
    eventId: v.id("auditEvents"),
    tier: v.union(
      v.literal("tier1_critical"),
      v.literal("tier2_warn"),
      v.literal("tier3_info")
    ),
    title: v.string(),
    message: v.string(),
    targetRecipientPersonIds: v.optional(v.array(v.id("persons"))),
    isDismissed: v.boolean(),
    dismissedAt: v.optional(v.number()),
    dismissedBy: v.optional(v.id("persons")),
    createdAt: v.number(),
  })
    .index("by_school_and_dismissed", ["schoolId", "isDismissed"])
    .index("by_event", ["eventId"])
    .index("by_school", ["schoolId"]),

  accountNoticeOutbox: defineTable({
    schoolId: v.id("schools"),
    targetUserId: v.id("users"),
    operationId: v.string(),
    kind: v.union(v.literal("ready"), v.literal("reset")),
    recipientUserId: v.optional(v.id("users")),
    recipientEmail: v.optional(v.string()),
    subject: v.string(),
    text: v.string(),
    state: v.union(v.literal("pending"), v.literal("sending"), v.literal("accepted"), v.literal("failed"), v.literal("not_configured"), v.literal("suppressed"), v.literal("ineligible"), v.literal("reconciliation_required")),
    attemptCount: v.number(),
    nextAttemptAt: v.number(),
    firstAttemptAt: v.optional(v.number()),
    providerFrom: v.optional(v.string()),
    providerId: v.optional(v.string()),
    lastErrorCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_target_user_and_operation", ["targetUserId", "operationId"])
    .index("by_school", ["schoolId"]),

  // Consent-based single-use invitations for teacher, staff, and parent onboarding (#164 / #149)
  schoolInvitations: defineTable({
    schoolId: v.id("schools"),
    targetUserId: v.id("users"),
    intendedRole: v.union(v.literal("teacher"), v.literal("staff"), v.literal("parent")),
    normalizedEmail: v.string(),
    tokenHash: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("revoked"),
      v.literal("expired")
    ),
    expiresAt: v.number(),
    createdByUserId: v.id("users"),
    acceptedByPersonId: v.optional(v.id("persons")),
    acceptedAt: v.optional(v.number()),
    revokedByUserId: v.optional(v.id("users")),
    revokedAt: v.optional(v.number()),
    revokeReason: v.optional(v.string()),
    deliveryState: v.union(
      v.literal("not_sent"),
      v.literal("pending"),
      v.literal("sending"),
      v.literal("accepted"),
      v.literal("failed"),
      v.literal("not_configured"),
      v.literal("suppressed")
    ),
    deliveryAttemptCount: v.number(),
    deliveryProviderId: v.optional(v.string()),
    deliveryErrorCode: v.optional(v.string()),
    deliveryUpdatedAt: v.optional(v.number()),
    // Set only for reviewed parent onboarding emails; their links also require an active linked student.
    onboardingBatchId: v.optional(v.id("parentOnboardingBatches")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_target_user", ["schoolId", "targetUserId"])
    .index("by_school_target_status", ["schoolId", "targetUserId", "status"])
    .index("by_school_and_email", ["schoolId", "normalizedEmail"])
    .index("by_token_hash", ["tokenHash"]),

  profileCorrectionRequests: defineTable(correctionRequestFields)
    .index("by_school", ["schoolId"])
    .index("by_schoolId_and_state", ["schoolId", "state"])
    .index("by_schoolId_and_requesterUserId", ["schoolId", "requesterUserId"])
    .index("by_schoolId_and_requesterUserId_and_state", ["schoolId", "requesterUserId", "state"])
    .index("by_schoolId_and_requesterUserId_and_requestKey", ["schoolId", "requesterUserId", "requestKey"]),

  users: defineTable({
    schoolId: v.id("schools"),
    signatureStorageId: v.optional(v.id("_storage")),
    signatureFileName: v.optional(v.string()),
    signatureContentType: v.optional(v.string()),
    signatureUpdatedAt: v.optional(v.number()),
    authId: v.string(),
    // New writes use the canonical Convex token identifier. authId remains the
    // Better Auth bridge for existing memberships until a reviewed backfill.
    authTokenIdentifier: v.optional(v.string()),
    personId: v.optional(v.id("persons")),
    name: v.string(),
    firstName: v.optional(v.string()),
    middleName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    portalSessionsRevokedAt: v.optional(v.number()),
    lastCredentialOperation: v.optional(v.object({
      operationId: v.string(),
      kind: v.union(v.literal("ready"), v.literal("reset")),
      committedAt: v.number(),
    })),
    credentialOperationLock: v.optional(v.object({
      operationId: v.string(),
      kind: v.union(v.literal("password_reset"), v.literal("email_update")),
      expiresAt: v.number(),
    })),
    portalAccount: v.optional(v.object({
      state: v.union(v.literal("provisioning"), v.literal("resetting"), v.literal("provisioned"), v.literal("reconciliation_required")),
      operationId: v.string(),
      expectedEmail: v.string(),
      expectedAuthId: v.string(),
      authId: v.optional(v.string()),
      updatedAt: v.number(),
    })),
    email: v.string(),
    phone: v.optional(v.string()),
    role: v.union(
      v.literal("student"),
      v.literal("parent"),
      v.literal("teacher"),
      v.literal("staff"),
      v.literal("admin")
    ),
    isSchoolAdmin: v.optional(v.boolean()),
    managerUserId: v.optional(v.union(v.id("users"), v.null())),
    employmentStatus: v.optional(staffEmploymentStatus),
    serviceRevision: v.optional(v.number()),
    serviceEffectiveDay: v.optional(v.string()),
    currentServicePeriodId: v.optional(v.id("staffServicePeriods")),
    reviewedRehireEventId: v.optional(v.id("staffServiceEvents")),
    staffArchiveAccess: v.optional(v.object({
      membershipId: v.id("branchMemberships"), membershipRevision: v.number(),
      personRevision: v.optional(v.number()),
    })),
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_email", ["schoolId", "email"])
    .index("by_auth", ["authId"])
    .index("by_auth_and_archived", ["authId", "isArchived"])
    .index("by_auth_token_identifier", ["authTokenIdentifier"])
    .index("by_auth_token_identifier_and_archived", ["authTokenIdentifier", "isArchived"])
    .index("by_signature_storage", { fields: ["signatureStorageId"], staged: true })
    .index("by_email", ["email"])
    .index("by_school_and_manager_user", ["schoolId", "managerUserId"])
    .index("by_person", ["personId"])
    .searchIndex("search_name_and_school", { searchField: "name", filterFields: ["schoolId"] })
    .searchIndex("search_email_and_school", { searchField: "email", filterFields: ["schoolId"] }),

  staffServiceEvents: defineTable({
    schoolId: v.id("schools"), userId: v.id("users"),
    personId: v.optional(v.id("persons")), membershipId: v.optional(v.id("branchMemberships")),
    type: v.union(v.literal("joined"), v.literal("departed"), v.literal("rehired"), v.literal("access_reviewed"), v.literal("archive"), v.literal("restore")),
    role: staffRole, beforeStatus: v.optional(staffEmploymentStatus), afterStatus: staffEmploymentStatus,
    revision: v.number(), effectiveDay: v.optional(v.string()), recordedAt: v.number(),
    reason: v.string(), actorUserId: v.optional(v.id("users")),
    operationKey: v.string(), intentFingerprint: v.optional(v.string()),
    periodId: v.optional(v.id("staffServicePeriods")),
    suspendedMembershipRevision: v.optional(v.number()),
    reviewedEventId: v.optional(v.id("staffServiceEvents")),
    permissionState: v.optional(v.string()),
    permissionDecision: v.optional(staffPermissionDecision),
    previousPermissions: v.optional(staffPermissionConfiguration),
    proposedPermissions: v.optional(staffPermissionConfiguration),
    ...staffServiceContext,
  })
    .index("by_school", ["schoolId"])
    .index("by_schoolId_and_userId_and_revision", ["schoolId", "userId", "revision"])
    .index("by_schoolId_and_userId_and_operationKey", ["schoolId", "userId", "operationKey"]),

  staffServicePeriods: defineTable({
    schoolId: v.id("schools"), userId: v.id("users"),
    personId: v.optional(v.id("persons")), membershipId: v.optional(v.id("branchMemberships")),
    roleAtStart: v.optional(staffRole), startDay: v.optional(v.string()),
    startProvenance: v.union(v.literal("recorded"), v.literal("legacy_unknown")),
    endDay: v.optional(v.string()), recordedAt: v.number(),
    openedByEventId: v.optional(v.id("staffServiceEvents")), closedByEventId: v.optional(v.id("staffServiceEvents")),
    ...staffServiceContext,
  })
    .index("by_school", ["schoolId"])
    .index("by_schoolId_and_userId_and_recordedAt", ["schoolId", "userId", "recordedAt"]),

  schoolAdminEmailUpdateReservations: defineTable({
    schoolId: v.id("schools"),
    userId: v.id("users"),
    authId: v.string(),
    expectedEmail: v.string(),
    newEmail: v.string(),
    actorEmail: v.string(),
    status: v.union(v.literal("reserved"), v.literal("manual_review")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_school", ["schoolId"]),

  families: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    residentialAddress: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_name", ["schoolId", "name"]),

  familyMembers: defineTable({
    schoolId: v.id("schools"),
    familyId: v.id("families"),
    parentUserId: v.id("users"),
    addressMode: v.optional(v.union(v.literal("residential"), v.literal("different"))),
    addressOverride: v.optional(v.string()),
    relationship: v.optional(v.string()),
    isPrimaryContact: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_family", ["familyId"])
    .index("by_parent_user", ["parentUserId"])
    .index("by_family_and_parent", ["familyId", "parentUserId"])
    .index("by_family_and_primary", ["familyId", "isPrimaryContact"]),

  schoolAdminLeadership: defineTable({
    schoolId: v.id("schools"),
    leadAdminUserId: v.id("users"),
    previousLeadAdminUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_lead_admin", ["leadAdminUserId"]),

  adminLeadershipAuditEvents: defineTable({
    schoolId: v.id("schools"),
    actorUserId: v.id("users"),
    targetUserId: v.id("users"),
    eventType: v.literal("admin_demoted"),
    reassignedDirectReportIds: v.array(v.id("users")),
    createdAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_created_at", ["schoolId", "createdAt"])
    .index("by_target_user_and_created_at", ["targetUserId", "createdAt"]),

  students: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    userId: v.id("users"),
    familyId: v.optional(v.id("families")),
    admissionNumber: v.string(),
    houseName: v.optional(v.string()),
    gender: v.optional(v.string()),
    dateOfBirth: v.optional(v.number()),
    guardianName: v.optional(v.string()),
    guardianPhone: v.optional(v.string()),
    guardianEmail: v.optional(v.string()),
    emergencyContactMode: v.optional(v.union(v.literal("primary"), v.literal("override"))),
    addressMode: v.optional(v.union(v.literal("residential"), v.literal("different"))),
    address: v.optional(v.string()),
    photoStorageId: v.optional(v.id("_storage")),
    photoFileName: v.optional(v.string()),
    photoContentType: v.optional(v.string()),
    photoUpdatedAt: v.optional(v.number()),
    // Existing student rows remain valid. Admissions conversion writes these
    // only after an explicit accepted-application conversion.
    sourceApplicationId: v.optional(v.id("admissionsApplications")),
    photoProvenance: v.optional(
      v.union(v.literal("school_upload"), v.literal("application_upload"))
    ),
    photoSourceDocumentId: v.optional(v.id("admissionsDocuments")),
    photoRetentionHold: v.optional(v.boolean()),
    enrollmentStatus: v.optional(studentEnrollmentStatus),
    enrollmentRevision: v.optional(v.number()),
    enrollmentEffectiveDay: v.optional(v.string()),
    currentEnrollmentPeriodId: v.optional(v.id("studentEnrollmentPeriods")),
    graduatedAt: v.optional(v.number()),
    graduatingSessionId: v.optional(v.id("academicSessions")),
    graduatingClassId: v.optional(v.id("classes")),
    customAttributes: v.optional(
      v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.null()))
    ),
    unmappedData: v.optional(v.record(v.string(), v.any())),
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_archived", ["schoolId", "isArchived"])
    .index("by_class", ["classId"])
    .index("by_family", ["familyId"])
    .index("by_school_and_class", ["schoolId", "classId"])
    .index("by_school_class_archived_enrollment", ["schoolId", "classId", "isArchived", "enrollmentStatus"])
    .index("by_school_and_admission_number", ["schoolId", "admissionNumber"])
    .index("by_photo_storage", ["photoStorageId"])
    .index("by_school_and_user", ["schoolId", "userId"])
    .index("by_source_application", ["sourceApplicationId"]),

  studentEnrollmentEvents: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    type: studentEnrollmentEventType,
    beforeStatus: v.optional(studentEnrollmentStatus),
    afterStatus: studentEnrollmentStatus,
    revision: v.number(),
    effectiveDay: v.optional(v.string()),
    recordedAt: v.number(),
    reason: v.string(),
    actorUserId: v.optional(v.id("users")),
    operationKey: v.string(),
    intentFingerprint: v.optional(v.string()),
    periodId: v.optional(v.id("studentEnrollmentPeriods")),
    transferId: v.optional(v.id("studentTransfers")),
    subjectIds: v.optional(v.array(v.id("subjects"))),
    graduation: v.optional(v.object({
      graduationDate: v.number(), certificateNumber: v.optional(v.string()), honorsOrRemarks: v.optional(v.string()),
    })),
    promotionFromClassId: v.optional(v.id("classes")),
    promotionFromSessionId: v.optional(v.id("academicSessions")),
    promotionToClassId: v.optional(v.id("classes")),
    promotionToSessionId: v.optional(v.id("academicSessions")),
    ...studentLifecycleContext,
  })
    .index("by_school", ["schoolId"])
    .index("by_student_revision", ["studentId", "revision"])
    .index("by_student_key", ["studentId", "operationKey"]),

  studentEnrollmentPeriods: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    startDay: v.optional(v.string()),
    endDay: v.optional(v.string()),
    startProvenance: v.union(v.literal("recorded"), v.literal("legacy_unknown"), v.literal("import_unknown")),
    openedByEventId: v.optional(v.id("studentEnrollmentEvents")),
    closedByEventId: v.optional(v.id("studentEnrollmentEvents")),
    recordedAt: v.number(),
    subjectIds: v.optional(v.array(v.id("subjects"))),
    ...studentLifecycleContext,
  })
    .index("by_school", ["schoolId"])
    .index("by_student", ["studentId"]),

  // --- Within-Group Branch-to-Branch Student Transfers (F4 / MX-15) ---
  studentTransfers: defineTable({
    sourceSchoolName: v.optional(v.string()),
    destinationSchoolName: v.optional(v.string()),
    initiationIntent: v.optional(v.string()),
    requestKey: v.optional(v.string()),
    proposalClassName: v.optional(v.string()),
    proposalSessionName: v.optional(v.string()),
    acceptanceIntent: v.optional(v.string()),
    destinationSessionId: v.optional(v.id("academicSessions")),
    destinationClassName: v.optional(v.string()),
    destinationSessionName: v.optional(v.string()),
    groupId: v.id("schoolGroups"),
    sourceSchoolId: v.id("schools"),
    destinationSchoolId: v.id("schools"),
    studentId: v.id("students"),
    sourceStudentUserId: v.optional(v.id("users")),
    studentName: v.string(),
    guardianConsentRecorded: v.boolean(),
    guardianConsentMethod: v.string(),
    status: v.union(
      v.literal("initiated"),
      v.literal("source_released"),
      v.literal("completed"),
      v.literal("cancelled"),
      v.literal("rejected")
    ),
    sourceReleaseNote: v.optional(v.string()),
    sourceReleasedByUserId: v.optional(v.id("users")),
    sourceReleasedAt: v.optional(v.number()),
    destinationClassId: v.optional(v.id("classes")),
    destinationStudentId: v.optional(v.id("students")),
    destinationAdmissionNumber: v.optional(v.string()),
    destinationUserWasCreated: v.optional(v.boolean()),
    destinationUserWasArchived: v.optional(v.boolean()),
    destinationUserPriorArchivedAt: v.optional(v.number()),
    destinationUserPriorArchivedBy: v.optional(v.id("users")),
    destinationMembershipWasCreated: v.optional(v.boolean()),
    destinationMembershipPriorStatus: v.optional(v.union(v.literal("active"), v.literal("suspended"), v.literal("archived"))),
    destinationMembershipPriorLegacyUserId: v.optional(v.id("users")),
    destinationAcceptedByUserId: v.optional(v.id("users")),
    destinationAcceptedAt: v.optional(v.number()),
    sourceEnrollmentRevision: v.optional(v.number()),
    destinationEnrollmentRevision: v.optional(v.number()),
    portableRecordPackage: v.optional(
      v.object({
        studentName: v.string(),
        dateOfBirth: v.optional(v.string()),
        gender: v.optional(v.string()),
        academicHistorySummary: v.string(),
        attendanceSummaryPct: v.optional(v.number()),
        medicalNotes: v.optional(v.string()),
      })
    ),
    cancellationReason: v.optional(v.string()),
    reversedAt: v.optional(v.number()),
    reversedByUserId: v.optional(v.id("users")),
    reversalReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_group_and_status", ["groupId", "status"])
    .index("by_source_school", ["sourceSchoolId"])
    .index("by_source_school_and_status", ["sourceSchoolId", "status"])
    .index("by_destination_school", ["destinationSchoolId"])
    .index("by_destination_school_and_status", ["destinationSchoolId", "status"])
    .index("by_student", ["studentId"])
    .index("by_student_and_status", ["studentId", "status"])
    .index("by_destination_student", ["destinationStudentId"])
    .index("by_source_request", ["sourceSchoolId", "requestKey"]),

  // --- Within-Group Branch-to-Branch Teacher & Staff Transfers (#162) ---
  staffBranchTransfers: defineTable({
    groupId: v.id("schoolGroups"),
    sourceSchoolId: v.id("schools"),
    destinationSchoolId: v.id("schools"),
    personId: v.id("persons"),
    sourceUserId: v.id("users"),
    sourceMembershipId: v.id("branchMemberships"),
    mode: v.union(v.literal("permanent_move"), v.literal("shared_assignment")),
    targetRole: v.union(v.literal("teacher"), v.literal("staff"), v.literal("admin")),
    targetRoleTemplateId: v.optional(v.id("roleTemplates")),
    targetDisplayTitle: v.optional(v.string()),
    status: v.union(
      v.literal("pending_acceptance"),
      v.literal("completed"),
      v.literal("cancelled"),
      v.literal("rejected")
    ),
    assignmentHandoffMode: v.optional(
      v.union(v.literal("none_needed"), v.literal("reassigned"), v.literal("unassigned"))
    ),
    reassignedToTeacherId: v.optional(v.id("users")),
    assignmentSummary: v.optional(v.array(v.string())),
    initiatedByUserId: v.id("users"),
    initiatedByPersonId: v.optional(v.id("persons")),
    acceptedByUserId: v.optional(v.id("users")),
    acceptedByPersonId: v.optional(v.id("persons")),
    cancelledByUserId: v.optional(v.id("users")),
    reason: v.optional(v.string()),
    destinationUserId: v.optional(v.id("users")),
    destinationMembershipId: v.optional(v.id("branchMemberships")),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_group_and_status", ["groupId", "status"])
    .index("by_source_school", ["sourceSchoolId"])
    .index("by_source_school_and_status", ["sourceSchoolId", "status"])
    .index("by_source_user_and_status", ["sourceUserId", "status"])
    .index("by_destination_school", ["destinationSchoolId"])
    .index("by_destination_school_and_status", ["destinationSchoolId", "status"])
    .index("by_person_and_status", ["personId", "status"]),

  classes: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    level: v.string(),
    gradeName: v.optional(v.string()),
    classLabel: v.optional(v.string()),
    formTeacherId: v.optional(v.id("users")),
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_archived", ["schoolId", "isArchived"]),

  subjects: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_archived", ["schoolId", "isArchived"]),

  schoolEvents: defineTable({
    schoolId: v.id("schools"),
    source: v.optional(v.literal("report_card_next_term_resumption")),
    sourceTermId: v.optional(v.id("academicTerms")),
    title: v.string(),
    description: v.optional(v.string()),
    location: v.optional(v.string()),
    startDate: v.number(),
    endDate: v.number(),
    isAllDay: v.boolean(),
    notificationRevision: v.optional(v.number()),
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_start", ["schoolId", "startDate"])
    .index("by_school_and_title", ["schoolId", "title"])
    .index("by_school_and_source_and_source_term", ["schoolId", "source", "sourceTermId"]),

  teacherAssignments: defineTable({
    schoolId: v.id("schools"),
    teacherId: v.id("users"),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_teacher", ["teacherId"])
    .index("by_class", ["classId"])
    .index("by_teacher_and_class", ["teacherId", "classId"])
    .index("by_teacher_and_class_and_subject", ["teacherId", "classId", "subjectId"]),

  classSubjects: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
    // Keep the offering ID and historical links when it is taken out of use.
    inactive: v.optional(v.boolean()),
    teacherId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_class", ["classId"])
    .index("by_subject", ["subjectId"])
    .index("by_class_and_subject", ["classId", "subjectId"]),

  classSessionFormTeachers: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    formTeacherId: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_class_and_session", ["classId", "sessionId"])
    .index("by_teacher_and_session", ["formTeacherId", "sessionId"])
    .index("by_school_and_session", ["schoolId", "sessionId"]),

  classSubjectAggregations: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    umbrellaSubjectId: v.id("subjects"),
    strategy: v.union(
      v.literal("fixed_contribution"),
      v.literal("raw_combined_normalized")
    ),
    reportDisplayMode: v.union(
      v.literal("umbrella_only"),
      v.literal("umbrella_with_breakdown")
    ),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_class", ["classId"])
    .index("by_class_and_umbrella", ["classId", "umbrellaSubjectId"])
    .index("by_school_active", ["schoolId", "isActive"]),

  classSubjectAggregationComponents: defineTable({
    schoolId: v.id("schools"),
    aggregationId: v.id("classSubjectAggregations"),
    componentSubjectId: v.id("subjects"),
    order: v.number(),
    contributionMax: v.optional(v.number()),
    rawMaxOverride: v.optional(v.number()),
    includeCA: v.boolean(),
    includeExam: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_aggregation", ["aggregationId"])
    .index("by_component_subject", ["componentSubjectId"]),

  studentSubjectSelections: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
    sessionId: v.id("academicSessions"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_student", ["studentId"])
    .index("by_class", ["classId"])
    .index("by_subject", ["subjectId"])
    .index("by_session", ["sessionId"])
    .index("by_student_and_session", ["studentId", "sessionId"])
    .index("by_class_and_session", ["classId", "sessionId"])
    .index("by_student_and_class_and_session", ["studentId", "classId", "sessionId"]),

  studentPromotions: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    fromClassId: v.id("classes"),
    toClassId: v.id("classes"),
    fromSessionId: v.id("academicSessions"),
    toSessionId: v.id("academicSessions"),
    subjectEnrollmentMode: v.union(
      v.literal("all_target_class_subjects"),
      v.literal("matching_previous_subjects"),
      v.literal("none")
    ),
    subjectEnrollmentCount: v.number(),
    enrollmentRevision: v.optional(v.number()),
    batchKey: v.string(),
    createdAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student", ["studentId"])
    .index("by_school_and_created_at", ["schoolId", "createdAt"])
    .index("by_to_class_and_to_session", ["toClassId", "toSessionId"])
    .index("by_from_class_and_from_session", ["fromClassId", "fromSessionId"])
    .index("by_student_and_from_session", ["studentId", "fromSessionId"])
    .index("by_student_and_to_session", ["studentId", "toSessionId"]),

  studentGraduations: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    graduationDate: v.number(),
    enrollmentRevision: v.optional(v.number()),
    certificateNumber: v.optional(v.string()),
    honorsOrRemarks: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student", ["studentId"])
    .index("by_class_and_session", ["classId", "sessionId"])
    .index("by_school_and_session", ["schoolId", "sessionId"])
    .index("by_student_and_session", ["studentId", "sessionId"]),

  studentSubjectAggregationOptOuts: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    aggregationId: v.id("classSubjectAggregations"),
    umbrellaSubjectId: v.id("subjects"),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student", ["studentId"])
    .index("by_student_class_session", ["studentId", "classId", "sessionId"])
    .index("by_class_and_session", ["classId", "sessionId"])
    .index("by_aggregation", ["aggregationId"]),

  academicSessions: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    isActive: v.boolean(),
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_active", ["schoolId", "isActive"])
    .index("by_schoolId_and_startDate", ["schoolId", "startDate"]),

  academicTerms: defineTable({
    midtermReportSettings: v.optional(midtermSettingsValidator),
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    nextTermBegins: v.optional(v.number()),
    defaultTimesSchoolOpened: v.optional(v.number()),
    reportCardCalculationMode: v.optional(
      v.union(v.literal("standalone"), v.literal("cumulative_annual"))
    ),
    isActive: v.boolean(),
    isArchived: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_start_date", ["schoolId", "startDate"])
    .index("by_session", ["sessionId"])
    .index("by_school_active", ["schoolId", "isActive"]),

  academicTimelineAuditEvents: defineTable({
    schoolId: v.id("schools"),
    eventType: v.union(
      v.literal("session_dates_updated"),
      v.literal("term_dates_updated"),
      v.literal("term_activated"),
      v.literal("unused_timeline_deleted"),
      v.literal("production_timeline_repair")
    ),
    entityType: v.union(v.literal("session"), v.literal("term")),
    entityId: v.string(),
    entityName: v.string(),
    before: v.string(),
    after: v.string(),
    actorUserId: v.optional(v.id("users")),
    actorLabel: v.string(),
    createdAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_createdAt", ["schoolId", "createdAt"]),

  // Exam Recording tables
  schoolAssessmentSettings: defineTable({
    schoolId: v.id("schools"),
    examInputMode: v.union(
      v.literal("raw40"),
      v.literal("raw60_scaled_to_40")
    ),
    ca1Max: v.number(),
    ca2Max: v.number(),
    ca3Max: v.number(),
    examContributionMax: v.number(),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_active", ["schoolId", "isActive"]),

  sessionScoringPolicies: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    version: v.number(),
    ca1Max: v.number(),
    ca2Max: v.number(),
    ca3Max: v.number(),
    examRawMax: v.number(),
    examContributionMax: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_sessionId", ["schoolId", "sessionId"]),

  sessionScoringRegradeJobs: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    phase: v.union(v.literal("scanning"), v.literal("failed_scanning"), v.literal("ready"), v.literal("invalid"), v.literal("regrading"), v.literal("failed_regrading"), v.literal("complete")),
    policy: v.object({ ca1Max: v.number(), ca2Max: v.number(), ca3Max: v.number(), examRawMax: v.number(), examContributionMax: v.number() }),
    before: v.object({ ca1Max: v.number(), ca2Max: v.number(), ca3Max: v.number(), examRawMax: v.number(), examContributionMax: v.number() }),
    expectedVersion: v.number(),
    gradingBandsJson: v.optional(v.string()),
    failureReason: v.optional(v.string()),
    cursor: v.optional(v.string()),
    scanned: v.number(),
    batchSize: v.number(),
    invalidCount: v.number(),
    invalidExamples: v.array(v.object({ recordId: v.id("assessmentRecords"), studentId: v.id("students"), termId: v.id("academicTerms"), classId: v.optional(v.id("classes")), subjectId: v.optional(v.id("subjects")), field: v.string(), message: v.string() })),
    mixedLegacyCount: v.optional(v.number()),
    mixedLegacyExamples: v.optional(v.array(v.object({ recordId: v.id("assessmentRecords"), studentId: v.id("students"), termId: v.id("academicTerms"), classId: v.id("classes"), subjectId: v.id("subjects"), snapshot: v.object({ ca1Max: v.number(), ca2Max: v.number(), ca3Max: v.number(), examRawMax: v.number(), examContributionMax: v.number() }) }))),
    updated: v.number(),
    startedAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_phase", ["schoolId", "phase"])
    .index("by_school_and_sessionId", ["schoolId", "sessionId"]),

  sessionScoringPolicyEvents: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    version: v.number(),
    before: v.string(),
    after: v.string(),
    affectedRecords: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_sessionId", ["schoolId", "sessionId"]),

  assessmentEditingPolicies: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    editingWindowEnabled: v.boolean(),
    editingWindowStartsAt: v.optional(v.number()),
    editingWindowEndsAt: v.optional(v.number()),
    finalizationEnabled: v.boolean(),
    finalizeAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_session_term", ["schoolId", "sessionId", "termId"]),

  resultReleaseControls: defineTable({
    schoolId: v.id("schools"),
    releasesPaused: v.boolean(),
    reason: v.string(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }).index("by_school", ["schoolId"]),

  classResultPublications: defineTable({
    releaseKind: v.optional(releaseKindValidator),
    examCoverageSummary: v.optional(examCoverageSummaryValidator),
    acknowledgeIncompleteExams: v.optional(v.boolean()),
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    releasedAt: v.number(),
    releasedBy: v.id("users"),
    releasedByMembershipId: v.optional(v.id("branchMemberships")),
    releasedByPersonId: v.optional(v.id("persons")),
    reviewKey: v.string(),
    eligibleCount: v.number(),
    certifiedCount: v.number(),
    excludedCount: v.number(),
    status: v.optional(v.union(v.literal("scheduled"), v.literal("released"), v.literal("revoked"), v.literal("cancelled"))),
    scheduledFor: v.optional(v.number()),
    scheduledBy: v.optional(v.id("users")),
    scheduledJobId: v.optional(v.id("_scheduled_functions")),
    cooldownEndsAt: v.optional(v.number()),
    autoReleaseBlockedReason: v.optional(v.string()),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.id("users")),
    revocationReason: v.optional(v.string()),
    emailCampaignId: v.optional(v.id("commsCampaigns")),
    notifyParentsOnRelease: v.optional(v.boolean()),
    // Absent on full class releases. Partial releases publish reviewed waves.
    releaseMode: v.optional(v.literal("partial")),
  }).index("by_school_and_session_and_term_and_class", ["schoolId", "sessionId", "termId", "classId"])
    .index("by_school_and_session_and_term_and_class_and_status", ["schoolId", "sessionId", "termId", "classId", "status"])
    .index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_status_and_scheduledFor", ["status", "scheduledFor"]),

  commsCampaigns: defineTable({
    schoolId: v.id("schools"),
    audienceKind: v.union(v.literal("parents"), v.literal("staff")),
    triggerKind: v.union(v.literal("result_release"), v.literal("result_amendment"), v.literal("result_reminder"), v.literal("calendar_event"), v.literal("broadcast"), v.literal("test"), billingNoticeKind),
    sourceType: v.optional(v.string()),
    sourceId: v.optional(v.string()),
    sourceRevision: v.optional(v.number()),
    status: v.union(v.literal("scheduled"), v.literal("queued"), v.literal("sending"), v.literal("paused_quota"), v.literal("completed"), v.literal("completed_with_errors"), v.literal("cancelled")),
    scheduledFor: v.number(),
    scheduledJobId: v.optional(v.id("_scheduled_functions")),
    fromDisplayName: v.string(),
    replyToEmail: v.optional(v.string()),
    subject: v.string(),
    templateKey: v.string(),
    templateDataJson: v.string(),
    totalRecipients: v.number(),
    sentCount: v.number(),
    failedCount: v.number(),
    pausedCount: v.number(),
    skippedNoEmailCount: v.number(),
    billingNoticeReview: v.optional(v.string()),
    billingNoticeInvoiceIds: v.optional(v.array(v.id("studentInvoices"))),
    billingNoticeSnapshot: v.optional(billingNoticeSnapshot),
    billingSkippedCount: v.optional(v.number()),
    pauseResumeAt: v.optional(v.number()),
    lastErrorCode: v.optional(v.string()),
    // Fence a single in-flight batch and charge its reservation to the original UTC day.
    dispatchUtcDate: v.optional(v.string()),
    createdBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
    cancelledAt: v.optional(v.number()),
    cancelledBy: v.optional(v.id("users")),
    cancelReason: v.optional(v.string()),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_createdAt", ["schoolId", "createdAt"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_status_and_scheduledFor", ["status", "scheduledFor"])
    .index("by_status_and_pauseResumeAt", ["status", "pauseResumeAt"])
    .index("by_source", ["schoolId", "sourceType", "sourceId", "status", "sourceRevision"]),

  commsDeliveries: defineTable({
    campaignId: v.id("commsCampaigns"),
    schoolId: v.id("schools"),
    audienceKind: v.union(v.literal("parents"), v.literal("staff")),
    recipientUserId: v.optional(v.id("users")),
    recipientEmail: v.string(),
    recipientName: v.string(),
    billingEmailBindings: v.optional(v.array(billingEmailBinding)),
    dedupeKey: v.string(),
    state: v.union(v.literal("pending"), v.literal("sending"), v.literal("sent"), v.literal("paused_quota"), v.literal("failed"), v.literal("cancelled"), v.literal("skipped")),
    attemptCount: v.number(),
    nextAttemptAt: v.number(),
    providerMessageId: v.optional(v.string()),
    lastErrorCode: v.optional(v.string()),
    sentAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_campaign_and_state", ["campaignId", "state"])
    .index("by_campaign_and_dedupeKey", ["campaignId", "dedupeKey"])
    .index("by_school_and_createdAt", ["schoolId", "createdAt"])
    .index("by_state_and_nextAttemptAt", ["state", "nextAttemptAt"])
    .index("by_state_and_sentAt", ["state", "sentAt"]),

  commsProviderUsageDaily: defineTable({
    provider: v.literal("resend"),
    utcDate: v.string(),
    utcMonth: v.string(),
    sentCount: v.number(),
    failedCount: v.number(),
    rateLimitedCount: v.number(),
    quotaPausedCount: v.number(),
    reservedCount: v.optional(v.number()),
    unconfirmedCount: v.optional(v.number()),
    providerPauseUntil: v.optional(v.number()),
    providerPauseCode: v.optional(v.string()),
    lastErrorCode: v.optional(v.string()),
    lastErrorAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_provider_and_utcDate", ["provider", "utcDate"])
    .index("by_provider_and_utcMonth", ["provider", "utcMonth"])
    .index("by_provider_and_lastSuccessAt", ["provider", "lastSuccessAt"])
    .index("by_provider_and_lastErrorAt", ["provider", "lastErrorAt"]),

  classResultExclusions: defineTable(v.union(
    classResultExclusionFields.extend({
      source: v.optional(v.literal("manual")),
      approvedBy: v.id("users"),
      approvedAt: v.number(),
      restoredAt: v.optional(v.number()),
      restoredBy: v.optional(v.id("users")),
      restorationReason: v.optional(v.string()),
    }),
    classResultExclusionFields.extend({
      source: v.literal("archived_before_term"),
      policyVersion: v.literal(1),
      publicationId: v.id("classResultPublications"),
      frozenAt: v.number(),
      archivedAt: v.number(),
      archivedBy: v.id("users"),
      archivedUserId: v.id("users"),
      termStartDate: v.number(),
    }),
    classResultExclusionFields.extend({
      source: v.literal("departed_before_term"),
      policyVersion: v.literal(1),
      publicationId: v.id("classResultPublications"),
      frozenAt: v.number(),
      departureStatus: v.union(v.literal("withdrawn"), v.literal("suspended")),
      departureDay: v.string(),
      departurePeriodId: v.optional(v.id("studentEnrollmentPeriods")),
      departureEventId: v.optional(v.id("studentEnrollmentEvents")),
      termStartDate: v.number(),
    }),
  )).index("by_school_and_session_and_term_and_class", ["schoolId", "sessionId", "termId", "classId"])
    .index("by_school_and_student_and_session_and_term", ["schoolId", "studentId", "sessionId", "termId"])
    .index("by_school", ["schoolId"]),

  classResultPublicationStudents: defineTable({
    schoolId: v.id("schools"),
    publicationId: v.id("classResultPublications"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    releasedAt: v.number(),
    issuedReportCardId: v.id("issuedReportCards"),
    originalIssuedReportCardId: v.optional(v.id("issuedReportCards")),
    amendmentCount: v.optional(v.number()),
    individualRelease: v.optional(v.object({
      exclusionId: v.id("classResultExclusions"),
      releasedBy: v.id("users"),
      reason: v.string(),
      notifyFamily: v.boolean(),
    })),
    releaseWaveId: v.optional(v.id("classResultReleaseWaves")),
  }).index("by_publication_and_student", ["publicationId", "studentId"])
    .index("by_school_and_student_and_session_and_term", ["schoolId", "studentId", "sessionId", "termId"])
    .index("by_school_and_student_and_released_at", ["schoolId", "studentId", "releasedAt"])
    .index("by_school", ["schoolId"]),

  classSessionReportModes: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    mode: v.literal("narrative"),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_classId_and_sessionId", ["classId", "sessionId"])
    .index("by_school", ["schoolId"])
    .index("by_schoolId_and_sessionId", ["schoolId", "sessionId"]),

  narrativeReportDrafts: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    subjectId: v.id("subjects"),
    comment: v.string(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_studentId_and_sessionId_and_termId_and_classId_and_subjectId", ["studentId", "sessionId", "termId", "classId", "subjectId"])
    .index("by_classId_and_sessionId_and_termId_and_subjectId", ["classId", "sessionId", "termId", "subjectId"])
    .index("by_school", ["schoolId"]),

  issuedNarrativeReports: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    issuedAt: v.number(),
    issuedBy: v.id("users"),
    snapshot: v.object({
      schoolName: v.string(),
      reportAuthorityTitle: v.optional(v.string()),
      primaryColor: v.optional(v.string()),
      accentColor: v.optional(v.string()),
      studentName: v.string(),
      admissionNumber: v.string(),
      className: v.string(),
      sessionName: v.string(),
      termName: v.string(),
      subjects: v.array(v.object({ subjectId: v.id("subjects"), name: v.string(), order: v.number(), comment: v.string() })),
    }),
  })
    .index("by_studentId_and_sessionId_and_termId", ["studentId", "sessionId", "termId"])
    .index("by_classId_and_sessionId", ["classId", "sessionId"])
    .index("by_classId_and_sessionId_and_termId", ["classId", "sessionId", "termId"])
    .index("by_school", ["schoolId"]),

  issuedReportCards: defineTable({
    releaseKind: v.optional(releaseKindValidator),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    issuedAt: v.number(),
    issuedBy: v.id("users"),
    scoringPolicyVersion: v.optional(v.number()),
    schoolLogoStorageId: v.optional(v.id("_storage")),
    classTeacherSignatureStorageId: v.optional(v.id("_storage")),
    headTeacherSignatureStorageId: v.optional(v.id("_storage")),
    schoolStampStorageId: v.optional(v.id("_storage")),
    studentPhotoStorageId: v.optional(v.id("_storage")),
    revision: v.optional(v.number()),
    supersedesReportCardId: v.optional(v.id("issuedReportCards")),
    supersededByReportCardId: v.optional(v.id("issuedReportCards")),
    amendmentReason: v.optional(v.string()),
    report: reportCardResultValidator,
  })
    .index("by_student_session_term", ["studentId", "sessionId", "termId"])
    .index("by_student_session_term_class", ["studentId", "sessionId", "termId", "classId"])
    // This index is queried by graded class release; activation follows the #90 backfill.
    .index("by_class_and_session_and_term", ["classId", "sessionId", "termId"])
    // Separate narrative mode-lock backfill. No query uses this index yet.
    .index("by_classId_and_sessionId", { fields: ["classId", "sessionId"], staged: true })
    .index("by_school_logo_storage", ["schoolLogoStorageId"])
    .index("by_class_teacher_signature_storage", { fields: ["classTeacherSignatureStorageId"], staged: true })
    .index("by_head_teacher_signature_storage", ["headTeacherSignatureStorageId"])
    .index("by_school_stamp_storage", ["schoolStampStorageId"])
    .index("by_head_teacher_signature_storage_id_and_school_id", ["headTeacherSignatureStorageId", "schoolId"])
    .index("by_school_stamp_storage_id_and_school_id", ["schoolStampStorageId", "schoolId"])
    .index("by_student_photo_storage", ["studentPhotoStorageId"])
    .index("by_school", ["schoolId"])
    .index("by_school_and_issued_at", ["schoolId", "issuedAt"]),

  gradingBands: defineTable({
    schoolId: v.id("schools"),
    minScore: v.number(),
    maxScore: v.number(),
    gradeLetter: v.string(),
    remark: v.string(),
    gradePoints: v.optional(v.number()),
    colorHex: v.optional(v.string()),
    color: v.optional(v.string()),
    luminanceContrast: v.optional(v.number()),
    isActive: v.boolean(),
    version: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_active", ["schoolId", "isActive"])
    .index("by_school_version", ["schoolId", "version"]),

  enrollmentRequests: defineTable({
    schoolId: v.id("schools"),
    key: v.string(),
    userId: v.id("users"),
    studentId: v.id("students"),
    intentFingerprint: v.optional(v.string()),
  }).index("by_school_key", ["schoolId", "key"])
    .index("by_school", ["schoolId"]),

  admissionNumberClaims: defineTable({ schoolId: v.id("schools"), number: v.string(), createdAt: v.number() })
    .index("by_school_number", ["schoolId", "number"]),

  admissionNumberSequences: defineTable({
    schoolId: v.id("schools"),
    key: v.string(),
    name: v.string(),
    level: v.optional(v.string()),
    currentSequence: v.number(),
    resetFrequency: v.union(v.literal("continuous"), v.literal("session"), v.literal("calendar")),
    resetPeriod: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("paused"), v.literal("archived")),
    configVersion: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_key", ["schoolId", "key"])
    .index("by_school_and_level", ["schoolId", "level"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school", ["schoolId"]),

  admissionNumberPolicies: defineTable({
    schoolId: v.id("schools"),
    version: v.optional(v.number()),
    resetPeriod: v.optional(v.string()),
    counterStatus: v.optional(v.union(v.literal("active"), v.literal("paused"))),
    counterVersion: v.optional(v.number()),
    defaultSequenceKey: v.optional(v.string()),
    pattern: v.string(),
    schoolCode: v.string(),
    campusCode: v.string(),
    currentSequence: v.number(),
    resetFrequency: v.optional(
      v.union(
        v.literal("continuous"),
        v.literal("session"),
        v.literal("calendar")
      )
    ),
    lastResetYear: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.union(v.id("users"), v.id("persons"))),
  }).index("by_school", ["schoolId"]),

  assessmentRecords: defineTable({
    examScoreEntered: v.optional(v.boolean()),
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
    studentId: v.id("students"),
    ca1: v.number(),
    ca2: v.number(),
    ca3: v.number(),
    examRawScore: v.number(),
    examScaledScore: v.number(),
    total: v.number(),
    gradeLetter: v.string(),
    remark: v.string(),
    examInputModeSnapshot: v.string(),
    examRawMaxSnapshot: v.number(),
    sessionScoringPolicyVersion: v.optional(v.number()),
    assessmentPolicySnapshot: v.optional(assessmentPolicySnapshotValidator),
    gradingPolicySnapshot: v.optional(gradingPolicySnapshotValidator),
    status: v.literal("draft"),
    enteredBy: v.id("users"),
    updatedBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_sheet", [
      "schoolId",
      "sessionId",
      "termId",
      "classId",
      "subjectId",
    ])
    .index("by_student_sheet", [
      "schoolId",
      "sessionId",
      "termId",
      "classId",
      "subjectId",
      "studentId",
    ])
    .index("by_student_and_term", [
      "schoolId",
      "studentId",
      "sessionId",
      "termId",
    ])
    .index("by_student_and_session", [
      "schoolId",
      "studentId",
      "sessionId",
    ]),

  historicalTermTotals: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
    studentId: v.id("students"),
    total: v.number(),
    source: v.union(
      v.literal("manual_backfill"),
      v.literal("migration_snapshot")
    ),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_class_session_term", ["classId", "sessionId", "termId"])
    .index("by_lookup", [
      "schoolId",
      "sessionId",
      "termId",
      "classId",
      "subjectId",
      "studentId",
    ])
    .index("by_student_and_session", ["schoolId", "studentId", "sessionId"]),

  reportCardManualAdjustments: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    subjectId: v.id("subjects"),
    includedTerms: v.array(
      v.union(v.literal("first"), v.literal("second"), v.literal("current"))
    ),
    finalTotalOverride: v.optional(v.number()),
    reason: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student_and_report_term", [
      "schoolId",
      "studentId",
      "sessionId",
      "termId",
    ])
    .index("by_lookup", [
      "schoolId",
      "studentId",
      "sessionId",
      "termId",
      "classId",
      "subjectId",
    ]),

  reportCardManualAdjustmentEvents: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    subjectId: v.id("subjects"),
    action: v.union(v.literal("apply"), v.literal("reset")),
    includedTerms: v.array(
      v.union(v.literal("first"), v.literal("second"), v.literal("current"))
    ),
    finalTotalOverride: v.optional(v.number()),
    reason: v.string(),
    createdAt: v.number(),
    actorId: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student_and_report_term", [
      "schoolId",
      "studentId",
      "sessionId",
      "termId",
    ]),

  reportCardComments: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classTeacherComment: v.optional(v.string()),
    headTeacherComment: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student_session_term", ["studentId", "sessionId", "termId"])
    .index("by_school_and_term", ["schoolId", "termId"]),

  reportCardExtraScaleTemplates: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    description: v.optional(v.string()),
    options: v.array(
      v.object({
        id: v.string(),
        label: v.string(),
        shortLabel: v.optional(v.string()),
        order: v.number(),
      })
    ),
    createdAt: v.number(),
    createdBy: v.id("users"),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }).index("by_school", ["schoolId"]),

  reportCardExtraBundles: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    description: v.optional(v.string()),
    sections: v.array(
      v.object({
        id: v.string(),
        label: v.string(),
        order: v.number(),
        fields: v.array(
          v.object({
            id: v.string(),
            label: v.string(),
            type: v.union(
              v.literal("text"),
              v.literal("number"),
              v.literal("boolean"),
              v.literal("scale")
            ),
            scaleTemplateId: v.optional(v.id("reportCardExtraScaleTemplates")),
            printable: v.boolean(),
            source: v.optional(
              v.union(
                v.literal("teacher_manual"),
                v.literal("admin_manual"),
                v.literal("system_term"),
                v.literal("system_attendance")
              )
            ),
            systemKey: v.optional(
              v.union(
                v.literal("next_term_begins"),
                v.literal("attendance_code"),
                v.literal("times_school_opened"),
                v.literal("times_present"),
                v.literal("times_absent")
              )
            ),
            order: v.number(),
          })
        ),
      })
    ),
    createdAt: v.number(),
    createdBy: v.id("users"),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }).index("by_school", ["schoolId"]),

  reportCardExtraClassAssignments: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    bundleId: v.id("reportCardExtraBundles"),
    order: v.number(),
    createdAt: v.number(),
    assignedBy: v.id("users"),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_class", ["classId"])
    .index("by_bundle", ["bundleId"])
    .index("by_class_and_bundle", ["classId", "bundleId"]),

  reportCardExtraStudentValues: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    bundleId: v.id("reportCardExtraBundles"),
    values: v.array(
      v.object({
        fieldId: v.string(),
        textValue: v.optional(v.string()),
        numberValue: v.optional(v.number()),
        booleanValue: v.optional(v.boolean()),
        scaleOptionId: v.optional(v.string()),
      })
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student_session_term", ["studentId", "sessionId", "termId"])
    .index("by_class_session_term", ["classId", "sessionId", "termId"]),

  reportCardAttendanceClassValues: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    timesSchoolOpened: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_class_session_term", ["classId", "sessionId", "termId"])
    .index("by_school_and_term", ["schoolId", "termId"]),

  reportCardAttendanceStudentValues: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    timesPresent: v.optional(v.number()),
    attendanceCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_student_session_term", ["studentId", "sessionId", "termId"])
    .index("by_class_session_term", ["classId", "sessionId", "termId"]),

  reportCardTermSettingGroups: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    name: v.string(),
    classIds: v.array(v.id("classes")),
    nextTermBegins: v.optional(v.number()),
    timesSchoolOpened: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_term", ["termId"])
    .index("by_session", ["sessionId"])
    .index("by_school_and_term", ["schoolId", "termId"]),

  schoolBillingSettings: defineTable({
    schoolId: v.id("schools"),
    billingEmailsEnabled: v.optional(v.boolean()),
    billingEmailsRevision: v.optional(v.number()),
    invoicePrefix: v.string(),
    defaultCurrency: v.string(),
    // An email-only settings save must not override fee-plan due dates.
    defaultDueDays: v.optional(v.number()),
    preferredProvider: v.union(
      v.literal("paystack"),
      v.literal("flutterwave"),
      v.literal("stripe"),
      v.literal("manual")
    ),
    paymentProviderMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    allowManualPayments: v.boolean(),
    allowOnlinePayments: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.union(v.id("users"), v.null()),
  }).index("by_school", ["schoolId"]),
  feePlans: defineTable({
    allowPartialPayments: v.optional(v.boolean()),
    firstPaymentMinMinor: v.optional(v.number()),
    schoolId: v.id("schools"),
    bankAccountId: v.optional(v.id("schoolBankAccounts")),
    name: v.string(),
    description: v.optional(v.string()),
    currency: v.string(),
    billingMode: v.optional(
      v.union(v.literal("class_default"), v.literal("manual_extra"))
    ),
    targetClassIds: v.optional(v.array(v.id("classes"))),
    lineItems: v.array(
      v.object({
        id: v.string(),
        label: v.string(),
        amount: v.number(),
        category: v.union(
          v.literal("tuition"),
          v.literal("boarding"),
          v.literal("transport"),
          v.literal("exam"),
          v.literal("activity"),
          v.literal("other")
        ),
        order: v.number(),
        isOptional: v.optional(v.boolean()),
        isSelected: v.optional(v.boolean()),
      })
    ),
    installmentPolicy: v.object({
      enabled: v.boolean(),
      installmentCount: v.number(),
      intervalDays: v.number(),
      firstDueDays: v.number(),
    }),
    isActive: v.boolean(),
    lifecycleVersion: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_active", ["schoolId", "isActive"])
    .index("by_school_and_bankAccountId", ["schoolId", "bankAccountId"]),

  feePlanApplications: defineTable({
    schoolId: v.id("schools"),
    feePlanId: v.id("feePlans"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    studentCount: v.number(),
    createdInvoiceCount: v.number(),
    skippedInvoiceCount: v.number(),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_fee_plan", ["feePlanId"])
    .index("by_class_session_term", ["classId", "sessionId", "termId"])
    .index("by_school_and_created_at", ["schoolId", "createdAt"]),

  feePlanLifecycleRuns: defineTable({
    schoolId: v.id("schools"),
    feePlanId: v.id("feePlans"),
    actorUserId: v.id("users"),
    operation: v.union(v.literal("delete_unused"), v.literal("revoke_invoices")),
    cursor: v.union(v.string(), v.null()),
    lifecycleVersion: v.number(),
    expectedName: v.optional(v.string()),
    reason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"]),

  studentInvoices: defineTable({
    allowPartialPayments: v.optional(v.boolean()),
    firstPaymentMinMinor: v.optional(v.number()),
    schoolId: v.id("schools"),
    manualOutstandingFee: v.optional(manualOutstandingFee),
    feePlanId: v.optional(v.id("feePlans")),
    origin: v.optional(v.union(v.literal("fee_plan"), v.literal("adhoc"))),
    ledgerVersion: v.optional(v.number()),
    collectionFundingMinor: v.optional(collectionFunding),
    feePlanApplicationId: v.optional(v.id("feePlanApplications")),
    studentId: v.id("students"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    invoiceNumber: v.string(),
    feePlanNameSnapshot: v.string(),
    currency: v.string(),
    lineItems: v.array(
      v.object({
        id: v.string(),
        label: v.string(),
        amount: v.number(),
        category: v.union(
          v.literal("tuition"),
          v.literal("boarding"),
          v.literal("transport"),
          v.literal("exam"),
          v.literal("activity"),
          v.literal("other")
        ),
        order: v.number(),
        isOptional: v.optional(v.boolean()),
        isSelected: v.optional(v.boolean()),
      })
    ),
    installmentSchedule: v.array(
      v.object({
        id: v.string(),
        label: v.string(),
        dueAt: v.number(),
        amount: v.number(),
        isPaid: v.boolean(),
      })
    ),
    subtotal: v.number(),
    waiverAmount: v.number(),
    discountAmount: v.number(),
    totalAmount: v.number(),
    amountPaid: v.number(),
    balanceDue: v.number(),
    status: v.union(
      v.literal("draft"),
      v.literal("issued"),
      v.literal("partially_paid"),
      v.literal("paid"),
      v.literal("overdue"),
      v.literal("waived"),
      v.literal("cancelled")
    ),
    dueDate: v.number(),
    issuedAt: v.number(),
    issuedBy: v.id("users"),
    notes: v.optional(v.string()),
    lastPaymentId: v.optional(v.id("billingPayments")),
    lastPaymentAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.id("users")),
    revocationReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    paymentInstructionsSnapshot: v.optional(paymentInstructionsValidator),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_class", ["schoolId", "classId"])
    .index("by_school_and_session_term", ["schoolId", "sessionId", "termId"])
    .index("by_student", ["studentId"])
    .index("by_status", ["status"])
    .index("by_school_and_number", ["schoolId", "invoiceNumber"])
    .index("by_school_and_issued_at", ["schoolId", "issuedAt"]),

  schoolBankAccounts: defineTable({
    schoolId: v.id("schools"),
    ...bankMetadata,
    bankName: v.string(),
    bankCode: v.optional(v.string()),
    accountNumber: v.string(),
    accountName: v.string(),
    sortCode: v.optional(v.string()),
    currency: v.string(),
    isDefault: v.boolean(),
    status: v.union(v.literal("active"), v.literal("archived"), v.literal("suspended")),
    transferNote: v.optional(v.string()),
    paystackTestSubaccountCode: v.optional(v.string()),
    paystackLiveSubaccountCode: v.optional(v.string()),
    verifiedAccountName: v.optional(v.string()),
    verifiedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.union(v.id("users"), v.id("persons"))),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_default", ["schoolId", "isDefault"]),

  billingPaymentAttempts: defineTable({
    checkoutOrigin: v.optional(v.literal("family_portal")),
    checkoutPeriod: portalCheckoutPeriod,
    schoolId: v.id("schools"),
    oldestFirstReview: v.optional(oldestFirstReview),
    invoiceId: v.id("studentInvoices"),
    provider: v.union(
      v.literal("paystack"),
      v.literal("flutterwave"),
      v.literal("stripe"),
      v.literal("manual")
    ),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"))),
    subaccountCode: v.optional(v.string()),
    schoolAmountKobo: v.optional(v.number()),
    meloSaasFeeKobo: v.optional(v.number()),
    meloConvenienceFeeKobo: v.optional(v.number()),
    estimatedPaystackFeeKobo: v.optional(v.number()),
    grossAmountKobo: v.optional(v.number()),
    isPartialPayment: v.optional(v.boolean()),
    billingPeriodKey: v.optional(v.string()),
    reference: v.string(),    gatewayReference: v.union(v.string(), v.null()),
    authorizationUrl: v.union(v.string(), v.null()),
    accessCode: v.union(v.string(), v.null()),
    amount: v.number(),
    currency: v.string(),
    status: v.union(
      v.literal("link_generated"),
      v.literal("awaiting_payer_return"),
      v.literal("verified"),
      v.literal("webhook_reconciled"),
      v.literal("manual_attention_needed")
    ),
    reconciliationSource: v.union(
      v.literal("return_page"),
      v.literal("webhook"),
      v.literal("admin_poll"),
      v.null()
    ),
    checkoutPayload: v.any(),
    callbackUrl: v.union(v.string(), v.null()),
    paymentId: v.union(v.id("billingPayments"), v.null()),
    gatewayEventId: v.union(v.id("paymentGatewayEvents"), v.null()),
    lastCheckedAt: v.union(v.number(), v.null()),
    resolvedAt: v.union(v.number(), v.null()),
    resolutionMessage: v.union(v.string(), v.null()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_invoice", ["schoolId", "invoiceId"])
    .index("by_reference", ["reference"])
    .index("by_school_and_reference", ["schoolId", "reference"])
    .index("by_school_and_status", ["schoolId", "status"]),

  billingPayments: defineTable({
    schoolId: v.id("schools"),
    allocationSplit: v.optional(receiptAllocationSplit),
    invoiceId: v.id("studentInvoices"),
    fundingSource: v.optional(fundingSource),
    reference: v.string(),
    gatewayReference: v.optional(v.string()),
    provider: v.optional(
      v.union(
        v.literal("paystack"),
        v.literal("flutterwave"),
        v.literal("stripe"),
        v.literal("manual")
      )
    ),
    paymentMethod: v.union(
      v.literal("cash"),
      v.literal("bank_transfer"),
      v.literal("cheque"),
      v.literal("mobile_money"),
      v.literal("card"),
      v.literal("online")
    ),
    amountReceived: v.number(),
    amountApplied: v.number(),
    unappliedAmount: v.number(),
    routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"))),
    grossAmountKobo: v.optional(v.number()),
    portalServiceFeeKobo: v.optional(v.number()),
    meloSaasFeeKobo: v.optional(v.number()),
    meloConvenienceFeeKobo: v.optional(v.number()),
    paystackFeeKobo: v.optional(v.number()),
    applicationStatus: v.union(
      v.literal("applied"),
      v.literal("partial"),
      v.literal("unapplied")
    ),
    status: v.union(
      v.literal("pending"),
      v.literal("successful"),
      v.literal("failed"),
      v.literal("reconciled"),
      v.literal("reversed")
    ),
    payerName: v.optional(v.string()),
    payerEmail: v.optional(v.string()),
    receivedAt: v.number(),
    recordedBy: v.union(v.id("users"), v.null()),
    reconciliationStatus: v.union(
      v.literal("unreconciled"),
      v.literal("reconciled"),
      v.literal("flagged")
    ),
    reconciledBy: v.union(v.id("users"), v.null()),
    reconciledAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_received_at", ["schoolId", "receivedAt"])
    .index("by_invoice", ["invoiceId"])
    .index("by_reference", ["reference"])
    .index("by_gateway_reference", ["gatewayReference"])
    .index("by_status", ["status"]),

  paymentAllocations: defineTable({
    schoolId: v.id("schools"),
    invoiceId: v.id("studentInvoices"),
    paymentId: v.id("billingPayments"),
    amountApplied: v.number(),
    createdAt: v.number(),
    createdBy: v.union(v.id("users"), v.null()),
  })
    .index("by_school", ["schoolId"])
    .index("by_invoice", ["invoiceId"])
    .index("by_payment", ["paymentId"]),

  paymentGatewayEvents: defineTable({
    schoolId: v.id("schools"),
    provider: v.union(
      v.literal("paystack"),
      v.literal("flutterwave"),
      v.literal("stripe"),
      v.literal("manual")
    ),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    eventId: v.string(),    eventType: v.string(),
    reference: v.string(),
    invoiceNumber: v.optional(v.string()),
    invoiceId: v.optional(v.id("studentInvoices")),
    paymentId: v.optional(v.id("billingPayments")),
    signatureValid: v.boolean(),
    verificationStatus: v.union(
      v.literal("verified"),
      v.literal("rejected"),
      v.literal("ignored")
    ),
    rawBody: v.string(),
    payload: v.any(),
    processedAt: v.optional(v.number()),
    verificationMessage: v.optional(v.string()),
    receivedAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_provider", ["provider"])
    .index("by_reference", ["reference"])
    .index("by_event", ["eventId"])
    .index("by_school_and_event", ["schoolId", "eventId"]),

  schoolPaymentProviders: defineTable({
    schoolId: v.id("schools"),
    provider: v.literal("paystack"),
    mode: v.union(v.literal("test"), v.literal("live")),
    isEnabled: v.boolean(),
    status: v.union(
      v.literal("not_configured"),
      v.literal("invalid"),
      v.literal("ready"),
      v.literal("disabled"),
      v.literal("rotation_pending")
    ),
    publicKey: v.union(v.string(), v.null()),
    publicKeyMasked: v.union(v.string(), v.null()),
    publicKeyFingerprint: v.union(v.string(), v.null()),
    activeSecretMasked: v.union(v.string(), v.null()),
    pendingSecretMasked: v.union(v.string(), v.null()),
    activeSecretId: v.union(v.id("schoolPaymentProviderSecrets"), v.null()),
    pendingSecretId: v.union(v.id("schoolPaymentProviderSecrets"), v.null()),
    activeSecretFingerprint: v.union(v.string(), v.null()),
    pendingSecretFingerprint: v.union(v.string(), v.null()),
    lastValidatedAt: v.union(v.number(), v.null()),
    lastValidationMessage: v.union(v.string(), v.null()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.union(v.id("users"), v.null()),
    updatedBy: v.union(v.id("users"), v.null()),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_provider", ["schoolId", "provider"])
    .index("by_school_and_provider_and_mode", ["schoolId", "provider", "mode"])
    .index("by_school_and_status", ["schoolId", "status"]),

  schoolPaymentProviderSecrets: defineTable({
    schoolId: v.id("schools"),
    provider: v.literal("paystack"),
    mode: v.union(v.literal("test"), v.literal("live")),
    encryptedSecret: v.string(),
    secretFingerprint: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.union(v.id("users"), v.null()),
    updatedBy: v.union(v.id("users"), v.null()),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_provider", ["schoolId", "provider"])
    .index("by_school_and_provider_and_mode", ["schoolId", "provider", "mode"]),

  // Lesson Knowledge Hub foundation
  knowledgeTopics: defineTable({
    schoolId: v.id("schools"),
    subjectId: v.id("subjects"),
    level: v.string(),
    termId: v.id("academicTerms"),
    title: v.string(),
    normalizedTitle: v.optional(v.string()),
    slug: v.string(),
    summary: v.optional(v.string()),
    searchText: v.string(),
    status: knowledgeTopicStatusValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_subject_and_level_and_term", [
      "schoolId",
      "subjectId",
      "level",
      "termId",
    ])
    .index("by_school_and_subject_and_level_and_term_and_status", [
      "schoolId",
      "subjectId",
      "level",
      "termId",
      "status",
    ])
    .index("by_scope_normalized_title_and_status", [
      "schoolId",
      "subjectId",
      "level",
      "termId",
      "normalizedTitle",
      "status",
    ])
    .index("by_school_and_subject_and_level", ["schoolId", "subjectId", "level"])
    .index("by_school_and_subject_and_status", ["schoolId", "subjectId", "status"])
    .index("by_school_and_slug", ["schoolId", "slug"])
    .index("by_school_and_status", ["schoolId", "status"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: ["schoolId", "subjectId", "termId", "status"],
    }),

  knowledgeMaterialUploadIntents: defineTable({
    schoolId: v.id("schools"),
    ownerUserId: v.id("users"),
    uploadToken: v.string(),
    quotaReservationKey: v.string(),
    fileName: v.string(),
    contentType: v.string(),
    expectedSize: v.number(),
    expectedSha256: v.optional(v.string()),
    title: v.string(),
    description: v.optional(v.string()),
    subjectId: v.optional(v.id("subjects")),
    level: v.string(),
    topicLabel: v.string(),
    topicId: v.optional(v.id("knowledgeTopics")),
    sourceType: v.union(v.literal("file_upload"), v.literal("imported_curriculum")),
    uploadIntent: v.optional(
      v.union(
        v.literal("private_draft"),
        v.literal("request_review"),
        v.literal("staff_shared"),
      ),
    ),
    defaultsMode: v.optional(
      v.union(v.literal("actor_default"), v.literal("private_first")),
    ),
    selectedPageRanges: v.optional(v.string()),
    maxPagesPerOperation: v.optional(v.number()),
    activeAttemptId: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("uploading"),
      v.literal("stored"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("expired"),
    ),
    storageId: v.optional(v.id("_storage")),
    materialId: v.optional(v.id("knowledgeMaterials")),
    failureReason: v.optional(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_storage", ["storageId"])
    .index("by_school", ["schoolId"])
    .index("by_school_and_upload_token", ["schoolId", "uploadToken"])
    .index("by_school_and_owner", ["schoolId", "ownerUserId"])
    .index("by_status_and_expiry", ["status", "expiresAt"]),

  knowledgeMaterialFileFingerprints: defineTable({
    schoolId: v.id("schools"),
    sha256: v.string(),
    uploadIntentId: v.optional(v.id("knowledgeMaterialUploadIntents")),
    materialId: v.optional(v.id("knowledgeMaterials")),
    status: v.union(
      v.literal("reserved"),
      v.literal("completed"),
      v.literal("backfill_complete"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_sha256", ["schoolId", "sha256"])
    .index("by_upload_intent", ["uploadIntentId"])
    .index("by_material", ["materialId"]),

  knowledgeMaterials: defineTable({
    schoolId: v.id("schools"),
    ownerUserId: v.id("users"),
    ownerRole: knowledgeOwnerRoleValidator,
    sourceType: knowledgeSourceTypeValidator,
    visibility: knowledgeVisibilityValidator,
    reviewStatus: knowledgeReviewStatusValidator,
    title: v.string(),
    description: v.optional(v.string()),
    subjectId: v.optional(v.id("subjects")),
    level: v.string(),
    topicLabel: v.string(),
    topicId: v.optional(v.id("knowledgeTopics")),
    storageId: v.optional(v.id("_storage")),
    externalUrl: v.optional(v.string()),
    searchStatus: knowledgeSearchStatusValidator,
    searchText: v.string(),
    processingStatus: knowledgeMaterialProcessingStatusValidator,
    ingestionErrorMessage: v.union(v.string(), v.null()),
    ingestionAttemptCount: v.number(),
    labelSuggestions: v.array(v.string()),
    chunkCount: v.number(),
    indexedAt: v.union(v.number(), v.null()),
    selectedPageRanges: v.optional(v.string()),
    selectedPageNumbers: v.optional(v.array(v.number())),
    maxPagesPerOperation: v.optional(v.number()),
    fingerprintVersion: v.optional(v.literal(1)),
    pdfPageCount: v.optional(v.number()),
    sourceFileMode: v.optional(v.union(v.literal("original"), v.literal("selected_pages"))),
    sourcePdfPageCount: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_fingerprint_version", ["schoolId", "fingerprintVersion"])
    .index("by_storage", ["storageId"])
    .index("by_school_and_owner_user", ["schoolId", "ownerUserId"])
    .index("by_school_and_owner_role", ["schoolId", "ownerRole"])
    .index("by_school_and_visibility", ["schoolId", "visibility"])
    .index("by_school_and_review_status", ["schoolId", "reviewStatus"])
    .index("by_school_and_visibility_and_review_status", [
      "schoolId",
      "visibility",
      "reviewStatus",
    ])
    .index("by_school_and_subject_and_level", ["schoolId", "subjectId", "level"])
    .index("by_school_and_topic", ["schoolId", "topicId"])
    .index("by_school_and_topic_and_visibility_and_review_status", ["schoolId", "topicId", "visibility", "reviewStatus"])
    .index("by_school_and_source_type", ["schoolId", "sourceType"])
    .index("by_school_curriculum_ready_approved_indexed", ["schoolId", "sourceType", "processingStatus", "reviewStatus", "searchStatus"])
    .index("by_school_and_search_status", ["schoolId", "searchStatus"])
    .index("by_school_and_processing_status", ["schoolId", "processingStatus"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: [
        "schoolId",
        "visibility",
        "reviewStatus",
        "topicId",
        "sourceType",
        "searchStatus",
        "processingStatus",
        "ownerRole",
        "ownerUserId",
        "subjectId",
        "level",
      ],
    }),

  knowledgeMaterialClassBindings: defineTable({
    schoolId: v.id("schools"),
    materialId: v.id("knowledgeMaterials"),
    classId: v.id("classes"),
    bindingPurpose: knowledgeBindingPurposeValidator,
    bindingStatus: knowledgeBindingStatusValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_class", ["schoolId", "classId"])
    .index("by_school_and_material", ["schoolId", "materialId"])
    .index("by_school_and_class_and_material", ["schoolId", "classId", "materialId"])
    .index("by_school_and_material_and_class", ["schoolId", "materialId", "classId"])
    .index("by_school_and_class_and_binding_status", [
      "schoolId",
      "classId",
      "bindingStatus",
    ])
    .index("by_school_and_material_and_binding_status", [
      "schoolId",
      "materialId",
      "bindingStatus",
    ])
    .index("by_school_and_binding_purpose", ["schoolId", "bindingPurpose"]),

  knowledgeOcrJobs: defineTable({
    schoolId: v.id("schools"),
    materialId: v.id("knowledgeMaterials"),
    storageId: v.id("_storage"),
    requestedByUserId: v.id("users"),
    provider: v.union(v.literal("openrouter_mistral_ocr"), v.literal("mistral")),
    status: v.union(
      v.literal("queued"),
      v.literal("processing"),
      v.literal("succeeded"),
      v.literal("failed"),
      v.literal("cancelled")
    ),
    attempt: v.number(),
    maxAttempts: v.number(),
    selectedPageRanges: v.optional(v.string()),
    selectedPageNumbers: v.optional(v.array(v.number())),
    providerJobId: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_storage", { fields: ["storageId"], staged: true })
    .index("by_school_and_material", ["schoolId", "materialId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_material_and_status", ["materialId", "status"]),

  knowledgeMaterialChunks: defineTable({
    schoolId: v.id("schools"),
    materialId: v.id("knowledgeMaterials"),
    topicId: v.optional(v.id("knowledgeTopics")),
    chunkIndex: v.number(),
    chunkText: v.string(),
    searchText: v.string(),
    visibility: knowledgeVisibilityValidator,
    reviewStatus: knowledgeReviewStatusValidator,
    searchStatus: knowledgeSearchStatusValidator,
    tokenEstimate: v.optional(v.number()),
    pageStart: v.optional(v.number()),
    pageEnd: v.optional(v.number()),
    pageNumbers: v.optional(v.array(v.number())),
    chunkHash: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_material", ["schoolId", "materialId"])
    .index("by_school_and_topic", ["schoolId", "topicId"])
    .index("by_school_and_material_and_chunk_index", [
      "schoolId",
      "materialId",
      "chunkIndex",
    ])
    .index("by_school_and_visibility_and_review_status", [
      "schoolId",
      "visibility",
      "reviewStatus",
    ])
    .index("by_school_and_material_and_visibility_and_review_status", [
      "schoolId",
      "materialId",
      "visibility",
      "reviewStatus",
    ])
    .index("by_school_and_search_status", ["schoolId", "searchStatus"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: [
        "schoolId",
        "visibility",
        "reviewStatus",
        "topicId",
        "materialId",
        "searchStatus",
      ],
    }),

  curriculumImports: defineTable({
    schoolId: v.id("schools"), materialId: v.id("knowledgeMaterials"), subjectId: v.id("subjects"),
    level: v.string(), termId: v.id("academicTerms"), status: curriculumImportStatusValidator,
    requestedBy: v.id("users"), reviewedBy: v.optional(v.id("users")),
    provider: v.optional(v.string()), modelId: v.optional(v.string()), promptVersion: v.string(), schemaVersion: v.string(),
    aiRunLogId: v.optional(v.id("aiRunLogs")), errorCode: v.optional(v.string()), errorMessage: v.optional(v.string()),
    proposedUnitCount: v.number(), approvedUnitCount: v.number(), rejectedUnitCount: v.number(), duplicateWarningCount: v.number(),
    createdAt: v.number(), updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_material", ["schoolId", "materialId"])
    .index("by_school_and_updated_at", ["schoolId", "updatedAt"])
    .index("by_school_and_subject_and_term_and_level", ["schoolId", "subjectId", "termId", "level"]),

  curriculumUnits: defineTable({
    schoolId: v.id("schools"), importId: v.id("curriculumImports"), materialId: v.id("knowledgeMaterials"),
    weekNumber: v.optional(v.number()), title: v.string(), subtopics: v.array(v.string()), learningObjectives: v.array(v.string()),
    suggestedDuration: v.optional(v.string()), sourcePages: v.array(v.number()), sourceChunkHash: v.string(), supportingExcerpt: v.string(),
    confidence: v.number(), reviewStatus: curriculumUnitReviewStatusValidator,
    validationWarnings: v.array(v.string()), duplicateWarnings: v.array(v.string()),
    editedBy: v.optional(v.id("users")), reviewedBy: v.optional(v.id("users")), reviewedAt: v.optional(v.number()),
    knowledgeTopicId: v.optional(v.id("knowledgeTopics")), createdAt: v.number(), updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_import_and_review_status", ["importId", "reviewStatus"])
    .index("by_school_and_topic_identity", ["schoolId", "title"])
    .index("by_school_and_knowledge_topic", ["schoolId", "knowledgeTopicId"])
    .index("by_school_and_knowledge_topic_and_review_status", ["schoolId", "knowledgeTopicId", "reviewStatus"]),

  instructionTemplates: defineTable({
    schoolId: v.id("schools"),
    templateKey: v.string(),
    outputType: knowledgeOutputTypeValidator,
    title: v.string(),
    description: v.optional(v.string()),
    templateScope: knowledgeTemplateScopeValidator,
    subjectId: v.optional(v.id("subjects")),
    level: v.optional(v.string()),
    isSchoolDefault: v.boolean(),
    requiredSectionIds: v.array(v.string()),
    sectionDefinitions: v.array(
      v.object({
        id: v.string(),
        label: v.string(),
        order: v.number(),
        required: v.boolean(),
        minimumWordCount: v.optional(v.number()),
        guidance: v.optional(v.string()),
        formatHint: v.optional(v.union(v.literal("paragraph"), v.literal("bullets"), v.literal("numbered"), v.literal("steps"), v.literal("mixed"))),
      })
    ),
    sourcePresetId: v.optional(v.string()),
    sourcePresetVersion: v.optional(v.number()),
    objectiveMinimums: v.object({
      minimumObjectives: v.number(),
      minimumSourceMaterials: v.number(),
      minimumSections: v.number(),
    }),
    searchText: v.string(),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_output_type", ["schoolId", "outputType"])
    .index("by_school_and_output_type_and_subject", [
      "schoolId",
      "outputType",
      "subjectId",
    ])
    .index("by_school_and_output_type_and_level", [
      "schoolId",
      "outputType",
      "level",
    ])
    .index("by_school_and_output_type_and_subject_and_level", [
      "schoolId",
      "outputType",
      "subjectId",
      "level",
    ])
    .index("by_school_and_template_key", ["schoolId", "templateKey"])
    .index("by_school_and_template_scope", ["schoolId", "templateScope"])
    .index("by_school_and_is_school_default", ["schoolId", "isSchoolDefault"])
    .index("by_school_and_output_type_and_is_school_default", [
      "schoolId",
      "outputType",
      "isSchoolDefault",
    ])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: [
        "schoolId",
        "outputType",
        "templateScope",
        "subjectId",
        "level",
        "isSchoolDefault",
      ],
    }),

  instructionArtifacts: defineTable({
    schoolId: v.id("schools"),
    ownerUserId: v.id("users"),
    ownerRole: knowledgeOwnerRoleValidator,
    outputType: knowledgeOutputTypeValidator,
    artifactStatus: knowledgeArtifactStatusValidator,
    visibility: knowledgeVisibilityValidator,
    reviewStatus: knowledgeReviewStatusValidator,
    templateId: v.optional(v.id("instructionTemplates")),
    templateResolutionPath: v.optional(v.string()),
    subjectId: v.id("subjects"),
    level: v.string(),
    topicId: v.optional(v.id("knowledgeTopics")),
    currentRevisionId: v.optional(v.id("instructionArtifactRevisions")),
    currentDocumentId: v.optional(v.id("instructionArtifactDocuments")),
    searchStatus: knowledgeSearchStatusValidator,
    searchText: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_owner_user", ["schoolId", "ownerUserId"])
    .index("by_school_and_owner_role", ["schoolId", "ownerRole"])
    .index("by_school_and_output_type", ["schoolId", "outputType"])
    .index("by_school_and_output_type_and_review_status", [
      "schoolId",
      "outputType",
      "reviewStatus",
    ])
    .index("by_school_and_visibility_and_review_status", [
      "schoolId",
      "visibility",
      "reviewStatus",
    ])
    .index("by_school_and_topic", ["schoolId", "topicId"])
    .index("by_school_and_topic_and_artifact_status_and_output_type", ["schoolId", "topicId", "artifactStatus", "outputType"])
    .index("by_school_and_subject_and_level", ["schoolId", "subjectId", "level"])
    .index("by_school_and_template", ["schoolId", "templateId"])
    .index("by_school_and_artifact_status", ["schoolId", "artifactStatus"])
    .index("by_school_and_search_status", ["schoolId", "searchStatus"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: [
        "schoolId",
        "visibility",
        "reviewStatus",
        "topicId",
        "outputType",
        "templateId",
        "searchStatus",
      ],
    }),

  instructionArtifactDocuments: defineTable({
    schoolId: v.id("schools"),
    artifactId: v.id("instructionArtifacts"),
    documentFormat: v.union(v.literal("markdown"), v.literal("editor_json")),
    documentState: v.string(),
    plainText: v.string(),
    searchText: v.string(),
    visibility: knowledgeVisibilityValidator,
    reviewStatus: knowledgeReviewStatusValidator,
    outputType: knowledgeOutputTypeValidator,
    topicId: v.optional(v.id("knowledgeTopics")),
    searchStatus: knowledgeSearchStatusValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_artifact", ["schoolId", "artifactId"])
    .index("by_school_and_visibility_and_review_status", [
      "schoolId",
      "visibility",
      "reviewStatus",
    ])
    .index("by_school_and_topic", ["schoolId", "topicId"])
    .index("by_school_and_output_type", ["schoolId", "outputType"])
    .index("by_school_and_search_status", ["schoolId", "searchStatus"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: [
        "schoolId",
        "visibility",
        "reviewStatus",
        "topicId",
        "outputType",
        "searchStatus",
      ],
    }),

  instructionArtifactRevisions: defineTable({
    schoolId: v.id("schools"),
    artifactId: v.id("instructionArtifacts"),
    revisionNumber: v.number(),
    revisionKind: knowledgeRevisionKindValidator,
    documentFormat: v.union(v.literal("markdown"), v.literal("editor_json")),
    documentState: v.string(),
    plainText: v.string(),
    searchText: v.string(),
    visibility: knowledgeVisibilityValidator,
    reviewStatus: knowledgeReviewStatusValidator,
    outputType: knowledgeOutputTypeValidator,
    templateId: v.optional(v.id("instructionTemplates")),
    templateResolutionPath: v.optional(v.string()),
    sourceSelectionSnapshot: v.string(),
    sourceCount: v.number(),
    createdAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_artifact", ["schoolId", "artifactId"])
    .index("by_school_and_artifact_and_revision_number", [
      "schoolId",
      "artifactId",
      "revisionNumber",
    ])
    .index("by_school_and_created_by", ["schoolId", "createdBy"])
    .index("by_school_and_revision_kind", ["schoolId", "revisionKind"])
    .index("by_school_and_output_type", ["schoolId", "outputType"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: ["schoolId", "artifactId", "revisionKind", "outputType"],
    }),

  instructionArtifactSources: defineTable({
    schoolId: v.id("schools"),
    artifactId: v.id("instructionArtifacts"),
    materialId: v.id("knowledgeMaterials"),
    sourceOrder: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_artifact", ["schoolId", "artifactId"])
    .index("by_school_and_material", ["schoolId", "materialId"])
    .index("by_school_and_artifact_and_source_order", [
      "schoolId",
      "artifactId",
      "sourceOrder",
    ])
    .index("by_school_and_material_and_artifact", [
      "schoolId",
      "materialId",
      "artifactId",
    ]),

  assessmentGenerationProfiles: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    description: v.optional(v.string()),
    questionStyle: assessmentQuestionStyleValidator,
    totalQuestions: v.number(),
    questionMix: v.object({
      multiple_choice: v.number(),
      short_answer: v.number(),
      essay: v.number(),
      true_false: v.number(),
      fill_in_the_blank: v.number(),
    }),
    allowTeacherOverrides: v.boolean(),
    isDefault: v.boolean(),
    isActive: v.boolean(),
    searchText: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_is_default", ["schoolId", "isDefault"])
    .index("by_school_and_is_active", ["schoolId", "isActive"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: ["schoolId", "questionStyle", "isDefault", "isActive"],
    }),

  assessmentBanks: defineTable({
    schoolId: v.id("schools"),
    ownerUserId: v.id("users"),
    ownerRole: knowledgeOwnerRoleValidator,
    outputType: knowledgeOutputTypeValidator,
    draftMode: v.optional(assessmentDraftModeValidator),
    sourceSelectionSnapshot: v.optional(v.string()),
    effectiveGenerationSettings: v.optional(assessmentGenerationSettingsValidator),
    draftRevision: v.optional(v.number()),
    bankStatus: knowledgeArtifactStatusValidator,
    title: v.string(),
    description: v.optional(v.string()),
    visibility: knowledgeVisibilityValidator,
    reviewStatus: knowledgeReviewStatusValidator,
    subjectId: v.id("subjects"),
    level: v.string(),
    topicId: v.optional(v.id("knowledgeTopics")),
    searchStatus: knowledgeSearchStatusValidator,
    searchText: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_owner_user", ["schoolId", "ownerUserId"])
    .index("by_school_and_output_type", ["schoolId", "outputType"])
    .index("by_school_and_output_type_and_review_status", [
      "schoolId",
      "outputType",
      "reviewStatus",
    ])
    .index("by_school_and_visibility_and_review_status", [
      "schoolId",
      "visibility",
      "reviewStatus",
    ])
    .index("by_school_and_topic", ["schoolId", "topicId"])
    .index("by_school_and_topic_and_bank_status", ["schoolId", "topicId", "bankStatus"])
    .index("by_school_and_subject_and_level", ["schoolId", "subjectId", "level"])
    .index("by_school_and_bank_status", ["schoolId", "bankStatus"])
    .index("by_school_and_search_status", ["schoolId", "searchStatus"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: [
        "schoolId",
        "visibility",
        "reviewStatus",
        "topicId",
        "outputType",
        "draftMode",
        "searchStatus",
      ],
    }),

  assessmentBankItems: defineTable({
    schoolId: v.id("schools"),
    bankId: v.id("assessmentBanks"),
    itemOrder: v.number(),
    questionType: knowledgeQuestionTypeValidator,
    difficulty: knowledgeQuestionDifficultyValidator,
    promptText: v.string(),
    answerText: v.string(),
    explanationText: v.string(),
    marks: v.optional(v.number()),
    tags: v.array(v.string()),
    visibility: knowledgeVisibilityValidator,
    reviewStatus: knowledgeReviewStatusValidator,
    searchStatus: knowledgeSearchStatusValidator,
    searchText: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_bank", ["schoolId", "bankId"])
    .index("by_school_and_bank_and_item_order", ["schoolId", "bankId", "itemOrder"])
    .index("by_school_and_visibility_and_review_status", [
      "schoolId",
      "visibility",
      "reviewStatus",
    ])
    .index("by_school_and_bank_and_review_status", [
      "schoolId",
      "bankId",
      "reviewStatus",
    ])
    .index("by_school_and_question_type", ["schoolId", "questionType"])
    .index("by_school_and_difficulty", ["schoolId", "difficulty"])
    .index("by_school_and_search_status", ["schoolId", "searchStatus"])
    .searchIndex("search_search_text", {
      searchField: "searchText",
      filterFields: [
        "schoolId",
        "bankId",
        "questionType",
        "difficulty",
        "visibility",
        "reviewStatus",
        "searchStatus",
      ],
    }),

  // Global operator reservation. Seals original files across row deletion.
  // Never include in tenant purge or seed manifests.
  demoResetOperations: defineTable({
    schoolId: v.id("schools"),
    schoolSlug: v.string(),
    cloudUrl: v.string(),
    targetIdentity: v.string(),
    status: v.union(v.literal("prepared"), v.literal("cancelled"), v.literal("deleting"), v.literal("storage_pending"), v.literal("auth_pending"), v.literal("ready_to_seed"), v.literal("seeding"), v.literal("complete")),
    newSchoolId: v.optional(v.id("schools")),
    newRunId: v.optional(v.id("demoSeedRuns")),
    authAcknowledgedIds: v.optional(v.array(v.string())),
    deletionCursor: v.optional(v.number()),
    deletionPhase: v.optional(v.union(v.literal("rows"), v.literal("storage_pending"))),
    storageAcknowledgedIds: v.optional(v.array(v.id("_storage"))),
    inventory: v.array(v.object({ table: v.string(), id: v.string(), digest: v.string() })),
    inventoryHash: v.string(),
    confirmationPhrase: v.string(),
    authIssuer: v.string(),
    authIds: v.array(v.string()),
    personIds: v.array(v.id("persons")),
    storageCandidateIds: v.array(v.id("_storage")),
    retainedStorageIds: v.array(v.id("_storage")),
    createdAt: v.number(),
  })
    .index("by_school_slug_and_status", ["schoolSlug", "status"])
    .index("by_school_id", ["schoolId"]),

  // Persisted cursor state for bounded, restart-safe demo population phases.
  demoSeedRuns: defineTable({
    schoolId: v.id("schools"),
    seedProfile: v.optional(v.union(v.literal("demo"), v.literal("judge"))),
    status: v.union(v.literal("running"), v.literal("failed"), v.literal("succeeded")),
    phase: v.union(v.literal("foundation"), v.literal("students"), v.literal("assessments"), v.literal("billing"), v.literal("knowledge"), v.literal("complete")),
    studentCursor: v.number(),
    assessmentCursor: v.number(),
    billingCursor: v.number(),
    authIssuer: v.optional(v.string()),
    adminAuthId: v.string(),
    teacherAuthId: v.string(),
    portalAuthId: v.string(),
    logoStorageId: v.id("_storage"),
    portraitStorageIds: v.array(v.id("_storage")),
    errorMessage: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"]),

  // First-run seed cleanup ledger. Reviewed resets seal original asset IDs in
  // demoResetOperations instead and do not delete those files.
  demoSeedStorageCleanup: defineTable({
    schoolId: v.id("schools"),
    schoolSlug: v.string(),
    storageId: v.id("_storage"),
    createdAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_slug", ["schoolSlug"])
    .index("by_storage", ["storageId"]),

  rateLimitCounters: defineTable({
    key: v.string(),
    action: rateLimitActionValidator,
    schoolId: v.id("schools"),
    actorUserId: v.id("users"),
    windowStartAt: v.number(),
    windowExpiresAt: v.number(),
    count: v.number(),
    limit: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_school", ["schoolId"])
    .index("by_school_and_action", ["schoolId", "action"])
    .index("by_window_expires_at", ["windowExpiresAt"]),

  aiRunLogs: defineTable({
    attemptId: v.optional(v.id("usageOperationAttempts")),
    schoolId: v.id("schools"),
    actorUserId: v.id("users"),
    actorRole: knowledgeOwnerRoleValidator,
    outputType: aiRunOutputTypeValidator,
    promptClass: v.string(),
    status: knowledgeAIRunStatusValidator,
    model: v.string(),
    provider: v.string(),
    targetArtifactId: v.optional(v.id("instructionArtifacts")),
    targetAssessmentBankId: v.optional(v.id("assessmentBanks")),
    curriculumImportId: v.optional(v.id("curriculumImports")),
    sourceSelectionSnapshot: v.string(),
    sourceCount: v.number(),
    effectiveGenerationSettings: v.optional(assessmentGenerationSettingsValidator),
    tokenPromptCount: v.optional(v.number()),
    tokenCompletionCount: v.optional(v.number()),
    costUsd: v.optional(v.number()),
    errorCode: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_output_type_and_status", [
      "schoolId",
      "outputType",
      "status",
    ])
    .index("by_school_and_actor_user", ["schoolId", "actorUserId"])
    .index("by_school_and_prompt_class", ["schoolId", "promptClass"])
    .index("by_school_and_target_artifact", ["schoolId", "targetArtifactId"])
    .index("by_school_and_target_assessment_bank", [
      "schoolId",
      "targetAssessmentBankId",
    ])
    .index("by_school_and_curriculum_import", ["schoolId", "curriculumImportId"])
    .index("by_school_and_created_at", ["schoolId", "createdAt"]),

  contentAuditEvents: defineTable({
    schoolId: v.id("schools"),
    actorUserId: v.id("users"),
    actorRole: knowledgeOwnerRoleValidator,
    eventType: knowledgeAuditEventTypeValidator,
    entityType: v.union(
      v.literal("knowledgeTopic"),
      v.literal("knowledgeMaterial"),
      v.literal("knowledgeMaterialClassBinding"),
      v.literal("knowledgeMaterialChunk"),
      v.literal("instructionTemplate"),
      v.literal("instructionArtifact"),
      v.literal("instructionArtifactDocument"),
      v.literal("instructionArtifactRevision"),
      v.literal("instructionArtifactSource"),
      v.literal("assessmentBank"),
      v.literal("assessmentBankItem"),
      v.literal("curriculumImport"),
      v.literal("curriculumUnit")
    ),
    materialId: v.optional(v.id("knowledgeMaterials")),
    bindingId: v.optional(v.id("knowledgeMaterialClassBindings")),
    topicId: v.optional(v.id("knowledgeTopics")),
    artifactId: v.optional(v.id("instructionArtifacts")),
    templateId: v.optional(v.id("instructionTemplates")),
    bankId: v.optional(v.id("assessmentBanks")),
    itemId: v.optional(v.id("assessmentBankItems")),
    curriculumImportId: v.optional(v.id("curriculumImports")),
    curriculumUnitId: v.optional(v.id("curriculumUnits")),
    beforeVisibility: v.optional(knowledgeVisibilityValidator),
    afterVisibility: v.optional(knowledgeVisibilityValidator),
    beforeReviewStatus: v.optional(knowledgeReviewStatusValidator),
    afterReviewStatus: v.optional(knowledgeReviewStatusValidator),
    beforeTopicId: v.optional(v.union(v.id("knowledgeTopics"), v.null())),
    afterTopicId: v.optional(v.union(v.id("knowledgeTopics"), v.null())),
    changeSummary: v.string(),
    createdAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_event_type", ["schoolId", "eventType"])
    .index("by_school_and_entity_type", ["schoolId", "entityType"])
    .index("by_school_and_actor_user", ["schoolId", "actorUserId"])
    .index("by_school_and_material", ["schoolId", "materialId"])
    .index("by_school_and_binding", ["schoolId", "bindingId"])
    .index("by_school_and_topic", ["schoolId", "topicId"])
    .index("by_school_and_artifact", ["schoolId", "artifactId"])
    .index("by_school_and_bank", ["schoolId", "bankId"])
    .index("by_school_and_curriculum_import", ["schoolId", "curriculumImportId"])
    .index("by_school_and_curriculum_unit", ["schoolId", "curriculumUnitId"])
    .index("by_school_and_created_at", ["schoolId", "createdAt"]),

  migrationState: defineTable({
    phase: v.string(),
    sourceSchoolId: v.id("schools"),
    targetSchoolId: v.id("schools"),
    currentTable: v.string(),
    cursor: v.optional(v.string()),
    idMaps: v.string(), // JSON stringified map of { [tableName]: { [oldId]: newId } }
    tablesCompleted: v.array(v.string()),
    status: v.union(v.literal("idle"), v.literal("running"), v.literal("completed"), v.literal("failed")),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status", ["status"])
    .index("by_source_school", ["sourceSchoolId"])
    .index("by_target_school", ["targetSchoolId"])
    .index("by_source_school_and_status", ["sourceSchoolId", "status"])
    .index("by_target_school_and_status", ["targetSchoolId", "status"]),

  importWorkspaces: defineTable({
    schoolId: v.id("schools"),
    name: v.string(), // e.g. "2026/2027 Baseline Intake"
    mode: v.union(v.literal("school_admin"), v.literal("super_admin")),
    status: v.union(
      v.literal("draft"),
      v.literal("analyzing"),
      v.literal("reviewing"),
      v.literal("ready"),
      v.literal("committing"),
      v.literal("merged"),
      v.literal("failed"),
      v.literal("cancelled")
    ),
    totalRecords: v.number(),
    validRecords: v.number(),
    warningRecords: v.number(),
    errorRecords: v.number(),
    processedRecords: v.optional(v.number()),
    commitCursor: v.optional(v.string()),
    commitPhase: v.optional(v.union(v.literal("students"), v.literal("grades"))),
    reviewPlanVersion: v.optional(v.number()),
    planningCursor: v.optional(v.string()),
    planningProcessedRecords: v.optional(v.number()),
    planningBaseSequence: v.optional(v.number()),
    planningNextSequence: v.optional(v.number()),
    planningPolicyVersion: v.optional(v.number()),
    planningFormatVersion: v.optional(v.string()),
    planningCounterKey: v.optional(v.string()),
    planningCounterVersion: v.optional(v.number()),
    planningCounters: v.optional(v.array(v.object({
      key: v.string(),
      policyVersion: v.number(),
      formatVersion: v.string(),
      counterVersion: v.number(),
      sessionId: v.optional(v.id("academicSessions")),
      resetPeriod: v.optional(v.string()),
      baseSequence: v.number(),
      nextSequence: v.number(),
    }))),
    reviewedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.union(v.id("users"), v.id("platformAdmins"))),
    reviewApprovalReceiptId: v.optional(v.string()),
    lastCommitReceiptId: v.optional(v.string()),
    sourceFiles: v.array(
      v.object({
        storageId: v.id("_storage"),
        fileName: v.string(),
        fileSize: v.number(),
        uploadedAt: v.number(),
      })
    ),
    admissionNumberPrefix: v.optional(v.string()), // e.g. "SCH/2026/"
    nextAdmissionSequence: v.optional(v.number()), // e.g. 101
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.union(v.id("users"), v.id("platformAdmins")),
    mergedAt: v.optional(v.number()),
    mergedBy: v.optional(v.union(v.id("users"), v.id("platformAdmins"))),
  })
    .index("by_school", ["schoolId"])
    .index("by_schoolId_and_createdBy", ["schoolId", "createdBy"])
    .index("by_schoolId_and_status", ["schoolId", "status"]),

  stagedImportRecords: defineTable({
    workspaceId: v.id("importWorkspaces"),
    schoolId: v.id("schools"),
    rowNumber: v.number(),
    entityType: v.union(v.literal("student"), v.literal("grade_record")),
    rawPayload: v.record(v.string(), v.any()),
    parsedData: v.object({
      name: v.optional(v.string()),
      firstName: v.string(),
      lastName: v.string(),
      middleName: v.optional(v.string()),
      admissionNumber: v.optional(v.string()),
      gender: v.string(), // "Male", "Female", or "Unspecified"
      dateOfBirth: v.optional(v.number()),
      className: v.string(), // Raw class label from sheet
      matchedClassId: v.optional(v.id("classes")),
      guardianName: v.optional(v.string()),
      guardianPhone: v.optional(v.string()), // Normalized +234
      guardianEmail: v.optional(v.string()),
      address: v.optional(v.string()),
      customAttributes: v.optional(
        v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.null()))
      ),
      unmappedFields: v.optional(v.record(v.string(), v.string())),
      // Grade fields (for grade_record rows)
      subjectName: v.optional(v.string()),
      matchedSubjectId: v.optional(v.id("subjects")),
      ca1: v.optional(v.number()),
      ca2: v.optional(v.number()),
      exam: v.optional(v.number()),
    }),
    validationStatus: v.union(v.literal("valid"), v.literal("warning"), v.literal("error")),
    validationErrors: v.array(v.string()),
    // Clash & Sibling Intelligence
    clashCandidateId: v.optional(v.id("stagedImportRecords")),
    existingStudentId: v.optional(v.id("students")),
    clashConfidence: v.optional(v.number()), // 0 - 100
    clashReason: v.optional(v.string()),
    familyClusterKey: v.optional(v.string()), // Phone-based hash grouping siblings
    normalizedAdmissionNumber: v.optional(v.string()),
    isResolved: v.boolean(),
    resolutionAction: v.optional(
      v.union(
        v.literal("create_new"),
        v.literal("merge_existing"),
        v.literal("link_as_sibling"),
        v.literal("ignore")
      )
    ),
    reviewStatus: v.optional(v.union(v.literal("pending"), v.literal("approved"))),
    rowRevision: v.optional(v.number()),
    reviewedRowRevision: v.optional(v.number()),
    selectedClassId: v.optional(v.id("classes")),
    selectedSubjectId: v.optional(v.id("subjects")),
    selectedStudentId: v.optional(v.id("students")),
    selectedUserId: v.optional(v.id("users")),
    selectedFamilyId: v.optional(v.id("families")),
    selectedSessionId: v.optional(v.id("academicSessions")),
    selectedTermId: v.optional(v.id("academicTerms")),
    reviewUniquenessKey: v.optional(v.string()),
    admissionNumberMode: v.optional(v.union(v.literal("supplied"), v.literal("official_generated"))),
    manualNumberConfirmed: v.optional(v.boolean()),
    manualNumberReason: v.optional(v.string()),
    advanceCounterTo: v.optional(v.number()),
    expectedNumberPolicyVersion: v.optional(v.number()),
    expectedNumberFormatVersion: v.optional(v.string()),
    expectedNumberCounterKey: v.optional(v.string()),
    expectedNumberCounterVersion: v.optional(v.number()),
    expectedNumberSessionId: v.optional(v.id("academicSessions")),
    expectedNumberResetPeriod: v.optional(v.string()),
    proposedAdmissionNumber: v.optional(v.string()),
    reviewedAssessmentPolicySnapshot: v.optional(assessmentPolicySnapshotValidator),
    reviewedGradingPolicySnapshot: v.optional(gradingPolicySnapshotValidator),
    approvedPlanVersion: v.optional(v.number()),
    isCommitted: v.optional(v.boolean()),
    commitOutcome: v.optional(v.union(v.literal("created"), v.literal("merged"), v.literal("ignored"), v.literal("grade_created"))),
    commitReceiptId: v.optional(v.string()),
    committedStudentId: v.optional(v.id("students")),
    committedAssessmentRecordId: v.optional(v.id("assessmentRecords")),
    updatedAt: v.number(),
  })
    .index("by_workspaceId", ["workspaceId"])
    .index("by_workspaceId_and_rowNumber", ["workspaceId", "rowNumber"])
    .index("by_workspaceId_and_validationStatus", ["workspaceId", "validationStatus"])
    .index("by_workspaceId_and_entityType", ["workspaceId", "entityType"])
    .index("by_workspaceId_and_familyClusterKey", ["workspaceId", "familyClusterKey"])
    .index("by_workspaceId_and_admissionNumber", ["workspaceId", "normalizedAdmissionNumber"])
    .index("by_workspaceId_and_isCommitted", ["workspaceId", "isCommitted"])
    .index("by_workspaceId_and_reviewStatus", ["workspaceId", "reviewStatus"])
    .index("by_workspaceId_and_selectedUserId", ["workspaceId", "selectedUserId"])
    .index("by_workspaceId_and_selectedStudentId", ["workspaceId", "selectedStudentId"])
    .index("by_workspaceId_and_reviewUniquenessKey", ["workspaceId", "reviewUniquenessKey"])
    .index("by_school", ["schoolId"]),

  migrationFeatureSignals: defineTable({
    schoolId: v.id("schools"),
    workspaceId: v.id("importWorkspaces"),
    rawHeader: v.string(), // e.g. "bus_stop", "genotype", "blood_group"
    sampleValue: v.optional(v.string()),
    detectedType: v.string(), // "string", "number", "boolean"
    status: v.union(v.literal("new"), v.literal("reviewed"), v.literal("adopted")),
    createdAt: v.number(),
  })
    .index("by_rawHeader", ["rawHeader"])
    .index("by_school", ["schoolId"])
    .index("by_workspaceId", ["workspaceId"]),

  formDrafts: defineTable({
    schemaVersion: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    schoolId: v.id("schools"),
    userId: v.id("users"),
    formKey: v.string(),
    entityId: v.optional(v.string()),
    activeScopeKey: v.optional(v.string()),
    submissionLease: v.optional(v.string()),
    submissionStartedAt: v.optional(v.number()),
    provisionedAuthId: v.optional(v.string()),
    payload: v.any(),
    status: v.union(
      v.literal("active"),
      v.literal("committed"),
      v.literal("discarded")
    ),
    revision: v.optional(v.number()),
    lastSavedAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_and_form", ["userId", "formKey"])
    .index("by_school_and_form", ["schoolId", "formKey"])
    .index("by_school_and_user_and_form_and_status", ["schoolId", "userId", "formKey", "status"])
    .index("by_activeScopeKey", ["activeScopeKey"])
    .index("by_expiresAt", ["expiresAt"])
    .index("by_status_and_expiresAt", ["status", "expiresAt"])
    .index("by_school", ["schoolId"]),

  // --- Institutional Email & Directory Provisioning (H5) ---
  emailAddressPolicies: defineTable({
    schoolId: v.id("schools"),
    domainId: v.optional(v.id("schoolEmailDomains")),
    staffTemplate: v.union(v.literal("firstname.lastname"), v.literal("f.lastname")),
    studentTemplate: v.union(v.literal("firstname.lastname"), v.literal("f.lastname")),
    version: v.number(),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"]),

  schoolEmailDomains: defineTable({
    schoolId: v.id("schools"),
    sharedGroupId: v.optional(v.id("schoolGroups")),
    domain: v.string(),
    status: v.union(
      v.literal("pending_verification"),
      v.literal("verified"),
      v.literal("failed")
    ),
    dnsTxtRecord: v.string(),
    provider: v.union(
      v.literal("google"),
      v.literal("microsoft"),
      v.literal("zoho"),
      v.literal("none")
    ),
    isDefault: v.boolean(),
    verifiedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_domain", ["schoolId", "domain"])
    .index("by_school_and_default", ["schoolId", "isDefault"])
    .index("by_domain", ["domain"])
    .index("by_sharedGroupId_and_domain", ["sharedGroupId", "domain"])
    .index("by_sharedGroupId_and_school_and_domain", ["sharedGroupId", "schoolId", "domain"])
    .index("by_school", ["schoolId"]),

  institutionalMailboxes: defineTable({
    // Approved additional-address relation only, never a provider alias activation.
    aliasOfMailboxId: v.optional(v.id("institutionalMailboxes")),
    approvedPolicyVersion: v.optional(v.number()),
    lastProviderOperationId: v.optional(v.string()),
    personId: v.id("persons"),
    schoolId: v.id("schools"),
    recipientKind: v.optional(v.union(v.literal("staff"), v.literal("student"))),
    email: v.string(),
    address: v.optional(v.string()),
    state: v.union(
      v.literal("login_only"),
      v.literal("external_verified"),
      v.literal("provider_provisioned")
    ),
    providerType: v.union(
      v.literal("google"),
      v.literal("microsoft"),
      v.literal("zoho"),
      v.literal("none")
    ),
    providerAccountId: v.optional(v.string()),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("archived")
    ),
    isMinor: v.optional(v.boolean()),
    minorPrivacyRequested: v.optional(v.boolean()),
    lastSyncError: v.optional(v.string()),
    suspendedAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_person_and_school", ["personId", "schoolId"])
    .index("by_school_kind_and_email", ["schoolId", "recipientKind", "email"])
    .index("by_school_and_email", ["schoolId", "email"])
    .index("by_email", ["email"])
    .index("by_school", ["schoolId"]),

  // --- AI Import Review Pipeline (F3 / MX-11) ---
  aiImportWorkspaces: defineTable({
    schoolId: v.id("schools"),
    importer: v.string(),
    importerUserId: v.optional(v.id("users")),
    ownerMembershipId: v.optional(v.id("branchMemberships")),
    entityType: v.union(
      v.literal("students"),
      v.literal("teachers"),
      v.literal("curriculum"),
      v.literal("grades")
    ),
    status: v.union(
      v.literal("staged"),
      v.literal("reviewed"),
      v.literal("committed"),
      v.literal("rejected")
    ),
    rawTokenCount: v.optional(v.number()),
    stagedRows: v.array(v.any()),
    validationErrors: v.array(v.any()),
    reviewedBy: v.optional(v.string()),
    commitResult: v.optional(
      v.object({
        committedCount: v.number(),
        timestamp: v.number(),
      })
    ),
    reviewedAt: v.optional(v.number()),
    committedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_importer", ["importer"])
    .index("by_school", ["schoolId"]),

  // Append-only commercial records; legacy subscription tables remain readable.
  commercialRateVersions: defineTable({
    code: v.string(), name: v.string(), version: v.number(),
    effectiveFrom: v.number(), rate: commercialRate,
    createdAt: v.number(),
  })
    .index("by_code_and_version", ["code", "version"])
    .index("by_code_and_effective_from_and_version", ["code", "effectiveFrom", "version"]),
  commercialContractChoices: defineTable({
    schoolId: v.id("schools"), groupId: v.id("schoolGroups"),
    rateVersionId: v.id("commercialRateVersions"), requestedCadence: v.union(v.literal("termly"), v.literal("annually")),
    requestedStart: v.number(), reason: v.string(), requestedByPersonId: v.id("persons"), createdAt: v.number(),
  }).index("by_school", ["schoolId"]),
  commercialContracts: defineTable({
    schoolId: v.id("schools"), rateVersionId: v.id("commercialRateVersions"),
    choiceRequestId: v.optional(v.id("commercialContractChoices")),
    rate: commercialRate, code: v.string(), version: v.number(),
    effectiveFrom: v.number(), effectiveTo: v.number(),
    overrideReason: v.optional(v.string()),
    setupHandling: v.union(v.literal("charge_once"), v.literal("previously_paid"), v.literal("waived")),
    setupReason: v.string(), createdAt: v.number(),
  }).index("by_school", ["schoolId"]),
  subscriptionInvoices: defineTable({
    schoolId: v.id("schools"), contractId: v.id("commercialContracts"),
    chargeClass: v.literal("saas_subscription"), status: v.literal("issued_unpaid"),
    periodLabel: v.string(), periodStart: v.number(), periodEnd: v.number(),
    // Optional for deploy compatibility; new invoices persist the actual contract intersection.
    coveredStart: v.optional(v.number()), coveredEnd: v.optional(v.number()),
    rate: commercialRate, studentCount: v.number(), excludedCount: v.number(),
    snapshotPolicy: v.literal("active_unique_user_v1"),
    prorationNumerator: v.number(), prorationDenominator: v.number(),
    unitMinor: v.number(), subtotalMinor: v.number(), proratedMinor: v.number(),
    discountMinor: v.number(), setupMinor: v.number(), totalMinor: v.number(),
    createdAt: v.number(),
  }).index("by_school", ["schoolId"]),
  subscriptionInvoiceStudents: defineTable({
    invoiceId: v.id("subscriptionInvoices"), studentId: v.id("students"),
  }).index("by_invoiceId", ["invoiceId"]),
  subscriptionInvoiceCorrections: defineTable({
    schoolId: v.id("schools"), invoiceId: v.id("subscriptionInvoices"),
    idempotencyKey: v.string(), kind: v.union(v.literal("credit"), v.literal("debit"), v.literal("void"), v.literal("note")),
    amountMinor: v.number(), reason: v.string(), createdAt: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_invoice", ["invoiceId"])
    .index("by_invoice_and_idempotency", ["invoiceId", "idempotencyKey"]),

  // --- Commercial Catalog & Settlement Ledgers (F7 / MX-12) ---
  subscriptionPlans: defineTable({
    code: v.string(), // e.g. "core_basic"
    name: v.string(),
    description: v.optional(v.string()),
    perStudentFeeKobo: v.number(), // ₦1,000 = 100,000 kobo
    termSetupFeeKobo: v.number(), // ₦30,000 = 3,000,000 kobo
    currency: v.string(), // "NGN"
    billingCadence: v.union(v.literal("termly"), v.literal("annually")),
    status: v.union(v.literal("active"), v.literal("archived")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_status", ["status"]),

  schoolSubscriptions: defineTable({
    schoolId: v.id("schools"),
    planId: v.id("subscriptionPlans"),
    status: v.union(
      v.literal("active"),
      v.literal("trial"),
      v.literal("past_due"),
      v.literal("suspended"),
      v.literal("cancelled")
    ),
    activeStudentCount: v.number(),
    currentTermFeeKobo: v.number(),
    setupFeePaid: v.boolean(),
    paymentRoutingMode: v.union(
      v.literal("mode_a_direct"),
      v.literal("mode_b_split")
    ),
    subaccountId: v.optional(v.string()),
    lastBilledAt: v.optional(v.number()),
    nextBillingDate: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"]),

  settlementLegs: defineTable({
    schoolId: v.id("schools"), settlementId: v.id("settlementLedgers"),
    kind: v.union(v.literal("refund"), v.literal("dispute"), v.literal("adjustment")),
    amountMinor: v.number(), evidenceReference: v.string(), createdAt: v.number(),
  })
    .index("by_settlementId", ["settlementId"])
    .index("by_settlement_and_evidence", { fields: ["settlementId", "evidenceReference"], staged: true })
    .index("by_school", ["schoolId"]),
  settlementLedgers: defineTable({
    schoolId: v.id("schools"),
    transactionRef: v.string(),
    routingMode: v.union(
      v.literal("mode_a_direct"),
      v.literal("mode_b_split")
    ),
    grossAmountKobo: v.number(),
    paystackFeeKobo: v.number(),
    platformFeeKobo: v.number(),
    netPayoutKobo: v.number(),
    meloSaasFeeKobo: v.optional(v.number()),
    appliedSaasFeeKobo: v.optional(v.number()),
    meloConvenienceFeeKobo: v.optional(v.number()),
    estimatedPaystackFeeKobo: v.optional(v.number()),
    actualPaystackFeeKobo: v.optional(v.number()),
    feeVarianceKobo: v.optional(v.number()),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    billingPeriodKey: v.optional(v.string()),
    studentId: v.optional(v.id("students")),
    transactionKind: v.optional(
      v.union(
        v.literal("school_fee"),
        v.literal("admissions"),
        v.literal("saas_direct")
      )
    ),
    duplicateSaasCreditKobo: v.optional(v.number()),
    periodAllocations: v.optional(v.array(splitPeriodAllocation)),
    refundedGrossKobo: v.optional(v.number()),
    saasReopenedAt: v.optional(v.number()),
    currency: v.string(),
    // Historical NIBSS values remain readable; new records are either backed by
    // provider evidence or explicitly unavailable.
    clearingCycle: v.union(
      v.literal("NIBSS_T_PLUS_1"),
      v.literal("provider_reported"),
      v.literal("unavailable")
    ),
    estimatedSettlementDate: v.optional(v.number()),
    settlementNotice: v.optional(v.string()),
    providerSettlementReference: v.optional(v.string()),
    providerClearingCycle: v.optional(v.string()),
    destinationAccount: v.optional(v.string()),
    status: v.union(
      v.literal("pending_clearing"),
      v.literal("settled"),
      v.literal("held_dispute"),
      v.literal("failed")
    ),
    metadata: v.optional(v.any()),
    createdAt: v.number(),
    settledAt: v.optional(v.number()),
    providerSettlementObservedAt: v.optional(v.number()),
  })
    .index("by_school_and_ref", ["schoolId", "transactionRef"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_period", ["schoolId", "billingPeriodKey"])
    .index("by_school", ["schoolId"]),

  paymentMandates: defineTable({
    schoolId: v.id("schools"),
    customerEmail: v.string(),
    authorizationCode: v.string(),
    last4: v.string(),
    expMonth: v.string(),
    expYear: v.string(),
    cardBrand: v.string(),
    bankName: v.string(),
    consentGiven: v.boolean(),
    consentTimestamp: v.number(),
    consentIpHash: v.optional(v.string()),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("revoked")
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_email", ["schoolId", "customerEmail"]),

  // Versioned plan entitlements and append-only grant/operation evidence.
  usageEntitlementVersions: defineTable({
    code: v.string(), name: v.string(), version: v.number(), effectiveFrom: v.number(), entitlement: usageEntitlement, createdAt: v.number(),
  }).index("by_code_and_version", ["code", "version"]),
  usageCycles: defineTable({
    schoolId: v.id("schools"), contractId: v.id("commercialContracts"), entitlementVersionId: v.id("usageEntitlementVersions"),
    code: v.string(), version: v.number(), entitlement: usageEntitlement,
    startAt: v.number(), endAt: v.number(), status: v.union(v.literal("active"), v.literal("closed")), createdAt: v.number(),
    closedAt: v.optional(v.number()), reconciliationNote: v.optional(v.string()),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_startAt", ["schoolId", "startAt"]),
  usageCycleMeterSnapshots: defineTable({
    schoolId: v.id("schools"), cycleId: v.id("usageCycles"), meterType: usageMeterType,
    allocatedUnits: v.number(), baseUnits: v.number(), graceUnits: v.number(), topUpUnits: v.number(), exceptionUnits: v.number(), poolUnits: v.number(),
    consumedUnits: v.number(), reservedUnits: v.number(), activeStorageBytes: v.number(), trashStorageBytes: v.number(), tempStorageBytes: v.number(),
    reconciledAt: v.number(),
  }).index("by_cycle", ["cycleId"]).index("by_cycle_and_meter", ["cycleId", "meterType"])
    .index("by_school", ["schoolId"]),
  usageGroupPools: defineTable({
    groupId: v.id("schoolGroups"), entitlementVersionId: v.id("usageEntitlementVersions"), meterType: usageMeterType,
    // Optional only for pools created before idempotent creation was introduced.
    journalSchoolId: v.optional(v.id("schools")), idempotencyKey: v.optional(v.string()),
    totalUnits: v.number(), startAt: v.number(), endAt: v.number(), reason: v.string(), createdAt: v.number(),
  }).index("by_group", ["groupId"]).index("by_group_and_idempotencyKey", ["groupId", "idempotencyKey"]),
  usageBranchPoolAllocations: defineTable({
    poolId: v.id("usageGroupPools"), schoolId: v.id("schools"), cycleId: v.id("usageCycles"),
    // Optional only for pre-idempotency historical rows; every new allocation supplies it.
    idempotencyKey: v.optional(v.string()), units: v.number(), reason: v.string(), createdAt: v.number(),
  }).index("by_pool", ["poolId"]).index("by_cycle", ["cycleId"]).index("by_pool_and_idempotencyKey", ["poolId", "idempotencyKey"]),
  usageAllowanceGrants: defineTable({
    schoolId: v.id("schools"), cycleId: v.id("usageCycles"), meterType: usageMeterType,
    kind: v.union(v.literal("top_up"), v.literal("exception")), units: v.number(),
    evidenceReference: v.string(), reason: v.string(), expiresAt: v.optional(v.number()), createdAt: v.number(),
  }).index("by_cycle", ["cycleId"])
    .index("by_school", ["schoolId"]),
  usageExceptionRequests: defineTable({
    schoolId: v.id("schools"), cycleId: v.id("usageCycles"), requestKey: v.optional(v.string()), meterType: usageMeterType, units: v.number(),
    reason: v.string(), requestedByPersonId: v.optional(v.id("persons")), requestedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_request_key", ["schoolId", "requestKey"]),
  usageExceptionDecisions: defineTable({
    requestId: v.id("usageExceptionRequests"), outcome: v.union(v.literal("approved"), v.literal("declined")),
    reason: v.string(), expiresAt: v.optional(v.number()), grantId: v.optional(v.id("usageAllowanceGrants")), createdAt: v.number(),
  }).index("by_request", ["requestId"]),
  usageOperationAttempts: defineTable({
    schoolId: v.id("schools"), cycleId: v.id("usageCycles"), idempotencyKey: v.string(), task: heavyUsageTask,
    meterType: usageMeterType, itemCount: v.number(), estimatedUnits: v.number(), modelProfile: v.string(),
    status: v.union(v.literal("quoted"), v.literal("cancelled"), v.literal("released_provider_unavailable"), v.literal("reserved"), v.literal("dispatch_started"), v.literal("needs_reconciliation"), v.literal("settled")),
    actorTokenIdentifier: v.string(), createdAt: v.number(), updatedAt: v.number(),
    requestDigest: v.optional(v.string()), modelId: v.optional(v.string()),
    requestArgs: v.optional(v.string()),
    expiresAt: v.optional(v.number()), actualUnits: v.optional(v.number()), inputTokens: v.optional(v.number()), outputTokens: v.optional(v.number()),
    outcome: v.optional(v.string()), evidence: v.optional(v.string()), overage: v.optional(v.boolean()), overageReviewedAt: v.optional(v.number()), resultId: v.optional(v.string()),
  }).index("by_school_and_idempotency", ["schoolId", "idempotencyKey"])
    .index("by_school", ["schoolId"])
    .index("by_school_and_status_and_updatedAt", ["schoolId", "status", "updatedAt"]),
  // Private generated content staged for settlement/save recovery. Never part of the accounting ledger.
  aiGenerationResults: defineTable({
    attemptId: v.id("usageOperationAttempts"), aiRunLogId: v.optional(v.id("aiRunLogs")),
    payload: v.string(), inputTokens: v.number(), outputTokens: v.number(), evidence: v.string(), createdAt: v.number(),
  }).index("by_attempt", ["attemptId"]),
  usageOperationTransitions: defineTable({
    attemptId: v.id("usageOperationAttempts"), state: v.union(v.literal("quoted"), v.literal("reserved"), v.literal("dispatch_started"), v.literal("provider_unavailable"), v.literal("released"), v.literal("cancelled"), v.literal("needs_reconciliation"), v.literal("settled")), createdAt: v.number(),
  }).index("by_attempt", ["attemptId"]),

  // --- Usage Metering & Threshold Protection (H8 / MX-13) ---
  usageMeterAllocations: defineTable({
    cycleId: v.optional(v.id("usageCycles")),
    baseUnits: v.optional(v.number()), graceUnits: v.optional(v.number()), topUpUnits: v.optional(v.number()), exceptionUnits: v.optional(v.number()), poolUnits: v.optional(v.number()),
    schoolId: v.id("schools"),
    meterType: v.union(
      v.literal("ai_tokens"),
      v.literal("ocr_pages"),
      v.literal("storage_bytes")
    ),
    allocatedUnits: v.number(),
    // `consumedUnits` remains the quota total; buckets show where the bytes
    // currently reside without counting a storage object twice.
    consumedUnits: v.number(),
    aiOverageRequiresReview: v.optional(v.boolean()),
    aiOutstandingOverageCount: v.optional(v.number()),
    activeStorageBytes: v.optional(v.number()),
    trashStorageBytes: v.optional(v.number()),
    tempStorageBytes: v.optional(v.number()),
    reservedUnits: v.number(),
    warningThresholdPercent: v.optional(v.number()),
    criticalThresholdPercent: v.optional(v.number()),
    hardStopThresholdPercent: v.optional(v.number()),
    resetCadence: v.union(
      v.literal("monthly"),
      v.literal("termly"),
      v.literal("prepaid_pack")
    ),
    lastResetAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_meter", ["schoolId", "meterType"])
    .index("by_school", ["schoolId"]),

  // Internal provider evidence is separate from customer allowance, including failed work.
  usageProviderCosts: defineTable({
    schoolId: v.id("schools"),
    operationId: v.string(),
    evidenceId: v.string(),
    provider: v.string(),
    model: v.string(),
    outcome: v.union(v.literal("succeeded"), v.literal("failed"), v.literal("unknown")),
    currency: v.string(),
    costMinor: v.number(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    pages: v.optional(v.number()),
    bytes: v.optional(v.number()),
    measuredAt: v.number(),
  })
    .index("by_school_and_measuredAt", ["schoolId", "measuredAt"])
    .index("by_provider_and_evidenceId", ["provider", "evidenceId"])
    .index("by_school", ["schoolId"]),

  usageEvents: defineTable({
    schoolId: v.id("schools"),
    meterType: v.union(
      v.literal("ai_tokens"),
      v.literal("ocr_pages"),
      v.literal("storage_bytes")
    ),
    unitsDelta: v.number(),
    reservationId: v.optional(v.string()),
    measurementMetadata: v.optional(v.object({
      source: v.string(),
      measuredAt: v.number(),
      reference: v.optional(v.string()),
    })),
    actorUserId: v.optional(v.id("users")),
    actorPersonId: v.optional(v.id("persons")),
    operationName: v.string(),
    description: v.string(),
    timestamp: v.number(),
  })
    .index("by_school_and_timestamp", ["schoolId", "timestamp"])
    .index("by_school_and_meter", ["schoolId", "meterType"])
    .index("by_school", ["schoolId"]),

  usageQuotaReservations: defineTable({
    schoolId: v.id("schools"),
    meterType: v.union(
      v.literal("ai_tokens"),
      v.literal("ocr_pages"),
      v.literal("storage_bytes")
    ),
    idempotencyKey: v.string(),
    operationName: v.string(),
    unitsReserved: v.number(),
    actualUnits: v.optional(v.number()),
    measurementMetadata: v.optional(v.object({
      source: v.string(),
      measuredAt: v.number(),
      reference: v.optional(v.string()),
    })),
    status: v.union(
      v.literal("reserved"),
      v.literal("committed"),
      v.literal("released"),
      v.literal("rejected")
    ),
    allowed: v.boolean(),
    shortfall: v.optional(v.number()),
    allocatedUnits: v.number(),
    consumedUnits: v.number(),
    reservedUnits: v.number(),
    availableUnits: v.number(),
    utilizationPercent: v.number(),
    committedAt: v.optional(v.number()),
    releasedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_meter_and_idempotency_key", ["schoolId", "meterType", "idempotencyKey"])
    .index("by_school", ["schoolId"]),

  // --- School Asset Security, Navigable Trash, and PDF Compression (H9 / MX-14) ---
  schoolAssets: defineTable({
    schoolId: v.id("schools"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    mimeType: v.string(),
    byteSize: v.number(),
    sha256: v.string(),
    category: v.string(),
    description: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
    archivedByUserId: v.optional(v.id("users")),
    // Optional until the deploy-compatible asset metadata backfill initializes legacy rows.
    validationStatus: v.optional(v.union(v.literal("pending"), v.literal("valid"), v.literal("invalid"))),
    scanStatus: v.union(
      v.literal("quarantined"),
      v.literal("scanning"),
      v.literal("failed"),
      v.literal("clean"),
      v.literal("infected")
    ),
    scanFailureCode: v.optional(v.union(v.literal("unavailable"), v.literal("timeout"), v.literal("scanner_failed"))),
    threatName: v.optional(v.string()),
    scannedAt: v.optional(v.number()),
    isTrashed: v.boolean(),
    trashedAt: v.optional(v.number()),
    trashedByUserId: v.optional(v.id("users")),
    purgeScheduledAt: v.optional(v.number()),
    rollbackStorageId: v.optional(v.id("_storage")),
    rollbackExpiryAt: v.optional(v.number()),
    pageCount: v.optional(v.number()),
    isOptimized: v.optional(v.boolean()),
    // Set only after authoritative storage metadata has been included in a
    // bucket baseline. Lifecycle accounting is blocked until then.
    storageAccountingInitializedAt: v.optional(v.number()),
    storageReconciliationState: v.optional(v.literal("reconciliation_required")),
    uploadIntentId: v.optional(v.id("assetUploadIntents")),
    uploadedByUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_trashed", ["schoolId", "isTrashed"])
    .index("by_school_and_trashed_and_archived_at", ["schoolId", "isTrashed", "archivedAt"])
    .index("by_school_and_active_and_scan", ["schoolId", "isTrashed", "archivedAt", "scanStatus"])
    .index("by_school_and_scan", ["schoolId", "scanStatus"])
    .index("by_purge_schedule", ["isTrashed", "purgeScheduledAt"])
    .index("by_rollback_expiry", ["rollbackExpiryAt"])
    .index("by_upload_intent", ["uploadIntentId"])
    .index("by_storage", ["storageId"])
    .index("by_rollback_storage", ["rollbackStorageId"])
    .index("by_school", ["schoolId"]),

  assetPurgeReceipts: defineTable({
    schoolId: v.id("schools"),
    assetId: v.id("schoolAssets"),
    fileName: v.string(),
    purgedAt: v.number(),
  })
    .index("by_asset", ["assetId"])
    .index("by_school", ["schoolId"]),

  assetPolicies: defineTable({
    schoolId: v.id("schools"),
    maxFileSizeBytes: v.number(),
    trashRetentionDays: v.number(),
    policyReference: v.string(),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"]),

  assetBranchShares: defineTable({
    assetId: v.id("schoolAssets"),
    ownerSchoolId: v.id("schools"),
    recipientSchoolId: v.id("schools"),
    createdAt: v.number(),
  }).index("by_asset", ["assetId"])
    .index("by_owner", ["ownerSchoolId"])
    .index("by_recipient", ["recipientSchoolId"]),

  assetUploadIntents: defineTable({
    schoolId: v.id("schools"),
    requestedByTokenIdentifier: v.optional(v.string()),
    requestedByUserId: v.optional(v.id("users")),
    storageId: v.optional(v.id("_storage")),
    assetId: v.optional(v.id("schoolAssets")),
    status: v.union(v.literal("pending"), v.literal("finalized"), v.literal("expired")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_storage", ["storageId"])
    .index("by_school", ["schoolId"]),

  pdfCompressionCandidates: defineTable({
    schoolId: v.id("schools"),
    assetId: v.id("schoolAssets"),
    sourceStorageId: v.id("_storage"),
    sourceSha256: v.string(),
    candidateStorageId: v.id("_storage"),
    candidateSha256: v.string(),
    optimizerVersion: v.string(),
    status: v.union(v.literal("verified"), v.literal("rejected")),
    reason: v.optional(v.string()),
    originalPageCount: v.optional(v.number()),
    compressedPageCount: v.optional(v.number()),
    originalSizeBytes: v.optional(v.number()),
    compressedSizeBytes: v.optional(v.number()),
    savingsPercentage: v.optional(v.number()),
    byteSize: v.number(),
    cleanupScheduledAt: v.optional(v.number()),
    verifiedAt: v.number(),
  })
    .index("by_asset_and_source_and_candidate", ["assetId", "sourceStorageId", "candidateStorageId"])
    .index("by_candidate_storage", ["candidateStorageId"])
    .index("by_cleanup_schedule", ["cleanupScheduledAt"])
    .index("by_school", ["schoolId"]),

  assetStorageReconciliationIssues: defineTable({
    schoolId: v.id("schools"),
    assetId: v.id("schoolAssets"),
    storageId: v.id("_storage"),
    code: v.union(
      v.literal("missing_storage"),
      v.literal("duplicate_storage_ownership")
    ),
    status: v.union(v.literal("open"), v.literal("resolved")),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index("by_asset_and_storage_and_code", ["assetId", "storageId", "code"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school", ["schoolId"]),

  assetRetentionHolds: defineTable({
    assetId: v.id("schoolAssets"),
    schoolId: v.id("schools"),
    holdReason: v.string(),
    appliedByUserId: v.optional(v.id("users")),
    appliedAt: v.number(),
    notes: v.optional(v.string()),
  })
    .index("by_asset", ["assetId"])
    .index("by_school", ["schoolId"]),

  assetQuarantineLogs: defineTable({
    assetId: v.id("schoolAssets"),
    schoolId: v.id("schools"),
    scanResult: v.union(v.literal("clean"), v.literal("infected")),
    threatName: v.optional(v.string()),
    scannerEngine: v.string(),
    scannedAt: v.number(),
    metadata: v.optional(v.string()),
  })
    .index("by_asset", ["assetId"])
    .index("by_school", ["schoolId"]),
});


