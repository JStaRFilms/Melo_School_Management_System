import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PaystackReturnClient } from "../../portal/app/payments/paystack/return/PaystackReturnClient";
import PaystackReturnPage from "../../portal/app/payments/paystack/return/page";

const mocks = vi.hoisted(() => ({ read: vi.fn(), verify: vi.fn(), reduced: false, connected: true, connectionCount: 1 }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ isLoading: false, session: { user: { id: "guardian" }, session: { id: "session" } } }) }));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvexConnectionState: () => ({ isWebSocketConnected: mocks.connected, connectionCount: mocks.connectionCount }),
  useQuery: (_: unknown, args: "skip" | { reference: string; readKey: string }) => args === "skip" ? undefined : mocks.read(args.reference, args.readKey),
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
  mocks.connected = true;
  mocks.connectionCount = 1;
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
  const verified = { verificationStatus: "verified", paymentRecorded: true };
  let finishRetry: (value: typeof verified) => void = () => undefined;
  mocks.verify.mockResolvedValueOnce(verified).mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }));
  const view = render(<PaystackReturnClient reference="exact-ref" />);
  const retry = screen.getByRole("button", { name: "Check this payment again" });
  await waitFor(() => expect(retry).toHaveAttribute("aria-disabled", "false"));
  expect(mocks.verify).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Paid in full")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "View receipt" })).not.toBeInTheDocument();
  retry.focus();
  fireEvent.click(retry);
  expect(retry).toHaveFocus();
  expect(retry).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("status")).toHaveTextContent("Checking your payment");
  fireEvent.click(retry);
  expect(mocks.verify).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  mocks.read.mockReturnValue(full);
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "Paid in full" })).toHaveFocus();
  await act(async () => finishRetry(verified));
  expect(screen.getByRole("heading", { name: "Paid in full" })).toHaveFocus();
  expect(await screen.findByTestId("paid-in-full-confetti")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
  const dialog = within(screen.getByRole("dialog", { name: "Payment receipt" }));
  expect(dialog.getByText("exact-ref")).toBeVisible();
  expect(dialog.getByText("₦55,000.00")).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to Billing" })).toHaveAttribute("href", "/billing?studentId=student");
});

it("rejects conflicting or repeated return aliases before lookup and accepts matching trimmed aliases", async () => {
  mocks.read.mockImplementation((reference: string) => reference === "exact-ref" ? full : { bill, state: "pending" });
  const view = render(await PaystackReturnPage({ searchParams: Promise.resolve({ reference: "exact-ref", trxref: "pending-ref" }) }));
  expect(screen.getByText(/doesn’t have a valid payment reference/)).toBeVisible();
  view.rerender(await PaystackReturnPage({ searchParams: Promise.resolve({ reference: "exact-ref", payment_ref: ["exact-ref"] }) }));
  expect(screen.getByText(/doesn’t have a valid payment reference/)).toBeVisible();
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  view.rerender(await PaystackReturnPage({ searchParams: Promise.resolve({ reference: " exact-ref ", trxref: "exact-ref", payment_ref: " " }) }));
  expect(mocks.read).toHaveBeenCalledWith("exact-ref", expect.any(String));
  expect(screen.getByRole("heading", { name: "Paid in full" })).toBeVisible();
  expect(await screen.findByTestId("paid-in-full-confetti")).toBeInTheDocument();
});

it("waits offline on first visit and never automatically verifies a pending payment on reconnect", () => {
  mocks.connected = false;
  mocks.read.mockReturnValue({ bill, state: "pending", balanceMinor: null, receipt: null });
  const view = render(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "You’re offline" })).toBeVisible();
  expect(mocks.read).not.toHaveBeenCalled();
  mocks.connected = true;
  mocks.connectionCount++;
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("button", { name: "Check this payment again" })).toBeEnabled();
  expect(mocks.verify).not.toHaveBeenCalled();
});

it("hides cached payment details on disconnect and waits for a new read before reopening a refunded receipt", async () => {
  mocks.read.mockReturnValue(full);
  const view = render(<PaystackReturnClient reference="exact-ref" />);
  const oldKey: unknown = mocks.read.mock.calls[0][1];
  await screen.findByTestId("paid-in-full-confetti");
  fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Payment receipt" })).getByRole("button", { name: "Close" }));
  mocks.connected = false;
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "You’re offline" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Paid in full" })).not.toBeInTheDocument();
  expect(screen.queryByText("₦0.00")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "View receipt" })).not.toBeInTheDocument();
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  mocks.connected = true;
  mocks.connectionCount++;
  mocks.read.mockImplementation((_reference: string, key: string) => key === oldKey ? full : undefined);
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "Refreshing your payment" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "View receipt" })).not.toBeInTheDocument();
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  mocks.read.mockReturnValue({ ...full, state: "refunded", balanceMinor: 125 });
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "Payment partially refunded" })).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
  expect(screen.getByText("Partially refunded")).toBeVisible();
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
  expect(mocks.verify).not.toHaveBeenCalled();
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
