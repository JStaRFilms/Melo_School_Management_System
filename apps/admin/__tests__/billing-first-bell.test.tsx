import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import BillingPage from "../app/billing/page";
import { InvoiceDetails } from "../app/billing/components/BillingRecordDetails";
import { FinanceDocument, type StudentStatement } from "../app/billing/components/FinanceDocument";
import { PrintableInvoice } from "../app/billing/components/PrintableFinanceModal";
import type { BillingDashboardData, PaystackProviderModeState } from "../app/billing/types";
import type { PersistentFormDraftOptions } from "@/usePersistentFormDraft";
import { parseDraftPayload } from "@school/shared/drafts";

const mocks = vi.hoisted(() => ({ schoolId: "school", managed: false, schoolAdmin: false, record: vi.fn(), link: vi.fn(), billingData: vi.fn(),
  capabilities: ["finance.reports.view"], params: "", preview: vi.fn(), request: vi.fn(), apply: vi.fn(), decide: vi.fn(), decisionPreview: vi.fn(),
  policy: vi.fn(), savePolicy: vi.fn(), successToast: vi.fn(), approvals: vi.fn(), toggleAddOn: vi.fn(),
  createFeePlan: vi.fn(), draft: vi.fn<[PersistentFormDraftOptions<"fee_plan_builder">], object>(),
  prepareDraft: vi.fn(), discardDraft: vi.fn(), draftCommitted: vi.fn(),
  query: vi.fn(), pages: vi.fn(), deposit: vi.fn(), allocate: vi.fn(), reverse: vi.fn(), reverseManual: vi.fn(), saveProfile: vi.fn(), setProfileStatus: vi.fn(),
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  session: { user: { id: "staff", role: "admin" } },
  workspaceAccess: { state: "ready", branch: { schoolId: mocks.schoolId, status: "active" }, compatibility: { permissionManaged: mocks.managed, legacyIsSchoolAdmin: mocks.schoolAdmin, legacyDefaultSchoolId: "school", legacyUserId: "staff", legacyRole: "admin" }, effectiveCapabilities: mocks.capabilities },
}) }));
vi.mock("qrcode", () => ({ default: { toCanvas: vi.fn(async () => {}) } }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => ({ connected: true, authenticated: true, accountId: "staff" }) }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: mocks.draft }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDirtyForm: () => vi.fn(async () => true) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminFeatures: () => ({ collectionsV2: true }), useAdminNavigation: () => ({
  pathname: "/billing", access: { state: "ready", branch: { schoolId: "school", name: "School" },
    compatibility: { permissionManaged: true }, effectiveCapabilities: mocks.capabilities },
  sections: [{ href: "/billing", label: "Billing & Invoices", classContext: 5 }],
}) }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.successToast } }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.params) }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    switch (getFunctionName(ref)) {
      case "functions/billingApprovals:previewReliefDecision": return mocks.decisionPreview(args);
      case "functions/billingApprovals:getInvoiceReductionPolicy": return args === "skip" ? undefined : mocks.policy(args);
      default: return mocks.query(getFunctionName(ref), args);
    }
  },
  useMutation: (ref: FunctionReference<"mutation">) => new Map([
    ["functions/billing:createFeePlan", mocks.createFeePlan],
    ["functions/billing:toggleInvoiceOptionalLineItem", mocks.toggleAddOn],
    ["functions/billing:reverseManualPayment", mocks.reverseManual],
    ["functions/billingApprovals:requestReliefApproval", mocks.request],
    ["functions/billingApprovals:applyInvoiceReductionDirectly", mocks.apply],
    ["functions/billingApprovals:saveInvoiceReductionPolicy", mocks.savePolicy],
    ["functions/billingApprovals:decideReliefApproval", mocks.decide],
    ["functions/billingSponsorProfiles:saveSponsorProfile", mocks.saveProfile],
    ["functions/billingSponsorProfiles:setSponsorProfileStatus", mocks.setProfileStatus],
    ["functions/billingCredits:recordSponsorCredit", mocks.deposit],
    ["functions/billingCredits:allocateSponsorCredit", mocks.allocate],
    ["functions/billingCredits:reverseLedgerEntry", mocks.reverse],
  ]).get(getFunctionName(ref)) ?? mocks.record,
  useAction: () => mocks.link,
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: unknown) => mocks.preview(getFunctionName(ref), args) }),
  usePaginatedQuery: (ref: FunctionReference<"query">, ...args: unknown[]) => /^functions\/billing(?:Credits:|SponsorProfiles:|ClassBills:|Runs:|:listClassBillingPayments$)/.test(getFunctionName(ref))
    ? mocks.pages(getFunctionName(ref), ...args) : mocks.approvals(ref, ...args),
}));
vi.mock("../app/billing/hooks/useBillingData", () => ({ useBillingData: mocks.billingData }));

const invoice: BillingDashboardData["invoices"][number] = {
  invoice: {
    _id: "invoice", schoolId: "school", feePlanId: "plan", feePlanApplicationId: null, studentId: "student",
    classId: "class", sessionId: "session", termId: "term", invoiceNumber: "INV-1", feePlanNameSnapshot: "Tuition",
    currency: "NGN", lineItems: [{ id: "fee", label: "Tuition", amount: 150000, category: "tuition", order: 0 }], installmentSchedule: [],
    subtotal: 150000, waiverAmount: 0, discountAmount: 0, totalAmount: 150000, amountPaid: 95000, balanceDue: 55000,
    status: "partially_paid", dueDate: 1765454400000, issuedAt: 1764586800000, issuedBy: "staff", notes: null,
    lastPaymentId: "payment", lastPaymentAt: 1764831600000, revokedAt: null, revokedBy: null, revocationReason: null, createdAt: 1764586800000, updatedAt: 1764831600000,
  },
  studentName: "Ada Cole", className: "Primary 4", termName: "First Term", sessionName: "2026/27",
};

function gatewayMode(mode: "test" | "live"): PaystackProviderModeState {
  return { provider: "paystack", mode, isEnabled: false, status: "not_configured", publicKeyMasked: null,
    activeSecretMasked: null, pendingSecretMasked: null, publicKeyFingerprint: null, activeSecretFingerprint: null,
    pendingSecretFingerprint: null, lastValidatedAt: null, lastValidationMessage: null, hasActiveSecret: false,
    hasPendingSecret: false, readyForPayments: false, readyForWebhookVerification: false };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/billing");
  window.sessionStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.schoolId = "school";
  mocks.managed = false;
  mocks.schoolAdmin = false;
  mocks.capabilities = ["finance.reports.view"];
  mocks.params = "";
  for (const mock of [mocks.preview, mocks.request, mocks.apply, mocks.decide, mocks.decisionPreview, mocks.policy, mocks.savePolicy, mocks.successToast, mocks.approvals]) mock.mockReset();
  for (const mock of [mocks.query, mocks.pages, mocks.deposit, mocks.allocate, mocks.reverse, mocks.reverseManual, mocks.saveProfile, mocks.setProfileStatus]) mock.mockReset();
  mocks.pages.mockReturnValue({ results: [], status: "Exhausted" });
  mocks.record.mockReset();
  mocks.createFeePlan.mockReset().mockResolvedValue(null);
  mocks.prepareDraft.mockReset().mockResolvedValue({ draftId: "draft", expectedRevision: 3 });
  mocks.discardDraft.mockReset().mockResolvedValue(undefined);
  mocks.draftCommitted.mockReset();
  mocks.draft.mockReset().mockReturnValue({ serverDraft: null, isOnline: true, prepareSubmission: mocks.prepareDraft,
    handleDiscardDraft: mocks.discardDraft, submissionSucceeded: mocks.draftCommitted, submissionFailed: vi.fn() });
  mocks.toggleAddOn.mockReset();
  mocks.link.mockReset();
  mocks.billingData.mockClear();
  mocks.billingData.mockReturnValue({ data: {
    school: { id: "school", name: "School", slug: "school" },
    settings: { invoicePrefix: "INV", defaultCurrency: "NGN", defaultDueDays: 14, paymentProviderMode: "test", allowManualPayments: true, allowOnlinePayments: true },
    paymentGateway: { provider: "paystack", activeMode: "test", allowOnlinePayments: true, readyForPayments: true,
      modes: { test: gatewayMode("test"), live: gatewayMode("live") } },
    invoices: [invoice], feePlans: [], payments: [{
      payment: { _id: "payment", invoiceId: "invoice", reference: "PAY-1", provider: "paystack", paymentMethod: "online",
        amountReceived: 35000, amountApplied: 35000, unappliedAmount: 0, status: "successful", applicationStatus: "applied", receivedAt: 1764831600000 },
      invoiceNumber: "INV-1", studentName: "Ada Cole", className: "Primary 4", termName: "First Term", sessionName: "2026/27",
    }],
  }, classNameById: new Map() });
});

it("opens the Collections handoff in scoped Billing and returns focus on Escape", () => {
  mocks.capabilities.push("finance.invoices.issue");
  mocks.params = "schoolId=school&classId=class&sessionId=session&termId=term&from=collections&oneOff=1";
  mocks.query.mockImplementation((name: string) => name.endsWith(":getBillingClassContext")
    ? { className: "Primary 4", sessionName: "2026/27", termName: "First Term" } : undefined);
  render(<BillingPage />);
  const dialog = screen.getByRole("dialog", { name: "Create one-off bill" });
  expect(dialog).toHaveAccessibleDescription("Primary 4 · First Term · 2026/27 · NGN");
  expect(within(dialog).queryByRole("combobox", { name: "Class" })).not.toBeInTheDocument();
  expect(mocks.pages).toHaveBeenCalledWith("functions/billingClassBills:listAdHocBillRecipients",
    { schoolId: "school", classId: "class", sessionId: "session", termId: "term" }, { initialNumItems: 25 });
  const request = new Event("cancel", { bubbles: true, cancelable: true });
  fireEvent(dialog, request);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create one-off bill" })).toHaveFocus();
  expect(screen.getByRole("link", { name: "Back to Collections" })).toHaveAttribute("href",
    "/billing/collections?schoolId=school&classId=class&sessionId=session&termId=term&focus=oneOffBill");
});

it("keeps one-off billing in the invoice toolbar and asks for scope only in the dialog", () => {
  mocks.capabilities.push("finance.invoices.issue");
  mocks.query.mockImplementation((name: string, args: unknown) => {
    if (args === "skip") return undefined;
    if (name.endsWith(":listClasses")) return [{ _id: "class", name: "Primary 4" }];
    if (name.endsWith(":listSessions")) return [{ _id: "session", name: "2026/27", isActive: true }];
    if (name.endsWith(":listTermsBySession")) return [{ _id: "term", name: "First Term", isActive: true }];
  });
  render(<BillingPage />);
  expect(screen.queryByRole("button", { name: "Create one-off bill" })).not.toBeInTheDocument();
  expect(mocks.query).not.toHaveBeenCalledWith("functions/academic/academicSetup:listSessions", expect.any(Object));
  fireEvent.click(within(screen.getByRole("navigation", { name: "Billing views" })).getByRole("button", { name: "Invoices" }));
  const search = screen.getByRole("searchbox", { name: "Search invoices" });
  const trigger = screen.getByRole("button", { name: "Create one-off bill" });
  expect(screen.getByRole("group", { name: "Invoice toolbar" })).toContainElement(trigger);
  const entries = within(screen.getByRole("region", { name: "Recent invoices" }));
  const badge = entries.getByText(/Part-paid · .*55,000.* due/);
  expect(badge.parentElement).toHaveClass("border-dashed");
  fireEvent.change(search, { target: { value: "no match" } });
  expect(entries.getByText("No invoices match your search.")).toBeVisible();
  fireEvent.change(search, { target: { value: "INV-1" } });
  expect(entries.getByRole("button", { name: /INV-1.*Ada Cole/ })).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Class" })).not.toBeInTheDocument();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Create one-off bill" });
  const next = within(dialog).getByRole("button", { name: "Choose students" });
  expect(next).toBeEnabled();
  fireEvent.click(next);
  const bill = screen.getByRole("dialog", { name: "Create one-off bill" });
  expect(bill).toHaveAccessibleDescription("First Term · 2026/27 · NGN");
  expect(within(bill).getByRole("button", { name: /Primary 4/ })).toBeVisible();
});

