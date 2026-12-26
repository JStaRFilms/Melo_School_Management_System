import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { RequestForQueries } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import ClassReleasePage from "../app/assessments/report-cards/release/page";
import { recovery, useRecoveryQuery, type RecoveryScope } from "../app/assessments/report-cards/release/historicalRecoveryUi";

const mocks = vi.hoisted(() => ({
  url: "sessionId=session&termId=term&classId=class", active: false, canPublish: true, canManageRules: true,
  requests: vi.fn<[RequestForQueries], void>(),
  liveQuery: vi.fn(), review: vi.fn(), recordRules: vi.fn(), confirmEvidence: vi.fn(), certify: vi.fn(), release: vi.fn(),
}));
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ usePathname: () => "/assessments/report-cards/release",
  useSearchParams: () => new URLSearchParams(mocks.url), useRouter: () => router }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "school" },
  effectiveCapabilities: mocks.canManageRules ? ["academic.grading_bands.manage"] : [] } }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminFeatures: () => ({ bulkCertification: false }), useAdminNavigation: () => ({
  pathname: "/assessments/report-cards/release", sections: [], access: { state: "ready", effectiveCapabilities: [], branch: { schoolId: "school" } },
}) }));
const endpoint = (ref: FunctionReference<"query"> | FunctionReference<"mutation">) => getFunctionName(ref).split(":").at(-1);
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args !== "skip" ? mocks.liveQuery(endpoint(ref), args) : undefined,
  useQueries(requests: RequestForQueries) {
    // Convex updates subscription state during render when the request map changes.
    const [previous, setPrevious] = useState(requests);
    if (previous !== requests) setPrevious(requests);
    mocks.requests(requests);
    return Object.fromEntries(Object.entries(requests).map(([key, { query, args }]) => [key, mocks.liveQuery(endpoint(query), args)]));
  },
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }),
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: unknown) => mocks.review(endpoint(ref), args) }),
  useMutation: (ref: FunctionReference<"mutation">) => {
    switch (endpoint(ref)) {
      case "recordHistoricalGradingPolicyRecovery": return mocks.recordRules;
      case "confirmHistoricalEnrollmentEvidence": return mocks.confirmEvidence;
      case "certifyHistoricalReport": return mocks.certify;
      case "releaseHistoricalClassResults": return mocks.release;
      default: return vi.fn();
    }
  },
}));
const scope = { schoolId: "school", sessionId: "session", termId: "term", classId: "class" };
const period = { schoolId: "school", sessionId: "session", termId: "term" };
const digest = "a".repeat(64);
const releaseDigest = "b".repeat(64);
const emptyReadiness = { ready: false, rows: [], released: null, reviewKey: null, eligibleCount: 0, certifiedCount: 0, excludedCount: 0 };
const students = {
  ada: { name: "Ada Learner", admissionNumber: "001", status: "graduated" },
  simi: { name: "Simi Learner", admissionNumber: "002", status: "archived" },
  mina: { name: "Mina Learner", admissionNumber: "003", status: "transferred_out" },
};
const missingRules = { code: "policy_missing", message: "No grading rules saved." };
const missingEnrollment = { code: "enrollment_missing", message: "Confirm enrollment against the original register." };
const needsCertification = { code: "report_not_certified", message: "Review and certify this report." };
const missingScores = { code: "scores_incomplete", message: "Some confirmed subjects do not have complete scores." };
const defaultRows = [{ studentId: "ada", blockers: [missingEnrollment] }];
let rows: unknown[];
let classBlockers: unknown[];
let diagnosticsError: Error | undefined;
let reportMode: string;
let releaseReview: unknown;
let certificationPreview: unknown;
let published: boolean;

