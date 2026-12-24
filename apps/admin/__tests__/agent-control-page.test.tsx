import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceAccessSummary } from "@school/shared";
import type { Id } from "@school/convex/_generated/dataModel";
import AgentControlPage from "../app/operations/agent-control/page";
import type { ChangeSet, Overview, Token } from "../app/operations/agent-control/shared";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), page: vi.fn(), previewIssue: vi.fn(), approve: vi.fn(), reject: vi.fn(), undo: vi.fn(), issue: vi.fn(), revoke: vi.fn(), loadMore: vi.fn(),
}));
const nameOf = (fn: FunctionReference<"query" | "mutation" | "action">) => getFunctionName(fn).split(":")[1];
vi.mock("convex/react", () => ({
  useQuery: (fn: FunctionReference<"query">, args: unknown) => mocks.query(nameOf(fn), args),
  usePaginatedQuery: (fn: FunctionReference<"query">, args: unknown) => mocks.page(nameOf(fn), args),
  useConvex: () => ({ query: mocks.previewIssue }),
  useAction: () => mocks.issue,
  useMutation: (fn: FunctionReference<"mutation">) => {
    switch (nameOf(fn)) {
      case "approveChangeSet": return mocks.approve;
      case "rejectChangeSet": return mocks.reject;
      case "undoChangeSet": return mocks.undo;
      case "revokeMcpCredential": return mocks.revoke;
      default: throw new Error("Unexpected mutation in Agent Control");
    }
  },
}));
const access: WorkspaceAccessSummary = {
  state: "ready", authSessionId: "signed-in", branch: { schoolId: "school-one", name: "Maple Campus", slug: "maple", status: "active" },
  membership: { membershipId: "member-one", personId: "person-one", displayTitle: null, isProprietor: false }, displayTitle: null,
  effectiveCapabilities: ["academic.classes.manage"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: null, legacyRole: null, legacyIsSchoolAdmin: false,
    adminParity: "not_applicable", legacyDefaultSchoolId: null }, teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: access }) }));

const now = Date.UTC(2026, 11, 23);
const target = { schoolId: access.branch.schoolId };
const pending: ChangeSet = {
  changeSetId: "academic-change" as Id<"agentChangeSets">, code: "CS-0142", title: "Deactivate Computer Studies for JSS 2",
  credentialLabel: "Academic setup", domain: "academics", status: "pending_approval", appliedAutomatically: false,
  alwaysRequiresApproval: false, reversible: true, requiresFinanceHandoff: false, impactSummary: { operationCount: 1, affectedOperationCount: 1, skippedOperationCount: 0,
    scoreImpactWarnings: [{ operationIndex: 0, affectedStudentCount: 18, complete: true }] },
  createdAt: now, appliedAt: null, decision: null, undo: null, hasRollbackSnapshot: false,
};
const finance: ChangeSet = { ...pending, changeSetId: "finance-change" as Id<"agentChangeSets">, code: "CS-0141", title: "Invoice reduction request",
  domain: "finance", alwaysRequiresApproval: true, requiresFinanceHandoff: true, impactSummary: { ...pending.impactSummary, scoreImpactWarnings: [] } };
const applied: ChangeSet = { ...pending, changeSetId: "applied-change" as Id<"agentChangeSets">, code: "CS-0140", title: "Assign JSS 2 subjects",
  status: "applied", appliedAutomatically: true, appliedAt: now, hasRollbackSnapshot: true, impactSummary: finance.impactSummary };
