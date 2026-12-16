import { useSyncExternalStore } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import type { WorkspaceAccessSummary } from "@school/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatBillingMinor } from "../app/billing/utils";
import CollectionsPage from "../app/billing/collections/page";

type ReadyAccess = Extract<WorkspaceAccessSummary, { state: "ready" }>;
let effectiveCapabilities: ReadyAccess["effectiveCapabilities"];
let billingAuthorized: boolean;
const readyAccess = () => ({
  state: "ready", branch: { schoolId: "school", name: "School", slug: "school", status: "active" },
  membership: null, displayTitle: null, effectiveCapabilities,
  compatibility: { mode: "canonical", permissionManaged: true, legacyRole: "admin", legacyUserId: "staff",
    legacyDefaultSchoolId: "school", legacyIsSchoolAdmin: false, adminParity: "not_applicable" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
} satisfies ReadyAccess);
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: readyAccess() }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({
  useAdminNavigation: () => ({ pathname: "/billing/collections", access: readyAccess(), sections: [] }),
  useAdminSections: () => [{ href: "/billing/collections" }, ...(billingAuthorized ? [{ href: "/billing", label: "Billing & Invoices" }] : [])],
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/billing/collections",
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(
    callback => {
      window.addEventListener("popstate", callback);
      return () => window.removeEventListener("popstate", callback);
    }, () => window.location.search)),
}));
const replaceState = window.history.replaceState.bind(window.history);

// Keep the real subscription hooks in the render. Stub the watch at the network boundary.
const client = new ConvexReactClient("https://collections.invalid");
const listeners = new Set<() => void>();
const readTerms = vi.fn();
const readPage = vi.fn();
const readClass = vi.fn();
vi.spyOn(client, "watchQuery").mockImplementation((...[query, args]) => ({
  localQueryResult: () => {
    const name = getFunctionName(query);
    if (name.endsWith(":getStudentRecordSummary")) return { name: "Ada Cole", admissionNumber: "123", className: "Primary 4", photoUrl: null, status: "active" };
    if (name.endsWith(":getStudentTermFees")) return { totals: { ...totals, termAndRegularBilledMinor: totals.subtotalMinor, pastDueBilledMinor: 0 }, invoices: [{ number: "INV-1", issuedAt: 1, billedMinor: 12500, dueMinor: 5500 }], payments: [] };
    return name.endsWith(":listCollectionTerms") ? readTerms() : name.endsWith(":getCollectionClass") ? readClass(args) : readPage(args);
  },
  onUpdate(callback) {
    listeners.add(callback);
    return () => { listeners.delete(callback); };
  },
  localQueryLogs: () => undefined,
  journal: () => undefined,
}));

function renderCollections() {
  return render(<ConvexProvider client={client}><CollectionsPage /></ConvexProvider>);
}

const funding = { family: 5000, sponsor: 2000, grant: 0, loan: 0, waiver: 1000, legacyUnattributed: 0 };
const totals = { subtotalMinor: 13500, expectedMinor: 12500, collectedMinor: 7000, unpaidMinor: 5500, discountMinor: 0, fundingMinor: funding };
const money = (value: number) => formatBillingMinor(value, "NGN").replace(/\s/g, " ");
const page = (rows: unknown[], next?: string) => ({ page: rows, isDone: next === undefined, continueCursor: next ?? "" });
const term = (termId: string, termName: string, active: boolean) => ({ sessionId: "session", sessionName: "2026/2027", termId, termName, active });