it("does not offer one-off issuance or invoice overflow to report-only staff", () => {
  render(<BillingPage />);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Billing views" })).getByRole("button", { name: "Invoices" }));
  expect(screen.queryByRole("button", { name: "Create one-off bill" })).not.toBeInTheDocument();
  expect(screen.queryByText("More actions")).not.toBeInTheDocument();
  expect(screen.queryByText("Bill issuance")).not.toBeInTheDocument();
  expect(mocks.pages).not.toHaveBeenCalledWith("functions/billingRuns:listBillingRuns", expect.anything(), expect.anything());
});

it("opens invoice history from the phone toolbar and returns to the same search", async () => {
  mocks.capabilities.push("finance.invoices.issue");
  mocks.pages.mockReturnValue({ results: [{ runId: "run", name: "Science fair materials", state: "ready", savedAt: 1764586800000,
    issued: 4, pending: 8, blocked: 0 }], status: "Exhausted" });
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Invoices" }));
  const toolbar = within(screen.getByRole("group", { name: "Invoice toolbar" }));
  const search = toolbar.getByRole("searchbox", { name: "Search invoices" });
  fireEvent.change(search, { target: { value: "Ada" } });
  const menu = toolbar.getByText("More actions");
  const actions = menu.closest("details");
  if (!actions) throw new Error("Missing toolbar disclosure");
  expect(actions.open).toBe(false);
  fireEvent.click(menu);
  expect(actions.open).toBe(true);
  expect(toolbar.getByRole("button", { name: "Create one-off bill" })).toBeVisible();
  fireEvent.click(within(actions).getByRole("button", { name: "Bill issuance" }));
  const dialog = within(screen.getByRole("dialog", { name: "Bill issuance" }));
  expect(actions.open).toBe(false);
  expect(mocks.pages).toHaveBeenCalledWith("functions/billingRuns:listBillingRuns", { schoolId: "school" }, { initialNumItems: 10 });
  const history = within(dialog.getByRole("list", { name: "Invoice history" }));
  expect(history.getByText("Paused").parentElement).toHaveClass("border-dashed");
  expect(history.getByText("4 issued · 8 pending · 0 blocked")).toBeVisible();
  expect(history.getByRole("button", { name: "Open request: Science fair materials" })).toBeEnabled();
  const back = dialog.getByRole("button", { name: "Back to invoices" });
  back.focus();
  fireEvent.click(back);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => expect(menu).toHaveFocus());
  expect(search).toHaveValue("Ada");
});

it("dismisses the phone actions on Escape without leaving Invoices", () => {
  mocks.capabilities.push("finance.invoices.issue");
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Invoices" }));
  const summary = screen.getByText("More actions");
  fireEvent.click(summary);
  const disclosure = summary.closest("details");
  expect(disclosure?.open).toBe(true);
  fireEvent.keyDown(summary, { key: "Escape" });
  expect(disclosure?.open).toBe(false);
  expect(summary).toHaveFocus();
  expect(screen.getByRole("searchbox", { name: "Search invoices" })).toBeVisible();
});

it("keeps existing NGN requests discoverable after a default currency change", () => {
  mocks.capabilities.push("finance.invoices.issue");
  const { data } = mocks.billingData();
  mocks.billingData.mockReturnValue({ data: { ...data, settings: { ...data.settings, defaultCurrency: "USD" } }, classNameById: new Map() });
  render(<BillingPage />);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Billing views" })).getByRole("button", { name: "Invoices" }));
  expect(screen.queryByRole("button", { name: "Create one-off bill" })).not.toBeInTheDocument();
  expect(screen.getAllByText("Bill issuance")).toHaveLength(2);
});

function showFeePlans() {
  const source = {
    _id: "source-plan", bankAccountId: "source-bank", name: "Upper primary fees", description: "Old term notes", currency: "NGN",
    billingMode: "class_default", targetClassIds: ["class-1"], allowPartialPayments: true, firstPaymentMinMinor: 125050,
    lineItems: [{ id: "source-id", label: "Tuition", amount: 15000, category: "tuition", order: 0 },
      { id: "source-opt", label: "Uniform", amount: 2500, category: "other", order: 1, isOptional: true, isSelected: true }],
    installmentPolicy: { enabled: true, installmentCount: 3, intervalDays: 21, firstDueDays: 9 }, isActive: true,
    usage: { applicationCount: 1, invoiceCount: 1, revocableInvoiceCount: 0, blockedPaidInvoiceCount: 1, cancelledInvoiceCount: 0, canDelete: false },
    createdAt: 1, updatedAt: 1, createdBy: "staff", updatedBy: "staff",
  } as const;
  const { data } = mocks.billingData();
  const classes = [{ _id: "class-1", name: "Primary 1" }, { _id: "class-2", name: "Primary 2" }];
  mocks.billingData.mockReturnValue({ data: { ...data, feePlans: [source,
    { ...source, _id: "copy-plan", name: "COPY OF UPPER PRIMARY FEES", createdAt: 0 },
    { ...source, _id: "existing-plan", name: "Primary 1 fees", createdAt: 0 }], applications: [] }, classes,
    classNameById: new Map(classes.map(option => [option._id, option.name])) });
  mocks.query.mockImplementation((name: string) => name.endsWith(":listBankAccounts") ? [] : undefined);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Fee plans" }));
  return source;
}

