import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import NumberingPage from "../app/admin/settings/admission-numbering/page";
import { BankAccountsPanel } from "../app/billing/components/BankAccountsPanel";
import { appToast } from "@school/shared";

const mockPolicyState = {
  policy: null as unknown,
  branchCounter: null as { nextSequence: number; configVersion: number; resetFrequency: "continuous"; status: "active" } | null,
  version: 0,
  nextSequence: 1,
  sessionYear: 2025,
  preview: null,
  effectiveFormat: null,
  formatSource: "branch",
  formatVersion: null,
  governance: null,
  counter: null,
  sequences: [],
};

const mocks = vi.hoisted(() => ({ allowed: true, save: vi.fn(), bankAction: vi.fn(async () => []) }));
const toastErrorSpy = vi.spyOn(appToast, "error");
const toastSuccessSpy = vi.spyOn(appToast, "success");

vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: "school", status: "active" },
      effectiveCapabilities: mocks.allowed
        ? ["enrollment.intakes.manage", "finance.bank_details.manage"]
        : [],
      compatibility: { mode: "canonical", permissionManaged: true, legacyRole: "admin", legacyUserId: "user", legacyDefaultSchoolId: "school" },
    },
  }),
}));
vi.mock("convex/react", () => ({
  useMutation: () => mocks.save,
  useAction: () => mocks.bankAction,
  useQuery: (
    reference: Parameters<typeof getFunctionName>[0],
    args: unknown,
  ) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(reference);
    if (name.endsWith("hasViewerCapability")) return mocks.allowed;
    if (name.endsWith("listBankAccounts")) return [];
    if (name.endsWith("getAdmissionNumberPolicy")) {
      return mockPolicyState;
    }
    return undefined;
  },
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.allowed = true;
  mocks.save.mockReset();
  mocks.bankAction.mockClear();
  toastErrorSpy.mockReset();
  toastSuccessSpy.mockReset();
  mockPolicyState.branchCounter = null;
});
it("shows explicit denied settings without mounting sensitive inputs", () => {
  mocks.allowed = false;
  render(<NumberingPage />);
  expect(screen.getByRole("alert").textContent).toContain("denied");
  cleanup();
  render(<BankAccountsPanel />);
  expect(screen.getByText("Bank management access denied.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /add bank account/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: /account number/i })).not.toBeInTheDocument();
  expect(mocks.bankAction).not.toHaveBeenCalled();
});
it("keeps long live sample numbers and the next sequence inside the preview card", () => {
  render(<NumberingPage />);
  const card = within(screen.getByRole("region", { name: "Next number preview" }));
  expect(card.getByText("MCA-2025-0001")).toHaveClass("text-2xl");

  const pattern = screen.getByLabelText("pattern");
  fireEvent.change(pattern, { target: { value: "CFA-Lekki/{LEVEL}/{YEAR}/{SEQ:4}" } });
  expect(card.getByText("CFA-Lekki/PRI/2025/0001")).toHaveClass("text-base", "sm:text-lg");

  const prefix = "LongCampusCode".repeat(3);
  fireEvent.change(pattern, { target: { value: `${prefix}{SEQ:4}` } });
  const sample = card.getByText(`${prefix}0001`);
  expect(sample).toHaveClass("text-sm", "min-w-0", "max-w-full", "[overflow-wrap:anywhere]");
  expect(sample).toHaveAttribute("title", `${prefix}0001`);
  expect(sample.parentElement).toHaveClass("w-full", "overflow-hidden");
  expect(card.getByText("#0001")).toBeInTheDocument();
});
it("inserts a two-digit year token and previews the configured sequence width", () => {
  render(<NumberingPage />);
  const pattern = screen.getByRole<HTMLInputElement>("textbox", { name: "pattern" });
  fireEvent.change(screen.getByLabelText("schoolCode"), { target: { value: "CFA" } });
  fireEvent.change(pattern, { target: { value: "{SCHOOL}//{SEQ:3}" } });
  const cursor = "{SCHOOL}/".length;
  pattern.setSelectionRange(cursor, cursor);
  fireEvent.click(screen.getByRole("button", { name: "{YEAR:2}" }));

  const card = within(screen.getByRole("region", { name: "Next number preview" }));
  expect(pattern).toHaveValue("{SCHOOL}/{YEAR:2}/{SEQ:3}");
  expect(card.getByText("CFA/25/001")).toBeInTheDocument();
  expect(card.getByText("#001")).toBeInTheDocument();
});
it("previews all year tokens using the UTC calendar year only for calendar resets", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-12-31T23:59:59Z"));
  const { rerender } = render(<NumberingPage />);
  const card = within(screen.getByRole("region", { name: "Next number preview" }));
  fireEvent.change(screen.getByLabelText("pattern"), {
    target: { value: "{YEAR}/{YEAR:1}/{YEAR:2}/{YEAR:3}/{YEAR:4}/{SEQ:3}" },
  });
  const reset = screen.getByRole("combobox", { name: "Reset" });
  fireEvent.change(reset, { target: { value: "calendar" } });
  expect(card.getByText("2025/5/25/025/2025/001")).toBeInTheDocument();

  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  rerender(<NumberingPage />);
  expect(card.getByText("2026/6/26/026/2026/001")).toBeInTheDocument();

  for (const frequency of ["session", "continuous"]) {
    fireEvent.change(reset, { target: { value: frequency } });
    expect(card.getByText("2025/5/25/025/2025/001")).toBeInTheDocument();
  }
});
it("submits the reviewed numbering version and exact next sequence and preserves failed edits", async () => {
  mocks.save.mockRejectedValue(new Error("Policy changed"));
  render(<NumberingPage />);
  fireEvent.change(screen.getByLabelText("schoolCode"), {
    target: { value: "SYN" },
  });
  fireEvent.change(screen.getByLabelText("campusCode"), {
    target: { value: "MAIN" },
  });
  fireEvent.change(screen.getByLabelText("Confirm next sequence"), {
    target: { value: "1" },
  });
  fireEvent.click(screen.getByText("Save prospective policy"));
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 0,
        confirmedNextSequence: 1,
        schoolCode: "SYN",
      }),
    ),
  );
  expect((screen.getByLabelText("schoolCode") as HTMLInputElement).value).toBe(
    "SYN",
  );
  await waitFor(() => {
    expect(screen.getByRole("status").textContent).toContain("Policy changed");
    expect(toastErrorSpy).toHaveBeenCalledWith(
      "Policy updated elsewhere",
      expect.objectContaining({
        description: expect.stringContaining("Policy changed"),
      }),
    );
  });
});
it("cleans raw Convex errors into human-friendly messages and offers sequence reset in toast", async () => {
  mockPolicyState.branchCounter = {
    nextSequence: 1000,
    configVersion: 1,
    resetFrequency: "continuous",
    status: "active",
  };
  const rawConvexError =
    "[CONVEX M(functions/academic/admissionNumbers:updateAdmissionNumberPolicy)] [Request ID: 16ee4c8bc41a0216] Server Error Uncaught ConvexError: The next sequence cannot be moved backwards Called by client";
  mocks.save.mockRejectedValue(new Error(rawConvexError));

  render(<NumberingPage />);

  fireEvent.change(screen.getByLabelText("schoolCode"), {
    target: { value: "MCA" },
  });
  fireEvent.change(screen.getByLabelText("campusCode"), {
    target: { value: "MAIN" },
  });
  fireEvent.change(screen.getByLabelText("Confirm next sequence"), {
    target: { value: "1000" },
  });
  fireEvent.click(screen.getByText("Save prospective policy"));

  await waitFor(() => {
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Sequence cannot be moved backwards");
    expect(status.textContent).toContain("cannot be set lower than #1000");
    // Ensure raw Convex debug metadata is completely scrubbed
    expect(status.textContent).not.toContain("[CONVEX");
    expect(status.textContent).not.toContain("Request ID");
    expect(status.textContent).not.toContain("Called by client");

    // Ensure the unified toast was triggered with human-friendly title, description, and action
    expect(toastErrorSpy).toHaveBeenCalledWith(
      "Sequence cannot be moved backwards",
      expect.objectContaining({
        description: expect.stringContaining("cannot be set lower than #1000"),
        action: expect.objectContaining({
          label: "Reset to #1000",
        }),
      }),
    );
  });

  // Verify invoking the toast action button resets draft sequence to minimum
  const toastAction = toastErrorSpy.mock.calls[0]?.[1]?.action;
  expect(toastAction?.label).toBe("Reset to #1000");
  act(() => { toastAction?.onClick(); });
  expect(
    (screen.getByLabelText("Next sequence") as HTMLInputElement).value,
  ).toBe("1000");
});
it("prevents submitting when the next sequence is set below the active counter", () => {
  mockPolicyState.branchCounter = {
    nextSequence: 500,
    configVersion: 1,
    resetFrequency: "continuous",
    status: "active",
  };
  render(<NumberingPage />);

  const nextSeqInput = screen.getByLabelText("Next sequence");
  fireEvent.change(nextSeqInput, { target: { value: "450" } });

  expect(screen.getByText("Cannot be lower than #500")).toBeTruthy();
  const submitButton = screen.getByRole("button", {
    name: /Save prospective policy/i,
  }) as HTMLButtonElement;
  expect(submitButton.disabled).toBe(true);

  // Click match button to quickly align confirmation
  const matchButton = screen.getByRole("button", { name: /Match #450/i });
  fireEvent.click(matchButton);
  expect(
    (screen.getByLabelText("Confirm next sequence") as HTMLInputElement).value,
  ).toBe("450");

  // Click inline reset to return to minimum allowed counter
  const resetBtn = screen.getByRole("button", { name: /Reset to #500/i });
  fireEvent.click(resetBtn);
  expect((nextSeqInput as HTMLInputElement).value).toBe("500");
  expect(submitButton.disabled).toBe(false);
});
it("requires bank confirmation, sends full values only to authorized save and retains errors", async () => {
  mocks.save.mockRejectedValue(new Error("Save unavailable"));
  render(<BankAccountsPanel />);
  expect(screen.getByText("No bank accounts added")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add bank account" }));
  for (const [label, value] of [
    ["Bank name", "Synthetic Bank"],
    ["Account name", "School"],
    ["Account number", "1234567890"],
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  expect(
    (screen.getByText("Save bank details") as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.change(
    screen.getByLabelText("Type CONFIRM to save these changes"),
    { target: { value: "CONFIRM" } },
  );
  fireEvent.click(screen.getByText("Save bank details"));
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmation: "CONFIRM",
        accountNumber: "1234567890",
      }),
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toContain(
      "Save unavailable",
    ),
  );
  expect(
    (screen.getByLabelText("Account number") as HTMLInputElement).value,
  ).toBe("1234567890");
});
