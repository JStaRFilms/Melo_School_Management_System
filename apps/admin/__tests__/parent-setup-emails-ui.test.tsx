import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { ResolvedSchoolModuleFeatures, WorkspaceAccessSummary } from "@school/shared";
import ParentSetupEmailsPage from "../app/admin/people/parent-setup-emails/page";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), queue: vi.fn(), access: undefined as unknown, features: undefined as unknown }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: mocks.preview }), useMutation: () => mocks.queue }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: mocks.access, selectedSchoolId: null }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminFeatures: () => mocks.features }));

const access: WorkspaceAccessSummary = {
  state: "ready", authSessionId: "signed-in", branch: { schoolId: "school-one", name: "Maple Campus", slug: "maple", status: "active" },
  membership: { membershipId: "member-one", personId: "person-one", displayTitle: null, isProprietor: false }, displayTitle: null,
  effectiveCapabilities: ["enrollment.intakes.manage", "comms.parents.send"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "user-one", legacyRole: "admin", legacyIsSchoolAdmin: true,
    adminParity: "not_applicable", legacyDefaultSchoolId: "school-one" }, teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};
const recipients = Array.from({ length: 100 }, (_, i) => ({ userId: `parent-${i}`, name: `Guardian ${i}`, email: `guardian${i}@example.com` }));
const preview = {
  schoolName: "Maple Campus", reviewedVersion: "a".repeat(64), apiKeyConfigured: true, senderConfigured: true, portalUrlConfigured: true,
  emailConfigured: true, portalUrl: "https://portal.example.com", linkExpiresInHours: 72, maxBatchSize: 100, eligibleCount: 130,
  selectedCount: 100, remainingEligibleCount: 30,
  excluded: { no_deliverable_email: 4, no_active_student: 3, portal_active: 12, account_change_in_progress: 1, recently_invited: 2 },
  recipients, subject: "Maple Campus: set up your Family Portal account", body: "Maple Campus has opened a Family Portal account for you on Melo.",
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterAll(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});
afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.access = access;
  mocks.features = { familyPortal: true } satisfies Partial<ResolvedSchoolModuleFeatures>;
  mocks.preview.mockResolvedValue(preview);
});