it("keeps new fee items when staying in the dialog and waits for the save to finish", async () => {
  mocks.capabilities.push("finance.fee_plans.manage");
  const saved = Promise.withResolvers<null>();
  mocks.createFeePlan.mockReturnValueOnce(saved.promise);
  showFeePlans();
  const plans = within(screen.getByRole("region", { name: "Fee plans" }));
  expect(plans.getByRole("button", { name: "Active" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(plans.getByRole("button", { name: "Archived" }));
  fireEvent.click(plans.getByRole("button", { name: "New fee plan" }));
  const editor = screen.getByRole("dialog", { name: "New fee plan" });
  const form = within(editor);
  fireEvent.change(form.getByRole("textbox", { name: "Plan name" }), { target: { value: "Next term fees" } });
  fireEvent.change(form.getByRole("textbox", { name: "Amount (NGN)" }), { target: { value: "15000.25" } });
  fireEvent.change(form.getByRole("spinbutton", { name: /first part-payment minimum/i }), { target: { value: "125.05" } });
  fireEvent.click(form.getByRole("button", { name: "Add fee item" }));
  const extras = within(form.getByRole("group", { name: "Fee item 2" }));
  fireEvent.change(extras.getByRole("textbox", { name: "Item name" }), { target: { value: "Uniform" } });
  fireEvent.change(extras.getByRole("textbox", { name: "Amount (NGN)" }), { target: { value: "2500.50" } });
  fireEvent.change(extras.getByRole("combobox", { name: "Charge" }), { target: { value: "optional" } });
  fireEvent.click(form.getByRole("button", { name: "Close" }));
  expect(screen.getAllByRole("dialog")).toEqual([editor]);
  expect(extras.getByRole("textbox", { name: "Item name" })).toBeDisabled();
  fireEvent.click(form.getByRole("button", { name: "Keep editing" }));
  expect(extras.getByRole("textbox", { name: "Amount (NGN)" })).toHaveValue("2500.50");
  expect(mocks.discardDraft).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Save fee plan" }));
  await waitFor(() => expect(mocks.createFeePlan).toHaveBeenCalledWith(expect.objectContaining({
    name: "Next term fees", draftId: "draft", expectedDraftRevision: 3, firstPaymentMinMinor: 12505,
    lineItems: [{ label: "Tuition", amount: 15000.25, category: "tuition", isOptional: false },
      { label: "Uniform", amount: 2500.5, category: "other", isOptional: true }],
  })));
  expect(form.getByRole("button", { name: "Saving fee plan…" })).toBeDisabled();
  expect(mocks.successToast).not.toHaveBeenCalled();
  await act(async () => { saved.resolve(null); });
  expect(editor).not.toBeInTheDocument();
  expect(mocks.draftCommitted).toHaveBeenCalledOnce();
  expect(mocks.successToast).toHaveBeenCalledWith("Fee plan saved", { description: "No invoices were issued." });
});

function feePlanDetails() {
  const plan = screen.getByRole("heading", { name: "Upper primary fees" });
  const row = plan.closest("li");
  if (!row) throw new Error("Missing fee plan row");
  fireEvent.click(within(row).getByRole("button", { name: "Details" }));
  return within(screen.getByRole("dialog", { name: "Fee plan details" }));
}

it("opens an independent copy without writes, then saves only the edited plan settings", async () => {
  mocks.capabilities.push("finance.fee_plans.manage");
  const source = showFeePlans();
  fireEvent.click(feePlanDetails().getByRole("button", { name: "Duplicate" }));
  const copy = within(screen.getByRole("dialog", { name: "Duplicate fee plan" }));
  expect(copy.getByRole("textbox", { name: "Plan name" })).toHaveValue("Copy of Upper primary fees (2)");
  expect(copy.getByRole("combobox", { name: "Bank transfer account" })).toHaveValue("");
  expect(copy.getByRole("combobox", { name: "Applies to" })).toHaveValue("");
  expect(copy.getByRole("spinbutton", { name: /first part-payment minimum/i })).toHaveValue(1250.5);
  expect(copy.getByRole("spinbutton", { name: "Days between payments" })).toHaveValue(21);
  fireEvent.click(copy.getByRole("button", { name: "Save fee plan" }));
  expect(copy.getByRole("alert")).toHaveTextContent("Choose which classes can use this plan");
  fireEvent.change(copy.getByRole("combobox", { name: "Applies to" }), { target: { value: "selected" } });
  fireEvent.click(copy.getByRole("checkbox", { name: "Primary 2" }));
  fireEvent.change(copy.getByRole("textbox", { name: "Plan name" }), { target: { value: "Revised primary fees" } });
  fireEvent.change(copy.getAllByRole("textbox", { name: "Amount (NGN)" })[0], { target: { value: "20000" } });
  fireEvent.change(copy.getByRole("combobox", { name: "Online payment options" }), { target: { value: "full" } });
  expect(copy.queryByRole("spinbutton", { name: /first part-payment minimum/i })).not.toBeInTheDocument();
  expect(copy.getByRole("checkbox", { name: /suggested instalment schedule/ })).toBeChecked();
  expect(mocks.draft.mock.lastCall?.[0].isDirty).toBe(false);
  expect(mocks.prepareDraft).not.toHaveBeenCalled();
  expect(mocks.createFeePlan).not.toHaveBeenCalled();
  fireEvent.click(copy.getByRole("button", { name: "Save fee plan" }));

  await waitFor(() => expect(mocks.createFeePlan).toHaveBeenCalledTimes(1));
  expect(mocks.createFeePlan).toHaveBeenCalledWith({ schoolId: "school", draftId: undefined, expectedDraftRevision: undefined,
    bankAccountId: undefined, name: "Revised primary fees", description: undefined, currency: "NGN", billingMode: "class_default",
    targetClassIds: ["class-2"], allowPartialPayments: false, firstPaymentMinMinor: undefined, installmentPolicy: source.installmentPolicy,
    lineItems: [{ label: "Tuition", amount: 20000, category: "tuition", isOptional: false },
      { label: "Uniform", amount: 2500, category: "other", isOptional: true }],
  });
  expect(source.lineItems[0].amount).toBe(15000);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.draftCommitted).not.toHaveBeenCalled();
});

it("warns about matching active names and never replaces an entered name when classes change", () => {
  mocks.capabilities.push("finance.fee_plans.manage");
  showFeePlans();
  fireEvent.click(screen.getByRole("button", { name: "New fee plan" }));
  const editor = within(screen.getByRole("dialog", { name: "New fee plan" }));
  fireEvent.change(editor.getByRole("combobox", { name: "Applies to" }), { target: { value: "one" } });
  fireEvent.change(editor.getByRole("combobox", { name: "Target class" }), { target: { value: "class-1" } });
  const name = editor.getByRole("textbox", { name: "Plan name" });
  expect(name).toHaveValue("Primary 1 fees (2)");
  fireEvent.change(editor.getByRole("combobox", { name: "Target class" }), { target: { value: "class-2" } });
  expect(name).toHaveValue("Primary 2 fees");
  fireEvent.change(name, { target: { value: "  PRIMARY   1 FEES " } });
  fireEvent.change(editor.getByRole("combobox", { name: "Target class" }), { target: { value: "class-1" } });
  expect(name).toHaveValue("  PRIMARY   1 FEES ");
  expect(name).toHaveAccessibleDescription(/An active plan already uses this name/);
});

it("blocks duplicate while a saved draft exists and preserves restored edits through an inline discard prompt", async () => {
  mocks.capabilities.push("finance.fee_plans.manage");
  mocks.draft.mockReturnValue({ serverDraft: { lastSavedAt: 10 }, isOnline: true, handleDiscardDraft: mocks.discardDraft });
  showFeePlans();
  const details = feePlanDetails();
  expect(details.getByRole("button", { name: "Duplicate" })).toBeDisabled();
  expect(details.getByText(/Finish or discard your current fee plan draft/)).toBeVisible();
  fireEvent.click(details.getByRole("button", { name: "Close" }));
  const options = mocks.draft.mock.lastCall?.[0];
  if (!options) throw new Error("Missing recovery options");
  act(() => options.onRestore(parseDraftPayload("fee_plan_builder", { name: "Restored term plan", targetClassIds: ["class-1"],
    lineItems: [{ label: "Tuition", amount: "12000" }] })));
  const editor = screen.getByRole("dialog", { name: "New fee plan" });
  const form = within(editor);
  fireEvent.change(form.getByRole("combobox", { name: "Target class" }), { target: { value: "class-2" } });
  expect(form.getByRole("textbox", { name: "Plan name" })).toHaveValue("Restored term plan");
  fireEvent(editor, new Event("cancel", { bubbles: true, cancelable: true }));
  expect(screen.getAllByRole("dialog")).toEqual([editor]);
  expect(form.getByRole("button", { name: "Keep editing" })).toHaveFocus();
  fireEvent.click(form.getByRole("button", { name: "Keep editing" }));
  expect(form.getByRole("textbox", { name: "Plan name" })).toHaveValue("Restored term plan");
  fireEvent.click(form.getByRole("button", { name: "Discard draft" }));
  fireEvent.click(within(form.getByRole("region", { name: "Discard this draft?" })).getByRole("button", { name: "Discard changes" }));
  await waitFor(() => expect(editor).not.toBeInTheDocument());
  expect(mocks.discardDraft).toHaveBeenCalledTimes(1);
  expect(mocks.createFeePlan).not.toHaveBeenCalled();
});

it("does not offer duplication or new fee plans to read-only staff", () => {
  showFeePlans();
  expect(screen.queryByRole("button", { name: "New fee plan" })).not.toBeInTheDocument();
  expect(feePlanDetails().queryByRole("button", { name: "Duplicate" })).not.toBeInTheDocument();
});

it("opens a confirmed invoice link only in the visible Billing records", () => {
  mocks.params = "invoiceId=invoice";
  render(<BillingPage />);
  expect(screen.getByRole("searchbox", { name: "Search invoices" })).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Invoice details" })).toHaveAccessibleDescription("INV-1");
});

it("links only the invoice’s student name without replacing its action rows", () => {
  const onCreateLink = vi.fn();
  const { rerender } = render(<InvoiceDetails row={invoice} onCreateLink={onCreateLink} onPrint={vi.fn()} onCancelBill={vi.fn()} />);
  expect(screen.queryByRole("link", { name: "Ada Cole" })).not.toBeInTheDocument();
  mocks.capabilities.push("academic.report_cards.preview");
  rerender(<InvoiceDetails row={invoice} onCreateLink={onCreateLink} onPrint={vi.fn()} onCancelBill={vi.fn()} />);
  expect(screen.getByRole("link", { name: "Ada Cole" })).toHaveAttribute("href", "/admin/records/student?schoolId=school&studentId=student&classId=class&sessionId=session&termId=term");
  const actions = within(screen.getByRole("region", { name: "Invoice actions" }));
  const payment = actions.getByRole("button", { name: "Create payment link" });
  expect(payment).toHaveAccessibleDescription("Make a link someone can use to pay this invoice online.");
  expect(actions.getByRole("button", { name: "Cancel bill" })).toBeVisible();
  expect(actions.getByRole("button", { name: "Print / Save PDF" })).toBeVisible();
  fireEvent.click(payment);
  expect(onCreateLink).toHaveBeenCalledOnce();
});

it("opens filtered invoices when staff follow a class-context link", () => {
  mocks.managed = true;
  mocks.params = "schoolId=school&classId=class&sessionId=session&termId=term";
  mocks.query.mockImplementation((name: string, args: unknown) =>
    args !== "skip" && name.endsWith(":getBillingClassContext") ? { className: "Primary 4", termName: "First Term", sessionName: "2026/27" } : undefined);
  render(<BillingPage />);
  expect(screen.getByRole("searchbox", { name: "Search invoices" })).toBeVisible();
  expect(screen.getByRole("navigation", { name: "Class context views" })).toHaveTextContent("Billing & Invoices");
  expect(mocks.billingData).toHaveBeenLastCalledWith({ classId: "class", sessionId: "session", termId: "term", status: "", search: "" }, "school", expect.anything(), false, false, true, false);
  expect(screen.getByRole("heading", { name: "Primary 4", level: 1 })).toBeVisible();
  const tabs = within(screen.getByRole("navigation", { name: "Billing views" }));
  expect(tabs.getAllByRole("button").map(button => button.textContent)).toEqual(["Invoices", "Payments"]);
  const loadMore = vi.fn();
  mocks.pages.mockReturnValue({ status: "CanLoadMore", results: [], loadMore });
  fireEvent.click(tabs.getByRole("button", { name: "Payments" }));
  expect(screen.getByText("No matching payments in the records checked so far.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Check older payments" }));
  expect(loadMore).toHaveBeenCalledWith(30);
  mocks.pages.mockReturnValue({ status: "Exhausted", results: [{ id: "receipt", reference: "SPLIT-1", receivedAt: 1764831600000,
    reversed: false, status: "successful", provider: "paystack", paymentMethod: "online", allocations: [{ invoiceId: "invoice", invoiceNumber: "INV-1", studentName: "Ada Cole", currency: "NGN", amountMinor: 2500000 }] }] });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search payments" }), { target: { value: "SPLIT-1" } });
  expect(mocks.pages).toHaveBeenCalledWith("functions/billing:listClassBillingPayments",
    expect.objectContaining({ schoolId: "school", classId: "class", sessionId: "session", termId: "term" }), expect.anything());
  expect(screen.queryByText("PAY-1")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Recent payments" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /SPLIT-1/ }));
  const payment = within(screen.getByRole("dialog", { name: "Payment details" }));
  expect(payment.getByRole("region", { name: "Amount applied here" })).toHaveTextContent("₦25,000");
  expect(payment.getByRole("region", { name: "Bank settlement" })).toBeVisible();
  fireEvent.click(payment.getByRole("button", { name: "View invoice" }));
  expect(tabs.getByRole("button", { name: "Payments" })).toHaveAttribute("aria-current", "page");
  const invoice = within(screen.getByRole("dialog", { name: "Invoice details" }));
  expect(invoice.getByRole("region", { name: "Invoice breakdown" })).toBeVisible();
  fireEvent.click(invoice.getByRole("button", { name: "Back to payment" }));
  expect(screen.getByRole("dialog", { name: "Payment details" })).toHaveTextContent("SPLIT-1");
  expect(screen.getByRole("link", { name: "All-school Billing" })).toHaveAttribute("href", "/billing");
});

it.each(["schoolId", "classId", "sessionId", "termId"])("does not load billing for an invalid %s", key => {
  const params = new URLSearchParams("schoolId=school&classId=class&sessionId=session&termId=term");
  params.set(key, "other");
  mocks.params = params.toString();
  mocks.query.mockImplementation((_name: string, args: unknown) => args === "skip" ? undefined : null);
  render(<BillingPage />);
  expect(screen.getByRole("status")).toHaveTextContent("isn’t available in your branch");
  expect(mocks.billingData).not.toHaveBeenCalled();
});

function openInvoice() {
  fireEvent.click(screen.getByRole("button", { name: /PAY-1/ }));
  const payment = within(screen.getByRole("dialog", { name: "Payment details" }));
  expect(payment.getByRole("region", { name: "Bank settlement" })).toHaveTextContent(/does not confirm/);
  expect(payment.queryByRole("link", { name: "View settlement records" })).not.toBeInTheDocument();
  fireEvent.click(payment.getByRole("button", { name: "View invoice" }));
  return within(screen.getByRole("dialog", { name: "Invoice details" }));
}

const cardigan = { id: "cardigan", label: "Cardigan", amount: 10_000, category: "other" as const, order: 1, isOptional: true, isSelected: false };
const bus = { ...cardigan, id: "bus", label: "Bus", amount: 60_000, order: 2, isSelected: undefined };

it("uses the selected branch to change add-ons and keeps the displayed selection on error", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.invoices.issue");
  mocks.toggleAddOn.mockRejectedValue({ data: "A payment may still be in progress." });
  const baseline = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data,
    invoices: [{ ...invoice, invoice: { ...invoice.invoice, lineItems: [...invoice.invoice.lineItems, cardigan, bus] } }],
  } });
  render(<BillingPage />);
  const details = openInvoice();
  const breakdown = within(details.getByRole("region", { name: "Invoice breakdown" }));
  expect(breakdown.getByText("Bus")).toBeVisible();
  expect(breakdown.queryByText("Cardigan")).not.toBeInTheDocument();
  const addOns = within(details.getByRole("region", { name: "Optional add-ons" }));
  const locked = addOns.getByRole("checkbox", { name: /Bus — ₦60,000/ });
  expect(locked).toBeChecked();
  expect(locked).toBeDisabled();
  expect(locked).toHaveAccessibleDescription(/less than the amount already paid/);
  const input = addOns.getByRole("checkbox", { name: /Cardigan — ₦10,000/ });
  fireEvent.click(input);
  expect(mocks.toggleAddOn).toHaveBeenCalledWith({ schoolId: "school", invoiceId: "invoice", lineItemId: "cardigan", isSelected: true });
  expect(await addOns.findByRole("alert")).toHaveTextContent("A payment may still be in progress.");
  expect(input).not.toBeChecked();
});

it("keeps waived add-ons locked for issuers and hides controls from read-only staff", () => {
  const baseline = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data,
    invoices: [{ ...invoice, invoice: { ...invoice.invoice, status: "waived", balanceDue: 0, lineItems: [cardigan] } }],
  } });
  const { rerender } = render(<BillingPage />);
  const details = openInvoice();
  expect(details.queryByRole("checkbox", { name: /Cardigan/ })).not.toBeInTheDocument();
  mocks.capabilities.push("finance.invoices.issue");
  rerender(<BillingPage />);
  expect(details.getByRole("checkbox", { name: /Cardigan/ })).toBeDisabled();
  expect(details.getByText("Add-ons can only be changed on open bills.")).toBeVisible();
});

