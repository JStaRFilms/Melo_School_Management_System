import {beforeEach, expect, it, vi} from "vitest";
import {fireEvent, screen, waitFor, within} from "@testing-library/react";
import {render} from "./render-with-privacy";
import {getFunctionName, type FunctionReference} from "convex/server";
import SchoolSiteOperationsPage from "../app/schools/[schoolId]/site/page";
import SchoolsListPage from "../app/schools/page";
import {StreamPrivacyToggle} from "../lib/StreamPrivacy";
const mocks = vi.hoisted(() => ({read:vi.fn(),adopt:vi.fn(),check:vi.fn(),provider:vi.fn(),schools:vi.fn()}));
vi.mock("@/convex-runtime", () => ({isConvexConfigured: () => true}));
vi.mock("next/navigation",() => ({useParams:() => ({schoolId:"schoolSynthetic01"})}));
vi.mock("next/link",() => ({default:({children,href}:{children:React.ReactNode;href:string}) => <a href={href}>{children}</a>}));
vi.mock("convex/react",() => ({
  useQuery: () => mocks.schools(),
  useAction:(ref:FunctionReference<"action">) => {
    const name = getFunctionName(ref);
    return name.endsWith(":operatorView") ? mocks.read : name.endsWith(":checkReadiness") ? mocks.check : mocks.provider;
  },
  useMutation:(ref:FunctionReference<"mutation">) => getFunctionName(ref).endsWith(":adoptPersistentOwnership") ? mocks.adopt : vi.fn(),
}));
const domain = {id:"domainSynthetic01",hostname:"legacy.synthetic.edu",status:"active",canonicalIntent:"canonical",ownershipProofPolicy:null,expiresAt:1900000000000,renewalRequired:false,ownershipObservedAt:1800000000000,routingObservedAt:1800000000000,tlsObservedAt:1800000000000,observationFresh:true,providerOperation:null};
const view = {school:{name:"Synthetic school",status:"active"},profile:{rendererKey:"school-core-synthetic-v1",version:"1",status:"published",published:true},domains:[domain]};
beforeEach(() => { vi.clearAllMocks(); });
it("requires the exact-host confirmation and a separate deliberate adoption without auto provider calls", async () => {
  mocks.read.mockResolvedValue(view);
  const confirm = vi.spyOn(window,"confirm").mockReturnValue(false);
  try {
    render(<SchoolSiteOperationsPage />);
    fireEvent.click(await screen.findByText("Review domain actions"));
    fireEvent.click(screen.getByText("Persistent TXT proof", { selector: "summary" }));
    const adopt = screen.getByRole("button",{name:"Adopt persistent TXT proof"});
    expect(adopt).toBeDisabled();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.provider).not.toHaveBeenCalled();
    const input = screen.getByRole("textbox", { name: "Type CONFIRM PERSISTENT legacy.synthetic.edu" });
    fireEvent.change(input,{target:{value:"CONFIRM PERSISTENT other.synthetic.edu"}});
    expect(adopt).toBeDisabled();
    fireEvent.change(input,{target:{value:"CONFIRM PERSISTENT legacy.synthetic.edu"}});
    fireEvent.click(adopt);
    expect(mocks.adopt).not.toHaveBeenCalled();
    await waitFor(() => expect(adopt).not.toBeDisabled());
    confirm.mockReturnValue(true);
    fireEvent.click(adopt);
    await waitFor(() => expect(mocks.adopt).toHaveBeenCalledWith({domainId:"domainSynthetic01",confirmation:"CONFIRM PERSISTENT legacy.synthetic.edu"}));
    expect(mocks.provider).not.toHaveBeenCalled();
  } finally {confirm.mockRestore();}
});
it("keeps adoption blocked on stale observations and shows persistent proof without a fake deadline", async () => {
  mocks.read.mockResolvedValue({...view,domains:[{...domain,observationFresh:false}]});
  const rendered = render(<SchoolSiteOperationsPage />);
  fireEvent.click(await screen.findByText("Review domain actions"));
  fireEvent.click(screen.getByText("Persistent TXT proof", { selector: "summary" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Type CONFIRM PERSISTENT legacy.synthetic.edu" }),{target:{value:"CONFIRM PERSISTENT legacy.synthetic.edu"}});
  expect(screen.getByRole("button",{name:"Adopt persistent TXT proof"})).toBeDisabled();
  rendered.unmount();
  mocks.read.mockResolvedValue({...view,domains:[{...domain,ownershipProofPolicy:"persistent_authoritative_v1",expiresAt:null}]});
  render(<SchoolSiteOperationsPage />);
  fireEvent.click(await screen.findByText("Review domain actions"));
  expect(screen.getByText(/Persistent authoritative TXT proof/)).toBeVisible();
  expect(screen.queryByRole("button",{name:"Adopt persistent TXT proof"})).not.toBeInTheDocument();
  expect(screen.queryByText(/TXT expires/)).not.toBeInTheDocument();
});

it("does not contact the provider on navigation or expansion and keeps provider confirmations separate", async () => {
  const other = { ...domain, id: "domainSynthetic02", hostname: "other.synthetic.edu" };
  mocks.read.mockResolvedValue({ ...view, domains: [domain, other] });
  mocks.provider.mockResolvedValue({ verified: false });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    render(<SchoolSiteOperationsPage />);
    expect(screen.getByRole("link", { name: "Back to schools" })).toHaveAttribute("href", "/schools");
    const legacy = within(await screen.findByRole("region", { name: domain.hostname }));
    const second = within(screen.getByRole("region", { name: other.hostname }));
    for (const host of [legacy, second]) {
      fireEvent.click(host.getByText("Review domain actions"));
      fireEvent.click(host.getByText("Provider attachment and verification", { selector: "summary" }));
    }
    fireEvent.click(legacy.getByText("DNS instructions and readiness", { selector: "summary" }));
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();

    const verify = legacy.getByRole("button", { name: "Request provider verification" });
    const attach = legacy.getByRole("button", { name: "Attach to provider" });
    const input = legacy.getByRole("textbox", { name: "Type CONFIRM VERIFY legacy.synthetic.edu" });
    fireEvent.change(input, { target: { value: "CONFIRM ATTACH legacy.synthetic.edu" } });
    expect(attach).toBeDisabled();
    expect(verify).toBeDisabled();
    fireEvent.change(input, { target: { value: "CONFIRM VERIFY legacy.synthetic.edu" } });
    expect(second.getByRole("button", { name: "Request provider verification" })).toBeDisabled();
    expect(verify).toBeEnabled();
    fireEvent.click(verify);
    await waitFor(() => expect(mocks.provider.mock.calls).toEqual([[{ domainId: domain.id, operation: "verify", confirmation: "CONFIRM VERIFY legacy.synthetic.edu" }]]));
    expect(await screen.findByText(/Provider verification response received/)).toBeVisible();
    expect(input).toHaveValue("");
  } finally { confirm.mockRestore(); }
});

it("combines Schools filters and returns to the same search after reviewing a domain", async () => {
  const school = { _id: "schoolSynthetic01", name: "Juniper Steps", slug: "juniper-steps", status: "active", adminEmail: "juniper@example.test", currentStudentCount: 832, features: {}, createdAt: 0 };
  mocks.schools.mockReturnValue([
    school,
    { ...school, _id: "schoolSynthetic02", name: "Juniper Crest Academy of Arts and Applied Science", slug: "juniper-crest", adminEmail: "crest@example.test", status: "suspended" },
    { ...school, _id: "schoolSynthetic03", name: "Pending School", slug: "pending-school", adminEmail: null, status: "pending" },
  ]);
  mocks.read.mockResolvedValue({ ...view, profile: { ...view.profile, status: "draft", published: false }, domains: [{ ...domain, status: "verification_pending" }] });
  render(<SchoolsListPage />);
  const search = screen.getByRole("searchbox", { name: "Search schools" });
  const status = screen.getByRole("combobox", { name: "Tenant status" });
  expect(within(status).getByRole("option", { name: "Pending" })).toBeVisible();
  fireEvent.change(search, { target: { value: "juniper" } });
  fireEvent.change(status, { target: { value: "active" } });
  expect(screen.queryByRole("button", { name: /site & domains for juniper crest/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /site & domains for pending school/i })).not.toBeInTheDocument();
  const [desktop, phone] = screen.getAllByRole("button", { name: "Site & domains for Juniper Steps" });
  expect(desktop.closest("td")).toHaveTextContent("Juniper Steps");
  expect(mocks.read).not.toHaveBeenCalled();
  fireEvent.click(phone);
  const drawer = within(screen.getByRole("dialog", { name: "Site & domains", description: "Juniper Steps" }));
  expect(await drawer.findByText("Draft")).toBeVisible();
  expect(drawer.getByText("Awaiting verification")).toBeVisible();
  expect(drawer.getByText(/saving school details in Admin does not update the public site/i)).toBeVisible();
  const host = within(drawer.getByRole("region", { name: domain.hostname }));
  fireEvent.click(host.getByText("Review domain actions"));
  fireEvent.click(host.getByText("Public traffic"));
  expect(host.getByRole("button", { name: "Activate host" })).toBeDisabled();
  expect(mocks.read).toHaveBeenCalledWith({ schoolId: school._id });
  expect(mocks.provider).not.toHaveBeenCalled();
  expect(mocks.check).not.toHaveBeenCalled();
  fireEvent.click(drawer.getByRole("button", { name: "Back to search" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(search).toHaveValue("juniper");
  expect(status).toHaveValue("active");
  expect(phone).toHaveFocus();
});

it("masks identity in both Schools layouts and the action sheet without blocking branch label editing", () => {
  const school = { _id: "schoolSynthetic01", name: "Private Academy", slug: "private-academy", branchLabel: "West Campus", status: "active", adminName: "Ada Example", adminEmail: "ada@example.test", currentStudentCount: 832, features: {}, createdAt: 0 };
  mocks.schools.mockReturnValue([school]);
  render(<><StreamPrivacyToggle /><SchoolsListPage /></>);
  try {
    fireEvent.click(screen.getAllByRole("button", { name: "Actions for Private Academy, West Campus" })[1]);
    const actions = within(screen.getByRole("dialog", { name: "School actions" }));
    fireEvent.click(actions.getByRole("button", { name: school.adminEmail }));
    expect(actions.getByRole("button", { name: "Reveal hidden email" })).toBeVisible();
    expect(document.body.innerHTML).not.toContain(school.adminEmail);
    expect(actions.getByRole("button", { name: school.adminName })).toBeVisible();
    fireEvent.click(actions.getByRole("button", { name: "Close" }));

    fireEvent.change(screen.getByRole("searchbox", { name: "Search schools" }), { target: { value: school.name } });
    fireEvent.click(screen.getByRole("button", { name: "Stream privacy" }));
    for (const value of [school.name, school.slug, school.branchLabel, school.adminName, school.adminEmail]) {
      expect(document.body.innerHTML).not.toContain(value);
    }
    fireEvent.click(screen.getAllByRole("button", { name: "Actions" })[1]);
    const maskedActions = within(screen.getByRole("dialog", { name: "School actions" }));
    expect(maskedActions.getByRole("button", { name: "Reveal hidden email" })).toBeVisible();
    expect(document.body.innerHTML).not.toContain(school.adminName);
    expect(document.body.innerHTML).not.toContain(school.adminEmail);
    fireEvent.click(maskedActions.getByRole("button", { name: "Edit branch label" }));
    const drawer = within(screen.getByRole("dialog", { name: "Edit branch label" }));
    expect(drawer.getByRole("button", { name: "Reveal hidden name" })).toBeVisible();
    expect(drawer.getByRole("button", { name: "Show branch label field" })).toBeVisible();
    expect(document.body.innerHTML).not.toContain(school.branchLabel);
  } finally { localStorage.removeItem("melo.platform.streamPrivacy"); }
});
