import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeePlanList } from "../app/billing/components/FeePlanList";
import { BillingTabs } from "../app/billing/components/BillingTabs";
import { PaymentTable } from "../app/billing/components/PaymentTable";
import type { BillingDashboardData } from "../app/billing/types";
import { useState } from "react";
import { FeePlanForm } from "../app/billing/components/forms/FeePlanForm";
import { initialFeePlanDraft } from "../app/billing/utils";

vi.mock("../app/billing/components/BankAccountSelection", () => ({ BankAccountSelection: () => null }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

type FeePlan = BillingDashboardData["feePlans"][number];

function plan(overrides: Partial<FeePlan> = {}): FeePlan {
  return {
    _id: "plan-1",
    name: "Primary fees",
    currency: "NGN",
    billingMode: "class_default",
    targetClassIds: [],
    lineItems: [{ id: "tuition", label: "Tuition", amount: 5000, category: "tuition", order: 0 }],
    installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
    isActive: true,
    usage: {
      applicationCount: 0,
      invoiceCount: 0,
      revocableInvoiceCount: 0,
      blockedPaidInvoiceCount: 0,
      cancelledInvoiceCount: 0,
      canDelete: true,
    },
    description: null,
    createdAt: 1,
    updatedAt: 1,
    createdBy: "user-1",
    updatedBy: "user-1",
    ...overrides,
  };
}

const listProps = {
  classNameById: new Map<string, string>(),
  sortKey: "date" as const,
  sortDirection: "desc" as const,
  onSortChange: vi.fn(),
};

describe("delegated billing navigation", () => {
  it("hides legacy configuration from delegated finance users", () => {
    render(
      <BillingTabs
        activeTab="plans"
        onTabChange={vi.fn()}
        showSettings={false}
        showApprovals={false}
        showOwnRequests={false}
        showSponsors={false}
      />,
    );

    expect(screen.getByRole("button", { name: "Fee plans" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
  });
});

describe("payment reconciliation status", () => {
  it("shows confirmation and unapplied gateway funds as separate facts", () => {
    const payments: BillingDashboardData["payments"] = [{
      payment: {
        _id: "payment-1",
        invoiceId: "invoice-1",
        reference: "late-payment",
        gatewayReference: "gateway-1",
        provider: "paystack",
        paymentMethod: "online",
        amountReceived: 5000,
        amountApplied: 0,
        unappliedAmount: 5000,
        applicationStatus: "unapplied",
        status: "successful",
        payerName: null,
        payerEmail: null,
        receivedAt: 1,
        reconciliationStatus: "flagged",
        reconciledAt: null,
        notes: "Payment received after invoice revocation",
      },
      invoiceNumber: "INV-001",
      studentName: "Student",
      className: "Class 1",
      sessionName: "2026/2027",
      termName: "First Term",
    }];

    render(
      <PaymentTable
        payments={payments}
        invoices={new Map()}
        sortKey="date"
        sortDirection="desc"
        onSortChange={vi.fn()}
        onSelect={vi.fn()}
        searching={false}
      />,
    );

    const record = within(screen.getByRole("button", { name: /late-payment/ }));
    expect(record.getByText("Unapplied · review")).toBeVisible();
    expect(record.getByText("Confirmed")).toBeVisible();
  });
});

it("gives fee presets the right categories and shows the chosen category in plan details", () => {
  function Editor() {
    const [draft, setDraft] = useState(initialFeePlanDraft);
    return <FeePlanForm draft={draft} onChange={setDraft} onSubmit={vi.fn()} classes={[]} />;
  }
  const view = render(<Editor />);
  for (const preset of ["Tuition", "Bus Service", "Development Levy", "Uniform", "PTA Levy"]) {
    fireEvent.click(screen.getByRole("button", { name: `+ ${preset}` }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Add fee item" }));
  const categories = screen.getAllByRole<HTMLSelectElement>("combobox", { name: "Category" });
  expect(categories.map(select => select.value)).toEqual(["tuition", "tuition", "transport", "other", "other", "other", "other"]);
  fireEvent.change(categories[2], { target: { value: "activity" } });
  expect(categories[2]).toHaveValue("activity");
  view.unmount();
  render(<FeePlanList {...listProps} plans={[plan({ lineItems: [{
    id: "bus", label: "Bus Service", amount: 1000, category: "transport", order: 0, isOptional: true,
  }] })]} />);
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(screen.getByText("Bus Service · Transport (optional)")).toBeVisible();
});

describe("FeePlanList lifecycle controls", () => {
  it("deletes only an unused plan after confirmation", async () => {
    const onDeletePlan = vi.fn(async () => true);
    render(<FeePlanList {...listProps} plans={[plan()]} onDeletePlan={onDeletePlan} />);

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText(/no application runs or invoices/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));

    await waitFor(() => expect(onDeletePlan).toHaveBeenCalledWith("plan-1", "Primary fees"));
  });

  it("keeps archived plans discoverable and restorable without an invoice action", () => {
    const archived = plan({ _id: "plan-archived", name: "Old fees", isActive: false });
    render(
      <FeePlanList
        {...listProps}
        plans={[archived]}
        onRestorePlan={vi.fn(async () => true)}
        onApplyPlan={vi.fn()}
      />,
    );

    expect(screen.queryByText("Old fees")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    expect(screen.getByText("Old fees")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Bulk Invoice/ })).not.toBeInTheDocument();
  });

  it("reviews the selected issuance batch separately from stopping future billing", async () => {
    const onReviewBatch = vi.fn();
    const onArchivePlan = vi.fn(async () => true);
    const used = plan({ usage: {
      applicationCount: 2, invoiceCount: 6, revocableInvoiceCount: 4, blockedPaidInvoiceCount: 2, cancelledInvoiceCount: 0, canDelete: false,
    } });
    const applications = [1, 2].map(number => ({ feePlanName: used.name, className: `Primary ${number}`,
      sessionName: "2026/27", termName: "First Term", application: { _id: `batch-${number}`, feePlanId: used._id,
        classId: `class-${number}`, sessionId: "session", termId: "term", studentCount: 3, createdInvoiceCount: 3,
        skippedInvoiceCount: 0, notes: null, createdAt: 1, updatedAt: 1, createdBy: "user-1" } }));
    render(<FeePlanList {...listProps} plans={[used]} applications={applications} onReviewBatch={onReviewBatch} onArchivePlan={onArchivePlan} />);

    const batches = within(screen.getByRole("region", { name: "Recent issuance batches" }));
    fireEvent.click(batches.getAllByRole("button", { name: "Review batch cancellation" })[1]);
    expect(onReviewBatch).toHaveBeenCalledWith("batch-2");
    expect(onArchivePlan).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke invoices" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop future billing" }));
    const confirmation = within(screen.getByRole("dialog", { name: "Stop future billing from this plan?" }));
    expect(confirmation.getByText(/existing invoices and payments stay unchanged/i)).toBeVisible();
    fireEvent.click(confirmation.getByRole("button", { name: "Stop future billing" }));
    await waitFor(() => expect(onArchivePlan).toHaveBeenCalledWith("plan-1"));
    expect(onReviewBatch).toHaveBeenCalledTimes(1);
  });
});