it("preselects documented arrears from invoice details for manual payment, but does not offer a payment link", () => {
  mocks.capabilities.push("finance.payments.record_manual", "finance.invoices.issue");
  const baseline = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data,
    invoices: [{ ...invoice, invoice: { ...invoice.invoice, requiresOldestFirstPayment: true } }],
  } });
  render(<BillingPage />);
  const details = openInvoice();
  expect(details.getByRole("button", { name: "Record payment" })).toBeVisible();
  expect(details.queryByRole("button", { name: "Create payment link" })).not.toBeInTheDocument();
  const opener = details.getByRole("button", { name: "Print / Save PDF" });
  fireEvent.click(opener);
  const preview = within(screen.getByRole("dialog", { name: "Student billing invoice" }));
  expect(preview.getByRole("button", { name: "Print / Save PDF" })).toBeEnabled();
  expect(preview.queryByRole("heading", { name: "Online payment link" })).not.toBeInTheDocument();
  fireEvent.click(preview.getByRole("button", { name: "Close document" }));
  expect(opener).toHaveFocus();
  const reopenedDetails = within(screen.getByRole("dialog", { name: "Invoice details" }));
  fireEvent.click(reopenedDetails.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  expect(form.getByRole("combobox", { name: "Invoice" })).toHaveValue("Ada Cole · INV-1");
  expect(form.getByText("Past due")).toBeVisible();
});

it("opens the statement directly, scopes the read to the source invoice, and restores the exact action on Escape", () => {
  mocks.capabilities.push("finance.invoices.issue");
  render(<BillingPage />);
  const opener = openInvoice().getByRole("button", { name: "View statement" });
  fireEvent.click(opener);
  const preview = screen.getByRole("dialog", { name: "Statement of account" });
  expect(within(preview).getByRole("status")).toHaveTextContent("Loading the statement");
  expect(within(preview).getByRole("button", { name: "Print / Save PDF" })).toBeDisabled();
  expect(mocks.query).toHaveBeenCalledWith("functions/billing:getPrintableStudentStatement", { schoolId: "school", invoiceId: "invoice" });
  fireEvent(preview, new Event("cancel", { cancelable: true }));
  expect(opener).toHaveFocus();
});

it("reuses only a matching unpaid Paystack attempt and shows the checkout total outside the paper", () => {
  mocks.capabilities.push("finance.invoices.issue");
  const attempt = { invoiceId: "invoice", provider: "paystack", providerMode: "test", currency: "NGN",
    amount: 55500, schoolAmountKobo: 5500000, authorizationUrl: "https://checkout.paystack.com/still-open", paymentId: null };
  mocks.query.mockImplementation((name, args) => name === "functions/billing:listBillingPaymentAttemptsForInvoice" && args !== "skip" ? [
    { attempt: { ...attempt, authorizationUrl: "http://wrong.example" } },
    { attempt: { ...attempt, currency: "USD", authorizationUrl: "https://checkout.paystack.com/wrong-currency" } },
    { attempt: { ...attempt, schoolAmountKobo: 5500001, authorizationUrl: "https://checkout.paystack.com/wrong-amount" } },
    { attempt: { ...attempt, paymentId: "settled", authorizationUrl: "https://checkout.paystack.com/paid" } },
    { attempt },
  ] : undefined);
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Print / Save PDF" }));
  const preview = within(screen.getByRole("dialog", { name: "Student billing invoice" }));
  expect(preview.getByRole("link", { name: "Pay online" })).toHaveAttribute("href", attempt.authorizationUrl);
  expect(preview.getByText(/Checkout total:.*55,500/)).toBeVisible();
  expect(within(preview.getByRole("article")).queryByText(/Checkout total/)).not.toBeInTheDocument();
  expect(mocks.link).not.toHaveBeenCalled();
});

it.each([["paid", "Paid"], ["partially_paid", "Part-paid"], ["overdue", "Overdue"], ["waived", "Reduced"]])("prints %s as %s", (status, label) => {
  render(<FinanceDocument row={{ ...invoice, invoice: { ...invoice.invoice, status } }} asOf={invoice.invoice.issuedAt}
    school={{ id: "school", name: "School", slug: "school" }} />);
  expect(screen.getByText(label)).toBeVisible();
});

it.each([6, 44])("keeps all %s invoice items in a single flowing table, separate from screen controls", count => {
  const row = { ...invoice, invoice: { ...invoice.invoice, lineItems: Array.from({ length: count }, (_, i) => ({
    ...invoice.invoice.lineItems[0], id: `item-${i}`, label: `Fee ${i + 1}`,
  })) } };
  const { container } = render(<PrintableInvoice row={row} asOf={row.invoice.issuedAt} school={{ id: "school", name: "School", slug: "school" }}
    onClose={vi.fn()} payment={{ url: null, loading: false, email: "", busy: false, onEmailChange: vi.fn(), onGenerate: vi.fn() }} />);
  const paper = within(screen.getByRole("article"));
  expect(paper.getAllByRole("table")).toHaveLength(1);
  expect(paper.getAllByRole("row")).toHaveLength(count + 1);
  expect(paper.getByText("Bank transfer details are unavailable for INV-1. Contact the school for payment instructions.")).toBeVisible();
  expect(paper.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Online payment link" }).closest(".print\\:hidden")).toBeTruthy();
  expect(container.querySelector("style")?.textContent).toContain("display: table-header-group");
});

it.each([[4, true], [10, false], [36, true]] as const)("shows %s statement entries with running balances only when reconciled (%s)", (count, reconciled) => {
  const statement: StudentStatement = { reconciled, invoices: [{ ...invoice, invoice: {
    ...invoice.invoice, amountPaid: count - 1, balanceDue: invoice.invoice.totalAmount - count + 1,
  } }], activity: Array.from({ length: count - 1 }, (_, i) => ({ key: `payment-${i}`, at: invoice.invoice.issuedAt + i + 1,
    reference: `Receipt ${i + 1}`, invoiceNumbers: ["INV-1"], kind: "Payment", amountMinor: 100 })) };
  render(<FinanceDocument row={invoice} statement={statement} asOf={invoice.invoice.dueDate} school={{ id: "school", name: "School", slug: "school" }} />);
  expect(screen.getAllByRole("row")).toHaveLength(count + 1);
  expect(screen.getByText("All available terms · NGN")).toBeVisible();
  expect(screen.getByText("Class on INV-1")).toBeVisible();
  expect(!!screen.queryByRole("columnheader", { name: "Running balance" })).toBe(reconciled);
  expect(!!screen.queryByRole("note")).toBe(!reconciled);
});

const overdueInvoice = { ...invoice, studentName: "Ibrahim Bello", className: "JSS 2", termName: "Second Term", sessionName: "2025/26",
  invoice: { ...invoice.invoice, _id: "overdue", studentId: "ibrahim", invoiceNumber: "INV-204", status: "overdue", balanceDue: 12000 } };
const reviewedInvoice = { ...overdueInvoice,
  invoice: { ...overdueInvoice.invoice, _id: "reviewed", invoiceNumber: "OF-13", requiresOldestFirstPayment: true } };

function showPaymentInvoices(...invoices: BillingDashboardData["invoices"]) {
  const existing = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...existing, data: { ...existing.data, invoices } });
}

function searchInvoices(dialog: ReturnType<typeof within>, query: string) {
  const field = dialog.getByRole("combobox", { name: "Invoice" });
  fireEvent.change(field, { target: { value: query } });
  return field;
}

it.each(["ibRAhim", "inv-204", "JSS 2", "2025/26 second", "ibrahim jss 2"])("finds a payable invoice by %s", query => {
  mocks.capabilities.push("finance.payments.record_manual");
  showPaymentInvoices(invoice, overdueInvoice);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const dialog = within(screen.getByRole("dialog", { name: "Record payment" }));
  const field = searchInvoices(dialog, query);
  const result = dialog.getByRole("option", { name: /Ibrahim Bello.*INV-204.*JSS 2.*Second Term.*2025\/26.*12,000.*Past due/ });
  expect(within(dialog.getByRole("listbox", { name: "Invoice" })).getAllByRole("option")).toEqual([result]);
  fireEvent.click(result);
  expect(field).toHaveValue("Ibrahim Bello · INV-204");
  expect(dialog.queryByRole("listbox")).not.toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "Record payment" })).toBeEnabled();
});

it("selects with the keyboard, clears and reselects an invoice, and dismisses results without closing the payment form", () => {
  mocks.capabilities.push("finance.payments.record_manual");
  showPaymentInvoices(invoice, overdueInvoice);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const dialog = within(screen.getByRole("dialog", { name: "Record payment" }));
  const field = dialog.getByRole("combobox", { name: "Invoice" });
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(field).toHaveAttribute("aria-activedescendant", dialog.getByRole("option", { name: /Ada Cole/ }).id);
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(field).toHaveAttribute("aria-activedescendant", dialog.getByRole("option", { name: /Ibrahim Bello/ }).id);
  fireEvent.keyDown(field, { key: "ArrowUp" });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(field).toHaveValue("Ada Cole · INV-1");
  fireEvent.change(dialog.getByLabelText("Amount received (NGN)"), { target: { value: "2000" } });
  fireEvent.click(dialog.getByRole("button", { name: "Clear invoice selection" }));
  expect(field).toHaveFocus();
  expect(field).toHaveValue("");
  expect(dialog.getByLabelText("Amount received")).toHaveValue(null);
  expect(dialog.getByRole("button", { name: "Record payment" })).toBeDisabled();
  searchInvoices(dialog, "ibrahim");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(field).toHaveValue("Ibrahim Bello · INV-204");
  fireEvent.click(field);
  expect(field).toHaveAttribute("aria-expanded", "true");
  expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false);
  expect(field).toHaveAttribute("aria-expanded", "false");
  expect(field).toHaveValue("Ibrahim Bello · INV-204");
  expect(screen.getByRole("dialog", { name: "Record payment" })).toBeVisible();
  searchInvoices(dialog, "ada");
  fireEvent.keyDown(field, { key: "Escape" });
  expect(field).toHaveValue("");
  expect(dialog.getByRole("button", { name: "Record payment" })).toBeDisabled();
  expect(mocks.record).not.toHaveBeenCalled();
});

it("excludes bills requiring reviewed checkout from creating a payment link", () => {
  const action = "Create payment link";
  mocks.capabilities.push("finance.payments.record_manual", "finance.invoices.issue");
  showPaymentInvoices(invoice, overdueInvoice, reviewedInvoice);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: action }));
  const dialog = within(screen.getByRole("dialog", { name: action }));
  searchInvoices(dialog, "ibrahim");
  expect(dialog.getByRole("option", { name: /INV-204/ })).toBeVisible();
  expect(dialog.queryByRole("option", { name: /OF-13/ })).not.toBeInTheDocument();
  searchInvoices(dialog, "OF-13");
  expect(dialog.getByText("No matches. Try another search.")).toBeVisible();
  expect(dialog.getByRole("button", { name: action })).toBeDisabled();
});

it("finds documented arrears and records a manual cash payment against the selected invoice", async () => {
  mocks.capabilities.push("finance.payments.record_manual");
  showPaymentInvoices(invoice, reviewedInvoice);
  mocks.record.mockResolvedValue({ payment: { status: "successful", amountApplied: 2500, reference: "ARREARS-1" }, invoice: { balanceDue: 9500 } });
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  const field = searchInvoices(form, "of-13");
  fireEvent.click(form.getByRole("option", { name: /OF-13.*Past due/ }));
  expect(field).toHaveValue("Ibrahim Bello · OF-13");
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "2500" } });
  fireEvent.change(form.getByLabelText("Receipt or transfer reference"), { target: { value: "ARREARS-1" } });
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: "reviewed", amountReceived: 2500, paymentMethod: "cash" }));
  expect(await screen.findByRole("dialog", { name: "Payment recorded" })).toBeVisible();
});