const { showModal, close } = HTMLDialogElement.prototype;
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterAll(() => { Object.assign(HTMLDialogElement.prototype, { showModal, close }); });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.url = "sessionId=session&termId=term&classId=class";
  mocks.active = false;
  mocks.canPublish = true;
  mocks.canManageRules = true;
  rows = defaultRows;
  classBlockers = [missingRules];
  diagnosticsError = undefined;
  reportMode = "graded";
  published = false;
  releaseReview = { reviewedDigest: releaseDigest, classBlockers: [], students: [] };
  certificationPreview = { reviewedDigest: digest, blockers: [], alreadyCertified: false,
    report: { results: [{ subjectId: "math", subjectName: "Mathematics", total: 67, gradeLetter: "B", remark: "Very good" }] } };
  mocks.liveQuery.mockImplementation((name: string, args: { studentId?: keyof typeof students }) => {
    switch (name) {
      case "getReleaseContext": return { schoolId: "school", schoolName: "Melo School", canRelease: mocks.canPublish,
        canPublishFinal: mocks.canPublish, releasesPaused: false, canExclude: true };
      case "getReleaseSelection": return { session: { id: "session", name: "2025/26", isActive: true, isArchived: false },
        term: { id: "term", sessionId: "session", name: "Third Term", isActive: mocks.active, isArchived: false },
        klass: { id: "class", name: "Primary 4 A", isArchived: false }, released: published };
      case "getClassReadiness": return published ? { ...emptyReadiness,
        released: { releasedAt: 1000, eligibleCount: 2, certifiedCount: 2, excludedCount: 0 } } : emptyReadiness;
      case "getClassMode": return reportMode;
      case "getHistoricalRecoveryDiagnostics": return diagnosticsError ?? { classBlockers, students: rows };
      case "getStudentRecordSummary": return args.studentId ? students[args.studentId] ?? null : null;
      case "previewHistoricalCertification": return certificationPreview;
      case "previewHistoricalRelease": return releaseReview;
      case "listSubjects": return [{ _id: "math", name: "Mathematics" }, { _id: "science", name: "Science" }];
      case "quickStudentSearch": return [{ studentId: "ada", ...students.ada }, { studentId: "simi", ...students.simi }];
      default: return undefined;
    }
  });
  mocks.review.mockReset();
  mocks.recordRules.mockReset();
  mocks.confirmEvidence.mockReset();
  mocks.certify.mockReset();
  mocks.release.mockReset();
});

const button = (name: string) => screen.getByRole("button", { name });
const dialog = (name: string) => within(screen.getByRole("dialog", { name }));
const fill = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

function reviewEnrollment(title: string, useSaved = false) {
  const form = dialog(title);
  fireEvent.click(form.getByRole("checkbox", { name: "Mathematics" }));
  fireEvent.click(form.getByRole("checkbox", { name: "Science" }));
  if (useSaved) fireEvent.click(form.getByRole("checkbox", { name: "Use saved grade for Mathematics" }));
  fill(form.getByRole("textbox", { name: /Source reference/ }), "Original register, page 4");
  fireEvent.click(form.getByRole("button", { name: "Review evidence" }));
}

const enrollmentPreview = (scoreSubjectIds: string[]) => ({ reviewedDigest: digest, blockers: [], subjectIds: ["math", "science"],
  scoreSubjectIds, recordedGrades: scoreSubjectIds.length ? [{ subjectId: "math", total: 67, gradeLetter: "B", remark: "Very good" }] : [] });

function lastRequest(name: string) {
  return mocks.requests.mock.calls.findLast(([requests]) =>
    Object.values(requests).some(({ query }) => endpoint(query) === name))?.[0];
}

it("keeps inline recovery arguments and arrays stable by value", () => {
  const { rerender } = renderHook(({ student }: { student: string }) =>
    useRecoveryQuery(recovery.previewHistoricalRelease, {
      ...(scope as RecoveryScope), reviewedRoster: [student as Id<"students">],
    }), { initialProps: { student: "ada" } });
  const request = lastRequest("previewHistoricalRelease");
  expect(request?.result.args).toEqual({ ...scope, reviewedRoster: ["ada"] });
  mocks.requests.mockClear();
  rerender({ student: "ada" });
  expect(lastRequest("previewHistoricalRelease")).toBe(request);
  rerender({ student: "simi" });
  const updated = lastRequest("previewHistoricalRelease");
  expect(updated).not.toBe(request);
  expect(updated?.result.args).toEqual({ ...scope, reviewedRoster: ["simi"] });
});

