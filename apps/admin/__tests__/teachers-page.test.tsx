import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DepartureGuardProvider } from "@school/shared/drafts";
import TeachersPage from "../app/academic/teachers/page";

const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(), query: vi.fn(), mutation: vi.fn(), action: vi.fn(), loadMore: vi.fn(),
  capabilities: ["staff.list.view", "staff.onboard", "staff.profiles.edit", "staff.password.reset", "staff.account.suspend"],
  archiveBlockers: [] as string[],
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => mocks.params }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  workspaceAccess: { state: "ready", branch: { schoolId: "maple" }, effectiveCapabilities: mocks.capabilities },
  session: { user: { id: "operator" } },
}) }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => ({ connected: true, authenticated: true, accountId: "operator" }) }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: () => ({ status: "saved", retrySave: vi.fn(), handleDiscardDraft: vi.fn() }) }));
vi.mock("@/components/drafts/PersistentFormDraftControls", () => ({ PersistentFormDraftControls: () => <span>Draft controls</span> }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(ref).split(":").at(-1), args),
  useAction: (ref: FunctionReference<"action">) => (args: unknown) => mocks.action(getFunctionName(ref).split(":").at(-1), args),
  useMutation: (ref: FunctionReference<"mutation">) => (args: unknown) => mocks.mutation(getFunctionName(ref).split(":").at(-1), args),
  useConvex: () => ({}),
  usePaginatedQuery: (ref: FunctionReference<"query">, args: { status?: string }) => ({
    results: getFunctionName(ref).endsWith(":listStaffServiceDirectory") ? [args.status === "departed" ? departed : { ...active, userId: active._id, status: "active", role: "teacher" }] : [],
    status: args.status === "active" ? "CanLoadMore" : "Exhausted",
    loadMore: mocks.loadMore,
  }),
}));

const active = { _id: "ada", name: "Ada Ekan", firstName: "Ada", lastName: "Ekan", email: "ada@example.test", createdAt: 1 };
const departed = { userId: "fola", name: "Fola Bello", email: "fola@example.test", role: "teacher", status: "departed" };
const transfers = {
  incoming: [{ transferId: "incoming", personName: "Tomi Salami", sourceSchoolName: "Cedar", destinationSchoolName: "Maple", mode: "shared_assignment", targetDisplayTitle: "Teacher" }],
  outgoing: [{ transferId: "outgoing", personName: "Ivie Nwosu", sourceSchoolName: "Maple", destinationSchoolName: "Hillview", mode: "permanent_move" }],
};

const { showModal, close } = HTMLDialogElement.prototype;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.params = new URLSearchParams();
  mocks.capabilities = ["staff.list.view", "staff.onboard", "staff.profiles.edit", "staff.password.reset", "staff.account.suspend"];
  mocks.archiveBlockers = [];
  mocks.mutation.mockResolvedValue(null);
  mocks.query.mockImplementation((name: string, args: { userId?: string }) => {
    switch (name) {
      case "listTeachers": return [active];
      case "listTeacherBranchTransfers": return transfers;
      case "listPromotableParents": return [{ userId: "parent", name: "Dele Ekan", email: "dele@example.test", hasActiveLogin: true }];
      case "getStaffServiceProfile": return {
        ...(args.userId === departed.userId ? departed : { ...active, userId: active._id, role: "teacher", status: "active" }),
        canDepart: args.userId === active._id, canReviewRehire: args.userId === departed.userId,
        departureBlockers: [], rehireBlockers: [], isArchived: false, context: {},
      };
      case "getTeacherLifecycleDetails": return { isPendingInvitation: true, isUnboundLogin: true,
        latestInvitation: { invitationId: "invite", status: "pending", deliveryState: "accepted", expiresAt: Date.now() + 86400000 } };
      case "getTeacherArchiveBlockers": return mocks.archiveBlockers;
      case "listEligibleTransferBranches": return { inGroup: true, groupName: "Juniper Steps", branches: [{ name: "Cedar", schoolId: "cedar", canCompleteDirectly: true }] };
      case "getTeacherTransferPreflight": return { canonicalReady: true, activeBranchIds: [], pendingDestinationIds: [],
        activeAssignmentBlockers: ["Primary 4 A"], replacementTeachers: [{ userId: "replacement", name: "Tomi Bello" }], hasActiveFamilyLinks: true };
      default: return null;
    }
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = close;
});

function openPage() {
  return render(<DepartureGuardProvider><TeachersPage /></DepartureGuardProvider>);
}

