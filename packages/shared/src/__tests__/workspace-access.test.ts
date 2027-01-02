import { describe, expect, it } from "vitest";
import {
  hasAdminWorkspaceParity,
  hasEffectiveCapability,
  type WorkspaceAccessSummary,
} from "../workspace-access";

describe("hasAdminWorkspaceParity", () => {

  it("restricts delegated non-proprietors when permission management is active", () => {
    const access: WorkspaceAccessSummary = {
      state: "ready",
      branch: { schoolId: "sch_1", name: "Alpha", slug: "alpha", status: "active" },
      membership: {
        membershipId: "m_2",
        personId: "p_2",
        displayTitle: "Principal",
        isProprietor: false,
      },
      displayTitle: "Principal",
      effectiveCapabilities: ["academic.classes.manage", "staff.list.view"],
      compatibility: {
        mode: "canonical",
        permissionManaged: true,
        legacyUserId: "u_2",
        legacyRole: "principal",
        legacyIsSchoolAdmin: true,
        adminParity: "not_applicable",
        legacyDefaultSchoolId: "sch_1",
      },
      teacherAssignments: {
        source: "domain_checks_required",
        legacyTeacherId: null,
      },
    };

    expect(hasAdminWorkspaceParity(access)).toBe(false);
    // Explicit capabilities granted
    expect(hasEffectiveCapability(access, "academic.classes.manage")).toBe(true);
    expect(hasEffectiveCapability(access, "staff.list.view")).toBe(true);
    // Sensitive / ungranted capabilities withheld
    expect(hasEffectiveCapability(access, "staff.password.reset")).toBe(false);
    expect(hasEffectiveCapability(access, "staff.account.suspend")).toBe(false);
    expect(hasEffectiveCapability(access, "finance.reports.view")).toBe(false);
  });
});
