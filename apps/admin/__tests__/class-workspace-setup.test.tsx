import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import { DepartureGuardProvider } from "@school/shared/drafts";
import ClassesPage from "../app/academic/classes/page";
import TimetablePage from "../app/academic/timetable/page";

const mocks = vi.hoisted(() => ({
  params: "", path: "/academic/classes", query: vi.fn(), replace: vi.fn(), mutation: vi.fn(),
}));
const access = {
  state: "ready", branch: { schoolId: "school", name: "School", status: "active" },
  membership: { membershipId: "member" }, compatibility: { mode: "canonical", permissionManaged: true },
  effectiveCapabilities: ["academic.classes.manage", "academic.timetables.manage"],
};
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: access }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminNavigation: () => ({ access, pathname: mocks.path, sections: [
  { href: "/academic/timetable", label: "Timetable & Cover", classContext: 6 },
  { href: "/academic/classes", label: "Classes", classContext: 7 },
] }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.params), useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => mocks.query(getFunctionName(ref).split(":").at(-1), args),
  useMutation: () => mocks.mutation,
  usePaginatedQuery: () => ({ status: "Exhausted", results: [] }),
  useQueries: () => ({}),
}));
vi.mock("../app/academic/classes/components/ClassEditForm", () => ({ ClassEditForm: ({ classDoc }: { classDoc: { name: string } }) => <p>Editing {classDoc.name}</p> }));
vi.mock("../app/academic/classes/components/ClassCreationForm", () => ({ ClassCreationForm: () => null }));

const classes = [
  { _id: "first", name: "Primary 1", level: "Primary", subjectNames: [], studentCount: 0 },
  { _id: "selected", name: "Primary 4", level: "Primary", subjectNames: [], studentCount: 0 },
];
const link = "schoolId=school&classId=selected&sessionId=session&termId=term";
beforeEach(() => {
  mocks.params = link;
  mocks.path = "/academic/classes";
  mocks.replace.mockReset();
  mocks.query.mockReset().mockImplementation((name: string, args: unknown) => {
    if (args === "skip") return undefined;
    switch (name) {
      case "listSessions": return [{ _id: "active", name: "Active session", isActive: true }, { _id: "session", name: "Previous session" }];
      case "listClasses": return classes;
      case "getTermsBySession": return [{ id: "term", name: "Third term" }];
      case "getTimetableOptions": return { classes: classes.map(row => ({ id: row._id, label: row.name })), timezone: "UTC", limits: { classes: false } };
      case "getTimetableClassPeriod": return args && typeof args === "object" && "selection" in args && JSON.stringify(args.selection).includes("other") ? null : {
        termId: "term", sessionId: "session", termName: "Third term", sessionName: "Previous session",
        startDate: Date.UTC(2025, 4, 5), endDate: Date.UTC(2025, 6, 25),
      };
      default: return [];
    }
  });
});

it("selects and opens the linked class in the requested session", async () => {
  render(<DepartureGuardProvider><ClassesPage /></DepartureGuardProvider>);
  expect(await screen.findByText("Editing Primary 4")).toBeVisible();
  expect(mocks.query).toHaveBeenCalledWith("listClasses", { schoolId: "school", sessionId: "session" });
  expect(mocks.query).toHaveBeenCalledWith("getClassSubjects", { schoolId: "school", classId: "selected" });
  const views = within(screen.getByRole("navigation", { name: "Class context views" }));
  expect(views.getByText("Classes")).toHaveAttribute("aria-current", "page");
  for (const shortcut of views.getAllByRole("link", { name: "Timetable & Cover" })) {
    expect(shortcut).toHaveAttribute("href", `/academic/timetable?${link}`);
  }
  expect(screen.getByRole("heading", { level: 1, name: "Primary 4" })).toBeVisible();
});

it("keeps class links reachable on a phone without opening the editor over them", async () => {
  vi.stubGlobal("innerWidth", 390);
  try {
    render(<DepartureGuardProvider><ClassesPage /></DepartureGuardProvider>);
    expect(await screen.findByRole("navigation", { name: "Class context views" })).toBeVisible();
    expect(screen.queryByText("Editing Primary 4")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit class" }));
    expect(await screen.findByText("Editing Primary 4")).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("opens the linked class and term in the timetable, keeping the period when the class changes", () => {
  mocks.path = "/academic/timetable";
  render(<TimetablePage />);
  expect(screen.getByLabelText("School date")).toHaveValue("2025-05-05");
  expect(screen.getByLabelText("Class")).toHaveValue("selected");
  expect(mocks.query).toHaveBeenCalledWith("getTimetableClassPeriod", { schoolId: "school", selection: { sessionId: "session", termId: "term" } });
  const views = within(screen.getByRole("navigation", { name: "Class context views" }));
  expect(views.getByText("Timetable & Cover")).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { level: 1, name: "Primary 4" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Class"), { target: { value: "first" } });
  const params = new URL(mocks.replace.mock.calls.at(-1)?.[0], window.location.href).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ schoolId: "school", classId: "first", sessionId: "session", termId: "term" });
});

it("keeps the class header and shortcuts when switching to By teacher", () => {
  mocks.path = "/academic/timetable";
  const { rerender } = render(<TimetablePage />);
  fireEvent.click(screen.getByRole("button", { name: "By teacher" }));
  const params = new URL(mocks.replace.mock.calls.at(-1)?.[0], window.location.href).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ view: "teacher", schoolId: "school", classId: "selected", sessionId: "session", termId: "term" });
  mocks.params = params.toString();
  rerender(<TimetablePage />);
  expect(screen.getByRole("heading", { level: 1, name: "Primary 4" })).toBeVisible();
  expect(screen.getByRole("navigation", { name: "Class context views" })).toBeVisible();
  expect(screen.getByRole("option", { name: "All teachers for this class" })).toBeVisible();
});

it.each([
  ["Classes", ClassesPage, "schoolId", "listClasses"],
  ["Classes", ClassesPage, "classId", "getClassSubjects"],
  ["Classes", ClassesPage, "sessionId", "getTermsBySession"],
  ["Classes", ClassesPage, "termId", "getClassSubjects"],
  ["Timetable", TimetablePage, "schoolId", "getTimetableOptions"],
  ["Timetable", TimetablePage, "classId", "getTimetableClassPeriod"],
  ["Timetable", TimetablePage, "sessionId", "listDaySlots"],
  ["Timetable", TimetablePage, "termId", "listDaySlots"],
] as const)("rejects an unavailable %s %s tuple without loading an unrelated class", (_route, Page, key, read) => {
  const params = new URLSearchParams(link);
  params.set(key, "other");
  mocks.params = params.toString();
  render(<DepartureGuardProvider><Page /></DepartureGuardProvider>);
  expect(screen.getByText(/isn’t available in your branch/)).toBeVisible();
  expect(mocks.query.mock.calls.some(([name, args]) => name === read && args !== "skip")).toBe(false);
});
