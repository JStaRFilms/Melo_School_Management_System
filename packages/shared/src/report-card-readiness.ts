import { isIncompleteCumulativeResult, type ReportCardSheetData } from "./components/ReportCardSheet";

function subjectList(subjects: string[]) {
  const names = subjects.slice(0, 3).join(", ");
  return subjects.length > 3 ? `${names} and ${subjects.length - 3} more` : names;
}

export function evaluateReportCardReadiness(reportCard: ReportCardSheetData) {
  const incompleteCumulative = reportCard.results.filter(isIncompleteCumulativeResult);
  const missingPrior = incompleteCumulative.filter((result) =>
    result.missingHistoricalTerms?.some((term) => term === "first" || term === "second"),
  );
  const otherIncomplete = incompleteCumulative.filter((result) => !missingPrior.includes(result));
  const pendingCount = Math.max(
    reportCard.summary.pendingSubjects,
    reportCard.results.filter((result) => !result.isRecorded).length,
  );
  const policy = reportCard.gradingPolicy;
  const hasUnversionedPolicy = policy?.source === "current" && (policy.version < 1 || policy.bands.length === 0);
  const hasHistoricalMissingPolicy =
    policy?.source === "historical_missing" && reportCard.certifiedAt === undefined;
  const reasons: string[] = [];
  if (missingPrior.length) reasons.push(`Missing prior-term scores in ${subjectList(missingPrior.map(({ subjectName }) => subjectName))}`);
  if (otherIncomplete.length) reasons.push(`Incomplete cumulative results in ${subjectList(otherIncomplete.map(({ subjectName }) => subjectName))}`);
  if (pendingCount) reasons.push(`${pendingCount} ${pendingCount === 1 ? "subject" : "subjects"} not yet recorded`);
  if (hasUnversionedPolicy) reasons.push("Current grading policy has no saved version or grading bands");
  if (hasHistoricalMissingPolicy) reasons.push("Historical term has no saved grading policy");

  const status: "ready" | "needs_attention" = reasons.length ? "needs_attention" : "ready";
  return {
    status,
    isCertified: reportCard.certifiedAt !== undefined,
    isCumulativeBlocked: incompleteCumulative.length > 0,
    hasPendingScores: pendingCount > 0,
    // An issued copy can still print after staff acknowledge a scoring change.
    hasScoringPolicyWarning: hasUnversionedPolicy || hasHistoricalMissingPolicy || Boolean(reportCard.scoringPolicyWarning),
    reasons,
  };
}
