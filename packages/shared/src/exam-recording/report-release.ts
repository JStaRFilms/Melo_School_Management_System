export const CA_SLOTS = ["ca1", "ca2", "ca3"] as const;
export type CaSlot = (typeof CA_SLOTS)[number];
export type ReportReleaseKind = "midterm_ca" | "full_term";
export type MidtermGradingMode = "scaled_100" | "raw_ca_only";

export type MidtermReportSettings = {
  includedCaSlots: CaSlot[];
  midtermGradingMode: MidtermGradingMode;
  reportTitle: string;
  reportSubtitle?: string;
};

export type MidtermScoreBreakdown = {
  caEarned: number;
  caMax: number;
  scaledPercentage: number | null;
};

export type ReportReleaseMetadata = Partial<MidtermReportSettings> & {
  releaseKind?: ReportReleaseKind;
  excludesFinalExam?: boolean;
};

export type ExamCoverageStatus = "none_entered" | "partial" | "complete";

export function examCoverageCounts(total: number, examsEnteredCount: number) {
  const status: ExamCoverageStatus = examsEnteredCount === 0 ? "none_entered"
    : examsEnteredCount === total ? "complete" : "partial";
  return { examsEnteredCount, examsBlankCount: total - examsEnteredCount, status };
}

export type ExamCoverageSummary = ReturnType<typeof examCoverageCounts> & {
  totalStudents: number;
  totalExams: number;
  subjects: Array<ReturnType<typeof examCoverageCounts> & {
    subjectId: string;
    subjectName: string;
    totalStudents: number;
  }>;
};
