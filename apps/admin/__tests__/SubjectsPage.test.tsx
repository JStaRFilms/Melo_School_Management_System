import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SubjectsPage from "../app/academic/subjects/page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(), create: vi.fn(), update: vi.fn(), archive: vi.fn(), success: vi.fn(), error: vi.fn(),
}));
const agriculture = { _id: "agriculture", name: "Agricultural Science and Food Production", code: "AGR", createdAt: 1767225600000 };
const computing = { _id: "computing", name: "Computer Studies", code: "CMP", createdAt: 1767225600000 };

vi.mock("@/useActiveBranch", () => ({ useActiveBranch: () => ({ activeBranchId: "school" }) }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success, error: mocks.error } }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => mocks.list(getFunctionName(ref), args),
  useMutation: (ref: FunctionReference<"mutation">) => {
    switch (getFunctionName(ref).split(":").at(-1)) {
      case "createSubject": return mocks.create;
      case "updateSubject": return mocks.update;
      case "archiveSubject": return mocks.archive;
      default: throw new Error(`Unexpected mutation: ${getFunctionName(ref)}`);
    }
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("innerWidth", 1440);
  mocks.list.mockReturnValue([agriculture, computing]);
  mocks.create.mockResolvedValue("mathematics");
  mocks.update.mockResolvedValue(null);
  mocks.archive.mockResolvedValue(null);
});
afterEach(() => { vi.unstubAllGlobals(); });

it("shows full subject names and filters by name or code", () => {
  render(<SubjectsPage />);
  const catalogue = within(screen.getByRole("region", { name: "Subjects" }));
  expect(catalogue.getByRole("heading", { name: agriculture.name })).toBeVisible();
  expect(catalogue.getByText(agriculture.code)).toBeVisible();
  expect(mocks.list).toHaveBeenCalledWith("functions/academic/academicSetup:listSubjects", { schoolId: "school" });

  const search = catalogue.getByRole("searchbox", { name: "Search subjects" });
  fireEvent.change(search, { target: { value: "  cmp " } });
  expect(catalogue.getByRole("heading", { name: computing.name })).toBeVisible();
  expect(catalogue.queryByRole("heading", { name: agriculture.name })).not.toBeInTheDocument();
  fireEvent.change(search, { target: { value: "food production" } });
  expect(catalogue.getByRole("heading", { name: agriculture.name })).toBeVisible();
  expect(catalogue.queryByRole("heading", { name: computing.name })).not.toBeInTheDocument();
  fireEvent.change(search, { target: { value: "unknown" } });
  expect(catalogue.getByText("No subjects match your search.")).toBeVisible();
});

it("adds a subject and only clears the form after the server confirms the write", async () => {
  mocks.create.mockRejectedValueOnce(new Error("Offline"));
  render(<SubjectsPage />);
  const form = within(screen.getByRole("region", { name: "Add subject" }));
  const add = form.getByRole("button", { name: "Add subject" });
  expect(add).toBeDisabled();
  expect(add).toHaveClass("disabled:bg-ui-surface-subtle", "disabled:text-ui-fg-muted");
  fireEvent.change(form.getByLabelText("Subject name"), { target: { value: "Mathematics" } });
  fireEvent.change(form.getByLabelText("Subject code"), { target: { value: "mat" } });
  fireEvent.click(add);
  await waitFor(() => expect(mocks.error).toHaveBeenCalled());
  expect(mocks.success).not.toHaveBeenCalled();
  expect(form.getByLabelText("Subject name")).toHaveValue("Mathematics");
  expect(form.getByLabelText("Subject code")).toHaveValue("MAT");

  fireEvent.click(add);
  await waitFor(() => expect(form.getByLabelText("Subject name")).toHaveValue(""));
  expect(mocks.create).toHaveBeenLastCalledWith({ schoolId: "school", name: "Mathematics", code: "MAT" });
  expect(mocks.success).toHaveBeenCalledWith("Subject added");
});

it("edits the selected subject in the desktop panel", async () => {
  const { rerender } = render(<SubjectsPage />);
  fireEvent.click(screen.getByRole("button", { name: `Edit ${agriculture.name}` }));
  const editor = within(screen.getByRole("region", { name: "Edit subject" }));
  const save = editor.getByRole("button", { name: "Save changes" });
  expect(save).toBeDisabled();
  const name = "Agricultural and Food Sciences";
  fireEvent.change(editor.getByLabelText("Subject name"), { target: { value: name } });
  fireEvent.click(save);
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Subject details saved"));
  expect(mocks.update).toHaveBeenCalledWith({ schoolId: "school", subjectId: agriculture._id, name, code: agriculture.code });

  mocks.list.mockReturnValue([{ ...agriculture, name }, computing]);
  rerender(<SubjectsPage />);
  expect(screen.getByRole("heading", { name })).toBeVisible();
  expect(save).toBeDisabled();
});

it("archives from the mobile editor only after confirmation", async () => {
  vi.stubGlobal("innerWidth", 390);
  const { rerender } = render(<SubjectsPage />);
  fireEvent.click(screen.getByRole("button", { name: `Edit ${agriculture.name}` }));
  const editor = within(screen.getByRole("dialog", { name: "Edit subject" }));
  expect(editor.getByLabelText("Subject name")).toHaveValue(agriculture.name);
  const archive = editor.getByRole("button", { name: "Archive subject" });
  const title = `Archive ${agriculture.name}?`;
  fireEvent.click(archive);
  fireEvent.click(within(screen.getByRole("dialog", { name: title })).getByRole("button", { name: "Cancel" }));
  expect(mocks.archive).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: title })).not.toBeInTheDocument();

  fireEvent.click(archive);
  fireEvent.click(within(screen.getByRole("dialog", { name: title })).getByRole("button", { name: "Archive subject" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).not.toBeInTheDocument());
  expect(mocks.archive).toHaveBeenCalledOnce();
  expect(mocks.archive).toHaveBeenCalledWith({ schoolId: "school", subjectId: agriculture._id });
  mocks.list.mockReturnValue([computing]);
  rerender(<SubjectsPage />);
  expect(screen.queryByRole("heading", { name: agriculture.name })).not.toBeInTheDocument();
});
