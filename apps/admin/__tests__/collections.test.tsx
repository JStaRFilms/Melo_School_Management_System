import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import { formatBillingMinor } from "../app/billing/utils";
import CollectionsPage from "../app/billing/collections/page";

vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "school" } } }) }));

// Keep the real subscription hooks in the render. Stub the watch at the network boundary.
const client = new ConvexReactClient("https://collections.invalid");
const listeners = new Set<() => void>();
const readTerms = vi.fn();
const readOverview = vi.fn();
vi.spyOn(client, "watchQuery").mockImplementation((...[query, args]) => ({
  localQueryResult: () => getFunctionName(query) === "functions/billingCollections:listCollectionTerms" ? readTerms() : readOverview(args),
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
const term = (termId: string, termName: string, active: boolean) => ({ sessionId: "session", sessionName: "2026/2027", termId, termName, active });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  readTerms.mockReset().mockReturnValue({ currency: "NGN", terms: [term("second", "Second Term", false), term("first", "First Term", true)] });
  readOverview.mockReset().mockImplementation(({ termId, classId }) => ({
    totals,
    classes: termId === "second" ? [] : [
      { ...totals, classId: "p2", className: "Primary 2", unpaidMinor: 500 },
      { ...totals, classId: "p4", className: "Primary 4", studentCount: 2 },
    ],
    students: classId ? [
      { ...totals, studentId: "student", displayName: "Ada Cole", photoUrl: null, status: "part_paid" },
      { ...totals, studentId: "reduced", displayName: "Dara Nwosu", photoUrl: null, status: "paid", expectedMinor: 0, collectedMinor: 0, unpaidMinor: 0,
        fundingMinor: { family: 0, sponsor: 0, grant: 0, loan: 0, waiver: 1000, legacyUnattributed: 0 } },
    ] : [],
  }));
});

it("opens the active term, then drills into a class and separates sponsor payments from waivers", () => {
  renderCollections();
  expect(screen.getByRole("combobox", { name: "Term" })).toHaveValue("first");
  expect(within(screen.getByRole("region", { name: "Term totals" })).getByText(money(5500))).toBeVisible();
  expect(screen.getByRole("progressbar", { name: "Primary 4 fees collected" })).toHaveAttribute("value", "56");
  expect(readOverview).not.toHaveBeenCalledWith(expect.objectContaining({ classId: expect.anything() }));
  const classes = within(screen.getByRole("region", { name: "Collections by class" })).getAllByRole("button");
  expect(classes[0]).toHaveAccessibleName(/Primary 4/);
  expect(within(classes[0]).getByText("2 students billed")).toBeVisible();
  fireEvent.click(classes[0]);
  expect(screen.getByRole("button", { name: "All classes" })).toHaveFocus();
  expect(screen.getByRole("button", { name: /Dara Nwosu.*Fully reduced/i })).toBeVisible();
  expect(readOverview).toHaveBeenCalledWith({ schoolId: "school", sessionId: "session", termId: "first", currency: "NGN", classId: "p4" });
  fireEvent.click(screen.getByRole("button", { name: /Ada Cole.*Part-paid/i }));
  const inspector = within(screen.getByRole("dialog", { name: "Student balance" }));
  expect(inspector.getByText("Ada Cole")).toBeVisible();
  expect(within(inspector.getByRole("region", { name: "Payments applied" })).getByText(money(2000))).toBeVisible();
  const reductions = within(inspector.getByRole("region", { name: "Fees and reductions" }));
  expect(reductions.getByText(money(-1000))).toBeVisible();
  expect(reductions.getByText(money(13500))).toBeVisible();
  fireEvent.click(inspector.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Primary 4", level: 1 })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "All classes" }));
  expect(screen.getByRole("button", { name: /Primary 4/ })).toHaveFocus();
  readOverview.mockClear();
  fireEvent.change(screen.getByRole("combobox", { name: "Term" }), { target: { value: "second" } });
  expect(screen.getByText("No invoices issued for this term")).toBeVisible();
  expect(readOverview).not.toHaveBeenCalledWith(expect.objectContaining({ classId: expect.anything() }));
  expect(screen.queryByText("Ada Cole")).not.toBeInTheDocument();
});

it("does not show zero totals when the term is loading or unavailable", () => {
  readOverview.mockReturnValue(undefined);
  renderCollections();
  expect(screen.getByRole("status")).toHaveTextContent("Loading collections");
  expect(screen.queryByText("Outstanding")).not.toBeInTheDocument();
  readOverview.mockImplementation(() => { throw new Error("Unavailable"); });
  act(() => { listeners.forEach(callback => callback()); });
  expect(screen.getByRole("alert")).toHaveTextContent("Totals unavailable for this term");
  expect(screen.getByRole("combobox", { name: "Term" })).toBeVisible();
  expect(screen.queryByText("Outstanding")).not.toBeInTheDocument();
});
