import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import TransfersPage from "../app/academic/students/transfers/page";
import TransferError from "../app/academic/students/transfers/error";

const mocks = vi.hoisted(() => ({
  allowed: true,
  school: "source",
  status: "initiated",
  override: false,
  initiate: vi.fn(),
  release: vi.fn(),
  accept: vi.fn(),
  abort: vi.fn(),
  departure: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: mocks.school },
      compatibility: { legacyUserId: "operator" },
    },
  }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@school/shared/drafts", () => ({
  useDirtyForm: vi.fn(),
  useDepartureGuard: () => ({ requestDeparture: mocks.departure }),
}));
const record = () => ({
  _id: "transfer",
  sourceSchoolId: "source",
  destinationSchoolId: "destination",
  studentId: "student",
  studentName: "Synthetic Learner",
  status: mocks.status,
  sourceReleaseRecorded: mocks.status !== "initiated",
  guardianConsentRecorded: true,
  guardianConsentMethod: "Written consent",
  proposalClassName: "Year 6",
  proposalSessionName: "2026/27",
  createdAt: 1,
  updatedAt: 2,
  portableRecordPackage: {
    studentName: "Synthetic Learner",
    academicHistorySummary: "Completed Year 5",
  },
});
vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({
    results: [record()],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference);
    if (name.endsWith("initiateStudentTransfer")) return mocks.initiate;
    if (name.endsWith("authorizeSourceRelease")) return mocks.release;
    if (name.endsWith("acceptDestinationTransfer")) return mocks.accept;
    return mocks.abort;
  },
  useQuery: (
    reference: Parameters<typeof getFunctionName>[0],
    args: unknown,
  ) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(reference);
    if (name.endsWith("getTransferWorkspace"))
      return mocks.allowed
        ? {
            allowed: true,
            schoolName: mocks.school,
            destinations: [{ _id: "destination", name: "Destination branch" }],
            classes: [{ _id: "class", name: "Year 6", level: "Y6" }],
            sessions: [{ _id: "session", name: "2026/27" }],
            canOverrideNumber: mocks.override,
          }
        : { allowed: false };
    if (name.endsWith("listTransferCandidates"))
      return [
        {
          _id: "student",
          name: "Synthetic Learner",
          admissionNumber: "SRC-001",
        },
      ];
    if (name.endsWith("getTransfer")) return record();
    if (name.endsWith("previewTransferNumber"))
      return { available: true, allocatedNumber: "DST-002", policyVersion: 3 };
    if (name.endsWith("getStudentTransferHistory")) return [record()];
    return undefined;
  },
}));
afterEach(() => {
  cleanup();
  mocks.allowed = true;
  mocks.school = "source";
  mocks.status = "initiated";
  mocks.override = false;
  mocks.initiate.mockReset();
  mocks.release.mockReset();
  mocks.accept.mockReset();
  mocks.abort.mockReset();
  mocks.departure.mockClear();
});
it("denies without selectors; error route offers retry", () => {
  mocks.allowed = false;
  render(<TransfersPage />);
  expect(screen.getByRole("alert").textContent).toContain("denied");
  expect(screen.queryByLabelText("Source student")).toBeNull();
  cleanup();
  const reset = vi.fn();
  render(<TransferError error={new Error("Transfer workspace unavailable")} reset={reset} />);
  fireEvent.click(screen.getByText("Retry"));
  expect(reset).toHaveBeenCalledOnce();
});
it("destination requires actual class/session and confirmation, hides override without capability, retries exact acceptance", async () => {
  mocks.school = "destination";
  mocks.status = "source_released";
  mocks.accept
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockResolvedValueOnce({ status: "completed" });
  render(<TransfersPage />);
  fireEvent.click(screen.getByText("Review Synthetic Learner"));
  const accept = await screen.findByText(
    "Accept and create destination enrollment",
  );
  expect((accept as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText("Authorize source release")).toBeNull();
  expect(
    screen.queryByLabelText("Manual number (blank uses automatic)"),
  ).toBeNull();
  fireEvent.change(screen.getByLabelText("Actual destination class"), {
    target: { value: "class" },
  });
  fireEvent.change(screen.getByLabelText("Active destination session"), {
    target: { value: "session" },
  });
  fireEvent.click(screen.getByLabelText(/I confirm the destination/));
  fireEvent.click(accept);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Retry identical action"));
  await waitFor(() => expect(mocks.accept).toHaveBeenCalledTimes(2));
  expect(mocks.accept.mock.calls[0][0]).toEqual(mocks.accept.mock.calls[1][0]);
  expect(mocks.accept.mock.calls[0][0]).toMatchObject({
    destinationClassId: "class",
    destinationSessionId: "session",
    expectedPolicyVersion: 3,
  });
});
