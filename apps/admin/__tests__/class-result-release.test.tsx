import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { appToast } from "@school/shared/toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ClassReleasePanel } from "../app/assessments/report-cards/release/ClassReleasePanel";
import type { Id } from "../../../packages/convex/_generated/dataModel";

vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn() } }));

const mocks = vi.hoisted(() => ({ query: vi.fn(), individualReview: vi.fn(), release: vi.fn(), releaseStudent: vi.fn(), exclude: vi.fn(), restore: vi.fn(), pause: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => getFunctionName(ref).endsWith(":getIndividualReleaseReview")
    ? args === "skip" ? undefined : mocks.individualReview(args)
    : mocks.query(ref, args),
  useMutation: (ref: FunctionReference<"mutation">) => {
    const name = getFunctionName(ref);
    if (name.endsWith(":excludeStudent")) return mocks.exclude;
    if (name.endsWith(":restoreExcludedStudent")) return mocks.restore;
    if (name.endsWith(":releaseExcludedStudent")) return mocks.releaseStudent;
    if (name.endsWith(":setReleasesPaused")) return mocks.pause;
    return mocks.release;
  },
}));
const schoolId = "school" as Id<"schools">;
const selection = { sessionId: "session", termId: "term", classId: "class" };
const context = { school: "Example School", session: "2026", term: "First", klass: "Year 1", canRelease: true, canExclude: false, canReleaseIndividual: false };
const roster = {
  released: null, eligibleCount: 2, certifiedCount: 1, excludedCount: 0, ready: false, reviewKey: "review-1",
  rows: [{ studentId: "a", name: "Amina", admissionNumber: "001", status: "certified", reason: null, reasonCode: null, canExclude: true, approvedBy: null },
    { studentId: "b", name: "Bola", admissionNumber: "002", status: "blocked", reason: "Report not certified", reasonCode: "not_certified", canExclude: true, approvedBy: null }],
};
function view(overrides = {}, access: typeof context & { releasesPaused?: boolean } = context) {
  mocks.query.mockReturnValue({ ...roster, ...overrides });
  return render(<ClassReleasePanel schoolId={schoolId} selection={selection} context={access} />);
}

