import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { beforeEach, expect, it, vi } from "vitest";
import { TransferInstructionWorkspace } from "../app/billing/components/TransferInstructionWorkspace";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), request: vi.fn(), decide: vi.fn(), approval: vi.fn() }));
const schoolId = "maple" as Id<"schools">;
const destination = { bankName: "Example Bank", accountName: "Maple Campus", maskedAccountNumber: "***-****-3914" };
const counts = { eligible: 1, alreadyHasInstructions: 2, paid: 1, cancelledOrDraft: 1, other: 0 };
const targets = [{ invoiceId: "invoice", invoiceNumber: "INV-1", version: "invoice-version" }];
const termLabel = "Second Term · 2026/27";
const proposal = () => ({ termLabel, currency: "NGN", selection: "selected", reason: "Issued without bank details", requestedBy: "Billing clerk",
  requestedAt: Date.now(), expiresAt: Date.now() + 60_000, matchesReview: true, isRequester: false,
  reviewedVersion: "review-version", destination, counts, targets, decision: null });

vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.preview }),
  useMutation: (ref: FunctionReference<"mutation">) => getFunctionName(ref).endsWith(":requestFillMissingTransferInstructions") ? mocks.request : mocks.decide,
  useQuery: (ref: FunctionReference<"query">) => getFunctionName(ref).endsWith(":listTransferInstructionOptions") ? {
    periods: [{ termId: "term", sessionId: "session", label: termLabel }],
    accounts: [{ bankAccountId: "account", currency: "NGN", label: `${destination.bankName} · ${destination.maskedAccountNumber}` }],
  } : mocks.approval(),
  usePaginatedQuery: (ref: FunctionReference<"query">) => ({ status: "Exhausted", loadMore: vi.fn(),
    results: getFunctionName(ref).endsWith(":listTransferInstructionInvoices") ? [{ ...targets[0], state: "eligible" }] : [
      { id: "proposal", count: 1, destination, expiresAt: Date.now() + 60_000, requestedAt: Date.now(), isRequester: false, decision: null },
    ] }),
}));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.resetAllMocks();
  mocks.preview.mockResolvedValue({ status: "ready", termLabel, destination, counts, targets, reviewedVersion: "review-version" });
  mocks.approval.mockImplementation(proposal);
});

it("previews a selected invoice and sends the exact masked review without publishing it", async () => {
  mocks.request.mockResolvedValue("proposal");
  mocks.approval.mockImplementation(() => ({ ...proposal(), isRequester: true }));
  render(<TransferInstructionWorkspace schoolId={schoolId} branchName="Maple Campus" onClose={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "New request" }));
  fireEvent.change(screen.getByLabelText("Term"), { target: { value: "term" } });
  fireEvent.change(screen.getByLabelText("Destination bank account"), { target: { value: "account" } });
  expect(screen.getByRole("radio", { name: "All matching invoices" })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "Choose invoices" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /INV-1/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review invoices" }));
  expect(await screen.findByText(/Example Bank · \*\*\*-\*\*\*\*-3914 · Maple Campus/)).toBeInTheDocument();
  expect(screen.getByText("No transfer details saved")).toBeInTheDocument();
  const send = screen.getByRole("button", { name: "Send for approval" });
  expect(send).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Reason for the update"), { target: { value: "Issued without bank details" } });
  fireEvent.click(send);
  expect(await screen.findByRole("status")).toHaveTextContent("Awaiting another authorized approver");
  expect(mocks.request).toHaveBeenCalledWith({ scope: { schoolId, sessionId: "session", termId: "term", currency: "NGN" },
    bankAccountId: "account", selection: { mode: "selected", invoiceIds: ["invoice"] }, targets, reviewedVersion: "review-version",
    reason: "Issued without bank details", idempotencyKey: expect.any(String) });
  expect(screen.queryByRole("button", { name: /Approve exact invoices|Reject request/ })).not.toBeInTheDocument();
  expect(mocks.decide).not.toHaveBeenCalled();
});

it("shows the second approver the exact invoice and confirms only the recorded decision", async () => {
  let confirm: ((value: { kind: "approved"; updatedCount: number }) => void) | undefined;
  mocks.decide.mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
  render(<TransferInstructionWorkspace schoolId={schoolId} branchName="Maple Campus" onClose={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "Review request" }));
  const dialog = within(screen.getByRole("dialog", { name: "Review transfer instruction request" }));
  expect(dialog.getByText("See the exact invoice list")).toBeInTheDocument();
  expect(dialog.getByText("INV-1")).toBeInTheDocument();
  expect(dialog.getByText(/Example Bank · \*\*\*-\*\*\*\*-3914/)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Approve exact invoices" }));
  expect(dialog.queryByText(/Transfer details saved on/)).not.toBeInTheDocument();
  expect(mocks.decide).toHaveBeenCalledWith({ schoolId, proposalId: "proposal", reviewedVersion: "review-version",
    decision: "approved", reason: undefined, idempotencyKey: expect.any(String) });
  confirm?.({ kind: "approved", updatedCount: 1 });
  expect(await dialog.findByRole("status")).toHaveTextContent("Transfer details saved on 1 invoice.");
});

it("blocks approval of stale details and requires a reason to reject", async () => {
  mocks.approval.mockImplementation(() => ({ ...proposal(), matchesReview: false }));
  mocks.decide.mockResolvedValue({ kind: "rejected", updatedCount: 0, reason: "Use the term's other account" });
  render(<TransferInstructionWorkspace schoolId={schoolId} branchName="Maple Campus" onClose={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "Review request" }));
  expect(screen.getByRole("button", { name: "Approve exact invoices" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Reject request" }));
  const reject = screen.getByRole("button", { name: "Confirm rejection" });
  expect(reject).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Reason for rejection"), { target: { value: "Use the term's other account" } });
  fireEvent.click(reject);
  expect(await screen.findByText("No transfer details were added.")).toBeInTheDocument();
  expect(mocks.decide).toHaveBeenCalledWith(expect.objectContaining({ decision: "rejected", reason: "Use the term's other account" }));
});
