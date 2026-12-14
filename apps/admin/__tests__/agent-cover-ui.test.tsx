import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { AgentCoverWorkspace } from "../app/academic/agent-cover/AgentCoverWorkspace";
import AgentCoverPage from "../app/academic/agent-cover/page";

const mock = vi.hoisted(() => ({
  enabled: true, queued: true, changed: false, expiresAt: 0, preview: vi.fn(), commit: vi.fn(), access: undefined as unknown,
}));
const scope = { schoolId: "school" as Id<"schools"> };
const functionName = (ref: FunctionReference<"query">) => getFunctionName(ref).split(":").at(-1);
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: mock.access }) }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: unknown) => mock.preview(functionName(ref), args) }),
  useMutation: (ref: FunctionReference<"mutation">) => (args: unknown) => mock.commit(getFunctionName(ref).split(":").at(-1), args),
  useAction: (ref: FunctionReference<"action">) => (args: unknown) => mock.commit(getFunctionName(ref).split(":").at(-1), args),
  useQuery: (ref: FunctionReference<"query">) => functionName(ref) === "getPilotStatus" ? { enabled: mock.enabled } : {
    expiresAt: mock.expiresAt, substituteName: "Bola Adeyemi",
    lesson: { className: "Primary 4", subjectName: "Maths", teacherName: "Ada Example", day: "2026-12-07", startMinute: 540, endMinute: 600, changed: mock.changed },
  },
  usePaginatedQuery: (ref: FunctionReference<"query">) => ({ status: "Exhausted", results: functionName(ref) === "listProposals"
    ? mock.queued ? [{ _id: "proposal" }] : [] : [{ credentialId: "credential", label: "Cover tool", expiresAt: mock.expiresAt, revokedAt: null }] }),
}));
vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn() } }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mock.enabled = true; mock.queued = true; mock.changed = false; mock.expiresAt = Date.now() + 60_000;
  mock.preview.mockReset(); mock.commit.mockReset(); mock.access = undefined;
});
afterEach(cleanup);

function click(name: string) { fireEvent.click(screen.getByRole("button", { name })); }
function openProposal() {
  render(<AgentCoverWorkspace scope={scope} />);
  expect(screen.getByText("Primary 4 · Maths")).toBeTruthy();
  click("Review proposal");
  fireEvent.change(screen.getByLabelText("Decision reason"), { target: { value: "Cover checked" } });
}

it("distinguishes denied access, pilot off and an empty pending queue", () => {
  mock.access = { state: "forbidden", message: "You don’t have access to this school." };
  const page = render(<AgentCoverPage />);
  expect(screen.getByText("You don’t have access to this school.")).toBeTruthy();
  page.unmount();
  mock.enabled = false; mock.queued = false;
  render(<AgentCoverWorkspace scope={scope} />);
  expect(screen.getByText("Pilot off")).toBeTruthy();
  expect(screen.getByText("No cover proposals are waiting for review.")).toBeTruthy();
});

it.each([["approval", "approved"], ["rejection", "rejected"]])("requires server preview before confirming %s", async (label, decision) => {
  mock.preview.mockResolvedValue({ impact: decision === "approved" ? { conflicts: [] } : null });
  mock.commit.mockResolvedValue({ status: decision });
  openProposal();
  click(`Preview ${label}`);
  const confirm = await screen.findByRole("button", { name: `Confirm ${label}` });
  expect(mock.preview).toHaveBeenCalledWith("previewReviewProposal", { ...scope, proposalId: "proposal", decision, reason: "Cover checked" });
  expect(mock.commit).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(mock.commit).toHaveBeenCalledWith("reviewProposal", expect.objectContaining({ decision, reason: "Cover checked", idempotencyKey: expect.any(String) })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("blocks a substitute clash and leaves a rejected decision available", async () => {
  mock.preview.mockResolvedValue({ impact: { conflicts: ["other-lesson"] } });
  openProposal();
  click("Preview approval");
  expect(await screen.findByText(/Substitute clash/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm approval" })).toBeDisabled();
  expect(mock.commit).not.toHaveBeenCalled();
  click("Back to decision");
  expect(screen.getByRole("button", { name: "Preview rejection" })).toBeEnabled();
});

it.each(["slot changed", "credential expired", "pilot off"])("blocks approval for %s but allows rejection", state => {
  if (state === "slot changed") mock.changed = true;
  if (state === "credential expired") mock.expiresAt = 1;
  if (state === "pilot off") mock.enabled = false;
  openProposal();
  expect(screen.getByText(new RegExp(`${state}\\.`, "i"))).toBeTruthy();
  expect(screen.getByRole("button", { name: "Preview approval" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Preview rejection" })).toBeEnabled();
});

it("keeps an uncertain decision unconfirmed and retries the same request", async () => {
  mock.preview.mockResolvedValue({ impact: null });
  mock.commit.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ status: "rejected" });
  openProposal();
  click("Preview rejection");
  fireEvent.click(await screen.findByRole("button", { name: "Confirm rejection" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Decision not confirmed");
  click("Confirm rejection");
  await waitFor(() => expect(mock.commit).toHaveBeenCalledTimes(2));
  expect(mock.commit.mock.calls[0]).toEqual(mock.commit.mock.calls[1]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("shows the issued secret once, then previews and confirms revocation without it", async () => {
  mock.preview.mockResolvedValueOnce({ enabled: true, expiresAfterHours: 24, label: "Cover tool" })
    .mockResolvedValueOnce({ revoked: false, label: "Cover tool" });
  mock.commit.mockResolvedValueOnce({ token: "test-secret", expiresAt: mock.expiresAt }).mockResolvedValueOnce({ credentialId: "credential" });
  render(<AgentCoverWorkspace scope={scope} />);
  click("Agent credentials");
  fireEvent.change(screen.getByLabelText("Credential name"), { target: { value: "Cover tool" } });
  click("Preview credential");
  expect(mock.commit).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Issue credential" }));
  expect(await screen.findByLabelText("Credential secret")).toHaveValue("test-secret");
  expect(screen.getByText(/After you dismiss this view/)).toBeTruthy();
  click("Dismiss secret");
  expect(screen.queryByDisplayValue("test-secret")).toBeNull();
  click("Review revocation");
  expect(mock.preview).toHaveBeenLastCalledWith("previewRevokeCredential", { ...scope, credentialId: "credential" });
  fireEvent.click(await screen.findByRole("button", { name: "Revoke credential" }));
  expect(await screen.findByText("Credential revoked.")).toBeTruthy();
  expect(mock.commit).toHaveBeenLastCalledWith("revokeCredential", { ...scope, credentialId: "credential", idempotencyKey: expect.any(String) });
});

it("does not offer a copy action when a retried issue returns no secret", async () => {
  mock.preview.mockResolvedValue({ enabled: true, expiresAfterHours: 24, label: "Cover tool" });
  mock.commit.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ token: null, expiresAt: mock.expiresAt });
  render(<AgentCoverWorkspace scope={scope} />);
  click("Agent credentials");
  fireEvent.change(screen.getByLabelText("Credential name"), { target: { value: "Cover tool" } });
  click("Preview credential");
  fireEvent.click(await screen.findByRole("button", { name: "Issue credential" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Credential change not confirmed");
  click("Issue credential");
  expect(await screen.findByText(/secret can’t be shown again/)).toBeTruthy();
  expect(mock.commit.mock.calls[0]).toEqual(mock.commit.mock.calls[1]);
  expect(screen.queryByRole("button", { name: "Copy secret" })).toBeNull();
});
