import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PaystackReturnClient } from "../../portal/app/payments/paystack/return/PaystackReturnClient";
import PaystackReturnPage from "../../portal/app/payments/paystack/return/page";
import { OldestFirstCheckoutReview } from "../../portal/app/(portal)/components/portal-workspace/OldestFirstCheckoutReview";
import type { Id } from "@school/convex/_generated/dataModel";
import { getFunctionName } from "convex/server";
import { deriveSchoolTheme } from "@school/shared/theme";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), read: vi.fn(), verify: vi.fn(), shell: vi.fn(), branding: vi.fn(),
  reduced: false, connected: true, connectionCount: 1, authenticated: true,
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ isLoading: false, session: mocks.authenticated ? { user: { id: "guardian" }, session: { id: "session" } } : null }) }));
vi.mock("@/auth-client", () => ({ authClient: {} }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@school/shared/drafts", () => ({ WorkspaceConnectionStatus: () => null }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.query }),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: mocks.authenticated }),
  useConvexConnectionState: () => ({ isWebSocketConnected: mocks.connected, connectionCount: mocks.connectionCount }),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: "skip" | { reference?: string; readKey?: string }) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(query)) {
      case "functions/portal:getOwnPaymentReturn": return mocks.read(args.reference, args.readKey);
      case "functions/portal:getPortalShellContext": return mocks.shell(args);
      case "functions/academic/schoolBranding:getCurrentSchoolBranding": return mocks.branding(args);
    }
  },
  useAction: () => mocks.verify,
}));
const bill = { studentId: "student", studentName: "Naya", billName: "School fees", schoolName: "Juniper Steps", invoiceNumber: "INV-1", currency: "NGN", test: false };
const receipt = { paymentId: "exact-payment", reference: "exact-ref", appliedMinor: 5_500_000, postedAt: Date.UTC(2027, 1, 12) };
const full = { bill, state: "paid_in_full", balanceMinor: 0, receipt };
const brand = { primaryColor: "#173731", accentColor: "#1d4ed8" };
const initialLocks = Object.getOwnPropertyDescriptor(navigator, "locks");

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mocks.reduced = false;
  mocks.connected = true;
  mocks.connectionCount = 1;
  mocks.authenticated = true;
  mocks.shell.mockReturnValue({ schoolId: "school", selectedStudentId: bill.studentId, viewerRole: "parent", viewerName: "Example Guardian" });
  mocks.branding.mockReturnValue({ schoolId: "school", status: "active", name: bill.schoolName, theme: brand });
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

it.each(["light", "dark"] as const)("keeps the portal shell and receipt in the tenant’s %s theme", async (mode) => {
  localStorage.setItem("melo:admin-theme", mode);
  mocks.read.mockReturnValue({ ...full, state: "applied" });
  render(await PaystackReturnPage({ searchParams: Promise.resolve({ reference: "exact-ref", studentId: "otherstudent" }) }));

  const shell = screen.getByRole("main").closest<HTMLElement>(".melo-first-bell");
  expect(shell?.classList.contains("dark")).toBe(mode === "dark");
  expect(document.documentElement.classList.contains("dark")).toBe(mode === "dark");
  expect(screen.getByRole("combobox", { name: "Color theme" })).toHaveValue(mode);
  expect(mocks.shell).toHaveBeenCalledWith({ studentId: bill.studentId });
  expect(mocks.branding).toHaveBeenCalledWith({ schoolId: "school" });
  expect(shell?.style.getPropertyValue("--school-primary-surface")).toBe(deriveSchoolTheme(brand.primaryColor, brand.accentColor, mode)["--school-primary-surface"]);
  const billing = within(screen.getByRole("navigation", { name: "Mobile workspace navigation" })).getByRole("link", { name: "Billing" });
  expect(billing).toHaveAttribute("href", "/billing?studentId=student");
  expect(billing).toHaveAttribute("aria-current", "page");

  fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
  const dialog = screen.getByRole("dialog", { name: "Payment receipt" });
  expect(dialog.closest(".melo-first-bell")).toBe(shell);
  expect(within(dialog).getByText("exact-ref")).toBeVisible();
});

