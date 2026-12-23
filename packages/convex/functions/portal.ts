import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { getSafeReportImageUrl, getSchoolReportAssetUrls, getUnboundStorageUrl } from "./academic/assetStorageBoundary";
import { ConvexError, v, type Infer } from "convex/values";
import { invoicePaymentInstructions, paymentInstructionsValidator } from "./foundation/bankInstructions";
import { isOnlineCheckoutOffered, oldestFirstPaymentsEnabled } from "./foundation/billingGate";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import { fundingSource, receiptAllocationSplit } from "../schema/v2Finance";
import {
  matchesPortalCheckoutPeriod, optionalInvoiceSelectionArgs, paymentRefundTotals, receiptStatus,
  unmatchedBySettlement, updateOptionalInvoiceSelection,
} from "./billingLedger";
import { resumableOldestFirstCheckout } from "./billingOutstandingFees";
import { minorToNaira, nairaToMinor } from "./billingShared";
import { resolveEffectiveSchoolRouting } from "./academic/splitBilling";
import type { Doc, Id } from "../_generated/dataModel";
import { api } from "../_generated/api";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { formatClassDisplayName, normalizeHumanName } from "@school/shared/name-format";
import { getPortalStudentAccess, resolvePortalMemberships, resolvePortalStudentContext, type PortalAuth, type PortalStudentAccess } from "./academic/portalIdentity";
import { getReleasedStudentReportCard, reportCardResultValidator } from "./academic/reportCards";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { releaseKindValidator } from "../schema/v2MidtermReports";
import {
  exclusionFrozenFor, getReleasedGradedReport, isActiveExclusion, isPolicyExclusion, isReleasedPublication, isRevokedPolicyExclusion,
  latestRevokedPublicationFor, publicationFor, releasedInclusionsForStudent, releaseForInclusion,
} from "./academic/resultPublication";
import { resolveStudentTermIssuedReports } from "./academic/issuedReportRevisions";
import { resolveAuthorizedPortalReportSelection } from "./academic/narrativeReports";
import schema from "../schema";
import { getReadableUserName } from "./academic/studentNameCompat";
import { resolveDomainSetting, resolveEffectiveTheme } from "./academic/groupSettings";
import { isCurrentEnrollment } from "./academic/studentEnrollmentCounts";
import { DEFAULT_RELEASE_TIME, DEFAULT_SCHOOL_TIMEZONE } from "./academic/emailSender";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import { schoolBrandingSummaryValidator } from "./academic/schoolBranding";
import { resolveActiveMembershipDetails } from "./academic/auth";
import { CAPABILITY_CATALOG, evaluateMembershipRbacSnapshot, normalizeCapability } from "./academic/rbac";

const portalStudentValidator = v.object({
  studentId: v.id("students"),
  userId: v.id("users"),
  name: v.string(),
  admissionNumber: v.string(),
  classId: v.id("classes"),
  className: v.string(),
  schoolId: v.id("schools"),
  schoolName: v.string(),
  schoolLogoUrl: v.union(v.string(), v.null()),
  relationship: v.union(v.string(), v.null()),
  photoUrl: v.union(v.string(), v.null()),
  isActive: v.boolean(),
  enrollmentState: v.union(v.literal("active"), v.literal("historical")),
});

const portalNarrativeReportValidator = v.object({
  snapshot: schema.tables.issuedNarrativeReports.validator.fields.snapshot,
  issuedAt: v.number(),
});

const historyContext = {
  resultKind: v.literal("end_of_term"),
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
  sessionName: v.string(),
  termName: v.string(),
  classId: v.id("classes"),
  className: v.string(),
  generatedAt: v.number(),
  href: v.string(),
  note: v.union(v.string(), v.null()),
};
const portalHistoryItemValidator = v.union(v.object({
  ...historyContext,
  mode: v.literal("graded"),
  releaseKind: v.optional(releaseKindValidator),
  excludesFinalExam: v.optional(v.boolean()),
  reportTitle: v.optional(v.string()),
  issued: v.boolean(),
  totalSubjects: v.number(),
  recordedSubjects: v.number(),
  pendingSubjects: v.number(),
  averageScore: v.union(v.number(), v.null()),
  totalScore: v.number(),
  resultCalculationMode: v.union(
    v.literal("standalone"),
    v.literal("cumulative_annual")
  ),
}), v.object({
  ...historyContext,
  mode: v.literal("narrative"),
  issued: v.boolean(),
}), v.object({
  mode: v.literal("needs_review"),
  resultKind: v.literal("end_of_term"),
  issued: v.literal(false),
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
  sessionName: v.string(),
  termName: v.string(),
  generatedAt: v.number(),
  href: v.string(),
  note: v.string(),
}));

const portalNotificationValidator = v.object({
  id: v.string(),
  title: v.string(),
  body: v.string(),
  tone: v.union(v.literal("info"), v.literal("success"), v.literal("warning")),
  href: v.union(v.string(), v.null()),
});

const portalBillingInvoiceValidator = v.object({
  paymentInstructions: v.union(paymentInstructionsValidator, v.null()),
  invoiceId: v.id("studentInvoices"),
  studentId: v.id("students"),
  invoiceNumber: v.string(),
  feePlanName: v.string(),
  currency: v.string(),
  subtotal: v.number(),
  totalAmount: v.number(),
  amountPaid: v.number(),
  balanceDue: v.number(),
  waiverAmount: v.number(),
  discountAmount: v.number(),
  dueDate: v.number(),
  issuedAt: v.number(),
  status: v.union(
    v.literal("draft"),
    v.literal("issued"),
    v.literal("partially_paid"),
    v.literal("paid"),
    v.literal("overdue"),
    v.literal("waived"),
    v.literal("cancelled")
  ),
  canPayOnline: v.boolean(),
  lineItems: v.array(
    v.object({
      id: v.string(),
      label: v.string(),
      amount: v.number(),
      category: v.string(),
      order: v.number(),
      isOptional: v.boolean(),
      isSelected: v.boolean(),
    })
  ),
  notes: v.union(v.string(), v.null()),
});

const portalBillingPaymentValidator = v.object({
  paymentId: v.id("billingPayments"),
  allocationSplit: v.optional(receiptAllocationSplit),
  invoiceId: v.id("studentInvoices"),
  invoiceNumber: v.string(),
  reference: v.string(),
  gatewayReference: v.union(v.string(), v.null()),
  provider: v.union(v.string(), v.null()),
  paymentMethod: v.string(),
  fundingSource: v.optional(fundingSource),
  amountApplied: v.number(),
  amountReceived: v.number(),
  grossAmountKobo: v.optional(v.union(v.number(), v.null())),
  portalServiceFeeKobo: v.optional(v.union(v.number(), v.null())),
  meloSaasFeeKobo: v.optional(v.union(v.number(), v.null())),
  meloConvenienceFeeKobo: v.optional(v.union(v.number(), v.null())),
  routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"), v.null())),
  status: v.string(),
  reconciliationStatus: v.string(),
  receivedAt: v.number(),
  notes: v.union(v.string(), v.null()),
});

export const portalBillingDataValidator = v.object({
  selectedStudentId: v.union(v.id("students"), v.null()),
  school: v.object({
    id: v.id("schools"),
    name: v.string(),
  }),
  settings: v.object({
    allowOnlinePayments: v.boolean(),
    preferredProvider: v.union(v.string(), v.null()),
    defaultCurrency: v.string(),
    allowPartialPayments: v.optional(v.boolean()),
    routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"))),
    oldestFirstReviewAvailable: v.optional(v.boolean()),
    oldestFirstRequired: v.optional(v.boolean()),
  }),
  householdSummary: v.object({
    studentCount: v.number(),
    invoiceCount: v.number(),
    totalInvoiced: v.number(),
    totalPaid: v.number(),
    outstandingBalance: v.number(),
  }),
  studentSummary: v.object({
    invoiceCount: v.number(),
    totalInvoiced: v.number(),
    totalPaid: v.number(),
    outstandingBalance: v.number(),
  }),
  invoices: v.array(portalBillingInvoiceValidator),
  payments: v.array(portalBillingPaymentValidator),
});

