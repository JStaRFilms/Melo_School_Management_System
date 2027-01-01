import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { StudentQuickDrawer } from "../app/admin/records/StudentQuickDrawer";
import { RecordProfile } from "../app/admin/records/RecordProfile";

const mocks = vi.hoisted(() => ({ capabilities: [] as string[], collections: true, query: vi.fn(), search: vi.fn(), push: vi.fn(), pathname: "", params: "" }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "branch", status: "active" },
  compatibility: { mode: "canonical", permissionManaged: true, legacyDefaultSchoolId: "branch", legacyUserId: "staff", legacyRole: "admin" }, effectiveCapabilities: mocks.capabilities } }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminSections: () => mocks.collections ? [{ href: "/billing/collections" }] : [] }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useSearchParams: () => new URLSearchParams(mocks.params), useRouter: () => ({ push: mocks.push }) }));
vi.mock("convex/react", () => ({ useQuery: (ref: string | FunctionReference<"query">, args: unknown) =>
  args === "skip" ? undefined : mocks.query((typeof ref === "string" ? ref : getFunctionName(ref)).split(":").at(-1), args), useQueries: mocks.search }));

const scope = { schoolId: "branch" as Id<"schools">, studentId: "student" as Id<"students"> };
const initialPeriod = { sessionId: "current", termId: "first", classId: "class" };
const reportHref = "/assessments/report-cards?schoolId=branch&sessionId=current&termId=first&classId=class&studentId=student&releaseKind=final";
const current = { sessionId: "current", sessionName: "2026/27", termId: "first", termName: "First Term", active: true };
const historical = { sessionId: "old", sessionName: "2025/26", termId: "second", termName: "Second Term", active: false };
const subject = (name: string) => ({ subjectId: name, subjectName: name, subjectCode: name.slice(0, 3), ca1: 20, ca2: 20, ca3: null,
  examScore: 50, total: 90, gradeLetter: "A", remark: "Excellent", isRecorded: true, calculationMode: "standalone" });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.capabilities = ["enrollment.intakes.manage", "academic.report_cards.preview", "finance.reports.view"];
  mocks.collections = true;
  mocks.push.mockReset();
  mocks.search.mockReset().mockImplementation(request => request.students ? {
    students: [{ studentId: "student", name: "Naya Kuro", admissionNumber: "JS-0412", classId: "class", className: "Primary 4" }],
  } : {});
  mocks.pathname = "/admin/records/student";
  mocks.params = "schoolId=branch&studentId=student&tab=results";
  window.history.replaceState(null, "", `/admin/records/student?${mocks.params}`);
  mocks.query.mockReset().mockImplementation((name: string, args: { sessionId?: string; termId?: string }) => {
    switch (name) {
      case "getStudentRecordSummary": return { name: "Naya Kuro", photoUrl: "https://example.test/naya.png", admissionNumber: "JS-0412", classId: "class",
        className: "Primary 4", status: "active", sessionId: "current", termId: "first" };
      case "getStudentProfile": return { enrollmentStatus: "active" };
      case "getFamilyRecordProfile": return { family: { name: "Kuro household" }, parents: [{ name: "Ada Kuro", email: "guardian@example.test", phone: "+2347000000000", isPrimaryContact: true, portalState: "provisioned" }] };
      case "getStudentEnrollmentHistory": return { page: [{ _id: "past", type: "placement_changed", className: "Primary 3", sessionName: "2025/26", recordedAt: 1 }] };
      case "getAdminSessions": return [{ id: "current", name: "2026/27" }, { id: "old", name: "2025/26" }];
      case "getTermsBySession": return [{ id: args.sessionId === "old" ? "second" : "first", name: args.sessionId === "old" ? "Second Term" : "First Term" }];
      case "getStudentRecordSubjects": return { subjects: Array.from({ length: 16 }, (_, i) => ({ id: `${i}`, name: `Subject ${i + 1}` })) };
      case "getStudentRecordResults": return { assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 0, examMax: 60 }, classId: "class", termName: "First Term", summary: { pendingSubjects: 0 },
        results: [subject("Mathematics"), subject("English")], certifiedAt: 1 };
      case "listCollectionTerms": return { currency: "NGN", terms: [current, historical] };
      case "getStudentTermFees": return { invoices: args.termId === "first" ? [{ id: "invoice", number: "INV-F1", className: "Primary 4", issuedAt: 1, billedMinor: 10000, dueMinor: 0 }] : [],
        payments: [{ id: "paid", reference: "RECEIPT-1", receivedAt: 1, amountMinor: 10000 }], totals: { unpaidMinor: 0, expectedMinor: 10000, subtotalMinor: 11500, termAndRegularBilledMinor: 9000, pastDueBilledMinor: 2500, discountMinor: 500, collectedMinor: 10000,
          fundingMinor: { family: 10000, sponsor: 0, grant: 0, loan: 0, waiver: 1000, legacyUnattributed: 0 } } };
      case "getStudentRecordAttendance": return { daysPresent: 12, note: null, gateEnabled: false, recent: [] };
      default: return undefined;
    }
  });
});

