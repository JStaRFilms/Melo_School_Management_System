export type ReportCardTemplateId = "classic" | "modern";
export type ReportCardPrintLayoutMode = "auto" | "compact" | "split_remarks";
export type ReportCardDensity = "spacious" | "compact";

export interface ReportCardPdfOptions {
  templateId?: ReportCardTemplateId;
  layoutMode?: ReportCardPrintLayoutMode;
  duplex?: boolean;
  draftNoticesByStudentId?: Record<string, string[]>;
}

export interface ReportCardPdfStudentSummary {
  studentId: string;
  studentName: string;
  admissionNumber: string;
  contentPages: number;
  blankBackInserted: boolean;
  densityUsed: ReportCardDensity;
}

export interface ReportCardPdfBuildResult {
  bytes: Uint8Array;
  totalPages: number;
  contentPages: number;
  blankPages: number;
  studentSummaries: ReportCardPdfStudentSummary[];
}
