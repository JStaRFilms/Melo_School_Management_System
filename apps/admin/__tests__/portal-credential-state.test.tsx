import { cleanup, fireEvent, render as renderWithTestingLibrary, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { DepartureGuardProvider } from "@school/shared/drafts";
import { afterEach, expect, it, vi } from "vitest";
import { PortalCredentialPanel } from "../app/academic/students/components/PortalCredentialPanel";

const mocks = vi.hoisted(() => ({ state: "provisioned" as string | undefined, email: "stable@school.local", selfManaged: false, canInvite: undefined as boolean | undefined, hasActiveSchoolLogin: undefined as boolean | undefined, fail: false, action: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: () => { if (mocks.fail) throw new Error("query failed"); return mocks.state ? { userId: "user-one", email: mocks.email, state: mocks.state, selfManaged: mocks.selfManaged, ...(mocks.canInvite !== undefined ? { canInvite: mocks.canInvite } : {}), ...(mocks.hasActiveSchoolLogin !== undefined ? { hasActiveSchoolLogin: mocks.hasActiveSchoolLogin } : {}) } : undefined; },
  useAction: () => mocks.action,
  useMutation: () => vi.fn(),
}));
afterEach(() => { cleanup(); mocks.state = "provisioned"; mocks.email = "stable@school.local"; mocks.selfManaged = false; mocks.canInvite = undefined; mocks.hasActiveSchoolLogin = undefined; mocks.fail = false; vi.restoreAllMocks(); mocks.action.mockReset(); });
const render = (ui: ReactElement) => renderWithTestingLibrary(ui, { wrapper: DepartureGuardProvider });
const props = { title: "Portal access", userId: "user-one", userName: "Synthetic Student", email: "stored@school.local", onNotice: vi.fn() };

it("reopens persisted provisioned state and actual login without a password replay or action", () => {
  render(<PortalCredentialPanel {...props} />);
  expect(screen.getByText("Access set up")).toBeInTheDocument();
  expect(screen.getByText("stable@school.local")).toBeInTheDocument();
  expect(screen.getByText("stable@school.local").className).toContain("break-all");
  expect(screen.getByRole("button", { name: "Copy login ID" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Reset password" })).toBeEnabled();
  expect(screen.getByLabelText("Temporary password")).toHaveValue("");
  expect(mocks.action).not.toHaveBeenCalled();
});

it.each([undefined, "provisioning", "resetting", "reconciliation_required"])("blocks credential operations while state is %s", state => {
  mocks.state = state;
  render(<PortalCredentialPanel {...props} />);
  expect(screen.getByRole("button", { name: "Provision access" })).toBeDisabled();
  expect(mocks.action).not.toHaveBeenCalled();
});

it("shows query failure rather than claiming unprovisioned", () => {
  mocks.fail = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(<PortalCredentialPanel {...props} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not check portal access.");
  expect(screen.queryByText("Not set up")).not.toBeInTheDocument();
});

it.each(["set another password", "change target"])("clears a successful credential before staff %s", async (nextStep) => {
  mocks.action.mockResolvedValue({ userId: "user-one", email: "stable@school.local", temporaryPassword: "CurrentOnly!123", operationId: "op-one" });
  const view = render(<PortalCredentialPanel {...props} />);
  fireEvent.change(screen.getByLabelText("Temporary password"), { target: { value: "CurrentOnly!123" } });
  fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
  await screen.findByText("CurrentOnly!123");
  expect(screen.getByRole("button", { name: "Copy login ID" })).toBeEnabled();
  expect(mocks.action).toHaveBeenCalledWith({ userId: "user-one", temporaryPassword: "CurrentOnly!123", requestKey: expect.any(String) });
  if (nextStep === "set another password") {
    fireEvent.click(screen.getByRole("button", { name: "Set another temporary password" }));
  } else {
    view.rerender(<PortalCredentialPanel {...props} userId="user-two" />);
  }
  await waitFor(() => expect(screen.queryByText("CurrentOnly!123")).not.toBeInTheDocument());
  expect(screen.getByLabelText("Temporary password")).toHaveValue("");
});

it("shows self-managed forgot-password guidance instead of admin reset form for self-managed provisioned accounts", () => {
  mocks.state = "provisioned";
  mocks.selfManaged = true;
  render(<PortalCredentialPanel {...props} />);
  expect(screen.getByText(/Forgot password\?/i)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reset password" })).not.toBeInTheDocument();
});

it("offers invite-link recovery for invite-eligible parents in reconciliation_required and distinguishes linked vs ineligible states (S9)", () => {
  mocks.state = "reconciliation_required";
  mocks.email = "parent@example.com";
  mocks.canInvite = true;
  mocks.hasActiveSchoolLogin = false;
  const view = render(<PortalCredentialPanel {...props} email="parent@example.com" />);
  expect(screen.getByRole("button", { name: "Provision access" })).toBeDisabled();
  expect(screen.getByRole("button", { name: /Send \/ copy portal invite link/i })).toBeEnabled();

  mocks.canInvite = false;
  mocks.hasActiveSchoolLogin = true;
  view.rerender(<PortalCredentialPanel {...props} email="parent@example.com" />);
  expect(screen.queryByRole("button", { name: /Send \/ copy portal invite link/i })).not.toBeInTheDocument();
  expect(screen.getByText(/already linked to a login/i)).toBeInTheDocument();

  mocks.hasActiveSchoolLogin = false;
  view.rerender(<PortalCredentialPanel {...props} email="parent@example.com" />);
  expect(screen.queryByText(/already linked to a login/i)).not.toBeInTheDocument();
  expect(screen.getByText(/Verify the email address and contact role first/i)).toBeInTheDocument();
});
