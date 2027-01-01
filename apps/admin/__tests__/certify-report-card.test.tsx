import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { CertifyReportCard } from "../app/assessments/report-cards/components/CertifyReportCard";
import type { Id } from "../../../packages/convex/_generated/dataModel";
import type { ReportCardCertificationState } from "../../../packages/convex/functions/academic/reportCardCertificationState";
import type { ReportCardSheetData } from "@school/shared";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  certify: vi.fn(),
  recertify: vi.fn(),
}));

vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: "school-1" },
      effectiveCapabilities: ["academic.report_cards.publish_final"],
      compatibility: { permissionManaged: true },
    },
  }),
}));
vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useMutation: (ref: FunctionReference<"mutation">) =>
    getFunctionName(ref).endsWith(":recertifyStudentReportCard")
      ? mocks.recertify
      : mocks.certify,
}));
vi.mock("@school/shared/exam-recording", () => ({
  reportCardReviewKey: () => "review-key-1",
}));

const schoolId = "school-1" as Id<"schools">;

function buildReportCard(
  overrides: Partial<ReportCardSheetData> = {},
): ReportCardSheetData {
  return {
    schoolName: "Demo Academy",
    sessionName: "2025/2026",
    termName: "Third Term",
    classId: "class-1",
    className: "Primary 4",
    generatedAt: 0,
    assessmentConfig: {
      ca1Max: 20,
      ca2Max: 20,
      ca3Max: 20,
      examMax: 40,
    },
    gradingPolicy: {
      source: "current",
      version: 2,
      bands: [
        { gradeLetter: "A", minScore: 70, maxScore: 100, remark: "Excellent" },
      ],
    },
    student: {
      _id: "student-1",
      name: "Ada Obi",
      displayName: "Ada Obi",
      firstName: "Ada",
      lastName: "Obi",
      admissionNumber: "ADM/001",
      gender: null,
      dateOfBirth: null,
      guardianName: null,
      guardianPhone: null,
      address: null,
      houseName: null,
      nextTermBegins: null,
      photoUrl: null,
    },
    summary: {
      totalSubjects: 1,
      recordedSubjects: 1,
      pendingSubjects: 0,
      averageScore: 85,
      totalScore: 85,
    },
    results: [
      {
        subjectId: "subj-math",
        subjectName: "Mathematics",
        subjectCode: "MTH",
        ca1: 18,
        ca2: 17,
        ca3: 15,
        examScore: 35,
        total: 85,
        gradeLetter: "A",
        remark: "Excellent",
        isRecorded: true,
        calculationMode: "standalone",
        isCumulativeComplete: true,
        missingHistoricalTerms: [],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.mockReturnValue(true);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

function openCertification() {
  fireEvent.click(screen.getByRole("button", { name: "Certify this report card" }));
}

describe("CertifyReportCard", () => {
  it("certifies a raw CA report without grading bands or an exam score", async () => {
    mocks.certify.mockResolvedValue(1700000000000);
    const draft = buildReportCard();
    const reportCard = buildReportCard({ releaseKind: "midterm_ca", excludesFinalExam: true,
      midtermGradingMode: "raw_ca_only", gradingPolicy: undefined,
      results: draft.results.map(row => ({ ...row, examScore: null, gradeLetter: "", total: 18, caEarned: 18, caMax: 20 })) });
    render(<CertifyReportCard reportCard={reportCard} schoolId={schoolId} sessionId="session-1" termId="term-1" />);
    openCertification();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "ADM/001" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm certification" }));
    await waitFor(() => expect(mocks.certify).toHaveBeenCalledWith(expect.objectContaining({ releaseKind: "midterm_ca", reviewedKey: "review-key-1" })));
    expect(await screen.findByRole("link", { name: "Open Class result release" })).toHaveAttribute("href", expect.stringContaining("releaseKind=midterm_ca"));
  });
  it("explains pending standalone scores (with zero placeholders) and links to score entry even when admission number matches", () => {
    const reportCard = buildReportCard({
      assessmentConfig: {
        ca1Max: 20,
        ca2Max: 20,
        ca3Max: 0,
        examMax: 60,
      },
      summary: {
        totalSubjects: 2,
        recordedSubjects: 1,
        pendingSubjects: 1,
        averageScore: 85,
        totalScore: 85,
      },
      results: [
        buildReportCard().results[0],
        {
          subjectId: "subj-eng",
          subjectName: "English Language",
          subjectCode: "ENG",
          ca1: 0,
          ca2: 0,
          ca3: 0,
          examScore: 0,
          total: 0,
          gradeLetter: "-",
          remark: "Pending",
          isRecorded: false,
          calculationMode: "standalone",
          isCumulativeComplete: false,
          missingHistoricalTerms: ["current"],
        },
      ],
    });

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={reportCard}
        sessionId="session-1"
        termId="term-1"
      />,
    );

    openCertification();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "ADM/001" },
    });

    expect(
      screen.getByRole("button", { name: "Confirm certification" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Why certification is currently disabled"),
    ).toBeInTheDocument();
    expect(screen.getByText("English Language")).toBeInTheDocument();
    expect(screen.getByText(/missing CA1, CA2, Exam/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Complete scores" }),
    ).toHaveAttribute(
      "href",
      "/assessments/results/entry?sessionId=session-1&termId=term-1&classId=class-1&studentId=student-1&subjectId=subj-eng",
    );
    expect(
      screen.queryByText(/Admission number does not match/),
    ).not.toBeInTheDocument();
  });

  it("links calculated subjects to their editable component subjects instead of the umbrella subject", () => {
    const reportCard = buildReportCard({
      summary: {
        totalSubjects: 1,
        recordedSubjects: 0,
        pendingSubjects: 1,
        averageScore: 0,
        totalScore: 0,
      },
      results: [
        {
          subjectId: "subj-bst-umbrella",
          subjectName: "Basic Science & Technology",
          subjectCode: "BST",
          ca1: 0,
          ca2: 0,
          ca3: 0,
          examScore: 0,
          total: 0,
          gradeLetter: "-",
          remark: "Pending",
          isRecorded: false,
          pendingComponentSubjects: [
            { subjectId: "subj-bs", subjectName: "Basic Science" },
            { subjectId: "subj-ict", subjectName: "ICT" },
          ],
          calculationMode: "standalone",
          isCumulativeComplete: false,
          missingHistoricalTerms: [],
        },
      ],
    });

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={reportCard}
        sessionId="session-1"
        termId="term-1"
      />,
    );

    openCertification();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "ADM/001" },
    });

    expect(
      screen.getByRole("button", { name: "Confirm certification" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Basic Science" }),
    ).toHaveAttribute(
      "href",
      "/assessments/results/entry?sessionId=session-1&termId=term-1&classId=class-1&studentId=student-1&subjectId=subj-bs",
    );
    expect(screen.getByRole("link", { name: "ICT" })).toHaveAttribute(
      "href",
      "/assessments/results/entry?sessionId=session-1&termId=term-1&classId=class-1&studentId=student-1&subjectId=subj-ict",
    );
    expect(
      screen.queryByRole("link", { name: "Complete scores" }),
    ).not.toBeInTheDocument();
  });

  it("omits prior-term backfill messaging when cumulative subjects only miss the current term score", () => {
    const reportCard = buildReportCard({
      resultCalculationMode: "cumulative_annual",
      summary: {
        totalSubjects: 1,
        recordedSubjects: 0,
        pendingSubjects: 1,
        averageScore: 0,
        totalScore: 0,
      },
      results: [
        {
          ...buildReportCard().results[0],
          ca1: 0,
          ca2: 0,
          ca3: 0,
          examScore: 0,
          total: 0,
          isRecorded: false,
          calculationMode: "cumulative_annual",
          firstTermTotal: 78,
          secondTermTotal: 81,
          currentTermTotal: null,
          isCumulativeComplete: false,
          missingHistoricalTerms: ["current"],
        },
      ],
    });

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={reportCard}
        sessionId="session-1"
        termId="term-1"
      />,
    );

    openCertification();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "ADM/001" },
    });

    expect(
      screen.getByRole("button", { name: "Confirm certification" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Complete scores" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Missing prior-term totals/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Historical backfill" }),
    ).not.toBeInTheDocument();
  });

  it("distinguishes admission-number mismatch, missing prior-term totals, and unversioned grading policy", () => {
    const reportCard = buildReportCard({
      gradingPolicy: { source: "current", version: 0, bands: [] },
      resultCalculationMode: "cumulative_annual",
      results: [
        {
          ...buildReportCard().results[0],
          calculationMode: "cumulative_annual",
          isCumulativeComplete: false,
          missingHistoricalTerms: ["first", "second"],
        },
      ],
    });

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={reportCard}
        sessionId="session-1"
        termId="term-1"
      />,
    );

    openCertification();
    const input = screen.getByRole("textbox", { name: "Admission number" });
    fireEvent.change(input, { target: { value: "ADM/999" } });

    expect(
      screen.getByRole("button", { name: "Confirm certification" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Open grading bands setup" }),
    ).toHaveAttribute("href", "/assessments/setup/grading-bands");
    expect(
      screen.getByText(/missing First Term, Second Term/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Historical backfill" }),
    ).toHaveAttribute(
      "href",
      "/assessments/report-cards/backfill?sessionId=session-1&classId=class-1",
    );
    expect(
      screen.getByRole("link", { name: "Manual adjustments" }),
    ).toHaveAttribute(
      "href",
      "/assessments/report-cards/manual-adjustments?sessionId=session-1&termId=term-1&classId=class-1&studentId=student-1",
    );
    expect(
      screen.getByText(/Admission number does not match ADM\/001 exactly/),
    ).toBeInTheDocument();

  });

  it("explains unavailable historical grading evidence outside report output and hides certification submission", () => {
    const reportCard = buildReportCard({
      gradingPolicy: { source: "historical_missing", version: 0, bands: [] },
    });

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={reportCard}
        sessionId="session-1"
        termId="term-1"
      />,
    );

    openCertification();
    expect(
      screen.getByText(
        "Certification blocked: historical grading policy unavailable",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Complete historical grading recovery/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm certification" }),
    ).not.toBeInTheDocument();
  });

  it("offers the next student only after certification succeeds", async () => {
    const onNextStudent = vi.fn();
    let resolveCertify!: (value: number) => void;
    mocks.certify.mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          resolveCertify = resolve;
        }),
    );

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={buildReportCard()}
        sessionId="session-1"
        termId="term-1"
        onNextStudent={onNextStudent}
      />,
    );

    openCertification();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "ADM/001" },
    });
    const button = screen.getByRole("button", {
      name: "Confirm certification",
    });
    expect(button).toBeEnabled();
    expect(
      screen.queryByText("Why certification is currently disabled"),
    ).not.toBeInTheDocument();

    fireEvent.click(button);

    expect(
      screen.getByText("Saving certified report card…"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Certifying…" })).toBeDisabled();

    expect(screen.queryByRole("button", { name: "Review next student" })).not.toBeInTheDocument();
    resolveCertify(1700000000000);

    fireEvent.click(await screen.findByRole("button", { name: "Review next student" }));
    expect(onNextStudent).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Class result release" }),
    ).toHaveAttribute(
      "href",
      `/assessments/report-cards/release?sessionId=session-1&termId=term-1&classId=class-1&schoolId=${schoolId}&releaseKind=full_term`,
    );
    expect(mocks.certify).toHaveBeenCalledWith({
      schoolId,
      studentId: "student-1",
      classId: "class-1",
      sessionId: "session-1",
      termId: "term-1",
      confirmation: "ADM/001",
      releaseKind: "full_term",
      reviewedKey: "review-key-1",
    });
  });

  it("supports pre-release re-certification when live records changed after certification", async () => {
    mocks.recertify.mockResolvedValue({
      issuedReportCardId: "issued-2",
      revision: 2,
      issuedAt: 1700000005000,
      updatedPublishedRelease: false,
    });
    const onPreviewModeChange = vi.fn();
    const certState: ReportCardCertificationState = {
      issued: {
        id: "issued-1" as Id<"issuedReportCards">,
        revision: 1,
        issuedAt: 1700000000000,
        issuedByName: "Ms Ada",
        amendmentReason: null,
      },
      publication: null,
      livePreview: buildReportCard() as unknown as ReportCardCertificationState["livePreview"],
      liveReviewedKey: "live-key-2",
      drift: "outdated",
      driftUnavailableReason: null,
      changedAreas: ["scores", "comments"],
      liveReadinessBlockers: [],
      canSaveDraftComments: true,
      canRecertify: true,
      requiresFamilyVisibilityAck: false,
      releasesPaused: false,
    };

    const card = (previewMode: "issued" | "live") => <CertifyReportCard
      schoolId={schoolId}
      reportCard={buildReportCard({ certifiedAt: 1700000000000, revision: 1 })}
      sessionId="session-1"
      termId="term-1"
      certificationState={certState}
      previewMode={previewMode}
      onPreviewModeChange={onPreviewModeChange}
    />;
    const { rerender } = render(card("issued"));

    expect(screen.getByText("Certified copy outdated")).toBeInTheDocument();
    expect(screen.getByText("Scores")).toBeInTheDocument();
    expect(screen.getByText("Comments")).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Re-certify as Rev. 2" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Preview updated live report" }));
    expect(onPreviewModeChange).toHaveBeenCalledWith("live");
    rerender(card("live"));
    fireEvent.click(screen.getByRole("button", { name: "Re-certify as Rev. 2" }));
    expect(screen.getByRole("dialog", { name: "Re-certify report card" })).toBeInTheDocument();

    const confirmButton = screen.getByRole("button", { name: "Confirm Rev. 2" });
    expect(confirmButton).toBeDisabled();

    fireEvent.change(
      screen.getByRole("textbox", { name: "Reason for re-certification" }),
      { target: { value: "Updated Mathematics exam score after script review" } },
    );
    fireEvent.change(screen.getByLabelText(/Confirm admission number/i), {
      target: { value: "ADM/001" },
    });
    expect(confirmButton).toBeEnabled();

    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(mocks.recertify).toHaveBeenCalledWith({
        schoolId,
        studentId: "student-1",
        classId: "class-1",
        sessionId: "session-1",
        termId: "term-1",
        expectedIssuedReportCardId: "issued-1",
        expectedPublicationId: null,
        liveReviewedKey: "live-key-2",
        releaseKind: "full_term",
        confirmation: "ADM/001",
        reason: "Updated Mathematics exam score after script review",
      }),
    );
    expect(
      await screen.findByText(/Re-certified as Rev\. 2/i),
    ).toBeInTheDocument();
  });

  it("requires explicit family-visibility acknowledgement for post-release amendments", async () => {
    mocks.recertify.mockResolvedValue({
      issuedReportCardId: "issued-2",
      revision: 2,
      issuedAt: 1700000009000,
      updatedPublishedRelease: true,
    });
    const certState: ReportCardCertificationState = {
      issued: {
        id: "issued-1" as Id<"issuedReportCards">,
        revision: 1,
        issuedAt: 1700000000000,
        issuedByName: "Ms Ada",
        amendmentReason: null,
      },
      publication: {
        publicationId: "pub-1" as Id<"classResultPublications">,
        releasedAt: 1700000001000,
        amendmentCount: 0,
        originalIssuedReportCardId: null,
        isIncluded: true,
      },
      livePreview: buildReportCard() as unknown as ReportCardCertificationState["livePreview"],
      liveReviewedKey: "live-key-post",
      drift: "outdated",
      driftUnavailableReason: null,
      changedAreas: ["scores"],
      liveReadinessBlockers: [],
      canSaveDraftComments: true,
      canRecertify: true,
      requiresFamilyVisibilityAck: true,
      releasesPaused: false,
    };

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={buildReportCard({ certifiedAt: 1700000000000, revision: 1 })}
        sessionId="session-1"
        termId="term-1"
        certificationState={certState}
      />,
    );

    expect(screen.getByText("Released to families")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review & publish Rev. 2" }));
    const confirmButton = screen.getByRole("button", {
      name: "Confirm & publish Rev. 2",
    });

    fireEvent.change(
      screen.getByRole("textbox", { name: "Reason for re-certification" }),
      { target: { value: "Corrected exam recording error approved by principal" } },
    );
    fireEvent.change(screen.getByLabelText(/Confirm admission number/i), {
      target: { value: "ADM/001" },
    });
    expect(confirmButton).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox"));
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(mocks.recertify).toHaveBeenCalledWith({
        schoolId,
        studentId: "student-1",
        classId: "class-1",
        sessionId: "session-1",
        termId: "term-1",
        expectedIssuedReportCardId: "issued-1",
        expectedPublicationId: "pub-1",
        liveReviewedKey: "live-key-post",
        releaseKind: "full_term",
        confirmation: "ADM/001",
        reason: "Corrected exam recording error approved by principal",
        acknowledgeFamilyVisibility: true,
      }),
    );
    expect(
      await screen.findByText(/Families now see the updated certified copy/i),
    ).toBeInTheDocument();
  });

  it("invalidates an open re-certification form when review state changes and validates against the live admission number", async () => {
    mocks.recertify.mockResolvedValue({
      issuedReportCardId: "issued-2",
      revision: 2,
      issuedAt: 1700000010000,
      updatedPublishedRelease: false,
    });
    const baseState: ReportCardCertificationState = {
      issued: {
        id: "issued-1" as Id<"issuedReportCards">,
        revision: 1,
        issuedAt: 1700000000000,
        issuedByName: "Ms Ada",
        amendmentReason: null,
      },
      publication: null,
      livePreview: buildReportCard({
        student: { ...buildReportCard().student, admissionNumber: "ADM/NEW-001" },
      }) as unknown as ReportCardCertificationState["livePreview"],
      liveReviewedKey: "live-key-a",
      drift: "outdated",
      driftUnavailableReason: null,
      changedAreas: ["student_details"],
      liveReadinessBlockers: [],
      canSaveDraftComments: true,
      canRecertify: true,
      requiresFamilyVisibilityAck: false,
      releasesPaused: false,
    };

    const issuedCard = buildReportCard({ certifiedAt: 1700000000000, revision: 1 });
    const { rerender } = render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={issuedCard}
        sessionId="session-1"
        termId="term-1"
        certificationState={baseState}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Re-certify as Rev. 2" }));
    expect(screen.getByText(/Confirm admission number: ADM\/NEW-001/i)).toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Reason for re-certification" }),
      { target: { value: "Updated corrected student admission number" } },
    );
    fireEvent.change(screen.getByLabelText(/Confirm admission number/i), {
      target: { value: "ADM/NEW-001" },
    });
    expect(screen.getByRole("button", { name: "Confirm Rev. 2" })).toBeEnabled();

    // Live review key changes while the confirmation form is open -> disables submit & alerts.
    rerender(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={issuedCard}
        sessionId="session-1"
        termId="term-1"
        certificationState={{ ...baseState, liveReviewedKey: "live-key-b" }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Report or release state changed since you opened this form/i,
    );
    expect(screen.getByRole("button", { name: "Confirm Rev. 2" })).toBeDisabled();

    // The old review is invalid. Reopening after review captures the new key without carrying confirmation over.
    fireEvent.click(screen.getByRole("button", { name: "Back to updated report" }));
    fireEvent.click(screen.getByRole("button", { name: "Re-certify as Rev. 2" }));
    expect(screen.getByLabelText(/Confirm admission number/i)).toHaveValue("");
    fireEvent.change(screen.getByRole("textbox", { name: "Reason for re-certification" }), { target: { value: "Checked the newest saved scores" } });
    fireEvent.change(screen.getByLabelText(/Confirm admission number/i), {
      target: { value: "ADM/NEW-001" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Rev. 2" }));
    await waitFor(() =>
      expect(mocks.recertify).toHaveBeenCalledWith(
        expect.objectContaining({
          liveReviewedKey: "live-key-b",
          confirmation: "ADM/NEW-001",
        }),
      ),
    );
  });

  it("supports optional parent notification toggle when amending a published report", async () => {
    mocks.query.mockReturnValue(true);
    mocks.recertify.mockResolvedValue({
      issuedReportCardId: "issued-3",
      revision: 2,
      issuedAt: 1700000020000,
      updatedPublishedRelease: true,
      emailCampaignId: "camp-amend-1",
    });

    const publishedState: ReportCardCertificationState = {
      issued: {
        id: "issued-1" as Id<"issuedReportCards">,
        revision: 1,
        issuedAt: 1700000000000,
        issuedByName: "Ms Ada",
        amendmentReason: null,
      },
      publication: {
        publicationId: "pub-1" as Id<"classResultPublications">,
        releasedAt: 1700000005000,
        originalIssuedReportCardId: "issued-1" as Id<"issuedReportCards">,
        isIncluded: true,
        amendmentCount: 0,
      },
      livePreview: buildReportCard() as unknown as ReportCardCertificationState["livePreview"],
      liveReviewedKey: "live-key-pub",
      drift: "outdated",
      driftUnavailableReason: null,
      changedAreas: ["scores"],
      liveReadinessBlockers: [],
      canSaveDraftComments: true,
      canRecertify: true,
      requiresFamilyVisibilityAck: true,
      releasesPaused: false,
    };

    render(
      <CertifyReportCard
        schoolId={schoolId}
        reportCard={buildReportCard({ certifiedAt: 1700000000000, revision: 1 })}
        sessionId="session-1"
        termId="term-1"
        certificationState={publishedState}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Review & publish Rev. 2" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Reason for re-certification" }),
      { target: { value: "Corrected Mathematics exam total after remarking" } },
    );
    fireEvent.change(screen.getByLabelText(/Confirm admission number/i), {
      target: { value: "ADM/001" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Notify this student's parents of the updated report",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm & publish Rev. 2" }));

    await waitFor(() =>
      expect(mocks.recertify).toHaveBeenCalledWith(
        expect.objectContaining({
          acknowledgeFamilyVisibility: true,
          notifyParents: true,
        }),
      ),
    );
    expect(
      await screen.findByText(/parent email notifications have been queued/i),
    ).toBeInTheDocument();
  });
});