async function openPreview() {
  render(<ParentSetupEmailsPage />);
  expect(screen.getByRole("heading", { name: "Parent setup emails" })).toBeVisible();
  expect(mocks.preview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Preview eligible guardians" }));
  await screen.findByRole("region", { name: "Email setup" });
}

async function confirmQueue() {
  fireEvent.click(screen.getByRole("button", { name: "Queue setup emails" }));
  const dialog = within(screen.getByRole("dialog", { name: "Queue setup emails" }));
  fireEvent.click(dialog.getByRole("button", { name: "Queue 100 emails" }));
}

it("previews the batch, exclusions, recipients and email copy without queueing", async () => {
  await openPreview();
  expect(mocks.preview).toHaveBeenCalledWith(expect.anything(), { schoolId: "school-one", asOf: expect.any(Number) });
  expect(within(screen.getByRole("region", { name: "Email setup" })).getAllByText("Ready")).toHaveLength(3);
  expect(screen.queryByText("https://portal.example.com")).not.toBeInTheDocument();
  expect(screen.getByText("in this batch").parentElement).toHaveTextContent("100 in this batch");
  expect(screen.getByText("30 eligible for a later batch")).toBeVisible();
  expect(screen.getAllByRole("row")).toHaveLength(101);
  expect(screen.getByText("guardian99@example.com")).toBeInTheDocument();
  const excluded = within(screen.getByRole("region", { name: "Not included" }));
  for (const [label, count] of [["No usable email address", "4"], ["No active linked student", "3"], ["Already has a portal login", "12"],
    ["Account change in progress", "1"], ["Already invited in the last 24 hours", "2"]]) {
    expect(excluded.getByText(label).nextSibling).toHaveTextContent(count);
  }
  expect(excluded.getByText(/use Change password or Forgot password/)).toBeVisible();
  expect(screen.getByText(preview.subject)).toBeVisible();
  expect(screen.getByText(/single-use setup link that expires in 72 hours\. It contains no password, student name or fee amount/)).toBeVisible();
  expect(mocks.queue).not.toHaveBeenCalled();
});

it("blocks queueing when email setup is missing", async () => {
  mocks.preview.mockResolvedValue({ ...preview, senderConfigured: false, emailConfigured: false });
  await openPreview();
  expect(screen.getByText("Not configured")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Setup missing.");
  expect(screen.getByRole("button", { name: "Queue setup emails" })).toBeDisabled();
});

it("queues the reviewed version once and reports queueing, not delivery", async () => {
  mocks.queue.mockResolvedValue({ batchId: "batch-1", queuedCount: 100 });
  await openPreview();
  fireEvent.click(screen.getByRole("button", { name: "Queue setup emails" }));
  const dialog = within(screen.getByRole("dialog", { name: "Queue setup emails" }));
  expect(dialog.getByText("Maple Campus", { selector: "dd" })).toBeVisible();
  expect(dialog.getByText("72 hours")).toBeVisible();
  expect(dialog.getByText(/older pending setup link for these guardians stops working/)).toBeVisible();
  fireEvent.click(dialog.getByRole("button", { name: "Queue 100 emails" }));
  const done = within(await screen.findByRole("region", { name: "Queued for delivery" }));
  expect(mocks.queue).toHaveBeenCalledWith({ schoolId: "school-one", reviewedVersion: preview.reviewedVersion, idempotencyKey: expect.stringMatching(/^[\da-f-]{36}$/) });
  expect(done.getByText("batch-1")).toBeVisible();
  expect(done.getByText(/100 guardians will get a setup email/)).toHaveTextContent("does not confirm that any email reached an inbox");
  expect(done.getByText("30 guardians eligible for a later batch.")).toBeVisible();
  expect(screen.queryByText(/delivered|accepted/i)).not.toBeInTheDocument();
  fireEvent.click(done.getByRole("button", { name: "Preview next batch" }));
  await screen.findByRole("region", { name: "Email setup" });
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});

it("asks for a refreshed preview when the review is stale and uses a new key", async () => {
  mocks.queue.mockRejectedValueOnce(new ConvexError("Guardians or email details changed. Review them again before sending."))
    .mockResolvedValue({ batchId: "batch-2", queuedCount: 100 });
  await openPreview();
  await confirmQueue();
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("changed after this preview");
  expect(alert).not.toHaveTextContent("ConvexError");
  fireEvent.click(within(alert).getByRole("button", { name: "Refresh preview" }));
  await screen.findByRole("button", { name: "Queue setup emails" });
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  await confirmQueue();
  await screen.findByRole("region", { name: "Queued for delivery" });
  expect(mocks.queue.mock.calls[1][0].idempotencyKey).not.toBe(mocks.queue.mock.calls[0][0].idempotencyKey);
});

it("explains the hourly batch limit", async () => {
  mocks.queue.mockRejectedValue(new ConvexError("Too many onboarding batches were sent recently. Try again later."));
  await openPreview();
  await confirmQueue();
  expect(await screen.findByRole("alert")).toHaveTextContent("Batch limit reached. A school can queue 5 batches an hour.");
  expect(screen.queryByRole("region", { name: "Queued for delivery" })).not.toBeInTheDocument();
});

it("retries an unconfirmed queue with the same key", async () => {
  mocks.queue.mockRejectedValueOnce(new Error("[CONVEX M(x)] Server Error Called by client")).mockResolvedValue({ batchId: "batch-1", queuedCount: 100 });
  await openPreview();
  await confirmQueue();
  expect(await screen.findByRole("alert")).toHaveTextContent("Queueing wasn’t confirmed.");
  expect(screen.queryByText(/CONVEX/)).not.toBeInTheDocument();
  await confirmQueue();
  await screen.findByRole("region", { name: "Queued for delivery" });
  expect(mocks.queue.mock.calls[1][0].idempotencyKey).toBe(mocks.queue.mock.calls[0][0].idempotencyKey);
});

it("shows denied and module-off states without loading guardians", () => {
  mocks.access = { ...access, effectiveCapabilities: ["enrollment.intakes.manage"] };
  render(<ParentSetupEmailsPage />);
  expect(screen.getByText(/You need permission/)).toBeVisible();
  cleanup();
  mocks.access = access;
  mocks.features = { familyPortal: false };
  render(<ParentSetupEmailsPage />);
  expect(screen.getByText(/Family Portal is not enabled for this school/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Preview eligible guardians" })).not.toBeInTheDocument();
  expect(mocks.preview).not.toHaveBeenCalled();
});