export const portalInvoicePaymentContextValidator = v.object({
  oldestFirstRequired: v.optional(v.boolean()),
  schoolId: v.id("schools"),
  invoiceId: v.id("studentInvoices"),
  payerEmail: v.string(),
  payerName: v.string(),
});

export const portalWorkspaceDataValidator = v.object({
  school: v.object({
    id: v.id("schools"),
    name: v.string(),
    logoUrl: v.union(v.string(), v.null()),
    theme: v.object({
      primaryColor: v.string(),
      accentColor: v.string(),
    }),
  }),
  viewer: v.object({
    userId: v.id("users"),
    name: v.string(),
    role: v.union(v.literal("parent"), v.literal("student")),
    schoolId: v.id("schools"),
  }),
  students: v.array(portalStudentValidator),
  selectedStudentId: v.union(v.id("students"), v.null()),
  selectedSessionId: v.union(v.id("academicSessions"), v.null()),
  selectedTermId: v.union(v.id("academicTerms"), v.null()),
  selectedStudent: v.union(v.null(), portalStudentValidator),
  activeSession: v.union(
    v.null(),
    v.object({
      id: v.id("academicSessions"),
      name: v.string(),
    })
  ),
  activeTerm: v.union(
    v.null(),
    v.object({
      id: v.id("academicTerms"),
      name: v.string(),
    })
  ),
  selectedResultKind: v.literal("end_of_term"),
  selectedReportCard: v.union(v.null(), reportCardResultValidator),
  selectedResultState: v.union(v.literal("released"), v.literal("withheld"), v.literal("no_eligible_record"), v.literal("revoked"), v.null()),
  selectedReportMode: v.union(v.null(), v.literal("graded"), v.literal("narrative")),
  selectedReportNeedsReview: v.boolean(),
  selectedNarrativeReport: v.union(v.null(), portalNarrativeReportValidator),
  history: v.array(portalHistoryItemValidator),
  notifications: v.array(portalNotificationValidator),
});

function buildPortalHref(
  pathname: string,
  params: Record<string, string | null | undefined>
) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) {
      searchParams.set(key, value);
    }
  }

  const query = searchParams.toString();
  return query ? `${pathname}?${query}` : pathname;
}

function formatDateLabel(value: number) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
  }).format(new Date(value));
}

function validateEventTime(now: number) {
  if (!Number.isFinite(now) || now < 0) throw new ConvexError("Invalid current time");
}

async function upcomingPortalEvents(ctx: QueryCtx, schoolId: Id<"schools">, studentId: Id<"students"> | null, now: number) {
  const notices: Infer<typeof portalNotificationValidator>[] = [];
  const events = ctx.db.query("schoolEvents")
    .withIndex("by_school_and_start", q => q.eq("schoolId", schoolId).gte("startDate", now))
    .order("asc");
  let scanned = 0;
  for await (const event of events) {
    if (!event.isArchived) notices.push({
      id: `event-${event._id}`,
      title: normalizeHumanName(event.title),
      body: `${formatDateLabel(event.startDate)}${event.location ? ` · ${normalizeHumanName(event.location)}` : ""}${event.description ? ` · ${normalizeHumanName(event.description)}` : ""}`,
      tone: "info",
      href: buildPortalHref("/notifications", { studentId }),
    });
    if (++scanned === 512 || notices.length === 3) break;
  }
  return notices;
}

export const listUpcomingEvents = query({
  args: { studentId: v.id("students"), now: v.number() },
  returns: v.array(portalNotificationValidator),
  handler: async (ctx, { studentId, now }) => {
    validateEventTime(now);
    const { schoolId, student } = await resolvePortalStudentContext(ctx, { studentId });
    if (!isCurrentEnrollment(student)) return [];
    const setting = await resolveDomainSetting(ctx, schoolId, "notification_preferences");
    return setting.value?.showUpcomingEvents === false ? [] : upcomingPortalEvents(ctx, schoolId, studentId, now);
  },
});

function sortNewestFirst<T extends { startDate: number }>(items: T[]) {
  return [...items].sort((a, b) => b.startDate - a.startDate);
}

const portalShellContextValidator = v.object({
  schoolId: v.id("schools"),
  selectedStudentId: v.id("students"),
  viewerName: v.string(),
  viewerRole: v.union(v.literal("parent"), v.literal("student")),
});

const BRANDING_SIGNOFF_CAPABILITIES = [
  "settings.general.view",
  "settings.general.edit",
  "settings.branding.manage",
] as const;

async function loadPortalSchoolBranding(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
): Promise<Infer<typeof schoolBrandingSummaryValidator> | null> {
  try {
    if (!(await ctx.auth.getUserIdentity())) {
      return null;
    }
    const details = await resolveActiveMembershipDetails(ctx, schoolId, {
      allowSuspended: false,
    });
    if (details.context.isPlatformAdmin || details.user?.isArchived) {
      return null;
    }
    const school = details.school;

    const loadReportAssets = async () => {
      if (!school.headTeacherSignatureStorageId && !school.schoolStampStorageId) {
        return { headTeacherSignatureUrl: null, schoolStampUrl: null };
      }
      try {
        const capabilities = details.membership
          ? (
              await evaluateMembershipRbacSnapshot(ctx, {
                membership: details.membership,
                school,
                person: details.person,
                user: details.user,
              })
            ).effectiveCapabilities
          : details.user &&
              !details.user.isArchived &&
              details.user.employmentStatus !== "departed" &&
              (details.user.role === "admin" || details.user.isSchoolAdmin === true)
            ? [...CAPABILITY_CATALOG]
            : [];
        const allowed = BRANDING_SIGNOFF_CAPABILITIES.some((cap) =>
          capabilities.some(
            (value) => normalizeCapability(value) === normalizeCapability(cap),
          ),
        );
        if (!allowed) {
          return { headTeacherSignatureUrl: null, schoolStampUrl: null };
        }
        return await getSchoolReportAssetUrls(ctx, schoolId, school);
      } catch {
        return { headTeacherSignatureUrl: null, schoolStampUrl: null };
      }
    };

    const [effectiveTheme, groupLink, logoUrl, reportAssetUrls] = await Promise.all([
      resolveEffectiveTheme(ctx, school),
      ctx.db
        .query("schoolGroupBranches")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
        .unique(),
      school.logoStorageId
        ? getUnboundStorageUrl(ctx, school.logoStorageId).catch(() => null)
        : Promise.resolve(null),
      loadReportAssets(),
    ]);
    const group = groupLink ? await ctx.db.get(groupLink.groupId) : null;
    return {
      schoolId,
      groupId: group?.status === "active" ? group._id : undefined,
      name: normalizeHumanName(school.name),
      slug: school.slug,
      status: school.status ?? "active",
      logoUrl,
      logoUpdatedAt: logoUrl ? school.logoUpdatedAt ?? school.updatedAt : undefined,
      headTeacherName: school.headTeacherName,
      reportAuthorityTitle: school.reportAuthorityTitle?.trim() || DEFAULT_REPORT_AUTHORITY_TITLE,
      ...reportAssetUrls,
      reportCardTemplateId: school.reportCardTemplateId ?? "classic",
      motto: school.motto,
      theme: {
        primaryColor: effectiveTheme.theme?.primaryColor || "#0f172a",
        accentColor: effectiveTheme.theme?.accentColor || "#2563eb",
      },
      contactEmail: school.contactEmail,
      contactPhone: school.contactPhone,
      address: school.address,
      timezone: school.timezone ?? DEFAULT_SCHOOL_TIMEZONE,
      defaultReleaseTime: school.defaultReleaseTime ?? DEFAULT_RELEASE_TIME,
      commsSenderDisplayName: school.commsSenderDisplayName,
      features: resolveSchoolModuleFeatures(school.features),
    };
  } catch {
    return null;
  }
}

