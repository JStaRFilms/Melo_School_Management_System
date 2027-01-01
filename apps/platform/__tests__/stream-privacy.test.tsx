import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, expect, it, vi } from "vitest";
import PlatformAuditPage from "../app/audit/page";
import { RecentSchoolBalances } from "../app/commercial/SplitRoutingAndReceivables";
import { PersistentPlatformShell } from "../lib/PersistentPlatformShell";
import { PlatformPrivateFields, PlatformRedactable, StreamPrivacyProvider, StreamPrivacyToggle } from "../lib/StreamPrivacy";

const mocks = vi.hoisted(() => ({ pathname: "/schools", query: vi.fn(), paginated: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: { user: { name: "Alex Example" } }, isAuthenticated: true, isPlatformAdmin: true }) }));
vi.mock("@/auth-client", () => ({ authClient: {} }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@school/shared", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared")>(), ChangePasswordModal: () => null }));
vi.mock("convex/react", () => ({
  useQuery: (fn: FunctionReference<"query">) => mocks.query(getFunctionName(fn).split(":")[1]),
  usePaginatedQuery: (fn: FunctionReference<"query">) => mocks.paginated(getFunctionName(fn).split(":")[1]),
  useConvex: vi.fn(),
  useMutation: vi.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));

const key = "melo.platform.streamPrivacy";
const name = "Ada Example";
const email = "ada.example@example.test";
const identities = <><PlatformRedactable id="person-1" kind="name" value={name} /><PlatformRedactable id="person-1" kind="email" value={email} /></>;
const controls = <StreamPrivacyProvider><StreamPrivacyToggle />{identities}</StreamPrivacyProvider>;

function expectMasked() {
  expect(screen.getByRole("button", { name: "Reveal hidden name", pressed: true })).toHaveTextContent("••••••••");
  expect(screen.getByRole("button", { name: "Reveal hidden email", pressed: true })).toHaveTextContent("••••••@••••••");
  // Includes text, titles, accessible labels, and all other rendered attributes.
  expect(document.body.innerHTML).not.toContain(name);
  expect(document.body.innerHTML).not.toContain(email);
}

afterEach(() => { localStorage.clear(); mocks.pathname = "/schools"; vi.restoreAllMocks(); });

it("masks existing identities when switched on, persists, and starts masked before hydration", () => {
  const view = render(controls);
  const toggle = screen.getByRole("button", { name: "Stream privacy", pressed: false });
  expect(screen.getByRole("button", { name, pressed: false })).toHaveAttribute("title", "Click to redact");
  fireEvent.click(toggle);
  expectMasked();
  expect(localStorage.getItem(key)).toBe("true");
  view.unmount();

  const firstHtml = renderToString(controls);
  expect(firstHtml).not.toContain(name);
  expect(firstHtml).not.toContain(email);
  expect(firstHtml).toContain("Reveal hidden email");
  render(controls);
  expectMasked();
});

it("toggles each field independently in both modes and clears overrides on mode changes", () => {
  render(controls);
  const toggle = screen.getByRole("button", { name: "Stream privacy" });
  fireEvent.click(screen.getByRole("button", { name }));
  expect(screen.getByRole("button", { name: email })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Reveal hidden name" }));
  expect(screen.getByRole("button", { name })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: email }));
  expect(screen.getByRole("button", { name: "Reveal hidden email" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Reveal hidden email" }));
  expect(screen.getByRole("button", { name: email })).toBeVisible();

  fireEvent.click(toggle);
  for (const [kind, value] of [["name", name], ["email", email]]) {
    fireEvent.click(screen.getByRole("button", { name: `Reveal hidden ${kind}` }));
    expect(screen.getByRole("button", { name: value, pressed: false })).toBeVisible();
    expect(screen.getByRole("button", { name: `Reveal hidden ${kind === "name" ? "email" : "name"}` })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: value }));
    expectMasked();
  }
  fireEvent.click(screen.getByRole("button", { name: "Reveal hidden name" }));
  fireEvent.click(toggle);
  expect(localStorage.getItem(key)).toBe("false");
  expect(screen.getByRole("button", { name })).toBeVisible();
  expect(screen.getByRole("button", { name: email })).toBeVisible();
  fireEvent.click(toggle);
  expectMasked();
});

it("shares the header preference with the mobile drawer and clears temporary reveals on navigation", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const workspace = <PersistentPlatformShell>{identities}</PersistentPlatformShell>;
  const view = render(workspace);
  fireEvent.click(screen.getByRole("button", { name: "Platform menu" }));
  const drawer = within(screen.getByRole("dialog"));
  const toggle = drawer.getByRole("button", { name: "Stream privacy" });
  expect(drawer.getByRole("button", { name: "Alex Example" })).toBeVisible();
  fireEvent.click(toggle);
  expect(drawer.getByRole("button", { name: "Reveal hidden name" })).toBeVisible();
  expect(document.body.innerHTML).not.toContain("Alex Example");
  fireEvent.click(drawer.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Reveal hidden email" }));
  mocks.pathname = "/groups";
  view.rerender(<PersistentPlatformShell>{identities}</PersistentPlatformShell>);
  expectMasked();
});

it("redacts a commercial row without opening it or nesting buttons", () => {
  mocks.query.mockReturnValue({ rows: [{ schoolId: "school-1", schoolName: name, periodLabel: "Term 1", activeMode: "live", routingMode: "mode_b_split", netBalanceOwedKobo: 0 }] });
  const onSelect = vi.fn();
  const consoleError = vi.spyOn(console, "error");
  render(<StreamPrivacyProvider><RecentSchoolBalances onSelectSchool={onSelect} /></StreamPrivacyProvider>);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(onSelect).not.toHaveBeenCalled();
  expect(document.body.innerHTML).not.toContain(name);
  const rowAction = screen.getByRole("button", { name: "Open school balance" });
  fireEvent.click(rowAction);
  expect(onSelect).toHaveBeenCalledWith({ schoolId: "school-1", name, status: "active" });
  expect(document.querySelector("button button")).toBeNull();
  expect(consoleError.mock.calls.flat().join(" ")).not.toMatch(/validateDOMNesting|cannot be a descendant/);
});

it("keeps audit summaries and record details masked, including closed details", () => {
  localStorage.setItem(key, "true");
  mocks.query.mockReturnValue({ modules: ["governance"], canCsv: true, canPdf: true, scopeConfigured: true });
  const row = { id: "event-1", schoolId: "school-1", timestamp: 0, actor: email, action: "Updated administrator", module: "governance", outcome: "success", summary: `Updated ${name}`, targetType: "administrator", targetId: name, before: `Old email: ${email}` };
  mocks.paginated.mockImplementation((fn: string) => ({
    results: fn === "listLinkableSchools" ? [{ schoolId: row.schoolId, name: "Private Academy", slug: "private-academy" }] : [row],
    status: "Exhausted",
  }));
  render(<StreamPrivacyProvider><PlatformAuditPage /></StreamPrivacyProvider>);
  expect(screen.getByRole("option", { name: "School 1" })).toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain("Private Academy");
  expect(document.body.innerHTML).not.toContain(name);
  expect(document.body.innerHTML).not.toContain(email);
  expect(screen.getByText(/Printable PDF is unavailable while Stream privacy is on/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /PDF/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("View event"));
  fireEvent.click(screen.getByRole("button", { name: "Reveal hidden email" }));
  expect(screen.getByRole("button", { name: email })).toBeVisible();
  expect(document.body.innerHTML).not.toContain(`Old email: ${email}`);
});

it("does not render a private editable value until explicitly shown", () => {
  localStorage.setItem(key, "true");
  render(<StreamPrivacyProvider><PlatformPrivateFields label="email field"><input aria-label="Email" defaultValue={email} /></PlatformPrivateFields></StreamPrivacyProvider>);
  expect(document.body.innerHTML).not.toContain(email);
  fireEvent.click(screen.getByRole("button", { name: "Show email field" }));
  expect(screen.getByRole("textbox", { name: "Email" })).toHaveValue(email);
  fireEvent.click(screen.getByRole("button", { name: "Hide email field" }));
  expect(document.body.innerHTML).not.toContain(email);
});
