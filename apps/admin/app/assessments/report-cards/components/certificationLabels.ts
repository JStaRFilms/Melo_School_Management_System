export type ChangedAreaKey =
  | "scores"
  | "subjects"
  | "manual_adjustments"
  | "comments"
  | "extras"
  | "attendance"
  | "grading_policy"
  | "scoring_policy"
  | "term_settings"
  | "student_details"
  | "presentation";

export const CHANGED_AREA_LABELS: Record<ChangedAreaKey, string> = {
  scores: "Scores",
  subjects: "Subjects",
  manual_adjustments: "Manual adjustments",
  comments: "Comments",
  extras: "Extras & traits",
  attendance: "Attendance",
  grading_policy: "Grading policy",
  scoring_policy: "Scoring policy",
  term_settings: "Term settings",
  student_details: "Student details",
  presentation: "Branding & layout",
};

export function formatChangedArea(area: string): string {
  return CHANGED_AREA_LABELS[area as ChangedAreaKey] ?? area.replaceAll("_", " ");
}