export const getPortalBootstrap = query({
  args: { studentId: v.optional(v.union(v.id("students"), v.null())) },
  returns: v.object({
    canAccessPortal: v.boolean(),
    shellContext: v.union(portalShellContextValidator, v.null()),
    schoolBranding: v.union(schoolBrandingSummaryValidator, v.null()),
  }),
  handler: async (ctx, args) => {
    let portalAuth: PortalAuth;
    let accessibleStudents: PortalStudentAccess[];
    try {
      portalAuth = await resolvePortalMemberships(ctx);
      accessibleStudents = await getPortalStudentAccess(ctx, portalAuth);
    } catch {
      return { canAccessPortal: false, shellContext: null, schoolBranding: null };
    }
    if (accessibleStudents.length === 0) {
      return { canAccessPortal: false, shellContext: null, schoolBranding: null };
    }
    const selected = args.studentId
      ? accessibleStudents.find((entry) => entry.student._id === args.studentId)
      : accessibleStudents[0];
    if (!selected) {
      throw new ConvexError("Student not found");
    }
    const shellContext = {
      schoolId: selected.student.schoolId,
      selectedStudentId: selected.student._id,
      viewerName:
        getReadableUserName(selected.portalMembership.user).displayName ||
        "Portal user",
      viewerRole: selected.portalMembership.role,
    };
    const schoolBranding = await loadPortalSchoolBranding(ctx, shellContext.schoolId);
    return {
      canAccessPortal: true,
      shellContext,
      schoolBranding,
    };
  },
});

export const getPortalShellContext = query({
  args: { studentId: v.optional(v.union(v.id("students"), v.null())) },
  returns: portalShellContextValidator,
  handler: async (ctx, args) => {
    // Selection (explicit id or active-first/default-branch-first) is owned
    // by portalIdentity; the shell only narrows the return shape. Only the
    // selection miss is mapped to the shell's message; membership errors
    // propagate untouched.
    let context;
    try {
      context = await resolvePortalStudentContext(ctx, {
        studentId: args.studentId,
      });
    } catch (error) {
      if (error instanceof ConvexError && error.data === "Student record not found") {
        throw new ConvexError("Student not found");
      }
      throw error;
    }
    const viewer = await ctx.db.get(context.userId);
    return { schoolId: context.schoolId, selectedStudentId: context.student._id,
      viewerName: viewer ? getReadableUserName(viewer).displayName || "Portal user" : "Portal user", viewerRole: context.role };
  },
});

export const canAccessPortal = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    try {
      const portalAuth = await resolvePortalMemberships(ctx);
      return (await getPortalStudentAccess(ctx, portalAuth)).length > 0;
    } catch {
      return false;
    }
  },
});

async function getAccessibleStudentsWithSchools(ctx: QueryCtx, portalAuth: PortalAuth) {
  const access = await getPortalStudentAccess(ctx, portalAuth);
  const schoolIds = [...new Set(access.map(({ student }) => student.schoolId))];
  const schoolsById = new Map(await Promise.all(schoolIds.map(async id => [id, await ctx.db.get(id)] as const)));
  return access.flatMap(entry => {
    const school = schoolsById.get(entry.student.schoolId);
    return school ? [{ ...entry, school }] : [];
  });
}

async function getAccessibleStudentsAcrossPortalMemberships(ctx: QueryCtx, portalAuth: PortalAuth) {
  const access = await getAccessibleStudentsWithSchools(ctx, portalAuth);
  const classIds = [...new Set(access.map(({ student }) => student.classId))];
  const schools = new Map(access.map(({ school }) => [school._id, school]));
  const [classes, schoolLogos] = await Promise.all([
    Promise.all(classIds.map(async id => [id, await ctx.db.get(id)] as const)),
    Promise.all([...schools.values()].map(async school => [school._id, await getSafeReportImageUrl(ctx, school.logoStorageId)] as const)),
  ]);
  const classById = new Map(classes);
  const logosById = new Map(schoolLogos);
  return access.map(entry => {
    const { school } = entry;
    const classDoc = classById.get(entry.student.classId);
    const className = classDoc && classDoc.schoolId === school._id && !classDoc.isArchived
      ? formatClassDisplayName({
          gradeName: classDoc.gradeName,
          classLabel: classDoc.classLabel,
          name: classDoc.name,
        })
      : "Current class";
    return { ...entry, schoolLogoUrl: logosById.get(school._id) ?? null, className };
  });
}

async function portalReleaseEvidence(ctx: QueryCtx, args: {
  schoolId: Id<"schools">; studentId: Id<"students">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms">;
}) {
  try {
    return await releasedInclusionsForStudent(ctx, args);
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    return null;
  }
}

// A second current inclusion in the same term is ambiguous, even across classes.
async function releasedPortalReport(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  studentId: Id<"students">,
  sessionId: Id<"academicSessions">,
  termId: Id<"academicTerms">,
) {
  const inclusions = await portalReleaseEvidence(ctx, { schoolId, studentId, sessionId, termId });
  if (inclusions?.length !== 1) return null;
  const inclusion = inclusions[0];
  const frozen = await getReleasedGradedReport(ctx, { schoolId, studentId, sessionId, termId, classId: inclusion.classId });
  if (!frozen || frozen._id !== inclusion.issuedReportCardId) return null;
  const issued = await resolveStudentTermIssuedReports(ctx, {
    studentId, sessionId, termId, expectedSchoolId: schoolId, expectedClassId: inclusion.classId,
  });
  if (issued.status !== "active" || issued.active._id !== frozen._id) return null;
  const policy = await ctx.db.query("sessionScoringPolicies")
    .withIndex("by_school_and_sessionId", q => q.eq("schoolId", schoolId).eq("sessionId", sessionId)).unique();
  return { ...frozen.report,
    revision: issued.revision,
    templateId: frozen.report.templateId ?? "classic",
    ...(policy && policy.version > (frozen.scoringPolicyVersion ?? 0) ? {
      scoringPolicyWarning: "Session scores changed after this report was certified. This issued copy has not changed. Contact the school if you need confirmation of updated results.",
    } : {}),
    schoolLogoUrl: await getSafeReportImageUrl(ctx, frozen.schoolLogoStorageId),
    ...(await getSchoolReportAssetUrls(ctx, schoolId, frozen)),
    student: { ...frozen.report.student, photoUrl: await getSafeReportImageUrl(ctx, frozen.studentPhotoStorageId) } };
}

// A published class does not by itself prove a student's historical class.
// Return only a score-free availability state after checking exact, indexed
// frozen evidence. Missing or conflicting evidence keeps the privacy default.
async function hasReleasedTupleWithoutEligibleRecord(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  student: Doc<"students">,
  session: Doc<"academicSessions">,
  term: Doc<"academicTerms">,
) {
  if (student.schoolId !== schoolId || student.isArchived ||
      session.schoolId !== schoolId || term.schoolId !== schoolId || term.sessionId !== session._id) return false;
  const included = await portalReleaseEvidence(ctx, { schoolId, studentId: student._id, sessionId: session._id, termId: term._id });
  if (!included || included.length) return false;
  const exclusions = await ctx.db.query("classResultExclusions")
    .withIndex("by_school_and_student_and_session_and_term", q => q.eq("schoolId", schoolId)
      .eq("studentId", student._id).eq("sessionId", session._id).eq("termId", term._id)).take(513);
  if (exclusions.length > 512) return false;
  let exclusion: Doc<"classResultExclusions"> | undefined;
  for (const row of exclusions) {
    if (row.releaseKind === "midterm_ca" || !isActiveExclusion(row)) continue;
    if (isPolicyExclusion(row) && isRevokedPolicyExclusion(row, await ctx.db.get(row.publicationId))) continue;
    if (exclusion) return false;
    exclusion = row;
  }
  // Only an exclusion frozen before release proves historical membership.
  // Mutable current class is evidence solely for a late active-term entrant.
  if (!exclusion && ((student.enrollmentStatus && student.enrollmentStatus !== "active") ||
      !session.isActive || !term.isActive)) return false;
  const classId = exclusion?.classId ?? student.classId;
  const [klass, release, issued] = await Promise.all([
    ctx.db.get(classId),
    publicationFor(ctx, { schoolId, sessionId: session._id, termId: term._id, classId }).catch(error => {
      if (!(error instanceof ConvexError)) throw error;
      return null;
    }),
    resolveStudentTermIssuedReports(ctx, {
      studentId: student._id, sessionId: session._id, termId: term._id,
      expectedSchoolId: schoolId, expectedClassId: classId,
    }),
  ]);
  if (!klass || klass.schoolId !== schoolId || !release || issued.status === "conflict") return false;
  if (exclusion) return release.excludedCount > 0 && exclusionFrozenFor(exclusion, release);
  return !klass.isArchived && student.createdAt > release.releasedAt;
}

