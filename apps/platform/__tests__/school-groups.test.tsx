import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { RequestForQueries } from "convex/react";
import { render } from "./render-with-privacy";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GroupsPage from "../app/groups/page";

const mocks = vi.hoisted(() => ({
  directory: vi.fn(), overview: vi.fn(), linkable: vi.fn(), candidates: vi.fn(), loadStaff: vi.fn(),
  createGroup: vi.fn(), proprietorCandidates: vi.fn(), reconcile: vi.fn(),
  createBranch: vi.fn(), createWithAdmin: vi.fn(), link: vi.fn(), preview: vi.fn(), unlink: vi.fn(), success: vi.fn(),
}));
function endpoint(ref: FunctionReference<"query" | "mutation" | "action">) {
  return getFunctionName(ref).split(":").at(-1);
}
vi.mock("convex/react", () => {
  const client = { query: mocks.preview };
  return {
    useConvex: () => client,
    useQueries(requests: RequestForQueries) {
      // Match Convex's render-phase subscription update when the request map changes.
      const [previous, setPrevious] = useState(requests);
      if (previous !== requests) setPrevious(requests);
      return requests.overview && endpoint(requests.overview.query) === "getGroupOverview"
        ? { overview: mocks.overview(requests.overview.args) } : {};
    },
    useQuery: (ref: FunctionReference<"query">, args: unknown) =>
      endpoint(ref) === "listProprietorCandidates" && args !== "skip" ? mocks.proprietorCandidates(args) : undefined,
    usePaginatedQuery: (ref: FunctionReference<"query">, args: unknown, options: unknown) => {
      switch (endpoint(ref)) {
        case "listGroups": return mocks.directory(args, options);
        case "listLinkableSchools": return mocks.linkable(args, options);
        case "listGroupBranchCreationCandidates": return mocks.candidates(args, options);
        default: return page([]);
      }
    },
    useMutation: (ref: FunctionReference<"mutation">) => {
      switch (endpoint(ref)) {
        case "createSchoolGroup": return mocks.createGroup;
        case "createGroupBranch": return mocks.createBranch;
        case "linkBranchToGroup": return mocks.link;
        case "unlinkBranchFromGroup": return mocks.unlink;
        default: return vi.fn();
      }
    },
    useAction: (ref: FunctionReference<"action">) => endpoint(ref) === "createGroupBranchWithNewAdmin" ? mocks.createWithAdmin : mocks.reconcile,
  };
});
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ isPlatformAdmin: true, isLoading: false }) }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@school/shared/toast", async (importOriginal) => ({
  ...await importOriginal<typeof import("@school/shared/toast")>(), appToast: { success: mocks.success },
}));

const group = { _id: "group", name: "Crestfield Education Group", slug: "crestfield", status: "active" };
const hq = { schoolId: "hq", name: "Crestfield Schools", branchLabel: "Ikeja Campus", slug: "crestfield-ikeja", isHeadquarters: true, status: "active" };
const branch = { schoolId: "branch", name: "Crestfield Schools", branchLabel: "Magodo Campus", slug: "crestfield-magodo", isHeadquarters: false, status: "active" };
const standalone = { schoolId: "osapa", name: "Osapa School", slug: "osapa-school", status: "active", linked: false };
const candidate = { personId: "staff-person", name: "Sola James", email: "sola@example.test" };
const overview = { group, branches: [hq, branch], proprietor: { name: "Ada Olayemi" } };
const review = {
  schoolName: branch.name, schoolSlug: branch.slug, groupName: group.name, groupSlug: group.slug,
  canUnlink: true, blockers: [], review: "a".repeat(64), isHeadquarters: false,
  willArchiveGroup: false, remainingBranchCount: 1, multiBranchStaffCount: 3, clearsGroupInheritance: true,
};
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function page<T>(results: T[]) {
  return { results, status: "Exhausted", isLoading: false, loadMore: vi.fn() };
}

