import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { Id } from "@school/convex/_generated/dataModel";
import { ApplicationForm } from "../components/AdmissionsApply";

const mocks = vi.hoisted(() => ({ save: vi.fn(), read: vi.fn() }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: mocks.read }), useQuery: () => ({ available: false }), useMutation: () => mocks.save, useAction: () => vi.fn(), useConvexAuth: () => ({ isAuthenticated: true }), useConvexConnectionState: () => ({ isWebSocketConnected: true }) }));
vi.mock("../lib/auth-client", () => ({ authClient: { useSession: () => ({ data: { user: { email: "guardian@example.test" } } }) } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const draft: NonNullable<ComponentProps<typeof ApplicationForm>["draft"]> = {
  state: "draft", draftVersion: 4, currentRevision: 0, safeMessages: [], requestedEntryLabel: "P1", profile: { firstName: "Mary", middleName: "Anne", lastName: "De La Cruz", dateOfBirth: Date.UTC(2018, 0, 1), gender: "Female", nationality: "Nigerian", address: "Student residential address" }, primaryContact: { fullName: "Legacy Guardian Full Name", relationship: "Family friend", email: "guardian@example.test", phone: "08000000000", address: "Previously stored contact address" },
  form: { version: 1, schemaVersion: "v1", status: "published", fields: [], requirements: [] }, declaration: { version: 1, title: "Declaration", body: "Synthetic declaration", purpose: "admissions", status: "published" }, correction: null, answers: [], documents: [],
};
function mount(value = draft) { return render(<ApplicationForm schoolSlug="synthetic-school" applicationId={"application" as Id<"admissionsApplications">} draft={value} safeMessages={[]} conversion={null} financialHold={false} />); }

it("retains legacy guardian full names and student middle/compound names when saving unrelated contact fields", async () => {
  mocks.save.mockResolvedValue({ draftVersion: 5, replayed: false });
  mount();
  expect(screen.getByLabelText("Middle Name")).toHaveValue("Anne");
  fireEvent.click(screen.getByRole("button", { name: "Guardian details" }));
  expect(screen.getByLabelText("Full name")).toHaveValue("Legacy Guardian Full Name");
  fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "08111111111" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 4, profile: expect.objectContaining({ firstName: "Mary", middleName: "Anne", lastName: "De La Cruz", gender: "Female", nationality: "Nigerian", address: "Student residential address" }), primaryContact: expect.objectContaining({ fullName: "Legacy Guardian Full Name", relationship: "Family friend", phone: "08111111111", address: "Previously stored contact address", addressMode: "different" }) })));
  const saved = mocks.save.mock.calls[0][0];
  expect(saved.primaryContact).not.toHaveProperty("firstName");
});

it("reopens structured contacts and saves approved two-word first normalization without losing the surname", async () => {
  mocks.save.mockResolvedValue({ draftVersion: 5, replayed: false });
  mount({ ...draft, primaryContact: { fullName: "Mary Jane De La Cruz", firstName: "Mary", middleName: "Jane", lastName: "De La Cruz", relationship: "Mother" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardian details" }));
  expect(screen.getByLabelText("First name")).toHaveValue("Mary");
  expect(screen.getByLabelText("Middle name (optional)")).toHaveValue("Jane");
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Ada Jane" } });
  fireEvent.change(screen.getByLabelText("Middle name (optional)"), { target: { value: "" } });
  fireEvent.blur(screen.getByLabelText("First name"));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ primaryContact: expect.objectContaining({ fullName: "Ada Jane De La Cruz", firstName: "Ada", middleName: "Jane", lastName: "De La Cruz" }) })));
});