// Only the precise enrollment ambiguity is safe to present as a review state.
// Other failures keep the existing fail-closed behavior and reveal no report.
async function resolvePortalSelectionForWorkspace(ctx: QueryCtx, args: {
  studentId: Id<"students">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; releaseKind?: ReportReleaseKind;
}) {
  try {
    return { selection: await resolveAuthorizedPortalReportSelection(ctx, args), needsReview: false };
  } catch (error) {
    return { selection: null, needsReview: error instanceof ConvexError && error.data === "Enrollment history requires review" };
  }
}

async function publishedHistoryEntry(ctx: QueryCtx, schoolId: Id<"schools">, studentId: Id<"students">, sessionId: Id<"academicSessions">, termId: Id<"academicTerms">, releaseKind?: ReportReleaseKind): Promise<Infer<typeof portalHistoryItemValidator> | null> {
  const resolution = await resolvePortalSelectionForWorkspace(ctx, { studentId, sessionId, termId, releaseKind });
  const selection = resolution.selection;
  if (!selection || resolution.needsReview) return null;
  const midterm = releaseKind === "midterm_ca";
  const href = buildPortalHref("/report-cards", { studentId, sessionId, termId, resultKind: "end_of_term", ...(midterm ? { releaseKind } : {}) });
  if (selection.mode === "narrative") {
    if (midterm || !selection.issued || selection.issued.schoolId !== schoolId) return null;
    const snapshot = selection.issued.snapshot;
    return { resultKind: "end_of_term", mode: "narrative", issued: true, sessionId, termId,
      sessionName: snapshot.sessionName, termName: snapshot.termName, classId: selection.classId,
      className: snapshot.className, generatedAt: selection.issued.issuedAt, href, note: null };
  }
  const report = midterm
    ? await getReleasedStudentReportCard(ctx, { schoolId, studentId, sessionId, termId, classId: selection.classId, releaseKind })
    : await releasedPortalReport(ctx, schoolId, studentId, sessionId, termId);
  if (!report || report.classId !== selection.classId) return null;
  return { resultKind: "end_of_term", mode: "graded", issued: true, sessionId, termId,
    ...(midterm ? { releaseKind, excludesFinalExam: true, reportTitle: report.reportTitle } : {}),
    sessionName: report.sessionName, termName: report.termName, classId: report.classId, className: report.className,
    generatedAt: report.generatedAt, totalSubjects: report.summary.totalSubjects,
    recordedSubjects: report.summary.recordedSubjects, pendingSubjects: report.summary.pendingSubjects,
    averageScore: report.summary.averageScore, totalScore: report.summary.totalScore,
    resultCalculationMode: report.resultCalculationMode, href, note: null };
}

export const listResultSessions = query({
  args: { studentId: v.id("students"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(v.object({ sessionId: v.id("academicSessions"), name: v.string() })),
  handler: async (ctx, args) => {
    const { schoolId } = await resolvePortalStudentContext(ctx, args);
    if (args.paginationOpts.numItems < 1 || args.paginationOpts.numItems > 20) throw new ConvexError("Invalid page size");
    const result = await ctx.db.query("academicSessions").withIndex("by_schoolId_and_startDate", q => q.eq("schoolId", schoolId))
      .order("desc").paginate(args.paginationOpts);
    return { ...result, page: result.page.map(session => ({ sessionId: session._id, name: session.name })) };
  },
});

export const listSessionResults = query({
  args: { studentId: v.id("students"), sessionId: v.id("academicSessions"), resultKind: v.literal("end_of_term"), paginationOpts: paginationOptsValidator, releaseKind: v.optional(releaseKindValidator) },
  returns: paginationResultValidator(portalHistoryItemValidator),
  handler: async (ctx, args) => {
    const { schoolId } = await resolvePortalStudentContext(ctx, args);
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.schoolId !== schoolId) throw new ConvexError("Invalid session");
    if (args.paginationOpts.numItems < 1 || args.paginationOpts.numItems > 6) throw new ConvexError("Invalid page size");
    // Page terms by academic startDate descending (by_session lacks startDate, so
    // by_school_and_start_date preserves academic-date order across later backfills).
    const result = await ctx.db
      .query("academicTerms")
      .withIndex("by_school_and_start_date", (q) => q.eq("schoolId", schoolId))
      .filter((q) => q.eq(q.field("sessionId"), session._id))
      .order("desc")
      .paginate(args.paginationOpts);
    const entries = await Promise.all(
      result.page.map((term) =>
        term.schoolId === schoolId
          ? publishedHistoryEntry(ctx, schoolId, args.studentId, session._id, term._id, args.releaseKind)
          : Promise.resolve(null),
      ),
    );
    const page = entries.filter(
      (entry): entry is Infer<typeof portalHistoryItemValidator> => entry !== null,
    );
    return { ...result, page };
  },
});

async function activeResultReminderNotification(
  ctx: QueryCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
    termName: string;
    sessionName: string;
    href: string;
  },
): Promise<Infer<typeof portalNotificationValidator> | null> {
  const reminder = await ctx.db
    .query("resultReminderNotices")
    .withIndex("by_school_term_student", (q) =>
      q
        .eq("schoolId", args.schoolId)
        .eq("sessionId", args.sessionId)
        .eq("termId", args.termId)
        .eq("studentId", args.studentId),
    )
    .unique();
  if (!reminder || reminder.clearedAt !== undefined) return null;
  const receipts = await ctx.db
    .query("resultViewReceipts")
    .withIndex("by_school_term_student_viewer", (q) =>
      q
        .eq("schoolId", args.schoolId)
        .eq("sessionId", args.sessionId)
        .eq("termId", args.termId)
        .eq("studentId", args.studentId),
    )
    .take(20);
  if (receipts.some((receipt) => receipt.viewerRole === "parent")) return null;
  return {
    id: `result-reminder-${reminder._id}`,
    title: "Quick reminder: report card available",
    body: `Your child's report card for ${args.termName}, ${args.sessionName} is ready to view.`,
    tone: "warning",
    href: args.href,
  };
}

