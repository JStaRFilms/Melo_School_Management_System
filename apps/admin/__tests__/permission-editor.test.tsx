import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { DepartureGuardProvider } from "@school/shared/drafts";
import PermissionsPage from "../app/admin/permissions/page";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), save: vi.fn(), delegate: vi.fn(), create: vi.fn(), requestedId: "", schoolId: "school",
  capabilities: ["staff.permissions.manage"] as string[],
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.requestedId ? { membershipId: mocks.requestedId } : {}) }));
vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useMutation: (ref: FunctionReference<"mutation">) => ({
    saveMemberPermissions: mocks.save, setDelegationCeiling: mocks.delegate, createRoleTemplateVersion: mocks.create,
  })[getFunctionName(ref).split(":")[1]],
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: allowed === undefined ? undefined : {
  state: "ready", branch: { schoolId: mocks.schoolId, name: "Demo School" },
  effectiveCapabilities: allowed ? mocks.capabilities : mocks.capabilities.filter(c => c !== "staff.permissions.manage"),
  compatibility: { permissionManaged: true },
} }) }));

let allowed: boolean | undefined;
let revision: number;
let editable: boolean;
let legacyBaseline: boolean;
let previewAvailable: boolean;
let gatePersisted: boolean;
let delegationCeiling: string[] | null;
const invoices = "finance.invoices.issue";
const bank = "finance.bank_details.manage";
const manage = "staff.permissions.manage";
const bursar = { code: "bursar", name: "Bursar / Finance Officer", capabilities: [invoices], scope: "global", isSystem: true, _id: "role" };
const proprietor = { code: "proprietor", name: "Proprietor (School Owner)", capabilities: [bank], scope: "global", isSystem: true, _id: "owner" };
const teacher = { code: "classroom_teacher", name: "Classroom Teacher", capabilities: ["academic.planning.use"] };
const gate = { code: "gate_security", name: "Gate Security", capabilities: ["gate.scan"] };
const factoryTemplates = [proprietor, bursar, teacher, gate,
  { code: "principal", name: "Principal / Head of School", capabilities: [] },
  { code: "academic_director", name: "Academic Director", capabilities: [] },
  { code: "exam_officer", name: "Examination Officer", capabilities: [] },
  { code: "registrar", name: "Registrar / Admissions Officer", capabilities: [] },
  { code: "staff_administrator", name: "Staff Administrator", capabilities: [] },
];

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  allowed = true;
  revision = 1;
  editable = true;
  legacyBaseline = false;
  previewAvailable = true;
  gatePersisted = false;
  delegationCeiling = null;
  mocks.requestedId = "";
  mocks.schoolId = "school";
  mocks.capabilities = [manage];
  mocks.query.mockImplementation((ref: FunctionReference<"query">, args) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(ref).split(":")[1]) {
      case "hasViewerCapability": return allowed;
      case "getPermissionWorkspace": return {
        catalog: ["bank.manage", bank, manage, invoices, ...gate.capabilities, ...teacher.capabilities],
        templates: [bursar, proprietor, ...(gatePersisted ? [{ ...gate, scope: "global", isSystem: true, _id: "gate-role" }] : [])],
        canConfigureTemplates: delegationCeiling === null, ceiling: delegationCeiling,
        factoryTemplates, branchVersions: [],
        members: args.schoolId === "school" ? [
          { membershipId: "member", name: "Lara Bello", roleNames: [bursar.name], legacyBaseline },
          { membershipId: "owner", name: "Bisi Adebayo", displayTitle: "Founder", isProprietor: true, isSelf: true },
        ] : [{ membershipId: "other", name: "Annex member" }],
      };
      case "getMemberPermissionConfiguration": return {
        revision, displayTitle: "", roleTemplateIds: legacyBaseline ? [] : ["role"], grants: [], restrictions: [], ceiling: [],
        effective: args.membershipId === "owner" ? [bank, "bank.manage"] : [invoices, manage], editable: editable && args.membershipId !== "owner", legacyBaseline,
      };
      case "previewEffectiveCapabilities": return previewAvailable ? [
        ...(args.candidateRoleTemplateIds.includes("role") && !args.candidateDirectRestrictions.includes(invoices) ? [invoices] : []),
        ...factoryTemplates.filter(role => args.candidateFactoryRoleCodes?.includes(role.code))
          .flatMap(role => role.capabilities.filter(key => !args.candidateDirectRestrictions.includes(key))),
        ...args.candidateDirectGrants,
      ] : undefined;
    }
  });
});

