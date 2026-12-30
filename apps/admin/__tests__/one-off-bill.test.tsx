import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id, TableNames } from "@school/convex/_generated/dataModel";
import { OneOffBillDialog } from "../app/billing/components/OneOffBillDialog";
import { OneOffBillHistory } from "../app/billing/components/OneOffBillHistory";
import type { Bill, BillPeriod, BillRun, SaveReview } from "../app/billing/components/one-off-bill";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), save: vi.fn(), confirm: vi.fn(), advance: vi.fn(), roster: vi.fn(), loadMore: vi.fn(),
  history: vi.fn(), classes: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: unknown) => mocks.query(getFunctionName(ref), args) }),
  useMutation: (ref: FunctionReference<"mutation">) => ({
    "functions/billingRuns:saveBillingRunReview": mocks.save,
    "functions/billingRuns:confirmBillingRun": mocks.confirm,
    "functions/billingRuns:advanceBillingRun": mocks.advance,
  })[getFunctionName(ref)],
  usePaginatedQuery: (ref: FunctionReference<"query">, args: unknown) => getFunctionName(ref).endsWith(":listBillingRuns")
    ? mocks.history(args) : mocks.roster(args),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(ref).split(":").at(-1)) {
      case "listClasses": return mocks.classes(args);
      default: return [{ _id: "bank", status: "active", currency: "NGN", label: "Fees", accountNumber: "••4821" }];
    }
  },
}));

const id = <T extends TableNames,>(value: string) => value as Id<T>;
const period: BillPeriod = { schoolId: id("school"), sessionId: id("session"), termId: id("term"), sessionName: "2026/27", termName: "First Term" };
const students = [
  { studentId: id<"students">("ada"), name: "Ada Cole", admissionNumber: "A12" },
  { studentId: id<"students">("zuri"), name: "Zuri Okafor", admissionNumber: "Z63" },
  { studentId: id<"students">("lara"), name: "Lara Obi", admissionNumber: "L62" },
];
const classA = { classId: id<"classes">("classA"), name: "Primary 4" };
const classB = { classId: id<"classes">("classB"), name: "Primary 5" };
const bank = { bankName: "Sample Bank", accountName: "Fees", maskedAccountNumber: "••4821" };
const target = { schoolId: period.schoolId, runId: id<"billingRuns">("run") };
const readName = "functions/billingRuns:getBillingRun";
const scopeName = "functions/billing:getBillingClassContext";

function preview(bill: Bill) {
  const groups = bill.classes.map(group => ({ classId: group.classId, name: group.classId === classA.classId ? classA.name : classB.name,
    rows: group.studentIds.map(studentId => ({ studentId, name: students.find(student => student.studentId === studentId)?.name ?? "Student", conflict: null })),
    totalMinor: group.studentIds.length * 12505, count: group.studentIds.length, conflictCount: 0 }));
  const count = groups.reduce((sum, group) => sum + group.count, 0);
  return { reviewedVersion: "review-v1", name: bill.name, dueDate: bill.dueDate, lineItems: bill.lineItems, amountMinor: 12505,
    totalMinor: count * 12505, count, conflictCount: 0, classes: groups, bankTransferAccount: bank };
}
function fromSaved(bill: SaveReview): BillRun {
  const review = preview(bill);
  return { ...review, sessionId: bill.sessionId, termId: bill.termId, idempotencyKey: bill.idempotencyKey,
    ...target, savedAt: 1, confirmedAt: undefined, stopReason: undefined, nextStep: 0, pending: review.count, issued: 0, blocked: 0, state: "review",
    classes: review.classes.map(group => ({ ...group, pending: group.count, issued: 0, blocked: 0,
      rows: group.rows.map(({ studentId, name }) => ({ studentId, name, outcome: { status: "pending" } })) })) };
}
function ready(run: BillRun, nextStep = 0): BillRun {
  return { ...run, state: "ready", confirmedAt: 2, nextStep };
}
function completed(run: BillRun): BillRun {
  return { ...run, state: "finished", nextStep: run.nextStep + 1, pending: 0, issued: run.count,
    classes: run.classes.map(group => ({ ...group, pending: 0, issued: group.count,
      rows: group.rows.map(row => ({ ...row, outcome: { status: "issued", invoiceId: id(`invoice-${row.studentId}`) } })) })) };
}
const savedFixture = fromSaved({ ...period, name: "Science fair", dueDate: Date.UTC(2027, 0, 15),
  lineItems: [{ label: "Supplies", amountMinor: 12505, category: "activity" }], classes: [{ classId: classA.classId, studentIds: [students[0].studentId] }],
  reviewedVersion: "review-v1", idempotencyKey: "original-request" });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.resetAllMocks();
  mocks.classes.mockReturnValue([{ _id: classA.classId, name: classA.name }, { _id: classB.classId, name: classB.name }]);
  mocks.query.mockImplementation((_ref, bill: Bill) => Promise.resolve(preview(bill)));
  mocks.save.mockImplementation((bill: SaveReview) => Promise.resolve(fromSaved(bill)));
  mocks.roster.mockImplementation(args => ({ results: args === "skip" ? [] : args.classId === classA.classId ? students.slice(0, 2) : students.slice(2),
    status: "Exhausted", loadMore: mocks.loadMore }));
});

