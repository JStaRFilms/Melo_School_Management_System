import {
  act,
  cleanup,
  fireEvent,
  render as renderWithTestingLibrary,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { DepartureGuardProvider } from "@school/shared/drafts";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, expect, it, vi } from "vitest";
import AcademicStudentImportPage from "../app/academic/students/import/page";
import StudentImportPage from "../app/students/import/page";
import { DataMigrationWorkbench } from "../../../packages/shared/src/components/migration/DataMigrationWorkbench";

const render = (ui: ReactElement) => renderWithTestingLibrary(ui, { wrapper: DepartureGuardProvider });

const mocks = vi.hoisted(() => ({
  school: "school", queries: vi.fn(),
  patch: vi.fn(),
  grades: false,
  create: vi.fn(),
  stage: vi.fn(),
  push: vi.fn(),
  commit: vi.fn(),
  approve: vi.fn(),
  review: vi.fn(),
  status: "reviewing",
  reviewed: false,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: {
  state: "ready", branch: { schoolId: mocks.school }, compatibility: { legacyUserId: "operator", legacyIsSchoolAdmin: true }, effectiveCapabilities: ["enrollment.intakes.manage", "system.migration.execute"],
} }) }));

const record = {
  _id: "row",
  rowNumber: 1,
  entityType: "student",
  rowRevision: 1,
  parsedData: {
    firstName: "Ada",
    lastName: "Example",
    gender: "Female",
    className: "Raw JSS1",
  },
  validationStatus: "warning",
  validationErrors: [],
  isResolved: false,
};
vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({
    results: [
      {
        ...record,
        ...(mocks.grades && { entityType: "grade_record", parsedData: { ...record.parsedData, ca1: 12 } }),
        reviewStatus: mocks.reviewed ? "approved" : "pending",
        validationStatus: mocks.reviewed ? "valid" : "warning",
        isResolved: mocks.reviewed,
      },
    ],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: (name: string) => {
    if (name.endsWith(":patchStagedRecord")) return mocks.patch;
    if (name.endsWith(":createWorkspace")) return mocks.create;
    if (name.endsWith(":stageRecordsBatch")) return mocks.stage;
    if (name.endsWith(":commitImportWorkspace")) return mocks.commit;
    if (name.endsWith(":approveImportWorkspace")) return mocks.approve;
    if (name.endsWith(":reviewStagedRecord")) return mocks.review;
    return vi.fn();
  },
  useQuery: (ref: string | FunctionReference<"query">, args: unknown) => {
    const name = typeof ref === "string" ? ref : getFunctionName(ref);
    if (args === "skip") return undefined;
    mocks.queries(name, args);
    if (name.endsWith(":listWorkspaces"))
      return [
        {
          _id: "workspace",
          name: "Private import",
          status: mocks.status,
          totalRecords: 1,
          createdAt: 1,
        },
      ];
    if (name.endsWith(":getWorkspaceSummary"))
      return {
        name: "Private import",
        status: mocks.status,
        totalRecords: 1,
        validRecords: mocks.reviewed ? 1 : 0,
        errorRecords: 0,
        warningRecords: mocks.reviewed ? 0 : 1,
      };
    if (name.endsWith(":getWorkspaceReviewOptions"))
      return {
        classes: [{ id: "class", name: "JSS 1A", level: "JSS 1" }],
        subjects: [],
        families: [],
        students: [],
        availableStudentUsers: [{ id: "user", name: "Ada Identity" }],
        sessions: [],
        numbering: {
          available: true,
          nextNumber: "SCH/2026/0010",
          nextSequence: 10,
          policyVersion: 1,
          formatVersion: "branch:1:0",
          counterKey: "default",
          counterVersion: 0,
        },
      };
    return [];
  },
}));
afterEach(() => {
  cleanup();
  mocks.patch.mockReset();
  mocks.grades = false;
  mocks.create.mockReset();
  mocks.stage.mockReset();
  mocks.push.mockReset();
  mocks.commit.mockReset();
  mocks.approve.mockReset();
  mocks.review.mockReset();
  mocks.status = "reviewing";
  mocks.reviewed = false;
  mocks.school = "school";
  mocks.queries.mockClear();
});