it("shows the older unpaid balance for the selected learner and switches to the oldest bill", () => {
  mocks.capabilities.push("finance.payments.record_manual");
  const arrears = { ...reviewedInvoice, studentName: invoice.studentName, invoice: { ...reviewedInvoice.invoice,
    studentId: invoice.invoice.studentId, dueDate: invoice.invoice.dueDate - 2 } };
  const olderBill = { ...invoice, invoice: { ...invoice.invoice, _id: "older", invoiceNumber: "INV-OLD", dueDate: invoice.invoice.dueDate - 1, balanceDue: 8000 } };
  showPaymentInvoices(invoice, overdueInvoice, olderBill, arrears);
  render(<BillingPage />);
  const details = openInvoice();
  fireEvent.click(details.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  expect(form.getByText(/This learner also has older unpaid bills \(₦20,000 due\)/)).toBeVisible();
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  fireEvent.click(form.getByRole("button", { name: "Switch to oldest unpaid bill" }));
  expect(form.getByRole("combobox", { name: "Invoice" })).toHaveValue("Ada Cole · OF-13");
  expect(form.getByLabelText("Amount received (NGN)")).toHaveValue(null);
  expect(mocks.record).not.toHaveBeenCalled();
});

function openPayment(provider: string, status = "successful", fundingSource = "family") {
  const baseline = mocks.billingData();
  const [row] = baseline.data.payments;
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data, payments: [{ ...row, payment: { ...row.payment,
    provider, status, fundingSource, paymentMethod: provider === "manual" ? "cash" : "online" } }] } });
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: /PAY-1/ }));
  return within(screen.getByRole("dialog", { name: "Payment details" }));
}

it.each([
  ["paystack", "successful", "family", true], ["manual", "reversed", "family", true],
  ["manual", "successful", "sponsor", true], ["manual", "successful", "family", false],
])("hides reversal for %s / %s / %s with manual permission %s", (provider, status, funding, allowed) => {
  if (allowed) mocks.capabilities.push("finance.payments.record_manual");
  expect(openPayment(provider, status, funding).queryByRole("button", { name: "Reverse manual payment" })).not.toBeInTheDocument();
});

it("reviews before and after balances and confirms a manual reversal with a reason", async () => {
  mocks.capabilities.push("finance.payments.record_manual");
  mocks.query.mockImplementation((name: string) => name.endsWith(":previewManualPaymentReversal") ? {
    current: { balanceDue: 55000 }, projected: { balanceDue: 90000 }, paymentReference: "PAY-1", invoiceNumber: "INV-1",
    currency: "NGN", amountMinor: 3_500_000, blockedReason: null, reviewedVersion: "reviewed-invoice",
  } : undefined);
  mocks.reverseManual.mockResolvedValue("reversal-entry");
  fireEvent.click(openPayment("manual", "reconciled").getByRole("button", { name: "Reverse manual payment" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reverse manual payment" }));
  expect(dialog.getByRole("region", { name: "Payment and invoice" })).toHaveTextContent(/PAY-1.*₦35,000.*INV-1.*Balance before reversal₦55,000.*Balance after reversal₦90,000/);
  const submit = dialog.getByRole("button", { name: "Reverse payment" });
  expect(submit).toBeDisabled();
  fireEvent.change(dialog.getByLabelText("Reason for reversal"), { target: { value: "Applied to the wrong invoice" } });
  expect(submit).toBeDisabled();
  fireEvent.click(dialog.getByRole("checkbox", { name: /the original payment in the audit log/ }));
  fireEvent.click(submit);
  expect(mocks.reverseManual).toHaveBeenCalledWith({ schoolId: "school", paymentId: "payment", reason: "Applied to the wrong invoice",
    idempotencyKey: expect.any(String), expectedInvoiceVersion: "reviewed-invoice" });
  expect(await dialog.findByRole("status")).toHaveTextContent("Payment reversed.");
});

it("uses the server's applied amount and balance after recording against the selected invoice", async () => {
  mocks.capabilities.push("finance.payments.record_manual");
  mocks.record.mockResolvedValue({ payment: { status: "successful", amountApplied: 25000, reference: "RCT-1" }, invoice: { balanceDue: 30000 } });
  render(<BillingPage />);
  const detail = openInvoice();
  fireEvent.click(detail.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  expect(form.getByRole("combobox", { name: "Invoice" })).toHaveValue("Ada Cole · INV-1");
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  const referenceForm = form.getByLabelText<HTMLInputElement>("Receipt or transfer reference").form;
  if (!referenceForm) throw new Error("Reference field must belong to the payment form");
  fireEvent.submit(referenceForm);
  expect(form.getByRole("alert")).toHaveTextContent("Enter the receipt or transfer reference.");
  const generate = form.getByRole("button", { name: "Generate reference" });
  expect(generate).toHaveAttribute("type", "button");
  expect(generate).toBeEnabled();
  fireEvent.click(generate);
  expect(form.getByLabelText<HTMLInputElement>("Melo reference").value).toMatch(/^REC-/);
  expect(form.queryByRole("alert")).not.toBeInTheDocument();
  const useActual = form.getByRole("button", { name: "Use actual reference" });
  expect(useActual).toHaveAttribute("type", "button");
  fireEvent.click(useActual);
  const reference = form.getByLabelText("Receipt or transfer reference");
  expect(reference).toHaveFocus();
  expect(reference).toHaveValue("");
  expect(form.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.change(reference, { target: { value: "RCT-1" } });
  expect(form.getByRole("button", { name: "Generate reference" })).toBeDisabled();
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.link).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recorded" }));
  expect(outcome.getByRole("status")).toHaveTextContent(/25,000.*applied to INV-1/);
  expect(outcome.getByRole("region", { name: "Updated invoice balance" })).toHaveTextContent(/Still due.*30,000/);
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: "invoice", reference: "RCT-1", amountReceived: 25000 }));
  fireEvent.click(outcome.getByRole("button", { name: "Back to Payments" }));
  expect(screen.getByRole("button", { name: "Payments" })).toHaveAttribute("aria-current", "page");
});

it("records a payment in the selected branch even when HQ is the session default", async () => {
  mocks.schoolId = "annex";
  mocks.managed = true;
  mocks.capabilities.push("finance.payments.record_manual");
  const annexInvoice = { ...invoice, invoice: { ...invoice.invoice, _id: "annex-invoice", schoolId: "annex", invoiceNumber: "ANNEX-1" } };
  const existing = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...existing, data: { ...existing.data,
    school: { id: "annex", name: "Annex", slug: "annex" }, invoices: [annexInvoice], payments: [],
  } });
  mocks.record.mockResolvedValue({ payment: { status: "successful", amountApplied: 25000, reference: "ANNEX-RECEIPT" }, invoice: { balanceDue: 30000 } });
  render(<BillingPage />);
  expect(mocks.billingData).toHaveBeenLastCalledWith(expect.anything(), "annex", expect.anything(), false, false, false, false);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const dialog = within(screen.getByRole("dialog", { name: "Record payment" }));
  searchInvoices(dialog, "annex-1");
  fireEvent.click(dialog.getByRole("option", { name: /ANNEX-1/ }));
  fireEvent.change(dialog.getByLabelText(/Amount received/), { target: { value: "25000" } });
  fireEvent.change(dialog.getByLabelText("Receipt or transfer reference"), { target: { value: "ANNEX-RECEIPT" } });
  fireEvent.click(dialog.getByRole("button", { name: "Record payment" }));
  await screen.findByRole("dialog", { name: "Payment recorded" });
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "annex", invoiceId: "annex-invoice" }));
  expect(screen.queryByText("INV-1")).not.toBeInTheDocument();
});

it("keeps the exact submitted bank transfer reference when the connection drops", async () => {
  mocks.capabilities.push("finance.payments.record_manual");
  mocks.record.mockRejectedValue(new Error("Disconnected"));
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  searchInvoices(form, "INV-1");
  fireEvent.click(form.getByRole("option", { name: /INV-1/ }));
  fireEvent.change(form.getByLabelText("Payment method"), { target: { value: "bank_transfer" } });
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  fireEvent.change(form.getByLabelText("Receipt or transfer reference"), { target: { value: "  Bank-Ref-42  " } });
  const generate = form.getByRole("button", { name: "Generate reference" });
  expect(generate).toBeDisabled();
  fireEvent.click(generate);
  expect(form.getByLabelText("Receipt or transfer reference")).toHaveValue("  Bank-Ref-42  ");
  expect(mocks.record).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recording not confirmed" }));
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ reference: "Bank-Ref-42", paymentMethod: "bank_transfer" }));
  expect(outcome.getByRole("alert")).toHaveTextContent(/check payments for Bank-Ref-42/i);
  expect(outcome.getByLabelText("Receipt or transfer reference")).toHaveValue("Bank-Ref-42");
  expect(outcome.queryByRole("button", { name: "Generate reference" })).not.toBeInTheDocument();
  expect(outcome.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
});

it("generates a draft only and locks the submitted Melo reference if recording is unconfirmed", async () => {
  mocks.capabilities.push("finance.payments.record_manual");
  mocks.record.mockResolvedValue({ payment: { status: "pending" } });
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  searchInvoices(form, "INV-1");
  fireEvent.click(form.getByRole("option", { name: /INV-1/ }));
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  fireEvent.click(form.getByRole("button", { name: "Generate reference" }));
  const field = form.getByLabelText<HTMLInputElement>("Melo reference");
  const reference = field.value;
  expect(reference).toMatch(/^REC-[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);
  expect(field).toHaveAttribute("readonly");
  expect(field).toHaveAccessibleDescription(/not proof of payment/);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.link).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  expect(form.getByRole("button", { name: "Use actual reference" })).toBeDisabled();
  if (!field.form) throw new Error("Reference field must belong to the payment form");
  fireEvent.submit(field.form);
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recording not confirmed" }));
  expect(mocks.record).toHaveBeenCalledTimes(1);
  expect(mocks.record).toHaveBeenCalledWith({ schoolId: "school", invoiceId: "invoice", reference, amountReceived: 25000, paymentMethod: "cash", notes: undefined });
  expect(outcome.getByLabelText("Melo reference")).toHaveValue(reference);
  expect(outcome.getByRole("alert")).toHaveTextContent(`Check Payments for ${reference}`);
  expect(outcome.queryByRole("button", { name: /Generate reference|Use actual reference|Record payment/ })).not.toBeInTheDocument();
});

