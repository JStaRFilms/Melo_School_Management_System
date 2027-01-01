import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DepartureGuardProvider, DraftHeaderStatus, useDirtyForm, useDepartureGuard, useFormDraft, parseDraftPayload, type UseFormDraftOptions } from "@school/shared/drafts";
import { MobileProgressIndicator } from "../../../packages/shared/src/components/MobileProgressIndicator";
import { DraftRecoveryModal } from "../../../packages/shared/src/drafts/DraftRecoveryModal";
import { WorkspaceNavbar } from "../../../packages/shared/src/components/WorkspaceNavbar";

import { ConnectionIndicator } from "@school/ui";
import { PersistentFormDraftControls } from "../lib/components/drafts/PersistentFormDraftControls";
import type { PersistentFormDraftController } from "../lib/usePersistentFormDraft";

afterEach(() => { vi.useRealTimers(); });
const parse = (data: unknown) => parseDraftPayload("student_onboarding", data);
const payload = parse({ firstName: "Ada" });
function options(): UseFormDraftOptions<ReturnType<typeof parse>> {
  return { formKey: "student_onboarding", contextKey: "school:new", accountId: "owner", connection: { connected: true, authenticated: true, accountId: "owner" }, isDirty: true, currentData: payload, parsePayload: parse, serverDraft: null, onSave: vi.fn().mockResolvedValue({ revision: 1, lastSavedAt: 100 }), onRestore: vi.fn(), onDiscardServerDraft: vi.fn().mockResolvedValue(undefined) };
}
function deferred() { let resolve!: (value: { revision: number; lastSavedAt: number }) => void; const promise = new Promise<{ revision: number; lastSavedAt: number }>(r => { resolve = r; }); return { promise, resolve }; }

