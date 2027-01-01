import { createElement, type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { ImmutableDetail } from "@school/convex/functions/admissions/refs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CAMPAIGN, nextCampaignDefinitionKey, parseDefinitions, slugifyCampaignValue, validateCampaign, validateRetention } from "../app/admin/admissions/admissions-model";
import { getAccessibleWorkspaceSections, getBranchScopedWorkspaceAccess, getWorkspaceCapabilityDenial, getWorkspaceModuleDenial, isWorkspaceBranchScopedRoute, WorkspaceNavbar, type WorkspaceAccessSummary } from "@school/shared";

const mocks = vi.hoisted(() => ({ queryResult: undefined as unknown, eligibility: undefined as unknown, mutate: vi.fn(), params: "", replace: vi.fn(), query: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }), usePathname: () => "/admin/admissions", useSearchParams: () => new URLSearchParams(mocks.params) }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => mocks.query(getFunctionName(ref), args),
  useMutation: () => mocks.mutate,
}));
const allCapabilities = ["enrollment.intakes.manage", "enrollment.applications.list", "enrollment.applications.view_basic", "enrollment.documents.review", "enrollment.decisions.record", "finance.fee_plans.manage"];
let capabilities = allCapabilities;
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: access(capabilities) }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminFeatures: () => ({ admissions: true, admissionsCapacity: true }) }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn(), error: vi.fn() } }));

const valid = { ...EMPTY_CAMPAIGN, programmeSlug: "primary", programmeName: "Primary", intakeSlug: "intake", intakeName: "Intake", cycleLabel: "Cycle", opensAt: "2026-01-01T09:00", closesAt: "2026-02-01T09:00", declarationTitle: "Declaration", declarationBody: "Confirm details", declarationPurpose: "Attestation", productSlug: "slot", productName: "Application slot", amount: "5000", currency: "NGN", refundPolicyKey: "policy", feeDisclosure: "Published fee disclosure" };
import { AdmissionsDashboard } from "../app/admin/admissions/AdmissionsDashboard";
import { RetentionSettings } from "../app/admin/admissions/retention/RetentionSettings";
import { admissionsAdminErrorMessage, ApplicationDetail, DocumentRow } from "../app/admin/admissions/[publicId]/ApplicationDetail";

function access(capabilities: string[]): WorkspaceAccessSummary { return { state: "ready", branch: { schoolId: "school", name: "School", slug: "school", status: "active" }, membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: false }, displayTitle: null, effectiveCapabilities: capabilities, compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "user", legacyRole: "admin", legacyIsSchoolAdmin: true, adminParity: "review_required", legacyDefaultSchoolId: "school" }, teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null } }; }