beforeEach(() => {
  mocks.directory.mockReturnValue(page([group, { _id: "former", name: "Eastbank Education", status: "archived" }]));
  mocks.overview.mockReturnValue(overview);
  mocks.linkable.mockReturnValue(page([
    { ...hq, linked: true }, standalone, { ...standalone, schoolId: "suspended", name: "Suspended School", status: "suspended" },
  ]));
  mocks.candidates.mockImplementation((args) => page(args === "skip" ? [] : [candidate]));
  mocks.proprietorCandidates.mockReturnValue([{ userId: "osapa-admin", name: "Rita Eze", personId: "rita" }]);
  mocks.createGroup.mockResolvedValue({ groupId: group._id, branchLinkId: "group-hq" });
  mocks.createBranch.mockResolvedValue({ schoolId: "new", branchLinkId: "new-link", slug: "crestfield-lekki" });
  mocks.createWithAdmin.mockResolvedValue({ schoolId: "new", branchLinkId: "new-link", slug: "crestfield-lekki" });
  mocks.link.mockResolvedValue({ success: true, branchLinkId: "osapa-link" });
  mocks.preview.mockResolvedValue(review);
  mocks.unlink.mockResolvedValue({ success: true, archivedGroup: false, auditEventId: "unlink-audit" });
});
afterEach(() => { localStorage.clear(); vi.resetAllMocks(); });

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}
function change(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function openGroup() {
  click(`Open group: ${group.name}`);
}
function startCreateBranch() {
  openGroup();
  click("Add branch");
  click(/^Create new branch/);
}
function prepareBranch() {
  change("School name", "Crestfield");
  change(/Branch label/, "Lekki");
}
function confirmBranch() {
  click("Review branch");
  change(/Type .* to confirm/, "crestfield-lekki");
  click("Create branch");
}
function startUnlink(campusName: string, label = "Unlink branch") {
  openGroup();
  fireEvent.click(within(screen.getByRole("row", { name: new RegExp(campusName) })).getByRole("button", { name: label }));
}

describe("Platform school groups", () => {
  it("masks group and campus identities without blocking branch flows", async () => {
    localStorage.setItem("melo.platform.streamPrivacy", "true");
    render(<GroupsPage />);
    expect(document.body.innerHTML).not.toContain(group.name);
    expect(document.body.innerHTML).not.toContain(group.slug);

    click("Open group");
    const campusTable = within(screen.getByRole("table", { name: "Campuses" }));
    const branchRow = within(campusTable.getByRole("row", { name: /Branch.*Active.*Unlink branch/ }));
    for (const value of [group.name, hq.branchLabel, branch.branchLabel, branch.slug, overview.proprietor.name]) {
      expect(document.body.innerHTML).not.toContain(value);
    }
    fireEvent.click(branchRow.getByRole("button", { name: "Unlink branch" }));
    expect(await screen.findByText("Impact summary")).toBeVisible();
    expect(document.body.innerHTML).not.toContain(branch.slug);
    expect(document.body.innerHTML).not.toContain(group.name);

    click("Back to campuses");
    click("Add branch");
    click(/^Link existing school/);
    expect(screen.getByRole("option", { name: "School 1" })).toBeVisible();
    expect(document.body.innerHTML).not.toContain(standalone.name);
    expect(document.body.innerHTML).not.toContain(standalone.slug);
  });
  it("shows the directory and opens campuses and branch access for an active group", () => {
    render(<GroupsPage />);
    expect(screen.getByRole("heading", { name: "School groups" })).toBeVisible();
    expect(screen.getByRole("table", { name: "Group directory" })).toBeVisible();
    expect(screen.getByText("Archived")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Open group: Eastbank/ })).not.toBeInTheDocument();
    openGroup();
    expect(mocks.overview).toHaveBeenCalledWith({ groupId: group._id });
    const campuses = within(screen.getByRole("table", { name: "Campuses" }));
    expect(campuses.getByRole("row", { name: /Ikeja Campus.*Headquarters.*Active/ })).toBeVisible();
    expect(campuses.getByRole("row", { name: /Magodo Campus.*Branch.*Active/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "Ada Olayemi" })).toBeVisible();
    click("Branch access");
    expect(screen.getByRole("heading", { name: "People & branch access" })).toBeVisible();
    click("Campuses");
    expect(screen.getByRole("table", { name: "Campuses" })).toBeVisible();
  });

  it("creates a group with its active headquarters and reviewed proprietor", async () => {
    render(<GroupsPage />);
    click("Create group");
    change("Group name", group.name);
    change("Headquarters campus", standalone.schoolId);
    expect(screen.getByLabelText("Group proprietor")).toHaveValue("osapa-admin");
    click("Create group");
    expect(await screen.findByRole("heading", { name: group.name })).toBeVisible();
    expect(mocks.createGroup).toHaveBeenCalledWith({ name: group.name, slug: "crestfield-education-group", headquartersSchoolId: standalone.schoolId, proprietorPersonId: "rita", confirmation: standalone.slug });
  });

  it("suggests and reviews a proprietor-only branch, requires the exact slug, and reuses the request key on retry", async () => {
    mocks.createBranch.mockRejectedValueOnce(new Error("Request timed out"));
    render(<GroupsPage />);
    startCreateBranch();
    expect(screen.getByLabelText("School name")).toHaveValue(group.name);
    prepareBranch();
    expect(screen.getByLabelText("Branch slug")).toHaveValue("crestfield-lekki");
    change("Branch slug", "crestfield-custom");
    change(/Branch label/, "Lekki Campus");
    expect(screen.getByLabelText("Branch slug")).toHaveValue("crestfield-custom");
    click("Review branch");
    const submit = screen.getByRole("button", { name: "Create branch" });
    change(/Type .* to confirm/, "Crestfield-custom");
    expect(submit).toBeDisabled();
    expect(mocks.createBranch).not.toHaveBeenCalled();
    change(/Type .* to confirm/, "crestfield-custom");
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent("Request timed out");
    const [firstRequest] = mocks.createBranch.mock.calls[0];
    expect(firstRequest).toEqual({ groupId: group._id, name: "Crestfield", slug: "crestfield-custom", branchLabel: "Lekki Campus", confirmation: "crestfield-custom", initialAccess: { kind: "proprietor_only" }, idempotencyKey: expect.stringMatching(uuid) });
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.createBranch).toHaveBeenLastCalledWith(firstRequest);
    expect(mocks.success).toHaveBeenCalledWith("Branch created and linked.");
  });

  it("uses paginated creation candidates from a real source campus and sends the selected staff authority", async () => {
    mocks.candidates.mockImplementation((args) => args === "skip" ? page([]) : { ...page([candidate]), status: "CanLoadMore", loadMore: mocks.loadStaff });
    render(<GroupsPage />);
    startCreateBranch();
    prepareBranch();
    fireEvent.click(screen.getByRole("radio", { name: /^Group proprietor \+ existing group staff/ }));
    expect(screen.getByRole("button", { name: "Review branch" })).toBeDisabled();
    change("Source campus", hq.schoolId);
    expect(mocks.candidates).toHaveBeenLastCalledWith({ groupId: group._id, sourceSchoolId: hq.schoolId }, { initialNumItems: 25 });
    click("Load more staff");
    expect(mocks.loadStaff).toHaveBeenCalledWith(25);
    change("Staff member", candidate.personId);
    change("Branch role", "staff");
    expect(screen.getByRole("option", { name: "Primary Admin" })).toBeDisabled();
    change("Starting authority", "bursar");
    change(/Job title/, "Campus Accountant");
    confirmBranch();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.createBranch).toHaveBeenCalledWith(expect.objectContaining({ initialAccess: { kind: "existing_staff", sourceSchoolId: hq.schoolId, personId: candidate.personId, role: "staff", startingAuthority: "bursar", displayTitle: "Campus Accountant" }, idempotencyKey: expect.stringMatching(uuid) }));
    expect(mocks.createWithAdmin).not.toHaveBeenCalled();
  });

  it("provisions a new admin using the action, renews an edited intent, and does not display or keep the password after success", async () => {
    mocks.createWithAdmin.mockRejectedValueOnce(new Error("Email already exists"));
    render(<GroupsPage />);
    startCreateBranch();
    prepareBranch();
    fireEvent.click(screen.getByRole("radio", { name: /^Group proprietor \+ new branch admin/ }));
    change("Full name", "Toni Adeyemi");
    change("Email", "toni@example.test");
    change("Temporary password", "temporary-password-7");
    change("Starting role", "primary_admin");
    change(/Job title/, "Campus Head");
    confirmBranch();
    expect(await screen.findByRole("alert")).toHaveTextContent("Email already exists");
    expect(screen.queryByLabelText("Temporary password")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveTextContent("temporary-password-7");
    const [firstRequest] = mocks.createWithAdmin.mock.calls[0];
    expect(firstRequest).toEqual({ groupId: group._id, name: "Crestfield", slug: "crestfield-lekki", branchLabel: "Lekki", confirmation: "crestfield-lekki", adminName: "Toni Adeyemi", adminEmail: "toni@example.test", temporaryPassword: "temporary-password-7", startingAuthority: "primary_admin", displayTitle: "Campus Head", idempotencyKey: expect.stringMatching(uuid) });
    click("Back");
    change("Email", "new-toni@example.test");
    confirmBranch();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.createWithAdmin).toHaveBeenLastCalledWith({ ...firstRequest, adminEmail: "new-toni@example.test", idempotencyKey: expect.stringMatching(uuid) });
    expect(mocks.createWithAdmin.mock.calls[1][0].idempotencyKey).not.toBe(firstRequest.idempotencyKey);
    expect(mocks.createBranch).not.toHaveBeenCalled();
    click("Add branch");
    click(/^Create new branch/);
    fireEvent.click(screen.getByRole("radio", { name: /^Group proprietor \+ new branch admin/ }));
    expect(screen.getByLabelText("Temporary password")).toHaveValue("");
  });

  it("links only a selected active standalone school after exact slug confirmation", async () => {
    render(<GroupsPage />);
    openGroup();
    click("Add branch");
    click(/^Link existing school/);
    expect(screen.queryByRole("option", { name: /Ikeja Campus|Suspended School/ })).not.toBeInTheDocument();
    change("School to link", standalone.schoolId);
    click("Review link");
    expect(screen.getByText(/Linking doesn’t grant/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Link school" })).toBeDisabled();
    change(/Type .* to confirm/, standalone.slug);
    click("Link school");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.link).toHaveBeenCalledWith({ groupId: group._id, schoolId: standalone.schoolId, confirmation: standalone.slug });
    expect(mocks.success).toHaveBeenCalledWith("Existing school linked.");
  });

  it("shows all blockers, disables HQ unlink, and can re-check dependencies", async () => {
    const blockers = ["Unlink all other branches before unlinking the headquarters branch.", "Resolve pending student transfers before unlinking.", "Revoke cross-branch asset share grants before unlinking."];
    mocks.preview.mockResolvedValue({ ...review, isHeadquarters: true, canUnlink: false, blockers });
    render(<GroupsPage />);
    startUnlink("Ikeja Campus", "Unlink HQ");
    const dialog = within(screen.getByRole("dialog", { name: "Unlink headquarters" }));
    expect(dialog.getByRole("status")).toHaveTextContent("Checking branch dependencies");
    expect(await dialog.findByText("Headquarters can’t be unlinked yet")).toBeVisible();
    for (const blocker of blockers) expect(dialog.getByText(blocker)).toBeVisible();
    expect(dialog.getByText("Other campuses")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Unlink headquarters" })).toBeDisabled();
    expect(dialog.queryByLabelText("Reason for unlinking")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Re-check" }));
    await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2));
    expect(mocks.unlink).not.toHaveBeenCalled();
  });

  it("shows unlink impact and submits the latest reviewed token, exact confirmation, and valid reason", async () => {
    mocks.unlink.mockRejectedValueOnce(new Error("Group or branch state changed."));
    render(<GroupsPage />);
    startUnlink("Magodo Campus");
    const dialog = within(screen.getByRole("dialog", { name: "Unlink branch" }));
    expect(await dialog.findByText("Impact summary")).toBeVisible();
    expect(dialog.getByText(/Students, grades, billing/)).toBeVisible();
    expect(dialog.getByText("Remaining branches")).toBeVisible();
    expect(dialog.getByText("Staff at multiple branches")).toBeVisible();
    expect(dialog.getByText(/stops inheriting group defaults/)).toBeVisible();
    expect(endpoint(mocks.preview.mock.calls[0][0])).toBe("previewUnlinkBranchFromGroup");
    expect(mocks.preview.mock.calls[0][1]).toEqual({ groupId: group._id, schoolId: branch.schoolId });
    const submit = dialog.getByRole("button", { name: "Unlink branch" });
    change(/Type .* to confirm/, branch.slug);
    change("Reason for unlinking", "short");
    expect(submit).toBeDisabled();
    change("Reason for unlinking", "Campus will operate independently.");
    fireEvent.click(submit);
    expect(await dialog.findByRole("alert")).toBeVisible();
    const [firstRequest] = mocks.unlink.mock.calls[0];
    expect(firstRequest).toEqual({ groupId: group._id, schoolId: branch.schoolId, confirmation: branch.slug, reason: "Campus will operate independently.", review: review.review, idempotencyKey: expect.stringMatching(uuid) });
    mocks.preview.mockResolvedValue({ ...review, review: "b".repeat(64) });
    fireEvent.click(dialog.getByRole("button", { name: "Re-check" }));
    await dialog.findByText("Impact summary");
    expect(submit).toBeDisabled();
    change(/Type .* to confirm/, branch.slug);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.unlink).toHaveBeenLastCalledWith({ ...firstRequest, review: "b".repeat(64), idempotencyKey: expect.stringMatching(uuid) });
    expect(mocks.unlink.mock.calls[1][0].idempotencyKey).not.toBe(firstRequest.idempotencyKey);
    expect(screen.getByRole("heading", { name: group.name })).toBeVisible();
    expect(mocks.success).toHaveBeenCalledWith("Branch unlinked. The school is now standalone.");
  });

  it("retries a last-HQ unlink with the same review and key, then returns to the directory after archive", async () => {
    mocks.overview.mockReturnValue({ ...overview, branches: [hq] });
    mocks.preview.mockResolvedValue({ ...review, schoolSlug: hq.slug, isHeadquarters: true, willArchiveGroup: true, remainingBranchCount: 0 });
    mocks.unlink.mockImplementationOnce(async () => {
      mocks.overview.mockReturnValue(new Error("Group is archived"));
      mocks.directory.mockReturnValue(page([{ ...group, status: "archived" }]));
      throw new Error("Request timed out");
    }).mockResolvedValueOnce({ success: true, archivedGroup: true, auditEventId: "archive-audit" });
    render(<GroupsPage />);
    startUnlink("Ikeja Campus", "Unlink & archive group");
    const dialog = within(screen.getByRole("dialog", { name: "Unlink & archive group" }));
    expect(await dialog.findByText(/group will be archived because this is the last campus/)).toBeVisible();
    change(/Type .* to confirm/, hq.slug);
    change("Reason for unlinking", "The group is closing.");
    const submit = dialog.getByRole("button", { name: "Unlink & archive group" });
    fireEvent.click(submit);
    expect(await dialog.findByRole("alert")).toHaveTextContent("Request timed out");
    fireEvent.click(submit);
    expect(await screen.findByRole("heading", { name: "Group directory" })).toBeVisible();
    expect(mocks.unlink).toHaveBeenCalledTimes(2);
    expect(mocks.unlink.mock.calls[0][0]).toEqual(mocks.unlink.mock.calls[1][0]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeVisible();
    expect(mocks.success).toHaveBeenCalledWith("Headquarters unlinked and group archived.");
  });
});
