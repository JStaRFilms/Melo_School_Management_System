import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, expect, it, vi } from "vitest";
import type { Id } from "../../../packages/convex/_generated/dataModel";
import { SplitRoutingAndReceivables } from "../app/commercial/SplitRoutingAndReceivables";

const reversePayment = vi.hoisted(() => vi.fn());

vi.mock("convex/react", () => ({
  useMutation: () => reversePayment,
  useQuery: (query: FunctionReference<"query">) =>
    getFunctionName(query) === "functions/academic/splitBilling:getSchoolReceivablesStatement"
      ? {
          period: { periodLabel: "First term" },
          recentPayments: [
            { _id: "payment-1", reference: "transfer-1", provider: "bank_transfer", status: "paid", amountKobo: 100_000 },
          ],
        }
      : undefined,
}));

afterEach(cleanup);

it("confirms a reversal next to the selected school's transfers after closing its dialog", async () => {
  reversePayment.mockResolvedValueOnce(null);
  render(<SplitRoutingAndReceivables selectedSchoolId={"school-1" as Id<"schools">} />);

  fireEvent.click(screen.getByRole("button", { name: "Reverse" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Reason for reversal"), { target: { value: "Wrong period" } });
  fireEvent.change(dialog.getByLabelText("Type CONFIRM to reverse"), { target: { value: "CONFIRM" } });
  fireEvent.click(dialog.getByRole("button", { name: "Reverse cleared transfer" }));

  const transferTable = screen.getByRole("heading", { name: /selected school live direct payments/i }).parentElement?.parentElement;
  if (!transferTable) throw new Error("Missing selected school transfers");
  expect(await within(transferTable).findByText(/reversed transfer transfer-1/i)).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
