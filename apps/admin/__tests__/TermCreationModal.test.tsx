import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TermCreationModal } from "../app/academic/sessions/components/TermCreationModal";

const mocks = vi.hoisted(() => ({
  createTerm: vi.fn().mockResolvedValue("term-2"),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "branch-two" } } }) }));
vi.mock("convex/react", () => ({
  useMutation: () => mocks.createTerm,
}));
vi.mock("@school/shared/drafts", () => ({
  useDirtyForm: () => vi.fn().mockResolvedValue(true),
}));
vi.mock("@school/shared/toast", () => ({
  appToast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
  },
}));

afterEach(() => {
  cleanup();
  mocks.createTerm.mockClear();
  mocks.toastError.mockClear();
  mocks.toastSuccess.mockClear();
});

describe("TermCreationModal", () => {
  const sessionStartDate = Date.UTC(2026, 8, 1, 12, 0, 0);
  const sessionEndDate = Date.UTC(2027, 6, 31, 12, 0, 0);
  const firstTermStart = Date.UTC(2026, 8, 1, 12, 0, 0);
  const firstTermEnd = Date.UTC(2026, 11, 18, 12, 0, 0);
  const nextTermBegins = Date.UTC(2027, 0, 11, 12, 0, 0);


  it("allows backfilling an earlier non-overlapping term when a later term already exists", async () => {
    const onClose = vi.fn();
    render(
      <TermCreationModal
        isOpen={true}
        sessionId="session-1"
        sessionName="2026/2027"
        sessionStartDate={sessionStartDate}
        sessionEndDate={sessionEndDate}
        existingTermCount={1}
        existingTerms={[
          {
            name: "Second Term",
            startDate: Date.UTC(2027, 0, 11, 12, 0, 0),
            endDate: Date.UTC(2027, 3, 2, 12, 0, 0),
          },
        ]}
        onClose={onClose}
      />
    );

    expect(screen.getByRole("button", { name: "First Term" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Second Term" })).toBeDisabled();
    expect(screen.getByDisplayValue("First Term")).toBeInTheDocument();

    const dateInputs = document.querySelectorAll<HTMLInputElement>('input[type="date"]');
    expect(dateInputs[0].min).toBe("2026-09-01");
    expect(dateInputs[0].value).toBe("2026-09-01");
    expect(dateInputs[1].value <= "2027-01-10").toBe(true);

    fireEvent.submit(dateInputs[0].closest("form")!);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.createTerm).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: "branch-two",
        sessionId: "session-1",
        name: "First Term",
      })
    );
  });

});
