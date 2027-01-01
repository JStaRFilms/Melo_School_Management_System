import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DepartureGuardProvider } from "@school/shared/drafts";
import type { SessionRecord } from "@/types";
import SessionsPage from "../app/academic/sessions/page";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutate: vi.fn() }));
vi.mock("@/useActiveBranch", () => ({ useActiveBranch: () => ({ activeBranchId: "school-one" }) }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: undefined }) }));
vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useMutation: () => mocks.mutate,
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}));

const activeSession: SessionRecord = {
  _id: "session-active",
  name: "2030/2031 School Year",
  startDate: Date.UTC(2030, 8, 1, 12),
  endDate: Date.UTC(2031, 6, 24, 12),
  isActive: true,
};

const previousSession: SessionRecord = {
  _id: "session-previous",
  name: "2029/2030 School Year",
  startDate: Date.UTC(2029, 8, 1, 12),
  endDate: Date.UTC(2030, 6, 24, 12),
  isActive: false,
};

function renderPage() {
  render(<DepartureGuardProvider><SessionsPage /></DepartureGuardProvider>);
}

beforeEach(() => {
  mocks.query.mockReset();
});

it("shows a loading state instead of the empty state while sessions load", () => {
  renderPage();

  expect(screen.getByRole("main", { busy: true })).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Loading sessions and terms");
  expect(screen.queryByRole("button", { name: "Create first session" })).not.toBeInTheDocument();
});

it("helps an empty school create its first session", async () => {
  mocks.query.mockReturnValue([]);
  renderPage();

  expect(screen.getByRole("heading", { name: "No academic sessions yet" })).toBeInTheDocument();
  expect(screen.getByText("Set up your first school year to configure term dates, student enrollment, and grading schedules.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create first session" }));

  expect(await screen.findByRole("heading", { name: "New Academic Session" })).toBeInTheDocument();
});

it("keeps the active timeline expanded, shows history and activity, and opens creation from the header", async () => {
  mocks.query.mockImplementation((reference: unknown) => {
    switch (reference) {
      case "functions/academic/academicSetup:listSessions":
        return [activeSession, previousSession];
      case "functions/academic/academicSetup:listTermsBySession":
        return [];
      case "functions/academic/academicSetup:listAcademicTimelineAuditEvents":
        return [{
          _id: "log-one",
          eventType: "term_activated",
          entityName: "First Term",
          actorName: "Test Administrator",
          createdAt: Date.now(),
        }];
    }
  });
  renderPage();

  const active = within(screen.getByRole("region", { name: "Active school calendar" }));
  expect(active.getAllByRole("heading", { name: activeSession.name }).length).toBeGreaterThan(0);
  expect(active.getByText("No terms configured for this session yet")).toBeInTheDocument();

  const history = within(screen.getByRole("region", { name: "Academic year history (1)" }));
  expect(history.getAllByRole("heading", { name: previousSession.name }).length).toBeGreaterThan(0);
  expect(history.queryByText("No terms configured for this session yet")).not.toBeInTheDocument();

  const activity = within(screen.getByRole("region", { name: "Timeline activity" }));
  expect(activity.getByRole("listitem")).toHaveTextContent("Active term changed · First Term");
  expect(activity.getByText("By Test Administrator")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "New session" }));
  expect(await screen.findByRole("heading", { name: "New Academic Session" })).toBeInTheDocument();
});
