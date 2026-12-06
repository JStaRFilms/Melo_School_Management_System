import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ExamRecordingSettingsPage from "../app/assessments/setup/exam-recording/page";

const state = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: unknown }>,
  savedPolicies: [] as unknown[],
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
      branch: { schoolId: "default-school" },
      compatibility: { legacyDefaultSchoolId: "default-school" },
    },
  }),
}));
vi.mock("convex/react", () => ({
  useQuery: (name: string, args: unknown) => {
    state.calls.push({ name, args });
    if (name.endsWith(":getAdminSessions")) {
      return [{ id: "session-1", name: "2026/2027" }];
    }
    if (name.endsWith(":getTermsBySession")) {
      return [{ id: "term-1", name: "First Term" }];
    }
    if (name.endsWith(":getAssessmentEditingPolicyForAdmin")) {
      return state.editingPolicy;
    }
    return undefined;
  },
  useMutation: (name: string) => async (args: unknown) => {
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
  state.calls = [];
  state.savedPolicies = [];
  state.editingPolicy = null;
});

describe("ExamRecordingSettingsPage", () => {
  it("renders session scoring and term editing window without legacy default exam mode", async () => {
    render(<ExamRecordingSettingsPage />);

    expect(
      await screen.findByTestId("scoring-editor")
    ).toHaveTextContent("session-1:2026/2027");
    expect(screen.getByText("Score Editing Window")).toBeInTheDocument();
    expect(screen.queryByText(/Default Exam Mode/i)).toBeNull();
    expect(screen.queryByText(/Direct \/40 Entry/i)).toBeNull();
    expect(
      state.calls.some((call) =>
        call.name.endsWith(":getSchoolAssessmentSettings")
      )
    ).toBe(false);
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
});