beforeEach(() => {
  effectiveCapabilities = ["finance.reports.view"];
  billingAuthorized = true;
  replaceState(null, "", "/billing/collections");
  vi.spyOn(window.history, "replaceState").mockImplementation((...args) => {
    replaceState(...args);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  readClass.mockReset().mockImplementation(({ classId }) => classId === "p4" ? { id: "p4", name: "Primary 4" } : classId === "p2" ? { id: "p2", name: "Primary 2" } : null);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  readTerms.mockReset().mockReturnValue({ currency: "NGN", terms: [term("second", "Second Term", false), term("first", "First Term", true)] });
  readPage.mockReset().mockImplementation(({ termId, classId }) => {
    if (termId === "second") return page([]);
    const student = (displayName: string) => classId ? { displayName, photoUrl: null } : null;
    const primary4 = [
      { ...totals, invoiceId: "bill", classId: "p4", className: "Primary 4", studentId: "student", student: student("Ada Cole") },
      { ...totals, invoiceId: "reduction", classId: "p4", className: "Primary 4", studentId: "reduced", student: student("Dara Nwosu"),
        subtotalMinor: 1000, expectedMinor: 0, collectedMinor: 0, unpaidMinor: 0,
        fundingMinor: { family: 0, sponsor: 0, grant: 0, loan: 0, waiver: 1000, legacyUnattributed: 0 } },
    ];
    const primary2 = { invoiceId: "other", classId: "p2", className: "Primary 2", studentId: "other-student", student: student("Bola"),
      subtotalMinor: 500, expectedMinor: 500, collectedMinor: 0, unpaidMinor: 500, discountMinor: 0,
      fundingMinor: { ...funding, family: 0, sponsor: 0, waiver: 0 } };
    return page(classId === "p4" ? primary4 : classId === "p2" ? [primary2] : [...primary4, primary2]);
  });
});

afterEach(() => { vi.mocked(window.history.replaceState).mockRestore(); });

it.each([true, false])("shows the header action only when Billing is authorized (%s), even if totals fail", (authorized) => {
  billingAuthorized = authorized;
  readPage.mockImplementationOnce(() => { throw new Error("Unavailable"); });
  renderCollections();
  expect(screen.getByRole("heading", { name: "Collections" })).toBeVisible();
  const billing = screen.queryByRole("link", { name: "Billing & Invoices" });
  if (authorized) {
    expect(billing).toHaveAttribute("href", "/billing");
    expect(billing?.closest("header")).toContainElement(screen.getByRole("heading", { name: "Collections" }));
  } else expect(billing).not.toBeInTheDocument();
  expect(window.location.pathname).toBe("/billing/collections");
});

it("opens the active term, then drills into a class and separates sponsor payments from waivers", () => {
  renderCollections();
  expect(screen.getByRole("combobox", { name: "Term" })).toHaveValue("first");
  expect(within(screen.getByRole("region", { name: "Term totals" })).getByText(money(6000))).toBeVisible();
  expect(screen.getByRole("progressbar", { name: "Primary 4 fees collected" })).toHaveAttribute("value", "56");
  expect(readPage).not.toHaveBeenCalledWith(expect.objectContaining({ classId: expect.anything() }));
  const classes = within(screen.getByRole("region", { name: "Collections by class" })).getAllByRole("button");
  expect(classes[0]).toHaveAccessibleName(/Primary 4/);
  expect(within(classes[0]).getByText("2 students billed")).toBeVisible();
  fireEvent.click(classes[0]);
  readPage.mockClear();
  act(() => listeners.forEach(callback => callback()));
  expect(readPage).not.toHaveBeenCalledWith(expect.objectContaining({ classId: undefined }));
  expect(screen.getByRole("button", { name: "All classes" })).toHaveFocus();
  expect(screen.getByText("School · First Term · 2026/2027")).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Term" })).not.toBeInTheDocument();
  expect(screen.getAllByText("Primary 4")).toHaveLength(1);
  expect(screen.getByRole("button", { name: /Dara Nwosu.*Fully reduced/i })).toBeVisible();
  expect(readPage).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school", sessionId: "session", termId: "first", currency: "NGN", classId: "p4" }));
  const trigger = screen.getByRole("button", { name: /Ada Cole.*Part-paid/i });
  fireEvent.click(trigger);
  const inspector = within(screen.getByRole("dialog", { name: "Student profile" }));
  expect(inspector.getByText("Ada Cole")).toBeVisible();
  expect(inspector.queryByRole("link", { name: /Ada Cole/ })).not.toBeInTheDocument();
  expect(within(inspector.getByRole("region", { name: "Payments applied" })).getByText(money(2000))).toBeVisible();
  const reductions = within(inspector.getByRole("region", { name: "Fees and reductions" }));
  expect(reductions.getByText(money(-1000))).toBeVisible();
  expect(reductions.getByText(money(13500))).toBeVisible();
  fireEvent.click(inspector.getByRole("button", { name: "Close" }));
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Primary 4", level: 1 })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "All classes" }));
  expect(screen.getByRole("button", { name: /Primary 4/ })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: /Primary 2/ }));
  expect(screen.getByRole("button", { name: /Bola.*Unpaid/i })).toBeVisible();
  expect(screen.queryByText("Ada Cole")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "All classes" }));
  const picker = screen.getByRole("combobox", { name: "Term" });
  picker.focus();
  readPage.mockClear();
  fireEvent.change(screen.getByRole("combobox", { name: "Term" }), { target: { value: "second" } });
  expect(picker).toHaveFocus();
  expect(screen.getByText("No invoices issued for this term")).toBeVisible();
  expect(readPage).not.toHaveBeenCalledWith(expect.objectContaining({ classId: expect.anything() }));
  expect(screen.queryByText("Ada Cole")).not.toBeInTheDocument();
});

