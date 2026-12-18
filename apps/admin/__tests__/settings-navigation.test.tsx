import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { WorkspaceAccessSummary } from "@school/shared";
import { SettingsNavigationTabs } from "../app/admin/settings/components/SettingsNavigationTabs";

const mocks = vi.hoisted(() => ({
  pathname: "/admin/settings/email-domains",
  selectedSchoolId: null as string | null,
  access: undefined as WorkspaceAccessSummary | undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: mocks.access, selectedSchoolId: mocks.selectedSchoolId }) }));

const access: WorkspaceAccessSummary = {
  state: "ready",
  branch: { schoolId: "school", name: "School", slug: "school", status: "active" },
  membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: false },
  displayTitle: null,
  effectiveCapabilities: ["settings.domains.manage"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "user", legacyRole: "admin", legacyIsSchoolAdmin: false, adminParity: "review_required", legacyDefaultSchoolId: "school" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};

it("shows only the current route when staff can manage email but not other settings", () => {
  mocks.access = access;
  render(<SettingsNavigationTabs />);
  expect(screen.getAllByRole("link")).toHaveLength(1);
  const link = screen.getByRole("link", { name: "Institutional email", current: "page" });
  expect(link).toHaveAttribute("href", "/admin/settings/email-domains");
});

it("does not offer default-branch-only settings while another branch is selected", () => {
  mocks.access = { ...access, effectiveCapabilities: ["settings.branding.manage", "settings.domains.manage", "enrollment.intakes.manage"] };
  mocks.pathname = "/admin/settings";
  const view = render(<SettingsNavigationTabs />);
  expect(screen.getByRole("link", { name: "School website" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Group defaults" })).toBeVisible();
  mocks.selectedSchoolId = "other-school";
  view.rerender(<SettingsNavigationTabs />);
  expect(screen.queryByRole("link", { name: "School website" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Group defaults" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "School profile and branding", current: "page" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Admission numbering" })).toBeVisible();
});
