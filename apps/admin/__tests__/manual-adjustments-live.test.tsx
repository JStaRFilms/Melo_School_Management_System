import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ManualAdjustmentsRoute from "../app/assessments/report-cards/manual-adjustments/page";
import type { ReportCardSheetData } from "@school/shared";
import { DepartureGuardProvider } from "@school/shared/drafts";

vi.mock("@/useActiveBranch", () => ({ useActiveBranch: () => ({ activeBranchId: "school-b" }) }));

function ManualAdjustmentsPage() {
  return <DepartureGuardProvider><ManualAdjustmentsRoute /></DepartureGuardProvider>;
}

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  save: vi.fn(),
  replace: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => "/assessments/report-cards/manual-adjustments",
  useSearchParams: () =>
    new URLSearchParams("sessionId=s1&termId=t3&classId=c1&studentId=st1"),
}));

vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useMutation: () => mocks.save,
}));

vi.mock("@school/shared/toast", () => ({ appToast: mocks.toast }));

function makeReport(overrides: Partial<ReportCardSheetData> = {}): ReportCardSheetData {
  return {
    schoolName: "Demo Academy",
    sessionName: "2025/2026",
    termName: "Third Term",
    classId: "c1",
    className: "Primary 4",
    generatedAt: 0,
    resultCalculationMode: "cumulative_annual",
    assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examMax: 40 },
    student: {
      _id: "st1",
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
      averageScore: 80,
      totalScore: 80,
    },
    results: [
      {
        subjectId: "subj-math",
        subjectName: "Mathematics",
        subjectCode: "MTH",
        ca1: 15,
        ca2: 15,
        ca3: 15,
        examScore: 35,
        total: 80,
        gradeLetter: "A",
        remark: "Excellent",
        isRecorded: true,
        calculationMode: "cumulative_annual",
        currentTermTotal: 80,
        firstTermTotal: null,
        secondTermTotal: 78,
        annualAverage: null,
        isCumulativeComplete: false,
        missingHistoricalTerms: ["first"],
        manualAdjustment: null,
      },
    ],
    ...overrides,
  };
}

let issuedReport: ReportCardSheetData;
let certState: {
  drift: "not_certified" | "current" | "outdated" | "unavailable";
  livePreview: ReportCardSheetData | null;
  driftUnavailableReason: string | null;
};

beforeEach(() => {
  vi.clearAllMocks();
  issuedReport = makeReport({
    certifiedAt: 1700000000000,
    resultCalculationMode: "standalone",
    results: [],
  });
  certState = {
    drift: "outdated",
    livePreview: makeReport({ classTeacherComment: "Initial comment" }),
    driftUnavailableReason: null,
  };
  mocks.query.mockImplementation((ref: string, args: unknown) => {
    if (args === "skip") return undefined;
    if (ref.endsWith(":getAdminSessions")) return [{ id: "s1", name: "2025/2026" }];
    if (ref.endsWith(":getTermsBySession")) return [{ id: "t3", name: "Third Term" }];
    if (ref.endsWith(":getAllClasses")) return [{ id: "c1", name: "Primary 4" }];
    if (ref.endsWith(":getStudentsForReportCardBatch"))
      return [{ studentId: "st1", studentName: "Ada Obi", admissionNumber: "ADM/001" }];
    if (ref.endsWith(":getStudentReportCard")) {
      throw new Error("getStudentReportCard should be skipped unless drift is not_certified");
    }
    if (ref.endsWith(":getStudentReportCardCertificationState")) return certState;
    if (ref.endsWith(":listManualAdjustmentsForStudent")) return [];
    return undefined;
  });
});

