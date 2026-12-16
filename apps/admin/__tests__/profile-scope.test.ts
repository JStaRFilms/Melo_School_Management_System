import { expect, it, vi } from "vitest";
import ClassPage from "../app/admin/records/class/page";
import { reportReturnHref } from "../app/admin/records/profile-scope";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect }));

const scope = { schoolId: "s".repeat(32), classId: "c".repeat(32), sessionId: "e".repeat(32), termId: "t".repeat(32) };

it.each([["overview", "/academic/students"], ["fees", "/billing/collections"], ["results", "/assessments/report-cards"]])(
  "redirects legacy class bookmarks with tab %s to the matching workspace", async (tab, path) => {
    await ClassPage({ searchParams: Promise.resolve({ ...scope, tab, returnTo: "//example.com" }) });
    expect(redirect).toHaveBeenLastCalledWith(`${path}?${new URLSearchParams(scope)}`);
  },
);

it("falls back to Classes without a valid class and drops malformed or repeated scope values", async () => {
  await ClassPage({ searchParams: Promise.resolve({ schoolId: scope.schoolId, classId: [scope.classId, scope.classId], termId: "../records", tab: "fees" }) });
  expect(redirect).toHaveBeenLastCalledWith(`/academic/classes?schoolId=${scope.schoolId}`);
});

it("only accepts report-card return links on student profiles", () => {
  expect(reportReturnHref("/assessments/report-cards?studentId=student&termId=term")).toBe("/assessments/report-cards?studentId=student&termId=term");
  expect(reportReturnHref("//example.com")).toBeNull();
});
