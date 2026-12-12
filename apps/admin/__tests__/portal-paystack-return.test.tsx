import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PaystackReturnClient } from "../../portal/app/payments/paystack/return/PaystackReturnClient";

const mocks = vi.hoisted(() => ({ read: vi.fn(), verify: vi.fn(), reduced: false }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ isLoading: false, session: { user: { id: "guardian" }, session: { id: "session" } } }) }));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (_: unknown, args: { reference: string }) => mocks.read(args.reference),
  useAction: () => mocks.verify,
}));
const bill = { studentId: "student", studentName: "Naya", billName: "School fees", schoolName: "Juniper Steps", invoiceNumber: "INV-1", currency: "NGN", test: false };
const receipt = { paymentId: "exact-payment", reference: "exact-ref", appliedMinor: 5_500_000, postedAt: Date.UTC(2027, 1, 12) };
const full = { bill, state: "paid_in_full", balanceMinor: 0, receipt };
const initialLocks = Object.getOwnPropertyDescriptor(navigator, "locks");

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mocks.reduced = false;
  vi.stubGlobal("matchMedia", vi.fn().mockImplementation(() => ({ matches: mocks.reduced })));
  let pending = Promise.resolve();
  Object.defineProperty(navigator, "locks", { configurable: true, value: {
    request: (_key: string, callback: () => void) => {
      pending = pending.then(callback);
      return pending;
    },
  } });
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

afterEach(() => {
  if (initialLocks) Object.defineProperty(navigator, "locks", initialLocks);
  else Reflect.deleteProperty(navigator, "locks");
  vi.unstubAllGlobals();
});

it("waits for the exact authorized posting even after verification reports success, and opens that receipt", async () => {
  mocks.read.mockReturnValue({ bill, state: "pending", balanceMinor: null, receipt: null });
  mocks.verify.mockResolvedValue({ verificationStatus: "verified", paymentRecorded: true });
  const view = render(<PaystackReturnClient reference="exact-ref" />);
  await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(1));
  expect(screen.queryByText("Paid in full")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "View receipt" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Check this payment again" }));
  await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  mocks.read.mockReturnValue(full);
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "Paid in full" })).toBeVisible();
  expect(await screen.findByTestId("paid-in-full-confetti")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
  const dialog = within(screen.getByRole("dialog", { name: "Payment receipt" }));
  expect(dialog.getByText("exact-ref")).toBeVisible();
  expect(dialog.getByText("₦55,000.00")).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to Billing" })).toHaveAttribute("href", "/billing?studentId=student");
});

it("shows the confirmation in both tabs and on reload, but consumes the burst only once", async () => {
  mocks.read.mockReturnValue(full);
  const tab = render(<PaystackReturnClient reference="exact-ref" />);
  const otherTab = render(<PaystackReturnClient reference="exact-ref" />);
  await waitFor(() => expect(screen.getAllByTestId("paid-in-full-confetti")).toHaveLength(1));
  expect(screen.getAllByRole("heading", { name: "Paid in full" })).toHaveLength(2);
  fireEvent.animationEnd(screen.getByTestId("paid-in-full-confetti"));
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  tab.unmount();
  otherTab.unmount();
  render(<PaystackReturnClient reference="exact-ref" />);
  expect(await screen.findByRole("heading", { name: "Paid in full" })).toBeVisible();
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  expect(mocks.verify).not.toHaveBeenCalled();
});

it("honors reduced motion and keeps the remaining balance or exact reversed receipt visible without celebrating", async () => {
  mocks.reduced = true;
  mocks.read.mockReturnValue(full);
  const view = render(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "Paid in full" })).toBeVisible();
  await waitFor(() => expect(window.matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)"));
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  mocks.read.mockReturnValue({ ...full, state: "applied", balanceMinor: 120_000 });
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByText("₦1,200.00")).toBeVisible();
  expect(screen.getByText("This bill has a balance left.")).toBeVisible();
  mocks.read.mockReturnValue({ ...full, state: "reversed", balanceMinor: 5_500_000 });
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "Payment reversed" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
  expect(screen.getByText("Reversed · Does not confirm a refund")).toBeVisible();
  expect(screen.queryByText("Paid in full")).not.toBeInTheDocument();
});