it("creates a link without recording a payment or changing the displayed invoice balance", async () => {
  mocks.capabilities.push("finance.invoices.issue");
  mocks.link.mockResolvedValue({ authorizationUrl: "https://checkout.example.test/link" });
  mocks.query.mockImplementation((name: string) => name.endsWith(":getInvoiceSplitPreview") ? {
    quote: "reviewed", breakdown: { minimumPartialPaymentKobo: 328_500 },
  } : undefined);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Create payment link" }));
  const form = within(screen.getByRole("dialog", { name: "Create payment link" }));
  searchInvoices(form, "ada primary 4");
  fireEvent.click(form.getByRole("option", { name: /INV-1/ }));
  expect(form.getByText(/minimum part payment:.*3,285/i)).toBeVisible();
  expect(form.getByLabelText("Amount to request (NGN)")).toHaveValue(55000);
  expect(form.queryByRole("button", { name: "Generate reference" })).not.toBeInTheDocument();
  expect(form.queryByLabelText(/reference/i)).not.toBeInTheDocument();
  fireEvent.change(form.getByLabelText("Payer email"), { target: { value: "parent@example.test" } });
  fireEvent.click(form.getByRole("button", { name: "Create payment link" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment link ready" }));
  expect(outcome.getByRole("region", { name: "Checkout link" })).toHaveTextContent(/Invoice still due.*55,000/);
  expect(outcome.getByRole("link", { name: "Open checkout" })).toHaveAttribute("href", "https://checkout.example.test/link");
  expect(mocks.link).toHaveBeenCalledWith({ schoolId: "school", invoiceId: "invoice", amount: 55000, email: "parent@example.test", description: "Payment for INV-1", callbackUrl: `${window.location.origin}/payments/paystack/return` });
  expect(mocks.record).not.toHaveBeenCalled();
});

it("allows read-only Finance staff to inspect invoices without exposing legacy operations", () => {
  mocks.managed = true;
  render(<BillingPage />);
  expect(screen.queryByRole("region", { name: "Payment desk" })).not.toBeInTheDocument();
  const detail = openInvoice();
  expect(detail.getByRole("region", { name: "Outstanding balance" })).toHaveTextContent(/55,000/);
  expect(detail.queryByRole("region", { name: "Invoice actions" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approvals" })).not.toBeInTheDocument();
  expect(mocks.approvals).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  expect(screen.queryByRole("button", { name: "Record sponsor payment" })).not.toBeInTheDocument();
  expect(screen.getByText("No sponsor deposits recorded.")).toBeInTheDocument();
});

const waiverRow = { invoiceId: "invoice", invoiceNumber: "INV-1", currency: "NGN", beforeMinor: 5_500_000,
  amountMinor: 100_099, afterMinor: 5_399_901, version: "reviewed-invoice-version", conflict: null,
};

it("requests a fixed waiver with the exact reviewed version and no payment", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.request");
  const input = { invoiceId: "invoice", kind: "waiver", calculation: { mode: "fixed", amountMinor: 100_099 } };
  mocks.preview.mockResolvedValue({ row: waiverRow, snapshot: { input, reviewedVersion: waiverRow.version }, directPolicyVersion: null });
  mocks.approvals.mockReturnValue({ results: [{ id: "approval", kind: "waiver", method: "fixed", invoiceNumber: "INV-1",
    currency: "NGN", targetCount: 1, amountMinor: 100_099, reason: "Fee assistance", requestedAt: 1764831600000, status: "pending" }], status: "Exhausted" });
  mocks.request.mockRejectedValueOnce(new Error("Disconnected")).mockResolvedValueOnce("approval");
  render(<BillingPage />);
  expect(screen.queryByRole("button", { name: "Approvals" })).not.toBeInTheDocument();
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce this invoice" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reduce invoice" }));
  fireEvent.change(dialog.getByLabelText("Waiver amount (NGN)"), { target: { value: "1000.99" } });
  fireEvent.change(dialog.getByLabelText("Reason for reduction"), { target: { value: " Fee assistance " } });
  fireEvent.click(dialog.getByRole("button", { name: "Review reduction" }));
  const request = await dialog.findByRole("button", { name: "Request approval" });
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId: "school", input });
  expect(mocks.request).not.toHaveBeenCalled();
  expect(dialog.getByRole("region", { name: "Waiver" })).toHaveTextContent(/Amount due after reduction.*53,999.01/);
  fireEvent.click(request);
  await dialog.findByRole("alert");
  fireEvent.click(dialog.getByRole("button", { name: "Request approval" }));
  await dialog.findByText(/reduction requested/i);
  const args = { schoolId: "school", relief: { kind: "invoice_reduction", input,
    reviewedVersion: waiverRow.version }, reason: "Fee assistance", idempotencyKey: expect.any(String) };
  expect(mocks.request.mock.calls).toEqual([[args], [mocks.request.mock.calls[0][0]]]);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.approvals).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Back to invoice" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Invoice details" })).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "My requests" }));
  expect(screen.getByText("Waiting for approval")).toBeInTheDocument();
  expect(getFunctionName(mocks.approvals.mock.calls[0][0])).toBe("functions/billingApprovals:listOwnReliefRequests");
});

it("uses the reviewed percentage and policy revision when direct apply is offered", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.request", "finance.waivers.apply_direct");
  const input = { invoiceId: "invoice", kind: "discount", calculation: { mode: "percentage", rateBps: 1250,
    categories: ["tuition", "boarding", "transport", "exam", "activity", "other"] } };
  mocks.preview.mockResolvedValue({ row: waiverRow, snapshot: { input, reviewedVersion: waiverRow.version, baseMinor: 5_500_000, rateBps: 1250 }, directPolicyVersion: 4 });
  mocks.apply.mockResolvedValue("direct-entry");
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce this invoice" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reduce invoice" }));
  fireEvent.change(dialog.getByLabelText("Reduction type"), { target: { value: "discount" } });
  fireEvent.change(dialog.getByLabelText("How to calculate"), { target: { value: "percentage" } });
  fireEvent.change(dialog.getByLabelText("Percentage (%)"), { target: { value: "12.50" } });
  fireEvent.change(dialog.getByLabelText("Reason for reduction"), { target: { value: "Fee assistance" } });
  fireEvent.click(dialog.getByRole("button", { name: "Review reduction" }));
  const apply = await dialog.findByRole("button", { name: "Apply reduction" });
  expect(dialog.getByText("12.5%")).toBeInTheDocument();
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId: "school", input });
  expect(mocks.apply).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await screen.findByRole("dialog", { name: "Invoice details" });
  expect(mocks.successToast).toHaveBeenCalledWith("Reduction applied");
  expect(mocks.apply).toHaveBeenCalledWith({ schoolId: "school", input, reviewedVersion: waiverRow.version,
    policyVersion: 4, idempotencyKey: expect.any(String), reason: "Fee assistance" });
  expect(mocks.request).not.toHaveBeenCalled();
});

it("reviews all server-selected family invoices without offering subset or direct apply", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.request");
  const input = { invoiceId: "invoice", kind: "discount", calculation: { mode: "sibling" } };
  mocks.preview.mockResolvedValue({ row: waiverRow, rows: [waiverRow, { ...waiverRow, invoiceNumber: "INV-2" }], candidates: [],
    snapshot: { input, reviewedVersion: waiverRow.version, baseMinor: 5_500_000, rateBps: 1250 }, siblingScope: "family",
    tierMinimum: 3, householdCount: 3, directPolicyVersion: null });
  mocks.request.mockResolvedValue("approval");
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce this invoice" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reduce invoice" }));
  fireEvent.change(dialog.getByLabelText("Reduction type"), { target: { value: "sibling" } });
  fireEvent.change(dialog.getByLabelText("Reason for reduction"), { target: { value: "Apply the school rule" } });
  fireEvent.click(dialog.getByRole("button", { name: "Review reduction" }));
  const request = await dialog.findByRole("button", { name: "Request approval" });
  expect(dialog.getByRole("region", { name: "Sibling discount" })).toHaveTextContent(/INV-1.*INV-2/);
  expect(dialog.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(dialog.queryByRole("button", { name: "Apply reduction" })).not.toBeInTheDocument();
  fireEvent.click(request);
  await dialog.findByText(/Reduction requested/);
  expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ relief: { kind: "invoice_reduction", input, reviewedVersion: waiverRow.version } }));
});

it("opens only direct apply from the invoice even with gateway access, and confirms a positive cap with the shared toast", async () => {
  mocks.capabilities.push("finance.waivers.request", "finance.waivers.configure");
  mocks.policy.mockReturnValue({ revision: 0, directEnabled: false, canConfigure: true });
  mocks.preview.mockResolvedValue({});
  mocks.savePolicy.mockResolvedValue(1);
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce this invoice" }));
  fireEvent.click(screen.getByRole("link", { name: "Set up direct apply" }));
  const settings = within(screen.getByRole("region", { name: "Direct apply for fee reductions" }));
  expect(settings.getByLabelText("Cap per reduction (NGN)")).toHaveValue("");
  expect(window.location.hash).toBe("#direct-apply");
  expect(screen.queryByText("Allow manual cash or bank-transfer receipts")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Sibling discount" })).not.toBeInTheDocument();
  fireEvent.change(settings.getByLabelText("Cap per reduction (NGN)"), { target: { value: "50" } });
  fireEvent.click(settings.getByLabelText("Enable direct apply"));
  fireEvent.click(settings.getByRole("button", { name: "Review settings" }));
  const save = await settings.findByRole("button", { name: "Save and enable" });
  expect(mocks.successToast).not.toHaveBeenCalled();
  fireEvent.click(save);
  await settings.findByText("Direct apply is on.");
  expect(mocks.savePolicy).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school", directCapMinor: 5000, directEnabled: true, expectedRevision: 0 }));
  expect(mocks.successToast).toHaveBeenCalledWith("Direct apply enabled");
});

it("opens an authorized direct-apply deep link and preserves ordinary Billing settings", () => {
  window.history.replaceState(null, "", "/billing#direct-apply");
  mocks.capabilities.push("finance.waivers.configure", "finance.bank_details.manage");
  mocks.policy.mockReturnValue({ revision: 0, directEnabled: false, canConfigure: true });
  render(<BillingPage />);
  expect(screen.getByRole("region", { name: "Direct apply for fee reductions" })).toBeInTheDocument();
  expect(screen.queryByText("Paystack merchant settings")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to Billing" }));
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByRole("region", { name: "Direct apply for fee reductions" })).toBeInTheDocument();
  expect(screen.getByText("Paystack merchant settings")).toBeInTheDocument();
});

it("does not offer or render direct apply settings without configure permission", () => {
  mocks.capabilities.push("finance.waivers.request");
  const { unmount } = render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce this invoice" }));
  expect(screen.queryByRole("link", { name: "Set up direct apply" })).not.toBeInTheDocument();
  unmount();
  window.history.replaceState(null, "", "/billing#direct-apply");
  render(<BillingPage />);
  expect(screen.getByRole("status")).toHaveTextContent("You don’t have access to direct apply settings.");
  expect(screen.queryByRole("region", { name: "Direct apply for fee reductions" })).not.toBeInTheDocument();
  expect(screen.queryByText("Paystack merchant settings")).not.toBeInTheDocument();
});

it("opens an authorized approver's Home link and prevents approval after the invoice changes", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.approve");
  mocks.params = "approvalRequestId=approval";
  mocks.approvals.mockReturnValue({ results: [], status: "Exhausted" });
  mocks.decisionPreview.mockReturnValue({ approval: { _id: "approval", kind: "waiver", reason: "Fee assistance" }, rows: [waiverRow], canDecide: true, canApprove: false });
  mocks.decide.mockResolvedValue({ kind: "rejected" });
  render(<BillingPage />);
  const dialog = within(await screen.findByRole("dialog", { name: "Review waiver" }));
  expect(mocks.decisionPreview).toHaveBeenCalledWith({ schoolId: "school", approvalRequestId: "approval" });
  expect(dialog.getByRole("button", { name: "Approve waiver" })).toBeDisabled();
  expect(dialog.getByRole("status")).toHaveTextContent(/invoice changed/i);
  fireEvent.click(dialog.getByRole("button", { name: "Reject request" }));
  await dialog.findByText("Rejected");
  expect(mocks.decide).toHaveBeenCalledWith({ schoolId: "school", approvalRequestId: "approval", decision: "rejected", idempotencyKey: expect.any(String) });
});

const sponsorCredit = { _id: "credit", entryId: "deposit-entry", remainingMinor: 4_000_000, reversed: false, receipt: {
  externalReference: "SPONSOR-BANK-1", sponsorPaymentMethod: "bank_transfer", reason: "Sponsor for tuition",
  amountMinor: 4_000_000, recordedAt: 1764831600000,
} };

it("finds a student from a sponsor deposit and shows total and per-charge balances", () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.payments.record_manual");
  const baseline = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data, invoices: [invoice, {
    ...invoice, invoice: { ...invoice.invoice, _id: "transport", invoiceNumber: "INV-2", feePlanNameSnapshot: "Transport", balanceDue: 12500 },
  }] } });
  mocks.pages.mockImplementation((fn: string) => ({ status: "Exhausted", results: fn.endsWith(":listSponsorCredits") ? [sponsorCredit] : [] }));
  mocks.query.mockImplementation((fn: string) => fn.endsWith(":getSponsorCredit") ? sponsorCredit : undefined);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  fireEvent.click(screen.getByRole("button", { name: "View deposit" }));
  const credit = within(screen.getByRole("dialog", { name: "Sponsor deposit" }));
  fireEvent.click(credit.getByRole("button", { name: "Allocate credit" }));
  fireEvent.change(credit.getByRole("searchbox", { name: "Student search" }), { target: { value: "Cole" } });
  fireEvent.click(credit.getByRole("button", { name: /Ada Cole.*67,500.*due/ }));
  const charges = within(credit.getByRole("list", { name: "Outstanding charges" }));
  expect(charges.getByText(/Tuition.*55,000.*due/)).toBeVisible();
  expect(charges.getByText(/Transport.*12,500.*due/)).toBeVisible();
  fireEvent.click(charges.getAllByRole("button", { name: "Add charge" })[1]);
  expect(credit.getByLabelText(/Amount for Ada Cole · Transport/)).toBeVisible();
  expect(mocks.allocate).not.toHaveBeenCalled();
});

