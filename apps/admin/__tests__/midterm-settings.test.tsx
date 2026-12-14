import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { appToast } from "@school/shared/toast";
import { afterEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import type { MidtermReportSettings } from "@school/shared/exam-recording";
import { MidtermSettings } from "../app/assessments/setup/exam-recording/components/MidtermSettings";

vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn() } }));

const mocks = vi.hoisted(() => ({ query: vi.fn(), save: vi.fn() }));
const defaults = { includedCaSlots: ["ca1", "ca2"], midtermGradingMode: "raw_ca_only", reportTitle: "Midterm / CA Progress Report" } satisfies MidtermReportSettings;
vi.mock("convex/react", () => ({
  useQuery: () => ({ settings: defaults, activeCaSlots: ["ca1", "ca2"], isCustomized: true }),
  useConvex: () => ({ query: mocks.query }),
  useMutation: () => mocks.save,
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("previews the selected CA slots and grading mode before saving, and can reset to defaults", async () => {
  mocks.query.mockImplementation(async (_ref, { settings }: { settings: MidtermReportSettings | null }) => ({ before: defaults, after: settings ?? defaults }));
  mocks.save.mockResolvedValue({ replayed: false });
  const schoolId = "school" as Id<"schools">;
  const termId = "term" as Id<"academicTerms">;
  render(<MidtermSettings schoolId={schoolId} termId={termId} />);
  expect(screen.queryByRole("checkbox", { name: "CA3" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "CA2" }));
  fireEvent.change(screen.getByLabelText("Grading"), { target: { value: "scaled_100" } });
  fireEvent.change(screen.getByLabelText("Report title"), { target: { value: "Progress check" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview settings" }));
  const reviewed = await screen.findByRole("region", { name: "Settings preview" });
  expect(within(reviewed).getByText("CA1 · Percentage and grade")).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(within(reviewed).getByRole("button", { name: "Save settings" }));
  await waitFor(() => expect(appToast.success).toHaveBeenCalledWith("Midterm report settings saved."));
  const settings = { includedCaSlots: ["ca1"], midtermGradingMode: "scaled_100", reportTitle: "Progress check" };
  expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId, termId, settings });
  expect(mocks.save).toHaveBeenCalledWith({ schoolId, termId, settings, idempotencyKey: expect.any(String) });
  fireEvent.click(screen.getByRole("button", { name: "Preview default settings" }));
  expect(await screen.findByText("CA1, CA2 · Raw CA totals only")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Restore defaults" }));
  await waitFor(() => expect(appToast.success).toHaveBeenCalledTimes(2));
  expect(mocks.save).toHaveBeenLastCalledWith({ schoolId, termId, settings: null, idempotencyKey: expect.any(String) });
  expect(mocks.save.mock.calls[0][0].idempotencyKey).not.toBe(mocks.save.mock.calls[1][0].idempotencyKey);
});
