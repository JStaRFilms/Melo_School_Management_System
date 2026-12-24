import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { Id } from "@school/convex/_generated/dataModel";
import { ClassReleasePanel } from "../app/assessments/report-cards/release/ClassReleasePanel";
import type { PartialReleasePreview } from "../app/assessments/report-cards/release/PartialRelease";

const mocks = vi.hoisted(() => ({ readiness: vi.fn(), preview: vi.fn(), publish: vi.fn(), certify: vi.fn(), certificationPreview: vi.fn(), cancelSchedule: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => getFunctionName(ref).endsWith(":getClassReadiness") ? mocks.readiness(args) : undefined,
  useQueries: (requests: Record<string, { query: FunctionReference<"query">; args: unknown }>) => Object.fromEntries(
    Object.entries(requests).map(([name, { query, args }]) => [name, getFunctionName(query).endsWith(":previewClassCertification")
      ? mocks.certificationPreview(args) : mocks.preview(args)]),
  ),
  useMutation: (ref: FunctionReference<"mutation">) => getFunctionName(ref).endsWith(":publishReadyClassReports") ? mocks.publish :
    getFunctionName(ref).endsWith(":certifyClassReports") ? mocks.certify :
    getFunctionName(ref).endsWith(":cancelScheduledClassRelease") ? mocks.cancelSchedule : vi.fn(),
}));

const schoolId = "branch-b" as Id<"schools">;
const selection = { classId: "class", sessionId: "session", termId: "term" };
const releaseKind = "midterm_ca";
const context = { school: "Maple Campus", klass: "Primary 4 A", session: "2026/27", term: "Second Term",
  canExclude: true, canRelease: true, canReviewWaves: true, canCertify: true, releasesPaused: false };
const waveOne = { waveNumber: 1, releasedByName: "Kemi Sori", releasedAt: Date.UTC(2026, 9, 8, 8), publishedCount: 1, remainPendingCount: 3 };
const publication = { publicationId: "publication" as Id<"classResultPublications">, releaseMode: "partial", releasedAt: waveOne.releasedAt } as const;
const confirmation = "I reviewed the selected reports and understand that publishing makes them visible to these families now.";

function student(id: string, name: string, state: PartialReleasePreview["rows"][number]["state"], reason: string | null = null) {
  return { studentId: id as Id<"students">, name, admissionNumber: id.toUpperCase(), state,
    reason, reasonCode: reason ? "evidence_missing" : null, needsReview: state === "pending",
    releasedAt: state === "published" ? waveOne.releasedAt : null, certifiedAt: null };
}
const rows = [student("ada", "Ada Sori", "published"), student("naya", "Naya Kuro", "ready_to_publish"),
  student("lami", "Lami Taro", "ready_to_publish"), student("zuri", "Zuri Ekan", "pending", "Missing term or subject enrollment evidence"),
  student("simi", "Simi Pala", "excluded", "Withdrawn before the term")];

function preview(studentIds: string[] = []): PartialReleasePreview {
  return { publication, waves: [waveOne], rows, reviewedKey: "reviewed-wave-two",
    selection: rows.filter(row => studentIds.includes(row.studentId)).map(row => ({ studentId: row.studentId, disposition: "will_publish" })),
    counts: { publishedCount: 1, readyCount: 2, pendingCount: 1, excludedCount: 1, needsReviewCount: 1,
      publishNowCount: studentIds.length, remainPendingCount: 3 - studentIds.length }, unavailableReason: null };
}
function panel(overrides: Partial<typeof context> = {}) {
  return <ClassReleasePanel schoolId={schoolId} selection={selection} releaseKind={releaseKind} context={{ ...context, ...overrides }} />;
}
function reviewWave() {
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Naya Kuro for this wave" }));
  fireEvent.click(screen.getByRole("button", { name: "Review selected reports (1)" }));
  return within(screen.getByRole("dialog", { name: "Publish selected reports (Wave 2)" }));
}

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.readiness.mockReturnValue({ ready: false, released: { ...publication, certifiedCount: 1, eligibleCount: 4, excludedCount: 1 },
    certifiedCount: 1, eligibleCount: 4, excludedCount: 1, rows: [] });
  mocks.preview.mockImplementation(({ studentIds }: { studentIds?: string[] }) => preview(studentIds));
});

