// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NarrativeClassPrint } from "../app/assessments/report-cards/components/NarrativeClassPrint";
import { NarrativeReview } from "../app/assessments/report-cards/components/NarrativeReview";
import { deriveSchoolTheme } from "@school/shared/theme";

const state = vi.hoisted(() => ({ empty: false, issued: false, missing: false, key: "review", publish: vi.fn() }));
const issuedAt = 1750000000000;
const snapshot = {
  schoolName: "School", reportAuthorityTitle: "Head of School", primaryColor: "#fefefe", accentColor: "#17324d", studentName: "Ada", admissionNumber: "A-1", className: "Former class",
  sessionName: "2025", termName: "First", subjects: [{ subjectId: "art", name: "Art", order: 0,
    comment: "A long comment.\n".repeat(120) }],
};
vi.mock("convex/react", () => ({
  useMutation: () => state.publish,
  useQuery: (name: string) => {
    if (name.endsWith(":getStaffPreview")) return state.issued
      ? { status: "issued", issuedAt, reviewedKey: null, snapshot }
      : { status: "draft", issuedAt: null, reviewedKey: state.key, snapshot: { ...snapshot, reportAuthorityTitle: "Director",
        subjects: state.missing ? [{ subjectId: "art", name: "Art", order: 0, comment: "" }] : snapshot.subjects,
      } };
    if (name.endsWith(":getIssuedClassBatch")) return state.empty
      ? { skipped: 0, reports: [] }
      : { skipped: 1, reports: [{ issuedAt, snapshot }] };
  },
}));
afterEach(() => {
  cleanup();
  Object.assign(state, { empty: false, issued: false, missing: false, key: "review" });
  state.publish.mockReset();
  vi.restoreAllMocks();
});
it("prints only issued snapshots with skipped count and page-safe long comments", () => {
  const { container } = render(<NarrativeClassPrint schoolId="school" classId="class" sessionId="session" termId="term" onExit={() => {}} />);
  expect(screen.getByText(/1 issued reports ready. 1 students skipped/)).toBeTruthy();
  expect(screen.getByText("School head title: Head of School")).toBeTruthy();
  expect(screen.getByText(/Former class | 2025/)).toBeTruthy();
  expect(container.querySelectorAll(".batch-sheet")).toHaveLength(1);
  const paper = container.querySelector<HTMLElement>(".batch-sheet")!;
  const theme = deriveSchoolTheme("#fefefe", "#17324d");
  expect(paper.style.getPropertyValue("--school-primary")).toBe(theme["--school-primary"]);
  expect(paper.style.getPropertyValue("--school-primary-contrast")).toBe(theme["--school-primary-contrast"]);
  expect(paper.style.getPropertyValue("--school-accent")).toBe(theme["--school-accent"]);
  expect(container.querySelector(".batch-sheet section p")?.textContent).toContain("A long comment.\nA long comment.");
  const css = container.querySelector("style")!.textContent!;
  expect(css).toContain("size: A4");
  expect(css).toContain(".rc-no-print { display: none !important; }");
  expect(css).toContain(".workspace-print-root:has(.narrative-batch) > aside { display: none !important; }");
  expect(css).toContain(".batch-sheet * { color: #111827 !important; background: white !important; }");
  expect(css).toContain(".batch-sheet h2 { border-color: #111827 !important; }");
  expect(css).toContain("section { break-inside: auto; }");
  expect(css).toContain("orphans: 3; widows: 3");
  expect(css).toContain("page-break-after: always");
  expect(container.textContent).not.toMatch(/draft|grade|score|rank/i);
});
it("shows an empty issued batch safely without a paper or print action", () => {
  state.empty = true;
  const { container } = render(<NarrativeClassPrint schoolId="school" classId="class" sessionId="session" termId="term" onExit={() => {}} />);
  expect(screen.getByRole("status").textContent).toContain("0 issued reports ready. 0 students skipped");
  expect(screen.queryByRole("button", { name: "Print issued class reports" })).toBeNull();
  expect(container.querySelector(".batch-sheet")).toBeNull();
});

it("marks staff previews as unpublished and offers print only for the issued report", () => {
  const review = () => <NarrativeReview schoolId="school" studentId="child" classId="class" sessionId="session" termId="term" />;
  const view = render(review());
  expect(screen.getByText(/Draft, not published - not visible to families/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Print issued report" })).not.toBeInTheDocument();
  expect(screen.getByText("School head title: Director")).toBeInTheDocument();
  state.issued = true;
  view.rerender(review());
  expect(screen.getByRole("button", { name: "Print issued report" })).toBeVisible();
  expect(screen.getByText("School head title: Head of School")).toBeInTheDocument();
  expect(screen.queryByText(/Draft, not published/)).not.toBeInTheDocument();
});

it("requires review of the current narrative snapshot and confirms publish before showing success", async () => {
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  let confirmPublish: () => void = () => {};
  state.publish.mockReturnValue(new Promise<void>((resolve) => { confirmPublish = resolve; }));
  const review = () => <NarrativeReview schoolId="school" studentId="child" classId="class" sessionId="session" termId="term" />;
  const view = render(review());
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByText("Ada · Former class · First · 2025")).toBeVisible();
  const checkbox = screen.getByRole("checkbox", { name: "I reviewed this preview" });
  const publish = screen.getByRole("button", { name: "Publish report" });
  expect(publish).toBeDisabled();
  fireEvent.click(checkbox);
  expect(publish).toBeEnabled();
  state.key = "changed";
  view.rerender(review());
  expect(checkbox).not.toBeChecked();
  expect(publish).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("This report has changed.");
  fireEvent.click(checkbox);
  fireEvent.click(publish);
  expect(state.publish).not.toHaveBeenCalled();
  fireEvent.click(publish);
  expect(state.publish).toHaveBeenCalledWith({ schoolId: "school", studentId: "child", classId: "class", sessionId: "session", termId: "term", reviewedKey: "changed" });
  expect(screen.getByRole("button", { name: "Publishing…" })).toBeDisabled();
  expect(screen.queryByText("Report published.")).not.toBeInTheDocument();
  state.issued = true;
  await act(async () => { confirmPublish(); view.rerender(review()); });
  expect(screen.getByRole("status")).toHaveTextContent("Report published.");
  expect(screen.getByRole("button", { name: "Print issued report" })).toBeVisible();
});

it("does not offer review or publication for a draft with missing subject comments", () => {
  state.missing = true;
  render(<NarrativeReview schoolId="school" studentId="child" classId="class" sessionId="session" termId="term" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Add comments before publishing: Art.");
  expect(screen.getByRole("checkbox", { name: "I reviewed this preview" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Publish report" })).toBeDisabled();
});