function selectAda() {
  fireEvent.click(screen.getByRole("button", { name: /Ada Ekan.*Active/ }));
  return screen.getByRole("dialog", { name: "Teacher record: Ada Ekan" });
}

function expectNoStripes(element: HTMLElement) {
  expect(element.querySelector('[class*="border-l-"]')).toBeNull();
}

describe("First Bell teachers", () => {
  it("keeps the directory in the main column and searches only loaded records", () => {
    openPage();
    const main = screen.getByRole("main");
    expect(main).toHaveClass("w-full", "grid-cols-1");
    expect(main.parentElement?.querySelector("aside")).toBeNull();
    expect(within(main).getByRole("heading", { level: 1, name: "Teachers" })).toBeVisible();
    expect(within(main).getByRole("region", { name: "Teacher directory" })).toBeVisible();
    expect(within(main).queryByRole("dialog")).not.toBeInTheDocument();
    expectNoStripes(main);
    const search = screen.getByRole("searchbox", { name: "Search teachers" });
    expect(search).toHaveAccessibleDescription("Search checks the teachers loaded so far.");
    fireEvent.change(search, { target: { value: "Fola" } });
    expect(screen.getByText(/No matching teachers in the loaded records/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Load more teachers" }));
    expect(mocks.loadMore).toHaveBeenCalledWith(25);
    fireEvent.change(screen.getByLabelText("Service status"), { target: { value: "departed" } });
    fireEvent.click(screen.getByRole("button", { name: /Fola Bello.*Departed/ }));
    const drawer = within(screen.getByRole("dialog", { name: "Teacher record: Fola Bello" }));
    expect(drawer.getByRole("tab", { name: "Service", selected: true })).toBeVisible();
    expect(drawer.getByRole("button", { name: "Review access and rehire" })).toBeVisible();
  });

  it("opens guided onboarding with the three real account paths", () => {
    openPage();
    fireEvent.click(screen.getByRole("button", { name: "Add teacher" }));
    const drawer = within(screen.getByRole("dialog", { name: "Add a teacher" }));
    const invite = drawer.getByRole("button", { name: "Send an invite link" });
    expect(invite).toHaveAccessibleDescription(/Recommended/);
    fireEvent.click(invite);
    expect(drawer.getByRole("button", { name: "Send Teacher Invite" })).toBeVisible();
    fireEvent.click(drawer.getByRole("button", { name: "Change method" }));
    fireEvent.click(drawer.getByRole("button", { name: "Create an account with a temporary password" }));
    expect(drawer.getByLabelText(/Joining day correction/)).toBeVisible();
    expect(drawer.getByLabelText("Temporary Password")).toBeVisible();
    expect(drawer.getByText("Draft controls")).toBeVisible();
    fireEvent.click(drawer.getByRole("button", { name: "Change method" }));
    fireEvent.click(drawer.getByRole("button", { name: "Grant teacher access to a parent" }));
    fireEvent.change(drawer.getByLabelText("Existing parent"), { target: { value: "parent" } });
    expect(drawer.getByText(/They can use their existing login/)).toBeVisible();
  });

  it("shows one identity-led workspace and separates profile, access, service and branch tasks", () => {
    openPage();
    const element = selectAda();
    const drawer = within(element);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(drawer.getByRole("heading", { name: "Ada Ekan" })).toBeVisible();
    expect(drawer.getByRole("tabpanel", { name: "Profile" }).querySelector('input[type="email"]')).toHaveValue(active.email);
    expect(drawer.getByText("Class teacher signature")).toBeVisible();
    expectNoStripes(screen.getByRole("main"));

    fireEvent.keyDown(drawer.getByRole("tab", { name: "Profile" }), { key: "ArrowRight" });
    expect(drawer.getByRole("tab", { name: "Access" })).toHaveFocus();
    const access = within(drawer.getByRole("tabpanel", { name: "Access" }));
    expect(access.getByText(/Email accepted by provider/)).toBeVisible();
    expect(access.getByText("Awaiting teacher acceptance")).toBeVisible();
    expect(access.getByRole("button", { name: "Resend invitation" })).toBeVisible();
    expect(access.queryByRole("button", { name: "Update temporary password" })).not.toBeInTheDocument();

    fireEvent.click(drawer.getByRole("tab", { name: "Service" }));
    const service = within(drawer.getByRole("tabpanel", { name: "Service" }));
    expect(service.getByText("Service periods and history")).toBeVisible();
    fireEvent.click(service.getByRole("button", { name: "Record departure" }));
    const departure = screen.getByRole("dialog", { name: "Record departure for Ada Ekan" });
    fireEvent(departure, new Event("cancel", { bubbles: true, cancelable: true }));
    expect(screen.queryByRole("dialog", { name: "Record departure for Ada Ekan" })).not.toBeInTheDocument();
    expect(element).toBeVisible();

    fireEvent.click(drawer.getByRole("tab", { name: "Branches" }));
    const branches = within(drawer.getByRole("tabpanel", { name: "Branches" }));
    fireEvent.click(branches.getByRole("button", { name: "Move / Share" }));
    expect(branches.getByRole("button", { name: "Permanent move" })).toBeVisible();
    expect(branches.getByRole("button", { name: "Teach at both" })).toBeVisible();
    expect(branches.getByText(/Primary 4 A/)).toBeVisible();
    expect(branches.getByText(/keeping their Family Portal access/)).toBeVisible();
    expectNoStripes(element);
  });

  it("reviews incoming and outgoing requests with no implied destination access", async () => {
    openPage();
    expect(screen.getByText(/1 incoming · 1 outgoing/)).toHaveTextContent("A pending request does not grant destination access.");
    fireEvent.click(screen.getByRole("button", { name: "Review transfers" }));
    const element = screen.getByRole("dialog", { name: "Pending branch transfers" });
    const drawer = within(element);
    expect(drawer.getAllByText("Awaiting acceptance")).toHaveLength(2);
    fireEvent.change(drawer.getByLabelText("Branch title"), { target: { value: "Class teacher" } });
    fireEvent.click(drawer.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(mocks.mutation).toHaveBeenCalledWith("acceptTeacherBranchTransfer", { schoolId: "maple", transferId: "incoming", targetRole: "teacher", targetDisplayTitle: "Class teacher" }));
    fireEvent.click(drawer.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(mocks.mutation).toHaveBeenCalledWith("cancelTeacherBranchTransfer", { schoolId: "maple", transferId: "incoming" }));
    fireEvent.click(drawer.getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(mocks.mutation).toHaveBeenCalledWith("cancelTeacherBranchTransfer", { schoolId: "maple", transferId: "outgoing" }));
    expectNoStripes(element);
  });

  it("keeps directory and transfer information visible without granting read-only users management actions", () => {
    mocks.capabilities = ["staff.list.view"];
    openPage();
    expect(screen.queryByRole("button", { name: "Add teacher" })).not.toBeInTheDocument();
    const drawer = within(selectAda());
    expect(drawer.queryByRole("button", { name: "Save profile" })).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole("tab", { name: "Access" }));
    expect(drawer.getByText("Awaiting teacher acceptance")).toBeVisible();
    expect(drawer.queryByRole("button", { name: "Resend invitation" })).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole("tab", { name: "Branches" }));
    fireEvent.click(drawer.getByRole("button", { name: "Review pending branch transfers" }));
    const pending = within(screen.getByRole("dialog", { name: "Pending branch transfers" }));
    expect(pending.getAllByText("Awaiting acceptance")).toHaveLength(2);
    expect(pending.queryByRole("button", { name: /accept|reject|cancel request/i })).not.toBeInTheDocument();
  });

  it("blocks archive while the teacher has active links", () => {
    mocks.archiveBlockers = ["Primary 4 A form teacher"];
    openPage();
    const drawer = within(selectAda());
    fireEvent.click(drawer.getByRole("tab", { name: "Service" }));
    expect(drawer.getByText("Primary 4 A form teacher")).toBeVisible();
    expect(drawer.getByRole("button", { name: "Archive" })).toBeDisabled();
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("opens a matching branch teacher from the URL and requires confirmation to archive", async () => {
    mocks.params.set("userId", active._id);
    openPage();
    const drawer = within(screen.getByRole("dialog", { name: "Teacher record: Ada Ekan" }));
    fireEvent.click(drawer.getByRole("tab", { name: "Service" }));
    fireEvent.click(drawer.getByRole("button", { name: "Archive" }));
    const confirmation = within(screen.getByRole("dialog", { name: "Archive Ada Ekan?" }));
    expect(mocks.mutation).not.toHaveBeenCalled();
    fireEvent.click(confirmation.getByRole("button", { name: "Archive teacher" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.mutation).toHaveBeenCalledWith("archiveTeacher", { schoolId: "maple", teacherId: active._id });
  });
});
