import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./render-with-privacy";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SchoolGovernanceModal } from "../app/schools/SchoolGovernanceModal";
import type { Id } from "@school/convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({ roster: vi.fn(), preview: vi.fn(), save: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: mocks.roster, useConvex: () => ({ query: mocks.preview }), useMutation: () => mocks.save }));
const school = { _id: "school" as Id<"schools">, name: "School", adminUserId: "admin" };
const unassigned = { _id: "admin", name: "Lara", email: "lara@example.test", administrator: true, currentAuthority: null, displayTitle: null };
const proprietor = { ...unassigned, currentAuthority: "proprietor", displayTitle: "Founder" };
const primary = { _id: "primary", name: "Francis", email: "francis@example.test", administrator: true, currentAuthority: "primary_admin", displayTitle: "Principal" };
const roster = {
  active: true, groupManaged: false, nextCursor: null,
  staff: [
    unassigned,
    { _id: "teacher", name: "Sam", email: "sam@example.test", administrator: false, currentAuthority: null, displayTitle: null },
  ],
};
beforeEach(() => {
  mocks.roster.mockReturnValue(roster);
  mocks.save.mockResolvedValue({ auditEventId: "audit" });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("previews and confirms managed Primary Admin access with a title and reason", async () => {
  const onClose = vi.fn();
  mocks.preview.mockResolvedValue({ name: "Lara", title: "Head of IT", review: "review-token", formerOwnerName: null });
  render(<SchoolGovernanceModal school={school} onClose={onClose} />);
  expect(screen.getByRole("dialog", { name: "Owner & Admin roles" })).toBeVisible();
  expect(screen.getByLabelText("School administrator")).toHaveValue("admin");
  expect(screen.getByRole("option", { name: /Sam.* · Not an administrator/ })).toBeDisabled();
  expect(screen.getByText("Current role: Not assigned yet")).toBeVisible();
  expect(screen.queryByText(/Current job title:/)).not.toBeInTheDocument();
  const role = screen.getByLabelText("New role");
  expect(role).toHaveValue("primary_admin");
  expect(screen.getByLabelText(/Job title/)).toHaveValue("");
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

it("loads an existing proprietor and allows a title-only change", async () => {
  const onClose = vi.fn();
  const modal = <SchoolGovernanceModal school={school} onClose={onClose} />;
  mocks.roster.mockReturnValue(undefined);
  const { rerender } = render(modal);
  expect(screen.getByText("Loading school staff…")).toBeVisible();

  mocks.roster.mockReturnValue({ ...roster, staff: [proprietor] });
  rerender(<SchoolGovernanceModal school={school} onClose={onClose} />);
  expect(screen.getByRole("option", { name: /Lara.* · School Owner \(Proprietor\)/ })).toBeVisible();
  expect(screen.getByText("Current role: School Owner (Proprietor)")).toBeVisible();
  expect(screen.getByText("Current job title: Founder")).toBeVisible();
  expect(screen.getByLabelText("New role")).toHaveValue("proprietor");
  expect(screen.getByLabelText(/Job title/)).toHaveValue("Founder");

  mocks.preview.mockResolvedValue({ name: "Lara", title: "Executive Founder", review: "title-token", formerOwnerName: null });
  fireEvent.change(screen.getByLabelText(/Job title/), { target: { value: "Executive Founder" } });
  fireEvent.click(screen.getByRole("button", { name: "Review role change" }));
  expect(await screen.findByText("Job title: Executive Founder")).toBeVisible();
  const [, selection] = mocks.preview.mock.calls[0];
  expect(selection).toEqual({ schoolId: "school", userId: "admin", startingAuthority: "proprietor", displayTitle: "Executive Founder" });
  fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Verified title update" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm role change" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ ...selection, review: "title-token" }));
});

it("shows an existing Primary Admin, keeps local edits on refresh and resets them when switching administrators", () => {
  const onClose = vi.fn();
  mocks.roster.mockReturnValue({ ...roster, staff: [proprietor, primary] });
  const primarySchool = { ...school, adminUserId: primary._id };
  const { rerender } = render(<SchoolGovernanceModal school={primarySchool} onClose={onClose} />);
  expect(screen.getByRole("option", { name: /Francis.* · Primary Admin/ })).toBeVisible();
  expect(screen.getByText("Current role: Primary Admin (Head of IT / Principal)")).toBeVisible();
  expect(screen.getByText("Current job title: Principal")).toBeVisible();
  const role = screen.getByLabelText("New role");
  const title = screen.getByLabelText(/Job title/);
  expect(role).toHaveValue("primary_admin");
  expect(title).toHaveValue("Principal");

  fireEvent.change(role, { target: { value: "proprietor" } });
  fireEvent.change(title, { target: { value: "" } });
  const updatedPrimary = { ...primary, displayTitle: "Head of IT" };
  mocks.roster.mockReturnValue({ ...roster, staff: [proprietor, updatedPrimary] });
  rerender(<SchoolGovernanceModal school={primarySchool} onClose={onClose} />);
  expect(screen.getByText("Current job title: Head of IT")).toBeVisible();
  expect(role).toHaveValue("proprietor");
  expect(title).toHaveValue("");

  const administrator = screen.getByLabelText("School administrator");
  fireEvent.change(administrator, { target: { value: proprietor._id } });
  expect(screen.getByText("Current role: School Owner (Proprietor)")).toBeVisible();
  expect(role).toHaveValue("proprietor");
  expect(title).toHaveValue("Founder");
  fireEvent.change(administrator, { target: { value: primary._id } });
  expect(screen.getByText("Current role: Primary Admin (Head of IT / Principal)")).toBeVisible();
  expect(role).toHaveValue("primary_admin");
  expect(title).toHaveValue("Head of IT");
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
  mocks.roster.mockReturnValue({ ...roster, groupManaged: true });
  render(<SchoolGovernanceModal school={school} onClose={vi.fn()} />);
  expect(screen.getByRole("link", { name: "Groups" })).toHaveAttribute("href", "/groups");
  expect(screen.queryByRole("button", { name: /Review role/ })).not.toBeInTheDocument();
});