it("uses the saved theme without looking up payment or school data while signed out", async () => {
  localStorage.setItem("melo:admin-theme", "dark");
  mocks.authenticated = false;
  render(await PaystackReturnPage({ searchParams: Promise.resolve({ trxref: "exact-ref", studentId: "student" }) }));

  expect(document.documentElement).toHaveClass("dark");
  expect(screen.getByRole("heading", { name: "Sign in to check your payment" })).toBeVisible();
  const link = screen.getByRole("link", { name: "Sign in" });
  expect(new URL(link.getAttribute("href") ?? "", "https://portal.example").searchParams.get("callbackUrl"))
    .toBe("/payments/paystack/return?reference=exact-ref&studentId=student");
  expect(screen.queryByText(bill.schoolName)).not.toBeInTheDocument();
  expect(mocks.shell).not.toHaveBeenCalled();
  expect(mocks.branding).not.toHaveBeenCalled();
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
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

it("offers only the original checkout while resumable and removes it once funds are verified", () => {
  mocks.read.mockReturnValue({ bill, state: "not_confirmed", balanceMinor: null, receipt: null,
    resumeCheckout: { authorizationUrl: "https://checkout.paystack.com/original", grossMinor: 923_858 } });
  const view = render(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByText(/Original checkout total: ₦9,238.58/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Resume original checkout" })).toHaveAttribute("href", "https://checkout.paystack.com/original");
  mocks.read.mockReturnValue({ bill, state: "verified_unapplied", balanceMinor: null, receipt: null });
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.queryByRole("link", { name: "Resume original checkout" })).not.toBeInTheDocument();
  expect(mocks.verify).not.toHaveBeenCalled();
});

it("keeps the original unapplied reference and shows one itemized receipt only after posting", () => {
  mocks.read.mockReturnValue({ bill, state: "verified_unapplied", balanceMinor: null, receipt: null });
  const view = render(<PaystackReturnClient reference="exact-ref" />);
  expect(screen.getByRole("heading", { name: "Payment received, not yet applied" })).toBeVisible();
  expect(screen.getByText("exact-ref")).toBeVisible();
  expect(screen.getByText(/Don’t pay again/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "View receipt" })).not.toBeInTheDocument();
  expect(mocks.verify).not.toHaveBeenCalled();
  mocks.read.mockReturnValue({ bill, state: "applied", balanceMinor: null, receipt: { ...receipt, allocations: [
    { invoiceId: "first", invoiceNumber: "OLDER-1", amountMinor: 5_000_000, balanceAfterMinor: 0 },
    { invoiceId: "second", invoiceNumber: "OLDER-2", amountMinor: 500_000, balanceAfterMinor: 100_000 },
  ] } });
  view.rerender(<PaystackReturnClient reference="exact-ref" />);
  fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
  const dialog = within(screen.getByRole("dialog", { name: "Payment receipt" }));
  expect(dialog.getByText("exact-ref")).toBeVisible();
  expect(dialog.getByText("OLDER-1")).toBeVisible();
  expect(dialog.getByText("OLDER-2")).toBeVisible();
  expect(dialog.getByText("Balance after this payment: ₦1,000.00")).toBeVisible();
  expect(screen.queryByTestId("paid-in-full-confetti")).not.toBeInTheDocument();
});

it("auto-loads the full balance review, supports custom amount updates, and only starts checkout after confirmation", async () => {
  const invoiceId = "invoice" as Id<"studentInvoices">;
  const onPay = vi.fn(async () => undefined);
  const fullReview = {
    canStart: true, confirmation: "full-reviewed", periodLabel: "First Term · 2026/27, Second Term · 2026/27",
    coveredPeriods: ["First Term · 2026/27", "Second Term · 2026/27"],
    amountMinor: 2_800_000, requestedMinor: 2_800_000, totalPayableMinor: 2_800_000, totalBeforeMinor: 2_800_000,
    allowPartialPayments: true, minimumPartialMinor: 100_000, isPartialPayment: false,
    feeMinor: 255_838, grossMinor: 3_055_838, totalAfterMinor: 0, rows: [
      { invoiceId: "early", invoiceNumber: "OLDER", termName: "First Term", sessionName: "2026/27", beforeMinor: 800_000, appliedMinor: 800_000, afterMinor: 0 },
      { invoiceId, invoiceNumber: "NEWER", termName: "Second Term", sessionName: "2026/27", beforeMinor: 2_000_000, appliedMinor: 2_000_000, afterMinor: 0 },
    ],
  };
  const customReview = {
    canStart: true, confirmation: "partial-reviewed", periodLabel: "First Term · 2026/27",
    coveredPeriods: ["First Term · 2026/27"],
    amountMinor: 800_000, requestedMinor: 800_000, totalPayableMinor: 2_800_000, totalBeforeMinor: 2_800_000,
    allowPartialPayments: true, minimumPartialMinor: 100_000, isPartialPayment: false,
    feeMinor: 123_858, grossMinor: 923_858, totalAfterMinor: 2_000_000, rows: [
      { invoiceId: "early", invoiceNumber: "OLDER", termName: "First Term", sessionName: "2026/27", beforeMinor: 800_000, appliedMinor: 800_000, afterMinor: 0 },
      { invoiceId, invoiceNumber: "NEWER", termName: "Second Term", sessionName: "2026/27", beforeMinor: 2_000_000, appliedMinor: 0, afterMinor: 2_000_000 },
    ],
  };
  mocks.query.mockImplementation(async (_ref: unknown, args: { amountMinor?: number }) => (
    args.amountMinor === undefined ? fullReview : customReview
  ));
  render(<OldestFirstCheckoutReview invoiceId={invoiceId} currency="NGN" busy={false} onClose={() => undefined} onPay={onPay} />);
  await screen.findByRole("button", { name: "Confirm and continue to Paystack" });
  expect(screen.getByText("₦30,558.38")).toBeVisible();
  expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("To this bill: ₦20,000.00");
  expect(onPay).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Pay custom amount" }));
  fireEvent.change(screen.getByLabelText("Amount to pay now (NGN)"), { target: { value: "8000" } });
  expect(await screen.findByText("₦1,238.58")).toBeVisible();
  expect(screen.getByText("₦20,000.00")).toBeVisible();
  expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("To this bill: ₦0.00");
  fireEvent.click(screen.getByRole("button", { name: "Confirm and continue to Paystack" }));
  expect(onPay).toHaveBeenCalledWith({ oldestFirst: { amountMinor: 800_000, confirmation: "partial-reviewed" } });
  expect(onPay).toHaveBeenCalledTimes(1);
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
