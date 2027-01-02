import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DepartureGuardProvider, useDepartureGuard } from "@school/shared/drafts";
import { TeacherCreationForm } from "../app/academic/teachers/components/TeacherCreationForm";

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: undefined, workspaceAccess: undefined }) }));
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => mocks.mutate,
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function Leave({ onLeave }: { onLeave: () => void }) {
  const { requestDeparture } = useDepartureGuard();
  return <button onClick={async () => { if (await requestDeparture({ kind: "account" })) onLeave(); }}>Leave account</button>;
}

it("guards teacher edits after a failed submission; Stay retains them and discard clears them", async () => {
  const provision = vi.fn().mockRejectedValue(new Error("private provider detail"));
  const leave = vi.fn();
  const { container } = render(<DepartureGuardProvider><TeacherCreationForm onProvision={provision} isSubmitting={false} /><Leave onLeave={leave} /></DepartureGuardProvider>);
  const name = screen.getByLabelText("First name");
  fireEvent.change(name, { target: { value: "Synthetic" } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Teacher" } });
  fireEvent.change(screen.getByPlaceholderText("teacher@school.edu"), { target: { value: "synthetic@example.test" } });
  const form = container.querySelector("form");
  if (!form) throw new Error("Missing teacher form");
  fireEvent.submit(form);
  await screen.findByText("We could not create that teacher account right now.");
  expect(screen.queryByText("private provider detail")).toBeNull();
  expect(container.querySelector('input[type="password"]')).not.toBeNull();
  fireEvent.click(screen.getByText("Leave account"));
  await screen.findByRole("dialog");
  expect(screen.queryByText("Save draft and leave")).toBeNull();
  fireEvent.click(screen.getByText("Stay here"));
  expect(name).toHaveValue("Synthetic");
  expect(leave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Leave account"));
  fireEvent.click(await screen.findByText("Discard and leave"));
  await waitFor(() => expect(leave).toHaveBeenCalledOnce());
  expect(name).toHaveValue("");
});
