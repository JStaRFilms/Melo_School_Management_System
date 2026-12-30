import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./render-with-privacy";
import { afterEach, expect, it, vi } from "vitest";
import { FreeTrialStorageModal } from "../app/schools/FreeTrialStorageModal";

type StorageFixture = {
  school: { _id: string; name: string; status: "active" | "pending" | "suspended" };
  recordState: "not_configured" | "configured" | "requires_review";
  proposal: { allocatedUnits: number; durationDays: number };
  contract: null | {
    _id: string;
    code: string;
    version: number;
    effectiveFrom: number;
    effectiveTo: number;
  };
  cycle: null | {
    _id: string;
    code: string;
    version: number;
    startAt: number;
    endAt: number;
    status: "active" | "closed";
  };
  meter: null | {
    _id: string;
    allocatedUnits: number;
    consumedUnits: number;
    reservedUnits: number;
    availableUnits: number;
  };
  reconciliation: null | {
    status: "not_needed" | "ready" | "blocked";
    objectCount: number;
    referenceCount: number;
    activeBytes: number;
    trashBytes: number;
    tempBytes: number;
    missingObjectCount: number;
    conflictingObjectCount: number;
    unsupportedReferenceCount: number;
    blockers: string[];
    confirmationPhrase: string;
  };
};

const mocks = vi.hoisted(() => ({
  storage: null as StorageFixture | null,
  provision: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: () => mocks.storage,
  useMutation: () => mocks.provision,
}));

const emptyStorage: StorageFixture = {
  school: { _id: "school-1", name: "Reviewed School", status: "active" },
  recordState: "not_configured",
  proposal: { allocatedUnits: 100 * 1024 * 1024, durationDays: 365 },
  contract: null,
  cycle: null,
  meter: null,
  reconciliation: null,
};

const configuredStorage: StorageFixture = {
  ...emptyStorage,
  recordState: "configured",
  contract: {
    _id: "contract-1",
    code: "free_trial",
    version: 2,
    effectiveFrom: 1_800_057_600_000,
    effectiveTo: 1_831_593_600_000,
  },
  cycle: {
    _id: "cycle-1",
    code: "free_trial_storage",
    version: 2,
    startAt: 1_800_057_600_000,
    endAt: 1_831_593_600_000,
    status: "active",
  },
  meter: {
    _id: "meter-1",
    allocatedUnits: 100 * 1024 * 1024,
    consumedUnits: 0,
    reservedUnits: 0,
    availableUnits: 100 * 1024 * 1024,
  },
};

afterEach(() => {
  cleanup();
  mocks.storage = null;
  mocks.provision.mockReset();
});