describe("admin admissions campaign and retention UI contracts", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
    capabilities = allCapabilities;
    mocks.params = "view=campaigns";
    mocks.queryResult = [];
    mocks.eligibility = undefined;
    mocks.replace.mockReset();
    mocks.query.mockReset().mockImplementation((_name: string, args: unknown) => {
      if (args === "skip") return undefined;
      if (args && typeof args === "object" && "documentKey" in args) return mocks.eligibility;
      return mocks.queryResult;
    });
    mocks.mutate.mockReset().mockResolvedValue({ programmeId: "programme", intakeId: "intake", formVersionId: "form", declarationVersionId: "declaration", productId: "product", priceId: "price", draftRevision: "campaign-draft-v1:form:1", version: 2, changed: true });
  });

  it("keeps queue navigation, reference search and status paging within the current school", () => {
    mocks.params = "";
    const queueQuery = "functions/admissions/staff:listQueuePage";
    mocks.query.mockImplementation((name: string, args: unknown) => name === queueQuery && args !== "skip" ? {
      page: [
        { applicationId: "a", publicId: "AP-A", state: "submitted", currentRevision: 1, updatedAt: 1 },
        { applicationId: "b", publicId: "AP-B", state: "submitted", currentRevision: 2, updatedAt: 2 },
      ], isDone: false, continueCursor: "next",
    } : undefined);
    const view = render(createElement(AdmissionsDashboard));
    expect(screen.getByRole("link", { name: "Application queue", current: "page" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Campaigns and forms" })).toHaveAttribute("href", "/admin/admissions?view=campaigns");
    expect(screen.queryByRole("button", { name: "New campaign" })).not.toBeInTheDocument();
    const queue = screen.getByRole("region", { name: "Application queue" });
    expect(within(queue).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.change(within(queue).getByRole("searchbox", { name: "Find applications" }), { target: { value: "ap-a" } });
    expect(within(queue).getByRole("link", { name: "Open application AP-A" })).toHaveAttribute("href", "/admin/admissions/AP-A");
    expect(within(queue).queryByRole("link", { name: "Open application AP-B" })).not.toBeInTheDocument();
    fireEvent.click(within(queue).getByRole("button", { name: "Next page" }));
    expect(mocks.query).toHaveBeenCalledWith(queueQuery, { schoolId: "school", state: "submitted", paginationOpts: { numItems: 20, cursor: "next" } });
    fireEvent.change(within(queue).getByLabelText("Application status"), { target: { value: "waitlisted" } });
    expect(mocks.query).toHaveBeenCalledWith(queueQuery, { schoolId: "school", state: "waitlisted", paginationOpts: { numItems: 20, cursor: null } });
    mocks.params = "view=campaigns";
    capabilities = ["enrollment.applications.list"];
    view.rerender(createElement(AdmissionsDashboard));
    expect(screen.getByRole("region", { name: "Application queue" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Campaigns and forms" })).not.toBeInTheDocument();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("shows submitted facts first without opening sensitive answers or taking a decision", () => {
    const detail: ImmutableDetail = {
      context: { applicationId: "app" as ImmutableDetail["context"]["applicationId"], publicId: "AP-A", state: "waitlisted", intakeId: "intake" as ImmutableDetail["context"]["intakeId"], currentRevision: 2, snapshotId: "snapshot" as ImmutableDetail["context"]["snapshotId"], submittedAt: 1, signerName: "Sam Ade", signerRelationship: "Parent", declarationAcceptedAt: 1 },
      profile: { firstName: "Ada", middleName: null, lastName: "Ade", dateOfBirth: 1, gender: null, preferredName: null, nationality: null, countryOfBirth: null, address: null, previousSchool: "Sample School", lastClass: "P1", emergencyContactName: "Ada Test", emergencyContactPhone: "08011111111" },
      primaryContact: { fullName: "Sam Ade", relationship: "Parent", email: null, phone: null, address: null },
      requestedEntryLabel: "Primary 2", answers: [], documents: [],
    };
    mocks.query.mockImplementation((name: string, args: unknown) => {
      if (args === "skip") return undefined;
      if (name.endsWith(":resolveApplicationByPublicId")) return { applicationId: "app", state: "waitlisted" };
      if (name.endsWith(":getApplicationDetail")) return detail;
      if (name.endsWith(":getApplicationWorkflow")) return { fieldKeys: [], requirements: [] };
      if (name.endsWith(":getLatestReviewState")) return { decision: null, evaluations: [], readiness: { ready: false, acceptanceReady: false, blockers: [] } };
      return undefined;
    });
    const returnTo = "/admin/admissions/capacity?school=school&session=session&class=primary2&status=waiting&entry=entry";
    render(createElement(ApplicationDetail, { publicId: "AP-A", returnTo }));
    expect(screen.getByRole("heading", { level: 1, name: "Ada Ade" })).toBeVisible();
    const submitted = screen.getByRole("region", { name: "Submitted application" });
    expect(submitted).toHaveTextContent("AP-A · Primary 2");
    expect(submitted).toHaveTextContent("Sample School");
    expect(submitted).toHaveTextContent("08011111111");
    expect(within(submitted).getByText("Waitlisted")).toBeVisible();
    expect(submitted.compareDocumentPosition(screen.getByRole("region", { name: "Decision workflow" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole("link", { name: "Back to waitlist" })).toHaveAttribute("href", returnTo);
    expect(screen.queryByRole("button", { name: "Reveal sensitive details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review and record decision" })).not.toBeInTheDocument();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("requests an ordinary answer after reveal without requiring fresh authentication", async () => {
    capabilities = [...allCapabilities, "enrollment.applications.view_sensitive"];
    const workflow = { fieldKeys: ["profile", "language"], questions: [{ fieldKey: "language", label: "Home language" }], requirements: [] };
    mocks.mutate.mockResolvedValueOnce({ context: { snapshotId: "snapshot" }, answers: [], documents: [], workflow, revealAuditId: "audit" });
    mocks.query.mockImplementation((name: string, args: unknown) => {
      if (args === "skip") return undefined;
      if (name.endsWith(":resolveApplicationByPublicId")) return { applicationId: "app" };
      if (name.endsWith(":getApplicationDetail")) return {
        context: { state: "submitted", snapshotId: "snapshot", submittedAt: 1, declarationAcceptedAt: 1 },
        profile: { firstName: "Ada", lastName: "Ade", dateOfBirth: 1 },
        primaryContact: { fullName: "Parent", relationship: "Parent" }, answers: [], documents: [],
      };
      if (name.endsWith(":getApplicationWorkflow")) return workflow;
      if (name.endsWith(":getLatestReviewState")) return { decision: null, evaluations: [], readiness: { ready: false, acceptanceReady: false, blockers: [] } };
    });
    render(createElement(ApplicationDetail, { publicId: "AP-A" }));
    fireEvent.click(screen.getByRole("button", { name: "Reveal sensitive details" }));
    await screen.findByText("Sensitive details revealed");
    fireEvent.click(screen.getByRole("button", { name: "Request corrections" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByLabelText("Home language"));
    fireEvent.change(dialog.getByLabelText("Review reason"), { target: { value: "Missing detail" } });
    fireEvent.change(dialog.getByLabelText("Message to guardian"), { target: { value: "Please confirm the language." } });
    fireEvent.click(dialog.getByRole("button", { name: "Request corrections" }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ fieldKeys: ["language"], requirementIds: [] })));
    expect(mocks.mutate.mock.lastCall?.[0]).not.toHaveProperty("revealAuditId");
  });
  it("creates a usable campaign from guided defaults and keeps the editor open", async () => { render(createElement(AdmissionsDashboard)); fireEvent.click(screen.getByRole("button", { name: "New campaign" })); fireEvent.change(screen.getByLabelText("Programme name"), { target: { value: "Primary School" } }); fireEvent.change(screen.getByLabelText("Intake name"), { target: { value: "2027 Main Intake" } }); fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5000" } }); expect(screen.getByText("primary-school")).toBeInTheDocument(); expect(screen.getByText("2027-main-intake")).toBeInTheDocument(); fireEvent.click(screen.getByRole("button", { name: "Save draft" })); await waitFor(() => expect(mocks.mutate).toHaveBeenCalled()); expect(screen.getByRole("heading", { name: "Set up an admissions campaign" })).toBeInTheDocument(); expect(screen.getByRole("status")).toHaveTextContent(/remains open/); });
  it("reorders questions without losing their content", () => { render(createElement(AdmissionsDashboard)); fireEvent.click(screen.getByRole("button", { name: "New campaign" })); fireEvent.click(screen.getByRole("button", { name: "Add question" })); fireEvent.click(screen.getByRole("button", { name: "Add question" })); const inputs = screen.getAllByLabelText("Question"); fireEvent.change(inputs[0], { target: { value: "First" } }); fireEvent.change(inputs[1], { target: { value: "Second" } }); fireEvent.click(screen.getAllByRole("button", { name: "Move question down" })[0]); expect(screen.getAllByLabelText("Question").map((element) => (element as HTMLInputElement).value)).toEqual(["Second", "First"]); });
  it("edits choice options as separate rows that keep spaces", () => { render(createElement(AdmissionsDashboard)); fireEvent.click(screen.getByRole("button", { name: "New campaign" })); fireEvent.click(screen.getByRole("button", { name: "Add question" })); fireEvent.change(screen.getByLabelText("Answer type"), { target: { value: "select" } }); fireEvent.change(screen.getByLabelText("Option 1"), { target: { value: "Yes please" } }); expect(screen.getByLabelText("Option 1")).toHaveValue("Yes please"); fireEvent.click(screen.getByRole("button", { name: "Add option" })); expect(screen.getByLabelText("Option 3")).toBeInTheDocument(); });
  it("duplicates a question with a fresh key and focuses the copy", () => { render(createElement(AdmissionsDashboard)); fireEvent.click(screen.getByRole("button", { name: "New campaign" })); fireEvent.click(screen.getByRole("button", { name: "Add question" })); fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Original" } }); fireEvent.click(screen.getByRole("button", { name: "Duplicate question" })); const inputs = screen.getAllByLabelText("Question"); expect(inputs.map((element) => (element as HTMLInputElement).value)).toEqual(["Original", "Original"]); const keys = [...document.querySelectorAll("[data-card-key]")].map((element) => element.getAttribute("data-card-key")); expect(new Set(keys).size).toBe(2); });
  it("opens the editor from a shared draft link", () => { mocks.params = "edit=new"; render(createElement(AdmissionsDashboard)); expect(screen.getByRole("heading", { name: "Set up an admissions campaign" })).toBeInTheDocument(); });
  it("writes the draft id to the URL when the editor opens and clears it on cancel", () => { render(createElement(AdmissionsDashboard)); fireEvent.click(screen.getByRole("button", { name: "New campaign" })); expect(mocks.replace).toHaveBeenCalledWith("/admin/admissions?edit=new", { scroll: false }); fireEvent.click(screen.getByRole("button", { name: "Cancel" })); expect(mocks.replace).toHaveBeenCalledWith("/admin/admissions?view=campaigns", { scroll: false }); });
  it("reloads all server values after a stale campaign conflict", async () => { const campaign = { programmeId: "programme", intakeId: "intake", formVersionId: "form", declarationVersionId: "declaration", productId: "product", priceId: "price", lifecycle: "draft", draftRevision: "campaign-draft-v1:form:1", applicationLink: { version: "1", schoolSlug: "school", intakeSlug: "2027", href: "https://apply.example.test/s/school/i/2027", availability: "unavailable", opensAt: Date.parse(valid.opensAt), closesAt: Date.parse(valid.closesAt) }, programmeSlug: valid.programmeSlug, programmeName: valid.programmeName, programmeDescription: null, intakeSlug: valid.intakeSlug, intakeName: valid.intakeName, cycleLabel: valid.cycleLabel, opensAt: Date.parse(valid.opensAt), closesAt: Date.parse(valid.closesAt), startsAt: null, schemaVersion: "1", formVersion: 1, declarationTitle: valid.declarationTitle, declarationBody: valid.declarationBody, declarationPurpose: valid.declarationPurpose, productSlug: valid.productSlug, productName: valid.productName, amountMinor: 500000, currency: valid.currency, refundPolicyKey: valid.refundPolicyKey, feeDisclosure: valid.feeDisclosure, effectiveFrom: Date.now(), effectiveTo: null, fields: [], requirements: [] }; mocks.queryResult = [campaign]; mocks.mutate.mockRejectedValueOnce(new Error("CAMPAIGN_DRAFT_CONFLICT")); const view = render(createElement(AdmissionsDashboard)); fireEvent.click(screen.getByRole("button", { name: "Edit" })); fireEvent.change(screen.getByLabelText("Programme name"), { target: { value: "Local edit" } }); fireEvent.click(screen.getByRole("button", { name: "Save draft" })); await screen.findByRole("button", { name: "Reload latest version" }); expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ effectiveFrom: campaign.effectiveFrom })); mocks.queryResult = [{ ...campaign, programmeName: "Server edit", draftRevision: "campaign-draft-v1:form:2" }]; view.rerender(createElement(AdmissionsDashboard)); fireEvent.click(screen.getByRole("button", { name: "Reload latest version" })); expect(screen.getByLabelText("Programme name")).toHaveValue("Server edit"); });
  it("shows accessible copy and open controls for a published canonical Apply link", async () => { const clipboard = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } }); mocks.queryResult = [{ programmeId: "programme", intakeId: "intake", formVersionId: "form", declarationVersionId: "declaration", productId: "product", priceId: "price", lifecycle: "published", draftRevision: "published", applicationLink: { version: "1", schoolSlug: "school", intakeSlug: "2027", href: "https://apply.example.test/s/school/i/2027", availability: "open", opensAt: 1, closesAt: 2 }, programmeSlug: "primary", programmeName: "Primary", programmeDescription: null, intakeSlug: "2027", intakeName: "2027", cycleLabel: "2027", opensAt: 1, closesAt: 2, startsAt: null, schemaVersion: "1", formVersion: 1, declarationTitle: "Declaration", declarationBody: "Body", declarationPurpose: "Purpose", productSlug: "slot", productName: "Slot", amountMinor: 5000, currency: "NGN", refundPolicyKey: "policy", feeDisclosure: "fee", effectiveFrom: 1, effectiveTo: null, fields: [], requirements: [] }]; render(createElement(AdmissionsDashboard)); expect(screen.getByRole("link", { name: "Campaigns and forms", current: "page" })).toBeVisible(); expect(screen.queryByRole("region", { name: "Application queue" })).not.toBeInTheDocument(); const list = within(screen.getByRole("region", { name: "Campaigns and forms" })); expect(list.getByText("Published")).toBeVisible(); expect(list.getByText("Applications open")).toBeVisible(); fireEvent.click(list.getByRole("button", { name: "Copy Apply link" })); await waitFor(() => expect(clipboard).toHaveBeenCalledWith("https://apply.example.test/s/school/i/2027")); expect(screen.getByRole("link", { name: "Open Apply link" })).toHaveAttribute("href", "https://apply.example.test/s/school/i/2027"); });
  it("renders separate retention labels and confirms permanent deletion", async () => { mocks.queryResult = { mode: "never", archiveAfterDays: null, version: 1, effectiveFrom: 1 }; mocks.eligibility = { state: "archived", canArchive: false, canDelete: true, archiveBlocker: "DOCUMENT_ALREADY_ARCHIVED", deleteBlocker: null }; render(createElement(RetentionSettings)); expect(screen.getByLabelText("Never automatically archive")).toBeChecked(); expect(screen.getByLabelText("Archive delay in days")).toHaveAttribute("min", "30"); fireEvent.change(screen.getByLabelText("Document key"), { target: { value: "document-1" } }); fireEvent.click(screen.getByRole("button", { name: "Check eligibility" })); fireEvent.click(await screen.findByRole("button", { name: "Permanently delete document" })); expect(screen.getByRole("dialog")).toHaveTextContent("Permanently delete this document?"); });
  it("validates paid campaign drafts, dates, JSON definitions, and replacement-ready definitions", () => { expect(validateCampaign(valid)).toEqual([]); expect(parseDefinitions(valid)).toEqual({ fields: [], requirements: [] }); expect(nextCampaignDefinitionKey("question", ["question-2", "question-1"])).toBe("question-3"); expect(nextCampaignDefinitionKey("document", ["document-2"])).toBe("document-1"); expect(slugifyCampaignValue(" 2027 Main Intake ")).toBe("2027-main-intake"); expect(validateCampaign({ ...valid, amount: "0", closesAt: valid.opensAt }).join(" ")).toMatch(/after opening|greater than zero/); expect(() => parseDefinitions({ ...valid, fieldsJson: "{}" })).toThrow(/JSON arrays/); });
  it("enforces never or integer archive minimum", () => { expect(validateRetention("never", "")).toBeNull(); expect(validateRetention("archive", "29")).toMatch(/at least 30/); expect(validateRetention("archive", "30.5")).toMatch(/integer/); expect(validateRetention("archive", "30")).toBeNull(); });
  it("renders document metadata without hashes or internal keys and opens only the Melo proxy URL", async () => {
    const proxyUrl = `/api/admissions/documents/${"c".repeat(64)}`;
    const assign = vi.fn();
    const close = vi.fn();
    const openedWindow = { location: { assign }, close, opener: window } as unknown as Window;
    const open = vi.spyOn(window, "open").mockImplementation(() => openedWindow);
    mocks.mutate.mockResolvedValue({ status: "available", url: proxyUrl, expiresAt: Date.now() + 60_000 });
    const view = render(createElement(DocumentRow, { schoolId: "school" as never, document: { documentKey: "internal-document-key", requirementId: null, category: "medical", fileName: "medical.pdf", mimeType: "application/pdf", byteSize: 42, version: 1, submittedState: "uploaded", currentState: "uploaded", sensitivity: "highly_sensitive" }, canReview: true, onFeedback: vi.fn() }));
    expect(view.container.textContent).not.toMatch(/internal-document-key|sha-256|private-hash|convex\.cloud|api\/storage/i);
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    await waitFor(() => expect(assign).toHaveBeenCalledWith(proxyUrl));
    expect(close).not.toHaveBeenCalled();
    expect(admissionsAdminErrorMessage(new Error("[CONVEX M(...)] ConvexError: internal-document-key Called by client"))).toBe("The operation could not be completed safely. Review the current workflow state and try again.");
  });
});

describe("admissions navigation and route capability gates", () => {
  it("renders Admissions in the shared Admin navigation when enabled", () => { const navbarProps: ComponentProps<typeof WorkspaceNavbar> = { workspace: "admin", currentPath: "/admin/dashboard", workspaceAccess: access(["enrollment.applications.list"]), schoolBranding: { name: "School", features: { admissions: true } }, renderLink: (props) => createElement("a", { key: props.href, href: props.href }, props.children), children: createElement("p", null, "Workspace") }; render(createElement(WorkspaceNavbar, navbarProps)); expect(screen.getByRole("link", { name: "Admissions" })).toHaveAttribute("href", "/admin/admissions"); });
  it("makes admissions discoverable only with route capability and active module", () => { const allowed = access(["enrollment.applications.list"]); expect(getAccessibleWorkspaceSections("admin", { access: allowed, features: { admissions: true } }).some((item) => item.href === "/admin/admissions")).toBe(true); expect(getWorkspaceCapabilityDenial("admin", "/admin/admissions", access([]))?.state).toBe("forbidden"); expect(getWorkspaceModuleDenial("admin", "/admin/admissions", { admissions: false })?.state).toBe("module_disabled"); expect(getWorkspaceModuleDenial("admin", "/admin/admissions", {})?.state).toBe("module_disabled"); });
  it("gates queue, detail, and retention routes through the shared matrix", () => { expect(isWorkspaceBranchScopedRoute("admin", "/admin/admissions/example")).toBe(true); expect(getBranchScopedWorkspaceAccess("admin", "/admin/admissions/example", access(["enrollment.applications.view_basic"])).state).toBe("allowed"); expect(getBranchScopedWorkspaceAccess("admin", "/admin/admissions/retention", access(["enrollment.applications.view_basic"])).state).toBe("forbidden"); expect(getBranchScopedWorkspaceAccess("admin", "/admin/admissions/retention", access(["enrollment.intakes.manage"])).state).toBe("forbidden"); expect(getBranchScopedWorkspaceAccess("admin", "/admin/admissions/retention", access(["enrollment.intakes.manage", "enrollment.decisions.record"])).state).toBe("allowed"); });
});
