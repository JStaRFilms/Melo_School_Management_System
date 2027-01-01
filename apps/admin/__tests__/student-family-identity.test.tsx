import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { StudentFamilyPanel } from "../app/academic/students/components/StudentFamilyPanel";

const mocks = vi.hoisted(() => ({ edit: vi.fn(), household: vi.fn(), remove: vi.fn(), delete: vi.fn(), link: vi.fn(), unlinkStudent: vi.fn(), action: vi.fn(), search: vi.fn(), contactsDone: true,
  parent: { _id: "member", parentUserId: "parent", name: "Grace Marie Anthony", firstName: "Grace", middleName: "Marie", lastName: "Anthony", email: "grace@example.test", phone: "+2348012345678", role: "parent", relationship: "Family friend", isPrimaryContact: true, portalState: "provisioned", addressMode: "different", addressOverride: "Retained override", effectiveAddress: "Retained override", addressSource: "different" },
  secondParent: { _id: "member-two", parentUserId: "parent-three", name: "Sam Anthony", firstName: "Sam", middleName: null, lastName: "Anthony", email: "sam@example.test", phone: null, role: "parent", relationship: "Father", isPrimaryContact: false, portalState: "not_provisioned", addressMode: "residential", addressOverride: null, effectiveAddress: "Shared address", addressSource: "residential" },
  staff: { _id: "member-staff", parentUserId: "staff-user", name: "Tiwa Adebayo", firstName: "Tiwa", middleName: null, lastName: "Adebayo", email: "tiwa@example.test", phone: null, role: "staff", relationship: null, isPrimaryContact: false, portalState: "provisioned", addressMode: null, addressOverride: null, effectiveAddress: null, addressSource: "legacy" },
}));
vi.mock("convex/react", () => ({
  useQuery: (reference: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(reference);
    if (name.endsWith(":getStudentFamilyProfile")) return { family: { _id: "family", name: "Anthony household", residentialAddress: "Shared address", studentCount: 2, parentCount: 3 }, parents: [mocks.parent, mocks.secondParent, mocks.staff],
      students: [{ _id: "student", studentName: "Synthetic Student", className: "Primary 4" }, { _id: "sibling", studentName: "Dara Anthony", className: "Nursery 2" }] };
    if (name.endsWith(":getPortalAccountState")) return { state: "provisioned", email: "grace@example.test" };
    if (name.endsWith(":searchParentContacts")) {
      mocks.search(args);
      return { page: [{ userId: "parent-two", displayName: "Stored Contact", email: "stored@example.test", portalState: "provisioned", households: [] }], isDone: mocks.contactsDone, continueCursor: "next-contact-page" };
    }
    if (name.endsWith(":getParentEmailReview")) return { matches: [{ userId: "parent-two", name: "Stored Contact", email: "stored@example.test", role: "parent", isArchived: false, families: [] }] };
    return undefined;
  },
  useMutation: (reference: FunctionReference<"mutation">) => {
    const name = getFunctionName(reference);
    if (name.endsWith(":updateStudentFamilyParentContact")) return mocks.edit;
    if (name.endsWith(":updateHousehold")) return mocks.household;
    if (name.endsWith(":removeStudentFamilyLink")) return mocks.remove;
    if (name.endsWith(":deleteUnusedParent")) return mocks.delete;
    if (name.endsWith(":upsertStudentFamilyLink")) return mocks.link;
    if (name.endsWith(":unlinkStudentFromFamily")) return mocks.unlinkStudent;
    return vi.fn();
  },
  useAction: () => mocks.action,
}));
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.unlinkStudent.mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.contactsDone = true; });
function mount(onNotice = vi.fn()) { return render(<StudentFamilyPanel studentId="student" studentName="Synthetic Student" onNotice={onNotice} />); }
const card = (name: string) => screen.getByRole("article", { name });
async function openLinkDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "Link a contact" }));
  return screen.getByRole("dialog", { name: "Link a contact" });
}