it("requires the exact confirmation and shows refreshed contract, cycle, and meter state", async () => {
  mocks.storage = emptyStorage;
  mocks.provision.mockResolvedValue({ status: "created" });
  const { rerender } = render(
    <FreeTrialStorageModal
      school={{ _id: "school-1", name: "Reviewed School" }}
      onClose={vi.fn()}
    />,
  );

  expect(screen.getByRole("dialog")).toHaveTextContent("Not configured");
  expect(screen.getByRole("dialog")).toHaveTextContent("100.0 MiB for 365 days");
  const submit = screen.getByRole("button", { name: "Provision storage" });
  expect(submit).toBeDisabled();

  fireEvent.change(
    screen.getByLabelText("Type PROVISION FREE TRIAL STORAGE to confirm"),
    { target: { value: "PROVISION FREE TRIAL STORAGE" } },
  );
  fireEvent.click(submit);

  await waitFor(() =>
    expect(mocks.provision).toHaveBeenCalledWith({
      schoolId: "school-1",
      confirmation: "PROVISION FREE TRIAL STORAGE",
    }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "The 100 MiB free-trial storage entitlement was created.",
  );

  mocks.storage = configuredStorage;
  rerender(
    <FreeTrialStorageModal
      school={{ _id: "school-1", name: "Reviewed School" }}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByRole("dialog")).toHaveTextContent("free trial");
  expect(screen.getByRole("dialog")).toHaveTextContent("free trial storage (active)");
  expect(screen.getByRole("dialog")).toHaveTextContent("100.0 MiB available of 100.0 MiB");
});

it("reconciles reviewed existing files only after exact confirmation", async () => {
  mocks.storage = {
    ...emptyStorage,
    recordState: "requires_review",
    reconciliation: {
      status: "ready",
      objectCount: 3,
      referenceCount: 3,
      activeBytes: 24_000,
      trashBytes: 0,
      tempBytes: 0,
      missingObjectCount: 0,
      conflictingObjectCount: 0,
      unsupportedReferenceCount: 0,
      blockers: [],
      confirmationPhrase: "RECONCILE EXISTING STORAGE",
    },
  };
  mocks.provision.mockResolvedValue({ status: "created" });
  const { rerender } = render(<FreeTrialStorageModal school={{ _id: "school-1", name: "Reviewed School" }} onClose={vi.fn()} />);

  expect(screen.getByRole("dialog")).toHaveTextContent("3 existing storage objects");
  expect(screen.getByText(/Inventory checks passed/)).toBeInTheDocument();
  const submit = screen.getByRole("button", { name: "Reconcile and provision" });
  expect(submit).toBeDisabled();
  const confirmation = screen.getByLabelText("Type RECONCILE EXISTING STORAGE to confirm");
  fireEvent.change(confirmation, { target: { value: "RECONCILE EXISTING STORAGE" } });
  mocks.storage = { ...mocks.storage, reconciliation: { ...mocks.storage.reconciliation!, activeBytes: 25_000 } };
  rerender(<FreeTrialStorageModal school={{ _id: "school-1", name: "Reviewed School" }} onClose={vi.fn()} />);
  expect(submit).toBeDisabled();
  fireEvent.change(confirmation, { target: { value: "" } });
  fireEvent.change(confirmation, { target: { value: "RECONCILE EXISTING STORAGE" } });
  fireEvent.click(submit);

  await waitFor(() => expect(mocks.provision).toHaveBeenCalledWith({
    schoolId: "school-1",
    confirmation: "RECONCILE EXISTING STORAGE",
    expected: { objectCount: 3, referenceCount: 3, activeBytes: 25_000, trashBytes: 0, tempBytes: 0 },
  }));
  expect(await screen.findByRole("status")).toHaveTextContent("Existing files were measured");
});

it("blocks reconciliation when the inventory has unresolved ownership", () => {
  mocks.storage = {
    ...emptyStorage,
    recordState: "requires_review",
    reconciliation: {
      status: "blocked",
      objectCount: 1,
      referenceCount: 2,
      activeBytes: 0,
      trashBytes: 0,
      tempBytes: 0,
      missingObjectCount: 0,
      conflictingObjectCount: 1,
      unsupportedReferenceCount: 0,
      blockers: ["One or more storage objects have conflicting ownership."],
      confirmationPhrase: "RECONCILE EXISTING STORAGE",
    },
  };
  render(<FreeTrialStorageModal school={{ _id: "school-1", name: "Reviewed School" }} onClose={vi.fn()} />);
  expect(screen.getByRole("alert")).toHaveTextContent("conflicting ownership");
  expect(screen.getByRole("button", { name: "Reconcile and provision" })).toBeDisabled();
});

it("displays an exhausted-pool result without claiming success", async () => {
  mocks.storage = emptyStorage;
  mocks.provision.mockResolvedValue({ status: "pool_exhausted" });
  render(
    <FreeTrialStorageModal
      school={{ _id: "school-1", name: "Reviewed School" }}
      onClose={vi.fn()}
    />,
  );

  fireEvent.change(
    screen.getByLabelText("Type PROVISION FREE TRIAL STORAGE to confirm"),
    { target: { value: "PROVISION FREE TRIAL STORAGE" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Provision storage" }));

  expect(await screen.findByRole("status")).toHaveTextContent(
    "The reviewed free-trial storage pool has no capacity left.",
  );
});
