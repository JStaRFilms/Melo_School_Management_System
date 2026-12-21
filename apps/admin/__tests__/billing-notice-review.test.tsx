import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { BillingNoticeReview } from "../app/billing/components/BillingNoticeReview";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), queue: vi.fn() }));
vi.mock("convex/react", () => {
  const client = { query: mocks.preview };
  return {
    useConvex: () => client,
    useMutation: () => mocks.queue,
    useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined :
      getFunctionName(ref).endsWith(":listBillingNoticeClasses") ? [{ id: "class", name: "Primary 4" }]
        : { terms: [{ termId: "term", termName: "Second Term", sessionName: "2026/27" }] },
  };
});
const schoolId = "school" as Id<"schools">;
const quote = {
  schoolName: "Maple Campus", termName: "Second Term", skippedAtIssue: null,
  invoices: [{ invoiceId: "invoice", number: "INV-1", state: "eligible" }, { invoiceId: "paid", number: "INV-2", state: "cleared" }],
  eligibleCount: 1, recipientCount: 1, guardianCount: 2, skippedStudentCount: 0, remainingDailyQuota: 30,
  subject: "Reminder: school fees are outstanding", body: "Sign in to the Family Portal to check your current balance and payment options.",
  senderName: "Maple Campus", emailConfigured: true, billingEmailsEnabled: false, deliveryEnabled: false, paused: false,
  optedOutGuardianCount: 0, reviewedVersion: "scope-version",
};

afterEach(cleanup);
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.resetAllMocks();
  mocks.preview.mockResolvedValue(quote);
});

it("uses the server's reminder scope and review counts without enabling delivery", async () => {
  mocks.preview.mockResolvedValue({ ...quote, optedOutGuardianCount: 2 });
  render(<BillingNoticeReview schoolId={schoolId} branchName="Maple Campus" canConfigure onClose={() => undefined} />);
  const dialog = within(screen.getByRole("dialog", { name: "Review outstanding-fee reminder" }));
  fireEvent.change(dialog.getByLabelText("Term"), { target: { value: "term" } });
  fireEvent.change(dialog.getByLabelText("Class"), { target: { value: "class" } });
  fireEvent.click(dialog.getByRole("button", { name: "Preview invoices and recipients" }));
  expect(await dialog.findByRole("button", { name: "Queue 1 email" })).toBeDisabled();
  expect(dialog.getByRole("status")).toHaveTextContent("Billing emails are turned off for this school.");
  expect(dialog.getByRole("link", { name: "Billing Settings" })).toHaveAttribute("href", "/billing#settings");
  const audience = within(dialog.getByRole("region", { name: "Who can receive this email" }));
  expect(audience.getByText("Guardians who turned off these emails").parentElement).toHaveTextContent("2");
  expect(dialog.getByText("Balance cleared")).toBeInTheDocument();
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId, kind: "fee_reminder", scope: { kind: "class", classId: "class", termId: "term" }, utcDate: expect.any(String) });
  expect(mocks.queue).not.toHaveBeenCalled();
});

it("reviews exactly the completed issue batch without queueing or changing the bills", async () => {
  const source = { kind: "batch" as const, applicationId: "batch" as Id<"feePlanApplications"> };
  mocks.preview.mockResolvedValue({ ...quote, skippedAtIssue: 3 });
  render(<BillingNoticeReview schoolId={schoolId} branchName="Maple Campus" source={source} onClose={() => undefined} />);
  expect(screen.getByRole("status")).toHaveTextContent("Reviewing invoices and recipients");
  expect(await screen.findByText("Invoices that already existed")).toBeInTheDocument();
  expect(screen.queryByText("Guardians who turned off these emails")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Billing Settings" })).not.toBeInTheDocument();
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId, kind: "new_bill", scope: source, utcDate: expect.any(String) });
  expect(mocks.queue).not.toHaveBeenCalled();
});

it("distinguishes an emergency pause from a school that has not enabled sending", async () => {
  const source = { kind: "invoice" as const, invoiceId: "invoice" as Id<"studentInvoices"> };
  mocks.preview.mockResolvedValue({ ...quote, billingEmailsEnabled: true, paused: true });
  render(<BillingNoticeReview schoolId={schoolId} branchName="Maple Campus" source={source} canConfigure onClose={() => undefined} />);
  expect(await screen.findByText("Sending billing emails is paused. Try again later.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Queue 1 email" })).toBeDisabled();
  expect(screen.queryByRole("link", { name: "Billing Settings" })).not.toBeInTheDocument();
});

it("opens an invoice reminder with a preview and queues only the refreshed review", async () => {
  const source = { kind: "invoice" as const, invoiceId: "invoice" as Id<"studentInvoices"> };
  mocks.preview.mockResolvedValueOnce({ ...quote, deliveryEnabled: true });
  mocks.preview.mockResolvedValueOnce({ ...quote, deliveryEnabled: true, recipientCount: 2, reviewedVersion: "refreshed" });
  mocks.queue.mockResolvedValue({ recipientCount: 2 });
  render(<BillingNoticeReview schoolId={schoolId} branchName="Maple Campus" source={source} onClose={() => undefined} />);
  expect(screen.getByRole("dialog", { name: "Review payment reminder" })).toBeVisible();
  expect(await screen.findByText(quote.subject)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Review again" }));
  expect(screen.getByText(quote.subject)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Preview invoices and recipients" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Queue 2 emails" }));
  expect(await screen.findByRole("heading", { name: "2 emails queued" })).toBeVisible();
  const args = { schoolId, scope: source, kind: "fee_reminder" };
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  expect(mocks.preview).toHaveBeenLastCalledWith(expect.anything(), { ...args, utcDate: expect.any(String) });
  await waitFor(() => expect(mocks.queue).toHaveBeenCalledWith({ ...args, reviewedVersion: "refreshed", idempotencyKey: expect.any(String) }));
});
