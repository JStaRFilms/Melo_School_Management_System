import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeAll, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { DocumentedArrearsReview, SelectDocumentedArrears } from "../app/billing/components/DocumentedArrearsReview";
import { SingleInvoiceCancellation } from "../app/billing/components/SingleInvoiceCancellation";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), confirm: vi.fn(), cancelPreview: vi.fn(), cancel: vi.fn() }));
const student = { id: "student", name: "Naya", className: "Primary 1", admissionNumber: "ADM-1" };
vi.mock("convex/react", () => ({
  useConvex: () => convexClient,
  useMutation: (ref: FunctionReference<"mutation">) => getFunctionName(ref) === "functions/billing:cancelSingleInvoice" ? mocks.cancel : mocks.confirm,
  useQuery: (ref: FunctionReference<"query">, args: "skip" | { search?: string; admissionNumber?: string; sessionId?: string; includePeriods?: boolean }) => {
    if (args === "skip") return undefined;
    if (getFunctionName(ref) === "functions/billing:previewCancelSingleInvoice") return mocks.cancelPreview(args);
    if (getFunctionName(ref) === "functions/academic/bankAccounts:listBankAccounts") return [
      { _id: "default", bankName: "Main Bank", accountNumber: "***-****-1234", currency: "NGN", status: "active" },
      { _id: "explicit", bankName: "Second Bank", accountNumber: "***-****-5678", currency: "NGN", status: "active" },
      { _id: "usd", bankName: "Dollar Bank", accountNumber: "***-****-9999", currency: "USD", status: "active" },
    ];
    return {
      student: args.admissionNumber === student.admissionNumber
        ? { ...student, className: args.sessionId === "session-2" ? "Primary 2" : student.className } : null,
      students: args.search === "nay" || args.search === student.admissionNumber ? [student] : [],
      sessions: args.includePeriods === false ? [] : [
        { id: "session-1", name: "2025/26", terms: [{ id: "old-term", name: "Old term" }] },
        { id: "session-2", name: "2026/27", terms: [{ id: "new-term", name: "First Term" }] },
      ],
    };
  },
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

const convexClient = { query: mocks.preview };
const scope = { schoolId: "school" as Id<"schools">, studentId: "student" as Id<"students">,
  sessionId: "session" as Id<"academicSessions">, termId: "term" as Id<"academicTerms"> };

it.each(["default", "explicit"] as const)("picks a student and records outstanding fees using the %s bank account", async choice => {
  vi.clearAllMocks();
  const schoolId = "school" as Id<"schools">;
  const bankTransferAccount = choice === "default"
    ? { bankName: "Main Bank", maskedAccountNumber: "***-****-1234", isDefault: true }
    : { bankName: "Second Bank", maskedAccountNumber: "***-****-5678", isDefault: false };
  mocks.preview.mockResolvedValue({ sourceReference: "REGISTER-1", reason: "Verified school record", existingBills: [], reviewedVersion: "review-1", bankTransferAccount });
  mocks.confirm.mockResolvedValue({ invoiceNumber: "OF-1" });
  render(<SelectDocumentedArrears schoolId={schoolId} />);
  const proceed = screen.getByRole("button", { name: "Continue to arrears review" });
  expect(proceed).toBeDisabled();
  fireEvent.change(screen.getByRole("searchbox", { name: "Find student" }), { target: { value: "nay" } });
  const match = { name: "Naya · Primary 1 · ADM-1" };
  expect(screen.getByRole("status")).toHaveTextContent("Finding students");
  fireEvent.click(await screen.findByRole("button", match));
  expect(screen.getByText("Primary 1 · ADM-1")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Find student" }), { target: { value: "ADM-1" } });
  fireEvent.click(await screen.findByRole("button", match));
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "session-1" } });
  fireEvent.change(screen.getByLabelText("Term"), { target: { value: "old-term" } });
  expect(proceed).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "session-2" } });
  expect(proceed).toBeDisabled();
  expect(screen.queryByRole("option", { name: "Old term" })).not.toBeInTheDocument();
  expect(screen.getByText("Primary 2 · ADM-1")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Term"), { target: { value: "new-term" } });
  fireEvent.click(proceed);
  expect(screen.getByText("First Term · 2026/27")).toBeVisible();
  for (const [label, value] of [["School record reference", "REGISTER-1"], ["Balance as of", "2026-07-01"],
    ["Due date", "2026-07-31"], ["Amount (NGN)", "1250.25"], ["Reason for recording", "Verified school record"]]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  const bankSelect = screen.getByRole("combobox", { name: /Bank transfer account/ });
  expect(bankSelect).toHaveValue("");
  expect(screen.getByRole("option", { name: "Use the school default" })).toBeVisible();
  expect(screen.queryByRole("option", { name: /Dollar Bank/ })).not.toBeInTheDocument();
  if (choice === "explicit") fireEvent.change(bankSelect, { target: { value: "explicit" } });
  fireEvent.click(screen.getByRole("button", { name: "Review before recording" }));
  expect(await screen.findByText("Bank transfer details")).toBeVisible();
  expect(screen.getByText(choice === "default" ? "Main Bank · ***-****-1234 (school default)" : "Second Bank · ***-****-5678")).toBeVisible();
  const record = screen.getByRole("button", { name: "Record outstanding fees" });
  expect(record).toBeDisabled();
  expect(mocks.preview.mock.calls.map(([ref, args]) => [getFunctionName(ref), args])).toEqual([
    ["functions/billingClassBills:previewDocumentedArrears", { schoolId, studentId: "student", sessionId: "session-2", termId: "new-term",
      sourceReference: "REGISTER-1", asOf: expect.any(Number), dueDate: expect.any(Number), amountMinor: 125_025, reason: "Verified school record",
      ...(choice === "explicit" ? { bankAccountId: "explicit" } : {}) }],
  ]);
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: "I checked that these fees aren’t already billed." }));
  fireEvent.click(record);
  expect(await screen.findByText("Outstanding fees recorded as OF-1. No payment was recorded.")).toBeVisible();
  expect(mocks.confirm).toHaveBeenCalledWith({ ...mocks.preview.mock.calls[0][1], reviewedVersion: "review-1",
    confirmedNotAlreadyBilled: true, idempotencyKey: expect.any(String) });
});

