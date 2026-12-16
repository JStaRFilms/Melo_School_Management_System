import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { OneOffBillDialog, type OneOffBillScope } from "../app/billing/components/OneOffBillDialog";
import type { Bill } from "../app/billing/components/one-off-bill";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), issue: vi.fn(), roster: vi.fn(), loadMore: vi.fn() }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: Bill) => mocks.preview(getFunctionName(ref), args) }),
  useMutation: (ref: FunctionReference<"mutation">) => {
    expect(getFunctionName(ref)).toBe("functions/billingClassBills:issueAdHocClassBill");
    return mocks.issue;
  },
  usePaginatedQuery: (ref: FunctionReference<"query">, args: unknown) => mocks.roster(getFunctionName(ref), args),
  useQuery: () => [{ _id: "bank", status: "active", currency: "NGN", label: "Fees", accountNumber: "••4821" },
    { _id: "archived", status: "archived", currency: "NGN", label: "Old account" }],
}));

const scope: OneOffBillScope = {
  schoolId: "school" as Id<"schools">, classId: "class" as Id<"classes">, sessionId: "session" as Id<"academicSessions">,
  termId: "term" as Id<"academicTerms">, className: "Primary 4", sessionName: "2026/27", termName: "First Term",
};
const students = [
  { studentId: "ada", name: "Ada Cole", admissionNumber: "A12" },
  { studentId: "zuri", name: "Zuri Okafor", admissionNumber: "Z63" },
];

function preview(bill: Bill) {
  return { name: bill.name, rows: bill.studentIds.map(studentId => ({ studentId, amountMinor: 12505, conflict: null })),
    count: bill.studentIds.length, conflictCount: 0, amountMinor: 12505, totalMinor: bill.studentIds.length * 12505 };
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.preview.mockReset().mockImplementation((_ref, bill: Bill) => Promise.resolve(preview(bill)));
  mocks.issue.mockReset();
  mocks.roster.mockReset().mockReturnValue({ results: students, status: "Exhausted", loadMore: mocks.loadMore });
  mocks.loadMore.mockReset();
});

function openBill() {
  return render(<OneOffBillDialog scope={scope} connected onClose={vi.fn()} invoicesHref="/billing?classId=class" />);
}

function enterCharge() {
  fireEvent.change(screen.getByLabelText("Bill name"), { target: { value: "Science fair" } });
  fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2027-01-15" } });
  fireEvent.change(screen.getByLabelText("Item name"), { target: { value: "Supplies" } });
  fireEvent.change(screen.getByLabelText("Amount (₦)"), { target: { value: "125.05" } });
}

it("reviews the complete enrolled class, even with a filtered roster, then retries an unconfirmed issue verbatim", async () => {
  mocks.issue.mockRejectedValueOnce(new Error("No reply")).mockResolvedValueOnce(["entry1", "entry2"]);
  openBill();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all enrolled students in Primary 4" }));
  fireEvent.change(screen.getByLabelText("Find students"), { target: { value: "Ada" } });
  enterCharge();
  const bank = screen.getByRole("combobox", { name: /Bank transfer account/ });
  expect(within(bank).queryByRole("option", { name: /Old account/ })).not.toBeInTheDocument();
  fireEvent.change(bank, { target: { value: "bank" } });
  fireEvent.click(screen.getByRole("button", { name: "Review bill" }));
  const review = await screen.findByRole("dialog", { name: "Review one-off bill" });
  expect(within(review).getByRole("region", { name: "Students receiving this bill" })).toHaveTextContent("Zuri Okafor");
  expect(within(review).getByText("₦250.1")).toBeInTheDocument();
  expect(mocks.preview).toHaveBeenCalledWith("functions/billingClassBills:previewAdHocClassBill", {
    schoolId: "school", classId: "class", sessionId: "session", termId: "term", name: "Science fair", dueDate: Date.UTC(2027, 0, 15),
    studentIds: ["ada", "zuri"], bankAccountId: "bank", lineItems: [{ label: "Supplies", amountMinor: 12505, category: "activity" }],
  });
  const issue = within(review).getByRole("button", { name: "Issue 2 bills" });
  expect(issue).toBeDisabled();
  expect(mocks.issue).not.toHaveBeenCalled();
  fireEvent.click(within(review).getByRole("checkbox", { name: /I checked the students/ }));
  fireEvent.click(issue);
  expect(await screen.findByRole("dialog", { name: "Issuance not confirmed" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Back to draft" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry same request" }));
  expect(await screen.findByRole("dialog", { name: "One-off bills issued" })).toHaveTextContent("No payment recorded.");
  const [[request], [retry]] = mocks.issue.mock.calls;
  expect(request).toEqual({ ...mocks.preview.mock.calls[0][1], idempotencyKey: expect.any(String) });
  expect(retry).toEqual(request);
});