const token: Token = {
  credentialId: "active-token" as Id<"agentMcpCredentials">, branchId: undefined, label: "Staff setup", tokenPrefix: "melo_mcp_test",
  executionMode: "approval_required", scopes: ["read", "people"], issuedAt: now, expiresAt: Date.UTC(2100, 0), lastUsedAt: null, revokedAt: null,
};
const secret = "synthetic-token-for-copy-test";
let overview: Overview;
let stale: boolean;
let undoBlockedReason: string | null;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://synthetic.convex.cloud");
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  overview = { isProprietor: false, enabled: true, canIssueCredentials: true, canViewActivity: true };
  stale = false;
  undoBlockedReason = null;
  mocks.query.mockImplementation((name: string, args: "skip" | { changeSetId?: string }) => {
    if (args === "skip") return undefined;
    switch (name) {
      case "getAgentControlOverview": return overview;
      case "getChangeSetDetail": return { ...(args.changeSetId === finance.changeSetId ? finance : pending), previewedAt: now, stale,
        staleReasons: [], canApprove: !stale, canReject: true, linkedApprovalRequestId: null, perOperation: [],
        operations: args.changeSetId === finance.changeSetId ? [{ kind: "propose_invoice_reduction" }]
          : [{ kind: "deactivate_class_subject", classId: "class", subjectId: "subject", scoreHandling: "keep_scores" }] };
      case "previewApproveChangeSet": return { canApprove: !stale, stale, staleReasons: stale ? ["Ask the agent to preview and submit again."] : [] };
      case "previewRejectChangeSet": return { canReject: true };
      case "previewUndoChangeSet": return { canUndo: undoBlockedReason === null, undoBlockedReason };
      case "previewRevokeMcpCredential": return { label: token.label, revoked: false };
      default: throw new Error(`Unexpected query: ${name}`);
    }
  });
  mocks.page.mockImplementation((name: string, args: { status?: string }) => {
    const results = name === "listMcpCredentials" ? [token, { ...token, credentialId: "revoked-token", label: "Old token", revokedAt: now }]
      : name === "listAgentAuditEvents" ? [
          { _id: "denial", timestamp: now, action: "agent_mcp.change_set.approve", safeSummary: "Blocked a change set action.", outcome: "denied" },
          { _id: "issuance", timestamp: now - 60_000, action: "agent_mcp.credential.issue", safeSummary: "Issued an Agent Control credential.", outcome: "success" },
        ]
      : args.status === "pending_approval" ? [pending, finance] : args.status === "applied" ? [applied] : [];
    return { results, status: "CanLoadMore", loadMore: mocks.loadMore };
  });
  mocks.approve.mockResolvedValue({ ok: true, linkedApprovalRequestId: null });
  mocks.reject.mockResolvedValue({ replayed: false });
  mocks.undo.mockResolvedValue({ ok: true });
  mocks.previewIssue.mockImplementation(async (_fn, { label, scopes, ttlHours, executionMode }) => ({ label, scopes, ttlHours, executionMode }));
  mocks.issue.mockResolvedValue({ token: secret, expiresAt: token.expiresAt });
  mocks.revoke.mockResolvedValue({ credentialId: token.credentialId, replayed: false });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const button = (text: string) => screen.getByRole("button", { name: text });
const inDialog = () => within(screen.getByRole("dialog"));
function openTab(name: string) { fireEvent.click(screen.getByRole("tab", { name })); }
function review(title = pending.title) {
  const card = screen.getByRole("heading", { name: title }).closest("article");
  if (!card) throw new Error("Missing change set card");
  fireEvent.click(within(card).getByRole("button", { name: "Review details" }));
}

