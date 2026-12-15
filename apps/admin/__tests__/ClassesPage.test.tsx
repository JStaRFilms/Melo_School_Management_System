import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import ClassesPage from "../app/academic/classes/page";

const mutations = vi.hoisted(() => ({
  updateClass: vi.fn().mockResolvedValue(undefined),
  setClassSubjects: vi.fn().mockResolvedValue(undefined),
  other: vi.fn().mockResolvedValue(undefined),
}));

const subjects = [{ _id: "math", name: "Mathematics", code: "MTH" }];
const offerings = [{ _id: "offering", subjectId: "math", subjectName: "Mathematics", subjectCode: "MTH" }];
let classes = [
  { _id: "class-1", name: "Primary 1", gradeName: "Primary 1", level: "Primary", subjectNames: ["Mathematics"], studentCount: 0, createdAt: 0 },
  { _id: "class-2", name: "Primary 2", gradeName: "Primary 2", level: "Primary", subjectNames: ["Mathematics"], studentCount: 0, createdAt: 0 },
];
const empty: never[] = [];

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(query)) {
      case "functions/academic/academicSetup:listClasses": return classes;
      case "functions/academic/academicSetup:listSubjects": return subjects;
      case "functions/academic/academicSetup:getClassSubjects": return offerings;
      default: return empty;
    }
  },
  useMutation: (mutation: string) => {
    switch (mutation) {
      case "functions/academic/academicSetup:updateClass": return mutations.updateClass;
      case "functions/academic/academicSetup:setClassSubjects": return mutations.setClassSubjects;
      default: return mutations.other;
    }
  },
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "school" }, effectiveCapabilities: ["staff.list.view"] } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("can open another class after editing, saving, and closing the mobile editor", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("scrollTo", vi.fn());
  const { rerender } = render(<ClassesPage />);

  fireEvent.click(screen.getByRole("heading", { name: "Primary 1" }));
  act(() => vi.advanceTimersByTime(20));
  const sheet = screen.getByRole("dialog", { name: "Edit Class Record" });
  expect(within(sheet).getByText("1 Selected")).toBeInTheDocument();

  fireEvent.change(within(sheet).getByPlaceholderText("Grade Designation"), { target: { value: "Primary 1A" } });
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Save Blueprint Changes" }));
  });
  expect(mutations.updateClass).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school", classId: "class-1", gradeName: "Primary 1A" }));
  expect(mutations.setClassSubjects).toHaveBeenCalledWith({ schoolId: "school", classId: "class-1", subjectIds: ["math"] });

  classes = [
    { ...classes[0], name: "Primary 1A", gradeName: "Primary 1A" },
    classes[1],
  ];
  rerender(<ClassesPage />);

  fireEvent.click(within(sheet).getByRole("button", { name: "Close sheet" }));
  expect(screen.queryByText("Discard Unsaved Changes?")).not.toBeInTheDocument();
  expect(sheet).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(500));
  expect(sheet).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("heading", { name: "Primary 2" }));
  expect(screen.queryByText("Discard Unsaved Changes?")).not.toBeInTheDocument();
  const nextSheet = screen.getByRole("dialog", { name: "Edit Class Record" });
  expect(within(nextSheet).getByDisplayValue("Primary 2")).toBeInTheDocument();

  fireEvent.change(within(nextSheet).getByPlaceholderText("Grade Designation"), { target: { value: "Primary 3" } });
  fireEvent.click(within(nextSheet).getByRole("button", { name: "Close sheet" }));
  expect(screen.getByText("Discard Unsaved Changes?")).toBeInTheDocument();
});