const open = () => render(<PermissionsPage />, { wrapper: DepartureGuardProvider });
const pick = async (name = "Lara Bello") => {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
  await screen.findByRole("heading", { name });
};
const review = () => fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
const reason = () => fireEvent.change(screen.getByLabelText("Reason for this change"), { target: { value: "Reviewed the new accounts duties" } });
const lastPreview = () => mocks.query.mock.calls.filter(([ref]) => getFunctionName(ref).endsWith(":previewEffectiveCapabilities")).at(-1)?.[1];

it("gates the workspace and links on server access and page capabilities", () => {
  allowed = undefined;
  const view = open();
  expect(screen.getByRole("status")).toHaveTextContent("Checking");
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  allowed = false;
  view.rerender(<PermissionsPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("Permission denied");
  expect(screen.queryByRole("tab", { name: "Staff access" })).not.toBeInTheDocument();
  mocks.capabilities = [manage, "staff.list.view", "audit.group.view", "audit.view"];
  view.rerender(<PermissionsPage />);
  for (const name of ["Admin users", "School group", "Audit log"]) expect(screen.getByRole("link", { name })).toBeVisible();
});

it("honours only an exact branch member deep link and clears selection when the branch changes", () => {
  mocks.requestedId = "member";
  const view = open();
  expect(screen.getByRole("heading", { name: "Lara Bello" })).toBeVisible();
  expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "school", membershipId: "member" });
  mocks.schoolId = "annex";
  view.rerender(<PermissionsPage />);
  expect(screen.queryByRole("heading", { name: "Lara Bello" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("isn’t available in this branch");
  expect(screen.getByRole("button", { name: /Annex member/ })).toHaveAttribute("aria-pressed", "false");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("shows protected ownership as a read-only list and deduplicates older aliases", async () => {
  open();
  await pick("Bisi Adebayo");
  expect(screen.getByRole("heading", { name: "School ownership" })).toBeVisible();
  expect(screen.getAllByText("Change bank details")).toHaveLength(1);
  expect(screen.queryByText("bank.manage")).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(lastPreview()).toBe("skip");
});

it("shows the owner's job title without losing the Proprietor label or protection", async () => {
  open();
  await pick("Bisi Adebayo");
  expect(screen.getAllByText(/Founder · Proprietor/).length).toBeGreaterThan(0);
  expect(screen.getByText("School ownership")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Review changes" })).not.toBeInTheDocument();
});

it("toggles and resets mutually exclusive overrides and saves only a reviewed server preview", async () => {
  open(); await pick();
  const issue = screen.getByRole("checkbox", { name: "Issue invoices" });
  expect(issue).toBeChecked();
  expect(screen.getAllByRole("checkbox", { name: "Change bank details" })).toHaveLength(1);
  fireEvent.click(issue);
  expect(lastPreview()).toMatchObject({ candidateDirectGrants: [], candidateDirectRestrictions: [invoices] });
  fireEvent.click(screen.getByRole("button", { name: "Reset issue invoices to role default" }));
  expect(lastPreview().candidateDirectRestrictions).toEqual([]);
  fireEvent.click(issue);
  fireEvent.click(screen.getByRole("checkbox", { name: "Change bank details" }));
  expect(lastPreview()).toMatchObject({ candidateDirectGrants: [bank], candidateDirectRestrictions: [invoices] });
  review();
  const added = screen.getByRole("heading", { name: "Added" }).parentElement!;
  const removed = screen.getByRole("heading", { name: "Removed" }).parentElement!;
  expect(within(added).getByText("Change bank details")).toBeVisible();
  expect(within(removed).getByText("Issue invoices")).toBeVisible();
  expect(screen.getByRole("button", { name: "Save access changes" })).toBeDisabled();
  reason();
  fireEvent.click(screen.getByLabelText(/I reviewed Lara/));
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save access changes" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: 1, grants: [bank], restrictions: [invoices] })));
  expect(await screen.findByText("Access changes saved.")).toBeVisible();
});

it("blocks saving while the server preview is unresolved or access becomes stale", async () => {
  const view = open(); await pick();
  fireEvent.click(screen.getByRole("checkbox", { name: "Issue invoices" }));
  review(); reason(); fireEvent.click(screen.getByLabelText(/I reviewed Lara/));
  expect(screen.getByRole("button", { name: "Save access changes" })).toBeEnabled();
  previewAvailable = false;
  view.rerender(<PermissionsPage />);
  expect(screen.getByRole("button", { name: "Save access changes" })).toBeDisabled();
  revision = 2;
  view.rerender(<PermissionsPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("Access changed while you were editing");
  fireEvent.click(screen.getByRole("button", { name: "Reload access" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("requires separate acknowledgement before replacing older access", async () => {
  legacyBaseline = true;
  open(); await pick(); review(); reason(); fireEvent.click(screen.getByLabelText(/I reviewed Lara/));
  const save = screen.getByRole("button", { name: "Save access changes" });
  expect(save).toBeDisabled();
  expect(screen.getByText(/Saving replaces this account’s older access setup/)).toBeVisible();
  fireEvent.click(screen.getByLabelText(/I understand this replaces/));
  expect(save).toBeEnabled();
});

it("lists each operational starting role once and reviews and saves a built-in selection by code", async () => {
  const view = open(); await pick();
  const list = within(screen.getByRole("group", { name: "Job title and starting roles" }));
  fireEvent.click(list.getByText("See other roles and branch templates"));
  for (const role of factoryTemplates.filter(role => role.code !== "proprietor")) {
    expect(list.getAllByRole("checkbox", { name: new RegExp(role.name) })).toHaveLength(1);
  }
  expect(list.queryByRole("checkbox", { name: /Proprietor/ })).not.toBeInTheDocument();
  fireEvent.click(list.getByRole("checkbox", { name: /Gate Security/ }));
  expect(lastPreview()).toMatchObject({ candidateFactoryRoleCodes: [gate.code], candidateRoleTemplateIds: ["role"] });
  expect(screen.getByRole("checkbox", { name: "Record gate check-ins" })).toBeChecked();
  gatePersisted = true;
  view.rerender(<PermissionsPage />);
  const refreshedList = within(screen.getByRole("group", { name: "Job title and starting roles" }));
  expect(refreshedList.getAllByRole("checkbox", { name: /Gate Security/ })).toHaveLength(1);
  expect(refreshedList.getByRole("checkbox", { name: /Gate Security/ })).toBeChecked();
  review(); reason(); fireEvent.click(screen.getByLabelText(/I reviewed Lara/));
  fireEvent.click(screen.getByRole("button", { name: "Save access changes" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    roleTemplateIds: ["role"], factoryRoleCodes: [gate.code],
  })));
});

it("disables a built-in role outside the manager’s delegation limit", async () => {
  delegationCeiling = [invoices, "gate.scan"];
  open(); await pick();
  fireEvent.click(screen.getByText("See other roles and branch templates"));
  expect(screen.getByRole("checkbox", { name: /Classroom Teacher.*can’t assign/ })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: /Gate Security/ })).toBeEnabled();
});

it("shows the classroom and gate roles once each, with their permissions in the preview drawer", async () => {
  gatePersisted = true;
  open(); fireEvent.click(screen.getByRole("tab", { name: "Role templates" }));
  for (const role of factoryTemplates) {
    expect(await screen.findAllByRole("heading", { name: role.name })).toHaveLength(1);
  }
  for (const [role, expectedLabels] of [
    [teacher, ["Plan lessons"]],
    [gate, ["Record gate check-ins"]],
  ] as const) {
    fireEvent.click(screen.getByRole("button", { name: `Preview permissions for ${role.name}` }));
    const drawer = screen.getByRole("dialog", { name: role.name });
    const items = within(drawer).getAllByRole("listitem").map(item => item.textContent);
    expect(items).toEqual(expect.arrayContaining([...expectedLabels]));
    expect(items).toHaveLength(expectedLabels.length);
    expect(within(drawer).queryByText("Reveal emergency contact at the gate")).not.toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
  }
});

it("keeps role previews in a drawer and only creates a branch copy after confirmation", async () => {
  open(); fireEvent.click(screen.getByRole("tab", { name: "Role templates" }));
  fireEvent.click(await screen.findByRole("button", { name: /Preview permissions for Proprietor/ }));
  const ownership = screen.getByRole("dialog", { name: /Proprietor/ });
  expect(within(ownership).queryByRole("button", { name: "Customize for this branch" })).not.toBeInTheDocument();
  fireEvent.click(within(ownership).getByRole("button", { name: "Close" }));
  const button = screen.getByRole("button", { name: /Preview permissions for Bursar/ });
  fireEvent.click(button);
  expect(within(button.closest("li")!).queryByText("Issue invoices")).not.toBeInTheDocument();
  const drawer = screen.getByRole("dialog", { name: bursar.name });
  expect(within(drawer).getByText("Issue invoices")).toBeVisible();
  fireEvent.click(within(drawer).getByRole("button", { name: "Customize for this branch" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create branch template" })).toBeDisabled();
  reason(); fireEvent.click(screen.getByLabelText(/I reviewed the permissions/));
  fireEvent.click(screen.getByRole("button", { name: "Create branch template" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school", capabilities: [invoices] })));
  expect(mocks.save).not.toHaveBeenCalled();
});

it("reviews delegation separately and excludes permission-manager authority", async () => {
  open(); await pick();
  fireEvent.click(screen.getByRole("button", { name: "Can assign to others" }));
  const drawer = await screen.findByRole("dialog", { name: "Can assign to others" });
  expect(within(drawer).queryByRole("checkbox", { name: "Manage staff permissions" })).not.toBeInTheDocument();
  fireEvent.click(within(drawer).getByRole("checkbox", { name: "Issue invoices" }));
  reason(); fireEvent.click(within(drawer).getByLabelText(/I reviewed what Lara/));
  fireEvent.click(within(drawer).getByRole("button", { name: "Save delegation limit" }));
  await waitFor(() => expect(mocks.delegate).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: 1, allowedCapabilities: [invoices] })));
  expect(mocks.save).not.toHaveBeenCalled();
});

it("puts the dirty-form prompt inside the phone picker and keeps the original staff on cancel", async () => {
  open(); await pick();
  fireEvent.click(screen.getByRole("checkbox", { name: "Issue invoices" }));
  fireEvent.click(screen.getByRole("button", { name: /Choose staff/ }));
  const picker = screen.getByRole("dialog", { name: "Choose staff" });
  const target = within(picker).getByRole("button", { name: /Bisi Adebayo/ });
  target.focus(); fireEvent.click(target);
  const guard = await within(picker).findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(within(guard).getByRole("button", { name: "Stay here" }));
  expect(screen.getByRole("heading", { name: "Lara Bello" })).toBeVisible();
  expect(picker).toBeVisible();
});