it("recovers the exact sponsor allocation after a committed reply is lost and Billing remounts", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.payments.record_manual");
  mocks.deposit.mockResolvedValue("credit");
  const posted = new Map<string, string[]>();
  mocks.allocate.mockImplementation(async ({ idempotencyKey }: { idempotencyKey: string }) => {
    const existing = posted.get(idempotencyKey);
    if (existing) return existing;
    posted.set(idempotencyKey, ["allocation"]);
    throw new Error("Response lost after commit");
  });
  mocks.pages.mockImplementation((fn: string) => ({ status: "Exhausted", results: fn.endsWith(":listSponsorCredits") ? [sponsorCredit]
    : fn.endsWith(":listSponsorAllocations") && posted.size > 0
      ? [{ entryId: "allocation", invoiceId: "invoice", amountMinor: 2_500_000, receiptNumber: "SPONSOR-COMMITTED", reversed: false }] : [] }));
  mocks.query.mockImplementation((fn: string) => fn.endsWith(":getSponsorCredit") ? sponsorCredit : undefined);
  mocks.preview.mockImplementation(async (fn: string) => fn.endsWith(":previewSponsorCredit") ? { conflict: null } : {
    totalMinor: 2_500_000, remainingMinor: 4_000_000, conflict: null, version: "reviewed", rows: [
      { invoiceId: "invoice", amountMinor: 2_500_000, beforeMinor: 5_500_000, conflict: null },
    ],
  });
  const { unmount } = render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Record sponsor payment" }));
  const deposit = within(screen.getByRole("dialog", { name: "Record sponsor payment" }));
  fireEvent.change(deposit.getByLabelText("Amount received (NGN)"), { target: { value: "40000" } });
  fireEvent.change(deposit.getByLabelText("Original transfer reference"), { target: { value: "SPONSOR-BANK-1" } });
  fireEvent.change(deposit.getByLabelText("Sponsor and what the payment covers"), { target: { value: "Sponsor for tuition" } });
  fireEvent.click(deposit.getByRole("button", { name: "Review deposit" }));
  const postDeposit = await deposit.findByRole("button", { name: "Record deposit" });
  expect(mocks.deposit).not.toHaveBeenCalled();
  fireEvent.click(postDeposit);
  const credit = within(await screen.findByRole("dialog", { name: "Sponsor deposit" }));
  expect(mocks.allocate).not.toHaveBeenCalled();
  fireEvent.click(credit.getByRole("button", { name: "Allocate credit" }));
  fireEvent.change(credit.getByLabelText(/Amount for Ada Cole · Tuition/), { target: { value: "25000" } });
  fireEvent.change(credit.getByLabelText("Reason for allocation"), { target: { value: "Tuition" } });
  fireEvent.click(credit.getByRole("button", { name: "Review allocation" }));
  const post = await credit.findByRole("button", { name: "Post allocation" });
  expect(credit.getByRole("region", { name: "Review allocation" })).toHaveTextContent(/Credit left after posting.*15,000/);
  fireEvent.click(post);
  expect(await credit.findByRole("alert")).toHaveTextContent(/retry this same allocation/);
  expect(credit.getByRole("region", { name: "Allocation history" })).toBeVisible();
  expect(credit.getByRole("button", { name: "Edit allocation" })).toBeDisabled();
  expect(credit.getByRole("button", { name: "Back to deposit" })).toBeDisabled();
  expect(window.sessionStorage.getItem('melo.billing.sponsor-allocation.v1:["staff","school","credit"]')).not.toBeNull();
  unmount();
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  fireEvent.click(screen.getByRole("button", { name: "View deposit" }));
  const recovered = within(await screen.findByRole("dialog", { name: "Sponsor deposit" }));
  expect(recovered.getByRole("region", { name: "Allocation to check" })).toHaveTextContent("Tuition");
  expect(recovered.getByText(/SPONSOR-COMMITTED/)).toBeInTheDocument();
  expect(recovered.queryByRole("button", { name: "Allocate credit" })).not.toBeInTheDocument();
  fireEvent.click(recovered.getByRole("button", { name: "Retry same allocation" }));
  await recovered.findByText(/Allocation posted/);
  expect(window.sessionStorage.getItem('melo.billing.sponsor-allocation.v1:["staff","school","credit"]')).toBeNull();
  expect(posted.size).toBe(1);
  expect(mocks.deposit).toHaveBeenCalledTimes(1);
  expect(mocks.deposit.mock.lastCall?.[0]).not.toHaveProperty("sponsorProfileId");
  expect(mocks.allocate.mock.calls).toEqual([[expect.objectContaining({ sponsorCreditId: "credit", reviewedVersion: "reviewed" })], mocks.allocate.mock.calls[0]]);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.link).not.toHaveBeenCalled();
});

const profile = { _id: "sponsor", name: "Olive Foundation", sponsorType: "foundation", status: "active", linkedStudentCount: 1, totalCreditRecordedMinor: 103_025 };
const linkedStudent = { studentId: "student", name: "Ada Cole", admissionNumber: "A/01", className: "Primary 4", status: "active" };

function openSponsorProfiles() {
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  fireEvent.click(screen.getByRole("button", { name: "Sponsor profiles" }));
  return within(screen.getByRole("region", { name: "Sponsor profiles" }));
}

it("searches and filters sponsor profiles and shows read-only linked students and paged financial history", async () => {
  const loadMore = vi.fn();
  mocks.pages.mockImplementation((_name: string, args: { status: string }) => ({ status: "CanLoadMore", results: args.status === "active" ? [profile] : [], loadMore }));
  mocks.query.mockImplementation((name: string, args: { historyPaginationOpts?: { cursor: string | null } }) => name.endsWith(":getSponsorProfileDetail") ? {
    profile: { ...profile, contactName: "Oliver", contactEmail: "olive@example.org" }, linkedStudents: [linkedStudent, { ...linkedStudent, studentId: "other-student", name: "June", admissionNumber: "A/02", status: "inactive" }],
    history: args.historyPaginationOpts?.cursor ? { isDone: true, page: [{ entryId: "allocation", kind: "sponsor_allocation", amountMinor: 6_025, currency: "NGN", reversed: false, recordedAt: 1764831600000 }] }
      : { isDone: false, continueCursor: "next", page: [{ entryId: "deposit", kind: "sponsor_credit", amountMinor: 103_025, currency: "NGN", reversed: true, reversedAt: 1764831600000, recordedAt: 1764831600000, reference: "BANK-REF" }] },
  } : undefined);
  render(<BillingPage />);
  const directory = openSponsorProfiles();
  expect(directory.getByText("Gross credit recorded")).toBeVisible();
  expect(directory.getByText(/1,030\.25/)).toBeVisible();
  expect(directory.getByText("Foundation · 1 linked student")).toBeVisible();
  expect(directory.queryByRole("button", { name: "New sponsor" })).toBeNull();
  fireEvent.change(directory.getByRole("searchbox", { name: "Sponsor name" }), { target: { value: "Olive" } });
  fireEvent.change(directory.getByLabelText("Profile status"), { target: { value: "archived" } });
  await waitFor(() =>
    expect(mocks.pages).toHaveBeenLastCalledWith("functions/billingSponsorProfiles:listSponsorProfiles", { schoolId: "school", search: "Olive", status: "archived" }, expect.anything()),
  );
  fireEvent.change(directory.getByLabelText("Profile status"), { target: { value: "active" } });
  fireEvent.click(directory.getByRole("button", { name: "Load more sponsors" }));
  expect(loadMore).toHaveBeenCalledWith(20);
  fireEvent.click(directory.getByRole("button", { name: "View Olive Foundation" }));
  const detail = within(screen.getByRole("dialog", { name: "Olive Foundation" }));
  expect(detail.getByText("olive@example.org")).toBeVisible();
  expect(detail.getByText("A/01 · Primary 4")).toBeVisible();
  expect(detail.getByText("Inactive")).toBeVisible();
  expect(detail.getByText(/Reversed/)).toBeVisible();
  expect(detail.getByText(/BANK-REF/)).toBeVisible();
  expect(detail.queryByRole("button", { name: "Edit profile" })).toBeNull();
  expect(detail.queryByRole("button", { name: "Review archive" })).toBeNull();
  fireEvent.click(detail.getByRole("button", { name: "Next history page" }));
  expect(detail.getByText(/Allocation · .*60\.25/)).toBeVisible();
  fireEvent.click(detail.getByRole("button", { name: "Previous history page" }));
  expect(detail.getByText(/Reversed/)).toBeVisible();
});

it("reviews and saves sponsor student links, then reviews archive and restore without changing history", async () => {
  mocks.capabilities.push("finance.payments.record_manual");
  let status = "active";
  let students: string[] = [];
  mocks.pages.mockImplementation((_name: string, args: { status: string }) => ({ status: "Exhausted", results: args.status === status ? [{ ...profile, status }] : [] }));
  mocks.query.mockImplementation((name: string, args: { status: string }) => name.endsWith(":previewSetSponsorProfileStatus")
    ? { currentStatus: status, status: args.status, linkedStudentCount: students.length }
    : name.endsWith(":getSponsorProfileDetail") ? { profile: { ...profile, status, linkedStudentIds: students }, linkedStudents: students.length ? [linkedStudent] : [], history: { isDone: true, page: [] } } : undefined);
  mocks.preview.mockImplementation(async (_name: string, args: { name: string; linkedStudentIds: string[] }) => ({ name: args.name,
    linkedStudentCount: args.linkedStudentIds.length, addedStudentIds: args.linkedStudentIds.filter(id => !students.includes(id)), removedStudentIds: students.filter(id => !args.linkedStudentIds.includes(id)) }));
  mocks.saveProfile.mockImplementation(async (args: { linkedStudentIds: string[] }) => { students = args.linkedStudentIds; return "sponsor"; });
  mocks.setProfileStatus.mockImplementation(async (args: { status: string }) => { status = args.status; return "sponsor"; });
  render(<BillingPage />);
  const directory = openSponsorProfiles();
  fireEvent.click(directory.getByRole("button", { name: "New sponsor" }));
  const form = within(screen.getByRole("dialog", { name: "New sponsor profile" }));
  fireEvent.change(form.getByLabelText("Sponsor name"), { target: { value: profile.name } });
  fireEvent.change(form.getByLabelText("Sponsor type"), { target: { value: "foundation" } });
  fireEvent.change(form.getByLabelText("Find a student"), { target: { value: "Ada" } });
  expect(form.getByText(/students with invoices at this school/)).toBeVisible();
  expect(mocks.query).not.toHaveBeenCalledWith("functions/adminSearch:searchAdminRecords", expect.objectContaining({ search: "Ada" }));
  fireEvent.click(form.getByRole("button", { name: /Add Ada Cole/ }));
  fireEvent.click(form.getByRole("button", { name: "Review changes" }));
  expect(await form.findByRole("region", { name: "Review sponsor profile" })).toHaveTextContent(/Add to profile.*Ada Cole/);
  expect(mocks.preview).toHaveBeenCalledWith("functions/billingSponsorProfiles:previewSaveSponsorProfile", expect.objectContaining({ schoolId: "school", linkedStudentIds: ["student"], sponsorType: "foundation" }));
  expect(mocks.saveProfile).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Save profile" }));
  const detail = within(await screen.findByRole("dialog", { name: profile.name }));
  expect(mocks.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ linkedStudentIds: ["student"], idempotencyKey: expect.any(String) }));
  fireEvent.click(detail.getByRole("button", { name: "Edit profile" }));
  const editor = within(screen.getByRole("dialog", { name: "Edit sponsor profile" }));
  fireEvent.click(editor.getByRole("button", { name: /Remove Ada Cole/ }));
  fireEvent.click(editor.getByRole("button", { name: "Review changes" }));
  expect(await editor.findByRole("region", { name: "Review sponsor profile" })).toHaveTextContent(/Remove from profile.*Ada Cole/);
  fireEvent.click(editor.getByRole("button", { name: "Save profile" }));
  await screen.findByRole("dialog", { name: profile.name });
  expect(mocks.saveProfile).toHaveBeenLastCalledWith(expect.objectContaining({ linkedStudentIds: [], sponsorProfileId: "sponsor", idempotencyKey: expect.any(String) }));
  expect(mocks.saveProfile.mock.calls[0][0].idempotencyKey).not.toBe(mocks.saveProfile.mock.calls[1][0].idempotencyKey);
  for (const [action, next] of [["Archive", "archived"], ["Restore", "active"]]) {
    const current = within(screen.getByRole("dialog", { name: profile.name }));
    fireEvent.click(current.getByRole("button", { name: `Review ${action.toLowerCase()}` }));
    const review = within(screen.getByRole("dialog", { name: `${action} sponsor profile` }));
    expect(review.getByText(/financial history stay/i)).toBeVisible();
    expect(mocks.query).toHaveBeenCalledWith("functions/billingSponsorProfiles:previewSetSponsorProfileStatus", { schoolId: "school", sponsorProfileId: "sponsor", status: next });
    fireEvent.click(review.getByRole("button", { name: `${action} sponsor` }));
    expect(await screen.findByText(`Sponsor ${action.toLowerCase()}d.`)).toBeVisible();
    expect(mocks.setProfileStatus).toHaveBeenLastCalledWith({ schoolId: "school", sponsorProfileId: "sponsor", status: next, idempotencyKey: expect.any(String) });
  }
  expect(mocks.setProfileStatus.mock.calls[0][0].idempotencyKey).not.toBe(mocks.setProfileStatus.mock.calls[1][0].idempotencyKey);
});