afterEach(cleanup);

it.each([["students", "/academic/students"], ["collections", "/billing/collections"], ["profile", "/admin/records/student"]] as const)(
  "carries the exact originating %s view to the family record", (view, pathname) => {
    mocks.pathname = pathname;
    mocks.params = view === "profile" ? "schoolId=branch&studentId=student&tab=overview" : "schoolId=branch&classId=class&termId=first";
    if (view === "profile") render(<RecordProfile kind="student" />);
    else {
      render(<StudentQuickDrawer {...scope} context={view} initialPeriod={initialPeriod} onClose={vi.fn()} />);
      if (view === "collections") fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    }
    const link = screen.getByRole("link", { name: "View family record" });
    expect(new URL(link.getAttribute("href") ?? "", window.location.origin).searchParams.get("returnTo"))
      .toBe(`${pathname}?${mocks.params}`);
  },
);

it.each([["students", "Overview"], ["collections", "Fees"], ["reports", "Academics"]] as const)("opens %s on %s and offers exactly one profile entry", (context, tab) => {
  render(<StudentQuickDrawer {...scope} context={context} initialPeriod={initialPeriod} onClose={vi.fn()} />);
  const drawer = within(screen.getByRole("dialog", { name: "Student profile" }));
  expect(drawer.getByRole("tab", { name: tab, selected: true })).toBeVisible();
  expect(drawer.getAllByRole("link").filter(link => link.getAttribute("href")?.startsWith("/admin/records/student?")).map(link => link.textContent)).toEqual(["Naya Kuro"]);
  expect(drawer.queryByText(/full profile|student 360/i)).not.toBeInTheDocument();
});

it("does not offer family, report, attendance, or profile access to a finance-only viewer", () => {
  mocks.capabilities = ["finance.reports.view"];
  const { rerender } = render(<StudentQuickDrawer {...scope} context="collections" onClose={vi.fn()} />);
  expect(screen.getAllByRole("tab").map(tab => tab.textContent)).toEqual(["Overview", "Fees"]);
  expect(screen.getByRole("heading", { name: "Naya Kuro" })).toBeVisible();
  expect(screen.queryByRole("link", { name: /Naya Kuro/ })).not.toBeInTheDocument();
  mocks.collections = false;
  rerender(<StudentQuickDrawer {...scope} context="collections" onClose={vi.fn()} />);
  expect(screen.getByRole("tab", { name: "Overview", selected: true })).toBeVisible();
  expect(screen.queryByRole("tab", { name: "Fees" })).not.toBeInTheDocument();
  expect(mocks.query.mock.calls.some(([name]) => name === "getFamilyRecordProfile" || name === "getStudentProfile")).toBe(false);
});

it("shows four subjects, expands inline, and links to the same report period and class", () => {
  mocks.capabilities = ["academic.report_cards.preview"];
  render(<StudentQuickDrawer {...scope} context="reports" initialPeriod={initialPeriod} report={{ href: reportHref }} onClose={vi.fn()} />);
  expect(screen.getAllByText(/^Subject \d+$/)).toHaveLength(4);
  fireEvent.click(screen.getByRole("button", { name: "See all 16 subjects" }));
  expect(screen.getAllByText(/^Subject \d+$/)).toHaveLength(16);
  expect(screen.getByRole("link", { name: "Open report" })).toHaveAttribute("href", reportHref);
  expect(mocks.query).toHaveBeenCalledWith("getStudentRecordResults", { ...scope, ...initialPeriod });
  const academics = screen.getByRole("tab", { name: "Academics", selected: true });
  academics.focus();
  fireEvent.keyDown(academics, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Attendance", selected: true })).toHaveFocus();
  expect(screen.getByText("12")).toBeVisible();
  expect(mocks.query).toHaveBeenCalledWith("getStudentRecordAttendance", { ...scope, sessionId: "current", termId: "first" });
  expect(screen.queryByText("Still due")).not.toBeInTheDocument();
});

it.each(["drawer", "full profile"])("shows the same bill breakdown in the %s", view => {
  if (view === "drawer") render(<StudentQuickDrawer {...scope} context="collections" initialPeriod={initialPeriod} onClose={vi.fn()} />);
  else {
    mocks.params = "schoolId=branch&studentId=student&tab=fees";
    render(<RecordProfile kind="student" />);
  }
  const breakdown = within(screen.getByRole("region", { name: "Fees and reductions" }));
  expect(breakdown.getAllByRole("term").map(item => item.textContent)).toEqual([
    "Term & regular bills", "Past-due bills", "Discounts", "Waivers", "Net billed",
  ]);
  expect(breakdown.getAllByRole("definition").map(item => item.textContent)).toEqual(["₦90", "₦25", "-₦5", "-₦10", "₦100"]);
});

it("clears the fee term on session change and distinguishes no fees from a zero balance", () => {
  render(<StudentQuickDrawer {...scope} context="collections" initialPeriod={initialPeriod} onClose={vi.fn()} />);
  expect(within(screen.getByRole("region", { name: "Outstanding balance" })).getByText(/₦\s*0/)).toBeVisible();
  expect(screen.getByText(/INV-F1/)).toBeVisible();
  expect(screen.getByText(/RECEIPT-1/)).toBeVisible();
  mocks.query.mockClear();
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "old" } });
  expect(screen.getByLabelText("Term")).toHaveValue("");
  expect(mocks.query.mock.calls.some(([name]) => name === "getStudentTermFees")).toBe(false);
  expect(screen.queryByText(/RECEIPT-1/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Term"), { target: { value: "second" } });
  expect(screen.getByText("No issued fees for this term")).toBeVisible();
  expect(screen.queryByText("Still due")).not.toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith("getStudentTermFees", { ...scope, sessionId: "old", termId: "second", currency: "NGN" });
});