it("generates a reference only after checking for collisions, and leaves it editable with an inline duplicate warning", async () => {
  mocks.preview.mockReset().mockResolvedValueOnce({ available: false }).mockImplementation(async (_ref, args) =>
    ({ available: args.sourceReference !== "already-used" }));
  render(<DocumentedArrearsReview scope={scope} student="Naya" period="First Term" />);
  const reference = screen.getByRole("textbox", { name: "School record reference" });
  fireEvent.click(screen.getByRole("button", { name: "Generate" }));
  await waitFor(() => expect(reference.getAttribute("value")).toMatch(/^ARR-\d{8}-[A-F0-9]{6}$/));
  const [first, second] = mocks.preview.mock.calls;
  expect(getFunctionName(second[0])).toBe("functions/billingClassBills:checkDocumentedArrearsReference");
  expect(first[1]).toMatchObject({ schoolId: scope.schoolId, studentId: scope.studentId });
  expect(reference).toHaveValue(second[1].sourceReference);
  expect(reference).not.toHaveValue(first[1].sourceReference);
  fireEvent.change(reference, { target: { value: "already-used" } });
  expect(await screen.findByText(/already appears on a bill/)).toBeVisible();
  expect(reference).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Review before recording" })).toBeDisabled();
  fireEvent.change(reference, { target: { value: "new-register-ref" } });
  expect(screen.queryByText(/already appears on a bill/)).not.toBeInTheDocument();
  expect(reference).toHaveValue("new-register-ref");
});

it("shows the reviewed bill and requires a reason before submitting cancellation", async () => {
  const invoiceId = "arrears" as Id<"studentInvoices">;
  const onClose = vi.fn();
  mocks.cancelPreview.mockReturnValue({ billName: "Past term fees", invoiceNumber: "OF-1", sourceReference: "REG-1",
    balanceDue: 12, currency: "NGN", reviewedVersion: "review-1", blockedReason: null });
  mocks.cancel.mockResolvedValue({ cancelled: true });
  render(<SingleInvoiceCancellation schoolId={scope.schoolId} invoiceId={invoiceId} student="Naya" onClose={onClose} />);
  expect(mocks.cancelPreview).toHaveBeenCalledWith({ schoolId: scope.schoolId, invoiceId });
  expect(screen.getByText("OF-1")).toBeVisible();
  expect(screen.getByText(/can reuse the school record reference/)).toBeVisible();
  const confirm = screen.getByRole("button", { name: "Confirm cancellation" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Reason for cancelling" }), { target: { value: "Entered by mistake" } });
  fireEvent.click(confirm);
  expect(mocks.cancel).toHaveBeenCalledWith({ schoolId: scope.schoolId, invoiceId, reason: "Entered by mistake",
    reviewedVersion: "review-1", idempotencyKey: expect.any(String) });
  expect(await screen.findByRole("heading", { name: "Bill cancelled" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(onClose).toHaveBeenCalledOnce();
});

it("explains why a bill with a payment in progress cannot be cancelled", () => {
  mocks.cancel.mockClear();
  mocks.cancelPreview.mockReturnValue({ billName: "Past term fees", invoiceNumber: "OF-2", balanceDue: 12, currency: "NGN",
    reviewedVersion: "blocked", blockedReason: "A payment may still be in progress. Check its status before cancelling." });
  render(<SingleInvoiceCancellation schoolId={scope.schoolId} invoiceId={"pending" as Id<"studentInvoices">} student="Naya" onClose={vi.fn()} />);
  expect(screen.getByText(/a payment may still be in progress/i)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Confirm cancellation" })).not.toBeInTheDocument();
  expect(mocks.cancel).not.toHaveBeenCalled();
});