it("shows the household with siblings and edits its label/address only after confirming inheritance consequences", async () => {
  mount();
  const household = await screen.findByRole("region", { name: "Household" });
  expect(household).toHaveTextContent("Anthony household");
  expect(household).toHaveTextContent("Shared address");
  expect(within(household).getByRole("list", { name: "Other students in this household" })).toHaveTextContent("Dara Anthony · Nursery 2");
  expect(household).not.toHaveTextContent("Synthetic Student");
  fireEvent.click(within(household).getByRole("button", { name: "Edit household" }));
  const dialog = screen.getByRole("dialog", { name: "Edit household" });
  fireEvent.change(within(dialog).getByLabelText("Household label"), { target: { value: "Reviewed label" } });
  fireEvent.change(within(dialog).getByLabelText("Residential address"), { target: { value: "New common address" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Review household change" }));
  expect(screen.queryByRole("dialog", { name: "Edit household" })).not.toBeInTheDocument();
  expect(await screen.findByRole("dialog")).toHaveTextContent("Different-address overrides and identities remain unchanged.");
  expect(mocks.household).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save household" }));
  await waitFor(() => expect(mocks.household).toHaveBeenCalledWith({ familyId: "family", name: "Reviewed label", residentialAddress: "New common address", confirmed: true }));
  expect(mocks.edit).not.toHaveBeenCalled(); expect(mocks.action).not.toHaveBeenCalled();
});

it("shows one card per contact with readable addresses, portal state and a read-only staff identity", async () => {
  mount();
  const grace = await screen.findByRole("article", { name: "Grace Marie Anthony" });
  expect(grace).toHaveTextContent("Family friend");
  expect(grace).toHaveTextContent("Primary contact");
  expect(grace).toHaveTextContent("Retained override");
  expect(grace).toHaveTextContent("Access set up");
  const sam = card("Sam Anthony");
  expect(sam).toHaveTextContent("No phone added");
  expect(sam).toHaveTextContent("Uses the household address");
  expect(sam).toHaveTextContent("Not set up");
  const staff = card("Tiwa Adebayo");
  expect(staff).toHaveTextContent("Staff-linked");
  expect(staff).toHaveTextContent("No address added");
  expect(staff).toHaveTextContent("This contact uses a staff account. Edit their identity in Staff management.");
  expect(within(staff).queryByRole("button", { name: "Edit contact" })).not.toBeInTheDocument();
  expect(within(staff).queryByRole("button", { name: "Manage portal access" })).not.toBeInTheDocument();
  expect(within(staff).getByRole("button", { name: "Unlink contact" })).toBeInTheDocument();
  expect(screen.getByText("3 contacts for Synthetic’s household")).toBeInTheDocument();
  for (const raw of ["· residential", "· different", "· legacy"]) expect(document.body).not.toHaveTextContent(raw);
});

it("opens the existing portal credential controls from a contact card", async () => {
  mount();
  fireEvent.click(within(await screen.findByRole("article", { name: "Grace Marie Anthony" })).getByRole("button", { name: "Manage portal access" }));
  const dialog = screen.getByRole("dialog", { name: "Manage portal access" });
  expect(within(dialog).getByRole("button", { name: "Reset password" })).toBeEnabled();
  expect(within(dialog).getByLabelText("Temporary password")).toHaveValue("");
  expect(mocks.action).not.toHaveBeenCalled();
});

it("reopens middles/custom relationships/overrides and preserves them during an unrelated contact edit", async () => {
  mount();
  fireEvent.click(within(await screen.findByRole("article", { name: "Grace Marie Anthony" })).getByRole("button", { name: "Edit contact" }));
  const dialog = screen.getByRole("dialog", { name: "Edit contact" });
  expect(within(dialog).getByLabelText("Middle name (optional)")).toHaveValue("Marie");
  expect(within(dialog).getByLabelText("Custom relationship")).toHaveValue("Family friend");
  expect(within(dialog).getByLabelText("Different address")).toHaveValue("Retained override");
  fireEvent.change(within(dialog).getByLabelText("Phone"), { target: { value: "+2348098765432" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledOnce());
  const args = mocks.edit.mock.calls[0][0];
  expect(args).toMatchObject({ familyMemberId: "member", phone: "+2348098765432" });
  for (const field of ["firstName", "middleName", "lastName", "relationship", "addressMode", "addressOverride"]) expect(args[field]).toBeUndefined();
  expect(mocks.household).not.toHaveBeenCalled();
});

it("asks for explicit confirmation before replacing the household primary contact", async () => {
  mount();
  fireEvent.click(within(await screen.findByRole("article", { name: "Sam Anthony" })).getByRole("button", { name: "Edit contact" }));
  const dialog = screen.getByRole("dialog", { name: "Edit contact" });
  expect(within(dialog).queryByLabelText(/I confirm changing the primary contact/)).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByLabelText("Primary household contact"));
  const confirm = within(dialog).getByLabelText(/I confirm changing the primary contact/);
  expect(confirm).toBeRequired();
  fireEvent.click(confirm);
  fireEvent.click(within(dialog).getByRole("button", { name: "Save contact" }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith(expect.objectContaining({ familyMemberId: "member-two", isPrimaryContact: true, confirmPrimaryChange: true, confirmDuplicateEmail: false })));
});

it("reviews a matching email before saving an email change", async () => {
  mocks.edit.mockRejectedValueOnce(new Error("Please confirm the duplicate email before continuing"));
  mount();
  fireEvent.click(within(await screen.findByRole("article", { name: "Sam Anthony" })).getByRole("button", { name: "Edit contact" }));
  fireEvent.change(within(screen.getByRole("dialog", { name: "Edit contact" })).getByLabelText("Email"), { target: { value: "stored@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Save contact" }));
  const review = await screen.findByRole("dialog", { name: "Review the matching contact" });
  expect(screen.queryByRole("dialog", { name: "Edit contact" })).not.toBeInTheDocument();
  fireEvent.click(within(review).getByRole("button", { name: "Confirm email change" }));
  await waitFor(() => expect(mocks.edit).toHaveBeenLastCalledWith(expect.objectContaining({ email: "stored@example.test", confirmDuplicateEmail: true })));
});

it("resets matching-result pagination when the search field or text changes", async () => {
  mocks.contactsDone = false;
  mount();
  const dialog = await openLinkDialog();
  fireEvent.change(within(dialog).getByLabelText("Contact choice"), { target: { value: "existing" } });
  expect(mocks.search).toHaveBeenLastCalledWith({ search: "", searchField: "name", paginationOpts: { numItems: 20, cursor: null } });
  fireEvent.click(await within(dialog).findByRole("button", { name: "Next contact page" }));
  expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ paginationOpts: { numItems: 20, cursor: "next-contact-page" } }));
  fireEvent.change(within(dialog).getByLabelText("Search field"), { target: { value: "email" } });
  expect(mocks.search).toHaveBeenLastCalledWith({ search: "", searchField: "email", paginationOpts: { numItems: 20, cursor: null } });
  expect(within(dialog).getByText("Matches word prefixes, not text inside a word.")).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Next contact page" }));
  fireEvent.change(within(dialog).getByLabelText("Search contacts by email"), { target: { value: "stored" } });
  // Stale results and pagination controls stay hidden while the search input is debouncing.
  expect(within(dialog).queryByRole("button", { name: "Next contact page" })).not.toBeInTheDocument();
  expect(within(dialog).getByText("Loading contacts…")).toBeInTheDocument();
  await waitFor(() =>
    expect(mocks.search).toHaveBeenLastCalledWith({ search: "stored", searchField: "email", paginationOpts: { numItems: 20, cursor: null } }),
  );
  expect(mocks.link).not.toHaveBeenCalled();
  expect(mocks.edit).not.toHaveBeenCalled();
  expect(mocks.action).not.toHaveBeenCalled();
});

it("links an existing stored ID read-only and confirms a duplicate-link review", async () => {
  mocks.link.mockRejectedValueOnce(new Error("Review the duplicate-link details and confirm before linking"));
  mount();
  const dialog = await openLinkDialog();
  fireEvent.change(within(dialog).getByLabelText("Contact choice"), { target: { value: "existing" } });
  fireEvent.click(await within(dialog).findByRole("button", { name: /Stored Contact.*stored@example.test/ }));
  await within(dialog).findByText("Linking this contact will not change their details or reset their credentials.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Link contact" }));
  await waitFor(() => expect(mocks.link).toHaveBeenCalledWith(expect.objectContaining({ parentUserId: "parent-two", studentId: "student", isPrimaryContact: false, confirmDuplicateLink: false })));
  expect(mocks.link.mock.calls[0][0]).not.toHaveProperty("firstName");
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Review the matching contact" })).getByRole("button", { name: "Confirm link" }));
  await waitFor(() => expect(mocks.link).toHaveBeenLastCalledWith(expect.objectContaining({ parentUserId: "parent-two", confirmDuplicateLink: true })));
  expect(mocks.edit).not.toHaveBeenCalled(); expect(mocks.action).not.toHaveBeenCalled();
});

