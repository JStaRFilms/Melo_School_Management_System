import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { EventContributionReview } from "../app/academic/events/components/EventContributionReview";
import { OptionalContributions } from "../../portal/app/(portal)/components/portal-workspace/OptionalContributions";

const mocks = vi.hoisted(() => ({ options: vi.fn(), preview: vi.fn(), save: vi.fn(), summaries: vi.fn(), details: vi.fn() }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.preview }), useMutation: () => mocks.save, useAction: () => mocks.details,
  useConvexConnectionState: () => ({ isWebSocketConnected: true, connectionCount: 1 }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined :
    getFunctionName(ref).endsWith(":getContributionOptions") ? mocks.options(args) : mocks.summaries(args),
}));
const schoolId = "school" as Id<"schools">;
const event = { _id: "event" as Id<"schoolEvents">, title: "School sports" };
const invoice = { id: "bill", number: "INV-1", amount: 2000, currency: "NGN" };

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

it("reviews the exact existing bill before saving and never queues a notice", async () => {
  mocks.options.mockImplementation(({ invoiceNumber }) => ({ invoice: invoiceNumber === "INV-1" ? invoice : null, accounts: [] }));
  mocks.preview.mockResolvedValueOnce({ selection: { kind: "required_contribution", invoiceId: "bill" }, reviewedVersion: "review",
    invoice: { invoiceNumber: "INV-1", balanceDue: 2000, currency: "NGN", studentName: "Naya" } });
  mocks.preview.mockResolvedValueOnce({ recipientCount: 1, eligibleCount: 1, skippedStudentCount: 0, remainingDailyQuota: 2,
    subject: "A school contribution is available", body: "Sign in to the Family Portal to view the required contribution on your school bill." });
  mocks.save.mockResolvedValue("link");
  render(<EventContributionReview schoolId={schoolId} event={event} timezone="Africa/Lagos" onClose={() => undefined} />);
  expect(screen.getByRole("button", { name: "Review contribution" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Issued bill number"), { target: { value: "INV-1" } });
  fireEvent.click(screen.getByRole("button", { name: "Review contribution" }));
  expect(await screen.findByText("Bill INV-1 · Naya")).toBeVisible();
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(await screen.findByText("Contribution saved. No email was sent.")).toBeVisible();
  expect(await screen.findByText(/Billing emails are not available to send yet/)).toBeVisible();
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(mocks.save).toHaveBeenCalledWith({ schoolId, eventId: event._id, selection: { kind: "required_contribution", invoiceId: "bill" },
    reviewedVersion: "review", idempotencyKey: expect.any(String) });
});

it("holds draft edits during preview and confirms the same reviewed event, learners, time and account", async () => {
  const draftStudent = { id: "student", name: "Draft name", admissionNumber: "ADM-1" };
  const destination = { id: "bank", bankName: "Access Bank", lastFour: "2840" };
  mocks.options.mockImplementation(({ admissionNumber }) => ({ invoice: null, student: admissionNumber ? draftStudent : null, accounts: [destination] }));
  const selection = { kind: "optional_contribution", studentIds: [draftStudent.id], bankAccountId: destination.id,
    expiresAt: Date.UTC(2027, 0, 3, 10, 30) };
  const data = { eventTitle: "Reviewed sports day", selection, learners: [{ ...draftStudent, name: "Reviewed name" }], reviewedVersion: "review",
    destination: { accountName: "School", bankName: destination.bankName, lastFour: destination.lastFour } };
  let finishPreview: (result: typeof data) => void = () => { throw new Error("Preview not started"); };
  mocks.preview.mockImplementationOnce(() => new Promise<typeof data>(resolve => { finishPreview = resolve; }));
  mocks.save.mockResolvedValue("invite");
  const props = { schoolId, event, timezone: "UTC", onClose: () => undefined };
  const view = render(<EventContributionReview {...props} />);
  fireEvent.change(screen.getByLabelText("Contribution type"), { target: { value: selection.kind } });
  fireEvent.change(screen.getByLabelText("Student admission number"), { target: { value: draftStudent.admissionNumber } });
  fireEvent.click(screen.getByRole("button", { name: "Add Draft name" }));
  fireEvent.change(screen.getByLabelText("Verified school account"), { target: { value: destination.id } });
  fireEvent.change(screen.getByLabelText("Closes (UTC)"), { target: { value: "2027-01-03T10:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Review contribution" }));
  expect(screen.getByLabelText("Contribution type")).toBeDisabled();
  expect(screen.getByLabelText("Student admission number")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Remove Draft name" })).toBeDisabled();
  expect(screen.getByLabelText("Verified school account")).toBeDisabled();
  expect(screen.getByLabelText("Closes (UTC)")).toBeDisabled();
  expect(mocks.preview).toHaveBeenCalledWith(expect.anything(), { schoolId, eventId: event._id, selection, asOf: expect.any(Number) });
  view.rerender(<EventContributionReview {...props} event={{ ...event, title: "Stale calendar title" }} timezone="Africa/Lagos" />);
  await act(async () => finishPreview(data));
  expect(screen.getByText(data.eventTitle)).toBeVisible();
  expect(screen.queryByText("Stale calendar title")).not.toBeInTheDocument();
  expect(screen.getByText("1 student")).toBeVisible();
  expect(screen.getByText("Reviewed name · ADM-1")).toBeVisible();
  expect(screen.getByText("School · Access Bank · •••• 2840")).toBeVisible();
  expect(screen.getByText(/Closes .*10:30 UTC/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(await screen.findByText("Contribution saved. No email was sent.")).toBeVisible();
  expect(mocks.save).toHaveBeenCalledWith({ schoolId, eventId: event._id, selection, reviewedVersion: data.reviewedVersion, idempotencyKey: expect.any(String) });
});

it("reveals only the fresh optional account and hides it when the reviewed invitation is withdrawn", async () => {
  const studentId = "student" as Id<"students">;
  const invitation = { contributionId: "invite", eventTitle: "School sports", expiresAt: Date.now() + 60_000 };
  mocks.summaries.mockReturnValue([invitation]);
  mocks.details.mockResolvedValue([{ ...invitation, bankName: "Example Bank", accountName: "School", accountNumber: "1234562840" }]);
  const view = render(<OptionalContributions studentId={studentId} />);
  expect(screen.queryByText("1234562840")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View school transfer details" }));
  const dialog = within(screen.getByRole("dialog", { name: "School transfer details" }));
  expect(await dialog.findByText("1234562840")).toBeVisible();
  expect(dialog.queryByRole("link", { name: /pay/i })).not.toBeInTheDocument();
  mocks.summaries.mockReturnValue([]);
  view.rerender(<OptionalContributions studentId={studentId} />);
  expect(dialog.queryByText("1234562840")).not.toBeInTheDocument();
  expect(dialog.getByRole("status")).toHaveTextContent("These transfer details are unavailable.");
});