it("reviews and saves school history and a complete emergency pair before signing", async () => {
  mocks.save.mockResolvedValueOnce({ draftVersion: 5 }).mockResolvedValueOnce({ revision: 1 });
  mount();
  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fill("Previous school", "Sample Primary");
  fill("Last class attended", "Nursery 2");
  fill("Preferred name", "May");
  fill("Country of birth", "Nigeria");
  fireEvent.click(screen.getByRole("button", { name: "Guardian details" }));
  fill("Emergency contact name", "Sample Aunt");
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(screen.getByText(/Before saving, complete: Emergency contact phone/)).toBeInTheDocument();
  fill("Emergency contact phone", "123");
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(mocks.save).not.toHaveBeenCalled();
  fill("Emergency contact phone", "08012345678");
  fireEvent.click(screen.getByRole("button", { name: "Review and submit" }));
  expect(screen.getByText("Sample Aunt · 08012345678")).toBeInTheDocument();
  fill("Signer name", "Sample Parent");
  fill("Signer relationship (required)", "Mother");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Submit application" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[0][0].profile).toMatchObject({
    previousSchool: "Sample Primary", lastClass: "Nursery 2", preferredName: "May",
    countryOfBirth: "Nigeria", emergencyContactName: "Sample Aunt", emergencyContactPhone: "08012345678",
  });
  expect(mocks.save.mock.calls[1][0]).toMatchObject({ expectedVersion: 5, declarationAccepted: true });
});

it("reopens history but leaves it out of a class-only correction", async () => {
  mocks.save.mockResolvedValue({ draftVersion: 5 });
  mount({ ...draft, state: "changes_requested", profile: { firstName: "Mary", lastName: "Test", dateOfBirth: Date.UTC(2018, 0, 1), previousSchool: "Sample Primary" },
    correction: { fieldKeys: ["requestedEntryLabel"], requirementIds: [], reasonCode: "CHANGES_REQUESTED", message: "Change class", createdAt: 1 } });
  expect(screen.getByLabelText("Previous school")).toHaveValue("Sample Primary");
  expect(screen.getByLabelText("Previous school")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Guardian details" }));
  expect(screen.getByLabelText("Emergency contact name")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Child details" }));
  fireEvent.change(screen.getByLabelText("Requested class"), { target: { value: "P2" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0][0]).not.toHaveProperty("profile");
  expect(mocks.save.mock.calls[0][0]).toMatchObject({ requestedEntryLabel: "P2" });
});

it("leaves the receipt when the signed revision comes back for corrections", async () => {
  const view = mount();
  mocks.save.mockResolvedValueOnce({ draftVersion: 5 }).mockResolvedValueOnce({ revision: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Review and submit" }));
  fireEvent.change(screen.getByLabelText("Signer name"), { target: { value: "Sample Parent" } });
  fireEvent.change(screen.getByLabelText("Signer relationship (required)"), { target: { value: "Parent" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Submit application" }));
  expect(await screen.findByRole("heading", { name: "Application submitted" })).toBeVisible();
  view.rerender(<ApplicationForm schoolSlug="synthetic-school" applicationId={"application" as Id<"admissionsApplications">}
    draft={{ ...draft, currentRevision: 1, draftVersion: 5, state: "changes_requested",
      correction: { fieldKeys: ["profile"], requirementIds: [], reasonCode: "CHANGES_REQUESTED", message: "Check name", createdAt: 1 } }}
    safeMessages={[]} conversion={null} financialHold={false} />);
  expect(screen.getByText("Check name")).toBeVisible();
  expect(screen.getByRole("button", { name: "Child details" })).toBeEnabled();
});

it("checks saved corrections against the signed version before resubmission", async () => {
  const correction = { fieldKeys: ["profile"], requirementIds: [], reasonCode: "CHANGES_REQUESTED" as const, message: "Check name", createdAt: 1 };
  mount({ ...draft, state: "changes_requested", correction });
  mocks.save.mockResolvedValue({ draftVersion: 5 });
  mocks.read.mockResolvedValue({ draftVersion: 5, correction: { ...correction, unchangedFieldKeys: ["profile"] } });
  fireEvent.click(screen.getByRole("button", { name: "Review and submit" }));
  fireEvent.change(screen.getByLabelText("Signer name"), { target: { value: "Sample Parent" } });
  fireEvent.change(screen.getByLabelText("Signer relationship (required)"), { target: { value: "Parent" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Submit corrections" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Update these requested items before resubmitting: Child details");
  expect(mocks.save).toHaveBeenCalledTimes(1);
});