it.each(["enrollment.intakes.manage", "academic.report_cards.preview"] as const)("links the student name to the profile with the selected class and term for %s", capability => {
  effectiveCapabilities = ["finance.reports.view", capability];
  renderCollections();
  fireEvent.click(screen.getByRole("button", { name: /Primary 4/ }));
  fireEvent.click(screen.getByRole("button", { name: /Ada Cole.*Part-paid/i }));
  const inspector = within(screen.getByRole("dialog", { name: "Student profile" }));
  expect(inspector.getByRole("tab", { name: "Fees", selected: true })).toBeVisible();
  expect(inspector.getByRole("link", { name: "Ada Cole, student profile" })).toHaveAttribute(
    "href", "/admin/records/student?schoolId=school&studentId=student&classId=p4&sessionId=session&termId=first&tab=fees",
  );
});

it("hands off the class and term to Billing only for issuers and restores focus on return", () => {
  const { rerender } = renderCollections();
  fireEvent.click(screen.getByRole("button", { name: /Primary 4/ }));
  expect(screen.queryByRole("link", { name: /Create one-off bill/ })).not.toBeInTheDocument();
  effectiveCapabilities.push("finance.invoices.issue");
  rerender(<ConvexProvider client={client}><CollectionsPage /></ConvexProvider>);
  expect(screen.getByRole("link", { name: /Create one-off bill/ })).toHaveAttribute("href",
    "/billing?schoolId=school&classId=p4&sessionId=session&termId=first&from=collections&oneOff=1");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.history.replaceState(null, "", "/billing/collections?schoolId=school&classId=p4&sessionId=session&termId=first&focus=oneOffBill"));
  expect(screen.getByRole("link", { name: /Create one-off bill/ })).toHaveFocus();
});

it("does not show zero totals when the term is loading or unavailable", () => {
  readPage.mockReturnValue(undefined);
  renderCollections();
  expect(screen.getByRole("status")).toHaveTextContent("Loading collections");
  expect(screen.queryByText("Outstanding")).not.toBeInTheDocument();
  readPage.mockImplementation(({ termId }) => {
    if (termId === "second") return page([]);
    throw new Error("Unavailable");
  });
  act(() => { listeners.forEach(callback => callback()); });
  expect(screen.getByRole("alert")).toHaveTextContent("Totals unavailable for this term");
  expect(screen.queryByText("Outstanding")).not.toBeInTheDocument();
  readPage.mockReturnValue(page([]));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("combobox", { name: "Term" })).toHaveValue("first");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText("No invoices issued for this term")).toBeVisible();
});

it("keeps focus on All classes when the class read fails and can retry the class in place", () => {
  const initial = readPage.getMockImplementation();
  if (!initial) throw new Error("Missing Collections fixture");
  renderCollections();
  fireEvent.click(screen.getByRole("button", { name: /Primary 4/ }));
  const back = screen.getByRole("button", { name: "All classes" });
  expect(back).toHaveFocus();

  readPage.mockImplementation((args) => {
    if (args.classId === "p4") throw new Error("Unavailable");
    return initial(args);
  });
  act(() => { listeners.forEach(callback => callback()); });
  expect(screen.getByRole("alert")).toHaveTextContent("Student balances unavailable");
  expect(screen.getByRole("button", { name: "All classes" })).toBe(back);
  expect(back).toHaveFocus();

  readPage.mockImplementation(initial);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("button", { name: "All classes" })).toBe(back);
  expect(screen.getByRole("button", { name: /Ada Cole.*Part-paid/i })).toBeVisible();
});

