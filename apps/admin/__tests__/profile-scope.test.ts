import { describe, expect, it } from "vitest";
import type { WorkspaceAccessSummary } from "@school/shared";
import { getProfileTab, getProfileTabs, profileHrefWith, reportReturnHref } from "../app/admin/records/profile-scope";

type Ready = Extract<WorkspaceAccessSummary, { state: "ready" }>;
function access(...effectiveCapabilities: Ready["effectiveCapabilities"]): Ready {
  return {
    state: "ready", branch: { schoolId: "school", name: "School", slug: "school", status: "active" },
    membership: null, displayTitle: null, effectiveCapabilities,
    compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "legacy", legacyRole: "admin", legacyIsSchoolAdmin: false, adminParity: "review_required", legacyDefaultSchoolId: "school" },
    teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
  };
}

describe("record profile tabs", () => {
  it("ignores a direct Fees or Roster request without the matching capability", () => {
    const tabs = getProfileTabs("class", access("academic.classes.manage", "academic.report_cards.preview"));
    expect(tabs).toEqual(["overview", "results", "attendance"]);
    expect(getProfileTab(tabs, "fees")).toBe("overview");
    expect(getProfileTab(tabs, "roster")).toBe("overview");
    expect(getProfileTabs("student", access("academic.report_cards.preview"))).toEqual(tabs);
  });

  it("adds only applicable tabs and retains the class and period when switching", () => {
    const viewer = access("academic.classes.manage", "enrollment.intakes.manage", "finance.reports.view", "academic.report_cards.preview");
    expect(getProfileTabs("class", viewer)).toEqual(["overview", "fees", "results", "attendance", "roster"]);
    expect(getProfileTabs("staff", viewer)).toEqual(["overview"]);
    expect(profileHrefWith(new URLSearchParams("classId=class&sessionId=session&termId=term&tab=fees"), { tab: "results" }))
      .toBe("?classId=class&sessionId=session&termId=term&tab=results");
    expect(reportReturnHref("/assessments/report-cards?studentId=student&termId=term")).toBe("/assessments/report-cards?studentId=student&termId=term");
    expect(reportReturnHref("//example.com")).toBeNull();
  });
});