it("can find an unbilled student when the operator also has school enrollment access", async () => {
  mocks.schoolAdmin = true;
  mocks.capabilities.push("finance.payments.record_manual", "enrollment.intakes.manage");
  mocks.query.mockImplementation((name: string, args: { search?: string }) => name.endsWith(":searchAdminRecords") && args.search === "June"
    ? { students: [{ id: "unbilled", label: "June", subtitle: "Primary 5" }] } : undefined);
  render(<BillingPage />);
  fireEvent.click(openSponsorProfiles().getByRole("button", { name: "New sponsor" }));
  const form = within(screen.getByRole("dialog", { name: "New sponsor profile" }));
  fireEvent.change(form.getByLabelText("Find a student"), { target: { value: "June" } });
  await waitFor(() =>
    expect(mocks.query).toHaveBeenCalledWith("functions/adminSearch:searchAdminRecords", { schoolId: "school", search: "June" }),
  );
  fireEvent.click(await form.findByRole("button", { name: "Add June · Primary 5" }));
  expect(within(form.getByRole("list", { name: "Selected students" })).getByText("June · Primary 5")).toBeVisible();
});

it("passes the optional active sponsor to both deposit preview and recording", async () => {
  mocks.capabilities.push("finance.payments.record_manual");
  mocks.pages.mockImplementation((name: string) => ({ status: "Exhausted", results: name.endsWith(":listSponsorProfiles") ? [profile] : [] }));
  mocks.query.mockImplementation((name: string) => name.endsWith(":getSponsorCredit") ? sponsorCredit : undefined);
  mocks.preview.mockResolvedValue({ conflict: null });
  mocks.deposit.mockResolvedValue("credit");
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  fireEvent.click(screen.getByRole("button", { name: "Record sponsor payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record sponsor payment" }));
  expect(mocks.pages).toHaveBeenCalledWith("functions/billingSponsorProfiles:listSponsorProfiles", { schoolId: "school", status: "active", search: undefined }, expect.anything());
  fireEvent.change(form.getByLabelText("Sponsor profile (optional)"), { target: { value: "sponsor" } });
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "1030.25" } });
  fireEvent.change(form.getByLabelText("Original transfer reference"), { target: { value: "SPONSOR-BANK-1" } });
  fireEvent.change(form.getByLabelText("Sponsor and what the payment covers"), { target: { value: "Tuition" } });
  fireEvent.click(form.getByRole("button", { name: "Review deposit" }));
  const post = await form.findByRole("button", { name: "Record deposit" });
  expect(form.getByText(profile.name)).toBeVisible();
  expect(mocks.preview).toHaveBeenCalledWith("functions/billingCredits:previewSponsorCredit", expect.objectContaining({ schoolId: "school", sponsorProfileId: "sponsor", amountMinor: 103025 }));
  fireEvent.click(post);
  await screen.findByRole("dialog", { name: "Sponsor deposit" });
  expect(mocks.deposit).toHaveBeenCalledWith(expect.objectContaining({ sponsorProfileId: "sponsor", amountMinor: 103025, idempotencyKey: expect.any(String) }));
});

it("reviews a sponsor correction and bars deposit reversal until allocations are reversed", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.approve");
  mocks.pages.mockImplementation((fn: string) => ({ status: "Exhausted", results: fn.endsWith(":listSponsorCredits")
    ? [sponsorCredit] : [{ entryId: "allocation-entry", invoiceId: "invoice", amountMinor: 2_500_000, receiptNumber: "SPONSOR-RECEIPT-1", reversed: false }] }));
  mocks.query.mockImplementation((fn: string, args: { entryId?: string }) => fn.endsWith(":getSponsorCredit") ? sponsorCredit
    : fn.endsWith(":previewLedgerReversal") ? { entry: { amountMinor: 4_000_000 }, invoiceBalanceChangeMinor: 2_500_000,
      alreadyReversed: false, blockedReason: args.entryId === "deposit-entry" ? "Reverse the allocations before reversing this deposit." : null } : undefined);
  mocks.reverse.mockResolvedValue("reversal-entry");
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  fireEvent.click(screen.getByRole("button", { name: "View deposit" }));
  const detail = within(screen.getByRole("dialog", { name: "Sponsor deposit" }));
  fireEvent.click(detail.getByRole("button", { name: "Review deposit reversal" }));
  expect(detail.getByRole("alert")).toHaveTextContent("Reverse the allocations before reversing this deposit.");
  expect(detail.queryByRole("button", { name: "Confirm reversal" })).not.toBeInTheDocument();
  fireEvent.click(detail.getByRole("button", { name: "Back to deposit" }));
  expect(detail.getByText(/SPONSOR-RECEIPT-1/)).toBeInTheDocument();
  fireEvent.click(detail.getByRole("button", { name: "Review allocation reversal" }));
  fireEvent.change(detail.getByLabelText("Reason for reversal"), { target: { value: "Wrong invoice" } });
  fireEvent.click(detail.getByRole("button", { name: "Confirm reversal" }));
  await detail.findByText(/Allocation reversed/);
  expect(mocks.reverse).toHaveBeenCalledWith(expect.objectContaining({ entryId: "allocation-entry", reason: "Wrong invoice" }));
});


it.each([
  { routingMode: "mode_a_direct", mode: "test", routing: "School-direct", description: /school’s Paystack account|school's Paystack account/i },
  { routingMode: "mode_b_split", mode: "live", routing: "Melo-managed split", description: /splits eligible online payments/i },
])("shows honest Billing guide copy for $routingMode and $mode", ({ mode, routingMode, routing, description }) => {
  mocks.query.mockImplementation((name: string) => name.endsWith(":getBillingGuideContext") ? {
    routingMode, mode, onlinePaymentsEnabled: false, partialPaymentsAllowed: true, billingEmailEnabled: false, oldestFirstEnabled: false,
  } : undefined);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Billing guide" }));
  const setup = screen.getByRole("region", { name: "Current school billing setup" });
  expect(setup).toHaveClass("bg-ui-surface-subtle");
  expect(within(setup).getByText(routing)).toHaveClass("text-ui-fg");
  expect(within(setup).getByText(mode === "live" ? "Live" : "Test", { exact: true })).toBeVisible();
  expect(within(setup).getByText("Online fee payments are turned off.")).toBeVisible();
  expect(within(setup).queryByRole("button")).not.toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Payment routing" })).getByText(description)).toBeVisible();
  expect(screen.getByText(/does not prove that the bank received a payout/)).toBeVisible();
  expect(screen.getByText(/billing emails are turned off or paused/i)).toBeVisible();
  expect(screen.queryByText(/ACCT_|sk_(test|live)_/)).toBeNull();
});

it("gives the Billing guide its own heading and jump links without implying a setup while loading", () => {
  render(<BillingPage />);
  expect(screen.getByRole("heading", { level: 1, name: "Billing & Invoices" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Billing guide" }));
  expect(screen.getByRole("heading", { level: 1, name: "Billing guide" })).toBeVisible();
  expect(screen.queryByRole("heading", { level: 1, name: "Billing & Invoices" })).not.toBeInTheDocument();
  const setup = within(screen.getByRole("region", { name: "Current school billing setup" }));
  expect(setup.getByRole("status")).toHaveTextContent("Checking this school's payment setup");
  expect(setup.queryByText("Test")).not.toBeInTheDocument();
  expect(setup.queryByText("Live")).not.toBeInTheDocument();

  const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
  expect(links).toHaveLength(6);
  for (const link of links) {
    const heading = screen.getByRole("heading", { level: 2, name: link.textContent ?? "" });
    expect(link).toHaveAttribute("href", `#${heading.id}`);
    expect(link).toHaveClass("text-ui-accent-fg");
    expect(link).not.toHaveClass("bg-ui-surface");
  }
  expect(screen.getByRole("link", { name: "Open Collections" })).toHaveAttribute("href", "/billing/collections");
  expect(screen.queryByRole("link", { name: "View settlement records" })).not.toBeInTheDocument();
});

it("opens cancellation on the invoice's exact batch and confirms only the reviewed version", async () => {
  mocks.capabilities.push("finance.fee_plans.manage", "finance.invoices.issue");
  const baseline = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data,
    invoices: [{ ...invoice, invoice: { ...invoice.invoice, feePlanApplicationId: "batch-1" } }],
  } });
  mocks.query.mockImplementation((name: string) => name.endsWith(":previewCancelFeePlanBatch") ? {
    schoolName: "School", planName: "Tuition", className: "Primary 4", termName: "First Term", issuedAt: 1764586800000,
    counts: { cancellable: 1, paid: 1, in_flight: 1, already_cancelled: 0, unchanged: 0 }, bills: [],
    noticeCount: 0, noticesAvailable: false, reviewedVersion: "reviewed-batch-version",
  } : undefined);
  mocks.record.mockResolvedValue({ cancelledCount: 1, noticeCount: 0 });
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Review batch cancellation" }));
  const panel = within(screen.getByRole("dialog", { name: "Cancel bills from this batch" }));
  expect(mocks.query).toHaveBeenCalledWith("functions/billing:previewCancelFeePlanBatch", { schoolId: "school", feePlanApplicationId: "batch-1", sendNotices: false });
  expect(panel.getByText("Payments still being checked")).toBeVisible();
  expect(panel.queryByRole("checkbox")).toBeNull();
  expect(panel.getByRole("button", { name: "Review cancellation" })).toBeDisabled();
  fireEvent.change(panel.getByLabelText("Reason for cancelling this batch"), { target: { value: "Wrong class" } });
  fireEvent.click(panel.getByRole("button", { name: "Review cancellation" }));
  expect(mocks.record).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole("button", { name: "Confirm cancellation" }));
  expect(await screen.findByText(/1 bill cancelled/)).toBeVisible();
  expect(mocks.record).toHaveBeenCalledWith({ schoolId: "school", feePlanApplicationId: "batch-1", sendNotices: false, reason: "Wrong class",
    reviewedVersion: "reviewed-batch-version", idempotencyKey: expect.any(String) });
});