describe("Class release waves", () => {
  it("renders four distinct states, keeps evidence pending, and limits selection to ready reports", () => {
    render(panel());
    const roster = within(screen.getByRole("list", { name: "Student reports" }));
    expect(roster.getByText("Published").parentElement).toHaveClass("border-solid", "bg-status-success-bg");
    expect(roster.getAllByText("Ready to publish")).toHaveLength(2);
    expect(roster.getByText("Pending").parentElement).toHaveClass("border-dashed", "bg-status-warning-bg");
    expect(roster.getByText("Excluded").parentElement).toHaveClass("border-dotted");
    expect(roster.getByText("Needs review")).toBeVisible();
    expect(roster.getByText("Missing term or subject enrollment evidence")).toBeVisible();
    expect(roster.getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Select all ready" }));
    roster.getAllByRole("checkbox").forEach(box => expect(box).toBeChecked());
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Lami Taro for this wave" }));
    expect(screen.getByRole("button", { name: "Review selected reports (1)" })).toBeEnabled();
    expect(screen.getByRole("heading", { name: "Release waves history" })).toBeVisible();
    const history = screen.getByText("Wave 1").closest("li");
    expect(history).toHaveTextContent("Kemi Sori");
    expect(history).toHaveTextContent("1 published · 3 still unpublished after this wave");
    expect(history?.querySelector("time")).toHaveAttribute("datetime", new Date(waveOne.releasedAt).toISOString());
  });

  it("uses the server preview for the exact selection and only confirms publication after the server responds", async () => {
    mocks.publish.mockResolvedValue({ waveNumber: 2, releasedAt: waveOne.releasedAt + 1, publishedStudentIds: ["naya"], remainPendingCount: 2 });
    render(panel());
    const review = reviewWave();
    const submit = review.getByRole("button", { name: "Publish selected reports" });
    expect(review.getByText(/report to publish now/)).toHaveTextContent("1 report to publish now. 2 will remain unpublished after this wave.");
    const names = within(review.getByRole("list", { name: "Reports to publish" }));
    expect(names.getByText("Naya Kuro")).toBeVisible();
    expect(names.queryByText("Lami Taro")).not.toBeInTheDocument();
    expect(submit).toBeDisabled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(screen.queryByText("Wave 2 was published.", { exact: false })).not.toBeInTheDocument();
    fireEvent.click(review.getByRole("checkbox", { name: confirmation }));
    fireEvent.click(submit);
    expect(mocks.publish).toHaveBeenCalledWith({ schoolId, ...selection, releaseKind, studentIds: ["naya"],
      reviewedKey: "reviewed-wave-two", idempotencyKey: expect.stringMatching(/^[\da-f-]{36}$/i), confirmation });
    expect(await screen.findByText("Wave 2 was published. Updating the roster…")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("rejects stale reviews without resubmitting and requires a new selection, acknowledgement and key", async () => {
    mocks.publish.mockRejectedValueOnce(new ConvexError("Reports or roster changed since review. Review the class again."));
    mocks.publish.mockResolvedValueOnce({ waveNumber: 2, releasedAt: waveOne.releasedAt + 1, publishedStudentIds: ["naya"], remainPendingCount: 2 });
    render(panel());
    const review = reviewWave();
    fireEvent.click(review.getByRole("checkbox", { name: confirmation }));
    fireEvent.click(review.getByRole("button", { name: "Publish selected reports" }));
    expect(await review.findByRole("alert")).toHaveTextContent("Refresh the roster and review your selection again");
    expect(review.queryByRole("button", { name: "Publish selected reports" })).not.toBeInTheDocument();
    fireEvent.click(review.getByRole("button", { name: "Refresh roster" }));
    expect(mocks.preview).toHaveBeenLastCalledWith({ schoolId, ...selection, releaseKind, studentIds: [] });
    expect(screen.getByRole("checkbox", { name: "Select Naya Kuro for this wave" })).not.toBeChecked();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    mocks.preview.mockImplementation(({ studentIds }: { studentIds?: string[] }) => ({ ...preview(studentIds), reviewedKey: "fresh-review" }));
    const nextReview = reviewWave();
    const submit = nextReview.getByRole("button", { name: "Publish selected reports" });
    expect(submit).toBeDisabled();
    fireEvent.click(nextReview.getByRole("checkbox", { name: confirmation }));
    fireEvent.click(submit);
    expect(await screen.findByText("Wave 2 was published. Updating the roster…")).toBeVisible();
    expect(mocks.publish.mock.calls[1][0]).toMatchObject({ reviewedKey: "fresh-review" });
    expect(mocks.publish.mock.calls[0][0].idempotencyKey).not.toEqual(mocks.publish.mock.calls[1][0].idempotencyKey);
  });

  it("checks an uncertain outcome with the original idempotency key and selection", async () => {
    mocks.publish.mockRejectedValueOnce(new Error("request interrupted"));
    mocks.publish.mockResolvedValueOnce({ replayed: true, waveNumber: 2, releasedAt: waveOne.releasedAt + 1,
      publishedStudentIds: ["naya"], remainPendingCount: 2 });
    render(panel());
    const review = reviewWave();
    fireEvent.click(review.getByRole("checkbox", { name: confirmation }));
    fireEvent.click(review.getByRole("button", { name: "Publish selected reports" }));
    expect(await review.findByRole("alert")).toHaveTextContent("couldn’t confirm whether this wave was published");
    expect(screen.queryByText(/Wave 2 was published/)).not.toBeInTheDocument();
    fireEvent.click(review.getByRole("button", { name: "Check publication again" }));
    expect(await screen.findByText("Wave 2 was published. Updating the roster…")).toBeVisible();
    expect(mocks.publish.mock.calls[1]).toEqual(mocks.publish.mock.calls[0]);
  });

  it("opens the wave review for a mixed class before its first publication, but not when paused", () => {
    mocks.readiness.mockReturnValue({ ready: false, released: null, certifiedCount: 2, eligibleCount: 3, excludedCount: 1, rows: [
      { ...rows[1], status: "certified" }, { ...rows[3], status: "blocked", canExclude: true },
    ] });
    mocks.preview.mockImplementation(({ studentIds }: { studentIds?: string[] }) => {
      const current = preview(studentIds);
      return { ...current, publication: null, waves: [], rows: rows.slice(1), counts: { ...current.counts, publishedCount: 0 } };
    });
    const { rerender } = render(panel());
    expect(screen.getByRole("button", { name: "Review release" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Select all ready" }));
    fireEvent.click(screen.getByRole("button", { name: "Review selected reports (2)" }));
    expect(screen.getByRole("dialog", { name: "Publish selected reports (Wave 1)" })).toBeVisible();
    rerender(panel({ canRelease: false, releasesPaused: true }));
    expect(screen.getByRole("button", { name: "Publish selected reports" })).toBeDisabled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});

it("keeps scheduled release cancellation available while releases are paused and offers no waves", async () => {
  mocks.readiness.mockReturnValue({ ready: false, released: null, activePublication: { status: "scheduled", releasedAt: waveOne.releasedAt, scheduledFor: waveOne.releasedAt },
    certifiedCount: 2, eligibleCount: 2, excludedCount: 0, rows: [] });
  render(<ClassReleasePanel schoolId={schoolId} selection={selection} releaseKind={releaseKind}
    context={{ ...context, canRelease: false, releasesPaused: true, canCancelScheduled: true }} />);
  expect(screen.getByRole("heading", { name: "Scheduled for release" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Select all ready" })).not.toBeInTheDocument();
  expect(mocks.preview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel scheduled release" }));
  expect(mocks.cancelSchedule).toHaveBeenCalledWith({ schoolId, ...selection, releaseKind });
  await waitFor(() => expect(screen.getByRole("button", { name: "Cancel scheduled release" })).toBeEnabled());
});

it("opens bulk certification from Class Release and preserves the report type through review and commit", async () => {
  const readyRows = ["Naya", "Ada", "Simi", "Zuri"].map(name => ({ studentId: name.toLowerCase(), studentName: name,
    status: "ready", reviewedKey: `review-${name}`, admissionNumber: name }));
  mocks.certificationPreview.mockReturnValue({ nextPage: null, rows: [...readyRows,
    { studentId: "lami", studentName: "Lami", admissionNumber: "005", status: "blocked", blockers: ["missing_scores", "missing_prior_scores"],
      missingScores: [{ subjectName: "Maths", subjectId: "maths" }], missingPrior: [{ subjectName: "English" }] },
    { studentId: "ike", studentName: "Ike", admissionNumber: "006", status: "already_certified", issuedAt: waveOne.releasedAt },
  ] });
  mocks.certify.mockResolvedValue({ outcomes: [{ studentId: "naya", status: "certified" }, { studentId: "ada", status: "already_certified" },
    { studentId: "simi", status: "changed" }, { studentId: "zuri", status: "blocked", blockers: ["missing_scores"] }] });
  render(panel({ canRelease: false, releasesPaused: true }));
  expect(screen.getByText("Certifying saves fixed copies and does not publish reports to parents.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Review bulk certification" }));
  const dialog = within(screen.getByRole("dialog", { name: "Bulk report-card certification" }));
  expect(dialog.getByText("Blocked")).toBeVisible();
  expect(dialog.getAllByText("Ready to certify")).toHaveLength(4);
  expect(dialog.getByText("Already certified")).toBeVisible();
  expect(dialog.getByText("Missing scores: Maths")).toBeVisible();
  expect(dialog.getByRole("link", { name: "Open score entry for Lami" })).toHaveAttribute("href", expect.stringContaining("subjectId=maths"));
  expect(dialog.getByRole("link", { name: "Open historical backfill" })).toHaveAttribute("href", "/assessments/report-cards/backfill?sessionId=session&classId=class");
  expect(dialog.getAllByRole("checkbox")).toHaveLength(4);
  expect(mocks.certificationPreview).toHaveBeenCalledWith({ schoolId, ...selection, releaseKind, pageSize: 8 });
  dialog.getAllByRole("checkbox").forEach(box => fireEvent.click(box));
  fireEvent.click(dialog.getByRole("button", { name: "Review selected (4)" }));
  expect(mocks.certify).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Confirm certification" }));
  const results = within(await dialog.findByRole("list", { name: "Certification outcomes" }));
  expect(results.getByText("Naya").closest("li")).toHaveTextContent("Certified");
  expect(results.getByText("Ada").closest("li")).toHaveTextContent("Already certified");
  expect(results.getByText("Simi").closest("li")).toHaveTextContent("Changed since review. Review again.");
  expect(results.getByText("Zuri").closest("li")).toHaveTextContent("Blocked: Missing scores");
  await waitFor(() => expect(mocks.certify).toHaveBeenCalledWith({ schoolId, ...selection, releaseKind, idempotencyKey: expect.any(String),
    selected: readyRows.map(({ studentId, reviewedKey }) => ({ studentId, reviewedKey })) }));
  expect(mocks.publish).not.toHaveBeenCalled();
});
