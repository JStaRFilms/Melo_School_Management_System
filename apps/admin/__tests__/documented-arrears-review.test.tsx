import { fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { SelectDocumentedArrears } from "../app/billing/components/DocumentedArrearsReview";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), confirm: vi.fn() }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.preview }),
  useMutation: () => mocks.confirm,
  useQuery: (_ref: FunctionReference<"query">, args: "skip" | { admissionNumber?: string }) => args === "skip" ? undefined : {
    student: args.admissionNumber === "ADM-1" ? { id: "student", name: "Naya", className: "Primary 1", admissionNumber: "ADM-1" } : null,
    sessions: [
      { id: "session-1", name: "2025/26", terms: [{ id: "old-term", name: "Old term" }] },
      { id: "session-2", name: "2026/27", terms: [{ id: "new-term", name: "First Term" }] },
    ],
  },
}));

it("reviews and records outstanding fees for a selected student and term without an invoice", async () => {
  const schoolId = "school" as Id<"schools">;
  mocks.preview.mockResolvedValue({ sourceReference: "REGISTER-1", reason: "Verified school record", existingBills: [], reviewedVersion: "review-1" });
  mocks.confirm.mockResolvedValue({ invoiceNumber: "OF-1" });
  render(<SelectDocumentedArrears schoolId={schoolId} />);
  const proceed = screen.getByRole("button", { name: "Continue to arrears review" });
  expect(proceed).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Student admission number"), { target: { value: "ADM-1" } });
  expect(screen.getByRole("status")).toHaveTextContent("Naya · Primary 1");
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "session-1" } });
  fireEvent.change(screen.getByLabelText("Term"), { target: { value: "old-term" } });
  expect(proceed).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "session-2" } });
  expect(proceed).toBeDisabled();
  expect(screen.queryByRole("option", { name: "Old term" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Term"), { target: { value: "new-term" } });
  fireEvent.click(proceed);
  expect(screen.getByText("First Term · 2026/27")).toBeVisible();
  for (const [label, value] of [["School record reference", "REGISTER-1"], ["Balance as of", "2026-07-01"],
    ["Due date", "2026-07-31"], ["Amount (NGN)", "1250.25"], ["Reason for recording", "Verified school record"]]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Review before recording" }));
  expect(await screen.findByText("No existing bills to compare.")).toBeVisible();
  const record = screen.getByRole("button", { name: "Record outstanding fees" });
  expect(record).toBeDisabled();
  expect(mocks.preview.mock.calls.map(([ref, args]) => [getFunctionName(ref), args])).toEqual([
    ["functions/billingClassBills:previewDocumentedArrears", { schoolId, studentId: "student", sessionId: "session-2", termId: "new-term",
      sourceReference: "REGISTER-1", asOf: expect.any(Number), dueDate: expect.any(Number), amountMinor: 125_025, reason: "Verified school record" }],
  ]);
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: "I checked that these fees aren’t already billed." }));
  fireEvent.click(record);
  expect(await screen.findByText("Outstanding fees recorded as OF-1. No payment was recorded.")).toBeVisible();
  expect(mocks.confirm).toHaveBeenCalledWith({ ...mocks.preview.mock.calls[0][1], reviewedVersion: "review-1",
    confirmedNotAlreadyBilled: true, idempotencyKey: expect.any(String) });
});
