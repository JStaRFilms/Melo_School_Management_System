import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DepartureGuardProvider, parseDraftPayload } from "@school/shared/drafts";
import { usePersistentFormDraft } from "@/usePersistentFormDraft";
import { FeePlanForm } from "../app/billing/components/forms/FeePlanForm";
import { initialFeePlanDraft } from "../app/billing/utils";
import { ReportCardBundlesScreen } from "../app/assessments/setup/report-card-bundles/components/ReportCardBundlesScreen";

const mocks = vi.hoisted(() => ({
  server: null as null | Record<string, unknown>,
  begin: vi.fn(), save: vi.fn(), discard: vi.fn(), commit: vi.fn(),
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: undefined }) }));
vi.mock("convex/react", () => ({
  useQuery: (reference: object) => {
    const symbol = Object.getOwnPropertySymbols(reference)[0];
    const name = symbol ? String((reference as Record<symbol, unknown>)[symbol]) : "";
    return name.endsWith(":getFormDraft") ? mocks.server : [];
  },
  useMutation: (reference: object) => {
    const symbol = Object.getOwnPropertySymbols(reference)[0];
    const name = symbol ? String((reference as Record<symbol, unknown>)[symbol]) : "";
    if (name.endsWith(":beginFormDraft")) return mocks.begin;
    if (name.endsWith(":saveFormDraft")) return mocks.save;
    if (name.endsWith(":discardFormDraft")) return mocks.discard;
    if (name.endsWith(":commitFormDraft")) return mocks.commit;
    throw new Error(`Unexpected mutation ${name}`);
  },
}));
afterEach(() => { mocks.server = null; vi.clearAllMocks(); });

const schoolId = "school-one" as never;
const connection = { connected: true, authenticated: true, accountId: "account-one" };
const payload = parseDraftPayload("fee_plan_builder", {
  bankAccountId: "bank-one", name: "Synthetic fees", description: "Private operational notes", currency: "NGN", billingMode: "class_default", targetClassIds: ["class-one"], installmentEnabled: true, installmentCount: "2", intervalDays: "30", firstDueDays: "14",
  lineItems: [{ label: "Tuition", amount: "5000", category: "tuition", isOptional: false }],
});



it("distinguishes a recoverable draft from a saved fee plan", () => {
  const draft = initialFeePlanDraft();
  const onSubmit = vi.fn();
  const props = { draft, onChange: vi.fn(), onSubmit, classes: [] };
  const { rerender } = render(<FeePlanForm {...props} draftStatus="saving" />);
  expect(screen.getByRole("status")).toHaveTextContent("Saving draft");
  rerender(<FeePlanForm {...props} draftStatus="saved" />);
  expect(screen.getByRole("status")).toHaveTextContent("Draft saved. No fee plan created yet.");
  expect(screen.getByRole("button", { name: "Save fee plan" })).toBeVisible();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("retains report edits made during an in-flight domain save", async () => {
  let resolveSave!: (id: string) => void;
  const onSaveScaleTemplate = vi.fn(() => new Promise<string>((resolve) => { resolveSave = resolve; }));
  render(
    <DepartureGuardProvider>
      <ReportCardBundlesScreen
        scaleTemplates={[{ _id: "scale-one", updatedAt: 1, name: "Conduct", description: "Original", options: [{ id: "excellent", label: "Excellent", shortLabel: "A", order: 0 }] }]}
        bundles={[]}
        onSaveScaleTemplate={onSaveScaleTemplate}
        onSaveBundle={vi.fn()}
        renderAssignmentPanel={() => null}
      />
    </DepartureGuardProvider>,
  );
  fireEvent.click(screen.getByText("Rating Scales"));
  const description = await screen.findByPlaceholderText("e.g. Used for Primary affective evaluation");
  fireEvent.change(description, { target: { value: "Submitted snapshot" } });
  fireEvent.click(screen.getByText("Save Scale"));
  await screen.findByText(/(Saving|Processing)\.\.\./);
  fireEvent.change(description, { target: { value: "Newer local edit" } });
  await act(async () => { resolveSave("scale-one"); });
  expect(description).toHaveValue("Newer local edit");
  expect(screen.getByText(/Unsaved [Cc]hanges/)).toBeInTheDocument();
  expect(onSaveScaleTemplate).toHaveBeenCalledTimes(1);
});
