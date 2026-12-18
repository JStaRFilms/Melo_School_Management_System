import {beforeEach, expect, it, vi} from "vitest";
import {fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {getFunctionName, type FunctionReference} from "convex/server";
import SchoolSiteOperationsPage from "../app/schools/[schoolId]/site/page";
const mocks = vi.hoisted(() => ({read:vi.fn(),adopt:vi.fn(),check:vi.fn(),provider:vi.fn()}));
vi.mock("next/navigation",() => ({useParams:() => ({schoolId:"schoolSynthetic01"})}));
vi.mock("next/link",() => ({default:({children,href}:{children:React.ReactNode;href:string}) => <a href={href}>{children}</a>}));
vi.mock("convex/react",() => ({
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
    fireEvent.click(await screen.findByText("Persistent TXT proof", { selector: "summary" }));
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
  fireEvent.click(await screen.findByText("Persistent TXT proof", { selector: "summary" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Type CONFIRM PERSISTENT legacy.synthetic.edu" }),{target:{value:"CONFIRM PERSISTENT legacy.synthetic.edu"}});
  expect(screen.getByRole("button",{name:"Adopt persistent TXT proof"})).toBeDisabled();
  rendered.unmount();
  mocks.read.mockResolvedValue({...view,domains:[{...domain,ownershipProofPolicy:"persistent_authoritative_v1",expiresAt:null}]});
  render(<SchoolSiteOperationsPage />);
  expect(await screen.findByText(/Persistent authoritative TXT proof/)).toBeInTheDocument();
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