function openBill() {
  return render(<OneOffBillDialog period={period} schoolId={period.schoolId} connected onClose={vi.fn()} />);
}
function enterCharge() {
  fireEvent.change(screen.getByLabelText("Bill name"), { target: { value: "Science fair" } });
  fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2027-01-15" } });
  fireEvent.change(screen.getByLabelText("Item name"), { target: { value: "Supplies" } });
  fireEvent.change(screen.getByLabelText("Amount (₦)"), { target: { value: "125.05" } });
}
function selectAll(className: string) {
  fireEvent.click(screen.getByRole("checkbox", { name: `Select all enrolled students in ${className}` }));
}
function reviewBill() {
  enterCharge();
  fireEvent.click(screen.getByRole("button", { name: "Review bill" }));
}
async function confirmBill() {
  fireEvent.click(await screen.findByRole("checkbox", { name: /I checked the students/ }));
  fireEvent.click(screen.getByRole("button", { name: /Confirm and issue/ }));
}

it("selects across classes, preserves exclusions and search, and reviews the exact pairs and destination before one confirmation", async () => {
  const saved = () => fromSaved(mocks.save.mock.calls[0][0]);
  mocks.confirm.mockImplementation(async () => ready(saved()));
  mocks.advance.mockImplementation(async () => completed(ready(saved())));
  openBill();
  selectAll("Primary 4");
  fireEvent.click(screen.getByRole("checkbox", { name: /Ada Cole/ }));
  expect(screen.getByRole("checkbox", { name: /Select all enrolled students in Primary 4/ })).toBePartiallyChecked();
  fireEvent.click(screen.getByRole("button", { name: /Primary 5/ }));
  selectAll("Primary 5");
  fireEvent.change(screen.getByLabelText("Find students"), { target: { value: "Z63" } });
  expect(screen.queryByRole("checkbox", { name: /Lara Obi/ })).not.toBeInTheDocument();
  expect(screen.getByText("2 students selected · 2 classes")).toBeInTheDocument();
  reviewBill();
  const review = await screen.findByRole("dialog", { name: "Review one-off bill" });
  expect(within(review).getByRole("region", { name: "Exact recipients" })).toHaveTextContent("Lara Obi");
  expect(within(review).getByRole("region", { name: "Exact recipients" })).not.toHaveTextContent("Ada Cole");
  expect(within(review).getByText("Fees · Sample Bank ••4821")).toBeInTheDocument();
  expect(within(review).getByText("₦250.1")).toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(within(review).getByRole("button", { name: "Confirm and issue 2 bills" })).toBeDisabled();
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back to selection" }));
  fireEvent.click(screen.getByRole("button", { name: "Review bill" }));
  await screen.findByRole("dialog", { name: "Review one-off bill" });
  expect(mocks.query).toHaveBeenCalledTimes(2);
  expect(mocks.save).not.toHaveBeenCalled();
  await confirmBill();
  expect(await screen.findByRole("dialog", { name: "One-off bills issued" })).toHaveTextContent("No payment was recorded.");
  expect(mocks.save.mock.calls).toEqual([[expect.objectContaining({ classes: [
    { classId: classA.classId, studentIds: ["zuri"] }, { classId: classB.classId, studentIds: ["lara"] },
  ] })]]);
  expect(mocks.confirm.mock.calls).toEqual([[{ ...target, reviewedVersion: "review-v1" }]]);
  expect(mocks.advance.mock.calls).toEqual([[{ ...target, expectedStep: 0 }]]);
  const group = screen.getByText("Primary 4", { selector: "summary strong" }).closest("details");
  group?.setAttribute("open", "");
  expect(screen.getByRole("link", { name: "View issued invoice for Zuri Okafor" })).toHaveAttribute("href", "/billing?invoiceId=invoice-zuri");
});