it("does not offer a linked guardian’s login or another contact’s number for copying", () => {
  const query = mocks.query.getMockImplementation();
  mocks.query.mockImplementation((name, args) => {
    if (name === "getStudentProfile") return { guardianPhone: "+2347000000000", enrollmentStatus: "active" };
    if (name === "getFamilyRecordProfile") return { parents: [{ name: "Ada Kuro", phone: null, email: "login@parents.local", isPrimaryContact: true }] };
    return query?.(name, args);
  });
  render(<StudentQuickDrawer {...scope} context="students" onClose={vi.fn()} />);
  expect(screen.getByText("Ada Kuro")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Copy (email|phone)/i })).not.toBeInTheDocument();
});

it("keeps the drawer usable when a tab read throws", () => {
  const query = mocks.query.getMockImplementation();
  mocks.query.mockImplementation((name, args) => {
    if (name === "getStudentTermFees") throw new Error("Unavailable");
    return query?.(name, args);
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(<StudentQuickDrawer {...scope} context="collections" onClose={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load fees");
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect(screen.getByText("Ada Kuro")).toBeVisible();
  } finally { errors.mockRestore(); }
});

it("shows searchable score rows and the inline badge to report-only staff without reading private enrollment details", () => {
  mocks.capabilities = ["academic.report_cards.preview"];
  render(<RecordProfile kind="student" />);
  const heading = screen.getByRole("heading", { name: "Naya Kuro", level: 1 });
  expect(heading.parentElement).toHaveTextContent("Active");
  expect(screen.getByText("JS-0412 · Primary 4")).toBeVisible();
  expect(within(screen.getByRole("table")).getByRole("rowheader", { name: "Mathematics" })).toBeVisible();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search subjects" }), { target: { value: "eng" } });
  expect(screen.queryByRole("rowheader", { name: "Mathematics" })).not.toBeInTheDocument();
  expect(screen.getByRole("rowheader", { name: "English" })).toBeVisible();
  expect(screen.queryByText(/student 360/i)).not.toBeInTheDocument();
  expect(mocks.query.mock.calls.some(([name]) => name === "getFamilyRecordProfile" || name === "getStudentProfile")).toBe(false);
});

it("searches the active branch when no student is selected and keeps the requested tab", async () => {
  mocks.params = "tab=fees";
  render(<RecordProfile kind="student" />);
  expect(screen.getByRole("heading", { name: "Choose a student" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Open Students overview" })).toHaveAttribute("href", "/academic/students");
  expect(mocks.query).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("searchbox", { name: "Quick student search" }), { target: { value: "JS-0412" } });
  fireEvent.click(await screen.findByRole("button", { name: /Naya Kuro/ }));
  expect(mocks.search).toHaveBeenCalledWith({ students: { query: expect.anything(), args: { schoolId: "branch", search: "JS-0412" } } });
  expect(mocks.push).toHaveBeenCalledWith("/admin/records/student?studentId=student&tab=fees");
});

it("lets report-only staff search without showing the unavailable Students link", () => {
  mocks.params = "";
  mocks.capabilities = ["academic.report_cards.preview"];
  render(<RecordProfile kind="student" />);
  expect(screen.getByRole("searchbox", { name: "Quick student search" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Open Students overview" })).not.toBeInTheDocument();
});

it("remembers a cleared fee term in the full profile URL", () => {
  mocks.params = "schoolId=branch&studentId=student&tab=fees";
  window.history.replaceState(null, "", `/admin/records/student?${mocks.params}`);
  const view = render(<RecordProfile kind="student" />);
  expect(screen.getByLabelText("Term")).toHaveValue("first");
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "old" } });
  const updated = new URLSearchParams(window.location.search);
  expect(updated.get("sessionId")).toBe("old");
  expect(updated.get("termId")).toBe("");
  mocks.params = updated.toString();
  view.rerender(<RecordProfile kind="student" />);
  expect(screen.getByLabelText("Term")).toHaveValue("");
  expect(screen.queryByText("Still due")).not.toBeInTheDocument();
});

it("does not widen the full profile route to finance-only viewers", () => {
  mocks.capabilities = ["finance.reports.view"];
  render(<RecordProfile kind="student" />);
  expect(screen.getByText("This profile isn’t available to your account.")).toBeVisible();
  expect(mocks.query).not.toHaveBeenCalled();
});