describe("closed-term historical recovery in Class Release", () => {
  it("shows server candidates regardless of current enrollment, blocks conflicts and stale grades, and gates evidence controls", () => {
    rows = [...defaultRows,
      { studentId: "simi", blockers: [{ code: "enrollment_conflict", message: "Conflicting class records" }] },
      { studentId: "mina", blockers: [{ code: "recorded_grade_changed", message: "Recorded grade changed" }] }];
    const { rerender } = render(<ClassReleasePage />);
    expect(screen.getByText("Closed term")).toBeVisible();
    expect(screen.getByText(/Candidates are not the complete register/)).toBeVisible();
    expect(screen.getByText("Simi Learner · 002")).toBeVisible();
    expect(screen.getByText("Mina Learner · 003")).toBeVisible();
    expect(screen.getByText(/Historical subjects and scores use different class records/)).toBeVisible();
    expect(screen.getByText(/Saved grade changed after review/)).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Confirm evidence" })).toHaveLength(1);
    expect(button("Review release")).toBeDisabled();
    expect(mocks.liveQuery).toHaveBeenCalledWith("getHistoricalRecoveryDiagnostics", scope);
    expect(mocks.liveQuery).not.toHaveBeenCalledWith("getClassReadiness", expect.anything());
    const diagnostics = lastRequest("getHistoricalRecoveryDiagnostics");
    const identities = lastRequest("getStudentRecordSummary");
    expect(Object.keys(identities ?? {})).toEqual(["ada", "simi", "mina"]);
    expect(diagnostics?.result.args).toEqual(scope);
    mocks.requests.mockClear();
    rows = structuredClone(rows);
    rerender(<ClassReleasePage />);
    expect(lastRequest("getHistoricalRecoveryDiagnostics")).toBe(diagnostics);
    expect(lastRequest("getStudentRecordSummary") === identities).toBe(true);
    mocks.canManageRules = false;
    mocks.canPublish = false;
    rerender(<ClassReleasePage />);
    expect(screen.queryByRole("button", { name: "Record rules" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm evidence" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add student from original register" })).not.toBeInTheDocument();
  });

  it("previews entered bands without copying current rules and saves with the exact review reference", async () => {
    const bands = [{ gradeLetter: "A", remark: "Excellent", minScore: 0, maxScore: 100 }];
    mocks.review.mockResolvedValue({ bands, reviewedDigest: digest, blockedReason: null });
    mocks.recordRules.mockResolvedValue({ kind: "policy" });
    render(<ClassReleasePage />);
    fireEvent.click(button("Record rules"));
    const form = dialog("Record original grading rules");
    expect(form.getByRole("textbox", { name: "Grade" })).toHaveValue("");
    fill(form.getByRole("textbox", { name: "Grade" }), "A");
    fill(form.getByRole("textbox", { name: "Remark" }), "Excellent");
    fill(form.getByRole("spinbutton", { name: "From (%)" }), "0");
    fill(form.getByRole("spinbutton", { name: "To (%)" }), "100");
    fill(form.getByRole("textbox", { name: /Source reference/ }), "Grading schedule, page 1");
    fireEvent.click(form.getByRole("button", { name: "Review grading rules" }));
    const preview = within(await screen.findByRole("dialog", { name: "Review historical grading rules" }));
    expect(preview.getByText("A · 0–100%")).toBeVisible();
    expect(preview.getByText(digest)).toBeInTheDocument();
    expect(mocks.review).toHaveBeenCalledWith("previewHistoricalGradingPolicyRecovery", { ...period, bands, provenanceNote: "Grading schedule, page 1" });
    expect(mocks.recordRules).not.toHaveBeenCalled();
    fireEvent.click(preview.getByRole("button", { name: "Save grading rules" }));
    expect(await screen.findByText("Original grading rules saved.")).toBeVisible();
    expect(mocks.recordRules).toHaveBeenCalledWith({ ...period, bands, provenanceNote: "Grading schedule, page 1", reviewedDigest: digest, idempotencyKey: expect.any(String) });
  });

  it("shows the saved grade and remark in the enrollment review, then confirms the reviewed values", async () => {
    mocks.review.mockResolvedValue(enrollmentPreview(["math", "science"]));
    mocks.confirmEvidence.mockResolvedValue({ kind: "enrollment" });
    const { rerender } = render(<ClassReleasePage />);
    fireEvent.click(button("Confirm evidence"));
    const subjects = lastRequest("listSubjects");
    expect(subjects?.result.args).toEqual({ schoolId: scope.schoolId });
    mocks.requests.mockClear();
    rerender(<ClassReleasePage />);
    expect(lastRequest("listSubjects")).toBe(subjects);
    reviewEnrollment("Confirm enrollment and subjects", true);
    const preview = within(await screen.findByRole("dialog", { name: "Review enrollment evidence" }));
    expect(preview.getByText("Mathematics · 67% · B · Very good")).toBeVisible();
    expect(preview.getByText("Mathematics, Science")).toBeVisible();
    const args = { ...scope, studentId: "ada", subjectIds: ["math", "science"], useRecordedGradeFor: ["math"], provenanceNote: "Original register, page 4" };
    expect(mocks.review).toHaveBeenCalledWith("previewHistoricalEnrollmentRecovery", args);
    fireEvent.click(preview.getByRole("button", { name: "Confirm evidence" }));
    expect(await screen.findByText("Enrollment and subjects confirmed.")).toBeVisible();
    expect(mocks.confirmEvidence).toHaveBeenCalledWith({ ...args, reviewedDigest: digest, idempotencyKey: expect.any(String) });
  });

  it("adds an unscored student from a school record link and leaves certification blocked", async () => {
    mocks.review.mockImplementation((name: string) => name === "getStudentRecordSummary" ? Promise.resolve(students.simi) : Promise.resolve(enrollmentPreview([])));
    mocks.confirmEvidence.mockImplementation(async () => { rows = [...defaultRows, { studentId: "simi", blockers: [missingScores] }]; });
    const { rerender } = render(<ClassReleasePage />);
    fireEvent.click(button("Add student from original register"));
    const picker = dialog("Add a student from the register");
    fill(picker.getByRole("textbox", { name: /Student record link/ }), "/admin/records/student?studentId=simi");
    fireEvent.click(picker.getByRole("button", { name: "Open student record" }));
    expect(await picker.findByText("Simi Learner")).toBeVisible();
    expect(mocks.review).toHaveBeenCalledWith("getStudentRecordSummary", { schoolId: "school", studentId: "simi" });
    reviewEnrollment("Add a student from the register");
    expect(await screen.findByText("No scores were found. Missing scores still block certification.")).toBeVisible();
    fireEvent.click(dialog("Review enrollment evidence").getByRole("button", { name: "Confirm evidence" }));
    await screen.findByText("Enrollment and subjects confirmed.");
    rerender(<ClassReleasePage />);
    expect(screen.getByText("Simi Learner · 002")).toBeVisible();
    expect(screen.getByText(/Missing scores/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Certify report" })).not.toBeInTheDocument();
    expect(button("Review release")).toBeDisabled();
  });

  it("blocks a stale recorded grade in the preview rather than saving it", async () => {
    mocks.review.mockResolvedValue({ ...enrollmentPreview([]), reviewedDigest: null,
      blockers: [{ code: "recorded_grade_changed", message: "A recorded grade no longer matches the grade that was reviewed." }] });
    render(<ClassReleasePage />);
    fireEvent.click(button("Confirm evidence"));
    reviewEnrollment("Confirm enrollment and subjects", true);
    expect(await screen.findByRole("alert")).toHaveTextContent("A recorded grade no longer matches");
    expect(dialog("Review enrollment evidence").getByRole("button", { name: "Confirm evidence" })).toBeDisabled();
    expect(mocks.confirmEvidence).not.toHaveBeenCalled();
  });

  it("keeps certification private and requires a separate confirmation of the exact updated class register", async () => {
    rows = [{ studentId: "ada", blockers: [needsCertification] }, { studentId: "simi", blockers: [] }];
    classBlockers = [];
    mocks.certify.mockImplementation(async () => { rows = [{ studentId: "ada", blockers: [] }, { studentId: "simi", blockers: [] }]; });
    let finishRelease: () => void = () => undefined;
    mocks.release.mockImplementation(() => new Promise<void>(resolve => { finishRelease = resolve; }));
    const { rerender } = render(<ClassReleasePage />);
    expect(button("Review release")).toBeDisabled();
    fireEvent.click(button("Certify report"));
    const certification = dialog("Certify historical report");
    expect(certification.getByText(/Certification creates a private issued copy/)).toBeVisible();
    expect(certification.getByText("Total: 67% · Very good")).toBeVisible();
    const certificationRequest = lastRequest("previewHistoricalCertification");
    expect(certificationRequest?.result.args).toEqual({ ...scope, studentId: "ada" });
    mocks.requests.mockClear();
    rerender(<ClassReleasePage />);
    expect(lastRequest("previewHistoricalCertification")).toBe(certificationRequest);
    fill(certification.getByRole("textbox", { name: /Reason for certifying/ }), "Original marks verified");
    expect(certification.getByRole("button", { name: "Certify report" })).toBeDisabled();
    fireEvent.click(certification.getByRole("checkbox", { name: "I confirm certification for this closed term." }));
    fireEvent.click(certification.getByRole("button", { name: "Certify report" }));
    expect(await screen.findByText("Report certified. It is not visible to families yet.")).toBeVisible();
    expect(mocks.certify).toHaveBeenCalledWith({ ...scope, studentId: "ada", reason: "Original marks verified",
      allowInactivePeriodRecovery: true, reviewedDigest: digest, idempotencyKey: expect.any(String) });
    expect(mocks.release).not.toHaveBeenCalled();
    rerender(<ClassReleasePage />);
    fireEvent.click(button("Review release"));
    const release = dialog("Confirm closed-term release");
    expect(release.getByText("2 students on the reviewed class register.")).toBeVisible();
    expect(release.getByRole("list", { name: "Reviewed class register" })).toHaveTextContent("Simi Learner");
    expect(release.getByText("Release is immediate, class-wide, and sends no emails.")).toBeVisible();
    const confirmRelease = release.getByRole("checkbox", { name: /I checked the complete original register/ });
    const submit = release.getByRole("button", { name: "Release 2 reports" });
    expect(confirmRelease).not.toBeChecked();
    fill(release.getByRole("textbox", { name: /Reason for releasing/ }), "Complete register verified");
    expect(submit).toBeDisabled();
    fireEvent.click(confirmRelease);
    fireEvent.click(submit);
    expect(screen.queryByRole("heading", { name: "Class released" })).not.toBeInTheDocument();
    expect(mocks.release).toHaveBeenCalledWith({ ...scope, reviewedRoster: ["ada", "simi"], reason: "Complete register verified",
      allowInactivePeriodRecovery: true, reviewedDigest: releaseDigest, idempotencyKey: expect.any(String) });
    await act(async () => finishRelease());
    expect(screen.getByRole("heading", { name: "Class released" })).toBeVisible();
    published = true;
    rerender(<ClassReleasePage />);
    expect(screen.getByRole("heading", { name: "Released to families" })).toBeVisible();
  });

  it("prevents release if the server review changes while the confirmation is open", () => {
    classBlockers = [];
    rows = [{ studentId: "ada", blockers: [] }];
    const { rerender } = render(<ClassReleasePage />);
    fireEvent.click(button("Review release"));
    const release = dialog("Confirm closed-term release");
    fill(release.getByRole("textbox", { name: /Reason for releasing/ }), "Complete register verified");
    fireEvent.click(release.getByRole("checkbox", { name: /I checked the complete original register/ }));
    expect(release.getByRole("button", { name: "Release 1 report" })).toBeEnabled();
    releaseReview = { reviewedDigest: "c".repeat(64), classBlockers: [], students: [] };
    rerender(<ClassReleasePage />);
    expect(release.getByRole("alert")).toHaveTextContent("The register or release status changed");
    expect(release.getByRole("button", { name: "Release 1 report" })).toBeDisabled();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("shows blocked grouped-subject and oversized cases without offering a write", () => {
    classBlockers = [];
    rows = [{ studentId: "ada", blockers: [needsCertification] }];
    certificationPreview = { reviewedDigest: null, blockers: [{ code: "report_mode_conflict", message: "This report uses grouped subjects. Verify the original grouping rules before issuing it." }] };
    const { rerender } = render(<ClassReleasePage />);
    fireEvent.click(button("Certify report"));
    const review = dialog("Certify historical report");
    expect(review.getByRole("alert")).toHaveTextContent("This report uses grouped subjects");
    expect(review.queryByRole("button", { name: "Certify report" })).not.toBeInTheDocument();
    fireEvent.click(review.getByRole("button", { name: "Close" }));
    diagnosticsError = new ConvexError("This class is too large to release in one review. Ask the school to reconcile the register before proceeding.");
    rerender(<ClassReleasePage />);
    expect(screen.getByRole("alert")).toHaveTextContent("This class is too large to release in one review");
    expect(screen.queryByRole("button", { name: "Review release" })).not.toBeInTheDocument();
  });

  it("does not offer recovery for narrative, midterm, or active-term releases", () => {
    reportMode = "narrative";
    const { rerender } = render(<ClassReleasePage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Narrative reports can’t be recovered here");
    expect(mocks.liveQuery).not.toHaveBeenCalledWith("getHistoricalRecoveryDiagnostics", expect.anything());
    mocks.url += "&releaseKind=midterm_ca";
    rerender(<ClassReleasePage />);
    expect(screen.getByText(/Midterm \/ CA reports can’t be recovered here/)).toBeVisible();
    mocks.active = true;
    mocks.url = mocks.url.replace("&releaseKind=midterm_ca", "");
    rerender(<ClassReleasePage />);
    expect(screen.queryByText("Historical recovery")).not.toBeInTheDocument();
    expect(mocks.liveQuery).toHaveBeenCalledWith("getClassReadiness", { ...scope, releaseKind: "full_term" });
  });

  it("does not expose raw Convex errors or imply that a failed write succeeded", async () => {
    const bands = [{ gradeLetter: "A", remark: "Excellent", minScore: 0, maxScore: 100 }];
    mocks.review.mockResolvedValue({ bands, reviewedDigest: digest, blockedReason: null });
    mocks.recordRules.mockRejectedValue(new Error("[CONVEX M(historicalRecovery)] Server Error\ntrace"));
    render(<ClassReleasePage />);
    fireEvent.click(button("Record rules"));
    const form = dialog("Record original grading rules");
    fill(form.getByRole("textbox", { name: "Grade" }), "A");
    fill(form.getByRole("spinbutton", { name: "From (%)" }), "0");
    fill(form.getByRole("spinbutton", { name: "To (%)" }), "100");
    fill(form.getByRole("textbox", { name: /Source reference/ }), "Original schedule");
    fireEvent.click(form.getByRole("button", { name: "Review grading rules" }));
    await screen.findByRole("dialog", { name: "Review historical grading rules" });
    fireEvent.click(button("Save grading rules"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not confirm the grading rules were saved");
    expect(screen.queryByText(/\[CONVEX/)).not.toBeInTheDocument();
    expect(screen.queryByText("Original grading rules saved.")).not.toBeInTheDocument();
    fireEvent.click(button("Save grading rules"));
    await waitFor(() => expect(mocks.recordRules).toHaveBeenCalledTimes(2));
    expect(mocks.recordRules.mock.calls[0]).toEqual(mocks.recordRules.mock.calls[1]);
  });
});
