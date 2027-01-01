"use client";

import type { Id } from "@school/convex/_generated/dataModel";
import { useActiveBranch } from "@/useActiveBranch";

import { useEffect, useMemo, useState } from "react";
import { BookOpenCheck, ClipboardCheck, FileCheck2, FileText, ListChecks, NotebookPen, Sparkles } from "lucide-react";
import { useQuery } from "convex/react";
import { PageHeader } from "@school/ui";
import { StatGroup } from "@/components/ui/StatGroup";
import { ReadinessContextBar } from "./components/ReadinessContextBar";
import { ReadinessEvidenceTable } from "./components/ReadinessEvidenceTable";
import { buildReadinessSummary, type ReadinessSummaryIcon } from "./components/readinessSummary";
import type { CurriculumReadinessResponse, SelectOption } from "./components/types";

interface Subject { _id: string; name: string; }
interface ClassRecord { _id: string; name: string; gradeName: string; }
interface Session { _id: string; name: string; isActive: boolean; }
interface Term { _id: string; name: string; isActive: boolean; }

function uniqueLevels(classes: ClassRecord[] | undefined): SelectOption[] {
  const values = new Set<string>();
  return (classes ?? []).flatMap((item) => {
    const value = (item.gradeName || item.name).trim();
    if (!value || values.has(value)) return [];
    values.add(value);
    return [{ value, label: value }];
  });
}

export default function CurriculumReadinessPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <CurriculumReadinessPageContent key={schoolId} schoolId={schoolId} /> : <LoadingState />;
}

function CurriculumReadinessPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const subjects = useQuery("functions/academic/academicSetup:listSubjects" as never, { schoolId } as never) as Subject[] | undefined;
  const classes = useQuery("functions/academic/academicSetup:listClassOptions" as never, { schoolId } as never) as ClassRecord[] | undefined;
  const sessions = useQuery("functions/academic/academicSetup:listSessions" as never, { schoolId } as never) as Session[] | undefined;
  const activeSession = sessions?.find((session) => session.isActive);
  const terms = useQuery(
    "functions/academic/academicSetup:listTermsBySession" as never,
    activeSession ? { schoolId, sessionId: activeSession._id } as never : "skip" as never,
  ) as Term[] | undefined;
  const activeTerm = terms?.find((term) => term.isActive);
  const subjectOptions = useMemo(() => (subjects ?? []).map((subject) => ({ value: subject._id, label: subject.name })), [subjects]);
  const levelOptions = useMemo(() => uniqueLevels(classes), [classes]);
  const termOptions = useMemo(() => (terms ?? []).map((term) => ({ value: term._id, label: term.name })), [terms]);
  const [subjectId, setSubjectId] = useState("");
  const [level, setLevel] = useState("");
  const [termId, setTermId] = useState("");

  useEffect(() => { if (!subjectId && subjectOptions[0]) setSubjectId(subjectOptions[0].value); }, [subjectId, subjectOptions]);
  useEffect(() => { if (!level && levelOptions[0]) setLevel(levelOptions[0].value); }, [level, levelOptions]);
  useEffect(() => {
    if (!termId && terms?.length) setTermId(activeTerm?._id ?? terms[0]._id);
  }, [activeTerm?._id, termId, terms]);

  const readiness = useQuery(
    "functions/academic/curriculumReadiness:getAdminCurriculumReadiness" as never,
    subjectId && level && termId ? { schoolId, subjectId, level: level.trim(), termId } as never : "skip" as never,
  ) as CurriculumReadinessResponse | undefined;
  const isLoading = Boolean(subjectId && level && termId) && readiness === undefined;
  const contextReady = Boolean(subjectId && level && termId);

  return (
    <div className="h-full w-full overflow-y-auto custom-scrollbar p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-[1400px] space-y-6 pb-20">
        <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
          eyebrow="Academics / Curriculum readiness"
          title="Curriculum coverage"
          description="See what is ready to teach for each subject, class and term."
        />
        <ReadinessContextBar
          subjects={subjectOptions}
          levels={levelOptions}
          terms={termOptions}
          subjectId={subjectId}
          level={level}
          termId={termId}
          onSubjectChange={setSubjectId}
          onLevelChange={setLevel}
          onTermChange={setTermId}
        />
        {!activeSession || !termOptions.length ? <ContextNotice message="Set an active session with at least one term before reviewing curriculum readiness." /> : null}
        {termOptions.length && (!subjectOptions.length || !levelOptions.length) ? <ContextNotice message="Add at least one subject and class before viewing a readiness map." /> : null}
        {isLoading ? <LoadingState /> : null}
        {contextReady && readiness ? <ReadinessContent data={readiness} /> : null}
      </div>
    </div>
  );
}

function ContextNotice({ message }: { message: string }) {
  return <div className="rounded-2xl border border-status-warning-border bg-status-warning-bg px-4 py-3 text-xs font-semibold text-status-warning-fg">{message}</div>;
}

function LoadingState() {
  return <div className="animate-pulse space-y-4"><div className="h-20 rounded-2xl bg-ui-surface-subtle" /><div className="h-64 rounded-2xl bg-ui-surface-subtle" /></div>;
}

function ReadinessContent({ data }: { data: CurriculumReadinessResponse }) {
  const icons: Record<ReadinessSummaryIcon, JSX.Element> = {
    topics: <BookOpenCheck className="h-4 w-4" />,
    sources: <FileCheck2 className="h-4 w-4" />,
    plans: <ListChecks className="h-4 w-4" />,
    notes: <NotebookPen className="h-4 w-4" />,
    assignments: <ClipboardCheck className="h-4 w-4" />,
    assessments: <ListChecks className="h-4 w-4" />,
    published: <FileText className="h-4 w-4" />,
  };
  const stats = buildReadinessSummary(data.counts).map((item) => ({ ...item, icon: icons[item.icon] }));
  if (!data.rows.length) return <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface px-5 py-12 text-center"><h2 className="font-[family-name:var(--melo-font-ui)] text-base font-bold text-ui-fg">No approved topics in this context</h2><p className="mt-1 text-xs text-ui-fg-muted">Approve curriculum units or create topics for this subject, class, and term first.</p></div>;
  return <div className="space-y-4"><StatGroup stats={stats} variant="grid" /><div className="rounded-2xl border border-sky-100 bg-sky-50/70 px-4 py-3 text-xs font-medium text-sky-950">{data.evidenceNotice}</div><ReadinessEvidenceTable rows={data.rows} /></div>;
}