it("unlinks the student from the household only after a destructive confirmation", async () => {
  mount();
  fireEvent.click(within(await screen.findByRole("region", { name: "Household" })).getByRole("button", { name: "Unlink from household" }));
  const confirm = screen.getByRole("dialog", { name: "Unlink Synthetic from the household?" });
  expect(mocks.unlinkStudent).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole("button", { name: "Unlink from household" }));
  await waitFor(() => expect(mocks.unlinkStudent).toHaveBeenCalledWith({ studentId: "student" }));
  expect(mocks.remove).not.toHaveBeenCalled(); expect(mocks.delete).not.toHaveBeenCalled();
});

it("keeps unlink distinct from deletion and exposes retained-reference blockers", async () => {
  const notice = vi.fn(); mocks.delete.mockRejectedValueOnce(new Error("This record has retained references and cannot be deleted"));
  mount(notice);
  fireEvent.click(within(await screen.findByRole("article", { name: "Grace Marie Anthony" })).getByRole("button", { name: "Unlink contact" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Unlink Grace Marie Anthony?" })).getByRole("button", { name: "Unlink contact" }));
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ familyMemberId: "member" }));
  expect(mocks.delete).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Review unused parent record" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Delete unused parent record?" })).getByRole("button", { name: "Delete unused parent" }));
  await waitFor(() => expect(mocks.delete).toHaveBeenCalledWith({ parentUserId: "parent", confirmed: true }));
  expect(notice).toHaveBeenCalledWith(expect.objectContaining({ tone: "error", message: expect.stringMatching(/retained references/) }));
});