it.each(["blank", "rejected", "saved"])("guards import departure after a %s score edit", async outcome => {
  mocks.grades = true;
  if (outcome === "rejected") mocks.patch.mockRejectedValueOnce(new Error("Autosave failed"));
  render(<StudentImportPage />);
  fireEvent.click(await screen.findByText("Private import"));
  fireEvent.click(await screen.findByText("Academic Results"));
  const score = screen.getByDisplayValue("12");
  fireEvent.change(score, { target: { value: outcome === "blank" ? "" : "14" } });
  await act(async () => { fireEvent.blur(score); });
  expect(mocks.patch).toHaveBeenCalledTimes(outcome === "blank" ? 0 : 1);
  fireEvent.click(screen.getByRole("button", { name: "Back to imports" }));
  if (outcome === "saved") {
    expect(await screen.findByRole("heading", { name: "Upload Data Workspace" })).toBeVisible();
  } else {
    expect(await screen.findByRole("button", { name: /stay/i })).toBeVisible();
  }
});

it.each([StudentImportPage, AcademicStudentImportPage])("resets the private import selection when the selected school changes", async ImportPage => {
  const view = render(<ImportPage />);
  fireEvent.click(await screen.findByText("Private import"));
  await screen.findByRole("button", { name: "Back to imports" });
  expect(mocks.queries).toHaveBeenCalledWith(expect.stringMatching(/:getWorkspaceSummary$/), { schoolId: "school", workspaceId: "workspace" });
  mocks.queries.mockClear();
  mocks.school = "branch-two";
  view.rerender(<ImportPage />);
  expect(await screen.findByRole("heading", { name: "Upload Data Workspace" })).toBeVisible();
  expect(mocks.queries).toHaveBeenCalledWith(expect.stringMatching(/:listWorkspaces$/), { schoolId: "branch-two" });
  expect(mocks.queries.mock.calls.map(([name]) => name)).not.toContain("functions/academic/migrationWorkspace:getWorkspaceSummary");
});

