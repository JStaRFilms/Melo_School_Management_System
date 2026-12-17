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

  it("prefills start date from previous term nextTermBegins, disables existing term presets, and blocks previous-term dates", () => {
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
            name: "First Term",
            startDate: firstTermStart,
            endDate: firstTermEnd,
            nextTermBegins,
          },
        ]}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "First Term" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Second Term" })).toBeEnabled();
    expect(screen.getByDisplayValue("Second Term")).toBeInTheDocument();

    const dateInputs = document.querySelectorAll<HTMLInputElement>('input[type="date"]');
    expect(dateInputs).toHaveLength(2);
    expect(dateInputs[0].value).toBe("2027-01-11");
    expect(dateInputs[0].min).toBe("2026-12-19");
    expect(screen.getByText(/prefilled from First Term/i)).toBeInTheDocument();

    fireEvent.change(dateInputs[0], { target: { value: "2026-12-10" } });
    fireEvent.submit(dateInputs[0].closest("form")!);

    expect(mocks.createTerm).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Overlapping term dates",
      expect.objectContaining({
        description: expect.stringContaining("2026-12-18"),
      })
    );
  });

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

  it("leaves name blank when all presets exist and disables creation when no non-overlapping session dates remain", () => {
    render(
      <TermCreationModal
        isOpen={true}
        sessionId="session-1"
        sessionName="2026/2027"
        sessionStartDate={sessionStartDate}
        sessionEndDate={sessionEndDate}
        existingTermCount={3}
        existingTerms={[
          { name: "First Term", startDate: firstTermStart, endDate: Date.UTC(2026, 11, 31, 12) },
          { name: "Second Term", startDate: Date.UTC(2027, 0, 1, 12), endDate: Date.UTC(2027, 3, 19, 12) },
          { name: "Third Term", startDate: Date.UTC(2027, 3, 20, 12), endDate: sessionEndDate },
        ]}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "First Term" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Second Term" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Third Term" })).toBeDisabled();
    expect(screen.getByPlaceholderText("e.g., First Term")).toHaveValue("");
    expect(screen.getByRole("alert")).toHaveTextContent(/No non-overlapping dates remain in this session/i);
    expect(screen.getByRole("button", { name: "Add Term" })).toBeDisabled();
  });
});
