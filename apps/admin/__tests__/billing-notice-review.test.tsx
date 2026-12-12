import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { BillingNoticeReview } from "../app/billing/components/BillingNoticeReview";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), queue: vi.fn() }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.preview }), useMutation: () => mocks.queue,
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined :
    getFunctionName(ref).endsWith(":listBillingNoticeClasses") ? [{ id: "class", name: "Primary 4" }]
      : { terms: [{ termId: "term", termName: "Second Term", sessionName: "2026/27" }] },
}));
const schoolId = "school" as Id<"schools">;
const quote = {
  schoolName: "Maple Campus", termName: "Second Term", skippedAtIssue: null,
  invoices: [{ invoiceId: "invoice", number: "INV-1", state: "eligible" }, { invoiceId: "paid", number: "INV-2", state: "cleared" }],
  eligibleCount: 1, recipientCount: 1, guardianCount: 2, skippedStudentCount: 0, remainingDailyQuota: 30,
  subject: "Reminder: school fees are outstanding", body: "Sign in to the Family Portal to check your current balance and payment options.",
  senderName: "Maple Campus", emailConfigured: true, deliveryEnabled: false, reviewedVersion: "scope-version",
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.resetAllMocks();
  mocks.preview.mockResolvedValue(quote);
});

it("uses the server's reminder scope and review counts without enabling delivery", async () => {
  render(<BillingNoticeReview schoolId={schoolId} branchName="Maple Campus" onClose={() => undefined} />);
  const dialog = within(screen.getByRole("dialog", { name: "Review outstanding-fee reminder" }));
  fireEvent.change(dialog.getByLabelText("Term"), { target: { value: "term" } });
  fireEvent.change(dialog.getByLabelText("Class"), { target: { value: "class" } });
  fireEvent.click(dialog.getByRole("button", { name: "Preview invoices and recipients" }));
  expect(await dialog.findByRole("button", { name: "Queue 1 email" })).toBeDisabled();
  expect(dialog.getByRole("status")).toHaveTextContent("Billing emails are not available to send yet.");
  expect(dialog.getByText("Balance cleared")).toBeInTheDocument();
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId, kind: "fee_reminder", scope: { kind: "class", classId: "class", termId: "term" }, utcDate: expect.any(String) });
  expect(mocks.queue).not.toHaveBeenCalled();
});

it("reviews exactly the completed issue batch without queueing or changing the bills", async () => {
  const source = { kind: "batch" as const, applicationId: "batch" as Id<"feePlanApplications"> };
  mocks.preview.mockResolvedValue({ ...quote, skippedAtIssue: 3 });
  render(<BillingNoticeReview schoolId={schoolId} branchName="Maple Campus" source={source} onClose={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "Preview invoices and recipients" }));
  expect(await screen.findByText("Already issued before this batch")).toBeInTheDocument();
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId, kind: "new_bill", scope: source, utcDate: expect.any(String) });
  expect(mocks.queue).not.toHaveBeenCalled();
});
