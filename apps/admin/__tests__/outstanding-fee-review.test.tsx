import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { OutstandingFeeReview } from "../app/billing/components/OutstandingFeeReview";
import { formatBillingMinor } from "../app/billing/utils";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: mocks.query }) }));

it("reviews integer kobo in bill order, includes untouched bills, and replaces a changed split without posting", async () => {
  const schoolId = "school" as Id<"schools">;
  const invoiceId = "current" as Id<"studentInvoices">;
  const recent = { invoiceId, invoiceNumber: "INV-CURRENT", sessionName: "2026/27", termName: "Second Term",
    dueDate: Date.UTC(2027, 0, 20), manuallyRecorded: false, group: "current", beforeMinor: 5_000_000, appliedMinor: 0, afterMinor: 5_000_000 };
  const prior = { ...recent, invoiceId: "prior", invoiceNumber: "INV-PRIOR", termName: "First Term", dueDate: Date.UTC(2026, 8, 20), group: "outstanding",
    beforeMinor: 800_000, appliedMinor: 250_001, afterMinor: 549_999 };
  const initial = { currency: "NGN", amountMinor: 250_001, totalBeforeMinor: 5_800_000, totalAfterMinor: 5_549_999,
    reviewedVersion: "first", checkout: { termName: "First Term", sessionName: "2026/27", annually: false, requestedMinor: 250_001, feeMinor: 10_000, grossMinor: 260_001 },
    rows: [prior, recent] };
  mocks.query.mockResolvedValueOnce(initial).mockResolvedValueOnce({ ...initial, reviewedVersion: "changed",
    amountMinor: 100_000, totalBeforeMinor: 5_100_000, totalAfterMinor: 5_000_000,
    checkout: { ...initial.checkout, requestedMinor: 100_000, feeMinor: 1000, grossMinor: 101_000 }, rows: [
      { ...prior, beforeMinor: 100_000, appliedMinor: 100_000, afterMinor: 0 }, recent,
    ] });
  render(<OutstandingFeeReview schoolId={schoolId} invoiceId={invoiceId} studentName="Sam" period="Second Term · 2026/27" currency="NGN" />);
  const amount = screen.getByLabelText("Amount to review (NGN)");
  fireEvent.change(amount, { target: { value: "2500.001" } });
  fireEvent.click(screen.getByRole("button", { name: "Review fee allocation" }));
  expect(screen.getByRole("alert")).toHaveTextContent("no more than two decimal places");
  expect(mocks.query).not.toHaveBeenCalled();
  fireEvent.change(amount, { target: { value: "2500.01" } });
  fireEvent.click(screen.getByRole("button", { name: "Review fee allocation" }));
  await screen.findByText(/INV-PRIOR/);
  const [first, second] = screen.getAllByRole("listitem");
  expect(first).toHaveTextContent("INV-PRIOR");
  expect(first).toHaveTextContent("Due");
  expect(second).toHaveTextContent("INV-CURRENT");
  expect(within(second).getByText(formatBillingMinor(0, "NGN"))).toBeVisible();
  const pricing = screen.getByText("Oldest billing period first").closest("section");
  expect(pricing).toHaveTextContent("Checkout fees");
  expect(pricing).toHaveTextContent(formatBillingMinor(260_001, "NGN"));
  expect(screen.queryByRole("button", { name: /pay now|record payment|create payment link/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review current fees" }));
  expect(await screen.findByRole("status")).toHaveTextContent("The review changed");
  expect(within(screen.getAllByRole("listitem")[1]).getByText(formatBillingMinor(0, "NGN"))).toBeVisible();
  expect(screen.getByText(formatBillingMinor(101_000, "NGN"))).toBeVisible();
  expect(mocks.query.mock.calls.map(([ref, args]) => [getFunctionName(ref), args])).toEqual(Array.from({ length: 2 }, () => [
    "functions/billingOutstandingFees:previewOldestFirstCheckout", { schoolId, invoiceId, amountMinor: 250_001 },
  ]));
});
