import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./render-with-privacy";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SchoolGovernanceModal } from "../app/schools/SchoolGovernanceModal";
import type { Id } from "@school/convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({ roster: vi.fn(), preview: vi.fn(), save: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: mocks.roster, useConvex: () => ({ query: mocks.preview }), useMutation: () => mocks.save }));
const school = { _id: "school" as Id<"schools">, name: "School", adminUserId: "admin" };
const staff = [
  { _id: "admin", name: "Lara", email: "lara@example.test", administrator: true },
  { _id: "teacher", name: "Sam", email: "sam@example.test", administrator: false },
];
beforeEach(() => {
  mocks.roster.mockReturnValue({ active: true, groupManaged: false, staff, nextCursor: null });
  mocks.save.mockResolvedValue({ auditEventId: "audit" });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("previews and confirms managed Primary Admin access with a title and reason", async () => {
  const onClose = vi.fn();
  mocks.preview.mockResolvedValue({ name: "Lara", title: "Head of IT", review: "review-token", formerOwnerName: null });
  render(<SchoolGovernanceModal school={school} onClose={onClose} />);
  expect(screen.getByRole("dialog", { name: "Owner & Admin roles" })).toBeVisible();
  expect(screen.getByLabelText("School administrator")).toHaveValue("admin");
  expect(screen.getByRole("option", { name: /Sam/ })).toBeDisabled();
  const role = screen.getByLabelText("New role");
  expect(role).toHaveValue("primary_admin");
  expect(role).toHaveAccessibleDescription(/fees and invoices, and certify and publish report cards/);
  expect(role).toHaveAccessibleDescription(/does not grant access to change payout bank details, manage custom domains, or transfer ownership/);
  fireEvent.change(screen.getByLabelText(/Job title/), { target: { value: "Head of IT" } });
  fireEvent.click(screen.getByRole("button", { name: "Review role change" }));
  expect(await screen.findByText("Job title: Head of IT")).toBeVisible();
  expect(screen.getByText(/does not grant access to change payout bank details, manage custom domains, or transfer ownership/)).toBeVisible();
  const [ref, args] = mocks.preview.mock.calls[0];
  expect(getFunctionName(ref)).toMatch(/:previewStandaloneSchoolGovernanceRole$/);
  expect(args).toEqual({ schoolId: "school", userId: "admin", startingAuthority: "primary_admin", displayTitle: "Head of IT" });
  const confirm = screen.getByRole("button", { name: "Confirm role change" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Verified school request" } });
  fireEvent.click(confirm);
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(mocks.save).toHaveBeenCalledWith({ ...args, reason: "Verified school request", confirmation: "CONFIRM", review: "review-token", idempotencyKey: expect.any(String) });
});

it("identifies the outgoing owner and keeps a failed transfer open for retry", async () => {
  const onClose = vi.fn();
  mocks.preview.mockResolvedValue({ name: "Lara", title: "Proprietor", review: "transfer-token", formerOwnerName: "Francis" });
  mocks.save.mockRejectedValueOnce(new Error("Connection interrupted"));
  render(<SchoolGovernanceModal school={school} onClose={onClose} />);
  fireEvent.change(screen.getByLabelText("New role"), { target: { value: "proprietor" } });
  fireEvent.click(screen.getByRole("button", { name: "Review role change" }));
  expect(await screen.findByText(/will lose owner access/)).toHaveTextContent("Francis");
  fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Verified transfer" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm role change" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Connection interrupted");
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm role change" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[1][0]).toEqual(mocks.save.mock.calls[0][0]);
});

it("points group-managed schools to Groups instead of offering a role change", () => {
  mocks.roster.mockReturnValue({ active: true, groupManaged: true, staff, nextCursor: null });
  render(<SchoolGovernanceModal school={school} onClose={vi.fn()} />);
  expect(screen.getByRole("link", { name: "Groups" })).toHaveAttribute("href", "/groups");
  expect(screen.queryByRole("button", { name: /Review role/ })).not.toBeInTheDocument();
});