it.each([
  ["/students/import", StudentImportPage],
  ["/academic/students/import", AcademicStudentImportPage],
])("%s gates commit until explicit row review and plan approval", async (_route, ImportPage) => {
  const { container, rerender } = render(<main><ImportPage /></main>);
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getByRole("heading", { name: "Import student records", level: 1 })).toBeVisible();
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  const steps = within(await screen.findByRole("list", { name: "Import steps" })).getAllByRole("listitem");
  expect(steps[0]).toHaveAttribute("aria-current", "step");
  const upload = within(screen.getByRole("region", { name: "Upload files" }));
  expect(upload.getByRole("button", { name: "Copy migration prompt" })).toBeVisible();
  expect(upload.getByRole("button", { name: "Begin Staging & Duplicate Check" })).toBeDisabled();
  expect(screen.getByRole("link", { name: "Back to students" })).toHaveAttribute("href", "/academic/students");
  expect(screen.getByText(/AI interpretation unavailable/)).toBeTruthy();
  const file = new File([], "students.csv", { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => "First Name,Last Name,Class\nAda,Example,JSS 1A" });
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("Spreadsheet input is missing");
  fireEvent.change(input, { target: { files: [file] } });
  const stage = upload.getByRole("button", { name: "Begin Staging & Duplicate Check" });
  await waitFor(() => expect(stage).toBeEnabled());
  mocks.create.mockResolvedValue("workspace");
  fireEvent.click(stage);
  await waitFor(() => expect(mocks.stage).toHaveBeenCalledWith({ schoolId: "school", workspaceId: "workspace", records: [expect.objectContaining({ rowNumber: 2, entityType: "student" })] }));
  expect(mocks.approve).not.toHaveBeenCalled();
  expect(mocks.commit).not.toHaveBeenCalled();
  expect(mocks.push).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Private import", level: 2 })).toBeVisible();
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(steps[1]).toHaveAttribute("aria-current", "step");
  const approval = within(screen.getByRole("region", { name: "Approve reviewed rows" }));
  const approve = approval.getByRole("button", { name: "Approve reviewed plan" });
  expect(approval.getByRole("button", { name: "Commit approved plan" })).toBeDisabled();
  expect(approve).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Review row" }));
  expect(
    screen.getByText(
      /This decision is saved for the final import/,
    ),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Class placement (required)"), {
    target: { value: "class" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save decision for final import" }),
  );
  await waitFor(() =>
    expect(mocks.review).toHaveBeenCalledWith(
      expect.objectContaining({
        recordId: "row",
        selectedClassId: "class",
        admissionNumberMode: "official_generated",
        expectedNumberPolicyVersion: 1,
        expectedNumberFormatVersion: "branch:1:0",
        expectedNumberCounterKey: "default",
        expectedNumberCounterVersion: 0,
      }),
    ),
  );
  expect(mocks.commit).not.toHaveBeenCalled();

  mocks.reviewed = true;
  mocks.approve.mockResolvedValue({ done: true, processedRecords: 1, totalRecords: 1 });
  rerender(<main><ImportPage /></main>);
  fireEvent.click(approve);
  await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith({ schoolId: "school", workspaceId: "workspace" }));
  expect(steps[1]).toHaveAttribute("aria-current", "step");
  expect(mocks.commit).not.toHaveBeenCalled();

  mocks.status = "ready";
  rerender(<main><ImportPage /></main>);
  expect(steps[2]).toHaveAttribute("aria-current", "step");
  const confirmation = within(screen.getByRole("region", { name: "Confirm import" }));
  expect(confirmation.getByText("1 / 1 explicitly reviewed")).toBeVisible();
  expect(mocks.commit).not.toHaveBeenCalled();
  const pending = Promise.withResolvers<{ done: boolean; processedRecords: number; totalRecords: number }>();
  mocks.commit.mockReturnValue(pending.promise);
  fireEvent.click(confirmation.getByRole("button", { name: "Commit approved plan" }));
  expect(mocks.commit).toHaveBeenCalledOnce();
  expect(confirmation.getByRole("button", { name: /Committing/ })).toBeDisabled();
  expect(mocks.push).not.toHaveBeenCalled();
  await act(async () => pending.resolve({ done: true, processedRecords: 1, totalRecords: 1 }));
  expect(mocks.push).toHaveBeenCalledWith("/academic/students");
});

it("retains the standalone title and acknowledged audited-batch progress and retries only through approved commit", async () => {
  mocks.status = "ready";
  mocks.reviewed = true;
  mocks.commit
    .mockResolvedValueOnce({
      done: false,
      processedRecords: 1,
      totalRecords: 2,
      receiptId: "receipt-1",
    })
    .mockRejectedValueOnce(new Error("Synthetic batch failure"))
    .mockResolvedValueOnce({
      done: true,
      processedRecords: 2,
      totalRecords: 2,
      receiptId: "receipt-2",
    });
  const success = vi.fn();
  render(
    <DataMigrationWorkbench
      schoolId="school"
      mode="school_admin"
      onSuccess={success}
    />,
  );
  expect(screen.getByRole("heading", { name: "School Data Migration Engine", level: 1 })).toBeVisible();
  expect(screen.queryByRole("list", { name: "Import steps" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Private import"));
  expect(await screen.findByRole("heading", { name: "Private import", level: 1 })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Commit approved plan" }));
  await waitFor(() => expect(mocks.commit).toHaveBeenCalledTimes(2));
  expect(screen.getByText(/1 \/ 2 records processed/)).toBeTruthy();
  expect(success).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Commit approved plan" }));
  await waitFor(() => expect(success).toHaveBeenCalledOnce());
  expect(screen.getByText(/2 \/ 2 records processed/)).toBeTruthy();
  expect(mocks.commit).toHaveBeenLastCalledWith({
    schoolId: "school",
    workspaceId: "workspace",
  });
});