export const getWorkspaceData = query({
  args: {
    studentId: v.optional(v.union(v.id("students"), v.null())),
    sessionId: v.optional(v.union(v.id("academicSessions"), v.null())),
    termId: v.optional(v.union(v.id("academicTerms"), v.null())),
    resultKind: v.optional(v.literal("end_of_term")),
    historyLimit: v.optional(v.number()),
    omitAcademicContent: v.optional(v.literal(true)),
    now: v.optional(v.number()),
  },
  returns: portalWorkspaceDataValidator,
  handler: async (ctx, args) => {
    const portalAuth = await resolvePortalMemberships(ctx);
    const studentRows = await getAccessibleStudentsAcrossPortalMemberships(ctx, portalAuth);
    const selectedStudentRow =
      args.studentId === undefined || args.studentId === null
        ? studentRows[0] ?? null
        : studentRows.find((entry) => String(entry.student._id) === String(args.studentId)) ?? null;

    if (
      (args.studentId !== undefined && args.studentId !== null) &&
      !selectedStudentRow
    ) {
      throw new ConvexError("Student not found");
    }

    const fallbackMembership = portalAuth.memberships.find(entry => entry.isDefaultBranch) ?? portalAuth.memberships[0];
    const selectedMembership = selectedStudentRow?.portalMembership ?? fallbackMembership;
    const portalRole = selectedMembership.role;
    const userId = selectedMembership.user._id;
    const schoolId = selectedStudentRow?.student.schoolId ?? selectedMembership.user.schoolId;
    const school = selectedStudentRow?.school ?? (await ctx.db.get(schoolId));
    if (!school) {
      throw new ConvexError("School not found");
    }

    // Explicit IDs use point reads. School-wide term counts do not gate a
    // student's issued card or its older history.
    const eventTime = args.now;
    if (eventTime !== undefined) validateEventTime(eventTime);
    const [requestedTerm, requestedSession, activeSessions, activeTerms, notificationSetting] = await Promise.all([
      args.termId ? ctx.db.get(args.termId) : Promise.resolve(null),
      args.sessionId ? ctx.db.get(args.sessionId) : Promise.resolve(null),
      ctx.db.query("academicSessions").withIndex("by_school_active", q => q.eq("schoolId", schoolId).eq("isActive", true)).take(2),
      ctx.db.query("academicTerms").withIndex("by_school_active", q => q.eq("schoolId", schoolId).eq("isActive", true)).take(64),
      args.omitAcademicContent ? null : resolveDomainSetting(ctx, schoolId, "notification_preferences"),
    ]);
    if ((args.termId && (!requestedTerm || requestedTerm.schoolId !== schoolId)) ||
        (args.sessionId && (!requestedSession || requestedSession.schoolId !== schoolId)) ||
        (requestedTerm && requestedSession && requestedTerm.sessionId !== requestedSession._id)) {
      throw new ConvexError("Invalid session or term");
    }
    const recentSessions = activeSessions.length ? [] : await ctx.db.query("academicSessions")
      .withIndex("by_school", q => q.eq("schoolId", schoolId)).order("desc").take(32);
    const activeSession = activeSessions.find(session => !session.isArchived) ??
      sortNewestFirst(recentSessions.filter(session => !session.isArchived))[0] ?? null;
    const selectedSession = requestedTerm
      ? requestedSession ?? (activeSession?._id === requestedTerm.sessionId ? activeSession : await ctx.db.get(requestedTerm.sessionId))
      : requestedSession ?? activeSession;
    if (selectedSession && selectedSession.schoolId !== schoolId) throw new ConvexError("Invalid session or term");
    const [sessionTerms, separateActiveTerms] = await Promise.all([
      selectedSession && !requestedTerm
        ? ctx.db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", selectedSession._id)).take(64)
        : [],
      activeSession && (requestedTerm || activeSession._id !== selectedSession?._id)
        ? ctx.db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", activeSession._id)).take(64)
        : null,
    ]);
    const pickTerm = (sessionId: Id<"academicSessions"> | undefined, fallback: typeof sessionTerms) =>
      activeTerms.find(term => term.sessionId === sessionId) ??
      sortNewestFirst(fallback)[0] ?? null;
    const selectedTerm = requestedTerm ?? pickTerm(selectedSession?._id, sessionTerms);
    const activeTerm = pickTerm(activeSession?._id, separateActiveTerms ?? sessionTerms);
    const selectedSessionId = selectedSession?._id ?? null;
    const selectedTermId = selectedTerm?._id ?? null;
    const notificationPreferences =
      notificationSetting?.value ?? {
        showReportUpdates: true,
        showTeacherComments: true,
        showUpcomingEvents: true,
      };

    const selectedStudent = selectedStudentRow
      ? selectedStudentRow.student
      : null;
    const selectedStudentId = selectedStudent ? selectedStudent._id : null;

    const normalizedStudents = await Promise.all(
      studentRows.map(async ({ student, relationship, school: studentSchool, schoolLogoUrl, className }) => {
        const [studentUser, photoUrl] = await Promise.all([
          ctx.db.get(student.userId),
          getSafeReportImageUrl(ctx, student.photoStorageId),
        ]);

        const studentUserRecord = studentUser as
          | {
              schoolId?: Id<"schools">;
              isArchived?: boolean;
              name?: string | null;
              firstName?: string | null;
              lastName?: string | null;
            }
          | null;

        if (
          !studentUserRecord ||
          studentUserRecord.schoolId !== student.schoolId ||
          (studentUserRecord.isArchived && (student.enrollmentStatus ?? "active") === "active")
        ) {
          return null;
        }

        const studentName = getReadableUserName(studentUserRecord as any);
        return {
          studentId: student._id,
          userId: student.userId,
          name: studentName.displayName || "Unnamed Student",
          admissionNumber: student.admissionNumber,
          classId: student.classId,
          className,
          schoolId: student.schoolId,
          schoolName: normalizeHumanName(studentSchool.name),
          schoolLogoUrl,
          relationship,
          photoUrl,
          isActive: selectedStudentId
            ? String(selectedStudentId) === String(student._id)
            : false,
          enrollmentState: isCurrentEnrollment(student) ? "active" as const : "historical" as const,
        };
      })
    );

    const students = normalizedStudents.filter(
      (student): student is NonNullable<typeof student> => student !== null
    );

    const context = {
      school: {
        id: school._id,
        name: normalizeHumanName(school.name),
        logoUrl: selectedStudentRow ? selectedStudentRow.schoolLogoUrl : await getSafeReportImageUrl(ctx, school.logoStorageId),
        theme: { primaryColor: "#020617", accentColor: "#2563eb" },
      },
      viewer: {
        userId,
        name: getReadableUserName(selectedMembership.user).displayName || "Portal user",
        role: portalRole,
        schoolId,
      },
      students,
      selectedStudentId,
      selectedSessionId,
      selectedTermId,
      selectedStudent: students.find(student => student.studentId === selectedStudentId) ?? null,
      activeSession: activeSession ? { id: activeSession._id, name: normalizeHumanName(activeSession.name) } : null,
      activeTerm: activeTerm ? { id: activeTerm._id, name: normalizeHumanName(activeTerm.name) } : null,
      selectedResultKind: "end_of_term" as const,
    };
    if (args.omitAcademicContent) return {
      ...context,
      selectedReportCard: null,
      selectedResultState: null,
      selectedReportMode: null,
      selectedReportNeedsReview: false,
      selectedNarrativeReport: null,
      history: [],
      notifications: [],
    };

    // The reporting family is selected before reading a graded payload. A
    // narrative period without an issued snapshot cannot borrow a graded card.
    const selectedResolution = selectedStudent && selectedSessionId && selectedTermId
      ? await resolvePortalSelectionForWorkspace(ctx, {
          studentId: selectedStudent._id, sessionId: selectedSessionId, termId: selectedTermId,
        })
      : { selection: null, needsReview: false };
    const selectedSelection = selectedResolution.selection;
    const selectedReportMode = selectedSelection?.mode ?? null;
    const selectedNarrativeReport = selectedSelection?.mode === "narrative" && selectedSelection.issued
      ? { snapshot: selectedSelection.issued.snapshot, issuedAt: selectedSelection.issued.issuedAt }
      : null;
    const selectedReportCard = selectedStudent && selectedSessionId && selectedTermId && selectedReportMode === "graded"
      ? await releasedPortalReport(ctx, schoolId, selectedStudent._id, selectedSessionId, selectedTermId)
      : null;
    const noEligibleRecord = selectedReportMode === "graded" && !selectedReportCard && selectedStudent && selectedSession && selectedTerm
      ? await hasReleasedTupleWithoutEligibleRecord(ctx, schoolId, selectedStudent, selectedSession, selectedTerm)
      : false;
    let revoked = false;
    if (selectedSelection?.mode === "graded" && !selectedReportCard && !noEligibleRecord && selectedSessionId && selectedTermId) {
      // The authorized period selection already verified the student's class.
      // A scheduled retry must not change anything the family can see.
      const tuple = { schoolId, sessionId: selectedSessionId, termId: selectedTermId, classId: selectedSelection.classId };
      try {
        revoked = !(await publicationFor(ctx, tuple)) && Boolean(await latestRevokedPublicationFor(ctx, tuple));
      } catch (error) {
        if (!(error instanceof ConvexError)) throw error;
      }
    }
    const selectedResultState = selectedReportCard || selectedNarrativeReport ? "released" as const
      : revoked ? "revoked" as const
      : noEligibleRecord || !selectedStudent || !selectedSessionId || !selectedTermId
        ? "no_eligible_record" as const : "withheld" as const;

    const historyLimit = Number.isFinite(args.historyLimit) ? Math.max(1, Math.min(Math.floor(args.historyLimit!), 12)) : 4;
    // Scan a bounded window of issued narrative snapshots and released graded
    // inclusions. Neither live scores nor unreleased graded issues enter history.
    const history: Array<Infer<typeof portalHistoryItemValidator>> = [];
    const notifications: Array<{
      id: string;
      title: string;
      body: string;
      tone: "info" | "success" | "warning";
      href: string | null;
    }> = [];
    if (selectedStudent) {
      const narrativeIssuesPromise = ctx.db.query("issuedNarrativeReports")
        .withIndex("by_studentId_and_sessionId_and_termId", q => q.eq("studentId", selectedStudent._id))
        .order("desc").take(48);
      const tuples = new Map<string, { sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; at: number; noticeId?: string }>();
      const inclusions = ctx.db.query("classResultPublicationStudents")
        .withIndex("by_school_and_student_and_released_at", q => q
          .eq("schoolId", schoolId).eq("studentId", selectedStudent._id)).order("desc");
      // Memoize db.get across inclusions so repeated publicationId/exclusionId lookups reuse one read.
      const dbGetCache = new Map<string, Promise<unknown>>();
      const memoizedDb = new Proxy(ctx.db, {
        get(target, prop, receiver) {
          if (prop === "get") {
            return (...getArgs: unknown[]) => {
              const key = getArgs.length === 2
                ? `${String(getArgs[0])}:${String(getArgs[1])}`
                : String(getArgs[0]);
              let pending = dbGetCache.get(key);
              if (!pending) {
                pending = (target.get as (...a: unknown[]) => Promise<unknown>).apply(target, getArgs);
                dbGetCache.set(key, pending);
              }
              return pending;
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const memoCtx: QueryCtx = { ...ctx, db: memoizedDb };
      let scanned = 0;
      for await (const row of inclusions) {
        if (++scanned > 512 || tuples.size === 48) break;
        const publication = await releaseForInclusion(memoCtx, row);
        if (!isReleasedPublication(publication) || publication?.releaseKind === "midterm_ca") continue;
        const key = `${row.sessionId}:${row.termId}`;
        if (!tuples.has(key)) tuples.set(key, {
          sessionId: row.sessionId, termId: row.termId, at: row.releasedAt,
          noticeId: row.individualRelease?.notifyFamily ? `report-available-${row._id}` : undefined,
        });
      }
      const narrativeIssues = await narrativeIssuesPromise;
      for (const row of narrativeIssues) if (row.schoolId === schoolId) {
        const key = `${row.sessionId}:${row.termId}`;
        if (!tuples.has(key)) tuples.set(key, { sessionId: row.sessionId, termId: row.termId, at: row.issuedAt });
      }
      const sortedTuples = [...tuples.values()].sort((a, b) => b.at - a.at);
      const resolveTuple = async (tuple: (typeof sortedTuples)[number]) => {
        const resolution = await resolvePortalSelectionForWorkspace(ctx, {
          studentId: selectedStudent._id, sessionId: tuple.sessionId, termId: tuple.termId,
        });
        const selection = resolution.selection;
        if (!selection || resolution.needsReview) return null;
        const href = buildPortalHref("/report-cards", {
          studentId: String(selectedStudent._id), sessionId: String(tuple.sessionId), termId: String(tuple.termId),
        });
        if (selection.mode === "narrative") {
          if (!selection.issued || selection.issued.schoolId !== schoolId) return null;
          const snapshot = selection.issued.snapshot;
          const tupleNotices: typeof notifications = [];
          if (notificationPreferences.showReportUpdates && portalRole === "parent") {
            const reminderNotice = await activeResultReminderNotification(ctx, {
              schoolId,
              studentId: selectedStudent._id,
              sessionId: tuple.sessionId,
              termId: tuple.termId,
              termName: snapshot.termName,
              sessionName: snapshot.sessionName,
              href,
            });
            if (reminderNotice) tupleNotices.push(reminderNotice);
          }
          return {
            item: {
              resultKind: "end_of_term" as const, mode: "narrative" as const, issued: true,
              sessionId: tuple.sessionId, termId: tuple.termId,
              sessionName: snapshot.sessionName, termName: snapshot.termName, classId: selection.classId,
              className: snapshot.className, generatedAt: selection.issued.issuedAt, href, note: null,
            },
            notices: tupleNotices,
          };
        }
        const reportCard = selectedSessionId === tuple.sessionId && selectedTermId === tuple.termId
          ? selectedReportCard
          : await releasedPortalReport(ctx, schoolId, selectedStudent._id, tuple.sessionId, tuple.termId);
        if (!reportCard || reportCard.classId !== selection.classId) return null;
        const tupleNotices: typeof notifications = [];
        if (tuple.noticeId && notificationPreferences.showReportUpdates) {
          tupleNotices.push({
            id: tuple.noticeId, title: "Report card is available",
            body: `Open the report card for ${reportCard.termName}, ${reportCard.sessionName}.`, tone: "success", href,
          });
        }
        if (notificationPreferences.showReportUpdates && portalRole === "parent") {
          const reminderNotice = await activeResultReminderNotification(ctx, {
            schoolId,
            studentId: selectedStudent._id,
            sessionId: tuple.sessionId,
            termId: tuple.termId,
            termName: reportCard.termName,
            sessionName: reportCard.sessionName,
            href,
          });
          if (reminderNotice) tupleNotices.push(reminderNotice);
        }
        return {
          item: {
            resultKind: "end_of_term" as const, mode: "graded" as const, issued: true,
            sessionId: tuple.sessionId, termId: tuple.termId,
            sessionName: reportCard.sessionName, termName: reportCard.termName,
            classId: reportCard.classId, className: reportCard.className, generatedAt: reportCard.generatedAt,
            totalSubjects: reportCard.summary.totalSubjects, recordedSubjects: reportCard.summary.recordedSubjects,
            pendingSubjects: reportCard.summary.pendingSubjects, averageScore: reportCard.summary.averageScore,
            totalScore: reportCard.summary.totalScore, resultCalculationMode: reportCard.resultCalculationMode,
            href, note: null,
          },
          notices: tupleNotices,
        };
      };

      let tupleIndex = 0;
      while (history.length < historyLimit && tupleIndex < sortedTuples.length) {
        const batchSize = Math.min(historyLimit - history.length, 6, sortedTuples.length - tupleIndex);
        const batch = sortedTuples.slice(tupleIndex, tupleIndex + batchSize);
        tupleIndex += batch.length;
        const resolvedBatch = await Promise.all(batch.map(resolveTuple));
        for (const resolved of resolvedBatch) {
          if (history.length >= historyLimit) break;
          if (!resolved) continue;
          history.push(resolved.item);
          notifications.push(...resolved.notices);
        }
      }
    }

    if (selectedReportCard) {
      if (
        notificationPreferences.showReportUpdates &&
        selectedReportCard.student.nextTermBegins
      ) {
        notifications.push({
          id: `next-term-${selectedReportCard.student._id}`,
          title: "Next term date is available",
          body: `The next term begins on ${formatDateLabel(
            selectedReportCard.student.nextTermBegins
          )}.`,
          tone: "success",
          href: buildPortalHref("/report-cards", {
            studentId: String(selectedStudentId),
            sessionId: String(selectedSessionId ?? ""),
            termId: String(selectedTermId ?? ""),
          }),
        });
      }

      if (
        notificationPreferences.showTeacherComments &&
        (selectedReportCard.classTeacherComment || selectedReportCard.headTeacherComment)
      ) {
        notifications.push({
          id: `comment-${selectedReportCard.student._id}`,
          title: "A class comment is attached",
          body: "Open the report card to read the latest teacher feedback.",
          tone: "info",
          href: buildPortalHref("/report-cards", {
            studentId: String(selectedStudentId),
            sessionId: String(selectedSessionId ?? ""),
            termId: String(selectedTermId ?? ""),
          }),
        });
      }
    }

    // Existing clients can still request notices in the workspace response.
    if (selectedStudent && isCurrentEnrollment(selectedStudent) && notificationPreferences.showUpcomingEvents && eventTime !== undefined) {
      notifications.push(...await upcomingPortalEvents(ctx, schoolId, selectedStudent._id, eventTime));
    }

    if (selectedStudent && portalRole === "parent" && isCurrentEnrollment(selectedStudent)) {
      const notices = await ctx.db.query("gateParentNotices")
        .withIndex("by_school_student_recipient_and_captured_at", q =>
          q.eq("schoolId", schoolId).eq("studentId", selectedStudent._id).eq("recipientUserId", userId))
        .order("desc").take(12);
      const dateTime = new Intl.DateTimeFormat("en-NG", {
        timeZone: school.timezone || DEFAULT_SCHOOL_TIMEZONE, dateStyle: "medium", timeStyle: "short",
      });
      notifications.unshift(...notices.map(notice => ({
        id: `gate-${notice._id}`,
        title: notice.direction === "in" ? "Arrival recorded" : "Departure recorded",
        body: dateTime.format(notice.capturedAt),
        tone: "info" as const,
        href: null,
      })));
    }

    if (notifications.length === 0) {
      notifications.push({
        id: "portal-intro",
        title: "Academic updates will appear here",
        body: "Use the report card and result history views to track performance once the school publishes results.",
        tone: "info",
        href: null,
      });
    }

    return {
      ...context,
      selectedReportCard,
      selectedResultState,
      selectedReportMode,
      selectedReportNeedsReview: selectedResolution.needsReview,
      selectedNarrativeReport,
      history,
      notifications,
    };
  },
});

export const getBillingData = query({
  args: {
    studentId: v.optional(v.union(v.id("students"), v.null())),
  },
  returns: portalBillingDataValidator,
  handler: async (ctx, args) => {
    const portalAuth = await resolvePortalMemberships(ctx);
    const accessibleStudentRows = await getAccessibleStudentsWithSchools(ctx, portalAuth);
    const selectedStudentRow =
      args.studentId === undefined || args.studentId === null
        ? accessibleStudentRows[0] ?? null
        : accessibleStudentRows.find(
            (entry) => String(entry.student._id) === String(args.studentId)
          ) ?? null;

    if (
      args.studentId !== undefined &&
      args.studentId !== null &&
      !selectedStudentRow
    ) {
      throw new ConvexError("Student not found");
    }

    const fallbackMembership = portalAuth.memberships.find(entry => entry.isDefaultBranch) ?? portalAuth.memberships[0];
    const schoolId = selectedStudentRow?.student.schoolId ?? fallbackMembership.user.schoolId;
    const school = selectedStudentRow?.school ?? (await ctx.db.get(schoolId));
    if (!school) {
      throw new ConvexError("School not found");
    }

    const [settingsRecord, commercialRouting] = await Promise.all([
      ctx.db
        .query("schoolBillingSettings")
        .withIndex("by_school", (q: any) => q.eq("schoolId", schoolId))
        .unique(),
      resolveEffectiveSchoolRouting(ctx, schoolId),
    ]);

    const householdInvoices = (
      await Promise.all(
        accessibleStudentRows.filter(({ student }) => student.schoolId === schoolId).map(({ student }) =>
          ctx.db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", student._id)).collect()
        )
      )
    )
      .flat()
      .filter((invoice: any) => String(invoice.schoolId) === String(schoolId));

    const selectedStudentId = selectedStudentRow?.student._id ?? null;
    const selectedAccessibleStudentIds = new Set(
      accessibleStudentRows.map((entry) => String(entry.student._id))
    );
    const filteredHouseholdInvoices = householdInvoices.filter((invoice: any) =>
      selectedAccessibleStudentIds.has(String(invoice.studentId))
    );
    const selectedStudentInvoices = selectedStudentId
      ? filteredHouseholdInvoices.filter(
          (invoice: any) => String(invoice.studentId) === String(selectedStudentId)
        )
      : [];

    const invoicePaymentGroups = await Promise.all(
      selectedStudentInvoices.map(async (invoice) => {
        const invoicePayments = await ctx.db
          .query("billingPayments")
          .withIndex("by_invoice", (q: any) => q.eq("invoiceId", invoice._id))
          .collect();

        return Promise.all(invoicePayments.filter(payment => payment.schoolId === invoice.schoolId)
          .map(async payment => ({ invoice, payment, status: await receiptStatus(ctx, payment) })));
      })
    );

    const payments = invoicePaymentGroups
      .flat()
      .sort((left, right) => right.payment.receivedAt - left.payment.receivedAt)
      .map(({ invoice, payment, status }) => ({
        paymentId: payment._id,
        invoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        reference: payment.reference,
        gatewayReference: payment.gatewayReference ?? null,
        provider: payment.provider ?? null,
        paymentMethod: payment.paymentMethod,
        fundingSource: payment.fundingSource,
        amountApplied: payment.amountApplied,
        amountReceived: payment.amountReceived,
        allocationSplit: payment.allocationSplit,
        grossAmountKobo: payment.grossAmountKobo ?? null,
        portalServiceFeeKobo: payment.portalServiceFeeKobo ?? null,
        meloSaasFeeKobo: payment.meloSaasFeeKobo ?? null,
        meloConvenienceFeeKobo: payment.meloConvenienceFeeKobo ?? null,
        routingMode: payment.routingMode ?? null,
        status,
        reconciliationStatus: payment.reconciliationStatus,
        receivedAt: payment.receivedAt,
        notes: payment.notes ?? null,
      }));

    const invoices = [...selectedStudentInvoices]
      .sort((left, right) => right.issuedAt - left.issuedAt)
      .map(invoice => ({
        invoiceId: invoice._id,
        paymentInstructions: invoicePaymentInstructions(invoice),
        studentId: invoice.studentId,
        invoiceNumber: invoice.invoiceNumber,
        feePlanName: invoice.feePlanNameSnapshot,
        currency: invoice.currency,
        subtotal: invoice.subtotal,
        totalAmount: invoice.totalAmount,
        amountPaid: invoice.amountPaid,
        balanceDue: invoice.balanceDue,
        waiverAmount: invoice.waiverAmount,
        discountAmount: invoice.discountAmount,
        dueDate: invoice.dueDate,
        issuedAt: invoice.issuedAt,
        status: invoice.status,
        canPayOnline: !invoice.manualOutstandingFee && isOnlineCheckoutOffered({
          allowOnlinePayments: Boolean(settingsRecord?.allowOnlinePayments),
          invoice: { balanceDue: invoice.balanceDue, status: invoice.status },
        }),
        lineItems: invoice.lineItems.map(({ id, label, amount, category, order, isOptional, isSelected }) => ({
          id, label, amount, category, order, isOptional: Boolean(isOptional), isSelected: !isOptional || isSelected !== false,
        })),
        notes: invoice.notes ?? null,
      }));

    const summarizeInvoices = (entries: Doc<"studentInvoices">[]) => {
      const billable = entries.filter(invoice => invoice.status !== "cancelled" && invoice.status !== "draft");
      return {
        invoiceCount: entries.length,
        totalInvoiced: minorToNaira(billable.reduce((sum, invoice) => sum + nairaToMinor(invoice.totalAmount), 0)),
        totalPaid: minorToNaira(billable.reduce((sum, invoice) => sum + nairaToMinor(invoice.amountPaid), 0)),
        outstandingBalance: minorToNaira(billable.reduce((sum, invoice) => sum + nairaToMinor(invoice.balanceDue), 0)),
      };
    };

    return {
      selectedStudentId,
      school: {
        id: school._id,
        name: school.name,
      },
      settings: {
        allowOnlinePayments: Boolean(settingsRecord?.allowOnlinePayments),
        preferredProvider: settingsRecord?.preferredProvider ?? null,
        defaultCurrency: settingsRecord?.defaultCurrency ?? "NGN",
        allowPartialPayments: commercialRouting.allowPartialPayments,
        routingMode: commercialRouting.routingMode,
        oldestFirstReviewAvailable: selectedStudentRow?.portalMembership.role === "parent" && commercialRouting.routingMode === "mode_b_split" &&
          resolveSchoolModuleFeatures(school.features).collectionsV2,
        oldestFirstRequired: oldestFirstPaymentsEnabled() && selectedStudentRow?.portalMembership.role === "parent" &&
          commercialRouting.routingMode === "mode_b_split" && resolveSchoolModuleFeatures(school.features).collectionsV2,
      },
      householdSummary: {
        studentCount: accessibleStudentRows.length,
        ...summarizeInvoices(filteredHouseholdInvoices),
      },
      studentSummary: summarizeInvoices(selectedStudentInvoices),
      invoices,
      payments,
    };
  },
});

export const togglePortalInvoiceOptionalItem = mutation({
  args: optionalInvoiceSelectionArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await resolvePortalMemberships(ctx);
    const invoice = await ctx.db.get("studentInvoices", args.invoiceId);
    const access = invoice && (await getPortalStudentAccess(ctx, auth)).find(({ student, portalMembership }) =>
      portalMembership.role === "parent" && portalMembership.user.schoolId === invoice.schoolId &&
      student._id === invoice.studentId && student.schoolId === invoice.schoolId);
    if (!invoice || !access) throw new ConvexError("Bill not found.");

    await updateOptionalInvoiceSelection(ctx, invoice, args, {
      role: "parent", userId: access.portalMembership.user._id,
      personId: auth.canonicalPersonId ?? undefined, membershipId: access.portalMembership.membershipId ?? undefined,
    });
    return null;
  },
});

export const getOwnPaymentReturn = query({
  // A new subscription key on reconnect keeps the client from reusing cached payment evidence.
  args: { reference: v.string(), accountId: v.string(), readKey: v.optional(v.string()) },
  handler: async (ctx, { reference: value, accountId }) => {
    const reference = value.trim();
    const identity = await ctx.auth.getUserIdentity();
    if (!reference || reference.length > 200 || !identity || identity.subject !== accountId) return null;
    try {
      const auth = await resolvePortalMemberships(ctx);
      const [attempt, duplicate] = await ctx.db.query("billingPaymentAttempts").withIndex("by_reference", q =>
        q.eq("reference", reference)).take(2);
      if (!attempt || duplicate || attempt.provider !== "paystack") return null;
      const invoice = await ctx.db.get("studentInvoices", attempt.invoiceId);
      if (!invoice || invoice.schoolId !== attempt.schoolId || invoice.currency !== attempt.currency) return null;
      const access = (await getPortalStudentAccess(ctx, auth)).find(row => row.student._id === invoice.studentId &&
        row.student.schoolId === invoice.schoolId && row.portalMembership.user.schoolId === invoice.schoolId);
      if (!access) return null;
      const [school, student] = await Promise.all([ctx.db.get("schools", invoice.schoolId), ctx.db.get("users", access.student.userId)]);
      if (!school || school.status !== "active") return null;
      const bill = { studentId: invoice.studentId, studentName: student?.schoolId === school._id ? getReadableUserName(student).displayName : null,
        schoolName: school.name, invoiceNumber: invoice.invoiceNumber, billName: invoice.feePlanNameSnapshot,
        currency: invoice.currency, test: attempt.providerMode === "test" };
      const neutral = { bill, state: attempt.paymentId || attempt.status === "manual_attention_needed"
        ? "not_confirmed" as const : "pending" as const, receipt: null, balanceMinor: null };
      if (!attempt.providerMode || attempt.gatewayReference !== reference || !await matchesPortalCheckoutPeriod(ctx, attempt, invoice)) return neutral;
      if (!attempt.paymentId && attempt.oldestFirstReview) {
        const transfer = await unmatchedBySettlement(ctx, school._id, "paystack", attempt.providerMode, reference);
        const evidence = transfer && await ctx.db.get("paymentGatewayEvents", transfer.gatewayEventId);
        if (transfer && !transfer.resolution && transfer.currency === attempt.currency && transfer.amountMinor === attempt.grossAmountKobo &&
            !transfer.modeBMismatchReason && evidence?.signatureValid && evidence.verificationStatus === "verified" &&
            evidence.schoolId === school._id && evidence.reference === reference && evidence.provider === "paystack" && evidence.providerMode === attempt.providerMode) {
          return { ...neutral, state: "verified_unapplied" as const };
        }
      }
      if (!attempt.paymentId) {
        const resumeCheckout = access.portalMembership.role === "parent" && attempt.oldestFirstReview
          ? await resumableOldestFirstCheckout(ctx, attempt, access.portalMembership.user._id) : null;
        return { ...neutral, resumeCheckout };
      }
      const [payment, entries] = await Promise.all([
        ctx.db.get("billingPayments", attempt.paymentId),
        ctx.db.query("ledgerEntries").withIndex("by_school_and_provider_and_external_settlement_ref", q =>
          q.eq("schoolId", school._id).eq("provider", "paystack").eq("externalSettlementRef", reference)).take(2),
      ]);
      const [entry] = entries;
      if (entries.length !== 1 || entry.kind !== "payment" || entry.fundingSource !== "family" || entry.supersedesEntryId ||
          entry.studentId !== invoice.studentId || entry.invoiceId !== invoice._id || entry.currency !== invoice.currency ||
          entry.providerMode !== attempt.providerMode || entry.paymentId !== attempt.paymentId ||
          !payment || payment.schoolId !== school._id || payment.invoiceId !== invoice._id || payment.provider !== "paystack" ||
          payment.gatewayReference !== reference || payment.fundingSource !== "family" || payment.paymentMethod !== "online" ||
          entry.receiptNumber !== reference || payment.reference !== reference || !entry.effect ||
          nairaToMinor(payment.amountReceived) !== entry.amountMinor || nairaToMinor(payment.amountApplied) !== entry.effect.paidMinor ||
          (payment.status !== "successful" && payment.status !== "reconciled")) return neutral;
      const [reversals, refunds] = await Promise.all([
        ctx.db.query("ledgerEntries").withIndex("by_payment_id_and_kind", q => q.eq("paymentId", payment._id).eq("kind", "reversal")).take(2),
        paymentRefundTotals(ctx, entry),
      ]);
      if (reversals.length > 1 || (reversals[0] && (reversals[0].schoolId !== school._id || reversals[0].reversesEntryId !== entry._id))) return neutral;
      const allocations = entry.allocationSplit;
      if (attempt.oldestFirstReview && (!allocations?.length || allocations.reduce((sum, row) => sum + row.amountMinor, 0) !== entry.effect.paidMinor ||
          JSON.stringify(allocations) !== JSON.stringify(payment.allocationSplit))) return neutral;
      const appliedMinor = entry.effect.paidMinor;
      const appliedRefund = refunds.refunded > refunds.unapplied;
      const balanceMinor = allocations && (allocations.length !== 1 || allocations[0].invoiceId !== invoice._id) ? null : nairaToMinor(invoice.balanceDue);
      const cleared = (!allocations || (allocations.length === 1 && allocations[0].invoiceId === invoice._id)) && entry.closingInvoiceVersion !== undefined &&
        entry.closingInvoiceVersion === invoice.ledgerVersion && invoice.lastPaymentId === payment._id &&
        invoice.status === "paid" && balanceMinor === 0 && appliedMinor > 0;
      return { bill, balanceMinor, receipt: appliedMinor > 0 ? {
        paymentId: payment._id, reference: entry.receiptNumber, appliedMinor, postedAt: entry.recordedAt, ...(allocations ? { allocations } : {}),
      } : null, state: reversals.length ? "reversed" as const : appliedRefund ? "refunded" as const : !appliedMinor ? "unapplied" as const :
        cleared ? "paid_in_full" as const : "applied" as const };
    } catch (error) {
      if (error instanceof ConvexError) return null;
      throw error;
    }
  },
});

export const resolvePortalInvoicePaymentContext = query({
  args: {
    invoiceId: v.id("studentInvoices"),
  },
  returns: portalInvoicePaymentContextValidator,
  handler: async (ctx, args) => {
    const portalAuth = await resolvePortalMemberships(ctx);

    const [invoice, accessibleStudentRows] = await Promise.all([
      ctx.db.get(args.invoiceId),
      getAccessibleStudentsAcrossPortalMemberships(ctx, portalAuth),
    ]);

    if (!invoice) {
      throw new ConvexError("Invoice not found");
    }

    const accessibleStudent = accessibleStudentRows.find(entry => entry.student._id === invoice.studentId && entry.school._id === invoice.schoolId);
    if (!accessibleStudent) throw new ConvexError("Invoice not found");

    const portalUserRecord = accessibleStudent.portalMembership.user;
    const payerEmail =
      typeof portalUserRecord?.email === "string" ? portalUserRecord.email.trim().toLowerCase() : "";
    const payerName = normalizeHumanName(
      getReadableUserName(portalUserRecord ?? { name: "Portal payer" }).displayName ||
        portalUserRecord?.name ||
        "Portal payer"
    );

    if (!payerEmail) {
      throw new ConvexError("A valid email address is required before online payment can start");
    }

    return {
      schoolId: invoice.schoolId,
      invoiceId: invoice._id,
      payerEmail,
      payerName,
      oldestFirstRequired: oldestFirstPaymentsEnabled() && accessibleStudent.portalMembership.role === "parent" &&
        resolveSchoolModuleFeatures(accessibleStudent.school.features).collectionsV2,
    };
  },
});
