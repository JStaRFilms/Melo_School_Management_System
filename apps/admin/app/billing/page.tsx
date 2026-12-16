"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection, type ClassContextDetails } from "@/ClassWorkspaceContext";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { ArrowRight, Banknote, ChevronRight, Link2, Search } from "lucide-react";
import { PageHeader, WorkspaceDialog, WorkspacePriority, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useMutation, useQuery } from "convex/react";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useDirtyForm, type DraftPayload } from "@school/shared/drafts";
import { PersistentFormDraftControls } from "@/components/drafts/PersistentFormDraftControls";
import { useDraftConnection } from "@/useDraftConnection";
import { usePersistentFormDraft } from "@/usePersistentFormDraft";
import { feePlanSignature, feePlanValidation } from "./fee-plan-validation";

import { BillingGuide } from "./components/BillingGuide";
import { BatchCancellation } from "./components/BatchCancellation";
import { BillingOverview } from "./components/BillingOverview";
import { BillingNoticeReview, type BillingNoticeScope } from "./components/BillingNoticeReview";
import { InvoiceDetails, isPayable, PaymentDetails, supportsSingleInvoicePayment } from "./components/BillingRecordDetails";
import { BillingTabs, type BillingTab } from "./components/BillingTabs";
import { FeePlanList } from "./components/FeePlanList";
import { InvoiceTable } from "./components/InvoiceTable";
import { OutstandingFeeReview } from "./components/OutstandingFeeReview";
import { DocumentedArrearsReview, SelectDocumentedArrears } from "./components/DocumentedArrearsReview";
import { SingleInvoiceCancellation } from "./components/SingleInvoiceCancellation";
import { OutstandingPaymentRecovery } from "./components/OutstandingPaymentRecovery";
import { PaymentAction } from "./components/PaymentAction";
import { ReverseManualPaymentDialog } from "./components/ReverseManualPaymentDialog";
import { PaymentTable } from "./components/PaymentTable";
import { PrintableFinanceModal } from "./components/PrintableFinanceModal";
import { SettingsPanel } from "./components/SettingsPanel";
import { StatementPreview } from "./components/StatementPreview";
import { TransferInstructionWorkspace } from "./components/TransferInstructionWorkspace";
import { WaiverApprovals, WaiverDecision } from "./components/WaiverApprovals";
import { WaiverRequest } from "./components/WaiverRequest";
import { AppliedReductionHistory, OwnReductionHistory, ReductionReversal } from "./components/ReductionHistory";
import { ReductionPolicySettings, SiblingPolicySettings } from "./components/ReductionPolicySettings";
import { SponsorCreditDetail, SponsorPaymentsWorkspace } from "./components/SponsorCredits";
import { SponsorDeposit } from "./components/SponsorDeposit";
import { BulkApplicationForm } from "./components/forms/BulkApplicationForm";
import { FeePlanForm } from "./components/forms/FeePlanForm";

// Hooks & Utils
import { useBillingActions } from "./hooks/useBillingActions";
import { useAuth } from "@/AuthProvider";
import { useAdminFeatures } from "@/AdminWorkspaceFrame";
import { useClassBillingPayments } from "./components/ClassBillingPayments";
import { CollectionsReadBoundary } from "./collections/collections-data";
import { useBillingData } from "./hooks/useBillingData";
import { useBillingSortPreferences } from "./hooks/useBillingSortPreferences";
import type { BillingSettingsDraft, DashboardFilters, FeePlanApplicationDraft, FeePlanDraft, FeePlanSortKey, InvoiceSortKey, PaymentLinkResult, PaymentSortKey, PaystackGatewayConfigDraft } from "./types";
import { buildBillingSettingsDraft, initialBillingSettingsDraft, initialFeePlanApplicationDraft, initialFeePlanDraft, initialPaystackGatewayConfigDraft, matchesSearch, sortFeePlans, sortInvoiceRows, sortPaymentRows, toggleSortDirection } from "./utils";

const billingDescription: Record<BillingTab, string> = {
  overview: "A snapshot of invoices, balances and recorded payment activity.",
  invoices: "Find a learner's invoice and see what is still due.",
  payments: "Record and review school fee payments.",
  plans: "Manage reusable fee plans for school invoices.",
  settings: "Manage billing defaults and payment setup.",
  approvals: "Review requests to reduce unpaid fees.",
  "my-requests": "Track the fee reductions you requested.",
  sponsors: "Review sponsor deposits, credit and allocations.",
  guide: "How billing and payments work for your school.",
};

const unfiltered: DashboardFilters = { classId: "", sessionId: "", termId: "", status: "", search: "" };

type BillingInspector =
  | { kind: "payment" | "invoice" | "allocation" | "arrears" | "waiver" | "approval"; id: string }
  | { kind: "cancel-single"; id: Id<"studentInvoices">; student: string }
  | { kind: "reduction-reversal"; id: Id<"ledgerEntries">; schoolId: Id<"schools"> }
  | { kind: "record" | "link"; invoiceId?: string }
  | { kind: "reverse-manual"; schoolId: Id<"schools">; id: Id<"billingPayments"> }
  | { kind: "sponsor-deposit"; schoolId: Id<"schools">; invoiceId?: string }
  | { kind: "sponsor-credit"; schoolId: Id<"schools">; creditId: Id<"sponsorCredits">; invoiceId?: string; justRecorded?: boolean }
  | { kind: "cancel-batch"; id: Id<"feePlanApplications"> }
  | { kind: "application" | "plan" | "recovery" }
  | { kind: "select-arrears" | "transfer-instructions"; schoolId: Id<"schools"> }
  | { kind: "notice"; schoolId: Id<"schools">; source?: BillingNoticeScope };

type FeePlanDeletionResult = {
  status: "archived" | "deleted";
  hasMore: boolean;
  continueRunId: string | null;
};

type PaymentLinkActionResult = {
  provider?: string;
  reference?: string;
  authorizationUrl?: string | null;
  authorization_url?: string | null;
  accessCode?: string | null;
  access_code?: string | null;
  checkoutPayload?: Record<string, unknown>;
  checkout_payload?: Record<string, unknown>;
};

export default function BillingPage() {
  return <Suspense fallback={<p role="status" className={workspaceContentClass}>Loading billing records…</p>}><BillingSelection /></Suspense>;
}

function BillingSelection() {
  const params = useSearchParams();
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const classId = params.get("classId");
  const sessionId = params.get("sessionId");
  const termId = params.get("termId");
  const scoped = classId !== null || sessionId !== null || termId !== null || params.has("schoolId");
  const wrongBranch = Boolean(schoolId && isDifferentClassBranch(params, schoolId));
  const canCheck = scoped && !wrongBranch && workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.reports.view");
  const selection = canCheck && schoolId && classId && sessionId && termId ? { schoolId, classId, sessionId, termId } : null;
  const context = useQuery(api.functions.billing.getBillingClassContext, selection ?? "skip");
  if (!scoped) return <BillingWorkspace key={schoolId} />;
  if (schoolId && (!selection || context === null)) return <UnavailableClassSelection href="/billing" />;
  if (!selection || !context) return <p role="status" className={workspaceContentClass}>Checking class selection…</p>;
  return <CollectionsReadBoundary key={`${schoolId}:${classId}:${sessionId}:${termId}`} fallback={retry => <div className={workspaceContentClass}>
    <ClassWorkspaceContext selection={selection} {...context} eyebrow="Finance / Billing & Invoices" actions={<Link href="/billing" className={workspaceControlClass}>All-school Billing</Link>} />
    <p role="status">Billing records are unavailable for this class and term.</p>
    <button type="button" className={`${workspaceControlClass} justify-self-start`} onClick={retry}>Try again</button>
  </div>}><BillingWorkspace context={{ selection, ...context }} /></CollectionsReadBoundary>;
}

