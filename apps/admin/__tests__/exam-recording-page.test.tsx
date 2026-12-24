import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import ExamRecordingSettingsPage from "../app/assessments/setup/exam-recording/page";
import { appToast } from "@school/shared/toast";
import type { Id } from "@school/convex/_generated/dataModel";
import type { MidtermReportSettings } from "@school/shared/exam-recording";
import { MidtermSettings } from "../app/assessments/setup/exam-recording/components/MidtermSettings";

const midtermDefaults = { includedCaSlots: ["ca1", "ca2"], midtermGradingMode: "raw_ca_only", reportTitle: "Midterm / CA Progress Report" } satisfies MidtermReportSettings;
const firstSession = { id: "session-1", name: "2026/2027" };
let sessions = [firstSession];
let selectedSchoolId = "default-school";

const state = vi.hoisted(() => ({
  savedPolicies: [] as unknown[],
  sessionReads: vi.fn(),
  midtermPreview: vi.fn(),
  saveMidterm: vi.fn(),
  editingPolicy: null as null | {
    editingWindowEnabled: boolean;
    editingWindowStartsAt?: number;
    editingWindowEndsAt?: number;
    finalizationEnabled?: boolean;
    finalizeAt?: number;
  },
}));

vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: selectedSchoolId },
      compatibility: { legacyDefaultSchoolId: "default-school" },
    },
  }),
}));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: state.midtermPreview }),
  useQuery: (ref: string | FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    const name = typeof ref === "string" ? ref : getFunctionName(ref);
    if (name.endsWith(":getAdminSessions")) {
      state.sessionReads(args);
      return sessions;
    }
    if (name.endsWith(":getMidtermReportSettings")) {
      return { settings: midtermDefaults, activeCaSlots: ["ca1", "ca2"], isCustomized: true };
    }
    if (name.endsWith(":getTermsBySession")) {
      return [{ id: "term-1", name: "First Term" }];
    }
    if (name.endsWith(":getAssessmentEditingPolicyForAdmin")) {
      return state.editingPolicy;
    }
    return undefined;
  },
  useMutation: (ref: string | FunctionReference<"mutation">) => async (args: unknown) => {
    const name = typeof ref === "string" ? ref : getFunctionName(ref);
    if (name.endsWith(":saveMidtermReportSettings")) return state.saveMidterm(args);
    if (name.endsWith(":saveAssessmentEditingPolicy")) {
      state.savedPolicies.push(args);
    }
  },
}));
vi.mock("@school/shared/drafts", () => ({
  useDepartureGuard: () => ({ requestDeparture: vi.fn(async () => true) }),
  useDirtyForm: vi.fn(),
}));
vi.mock("@school/shared/toast", () => ({
  appToast: { success: vi.fn(), error: vi.fn() },
  getErrorMessage: (err: unknown, fallback: string) =>
    err instanceof Error ? err.message : fallback,
}));
vi.mock(
  "../app/assessments/setup/exam-recording/components/SessionScoringEditor",
  () => ({
    SessionScoringEditor: ({
      sessionId,
      sessionLabel,
    }: {
      sessionId: string;
      sessionLabel?: string;
    }) => (
      <div data-testid="scoring-editor">
        {sessionId}:{sessionLabel}
      </div>
    ),
  })
);

beforeEach(() => {
  vi.clearAllMocks();
  state.savedPolicies = [];
  state.editingPolicy = null;
  sessions = [firstSession];
  selectedSchoolId = "default-school";
});