describe("awaitable draft recovery core", () => {
  it.each([
    { failure: { data: { code: "CONFLICT" } }, status: "conflict" },
    { failure: { data: { code: "EXPIRED" } }, status: "expired" },
    { failure: new Error("rejected"), status: "save_failed" },
  ])("preserves protected $status after a clean revert and reconnect", async ({ failure, status }) => {
    vi.useFakeTimers(); let o = options();
    o.onSave = vi.fn().mockRejectedValue(failure);
    const hook = renderHook(() => useFormDraft(o));
    await act(async () => { await expect(hook.result.current.retrySave()).rejects.toEqual(failure); });
    o = { ...o, isDirty: false, connection: { ...o.connection, connected: false } }; hook.rerender();
    o = { ...o, connection: { ...o.connection, connected: true } }; hook.rerender();
    expect(hook.result.current.status).toBe(status);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(o.onSave).toHaveBeenCalledTimes(1);
  });
  it("shows connected unsaved recovery until explicit retry and preserves revision conflicts", async () => {
    vi.useFakeTimers(); let o = options();
    const hook = renderHook(() => useFormDraft(o));
    await act(async () => hook.result.current.retrySave());
    o = { ...o, currentData: parse({ firstName: "Edited" }), connection: { ...o.connection, connected: false } }; hook.rerender();
    o = { ...o, connection: { ...o.connection, connected: true } }; hook.rerender();
    expect(hook.result.current.status).toBe("recovery_pending");
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(o.onSave).toHaveBeenCalledTimes(1);
    o.onSave = vi.fn().mockRejectedValue({ data: { code: "CONFLICT" } }); hook.rerender();
    await act(async () => { await expect(hook.result.current.retrySave()).rejects.toEqual({ data: { code: "CONFLICT" } }); });
    expect(o.onSave).toHaveBeenCalledWith(o.currentData, 1);
    o = { ...o, connection: { ...o.connection, connected: false } }; hook.rerender();
    o = { ...o, connection: { ...o.connection, connected: true } }; hook.rerender();
    expect(hook.result.current.status).toBe("conflict");
  });

  it("freezes a prepared submission and rejects late saves after atomic success", async () => {
    const o = options(); const hook = renderHook(() => useFormDraft(o));
    await act(async () => { expect(await hook.result.current.prepareSubmission()).toBe(1); });
    await act(async () => { await expect(hook.result.current.retrySave()).rejects.toThrow(/closed/); });
    act(() => hook.result.current.submissionSucceeded());
    await act(async () => { await expect(hook.result.current.retrySave()).rejects.toThrow(/closed/); });
    expect(o.onSave).toHaveBeenCalledTimes(1);
  });

  it("retains only account-scoped in-memory recovery above an auth-gated unmount", () => {
    let o = options();
    function Form() { const draft = useFormDraft(o); return <><span>{draft.memoryDraft ? "Memory recovery available" : "No memory recovery"}</span><button onClick={draft.resumeMemoryDraft}>Resume memory</button></>; }
    const view = render(<DepartureGuardProvider><Form /></DepartureGuardProvider>);
    view.rerender(<DepartureGuardProvider><p>Reauthenticate</p></DepartureGuardProvider>);
    o = { ...o, accountId: "other", connection: { connected: true, authenticated: true, accountId: "other" }, isDirty: false };
    view.rerender(<DepartureGuardProvider><Form /></DepartureGuardProvider>);
    expect(screen.getByText("No memory recovery")).toBeInTheDocument();
    view.rerender(<DepartureGuardProvider><p>Reauthenticate</p></DepartureGuardProvider>);
    o = { ...o, accountId: "owner", connection: { connected: true, authenticated: true, accountId: "owner" } };
    view.rerender(<DepartureGuardProvider><Form /></DepartureGuardProvider>);
    expect(screen.getByText("Memory recovery available")).toBeInTheDocument(); expect(o.onRestore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resume memory" })); expect(o.onRestore).toHaveBeenCalledWith(payload);
  });
});

function Guarded({ save = async () => {}, discard = async () => {}, onDeparture }: {
  save?: () => Promise<void>; discard?: () => Promise<void>; onDeparture?: (approved: boolean) => void;
}) {
  useDirtyForm({ name: "Enrollment", isDirty: true, save, discard });
  const guard = useDepartureGuard();
  return <><button onClick={() => void guard.requestDeparture({ kind: "branch", schoolId: "other" }).then(onDeparture)}>Switch branch</button><a href="/academic/elsewhere">Sidebar link</a></>;
}
describe("departure handshake and accessibility", () => {
  it("traps focus, Escape stays, and a failed awaited save preserves the dialog", async () => {
    const save = vi.fn().mockRejectedValue(new Error("server rejected"));
    render(<DepartureGuardProvider><Guarded save={save} /></DepartureGuardProvider>);
    const trigger = screen.getByRole("button", { name: "Switch branch" }); trigger.focus(); fireEvent.click(trigger);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stay here" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "Stay here" }), { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Discard and leave" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Save draft and leave" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("edits are still here");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument()); expect(trigger).toHaveFocus();
  });
  it.each([["save", "Save draft and leave"], ["discard", "Discard and leave"]] as const)(
    "waits for a pending %s and does not approve another departure", async (action, label) => {
      let complete!: () => void;
      const run = vi.fn(() => new Promise<void>(resolve => { complete = resolve; }));
      const onDeparture = vi.fn();
      render(<DepartureGuardProvider><Guarded {...{ [action]: run }} onDeparture={onDeparture} /></DepartureGuardProvider>);
      const switchBranch = screen.getByRole("button", { name: "Switch branch" });
      fireEvent.click(switchBranch);
      fireEvent.click(await screen.findByRole("button", { name: label }));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAttribute("aria-busy", "true");
      expect(screen.getByRole("button", { name: "Stay here" })).toBeDisabled();
      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(dialog).toBeInTheDocument();
      expect(onDeparture).not.toHaveBeenCalled();
      fireEvent.click(switchBranch);
      await waitFor(() => expect(onDeparture.mock.calls).toEqual([[false]]));
      expect(run).toHaveBeenCalledOnce();
      await act(async () => complete());
      expect(onDeparture.mock.calls).toEqual([[false], [true]]);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );
  it("guards real sidebar links and browser reload, and restores Back before prompting", async () => {
    const forward = vi.spyOn(window.history, "forward").mockImplementation(() => {});
    render(<DepartureGuardProvider><Guarded /></DepartureGuardProvider>);
    const unload = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(unload); expect(unload.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("link", { name: "Sidebar link" })); expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stay here" }));
    act(() => window.dispatchEvent(new PopStateEvent("popstate"))); expect(forward).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => window.dispatchEvent(new PopStateEvent("popstate"))); expect(await screen.findByRole("dialog")).toBeInTheDocument();
    forward.mockRestore();
  });
  it("consumes the duplicate history sentinel before confirmed link navigation", async () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const discard = vi.fn().mockResolvedValue(undefined);
    render(<DepartureGuardProvider><Guarded discard={discard} /></DepartureGuardProvider>);

    fireEvent.click(screen.getByRole("link", { name: "Sidebar link" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard and leave" }));

    await waitFor(() => expect(discard).toHaveBeenCalledOnce());
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
  });
});

describe("draft and connection status", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("puts draft actions in the workspace header without a duplicate mobile control", () => {
    const shell = (dirty: boolean) => <WorkspaceNavbar workspace="admin" currentPath="/academic/students" connectionStatus={<ConnectionIndicator connected authenticated />} renderLink={props => <a href={props.href}>{props.children}</a>}>
      <div data-testid="form-body"><DraftHeaderStatus>{dirty && <button>Preview unsaved draft</button>}</DraftHeaderStatus><MobileProgressIndicator mode="scroll" draftStatus="save_failed" /><p>Form fields</p></div>
    </WorkspaceNavbar>;
    const view = render(shell(false));
    const slot = view.container.querySelector("[data-workspace-status-slot]");
    view.rerender(shell(true));
    expect(slot).toContainElement(screen.getByRole("button", { name: "Preview unsaved draft" }));
    expect(screen.getByTestId("form-body")).not.toContainElement(screen.getByRole("button", { name: "Preview unsaved draft" }));
    expect(screen.queryByText("Save failed")).not.toBeInTheDocument();
    view.rerender(shell(false));
    expect(screen.queryByRole("button", { name: "Preview unsaved draft" })).not.toBeInTheDocument();
  });

  it("keeps compact offline unsaved edits visible in the header but clean drafts silent", () => {
    const draft: PersistentFormDraftController = {
      memoryDraft: null, resumeMemoryDraft: vi.fn(), discardMemoryDraft: vi.fn(),
      status: "connection_lost", hasUnsavedChanges: true, lastSavedAt: null, isOnline: false,
      showRecoveryModal: false, serverDraft: null, retrySave: vi.fn(async () => {}),
      handleResumeDraft: vi.fn(), handleDiscardDraft: vi.fn(async () => {}),
      prepareSubmission: vi.fn(async () => null), submissionFailed: vi.fn(), submissionSucceeded: vi.fn(),
      previewLatest: vi.fn(), dismissRecoveryModal: vi.fn(),
    };
    const shell = (controller: PersistentFormDraftController) => <WorkspaceNavbar workspace="admin" currentPath="/academic/teachers" connectionStatus={<ConnectionIndicator connected={controller.isOnline} authenticated />} renderLink={props => <a href={props.href}>{props.children}</a>}>
      <PersistentFormDraftControls draft={controller} formTitle="Teacher" isDirty={controller.hasUnsavedChanges} variant="compact" onDiscard={async () => {}} />
    </WorkspaceNavbar>;
    const view = render(shell(draft));
    const slot = view.container.querySelector("[data-workspace-status-slot]");
    expect(screen.getByRole("status")).toHaveTextContent("Server reconnecting");
    expect(slot).toContainElement(screen.getByText("Unsaved draft"));
    expect(screen.getAllByText("Unsaved draft")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
    view.rerender(shell({ ...draft, hasUnsavedChanges: false }));
    expect(screen.queryByText("Unsaved draft")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Server reconnecting");
    view.rerender(shell({ ...draft, status: "saved", hasUnsavedChanges: false, isOnline: true, lastSavedAt: 1 }));
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(screen.queryByText("Unsaved draft")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
    expect(draft.retrySave).not.toHaveBeenCalled();
  });

  it("distinguishes backend, browser and authentication state", () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const view = render(<ConnectionIndicator connected={false} authenticated />);
    expect(screen.getByRole("status")).toHaveTextContent("Server reconnecting");
    view.rerender(<ConnectionIndicator connected authenticated={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sign in required");
    online.mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("offline")); });
    expect(screen.getByRole("status")).toHaveTextContent("Browser offline");
    online.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    view.rerender(<ConnectionIndicator />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    online.mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("offline")); });
    expect(screen.getByRole("status")).toHaveTextContent("Browser offline");
  });
});
