import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { BranchLabelSheet } from "../app/schools/BranchLabelSheet";

const mocks = vi.hoisted(() => ({ save: vi.fn(), success: vi.fn() }));
vi.mock("convex/react", () => ({ useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
  expect(getFunctionName(ref)).toBe("functions/academic/groups:updateBranchLabel");
  return mocks.save;
} }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success } }));

it("identifies the school by slug and closes the editor only after the label saves", async () => {
  const schoolId = "lekki" as Id<"schools">;
  const onClose = vi.fn();
  mocks.save.mockRejectedValueOnce(new Error("Server Error")).mockResolvedValueOnce(null);
  render(<BranchLabelSheet schoolId={schoolId} name="Olive Crest Academy" slug="olive-lekki" branchLabel="Lekki" onClose={onClose} />);
  expect(screen.getByText("Olive Crest Academy (olive-lekki)")).toBeVisible();
  const input = screen.getByRole("textbox", { name: "Branch label (optional)" });
  expect(input).toHaveValue("Lekki");
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save label" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save the branch label");
  expect(onClose).not.toHaveBeenCalled();
  expect(mocks.success).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save label" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(mocks.save).toHaveBeenLastCalledWith({ schoolId, branchLabel: "" });
  expect(mocks.success).toHaveBeenCalledWith("Branch label saved");
});