function BillingWorkspace({ context }: { context?: ClassContextDetails }) {
  const requestedApproval = useSearchParams().get("approvalRequestId");
  const approvalRequestId = context ? null : requestedApproval;
  const [activeTab, setActiveTab] = useState<BillingTab>(context ? "invoices" : "payments");
  const [directSetup, setDirectSetup] = useState(false);
  const [search, setSearch] = useState("");
  const [inspector, setInspector] = useState<BillingInspector | null>(null);
  const [returnPaymentId, setReturnPaymentId] = useState<string>();
  const [issuing, setIssuing] = useState(false);

  // Drafts
  const [feePlanDraft, setFeePlanDraft] = useState<FeePlanDraft>(initialFeePlanDraft());
  const [feePlanSubmitting, setFeePlanSubmitting] = useState(false);
  const [feePlanDraftInstanceKey, setFeePlanDraftInstanceKey] = useState(0);
  const [emptyFeePlanSignature] = useState(() => feePlanSignature(initialFeePlanDraft()));
  const feePlanDirty = feePlanSignature(feePlanDraft) !== emptyFeePlanSignature;
  const { session, workspaceAccess } = useAuth();
  const features = useAdminFeatures();
  const canLoadAcademicOptions = workspaceAccess?.state === "ready" &&
    (workspaceAccess.effectiveCapabilities.includes("academic.classes.manage") ||
      workspaceAccess.effectiveCapabilities.includes("finance.invoices.issue"));
  const canManageFeePlans = workspaceAccess?.state === "ready" &&
    workspaceAccess.effectiveCapabilities.includes("finance.fee_plans.manage");
  const canIssueInvoices = workspaceAccess?.state === "ready" &&
    workspaceAccess.effectiveCapabilities.includes("finance.invoices.issue");
  const canCancelBatch = canManageFeePlans && canIssueInvoices;
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const draftConnection = useDraftConnection();
  const canViewSettlements = workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.settlements.view");
  const canViewMeloBalance = workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.reports.view");
  const canViewCollections = canViewMeloBalance && features?.collectionsV2 === true;
  const canReviewAllocation = workspaceAccess?.state === "ready" && features?.collectionsV2 === true &&
    workspaceAccess.effectiveCapabilities.includes("finance.payments.record_manual");
  const canManageBankAccounts = workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.bank_details.manage");
  const canReviewTransferInstructions = canViewCollections && canManageBankAccounts;
  const canReviewNotices = canViewCollections && features?.familyPortal === true && workspaceAccess.effectiveCapabilities.includes("comms.parents.send");
  const canRequestWaiver = canViewCollections && workspaceAccess.effectiveCapabilities.includes("finance.waivers.request");
  const canApproveWaiver = canViewCollections && workspaceAccess.effectiveCapabilities.includes("finance.waivers.approve");
  const canLoadReductionPolicy = canViewCollections && workspaceAccess.effectiveCapabilities.includes("finance.waivers.configure");
  const policy = useQuery(api.functions.billingApprovals.getInvoiceReductionPolicy,
    schoolId && canLoadReductionPolicy ? { schoolId } : "skip");
  const canRecordSponsor = canViewCollections && workspaceAccess.effectiveCapabilities.includes("finance.payments.record_manual");
  const canSearchSponsorRoster = canRecordSponsor && workspaceAccess.compatibility?.legacyIsSchoolAdmin === true &&
    workspaceAccess.effectiveCapabilities.includes("enrollment.intakes.manage");
  const canReverseSponsor = canViewCollections && workspaceAccess.effectiveCapabilities.includes("finance.waivers.approve");
  const canAttachSponsorEvidence = canRecordSponsor && workspaceAccess.effectiveCapabilities.includes("assets.library.view") &&
    workspaceAccess.effectiveCapabilities.includes("assets.download.standard");
  useEffect(() => {
    if (!canApproveWaiver || !approvalRequestId) return;
    setActiveTab("approvals");
    setInspector({ kind: "approval", id: approvalRequestId });
  }, [canApproveWaiver, approvalRequestId]);
  useEffect(() => {
    if (context) return;
    function syncHash() {
      setDirectSetup(window.location.hash === "#direct-apply");
      if (window.location.hash === "#settings") setActiveTab("settings");
      if (window.location.hash === "#overview") setActiveTab("overview");
    }
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, [context]);
  useEffect(() => {
    if (directSetup && policy?.canConfigure) document.getElementById("direct-apply")?.focus();
  }, [directSetup, policy?.canConfigure]);
  useEffect(() => {
    if (canManageFeePlans || inspector?.kind !== "plan") return;
    setInspector(null);
    setFeePlanDraft(initialFeePlanDraft());
    setFeePlanDraftInstanceKey((key) => key + 1);
  }, [canManageFeePlans, inspector?.kind]);
  const feePlanDraftData = useMemo<DraftPayload<"fee_plan_builder">>(() => ({
    bankAccountId: feePlanDraft.bankAccountId ?? "",
    name: feePlanDraft.name,
    description: feePlanDraft.description,
    currency: feePlanDraft.currency,
    billingMode: feePlanDraft.billingMode,
    targetClassIds: feePlanDraft.targetClassIds,
    allowPartialPayments: feePlanDraft.allowPartialPayments,
    firstPaymentMinimum: feePlanDraft.firstPaymentMinimum,
    installmentEnabled: feePlanDraft.installmentEnabled,
    installmentCount: feePlanDraft.installmentCount,
    intervalDays: feePlanDraft.intervalDays,
    firstDueDays: feePlanDraft.firstDueDays,
    lineItems: feePlanDraft.lineItems.map(({ label, amount, category, isOptional }) => ({
      label, amount, category, isOptional: Boolean(isOptional),
    })),
  }), [feePlanDraft]);
  const persistentFeePlanDraft = usePersistentFormDraft({
    formKey: "fee_plan_builder",
    schoolId: canManageFeePlans ? schoolId : undefined,
    accountId: canManageFeePlans ? session?.user.id : undefined,
    connection: draftConnection,
    currentData: feePlanDraftData,
    isDirty: feePlanDirty,
    instanceKey: feePlanDraftInstanceKey,
    onRestore: (payload) => setFeePlanDraft({
      bankAccountId: payload.bankAccountId || undefined,
      name: payload.name,
      description: payload.description,
      currency: payload.currency,
      billingMode: payload.billingMode,
      targetClassIds: [...payload.targetClassIds],
      allowPartialPayments: payload.allowPartialPayments,
      firstPaymentMinimum: payload.firstPaymentMinimum,
      installmentEnabled: payload.installmentEnabled,
      installmentCount: payload.installmentCount,
      intervalDays: payload.intervalDays,
      firstDueDays: payload.firstDueDays,
      lineItems: payload.lineItems.map((item) => ({ ...item, draftId: crypto.randomUUID() })),
    }),
  });
  const requestFeeDeparture = useDirtyForm({
    name: "Fee plan",
    isDirty: feePlanDirty || feePlanSubmitting,
    save: persistentFeePlanDraft.retrySave,
    discard: async () => {
      if (feePlanSubmitting) throw new Error("Wait for fee-plan creation to finish before leaving.");
      await persistentFeePlanDraft.handleDiscardDraft();
      setFeePlanDraft(initialFeePlanDraft());
      setFeePlanDraftInstanceKey((key) => key + 1);
    },
  });
  const closeInspector = async () => {
    if (inspector?.kind === "plan" && !await requestFeeDeparture({ kind: "close" })) return;
    setInspector(null);
  };
  const [feePlanApplicationDraft, setFeePlanApplicationDraft] = useState<FeePlanApplicationDraft>(initialFeePlanApplicationDraft());
  const [billingSettingsDraft, setBillingSettingsDraft] = useState<BillingSettingsDraft>(initialBillingSettingsDraft());
  const [gatewayConfigDraft, setGatewayConfigDraft] = useState<PaystackGatewayConfigDraft>(initialPaystackGatewayConfigDraft());
  const [selectedGatewayMode, setSelectedGatewayMode] = useState<"test" | "live">("test");
  const [financePack, setFinancePack] = useState<{ mode: "invoice" | "statement"; invoiceId: string; print: boolean } | null>(null);
  const [financePackPaymentEmail, setFinancePackPaymentEmail] = useState("");
  const [financePackPaymentLinks, setFinancePackPaymentLinks] = useState<Record<string, PaymentLinkResult>>({});
  const [isGeneratingFinancePackPaymentLink, setIsGeneratingFinancePackPaymentLink] = useState(false);

  const { data, classes, sessions, classNameById, applicationTerms } = useBillingData(
    context ? {
      ...unfiltered, classId: context.selection.classId, sessionId: context.selection.sessionId, termId: context.selection.termId,
    } : unfiltered,
    schoolId, feePlanApplicationDraft, !context && canLoadAcademicOptions, !context && canManageFeePlans, Boolean(context), inspector?.kind === "application",
  );
  const canRecordManual = workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.payments.record_manual");
  const allowRecord = canRecordManual && data?.settings?.allowManualPayments !== false;
  const canPrintFinanceRecords = canIssueInvoices || canRecordManual;
  const allowLink = canIssueInvoices && data?.settings?.allowOnlinePayments === true && data.paymentGateway?.readyForPayments !== false;
  const canShowPaymentSettings = canManageFeePlans || canManageBankAccounts;
  const canShowSettings = canShowPaymentSettings || policy?.canConfigure === true;
  const tab = context ? (activeTab === "payments" ? "payments" : "invoices") : (activeTab === "guide" && !canViewMeloBalance) || (activeTab === "settings" && !canShowSettings) || (activeTab === "approvals" && !canApproveWaiver) ||
    (activeTab === "my-requests" && !canRequestWaiver) || (activeTab === "sponsors" && !canViewCollections) ? "payments" : activeTab;
  const classPayments = useClassBillingPayments(tab === "payments" ? context : undefined, search);
  function changeTab(next: BillingTab) {
    if (context && next !== "invoices" && next !== "payments") return;
    setActiveTab(next);
    setReturnPaymentId(undefined);
    if (context) setInspector(null);
    setSearch("");
  }
  const invoicesById = useMemo(() => new Map(data?.invoices.map(row => [row.invoice._id, row])), [data?.invoices]);
  const selectedFinanceInvoice = useMemo(
    () => canPrintFinanceRecords ? data?.invoices.find((row) => row.invoice._id === financePack?.invoiceId) ?? null : null,
    [canPrintFinanceRecords, data?.invoices, financePack?.invoiceId]
  );
  const financePackReusableAttempts = useQuery(
    api.functions.billing.listBillingPaymentAttemptsForInvoice,
    selectedFinanceInvoice
      ? {
          schoolId,
          invoiceId: selectedFinanceInvoice.invoice._id as Id<"studentInvoices">,
          statuses: ["link_generated", "awaiting_payer_return"],
        }
      : "skip"
  ) as NonNullable<typeof data>["paymentAttempts"] | undefined;
  const actions = useBillingActions();
  const toggleInvoiceOptionalLineItem = useMutation(api.functions.billing.toggleInvoiceOptionalLineItem);
  const { sortPreferences, setSortPreferences } = useBillingSortPreferences();

  const sortedInvoices = useMemo(
    () => sortInvoiceRows((data?.invoices ?? []).filter(({ invoice, studentName }) =>
      matchesSearch(search, [invoice.invoiceNumber, invoice.feePlanNameSnapshot, studentName])), sortPreferences.invoices),
    [data?.invoices, search, sortPreferences.invoices]
  );
  const sortedPayments = useMemo(
    () => sortPaymentRows((data?.payments ?? []).filter(({ payment, invoiceNumber, studentName }) =>
      matchesSearch(search, [payment.reference, payment.gatewayReference, invoiceNumber, studentName])), sortPreferences.payments),
    [data?.payments, search, sortPreferences.payments]
  );
  const sortedFeePlans = useMemo(
    () => sortFeePlans(data?.feePlans ?? [], sortPreferences.plans),
    [data?.feePlans, sortPreferences.plans]
  );
  const selectedStudentBilling = useQuery(
    api.functions.billing.listStudentInvoicesAndPayments,
    financePack?.mode === "statement" && selectedFinanceInvoice
      ? { schoolId, studentId: selectedFinanceInvoice.invoice.studentId as Id<"students"> }
      : "skip"
  ) as { invoices: NonNullable<typeof data>["invoices"]; payments: NonNullable<typeof data>["payments"] } | undefined;
  const selectedStudentInvoices = selectedStudentBilling?.invoices.filter(({ invoice }) =>
    invoice.currency === selectedFinanceInvoice?.invoice.currency && invoice.status !== "cancelled" && invoice.status !== "draft") ?? [];
  const statementInvoiceIds = new Set(selectedStudentInvoices.map(row => row.invoice._id));
  const selectedStudentPayments = selectedStudentBilling?.payments.filter(({ payment }) =>
    statementInvoiceIds.has(payment.invoiceId) && payment.amountApplied > 0 && (payment.status === "successful" || payment.status === "reconciled")) ?? [];
  const selectedInvoiceLatestPaymentAttempt = useMemo(() => {
    if (
      !selectedFinanceInvoice ||
      selectedFinanceInvoice.invoice.status === "cancelled" ||
      selectedFinanceInvoice.invoice.balanceDue <= 0
    ) {
      return null;
    }

    return (financePackReusableAttempts ?? [])
      .filter((row) =>
        row.attempt.invoiceId === selectedFinanceInvoice.invoice._id &&
        row.attempt.authorizationUrl &&
        row.attempt.currency === selectedFinanceInvoice.invoice.currency &&
        Math.abs(row.attempt.amount - selectedFinanceInvoice.invoice.balanceDue) < 0.005
      )
      .sort((left, right) => right.attempt.createdAt - left.attempt.createdAt)[0] ?? null;
  }, [financePackReusableAttempts, selectedFinanceInvoice]);

  const handleInvoiceSortChange = (key: InvoiceSortKey) => {
    setSortPreferences((current) => ({
      ...current,
      invoices: toggleSortDirection(current.invoices, key, key === "date" ? "desc" : "asc"),
    }));
  };

  const handlePaymentSortChange = (key: PaymentSortKey) => {
    setSortPreferences((current) => ({
      ...current,
      payments: toggleSortDirection(current.payments, key, key === "date" || key === "settlement" ? "desc" : "asc"),
    }));
  };

  const handleFeePlanSortChange = (key: FeePlanSortKey) => {
    setSortPreferences((current) => ({
      ...current,
      plans: toggleSortDirection(current.plans, key, key === "date" || key === "amount" ? "desc" : "asc"),
    }));
  };

  // 3. Effects
  useEffect(() => {
    if (data?.settings) {
      setBillingSettingsDraft(buildBillingSettingsDraft(data.settings, data.school.slug));
      setSelectedGatewayMode(data.settings.paymentProviderMode);
    }
  }, [data?.settings, data?.school.slug]);

  // 4. Handlers
  const handleCreateFeePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (feePlanSubmitting) return;
    const planName = feePlanDraft.name.trim();
    const issue = feePlanValidation(feePlanDraft);
    if (issue) {
      appToast.error(issue);
      return;
    }

    const validLineItems = feePlanDraft.lineItems.map((item) => ({
      label: item.label.trim(),
      amount: Number(item.amount),
      category: item.category,
      isOptional: Boolean(item.isOptional),
    }));

    let closure;
    try {
      closure = await persistentFeePlanDraft.prepareSubmission();
    } catch {
      appToast.error("Save the recoverable fee-plan draft before creating the plan. Your edits are still here.");
      return;
    }

    setFeePlanSubmitting(true);
    try {
      const success = await actions.runAction(async () => {
        await actions.createFeePlan({
          schoolId,
          draftId: closure?.draftId,
          expectedDraftRevision: closure?.expectedRevision,
          bankAccountId: feePlanDraft.bankAccountId || undefined,
          name: planName,
          description: feePlanDraft.description?.trim() || undefined,
          currency: feePlanDraft.currency || "NGN",
          billingMode: feePlanDraft.billingMode,
          targetClassIds: feePlanDraft.targetClassIds.length > 0 ? feePlanDraft.targetClassIds : undefined,
          allowPartialPayments: feePlanDraft.allowPartialPayments,
          firstPaymentMinMinor: feePlanDraft.allowPartialPayments && feePlanDraft.firstPaymentMinimum.trim()
            ? Math.round(Number(feePlanDraft.firstPaymentMinimum) * 100) : undefined,
          installmentPolicy: {
            enabled: feePlanDraft.installmentEnabled,
            installmentCount: feePlanDraft.installmentEnabled ? Number(feePlanDraft.installmentCount) : 1,
            intervalDays: feePlanDraft.installmentEnabled ? Number(feePlanDraft.intervalDays) : 0,
            firstDueDays: Number(feePlanDraft.firstDueDays),
          },
          lineItems: validLineItems,
        } as never);
      }, "Fee Plan Created", "Unable to create new fee plan.");
      if (success) {
        persistentFeePlanDraft.submissionSucceeded();
        setFeePlanDraft(initialFeePlanDraft());
        setFeePlanDraftInstanceKey((key) => key + 1);
        setInspector(null);
      } else {
        persistentFeePlanDraft.submissionFailed();
      }
    } catch {
      persistentFeePlanDraft.submissionFailed();
      appToast.error("Unable to create the fee plan. Your edits and recovery draft are still available.");
    } finally {
      setFeePlanSubmitting(false);
    }
  };

  const handleArchiveFeePlan = (feePlanId: string) =>
    actions.runAction(
      () => actions.archiveFeePlan({ schoolId, feePlanId } as never),
      "Fee plan archived",
      "Unable to archive this fee plan.",
    );

  const handleRestoreFeePlan = (feePlanId: string) =>
    actions.runAction(
      () => actions.restoreFeePlan({ schoolId, feePlanId } as never),
      "Fee plan restored",
      "Unable to restore this fee plan.",
    );

  const handleDeleteFeePlan = (feePlanId: string, expectedName: string) =>
    actions.runAction(async () => {
      let runId: string | null = null;
      let hasMore = true;
      while (hasMore) {
        const result = await actions.deleteUnusedFeePlan({
          schoolId,
          feePlanId,
          expectedName,
          runId,
        } as never) as FeePlanDeletionResult;
        if (result.status === "archived" && !result.hasMore) {
          throw new Error("Used fee plans cannot be deleted. The plan was archived instead.");
        }
        hasMore = result.hasMore;
        runId = result.continueRunId;
      }
    }, "Unused fee plan deleted", "Unable to delete this fee plan.");


  const handleApplyFeePlan = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (issuing || !schoolId || !canIssueInvoices) return;
    const reviewNotice = canReviewNotices && new FormData(e.currentTarget).has("reviewGuardianEmail");
    setIssuing(true);
    try {
      await actions.runAction(async () => {
        const result = await actions.applyFeePlanToClassStudents({
          schoolId,
          feePlanId: feePlanApplicationDraft.feePlanId as Id<"feePlans">,
          classId: feePlanApplicationDraft.classId as Id<"classes">,
          sessionId: feePlanApplicationDraft.sessionId as Id<"academicSessions">,
          termId: feePlanApplicationDraft.termId as Id<"academicTerms">,
          bankAccountId: feePlanApplicationDraft.bankAccountId ? feePlanApplicationDraft.bankAccountId as Id<"schoolBankAccounts"> : undefined,
          notes: feePlanApplicationDraft.notes.trim() || undefined,
        });
        setFeePlanApplicationDraft(initialFeePlanApplicationDraft());
        setInspector(reviewNotice && schoolId && result.createdCount > 0 && result.application.schoolId === schoolId
          ? { kind: "notice", schoolId, source: { kind: "batch", applicationId: result.application._id } } : null);
      }, "Class invoicing finished", "Couldn't issue invoices for this class.");
    } finally {
      setIssuing(false);
    }
  };

  const handleOpenFinancePack = (mode: "invoice" | "statement", invoiceId: string) => {
    setInspector(null);
    setFinancePack({ mode, invoiceId, print: mode === "invoice" });
    setFinancePackPaymentEmail("");
  };

  const handleGenerateFinancePackPaymentLink = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!data || !selectedFinanceInvoice || selectedFinanceInvoice.invoice.requiresOldestFirstPayment || !allowLink) {
      return;
    }
    if (selectedFinanceInvoice.invoice.balanceDue <= 0) {
      appToast.error("This invoice has no outstanding balance.");
      return;
    }

    setIsGeneratingFinancePackPaymentLink(true);
    let success = false;
    try {
      success = await actions.runAction(async () => {
        const result = await actions.createInvoicePaymentLink({
        schoolId,
        invoiceId: selectedFinanceInvoice.invoice._id,
        amount: selectedFinanceInvoice.invoice.balanceDue,
        email: financePackPaymentEmail,
        description: `Payment for ${selectedFinanceInvoice.invoice.invoiceNumber}`,
        callbackUrl: `${window.location.origin}/payments/paystack/return`,
        } as never) as PaymentLinkActionResult;

        const nextPaymentLink: PaymentLinkResult = {
        provider: result?.provider ?? "paystack",
        reference: result?.reference ?? "",
        authorizationUrl: result?.authorizationUrl ?? result?.authorization_url ?? null,
        accessCode: result?.accessCode ?? result?.access_code ?? null,
        checkoutPayload: result?.checkoutPayload ?? result?.checkout_payload ?? {},
        amount: selectedFinanceInvoice.invoice.balanceDue,
        currency: selectedFinanceInvoice.invoice.currency,
        };

        setFinancePackPaymentLinks((current) => ({
          ...current,
          [selectedFinanceInvoice.invoice._id]: nextPaymentLink,
        }));
      }, "Payment Link Ready", "Unable to generate a payment link for this invoice.");
    } finally {
      setIsGeneratingFinancePackPaymentLink(false);
    }

    if (success) {
      setFinancePackPaymentEmail("");
    }
  };

  const handleSaveBillingSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    await actions.runAction(async () => {
      await actions.saveBillingSettings({
        schoolId,
        ...billingSettingsDraft,
        defaultDueDays: Number(billingSettingsDraft.defaultDueDays),
      } as never);
    }, "Settings Updated", "Unable to update billing configuration.");
  };

  const handleSaveGatewayConfig = async () => {
    await actions.runAction(async () => {
      await actions.saveSchoolPaystackGatewayConfig({
        schoolId,
        mode: selectedGatewayMode,
        publicKey: gatewayConfigDraft.publicKey.trim() || null,
        secretKey: gatewayConfigDraft.secretKey.trim() || null,
      } as never);
      setGatewayConfigDraft((c) => ({ ...c, secretKey: "" }));
    }, "Merchant Credentials Saved", "Unable to save Paystack API keys.");
  };

  const handleValidateGatewayConfig = async () => {
    await actions.runAction(async () => {
      await actions.validateSchoolPaystackGatewayConfig({ schoolId, mode: selectedGatewayMode } as never);
    }, "Credentials Validated", "Verification failed for merchant credentials.");
  };

  function backToInvoice(id: string) {
    setInspector({ kind: "invoice", id });
    setFinancePack(null);
  }

  const payment = inspector?.kind === "payment" ? (context ? classPayments.rows : data?.payments)?.find(row => row.payment._id === inspector.id) : undefined;
  const invoice = inspector?.kind === "invoice" ? invoicesById.get(inspector.id) : undefined;
  const canCancelSingle = canIssueInvoices && features?.collectionsV2 && invoice && invoice.invoice.schoolId === schoolId &&
    !invoice.invoice.feePlanApplicationId && (invoice.invoice.origin === "adhoc" || invoice.invoice.requiresOldestFirstPayment) &&
    (invoice.invoice.status === "issued" || invoice.invoice.status === "overdue") && invoice.invoice.revokedAt == null &&
    invoice.invoice.balanceDue > 0 && !invoice.invoice.amountPaid && !invoice.invoice.lastPaymentId &&
    !invoice.invoice.waiverAmount && !invoice.invoice.discountAmount;
  const allocation = inspector?.kind === "allocation" ? invoicesById.get(inspector.id) : undefined;
  const arrears = inspector?.kind === "arrears" ? invoicesById.get(inspector.id) : undefined;
  const selectArrears = inspector?.kind === "select-arrears" && inspector.schoolId === schoolId;
  const waiverInvoice = inspector?.kind === "waiver" ? invoicesById.get(inspector.id) : undefined;

  if (directSetup) return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" title="Reduction settings" />
    <button type="button" className={`${workspaceControlClass} justify-self-start`} onClick={() => {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setDirectSetup(false);
    }}>Back to Billing</button>
    {schoolId && canLoadReductionPolicy && policy?.canConfigure
      ? <ReductionPolicySettings key={`direct:${schoolId}:${policy.revision}`} schoolId={schoolId} policy={policy} />
      : <p role="status" className="text-sm text-ui-fg-muted">{canLoadReductionPolicy && policy === undefined
        ? "Checking access to reduction settings…" : "You don’t have access to direct apply settings."}</p>}
  </div>;

  return (
    <div id="settings" className={workspaceContentClass}>
      {context ? <ClassWorkspaceContext {...context} eyebrow="Finance / Billing & Invoices" actions={
        <Link href="/billing" className={workspaceControlClass}>All-school Billing</Link>
      } /> : <PageHeader tone="first-bell" eyebrow={<>Finance <ChevronRight className="size-3" aria-hidden="true" /> Billing &amp; Invoices</>}
        title="Billing & Invoices" description={billingDescription[tab]} />}
      {!context && canManageFeePlans && (
        <PersistentFormDraftControls
          draft={persistentFeePlanDraft}
          formTitle="fee plan"
          isDirty={feePlanDirty}
          excludedFieldsNotice="The private draft stores fee-plan configuration and an optional bank-account record ID only. It never stores bank details, payment secrets, provider payloads, credentials, or raw documents."
          onDiscard={async () => {
            await persistentFeePlanDraft.handleDiscardDraft();
            setFeePlanDraft(initialFeePlanDraft());
            setFeePlanDraftInstanceKey((key) => key + 1);
          }}
        />
      )}
      {!data ? <p role="status" className="rounded-[14px] border border-ui-border bg-ui-surface p-4 text-sm text-ui-fg-muted">Loading billing records…</p> : <>
        <BillingTabs activeTab={tab} onTabChange={changeTab} showSettings={canShowSettings} showApprovals={canApproveWaiver} showOwnRequests={canRequestWaiver} showSponsors={canViewCollections} showGuide={canViewMeloBalance} classScoped={Boolean(context)} />
        {!context && tab === "payments" && (allowRecord || allowLink) && <WorkspacePriority compact label="Payment desk"
          title={allowRecord ? "Record money already received" : "Request a payment"}
          description={allowRecord && allowLink ? "For a payer who hasn't paid yet, create a payment link instead." : undefined}
          action={<div className="flex flex-wrap gap-2">
            {allowRecord && <button type="button" className={`${workspacePrimaryClass} !bg-[color:var(--melo-lime)] !text-[color:var(--melo-hero)] focus-visible:!outline-[color:var(--melo-lime)]`} onClick={() => setInspector({ kind: "record" })}><Banknote aria-hidden="true" className="size-4" />Record payment</button>}
            {allowLink && <button type="button" className={`${workspaceControlClass} !border-[color:var(--melo-hero-muted)] !bg-transparent !text-[color:var(--melo-hero-fg)] hover:!bg-[color:color-mix(in_srgb,var(--melo-hero-fg)_10%,transparent)] focus-visible:!outline-[color:var(--melo-lime)]`} onClick={() => setInspector({ kind: "link" })}><Link2 aria-hidden="true" className="size-4" />Create payment link</button>}
          </div>} />}
        {(tab === "invoices" || tab === "payments") && <div className="flex flex-wrap items-center justify-between gap-2.5">
          <label className="relative block w-full min-[721px]:max-w-xs">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-3.5 size-4 text-ui-fg-muted" />
            <input type="search" aria-label={tab === "payments" ? "Search payments" : "Search invoices"} placeholder={tab === "payments" ? "Search payments" : "Search invoices"}
              value={search} onChange={(event) => setSearch(event.target.value)} className={`${workspaceInputClass} pl-8 text-xs`} />
          </label>
          {!context && <div className="flex flex-wrap items-center gap-2 empty:hidden">
            {tab === "payments" && canReviewAllocation && <button type="button" className={workspaceControlClass}
              onClick={() => setInspector({ kind: "recovery" })}>Check payment reference</button>}
            {tab === "invoices" && schoolId && <>
              {canIssueInvoices && features?.collectionsV2 && <button type="button" className={workspaceControlClass}
                onClick={() => setInspector({ kind: "select-arrears", schoolId })}>Add past-due fees</button>}
              {canReviewNotices && <button type="button" className={workspaceControlClass}
                title="Review overdue invoices and linked guardians before sending reminders"
                onClick={() => setInspector({ kind: "notice", schoolId })}>Preview reminder</button>}
              {canReviewTransferInstructions && <button type="button" className={workspaceControlClass}
                onClick={() => setInspector({ kind: "transfer-instructions", schoolId })}>Issued invoice transfer details</button>}
            </>}
          </div>}
        </div>}
        {tab === "overview" && <BillingOverview invoices={data.invoices} defaultCurrency={data.settings?.defaultCurrency ?? "NGN"}
          onViewPayments={() => changeTab("payments")} onViewInvoices={() => changeTab("invoices")} canViewCollections={canViewCollections}
          canViewMeloBalance={canViewMeloBalance} />}
        {tab === "payments" && <PaymentTable payments={context ? sortPaymentRows(classPayments.rows, sortPreferences.payments) : sortedPayments}
          invoices={invoicesById} sortKey={sortPreferences.payments.key} sortDirection={sortPreferences.payments.direction}
          onSortChange={handlePaymentSortChange} onSelect={id => setInspector({ kind: "payment", id })} searching={Boolean(search.trim())}
          scoped={Boolean(context)} loading={Boolean(context && (classPayments.status === "LoadingFirstPage" || classPayments.status === "LoadingMore"))}
          hasOlderPayments={Boolean(context && classPayments.status === "CanLoadMore")} />}
        {context && tab === "payments" && classPayments.status === "CanLoadMore" && <button type="button" className={`${workspaceControlClass} justify-self-start`}
          onClick={() => classPayments.loadMore(30)}>Check older payments</button>}
        {context && tab === "payments" && classPayments.status === "LoadingMore" && <p role="status" className="text-sm text-ui-fg-muted">Checking older payments…</p>}
        {tab === "invoices" && <InvoiceTable invoices={sortedInvoices} sortKey={sortPreferences.invoices.key}
          sortDirection={sortPreferences.invoices.direction} onSortChange={handleInvoiceSortChange}
          onViewInvoice={id => setInspector({ kind: "invoice", id })} searching={Boolean(search.trim())} />}
        {tab === "approvals" && canApproveWaiver && schoolId && <>
          <WaiverApprovals key={schoolId} schoolId={schoolId} invoices={invoicesById} onOpen={id => setInspector({ kind: "approval", id })} />
          <AppliedReductionHistory key={`applied:${schoolId}`} schoolId={schoolId} onReverse={id => setInspector({ kind: "reduction-reversal", id, schoolId })} />
        </>}
        {tab === "my-requests" && canRequestWaiver && schoolId && <OwnReductionHistory key={schoolId} schoolId={schoolId} />}
        {tab === "sponsors" && schoolId && data.school.id === schoolId && canViewCollections && <SponsorPaymentsWorkspace key={`sponsors:${schoolId}`} schoolId={schoolId}
          invoices={data.invoices} canSearchRoster={canSearchSponsorRoster}
          onOpen={creditId => setInspector({ kind: "sponsor-credit", schoolId, creditId })}
          onDeposit={canRecordSponsor ? () => setInspector({ kind: "sponsor-deposit", schoolId }) : undefined} />}
        {tab === "guide" && <BillingGuide schoolId={schoolId} canViewCollections={canViewCollections} canViewSettlements={canViewSettlements} />}
        {tab === "plans" && <FeePlanList plans={sortedFeePlans} classNameById={classNameById}
          sortKey={sortPreferences.plans.key} sortDirection={sortPreferences.plans.direction} onSortChange={handleFeePlanSortChange}
          onNewPlan={canManageFeePlans ? () => setInspector({ kind: "plan" }) : undefined}
          onApplyPlan={canIssueInvoices ? planId => {
            const plan = data.feePlans.find(item => item._id === planId);
            const targetClass = plan?.targetClassIds.length === 1 ? plan.targetClassIds[0] : "";
            setFeePlanApplicationDraft({ ...initialFeePlanApplicationDraft(), feePlanId: planId, classId: targetClass });
            setInspector({ kind: "application" });
          } : undefined}
          onArchivePlan={canManageFeePlans ? handleArchiveFeePlan : undefined}
          onRestorePlan={canManageFeePlans ? handleRestoreFeePlan : undefined}
          onDeletePlan={canManageFeePlans ? handleDeleteFeePlan : undefined}
          applications={data.applications}
          onReviewBatch={canCancelBatch ? id => setInspector({ kind: "cancel-batch", id: id as Id<"feePlanApplications"> }) : undefined} />}
        {tab === "settings" && schoolId && policy?.canConfigure && <>
          <ReductionPolicySettings key={`direct:${schoolId}:${policy.revision}`} schoolId={schoolId} policy={policy} />
          <SiblingPolicySettings key={`sibling:${schoolId}:${policy.revision}`} schoolId={schoolId} policy={policy} />
        </>}
        {tab === "settings" && canShowPaymentSettings && <SettingsPanel canEditInvoiceDefaults={canManageFeePlans} settingsDraft={billingSettingsDraft}
          onSettingsChange={setBillingSettingsDraft} onSaveSettings={handleSaveBillingSettings} gatewayOverview={data.paymentGateway}
          gatewayConfigDraft={gatewayConfigDraft} onGatewayConfigChange={setGatewayConfigDraft} onSaveGatewayConfig={handleSaveGatewayConfig}
          onValidateGatewayConfig={handleValidateGatewayConfig} selectedGatewayMode={selectedGatewayMode} setSelectedGatewayMode={setSelectedGatewayMode}
          schoolSlug={data.school.slug} canManageBankAccounts={canManageBankAccounts} canViewSettlements={canViewSettlements} />}
        {!context && <footer className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ui-fg-muted">
          <span>{data.school.name}{data.settings && ` · ${data.settings.defaultCurrency}`}</span>
          {tab === "payments" && canViewSettlements ? <Link className="inline-flex min-h-11 items-center gap-1 font-extrabold text-ui-accent-fg hover:underline" href="/billing/settlements">Settlement records <ArrowRight className="size-3.5" aria-hidden="true" /></Link>
            : canViewCollections && <Link className="inline-flex min-h-11 items-center gap-1 font-extrabold text-ui-accent-fg hover:underline" href="/billing/collections">Collections <ArrowRight className="size-3.5" aria-hidden="true" /></Link>}
        </footer>}
        {(payment || invoice) && <WorkspaceDialog title={invoice ? "Invoice details" : "Payment details"} description={invoice?.invoice.invoiceNumber ?? payment?.payment.reference}
          placement="right" wide onClose={() => { setReturnPaymentId(undefined); setInspector(null); }}>
          {payment && <PaymentDetails row={payment} invoices={invoicesById} invoice={"invoiceId" in payment.payment ? invoicesById.get(payment.payment.invoiceId) : undefined}
            canViewSettlements={canViewSettlements} onReverseManualPayment={schoolId && canRecordManual && features?.collectionsV2
              ? () => setInspector({ kind: "reverse-manual", schoolId, id: payment.payment._id as Id<"billingPayments"> }) : undefined}
            onViewInvoice={id => {
              setReturnPaymentId(payment.payment._id);
              setInspector({ kind: "invoice", id });
            }} />}
          {invoice && returnPaymentId && <button type="button" className={`${workspaceControlClass} mb-3`} onClick={() => {
            setInspector({ kind: "payment", id: returnPaymentId });
            setReturnPaymentId(undefined);
          }}>Back to payment</button>}
          {!context && invoice?.invoice.feePlanApplicationId && canCancelBatch && <button type="button" className={workspaceControlClass}
            onClick={() => setInspector({ kind: "cancel-batch", id: invoice.invoice.feePlanApplicationId as Id<"feePlanApplications"> })}>Review batch cancellation</button>}
          {invoice && <InvoiceDetails row={invoice}
            onToggleAddOn={schoolId && canIssueInvoices ? async (lineItemId, isSelected) => {
              try {
                await toggleInvoiceOptionalLineItem({ schoolId, invoiceId: invoice.invoice._id as Id<"studentInvoices">, lineItemId, isSelected });
              } catch (error) {
                return getUserFacingErrorMessage(error, "The add-on change wasn’t confirmed. Check this invoice before trying again.");
              }
            } : undefined}
            onCancelBill={canCancelSingle ? () => setInspector({ kind: "cancel-single", id: invoice.invoice._id as Id<"studentInvoices">,
              student: invoice.studentName }) : undefined}
            onRecord={allowRecord && isPayable(invoice) ? () => setInspector({ kind: "record", invoiceId: invoice.invoice._id }) : undefined}
            onCreateLink={allowLink && supportsSingleInvoicePayment(invoice) ? () => setInspector({ kind: "link", invoiceId: invoice.invoice._id }) : undefined}
            onPreviewAllocation={canReviewAllocation && isPayable(invoice) ? () => setInspector({ kind: "allocation", id: invoice.invoice._id }) : undefined}
            onReviewArrears={features?.collectionsV2 && canIssueInvoices && invoice.invoice.status !== "draft" ? () => setInspector({ kind: "arrears", id: invoice.invoice._id }) : undefined}
            onWaiver={canRequestWaiver && isPayable(invoice) ? () => setInspector({ kind: "waiver", id: invoice.invoice._id }) : undefined}
            onSponsorPayment={!context && schoolId && canRecordSponsor && invoice.invoice.currency === "NGN" && supportsSingleInvoicePayment(invoice)
              ? () => setInspector({ kind: "sponsor-deposit", schoolId, invoiceId: invoice.invoice._id }) : undefined}
            onPrint={canPrintFinanceRecords ? () => handleOpenFinancePack("invoice", invoice.invoice._id) : undefined}
            onStatement={canPrintFinanceRecords ? () => handleOpenFinancePack("statement", invoice.invoice._id) : undefined}
            onNotifyGuardians={schoolId && canReviewNotices && isPayable(invoice) ? () => setInspector({ kind: "notice", schoolId,
              source: { kind: "invoice", invoiceId: invoice.invoice._id as Id<"studentInvoices"> } }) : undefined} />}
        </WorkspaceDialog>}
        {schoolId && inspector?.kind === "reverse-manual" && inspector.schoolId === schoolId && canRecordManual && features?.collectionsV2 &&
          <CollectionsReadBoundary key={`${schoolId}:${inspector.id}`} fallback={retry => <WorkspaceDialog title="Reverse manual payment"
            onClose={() => setInspector({ kind: "payment", id: inspector.id })}>
            <p role="alert" className="text-sm text-status-error-fg">Couldn’t load the payment review.</p>
            <button type="button" className={`${workspaceControlClass} mt-3`} onClick={retry}>Try again</button>
          </WorkspaceDialog>}>
            <ReverseManualPaymentDialog schoolId={schoolId} paymentId={inspector.id}
              onClose={() => setInspector({ kind: "payment", id: inspector.id })} />
          </CollectionsReadBoundary>}
        {canReviewTransferInstructions && schoolId && data.school.id === schoolId && inspector?.kind === "transfer-instructions" &&
          inspector.schoolId === schoolId && <TransferInstructionWorkspace key={schoolId} schoolId={schoolId}
            branchName={data.school.name} onClose={() => setInspector(null)} />}
        {schoolId && canCancelBatch && inspector?.kind === "cancel-batch" && <BatchCancellation key={inspector.id} schoolId={schoolId}
          applicationId={inspector.id} onClose={() => setInspector(null)} />}
        {schoolId && canIssueInvoices && features?.collectionsV2 && inspector?.kind === "cancel-single" &&
          <CollectionsReadBoundary key={`${schoolId}:${inspector.id}`} fallback={retry => <WorkspaceDialog title="Cancel bill"
            placement="right" wide onClose={() => setInspector({ kind: "invoice", id: inspector.id })}>
            <p role="alert" className="text-sm text-status-error-fg">Couldn’t load the cancellation review.</p>
            <button type="button" className={`${workspaceControlClass} mt-3`} onClick={retry}>Try again</button>
          </WorkspaceDialog>}>
            <SingleInvoiceCancellation schoolId={schoolId} invoiceId={inspector.id} student={inspector.student}
              onClose={() => setInspector({ kind: "invoice", id: inspector.id })} />
          </CollectionsReadBoundary>}
        {schoolId && canReviewAllocation && allocation && <WorkspaceDialog title="Review how this payment will be applied"
          description={allocation.invoice.invoiceNumber} placement="right" wide onClose={() => setInspector({ kind: "invoice", id: allocation.invoice._id })}>
          <OutstandingFeeReview key={`${schoolId}:${allocation.invoice._id}`} schoolId={schoolId} invoiceId={allocation.invoice._id as Id<"studentInvoices">}
            studentName={allocation.studentName} period={`${allocation.termName} · ${allocation.sessionName}`} currency={allocation.invoice.currency} />
        </WorkspaceDialog>}
        {schoolId && canReviewAllocation && inspector?.kind === "recovery" && <WorkspaceDialog title="Check payment reference"
          placement="right" wide onClose={() => setInspector(null)}><OutstandingPaymentRecovery key={schoolId} schoolId={schoolId} /></WorkspaceDialog>}
        {schoolId && canIssueInvoices && features?.collectionsV2 && (arrears || selectArrears) && <WorkspaceDialog title="Add past-due fees"
          placement="right" wide onClose={() => setInspector(arrears ? { kind: "invoice", id: arrears.invoice._id } : null)}>
          {arrears ? <DocumentedArrearsReview key={`${schoolId}:${arrears.invoice._id}`} student={arrears.studentName} period={`${arrears.termName} · ${arrears.sessionName}`}
            scope={{ schoolId, studentId: arrears.invoice.studentId as Id<"students">,
              sessionId: arrears.invoice.sessionId as Id<"academicSessions">, termId: arrears.invoice.termId as Id<"academicTerms"> }} />
            : <SelectDocumentedArrears key={schoolId} schoolId={schoolId} />}
        </WorkspaceDialog>}
        {schoolId && data.school.id === schoolId && waiverInvoice && canRequestWaiver && <WaiverRequest key={`${schoolId}:${waiverInvoice.invoice._id}`}
          schoolId={schoolId} row={waiverInvoice}
          onSetupDirect={policy?.canConfigure && !policy.directEnabled ? () => {
            window.history.pushState(null, "", "#direct-apply");
            setInspector(null);
            setDirectSetup(true);
          } : undefined}
          onClose={() => setInspector({ kind: "invoice", id: waiverInvoice.invoice._id })} />}
        {schoolId && canApproveWaiver && inspector?.kind === "approval" && <WaiverDecision key={`${schoolId}:${inspector.id}`}
          schoolId={schoolId} requestId={inspector.id} onClose={() => {
            setInspector(null);
            if (approvalRequestId) {
              const url = new URL(window.location.href);
              url.searchParams.delete("approvalRequestId");
              window.history.replaceState(null, "", url);
            }
          }} />}
        {schoolId && canApproveWaiver && inspector?.kind === "reduction-reversal" && inspector.schoolId === schoolId && <ReductionReversal
          key={inspector.id} schoolId={schoolId} entryId={inspector.id} onClose={() => setInspector(null)} />}
        {schoolId && data.school.id === schoolId && inspector?.kind === "sponsor-deposit" && inspector.schoolId === schoolId && canRecordSponsor && <SponsorDeposit
          key={schoolId} schoolId={schoolId} canAttachEvidence={canAttachSponsorEvidence}
          invoiceNumber={inspector.invoiceId ? invoicesById.get(inspector.invoiceId)?.invoice.invoiceNumber : undefined}
          onClose={() => setInspector(inspector.invoiceId ? { kind: "invoice", id: inspector.invoiceId } : null)}
          onRecorded={creditId => { changeTab("sponsors"); setInspector({ kind: "sponsor-credit", schoolId, creditId, invoiceId: inspector.invoiceId, justRecorded: true }); }} />}
        {schoolId && data.school.id === schoolId && inspector?.kind === "sponsor-credit" && inspector.schoolId === schoolId && canViewCollections && <SponsorCreditDetail
          key={`${session?.user.id}:${schoolId}:${inspector.creditId}`} schoolId={schoolId} creditId={inspector.creditId} invoices={data.invoices}
          initialInvoiceId={inspector.invoiceId} allocationOperatorId={canRecordSponsor ? session?.user.id : undefined} canReverse={canReverseSponsor} justRecorded={inspector.justRecorded === true}
          onClose={() => setInspector(null)} />}
        {schoolId && ((inspector?.kind === "record" && allowRecord) || (inspector?.kind === "link" && allowLink)) && <PaymentAction
          key={inspector.kind} kind={inspector.kind} schoolId={schoolId} invoices={data.invoices}
          invoiceId={inspector.invoiceId} onClose={() => { if (inspector.kind === "record") changeTab("payments"); setInspector(null); }} />}
        {inspector?.kind === "application" && canIssueInvoices && <WorkspaceDialog title="Bulk invoice a class" placement="right" wide closeDisabled={issuing} onClose={() => setInspector(null)}>
          <BulkApplicationForm draft={feePlanApplicationDraft} onChange={setFeePlanApplicationDraft} onSubmit={handleApplyFeePlan}
            classes={classes ?? []} sessions={sessions ?? []} terms={applicationTerms ?? []} feePlans={data.feePlans} busy={issuing} onCancel={() => setInspector(null)}
            canReviewNotice={canReviewNotices} />
        </WorkspaceDialog>}
        {inspector?.kind === "notice" && schoolId === inspector.schoolId && canReviewNotices && <BillingNoticeReview key={`${schoolId}:${inspector.source?.kind === "invoice" ? inspector.source.invoiceId : inspector.source?.applicationId ?? "class"}`}
          schoolId={inspector.schoolId} branchName={data.school.name} source={inspector.source} onClose={() => setInspector(null)} />}
        {canManageFeePlans && <AdminSheet isOpen={inspector?.kind === "plan"} onClose={() => void closeInspector()} title="New fee plan">
          <FeePlanForm draft={feePlanDraft} onChange={setFeePlanDraft} onSubmit={handleCreateFeePlan} classes={classes ?? []}
            draftStatus={persistentFeePlanDraft.status} draftLastSavedAt={persistentFeePlanDraft.lastSavedAt} />
        </AdminSheet>}
      </>}

      {financePack?.mode === "statement" && !financePack.print && selectedFinanceInvoice && <StatementPreview
        invoice={selectedFinanceInvoice} invoices={selectedStudentInvoices} payments={selectedStudentPayments} loading={!selectedStudentBilling}
        onPrint={() => setFinancePack({ ...financePack, print: true })} onClose={() => backToInvoice(financePack.invoiceId)} />}
      {data && financePack?.print && selectedFinanceInvoice && (financePack.mode === "invoice" || selectedStudentBilling) && (
        <PrintableFinanceModal
          mode={financePack.mode}
          school={data.school}
          invoice={selectedFinanceInvoice}
          studentInvoices={selectedStudentInvoices}
          studentPayments={selectedStudentPayments}
          latestPaymentAttempt={selectedInvoiceLatestPaymentAttempt}
          generatedPaymentLink={financePackPaymentLinks[selectedFinanceInvoice.invoice._id] ?? null}
          paymentEmail={financePackPaymentEmail}
          isGeneratingPaymentLink={isGeneratingFinancePackPaymentLink}
          onPaymentEmailChange={setFinancePackPaymentEmail}
          onGeneratePaymentLink={handleGenerateFinancePackPaymentLink}
          onClose={() => {
            if (financePack.mode === "statement") setFinancePack({ ...financePack, print: false });
            else backToInvoice(financePack.invoiceId);
          }}
        />
      )}
    </div>
  );
}
