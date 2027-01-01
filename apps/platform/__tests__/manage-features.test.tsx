import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./render-with-privacy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEW_SCHOOL_MODULE_DEFAULTS } from "@school/shared";
import { ManageFeaturesModal, type SchoolFeatureSet } from "../app/schools/ManageFeaturesModal";

const mocks = vi.hoisted(() => ({
  updateFeatures: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useMutation: () => mocks.updateFeatures,
}));

vi.mock("@school/shared/toast", () => ({
  appToast: { success: mocks.success, error: mocks.error },
  getErrorMessage: (_error: unknown, fallback: string) => fallback,
}));

const disabledModules: SchoolFeatureSet = { ...NEW_SCHOOL_MODULE_DEFAULTS };

beforeEach(() => {
  mocks.updateFeatures.mockReset().mockResolvedValue({ success: true });
  mocks.success.mockReset();
  mocks.error.mockReset();
});

afterEach(cleanup);

describe("school module access", () => {
  it("saves explicit manual module selections including V2 modules", async () => {
    const onClose = vi.fn();
    render(
      <ManageFeaturesModal
        isOpen
        onClose={onClose}
        school={{ _id: "school-1", name: "Meridian Crest Academy", features: disabledModules }}
      />,
    );

    expect(screen.queryByRole("switch", { name: /school group/i })).not.toBeInTheDocument();
    const familyPortal = screen.getByRole("switch", { name: /family portal/i, checked: false });
    const collections = screen.getByRole("switch", { name: /collections and ledger/i, checked: false });
    fireEvent.click(familyPortal);
    fireEvent.click(collections);
    expect(familyPortal).toBeChecked();
    expect(collections).toBeChecked();
    expect(mocks.updateFeatures).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /save access/i }));

    await waitFor(() => {
      expect(mocks.updateFeatures).toHaveBeenCalledWith({
        schoolId: "school-1",
        features: { ...disabledModules, familyPortal: true, collectionsV2: true },
      });
    });
    expect(onClose).toHaveBeenCalled();
  });
});