describe("ExamRecordingSettingsPage", () => {
  it("uses the selected branch for sessions and mounts scoring only after selection", () => {
    selectedSchoolId = "branch-school";
    sessions = [firstSession, { id: "session-2", name: "2027/2028" }];
    render(<ExamRecordingSettingsPage />);
    expect(screen.queryByTestId("scoring-editor")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Session"), { target: { value: "session-2" } });
    expect(screen.getByTestId("scoring-editor")).toHaveTextContent("session-2");
    expect(state.sessionReads).toHaveBeenCalled();
    expect(state.sessionReads.mock.calls.every(([args]) => args?.schoolId === "branch-school")).toBe(true);
  });

  it("reveals date pickers when restrictions are enabled, validates dates, and saves inline", async () => {
    render(<ExamRecordingSettingsPage />);

    await screen.findByTestId("scoring-editor");
    expect(screen.queryByLabelText("Window Open")).toBeNull();

    const toggle = screen.getByRole("switch", {
      name: "Restrict editing dates",
    });
    fireEvent.click(toggle);

    const openInput = screen.getByLabelText("Window Open");
    const closeInput = screen.getByLabelText("Window Close");
    const saveButton = screen.getByRole("button", {
      name: "Save editing window",
    });

    expect(screen.getByText("Set both editing window dates.")).toBeInTheDocument();
    expect(saveButton).toBeDisabled();

    fireEvent.change(openInput, { target: { value: "2026-09-10T08:00" } });
    fireEvent.change(closeInput, { target: { value: "2026-09-20T17:00" } });

    expect(saveButton).not.toBeDisabled();
    fireEvent.click(saveButton);

    await waitFor(() => expect(state.savedPolicies).toHaveLength(1));
    expect(state.savedPolicies[0]).toMatchObject({
      sessionId: "session-1",
      termId: "term-1",
      editingWindowEnabled: true,
    });
  });

  it("renders saved close-only editing policies as active or closed and keeps the cutoff visible", async () => {
    state.editingPolicy = {
      editingWindowEnabled: true,
      editingWindowEndsAt: Date.now() + 86_400_000,
    };

    const { unmount } = render(<ExamRecordingSettingsPage />);
    expect(await screen.findByText("Window active")).toBeInTheDocument();
    expect(screen.getByText("Open immediately")).toBeInTheDocument();
    expect(screen.getByText(/Closes /)).toBeInTheDocument();
    unmount();

    state.editingPolicy = {
      editingWindowEnabled: true,
      editingWindowEndsAt: Date.now() - 86_400_000,
    };

    render(<ExamRecordingSettingsPage />);
    expect(await screen.findByText("Window closed")).toBeInTheDocument();
    expect(screen.getByText("Open immediately")).toBeInTheDocument();
    expect(screen.getByText(/Closes /)).toBeInTheDocument();
  });

  it("previews midterm settings and uses a distinct request when restoring defaults", async () => {
    state.midtermPreview.mockImplementation(async (_ref, { settings }: { settings: MidtermReportSettings | null }) => ({ before: midtermDefaults, after: settings ?? midtermDefaults }));
    state.saveMidterm.mockResolvedValue({ replayed: false });
    const schoolId = "branch-school" as Id<"schools">;
    const termId = "term-1" as Id<"academicTerms">;
    render(<MidtermSettings schoolId={schoolId} termId={termId} />);
    expect(screen.queryByRole("checkbox", { name: "CA3" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "CA2" }));
    fireEvent.change(screen.getByLabelText("Grading"), { target: { value: "scaled_100" } });
    fireEvent.change(screen.getByLabelText("Report title"), { target: { value: "Progress check" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview settings" }));
    const reviewed = await screen.findByRole("region", { name: "Settings preview" });
    expect(within(reviewed).getByText("CA1 · Percentage and grade")).toBeInTheDocument();
    expect(state.saveMidterm).not.toHaveBeenCalled();
    fireEvent.click(within(reviewed).getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(appToast.success).toHaveBeenCalledOnce());
    const settings = { includedCaSlots: ["ca1"], midtermGradingMode: "scaled_100", reportTitle: "Progress check" };
    expect(state.midtermPreview).toHaveBeenCalledWith(expect.anything(), { schoolId, termId, settings });
    expect(state.saveMidterm).toHaveBeenCalledWith({ schoolId, termId, settings, idempotencyKey: expect.any(String) });
    fireEvent.click(screen.getByRole("button", { name: "Preview default settings" }));
    expect(await screen.findByText("CA1, CA2 · Raw CA totals only")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore defaults" }));
    await waitFor(() => expect(appToast.success).toHaveBeenCalledTimes(2));
    expect(state.saveMidterm).toHaveBeenLastCalledWith({ schoolId, termId, settings: null, idempotencyKey: expect.any(String) });
    expect(state.saveMidterm.mock.calls[0][0].idempotencyKey).not.toBe(state.saveMidterm.mock.calls[1][0].idempotencyKey);
  });
});