it("lists the scoped inbox, score and finance warnings, and only offers undo for a snapshot", () => {
  render(<AgentControlPage />);
  expect(screen.getByRole("heading", { name: "Needs review" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Recently applied" })).toBeVisible();
  expect(screen.getByText("18 students already have scores.")).toBeVisible();
  for (const badge of screen.getAllByText("Pending approval")) expect(badge.parentElement).toHaveClass("border-dashed");
  expect(screen.getByText("Always requires human approval", { exact: true })).toBeVisible();
  expect(screen.getByText("Applied automatically")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Undo batch" })).toHaveLength(1);
  fireEvent.click(button("Load more change sets to review"));
  expect(mocks.loadMore).toHaveBeenCalledWith(12);
  fireEvent.change(screen.getByRole("combobox", { name: "Filter change set history" }), { target: { value: "rejected" } });
  expect(mocks.page).toHaveBeenCalledWith("listChangeSets", { ...target, status: "rejected" });
});

it("describes onboarding changes and redacts fee details without promising a Finance handoff", () => {
  const setup: ChangeSet = { ...pending, title: "School setup changes", domain: "operations", alwaysRequiresApproval: true,
    impactSummary: { operationCount: 6, affectedOperationCount: 6, skippedOperationCount: 0, scoreImpactWarnings: [] } };
  mocks.page.mockReturnValue({ results: [setup], status: "Exhausted", loadMore: mocks.loadMore });
  mocks.query.mockImplementation((name: string) => {
    if (name === "getAgentControlOverview") return overview;
    if (name === "previewApproveChangeSet") return { canApprove: true, stale: false, staleReasons: [] };
    if (name === "getChangeSetDetail") return { ...setup, previewedAt: now, stale: false, staleReasons: [], canApprove: true,
      canReject: true, perOperation: [], operations: [
        { kind: "create_subject", name: "Visual Arts", code: "ART" },
        { kind: "create_class", name: "Primary 4", level: "Primary", capacity: 12 },
        { kind: "create_class_subject_offering", classId: "class", subjectId: "subject", className: "Primary 4", subjectName: "Visual Arts" },
        { kind: "create_fee_plan_draft", name: "Autumn fees", currency: "NGN", lineItems: [{ label: "Tuition", amountMinor: 205025 }] },
        { kind: "create_fee_plan_draft" },
        { kind: "create_student_record", classId: "class", name: "Example Pupil", admissionNumber: "M-2", className: "Primary 4",
          householdName: "Example family" },
      ] };
  });
  render(<AgentControlPage />);
  review(setup.title);
  for (const text of ["Create a subject", "Visual Arts (ART)", "Create a class", "Primary 4 · Primary · 12 seats for the reviewed session",
    "Add a subject to a class", "Visual Arts · Primary 4", "Tuition: NGN 2,050.25", "You don’t have permission to view the fee plan details.",
    "Enroll a student", "Example Pupil · M-2 · Primary 4 · Example family"]) expect(inDialog().getByText(text)).toBeVisible();
  expect(inDialog().getAllByText("Draft only")).toHaveLength(2);
  expect(inDialog().getByRole("button", { name: "Approve & apply" })).toBeEnabled();
  expect(inDialog().queryByRole("button", { name: "Send to Finance" })).not.toBeInTheDocument();
});

it("uses a live approval preview and waits for confirmation before announcing an apply", async () => {
  let confirm: (result: { ok: true; linkedApprovalRequestId: null }) => void = () => undefined;
  mocks.approve.mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
  render(<AgentControlPage />);
  review();
  expect(inDialog().getByText("Keep scores")).toBeVisible();
  expect(mocks.query).toHaveBeenCalledWith("previewApproveChangeSet", { ...target, changeSetId: pending.changeSetId, asOf: expect.any(Number) });
  fireEvent.click(button("Approve & apply"));
  expect(mocks.approve).toHaveBeenCalledWith(expect.objectContaining({ ...target, changeSetId: pending.changeSetId, idempotencyKey: expect.any(String) }));
  expect(button("Approve & apply")).toBeDisabled();
  expect(screen.queryByText("Change set applied.")).not.toBeInTheDocument();
  confirm({ ok: true, linkedApprovalRequestId: null });
  expect(await screen.findByText("Change set applied.")).toBeVisible();
});

it("blocks a stale preview but still lets the reviewer reject with a reason", async () => {
  stale = true;
  render(<AgentControlPage />);
  review();
  expect(inDialog().getByRole("alert")).toHaveTextContent("Ask the agent to preview and submit again.");
  expect(button("Approve & apply")).toBeDisabled();
  fireEvent.click(button("Reject"));
  fireEvent.change(inDialog().getByLabelText("Reason (optional)"), { target: { value: "Waiting for a revised plan" } });
  expect(mocks.query).toHaveBeenCalledWith("previewRejectChangeSet", { ...target, changeSetId: pending.changeSetId });
  fireEvent.click(button("Reject change set"));
  expect(await screen.findByText("Change set rejected. No changes were applied.")).toBeVisible();
  expect(mocks.reject).toHaveBeenCalledWith({ ...target, changeSetId: pending.changeSetId, reason: "Waiting for a revised plan", idempotencyKey: expect.any(String) });
});

it("shows redacted finance operations without inventing amounts or implying that approval posts money", async () => {
  mocks.approve.mockResolvedValue({ ok: true, linkedApprovalRequestId: "finance-review" });
  render(<AgentControlPage />);
  review(finance.title);
  expect(inDialog().getByText("You don’t have permission to view the bill details.")).toBeVisible();
  expect(inDialog().getByText("No balance has changed. Approving sends this to Finance relief approvals.")).toBeVisible();
  fireEvent.click(button("Send to Finance"));
  expect(await screen.findByText("Sent to Finance for approval. This action did not change the balance.")).toBeVisible();
});

it.each([null, "A teacher assignment changed after this batch."])("checks undo on open (blocked reason: %s)", async reason => {
  undoBlockedReason = reason;
  render(<AgentControlPage />);
  expect(mocks.query).not.toHaveBeenCalledWith("previewUndoChangeSet", expect.anything());
  fireEvent.click(button("Undo batch"));
  expect(mocks.query).toHaveBeenCalledWith("previewUndoChangeSet", { ...target, changeSetId: applied.changeSetId, asOf: expect.any(Number) });
  if (reason) {
    expect(screen.getByRole("dialog", { name: "Undo blocked" })).toBeVisible();
    expect(inDialog().getByRole("alert")).toHaveTextContent(reason);
    expect(button("Confirm undo")).toBeDisabled();
    expect(mocks.undo).not.toHaveBeenCalled();
  } else {
    fireEvent.click(button("Confirm undo"));
    expect(await screen.findByText("Batch undone.")).toBeVisible();
    expect(mocks.undo).toHaveBeenCalledWith({ ...target, changeSetId: applied.changeSetId, idempotencyKey: expect.any(String) });
  }
});

it("makes automatic changes proprietor-only and keeps human approval selected for operators", () => {
  render(<AgentControlPage />);
  openTab("Agent Tokens"); fireEvent.click(button("Issue token"));
  expect(inDialog().getByRole("radio", { name: /Approval required/ })).toBeChecked();
  expect(inDialog().getByRole("radio", { name: /Auto-apply reversible/ })).toBeDisabled();
  expect(inDialog().getByText("Only the school proprietor can choose this option.")).toBeVisible();
});

it("requires proprietor consent, previews issuance, and clears the copy-once token when setup closes", async () => {
  overview.isProprietor = true;
  render(<AgentControlPage />);
  openTab("Agent Tokens"); fireEvent.click(button("Issue token"));
  fireEvent.change(inDialog().getByLabelText("Token label"), { target: { value: "Academic setup" } });
  fireEvent.click(inDialog().getByRole("checkbox", { name: /Academics/ }));
  fireEvent.click(inDialog().getByRole("radio", { name: /Auto-apply reversible/ }));
  expect(inDialog().getByRole("button", { name: "Issue token" })).toBeDisabled();
  fireEvent.click(inDialog().getByRole("checkbox", { name: /without waiting for my approval/ }));
  fireEvent.click(inDialog().getByRole("button", { name: "Issue token" }));
  const input = { ...target, label: "Academic setup", scopes: ["academics"], ttlHours: 24, executionMode: "auto_apply_reversible" };
  expect(mocks.previewIssue).toHaveBeenCalledWith(expect.anything(), input);
  expect(await screen.findByDisplayValue(secret)).toBeVisible();
  expect(mocks.issue).toHaveBeenCalledWith({ ...input, idempotencyKey: expect.any(String) });
  const endpoint = "https://synthetic.convex.site/api/v2/mcp";
  expect(inDialog().getByText(endpoint, { exact: true })).toBeVisible();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(window, "navigator", "get").mockReturnValue(Object.assign(Object.create(window.navigator), { clipboard: { writeText } }));
  fireEvent.click(inDialog().getByRole("button", { name: "Copy token" }));
  expect(await inDialog().findByText("Token copied.")).toBeVisible();
  fireEvent.click(inDialog().getByRole("button", { name: "Copy endpoint" }));
  expect(await inDialog().findByText("Endpoint copied.")).toBeVisible();
  expect(writeText.mock.calls).toEqual([[secret], [endpoint]]);
  openTab("Stdio fallback");
  expect(inDialog().getByText(/MELO_MCP_TOKEN=<token from your secret store>/)).not.toHaveTextContent(secret);
  fireEvent.click(inDialog().getByRole("button", { name: "Done" }));
  expect(screen.queryByDisplayValue(secret)).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("leaves revocation available with connections off and records it only after confirmation", async () => {
  Object.assign(overview, { enabled: false, canIssueCredentials: false });
  render(<AgentControlPage />);
  openTab("Agent Tokens");
  expect(screen.getByText("Agent connections are off")).toBeVisible();
  expect(button("Issue token")).toBeDisabled();
  expect(screen.getByText("Revoked")).toBeVisible();
  fireEvent.click(button("Revoke"));
  expect(mocks.query).toHaveBeenCalledWith("previewRevokeMcpCredential", { ...target, credentialId: token.credentialId });
  fireEvent.change(inDialog().getByLabelText("Reason (optional)"), { target: { value: "No longer used" } });
  fireEvent.click(inDialog().getByRole("button", { name: "Revoke token" }));
  expect(await screen.findByText("Token revoked.")).toBeVisible();
  expect(mocks.revoke).toHaveBeenCalledWith({ ...target, credentialId: token.credentialId, reason: "No longer used", idempotencyKey: expect.any(String) });
});

it("loads the safe activity feed only for someone with Operations audit access", async () => {
  const { rerender } = render(<AgentControlPage />);
  openTab("Activity");
  expect(screen.getByRole("heading", { name: "Token issued" })).toBeVisible();
  expect(screen.getByText("Issued an Agent Control credential.")).toBeVisible();
  expect(screen.getByText("Succeeded")).toBeVisible();
  const denied = screen.getByRole("heading", { name: "Change set approval" }).closest("li");
  expect(denied).toHaveTextContent("Denied");
  expect(denied).toHaveTextContent("Blocked a change set action.");
  fireEvent.change(screen.getByRole("combobox", { name: "Show" }), { target: { value: "denied" } });
  expect(screen.queryByRole("heading", { name: "Token issued" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Change set approval" })).toBeVisible();
  overview.canViewActivity = false;
  mocks.page.mockClear();
  rerender(<AgentControlPage />);
  await waitFor(() => expect(screen.getByText(/don’t have permission to view Agent Control activity/)).toBeVisible());
  expect(mocks.page).not.toHaveBeenCalledWith("listAgentAuditEvents", expect.anything());
});