it.each(["enrollment conflict", "different ID"])("blocks the whole request on %s", async failure => {
  mocks.preview.mockImplementation((_ref, bill: Bill) => {
    const result = preview(bill);
    return Promise.resolve(failure === "enrollment conflict" ? { ...result, count: 0, conflictCount: 1, totalMinor: 0,
      rows: [{ studentId: "ada", amountMinor: 12505, conflict: "Student no longer enrolled" }] }
      : { ...result, rows: [{ ...result.rows[0], studentId: "not-in-authorized-roster" }] });
  });
  openBill();
  fireEvent.click(screen.getByRole("checkbox", { name: /Ada Cole/ }));
  enterCharge();
  fireEvent.click(screen.getByRole("button", { name: "Review bill" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("No bills issued");
  expect(screen.queryByText("not-in-authorized-roster")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Issue/ })).not.toBeInTheDocument();
  expect(mocks.issue).not.toHaveBeenCalled();
});

it("keeps selections through collapse and search, marks the class mixed, and can clear all selections", () => {
  openBill();
  const wholeClass = screen.getByRole("checkbox", { name: /Select all enrolled/ });
  const row = screen.getByRole("button", { name: /Primary 4/ });
  fireEvent.click(wholeClass);
  expect(wholeClass).toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: /Ada Cole/ }));
  expect(wholeClass).toBePartiallyChecked();
  expect(row).toHaveTextContent("1 selected of 2 enrolled");
  fireEvent.click(row);
  expect(row).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("checkbox", { name: /Zuri Okafor/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Find students"), { target: { value: "Z63" } });
  expect(screen.getByRole("checkbox", { name: /Zuri Okafor/ })).toBeChecked();
  expect(screen.queryByRole("checkbox", { name: /Ada Cole/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
  expect(wholeClass).not.toBePartiallyChecked();
  expect(screen.getByRole("checkbox", { name: /Zuri Okafor/ })).not.toBeChecked();
});

it("requires a complete roster for all and never selects or splits a class over fifty", () => {
  mocks.roster.mockReturnValue({ results: students, status: "CanLoadMore", loadMore: mocks.loadMore });
  const { rerender } = openBill();
  expect(screen.getByRole("checkbox", { name: /Select all enrolled/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Load more students" }));
  expect(mocks.loadMore).toHaveBeenCalledWith(25);
  mocks.roster.mockReturnValue({ results: Array.from({ length: 51 }, (_, index) => ({ studentId: `${index}`, name: `Student ${index}`, admissionNumber: `${index}` })), status: "Exhausted" });
  rerender(<OneOffBillDialog scope={scope} connected onClose={vi.fn()} invoicesHref="/billing?classId=class" />);
  expect(screen.getByRole("checkbox", { name: /Select all enrolled/ })).toBeDisabled();
  const boxes = within(screen.getByRole("list", { name: "Enrolled students" })).getAllByRole("checkbox");
  for (const box of boxes.slice(0, 50)) fireEvent.click(box);
  expect(boxes[50]).toBeDisabled();
  expect(boxes.filter(box => (box as HTMLInputElement).checked)).toHaveLength(50);
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.issue).not.toHaveBeenCalled();
});