it("requires a complete roster for all and an explicit resolution for overlapping enrolment", async () => {
  let done = false;
  mocks.roster.mockImplementation(args => ({ results: args === "skip" ? [] : [students[0]],
    status: done ? "Exhausted" : "CanLoadMore", loadMore: mocks.loadMore }));
  const { rerender } = openBill();
  expect(screen.getByRole("checkbox", { name: /Select all enrolled students in Primary 4/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Load more students" }));
  expect(mocks.loadMore).toHaveBeenCalledWith(25);
  done = true;
  rerender(<OneOffBillDialog period={period} schoolId={period.schoolId} connected onClose={vi.fn()} />);
  selectAll("Primary 4");
  fireEvent.click(screen.getByRole("button", { name: /Primary 5/ }));
  selectAll("Primary 5");
  enterCharge();
  expect(screen.getByRole("button", { name: "Review bill" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Use Primary 5 for Ada Cole" }));
  fireEvent.click(screen.getByRole("button", { name: "Review bill" }));
  await screen.findByRole("dialog", { name: "Review one-off bill" });
  expect(mocks.query).toHaveBeenCalledWith("functions/billingRuns:previewBillingRun", expect.objectContaining({ classes: [{ classId: classB.classId, studentIds: ["ada"] }] }));
});

it.each([200, 1])("enforces recipient and class limits without splitting (%i students in the first class)", firstSize => {
  const groups = Array.from({ length: 11 }, (_, i) => ({ _id: `group-${i}`, name: `Class ${i + 1}` }));
  mocks.classes.mockReturnValue(groups);
  mocks.roster.mockImplementation(args => ({ results: args === "skip" ? [] : Array.from({ length: args.classId === groups[0]._id ? firstSize : 1 }, (_, index) => ({
    studentId: `${args.classId}-${index}`, name: `Student ${index + 1}`, admissionNumber: `${index + 1}`,
  })), status: "Exhausted", loadMore: mocks.loadMore }));
  openBill();
  const usedClasses = firstSize === 200 ? 1 : 10;
  for (const [index, group] of groups.slice(0, usedClasses).entries()) {
    if (index > 0) fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${group.name}\\b`) }));
    selectAll(group.name);
  }
  expect(screen.getByText(firstSize === 200 ? "200 students selected · 1 class" : "10 students selected · 10 classes")).toBeInTheDocument();
  const extra = groups[usedClasses].name;
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${extra}\\b`) }));
  expect(screen.getByRole("checkbox", { name: `Select all enrolled students in ${extra}` })).toBeDisabled();
  expect(within(screen.getByRole("list", { name: `Enrolled students in ${extra}` })).getByRole("checkbox")).toBeDisabled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("blocks a server enrolment conflict before saving", async () => {
  mocks.query.mockImplementation(async (_ref, bill: Bill) => {
    const result = preview(bill);
    return { ...result, conflictCount: 1, classes: result.classes.map(group => ({ ...group, conflictCount: 1,
      rows: group.rows.map(row => ({ ...row, conflict: "enrollment_changed" })) })) };
  });
  openBill();
  selectAll("Primary 4");
  reviewBill();
  expect(await screen.findByRole("alert")).toHaveTextContent("No bills were issued");
  expect(screen.getByText(/Ada Cole · No longer enrolled/)).toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("retries a lost save verbatim, then reads an unconfirmed response before offering resume", async () => {
  mocks.save.mockRejectedValueOnce(new Error("No reply"));
  mocks.confirm.mockRejectedValueOnce(new Error("No reply"));
  const committed = () => ready(fromSaved(mocks.save.mock.calls[0][0]), 3);
  mocks.query.mockImplementation(async (ref, bill: Bill) => ref === readName ? committed() : preview(bill));
  mocks.advance.mockImplementation(async () => completed(committed()));
  openBill();
  selectAll("Primary 4");
  reviewBill();
  await confirmBill();
  fireEvent.click(await screen.findByRole("button", { name: "Retry saving this review" }));
  await screen.findByRole("dialog", { name: "Review one-off bill" });
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.save.mock.calls[1]).toEqual(mocks.save.mock.calls[0]);
  expect(screen.queryByRole("button", { name: "Back to selection" })).not.toBeInTheDocument();
  await confirmBill();
  fireEvent.click(await screen.findByRole("button", { name: "Check issuance status" }));
  const resume = await screen.findByRole("button", { name: "Resume issuance" });
  expect(mocks.query).toHaveBeenLastCalledWith(readName, target);
  expect(mocks.advance).not.toHaveBeenCalled();
  fireEvent.click(resume);
  await screen.findByRole("dialog", { name: "One-off bills issued" });
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
  expect(mocks.advance.mock.calls).toEqual([[{ ...target, expectedStep: 3 }]]);
});

it("reads the original saved review before reporting a stale confirmation without allowing a new request", async () => {
  mocks.confirm.mockRejectedValueOnce(new ConvexError({ code: "REVIEW_CHANGED" }));
  mocks.query.mockImplementation(async (ref, bill: Bill) => ref === readName ? fromSaved(mocks.save.mock.calls[0][0]) : preview(bill));
  openBill();
  selectAll("Primary 4");
  reviewBill();
  await confirmBill();
  fireEvent.click(await screen.findByRole("button", { name: "Check issuance status" }));
  expect(await screen.findByText(/No bills were issued from this review/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Confirm and issue|Back to selection/ })).not.toBeInTheDocument();
  expect(mocks.advance).not.toHaveBeenCalled();
});

it("discovers the original run read-only, then recovers a lost step without guessing what committed", async () => {
  const current = ready(savedFixture);
  mocks.history.mockReturnValue({ results: [current], status: "Exhausted" });
  mocks.query.mockResolvedValueOnce(current).mockResolvedValueOnce(period).mockResolvedValueOnce(current).mockRejectedValueOnce(new Error("Denied"));
  mocks.advance.mockRejectedValueOnce(new Error("No reply"));
  render(<OneOffBillHistory schoolId={period.schoolId} connected onClose={vi.fn()} />);
  const history = within(screen.getByRole("list", { name: "Invoice history" }));
  fireEvent.click(history.getByRole("button", { name: "Open request: Science fair" }));
  expect(await screen.findByRole("dialog", { name: "Issuance paused" })).toHaveAccessibleDescription("First Term · 2026/27 · NGN");
  expect(mocks.query).toHaveBeenNthCalledWith(1, readName, target);
  expect(mocks.advance).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Resume issuance" }));
  fireEvent.click(await screen.findByRole("button", { name: "Check issuance status" }));
  await waitFor(() => expect(mocks.query).toHaveBeenCalledTimes(4));
  expect(screen.getByRole("dialog", { name: "Issuance not confirmed" })).toHaveTextContent("Don’t create another batch");
  mocks.query.mockResolvedValueOnce(completed(current));
  fireEvent.click(await screen.findByRole("button", { name: "Check issuance status" }));
  expect(await screen.findByRole("dialog", { name: "One-off bills issued" })).toBeInTheDocument();
  expect(mocks.advance.mock.calls).toEqual([[{ ...target, expectedStep: 0 }]]);
});

it.each(["review", "ready"] as const)("opens a saved %s with its exact period or keeps it read-only when verification fails", async state => {
  const saved = { ...(state === "review" ? savedFixture : ready(savedFixture)), sessionId: id<"academicSessions">("older-session"), termId: id<"academicTerms">("older-term") };
  mocks.history.mockReturnValue({ results: [saved], status: "Exhausted" });
  mocks.query.mockResolvedValueOnce(saved).mockResolvedValueOnce({ sessionName: "2025/26", termName: "Second Term" })
    .mockResolvedValueOnce(saved).mockResolvedValueOnce(null);
  const title = state === "review" ? "Review one-off bill" : "Issuance paused";
  const action = state === "review" ? /Confirm and issue/ : "Resume issuance";
  const { unmount } = render(<OneOffBillHistory schoolId={period.schoolId} connected onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: /Science fair/ }));
  const dialog = await screen.findByRole("dialog", { name: title });
  expect(dialog).toHaveAccessibleDescription("Second Term · 2025/26 · NGN");
  expect(mocks.query).toHaveBeenCalledWith(scopeName, { schoolId: period.schoolId, classId: classA.classId,
    sessionId: saved.sessionId, termId: saved.termId });
  if (state === "review") fireEvent.click(within(dialog).getByRole("checkbox", { name: /I checked the students/ }));
  expect(within(dialog).getByRole("button", { name: action })).toBeEnabled();
  unmount();
  render(<OneOffBillHistory schoolId={period.schoolId} connected onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: /Science fair/ }));
  const unavailable = await screen.findByRole("dialog", { name: title });
  expect(within(unavailable).getByText(/saved session and term couldn’t be verified/)).toBeInTheDocument();
  const disabled = within(unavailable).getByRole("button", { name: action });
  expect(disabled).toBeDisabled();
  fireEvent.click(disabled);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.advance).not.toHaveBeenCalled();
});

