"use client";

import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ReportCardSheetData } from "@school/shared";
import { WorkspacePanel, workspaceControlClass, workspaceInputClass } from "@school/ui";

type Result = ReportCardSheetData["results"][number];
const score = (value: number | null | undefined) => value == null ? "—" : Number(value.toFixed(2));
const annual = (result: Result) => result.calculationMode === "cumulative_annual";

type ScoreReport = Pick<ReportCardSheetData, "assessmentConfig" | "excludesFinalExam" | "midtermGradingMode" | "includedCaSlots" | "resultCalculationMode" | "termName" | "results">;

export function ReportResults({ reportCard, expanded, onToggle, searchable = false }: {
  reportCard: ScoreReport; expanded: boolean; onToggle: () => void; searchable?: boolean;
}) {
  const tableId = useId();
  const [search, setSearch] = useState("");
  const rows = searchable ? reportCard.results.filter(row => `${row.subjectName} ${row.subjectCode}`.toLowerCase().includes(search.trim().toLowerCase())) : reportCard.results;
  const config = reportCard.assessmentConfig;
  const midterm = reportCard.excludesFinalExam === true;
  const showGrade = !midterm || reportCard.midtermGradingMode === "scaled_100";
  const ca = ([{ label: "CA1", max: config?.ca1Max, field: "ca1" }, { label: "CA2", max: config?.ca2Max, field: "ca2" }, { label: "CA3", max: config?.ca3Max, field: "ca3" }] as const).filter(part => part.max > 0 && (!midterm || reportCard.includedCaSlots?.includes(part.field)));
  const caMax = ca.reduce((sum, part) => sum + part.max, 0);
  const cumulative = reportCard.resultCalculationMode === "cumulative_annual";
  const columns = midterm ? [
    ...ca.map(part => ({ label: part.label, value: (row: Result) => row.isRecorded ? row[part.field]?.toString() ?? "—" : "—" })),
    { label: "CA total", value: (row: Result) => row.isRecorded ? `${score(row.caEarned)} / ${score(row.caMax)}` : "—" },
    ...(showGrade ? [{ label: "Percentage", value: (row: Result) => row.isRecorded && row.scaledPercentage != null ? `${score(row.scaledPercentage)}%` : "—" }] : []),
  ] : [
    ...(expanded ? ca.map(part => ({ label: part.label, max: part.max, value: (row: Result) => row.isRecorded ? row[part.field] : null }))
      : ca.length ? [{ label: "CA", max: caMax, value: (row: Result) => row.isRecorded && ca.every(part => row[part.field] !== null) ? ca.reduce((sum, part) => sum + (row[part.field] ?? 0), 0) : null }] : []),
    ...(config?.examMax > 0 ? [{ label: "Exam", max: config.examMax, value: (row: Result) => row.isRecorded ? row.examScore : null }] : []),
    { label: cumulative ? "Term total" : "Total", max: 100, value: (row: Result) => row.isRecorded ? cumulative ? row.currentTermTotal ?? row.total : row.total : null },
    ...(cumulative ? [
      { label: "First term", max: 100, value: (row: Result) => annual(row) ? row.firstTermTotal : null },
      { label: "Second term", max: 100, value: (row: Result) => annual(row) ? row.secondTermTotal : null },
      { label: "Annual average", max: 100, value: (row: Result) => annual(row) && row.isCumulativeComplete ? row.annualAverage : null },
    ] : []),
  ];
  return <WorkspacePanel compact title="Subject results" description={`${reportCard.termName} · ${midterm ? "Excludes final exam" : cumulative ? "Annual cumulative results" : "Graded report"}`} action={<span className="text-[11px] font-semibold text-ui-fg-muted">{reportCard.results.length} subjects</span>}>
    {!reportCard.results.length ? <p className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">No subjects are available for this report.</p> : <>
      {(searchable || (!midterm && ca.length > 1)) && <div className="flex flex-wrap gap-2 px-3.5 pb-2">
        {searchable && <input type="search" aria-label="Search subjects" placeholder="Search subjects" value={search} onChange={event => setSearch(event.target.value)} className={`${workspaceInputClass} sm:max-w-xs`} />}
        {!midterm && ca.length > 1 && <button type="button" className={workspaceControlClass} aria-expanded={expanded} aria-controls={tableId} onClick={onToggle}>{expanded ? "Hide CA breakdown" : "Show CA breakdown"}<ChevronRight aria-hidden="true" className={`size-3 ${expanded ? "rotate-90" : ""}`} /></button>}
      </div>}
      {!rows.length && <p role="status" className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">No subjects match your search.</p>}
      <div id={tableId} role="region" aria-label="Subject scores" tabIndex={0} className="overflow-x-auto border-t border-ui-border print:overflow-visible focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg">
        <table className="w-full text-xs">
          <thead className="bg-ui-surface-subtle text-ui-fg-muted"><tr>
            <th scope="col" className="px-3 py-2 text-left">Subject</th>
            {columns.map(column => <th key={column.label} scope="col" className="whitespace-nowrap px-2 py-2 text-right">{column.label}{"max" in column && <> / {column.max}</>}</th>)}
            {showGrade && <th scope="col" className="px-2 py-2 text-right">Grade</th>}
            {searchable && <th scope="col" className="px-2 py-2 text-right">Status</th>}
          </tr></thead>
          <tbody className="divide-y divide-ui-border">{rows.map(result => {
            const missing = !result.isRecorded;
            const incomplete = annual(result) && result.isCumulativeComplete === false;
            return <tr key={result.subjectId} className={missing || incomplete ? "bg-status-warning-bg text-status-warning-fg" : "even:bg-ui-surface-subtle/35"}>
              <th scope="row" className="min-w-[6rem] break-words px-3 py-1.5 text-left font-bold">{result.subjectName}
                {!searchable && (missing || incomplete) && <span className="mt-0.5 block text-[11px] font-medium">
                  {missing ? result.pendingComponentSubjects?.length ? `Missing scores: ${result.pendingComponentSubjects.map(subject => subject.subjectName).join(", ")}` : "Scores missing" : "Pending prior-term scores"}
                </span>}
              </th>
              {columns.map(column => {
                const value = column.value(result);
                return <td key={column.label} className="whitespace-nowrap px-2 py-1.5 text-right font-bold tabular-nums">{typeof value === "string" ? value : score(value)}{value != null && "max" in column && <span className="font-medium text-ui-fg-muted"> / {column.max}</span>}</td>;
              })}
              {showGrade && <td className="px-2 py-1.5 text-right font-extrabold" title={result.remark}>{missing || incomplete ? "—" : result.gradeLetter}{!missing && !incomplete && result.remark && <span className={expanded ? "block text-[10px] font-medium text-ui-fg-muted" : "sr-only"}> {result.remark}</span>}</td>}
              {searchable && <td className="px-2 py-1.5 text-right font-bold">{missing ? "Scores missing" : incomplete ? "Prior scores missing" : "Recorded"}</td>}
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="border-t border-ui-border p-3.5 text-xs text-ui-fg-muted">CA means continuous assessment. A dash means a score is missing or does not apply.</p>
    </>}
  </WorkspacePanel>;
}