describe("manual adjustments live preview integration", () => {
  it("uses livePreview for certified reports and preserves unsaved edits across unrelated preview refreshes", () => {
    const { rerender } = render(<ManualAdjustmentsPage />);
    expect(screen.getByText("Mathematics")).toBeInTheDocument();

    const overrideInput = screen.getByPlaceholderText("Optional");
    const reasonBox = screen.getByPlaceholderText(/Student was absent in first term/i);
    fireEvent.change(overrideInput, { target: { value: "82" } });
    fireEvent.change(reasonBox, { target: { value: "Student transferred in second term" } });
    expect(overrideInput).toHaveValue(82);
    expect(reasonBox).toHaveValue("Student transferred in second term");

    // Unrelated comment edit updates livePreview object reference without changing cumulative rows.
    certState = {
      drift: "outdated",
      livePreview: makeReport({ classTeacherComment: "Updated comment by teacher" }),
      driftUnavailableReason: null,
    };
    rerender(<ManualAdjustmentsPage />);
    expect(screen.getByPlaceholderText("Optional")).toHaveValue(82);
    expect(screen.getByPlaceholderText(/Student was absent in first term/i)).toHaveValue(
      "Student transferred in second term",
    );
  });

  it("skips getStudentReportCard and shows unavailable state on conflict or regrade lock when livePreview is null", () => {
    certState = {
      drift: "unavailable",
      livePreview: null,
      driftUnavailableReason: "Conflicting report or release records need review.",
    };
    render(<ManualAdjustmentsPage />);
    expect(
      screen.getByText("Live scores unavailable for manual adjustment"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Conflicting report or release records need review."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Mathematics")).not.toBeInTheDocument();
    expect(mocks.query).toHaveBeenCalledWith(
      "functions/academic/reportCards:getStudentReportCard",
      "skip",
    );
  });

  it("loads getStudentReportCard normally when the student report is not yet certified", () => {
    certState = {
      drift: "not_certified",
      livePreview: null,
      driftUnavailableReason: null,
    };
    mocks.query.mockImplementation((ref: string, args: unknown) => {
      if (args === "skip") return undefined;
      if (ref.endsWith(":getAdminSessions")) return [{ id: "s1", name: "2025/2026" }];
      if (ref.endsWith(":getTermsBySession")) return [{ id: "t3", name: "Third Term" }];
      if (ref.endsWith(":getAllClasses")) return [{ id: "c1", name: "Primary 4" }];
      if (ref.endsWith(":getStudentsForReportCardBatch"))
        return [{ studentId: "st1", studentName: "Ada Obi", admissionNumber: "ADM/001" }];
      if (ref.endsWith(":getStudentReportCard")) return makeReport();
      if (ref.endsWith(":getStudentReportCardCertificationState")) return certState;
      if (ref.endsWith(":listManualAdjustmentsForStudent")) return [];
      return undefined;
    });
    render(<ManualAdjustmentsPage />);
    expect(screen.getByText("Mathematics")).toBeInTheDocument();
    expect(issuedReport.certifiedAt).toBeDefined();
  });

  it("requires a reason and saves the scoped annual override without changing term scores", async () => {
    let confirmSave: (result: { created: number; updated: number; reset: number }) => void = () => {};
    mocks.save.mockReturnValue(new Promise((resolve) => { confirmSave = resolve; }));
    render(<ManualAdjustmentsPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Ada Obi · Primary 4 · Third Term · 2025/2026")).toBeVisible();
    const subject = within(screen.getByRole("region", { name: "Annual subjects" }));
    expect(subject.getByText("Not recorded")).toBeVisible();
    expect(subject.getByRole("button", { name: "1st term (not recorded)" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.change(subject.getByLabelText("Mathematics final score override"), { target: { value: "82" } });
    const save = screen.getByRole("button", { name: "Save 1 change" });
    fireEvent.click(save);
    const reason = screen.getByRole("textbox", { name: "Reason (required)" });
    expect(reason).toHaveAccessibleDescription("Enter a reason for the adjustments.");
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: "First term was not recorded" } });
    fireEvent.click(save);
    expect(mocks.save).toHaveBeenCalledWith({ schoolId: "school-b", sessionId: "s1", termId: "t3", classId: "c1", studentId: "st1", entries: [{
      subjectId: "subj-math", reset: false, includedTerms: ["second", "current"], finalTotalOverride: 82, reason: "First term was not recorded",
    }] });
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(mocks.toast.success).not.toHaveBeenCalled();
    await act(async () => { confirmSave({ created: 1, updated: 0, reset: 0 }); });
    expect(mocks.toast.success).toHaveBeenCalledWith("Saved 1 adjustment and reset 0.", expect.any(Object));
  });
});