it.each(["close", "unmount", "disconnect"] as const)("stops sending steps after %s while a step is in flight", async interruption => {
  const current = ready(savedFixture);
  let finishStep: ((run: BillRun) => void) | undefined;
  mocks.query.mockResolvedValue(current);
  mocks.advance.mockImplementation(() => new Promise<BillRun>(resolve => { finishStep = resolve; }));
  const props = { initialRun: current, savedPeriod: period, schoolId: period.schoolId, onClose: vi.fn() };
  const { unmount, rerender } = render(<OneOffBillDialog {...props} connected />);
  fireEvent.click(screen.getByRole("button", { name: "Resume issuance" }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledTimes(1));
  if (interruption === "close") fireEvent.click(screen.getByRole("button", { name: "Close for now" }));
  else if (interruption === "disconnect") {
    rerender(<OneOffBillDialog {...props} connected={false} />);
    rerender(<OneOffBillDialog {...props} connected />);
  } else unmount();
  await act(async () => { finishStep?.(ready(savedFixture, 1)); });
  expect(mocks.advance).toHaveBeenCalledTimes(1);
});

it("advances acknowledged steps in order, then pauses when enrolment blocks a student", async () => {
  const current = ready(fromSaved({ ...period, name: savedFixture.name, dueDate: savedFixture.dueDate, lineItems: savedFixture.lineItems,
    classes: [{ classId: classA.classId, studentIds: students.slice(0, 2).map(row => row.studentId) }],
    reviewedVersion: savedFixture.reviewedVersion, idempotencyKey: savedFixture.idempotencyKey }));
  const blocked: BillRun = { ...current, nextStep: 2, blocked: 1, pending: 1,
    classes: current.classes.map(group => ({ ...group, blocked: 1, pending: 1,
      rows: group.rows.map((row, i) => i === 0 ? { ...row, outcome: { status: "blocked", reason: "enrollment_changed" } } : row) })) };
  mocks.query.mockResolvedValue(current);
  mocks.advance.mockResolvedValueOnce(ready(current, 1)).mockResolvedValueOnce(blocked);
  render(<OneOffBillDialog initialRun={current} savedPeriod={period} schoolId={period.schoolId} connected onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Resume issuance" }));
  expect(await screen.findByRole("button", { name: "Resume 1 pending bill" })).toBeEnabled();
  expect(mocks.advance.mock.calls).toEqual([[{ ...target, expectedStep: 0 }], [{ ...target, expectedStep: 1 }]]);
});

it("shows stopped destination outcomes without offering a replacement", () => {
  const details: BillRun = { ...ready(savedFixture), state: "stopped", stopReason: "destination_changed", pending: 0, blocked: 1,
    classes: savedFixture.classes.map(group => ({ ...group, pending: 0, blocked: 1,
      rows: group.rows.map(row => ({ ...row, outcome: { status: "blocked", reason: "destination_changed" } })) })) };
  render(<OneOffBillDialog initialRun={details} schoolId={period.schoolId} connected onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "Issuance stopped" })).toHaveTextContent("reviewed bank account is no longer available");
  expect(screen.queryByRole("button", { name: /Resume|Review|Replace/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /View issued invoice/ })).not.toBeInTheDocument();
});