beforeEach(() => { vi.clearAllMocks(); });
describe("release to one excluded student", () => {
  const excluded = { ...roster.rows[1], status: "excluded", reason: "Outstanding school fees", exclusionSource: "manual",
    activeExclusionId: "exclusion-2", individuallyReleasedAt: null, canExclude: false };
  const released = { releasedAt: 1000, releasedByName: "Ms Cole", eligibleCount: 1, certifiedCount: 1, excludedCount: 1 };
  const access = { ...context, canReleaseIndividual: true };

  it("requires fresh review, clearance and a reason, then releases only the chosen student", async () => {
    mocks.individualReview.mockReturnValue({ reviewedKey: "individual-1", certifiedAt: 900 });
    mocks.releaseStudent.mockResolvedValue(1500);
    const { rerender } = view({ released, rows: [roster.rows[0], excluded] }, access);
    const opener = screen.getByRole("button", { name: "Release to this student" });
    opener.focus(); fireEvent.click(opener);
    expect(screen.getByRole("dialog")).toHaveTextContent("Outstanding school fees");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(opener).toHaveFocus();
    expect(mocks.releaseStudent).not.toHaveBeenCalled();
    fireEvent.click(opener);
    const submit = screen.getByRole("button", { name: "Release report" });
    const confirm = screen.getByRole("checkbox", { name: /I confirmed this student is cleared/ });
    const notify = screen.getByRole("checkbox", { name: /Show a report update/ });
    expect(submit).toBeDisabled();
    expect(notify).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Reason for release"), { target: { value: "Payment confirmed by the bursar" } });
    expect(submit).toBeDisabled();
    fireEvent.click(confirm);
    fireEvent.click(notify);
    expect(submit).toBeEnabled();
    mocks.individualReview.mockReturnValue({ reviewedKey: "individual-2", certifiedAt: 950 });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={access} />);
    expect(confirm).not.toBeChecked();
    expect(submit).toBeDisabled();
    fireEvent.click(confirm);
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.releaseStudent).toHaveBeenCalledWith({ schoolId, ...selection, releaseKind: "full_term", exclusionId: "exclusion-2",
      reviewedKey: "individual-2", reason: "Payment confirmed by the bursar", confirmation: true, notifyFamily: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(appToast.success).toHaveBeenCalledWith("Report released to the student's family.");
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.restore).not.toHaveBeenCalled();
  });

  it("shows why release is blocked and offers the report review link", () => {
    mocks.individualReview.mockReturnValue({ unavailableReason: "Certify this student's report card before releasing it." });
    view({ released, rows: [excluded] }, access);
    fireEvent.click(screen.getByRole("button", { name: "Release to this student" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Certify this student's report card");
    expect(screen.getByRole("button", { name: "Release report" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Review report card" })).toHaveAttribute("href", expect.stringContaining("studentId=b"));
  });

  it("hides the action without permission and shows the separate release after publication", () => {
    const { rerender } = view({ released, rows: [excluded] });
    expect(screen.queryByRole("button", { name: "Release to this student" })).not.toBeInTheDocument();
    mocks.query.mockReturnValue({ ...roster, released, rows: [{ ...excluded, individuallyReleasedAt: 1500 }] });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={access} />);
    expect(screen.getByText("Released individually")).toBeInTheDocument();
    expect(screen.getByText("Excluded at release").nextElementSibling).toHaveTextContent("1");
    expect(screen.queryByRole("button", { name: "Release to this student" })).not.toBeInTheDocument();
  });
});

describe("class result release", () => {
  it("shows withheld certified counts and blocks release while a report is missing", () => {
    view();
    expect(screen.getByText("Not published")).toBeInTheDocument();
    expect(screen.getByText("Missing certification").nextElementSibling).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "Review release" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Review report card" })).toHaveAttribute("href", "/assessments/report-cards?sessionId=session&termId=term&classId=class&studentId=b&schoolId=school&releaseKind=full_term");
  });
  it("respects server-derived role flags and names exclusions", () => {
    view({ excludedCount: 1, rows: [{ ...roster.rows[1], status: "excluded", reason: "Withdrawn after term close", reasonCode: "excluded", exclusionSource: "manual", archivedAt: null, termStartDate: null, canExclude: false, approvedByName: "Ms Cole" }] });
    expect(screen.getByText("Withdrawn after term close")).toBeInTheDocument();
    expect(screen.getByText("Approved by Ms Cole")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Exclude student" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review release" })).toBeInTheDocument();
  });
  it.each([false, true])("shows policy dates without an approver on the frozen=%s roster", frozen => {
    const archivedAt = Date.UTC(2026, 8, 1, 9), termStartDate = Date.UTC(2026, 8, 7, 8);
    view({ eligibleCount: 1, certifiedCount: 1, excludedCount: 1,
      released: frozen ? { releasedAt: Date.UTC(2026, 8, 8), releasedByName: "Ms Cole", eligibleCount: 1, certifiedCount: 1, excludedCount: 1 } : null,
      rows: [roster.rows[0], { ...roster.rows[1], status: "excluded", reason: "Archived before this term began.", reasonCode: "archived_before_term", exclusionSource: "archived_before_term", approvedByName: null, canExclude: false, archivedAt, termStartDate }],
    }, { ...context, canExclude: true });
    const policyRow = screen.getByText("Archived before term").closest("li");
    expect(policyRow).toHaveTextContent(`Archived ${new Date(archivedAt).toLocaleString()}. This term began ${new Date(termStartDate).toLocaleString()}.`);
    expect(policyRow).not.toHaveTextContent("Approved by");
    expect(policyRow).not.toHaveTextContent("Staff member");
    expect(policyRow).not.toHaveTextContent("Exclude student");
    expect(screen.getByText(frozen ? "Excluded at release" : "Excluded").nextElementSibling).toHaveTextContent("1");
    expect(screen.getByText("Missing certification").nextElementSibling).toHaveTextContent("0");
  });
  it.each([
    ["withdrawn", "Withdrawn before term", "Withdrawn before this term began."],
    ["suspended", "Suspended before term", "Suspended before this term began."],
  ] as const)("shows %s departed-before-term policy exclusion without an approver", (departureStatus, badge, reason) => {
    const termStartDate = Date.UTC(2026, 8, 7, 8);
    view({ eligibleCount: 1, certifiedCount: 1, excludedCount: 1,
      rows: [roster.rows[0], { ...roster.rows[1], status: "excluded", reason, reasonCode: "departed_before_term", exclusionSource: "departed_before_term", approvedByName: null, canExclude: false, archivedAt: null, departureStatus, departureDay: "2026-09-01", termStartDate }],
    }, { ...context, canExclude: true });
    const policyRow = screen.getByText(badge).closest("li");
    expect(policyRow).toHaveTextContent(reason);
    expect(policyRow).toHaveTextContent(`effective 2026-09-01. This term began ${new Date(termStartDate).toLocaleString()}.`);
    expect(policyRow).not.toHaveTextContent("Approved by");
    expect(policyRow).not.toHaveTextContent("Exclude student");
  });
  it("requires confirmation, traps focus and submits the reviewed key", async () => {
    mocks.release.mockResolvedValue({ releasedAt: 1000, releasedBy: "officer", eligibleCount: 1, certifiedCount: 1, excludedCount: 0 });
    view({ ready: true, eligibleCount: 1, certifiedCount: 1, rows: [roster.rows[0]] });
    const opener = screen.getByRole("button", { name: "Review release" });
    opener.focus(); fireEvent.click(opener);
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Release class results?" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Release class results" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Release class results" }));
    await waitFor(() => expect(mocks.release).toHaveBeenCalledWith(expect.objectContaining({ schoolId, reviewedKey: "review-1", confirmation: "I reviewed this roster and understand that releasing it makes these reports visible to families." })));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(appToast.success).toHaveBeenCalledWith("Released to families.");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Released to families" })).toHaveFocus());
    expect(screen.getByText(/Original release:/)).toHaveTextContent("Staff member");
    expect(screen.getByText(/Original release:/)).not.toHaveTextContent("officer");
  });
  it("rejects stale reviews and clears confirmation across tuple remounts", async () => {
    mocks.release.mockRejectedValue(new Error("Roster changed or is not ready; review again"));
    const props = { ready: true, eligibleCount: 1, certifiedCount: 1, rows: [roster.rows[0]] };
    const { rerender } = view(props);
    fireEvent.click(screen.getByRole("button", { name: "Review release" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Release class results" }));
    await waitFor(() => expect(screen.getByText("The roster changed. Review the updated list before releasing.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Release class results" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("The roster changed. Close this window");
    rerender(<ClassReleasePanel key="different-tuple" schoolId={schoolId} selection={{ ...selection, termId: "other" }} context={{ ...context, term: "Second" }} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review release" })).toBeEnabled();
  });
  it("announces a new review key in the open release dialog", () => {
    const props = { ready: true, eligibleCount: 1, certifiedCount: 1, rows: [roster.rows[0]] };
    const { rerender } = view(props);
    fireEvent.click(screen.getByRole("button", { name: "Review release" }));
    fireEvent.click(screen.getByRole("checkbox"));
    mocks.query.mockReturnValue({ ...roster, ...props, reviewKey: "review-2" });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={context} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The roster changed. Close this window");
    expect(screen.getByRole("button", { name: "Release class results" })).toBeDisabled();
  });
  it("keeps the original release metadata on an already released tuple", () => {
    view({ released: { releasedAt: 1000, releasedBy: "opaque-user-id", releasedByName: "Mr Hale", eligibleCount: 1, certifiedCount: 1, excludedCount: 0 }, ready: false });
    expect(screen.getByText(/Original release:/)).toHaveTextContent("Mr Hale");
    expect(screen.getByText(/Original release:/)).not.toHaveTextContent("opaque-user-id");
    expect(screen.queryByRole("button", { name: "Review release" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Exclude student" })).not.toBeInTheDocument();
  });
  it("uses server exclusion permission and reason code, never reason prose", () => {
    view({ rows: [{ ...roster.rows[1], reason: "Report not certified", reasonCode: "enrollment_unverified", canExclude: false }] }, { ...context, canExclude: true });
    expect(screen.getByText("Contact your school administrator for review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Exclude student" })).not.toBeInTheDocument();
  });
  it("keeps frozen release status during a school pause and blocks even an exam officer", () => {
    const { rerender } = view({ ready: true, eligibleCount: 1, certifiedCount: 1, rows: [roster.rows[0]] }, { ...context, releasesPaused: true });
    expect(screen.getByRole("button", { name: "Review release" })).toBeDisabled();
    expect(screen.getByText("New class releases are paused for this school.")).toBeInTheDocument();
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={{ ...context, releasesPaused: true }} />);
    mocks.query.mockReturnValue({ ...roster, released: { releasedAt: 1000, releasedBy: "officer", eligibleCount: 1, certifiedCount: 1, excludedCount: 0 } });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={{ ...context, releasesPaused: true }} />);
    expect(screen.getByRole("heading", { name: "Released to families" })).toBeInTheDocument();
    expect(screen.getByText(/Original release:/)).toHaveTextContent("Staff member");
  });
  it("lets an admin review and exclude the archived missing-evidence row without a contact-admin instruction", async () => {
    mocks.exclude.mockResolvedValue(1000);
    const { rerender } = view({ rows: [{ ...roster.rows[1], reason: "Missing term or subject enrollment evidence",
      reasonCode: "evidence_missing", canExclude: true }] }, { ...context, canExclude: true });
    expect(screen.queryByText("Contact your school administrator for review")).not.toBeInTheDocument();
    expect(screen.getByText("Review this student before excluding them from this release.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review release" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Exclude student" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Bola (002) from Example School / Year 1 / 2026 / First");
    expect(screen.getByRole("dialog")).toHaveTextContent("This student will not receive this class release");
    expect(screen.getByRole("button", { name: "Confirm exclusion" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.exclude).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Exclude student" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), { target: { value: "Archived pupil has no marks for this term" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm exclusion" }));
    await waitFor(() => expect(mocks.exclude).toHaveBeenCalledWith({ schoolId, ...selection, releaseKind: "full_term",
      studentId: "b", reason: "Archived pupil has no marks for this term" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(appToast.success).toHaveBeenCalledWith("Exclusion recorded. Review the updated roster.");
    mocks.query.mockReturnValue({ ...roster, ready: true, eligibleCount: 1, excludedCount: 1,
      rows: [roster.rows[0], { ...roster.rows[1], status: "excluded", reason: "Archived pupil has no marks for this term",
        reasonCode: "excluded", canExclude: false, approvedByName: "Admin" }] });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={{ ...context, canExclude: true }} />);
    expect(screen.getByText("Approved by Admin")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review release" })).toBeEnabled();
  });
  it("directs non-admin staff to an administrator for the same missing-evidence row", () => {
    view({ rows: [{ ...roster.rows[1], reason: "Missing term or subject enrollment evidence", reasonCode: "evidence_missing", canExclude: true }] });
    expect(screen.getByText("Contact your school administrator for review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Exclude student" })).not.toBeInTheDocument();
  });
  it("lets only school admins submit a specific reason", async () => {
    mocks.exclude.mockResolvedValue(1000);
    view({}, { ...context, canRelease: false, canExclude: true });
    expect(screen.queryByRole("button", { name: "Review release" })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Exclude student" })[0]);
    expect(screen.getByRole("button", { name: "Confirm exclusion" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), { target: { value: "Reviewed withdrawal record" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm exclusion" }));
    await waitFor(() => expect(mocks.exclude).toHaveBeenCalledWith(expect.objectContaining({ schoolId, studentId: "a", reason: "Reviewed withdrawal record" })));
  });

  it("lets only school admins undo an exclusion before release with explicit confirmation and reason", async () => {
    mocks.restore.mockResolvedValue(2000);
    const excludedRoster = {
      excludedCount: 1,
      eligibleCount: 1,
      certifiedCount: 1,
      ready: true,
      rows: [
        roster.rows[0],
        {
          ...roster.rows[1],
          status: "excluded",
          reason: "Excluded by mistake",
          reasonCode: "excluded",
          canExclude: false,
          canRestore: true,
          activeExclusionId: "excl-1" as Id<"classResultExclusions">,
          approvedByName: "Ms Cole",
        },
      ],
    };

    const { rerender } = view(excludedRoster, { ...context, canExclude: false });
    expect(screen.queryByRole("button", { name: "Undo exclusion" })).not.toBeInTheDocument();

    mocks.query.mockReturnValue({ ...roster, ...excludedRoster });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={{ ...context, canExclude: true }} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo exclusion" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Undo student exclusion?");
    expect(dialog).toHaveTextContent("Original exclusion reason: Excluded by mistake");
    const confirmBtn = screen.getByRole("button", { name: "Confirm restoration" });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), {
      target: { value: "Student should remain included in this release" },
    });
    expect(confirmBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox"));
    expect(confirmBtn).toBeEnabled();

    // If a replacement exclusion arrives while the dialog is open, Confirm restoration disables.
    mocks.query.mockReturnValue({
      ...roster,
      ...excludedRoster,
      rows: [
        roster.rows[0],
        { ...excludedRoster.rows[1], activeExclusionId: "excl-2" as Id<"classResultExclusions"> },
      ],
    });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={{ ...context, canExclude: true }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This exclusion changed.");
    expect(screen.getByRole("button", { name: "Confirm restoration" })).toBeDisabled();

    // Restore original activeExclusionId and submit cleanly.
    mocks.query.mockReturnValue({ ...roster, ...excludedRoster });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={{ ...context, canExclude: true }} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm restoration" }));

    await waitFor(() =>
      expect(mocks.restore).toHaveBeenCalledWith({
        schoolId,
        ...selection,
        releaseKind: "full_term",
        studentId: "b",
        exclusionId: "excl-1",
        reason: "Student should remain included in this release",
        confirmation: "I reviewed this student and want to restore them to the class release roster.",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(appToast.success).toHaveBeenCalledWith("Exclusion undone. Review the updated roster.");

    // Released rosters never expose Undo exclusion even for school admins.
    mocks.query.mockReturnValue({
      ...roster,
      ...excludedRoster,
      released: { releasedAt: 3000, releasedByName: "Mr Hale", eligibleCount: 1, certifiedCount: 1, excludedCount: 1 },
    });
    rerender(<ClassReleasePanel schoolId={schoolId} selection={selection} context={{ ...context, canExclude: true }} />);
    expect(screen.queryByRole("button", { name: "Undo exclusion" })).not.toBeInTheDocument();
  });

  it("highlights outdated pre-release certifications with changed-area chips and live preview link", () => {
    view({
      ready: false,
      eligibleCount: 2,
      certifiedCount: 1,
      rows: [
        roster.rows[0],
        {
          ...roster.rows[1],
          status: "blocked",
          reason: "Report changed after certification — review and re-certify",
          reasonCode: "certification_outdated",
          changedAreas: ["scores", "comments"],
          issuedRevision: 1,
          canExclude: true,
        },
      ],
    });
    expect(screen.getByText(/1 certified report changed after certification/i)).toBeInTheDocument();
    expect(screen.getByText("Needs re-certification")).toBeInTheDocument();
    expect(screen.getByText("Scores")).toBeInTheDocument();
    expect(screen.getByText("Comments")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Review & re-certify/i })).toHaveAttribute(
      "href",
      "/assessments/report-cards?sessionId=session&termId=term&classId=class&studentId=b&schoolId=school&releaseKind=full_term&preview=live",
    );
    expect(screen.getByRole("button", { name: "Review release" })).toBeDisabled();
  });

  it("surfaces post-release live drift, revision badges, and search/status filtering", () => {
    view({
      released: {
        releasedAt: 3000,
        releasedByName: "Mr Hale",
        eligibleCount: 2,
        certifiedCount: 2,
        excludedCount: 0,
      },
      eligibleCount: 2,
      certifiedCount: 2,
      rows: [
        {
          ...roster.rows[0],
          issuedRevision: 2,
          amendmentCount: 1,
          amendedAt: 4000,
          liveDrift: "current",
          changedAreas: [],
        },
        {
          ...roster.rows[1],
          status: "certified",
          reason: null,
          reasonCode: null,
          issuedRevision: 1,
          amendmentCount: 0,
          amendedAt: null,
          liveDrift: "outdated",
          changedAreas: ["attendance"],
        },
      ],
    });
    expect(screen.getByText("1 amended after release")).toBeInTheDocument();
    expect(screen.getByText("Rev. 2")).toBeInTheDocument();
    expect(screen.getByText("Amended")).toBeInTheDocument();
    expect(screen.getByText("Live changes")).toBeInTheDocument();
    expect(screen.getByText("Attendance")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Review & amend/i })).toHaveAttribute(
      "href",
      "/assessments/report-cards?sessionId=session&termId=term&classId=class&studentId=b&schoolId=school&releaseKind=full_term&preview=live",
    );

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter roster" }), {
      target: { value: "Amina" },
    });
    expect(screen.getByText("Amina")).toBeInTheDocument();
    expect(screen.queryByText("Bola")).not.toBeInTheDocument();
  });

  it("labels historical released rows without live drift checks accurately", () => {
    view({
      released: {
        releasedAt: 3000,
        releasedByName: "Mr Hale",
        eligibleCount: 1,
        certifiedCount: 1,
        excludedCount: 0,
      },
      eligibleCount: 1,
      certifiedCount: 1,
      rows: [
        {
          ...roster.rows[0],
          issuedRevision: 1,
          amendmentCount: 0,
          amendedAt: null,
          liveDrift: null,
          changedAreas: [],
        },
      ],
    });
    expect(screen.getByText("Live changes not checked")).toBeInTheDocument();
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
  });
});