it("loads beyond 750 invoices and through an empty page before showing totals", () => {
  let finalReady = false;
  readPage.mockImplementation(({ classId, paginationOpts }) => {
    const index = Number(paginationOpts.cursor ?? 0);
    if (index === 16 && !finalReady) return undefined;
    if (index === 15) return page([], "16");
    const count = index < 15 ? 50 : 5;
    const rows = Array.from({ length: count }, (_, i) => ({
      ...totals, invoiceId: `${index}:${i}`, classId: "p4", className: "Primary 4", studentId: "student",
      student: classId ? { displayName: "Ada Cole", photoUrl: null } : null,
    }));
    return page(rows, index < 15 ? String(index + 1) : undefined);
  });

  renderCollections();
  expect(readPage).toHaveBeenCalledWith(expect.objectContaining({ paginationOpts: expect.objectContaining({ cursor: "16" }) }));
  expect(screen.getByRole("status")).toHaveTextContent("Loading collections");
  expect(screen.queryByRole("region", { name: "Term totals" })).not.toBeInTheDocument();

  finalReady = true;
  act(() => { listeners.forEach(callback => callback()); });
  const expected = money(totals.unpaidMinor * 755);
  expect(within(screen.getByRole("region", { name: "Term totals" })).getByText(expected)).toBeVisible();
  expect(screen.getByText("1 student billed")).toBeVisible();

  finalReady = false;
  fireEvent.click(screen.getByRole("button", { name: /Primary 4/ }));
  expect(screen.getByRole("status")).toHaveTextContent("Loading student balances");
  expect(screen.queryByRole("region", { name: "Primary 4 totals" })).not.toBeInTheDocument();
  finalReady = true;
  act(() => { listeners.forEach(callback => callback()); });
  expect(within(screen.getByRole("region", { name: "Primary 4 totals" })).getByText(expected)).toBeVisible();
  expect(screen.getByRole("button", { name: /Ada Cole.*Part-paid/i })).toBeVisible();
});

it("updates the open class and inspector after a rename, then focuses the term picker if the class is gone", () => {
  const initial = readPage.getMockImplementation();
  if (!initial) throw new Error("Missing Collections fixture");
  renderCollections();
  fireEvent.click(screen.getByRole("button", { name: /Primary 4/ }));
  fireEvent.click(screen.getByRole("button", { name: /Ada Cole.*Part-paid/i }));
  readClass.mockReturnValue({ id: "p4", name: "Year 4" });
  act(() => { listeners.forEach(callback => callback()); });
  expect(screen.getByRole("heading", { level: 1, name: "Year 4" })).toBeVisible();
  const dialog = screen.getByRole("dialog", { name: "Student profile" });
  expect(within(dialog).getByText("123 · Year 4")).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

  readPage.mockReturnValue(page([]));
  act(() => { listeners.forEach(callback => callback()); });
  fireEvent.click(screen.getByRole("button", { name: "All classes" }));
  expect(screen.getByRole("combobox", { name: "Term" })).toHaveFocus();
});


it("opens a directly linked class and term, even if no invoices were issued", () => {
  replaceState(null, "", "/billing/collections?schoolId=school&sessionId=session&termId=second&classId=p4");
  renderCollections();
  expect(screen.getByRole("heading", { level: 1, name: "Primary 4" })).toBeVisible();
  expect(readPage).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "session", termId: "second", classId: "p4" }));
  expect(screen.queryByRole("region", { name: "Term totals" })).not.toBeInTheDocument();
});

it.each([
  "schoolId=other&sessionId=session&termId=first&classId=p4",
  "schoolId=school&sessionId=wrong&termId=first&classId=p4",
  "schoolId=school&sessionId=session&termId=gone&classId=p4",
  "schoolId=school&sessionId=session&termId=first&classId=gone",
])("prompts instead of substituting records for an invalid context: %s", params => {
  replaceState(null, "", `/billing/collections?${params}`);
  renderCollections();
  expect(screen.getByRole("link", { name: "Choose a new selection" })).toHaveAttribute("href", "/billing/collections");
  expect(readPage).not.toHaveBeenCalled();
});
