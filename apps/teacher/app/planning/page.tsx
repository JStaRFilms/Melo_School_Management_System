"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useDirtyForm } from "@school/shared/drafts";
import { useAuth } from "@/lib/AuthProvider";
import { 
  ClipboardList, 
  FileText, 
  LayoutGrid, 
  Search, 
  Sparkles, 
  BookOpen, 
  FolderOpen,
  X,
  History,
  Plus
} from "lucide-react";
import { buildTeacherPlanningWorkspaceHref, useDebouncedValue } from "@school/shared";
import { TeacherHeader } from "@/lib/components/ui/TeacherHeader";
import { StatGroup } from "@/lib/components/ui/StatGroup";
import { TeacherSheet } from "@/lib/components/ui/TeacherSheet";
import { cn } from "@/lib/utils";
import { 
  PlanningWorkCard, 
  SelectField, 
  CreatableTopicField 
} from "./components/PlanningComponents";

export type ClassOption = {
  _id: string;
  name: string;
  gradeName?: string;
  classLabel?: string;
};

export type TermOption = {
  id: string;
  name: string;
  isActive: boolean;
};

export type SubjectOption = {
  id: string;
  name: string;
};

export type TopicOption = {
  _id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  level: string;
  termId: string;
  status: "draft" | "active" | "retired";
};

const PLANNING_TOPIC_PAGE_SIZE = 18;

export type PlanningWorkItem = {
  topicId: string;
  topicTitle: string;
  topicSummary: string | null;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  level: string;
  termId: string;
  termName: string;
  preferredClassId: string | null;
  preferredClassName: string | null;
  sourceIds: string[];
  sourceCount: number;
  readySourceCount: number;
  lessonCount: number;
  questionBankCount: number;
  latestUpdatedAt: number;
  outputs: Array<{
    kind: "lesson" | "question_bank";
    id: string;
    title: string;
    outputType: "lesson_plan" | "student_note" | "assignment" | "question_bank_draft" | "cbt_draft";
    draftMode: string | null;
    updatedAt: number;
  }>;
};

type PlanningWorkResult = {
  items: PlanningWorkItem[];
  totalCount: number;
  totalIsExact: boolean;
  hasMore: boolean;
  subjectCounts: Array<{
    id: string;
    name: string;
    count: number;
  }>;
};

function readClassLevel(classDoc: ClassOption | null) {
  return (classDoc?.gradeName ?? classDoc?.name ?? "").trim();
}

function normalizeTopicTitle(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export default function PlanningIndexPage() {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  if (workspaceAccess?.state !== "ready" || (selectedSchoolId && selectedSchoolId !== workspaceAccess.branch.schoolId)) {
    return <p role="status">Checking branch access…</p>;
  }
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  return <PlanningWorkspace key={schoolId} schoolId={schoolId} />;
}

function PlanningWorkspace({ schoolId }: { schoolId: Id<"schools"> }) {
  const selectors = api.functions.academic.teacherSelectors;
  const knowledge = api.functions.academic.lessonKnowledgeTeacher;
  const classes: ClassOption[] | undefined = useQuery(selectors.getTeacherAssignableClasses, { schoolId });
  const terms: TermOption[] | undefined = useQuery(selectors.getTeacherActiveTerms, { schoolId });

  const [topicClassId, setTopicClassId] = useState("");
  const [topicTermId, setTopicTermId] = useState("");
  const [topicSubjectId, setTopicSubjectId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [topicInput, setTopicInput] = useState("");
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [topicNotice, setTopicNotice] = useState<string | null>(null);

  const [examClassId, setExamClassId] = useState("");
  const [examTermId, setExamTermId] = useState("");
  const [examSubjectId, setExamSubjectId] = useState("");
  const [examScopeKind, setExamScopeKind] = useState<"full_subject_term" | "topic_subset">("full_subject_term");
  const [examTopicIds, setExamTopicIds] = useState<string[]>([]);
  const [workSearchQuery, setWorkSearchQuery] = useState("");
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState("all");
  const [planningWorkLimit, setPlanningWorkLimit] = useState(PLANNING_TOPIC_PAGE_SIZE);
  
  const [isMobile, setIsMobile] = useState(false);
  const [activeForm, setActiveForm] = useState<"topic" | "exam" | null>(null);
  useDirtyForm({
    name: "New planning topic",
    isDirty: creatingTopic || Boolean(!topicId && topicInput.trim()),
    discard: () => {
      if (creatingTopic) throw new Error("Wait for the topic to finish saving.");
      setTopicInput("");
    },
  });

  const topicClass = useMemo(
    () => classes?.find((item) => item._id === topicClassId) ?? null,
    [classes, topicClassId]
  );
  const topicLevel = readClassLevel(topicClass);

  const examClass = useMemo(
    () => classes?.find((item) => item._id === examClassId) ?? null,
    [classes, examClassId]
  );
  const examLevel = readClassLevel(examClass);

  const topicSubjects = useQuery(
    selectors.getTeacherAssignableSubjectsByClass,
    topicClass ? { schoolId, classId: topicClass._id } : "skip",
  );
  const examSubjects = useQuery(
    selectors.getTeacherAssignableSubjectsByClass,
    examClass ? { schoolId, classId: examClass._id } : "skip",
  );

  const topicOptions = useQuery(
    knowledge.listTeacherKnowledgeTopics,
    topicSubjectId && topicLevel && topicTermId
      ? { schoolId, subjectId: topicSubjectId as Id<"subjects">, level: topicLevel, termId: topicTermId as Id<"academicTerms">, limit: 80 }
      : "skip",
  );

  const createTopic = useMutation(knowledge.createTeacherKnowledgeTopic);

  const examTopics = useQuery(
    knowledge.listTeacherKnowledgeTopics,
    examSubjectId && examLevel && examTermId
      ? { schoolId, subjectId: examSubjectId as Id<"subjects">, level: examLevel, termId: examTermId as Id<"academicTerms">, limit: 80 }
      : "skip",
  );
  
  const debouncedWorkSearchQuery = useDebouncedValue(workSearchQuery, 250);
  const planningWorkResponse = useQuery(
    knowledge.listTeacherPlanningTopicWork,
    {
      schoolId,
      searchQuery: debouncedWorkSearchQuery.trim() || undefined,
      subjectId: selectedSubjectFilter === "all" ? undefined : selectedSubjectFilter as Id<"subjects">,
      limit: planningWorkLimit,
    },
  );
  const normalizedPlanningWorkResult = useMemo<PlanningWorkResult | undefined>(() => {
    if (!Array.isArray(planningWorkResponse)) return planningWorkResponse;

    const subjectCounts = new Map<string, { id: string; name: string; count: number }>();
    for (const item of planningWorkResponse) {
      const subject = subjectCounts.get(item.subjectId);
      if (subject) subject.count += 1;
      else subjectCounts.set(item.subjectId, { id: item.subjectId, name: item.subjectName, count: 1 });
    }

    return {
      items: planningWorkResponse,
      totalCount: planningWorkResponse.length,
      totalIsExact: false,
      hasMore: planningWorkResponse.length === planningWorkLimit,
      subjectCounts: [...subjectCounts.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [planningWorkLimit, planningWorkResponse]);
  const planningScopeKey = `${debouncedWorkSearchQuery.trim()}\u0000${selectedSubjectFilter}`;
  const [settledPlanningWork, setSettledPlanningWork] = useState<{
    scopeKey: string;
    result: PlanningWorkResult;
  } | null>(null);

  useEffect(() => {
    if (normalizedPlanningWorkResult) {
      setSettledPlanningWork({ scopeKey: planningScopeKey, result: normalizedPlanningWorkResult });
    }
  }, [normalizedPlanningWorkResult, planningScopeKey]);

  const planningWorkResult = normalizedPlanningWorkResult
    ?? (settledPlanningWork?.scopeKey === planningScopeKey ? settledPlanningWork.result : undefined);
  const planningSummary = planningWorkResult ?? settledPlanningWork?.result;
  const planningWork = planningWorkResult?.items;

  useEffect(() => {
    setPlanningWorkLimit(PLANNING_TOPIC_PAGE_SIZE);
  }, [debouncedWorkSearchQuery]);

  useEffect(() => {
    setPlanningWorkLimit(PLANNING_TOPIC_PAGE_SIZE);
  }, [selectedSubjectFilter]);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  useEffect(() => {
    if (!topicClassId && classes?.[0]) {
      setTopicClassId(classes[0]._id);
    }
    if (!examClassId && classes?.[0]) {
      setExamClassId(classes[0]._id);
    }
  }, [classes, examClassId, topicClassId]);

  useEffect(() => {
    if (!topicTermId && terms?.[0]) {
      setTopicTermId(terms[0].id);
    }
    if (!examTermId && terms?.[0]) {
      setExamTermId(terms[0].id);
    }
  }, [examTermId, terms, topicTermId]);

  useEffect(() => {
    if (topicSubjects && !topicSubjects.some((subject) => subject.id === topicSubjectId)) {
      setTopicSubjectId(topicSubjects[0]?.id ?? "");
      setTopicId("");
      setTopicInput("");
    }
  }, [topicSubjectId, topicSubjects]);

  useEffect(() => {
    if (topicOptions && topicId && !topicOptions.some((topic) => topic._id === topicId)) {
      setTopicId("");
      setTopicInput("");
    }
  }, [topicId, topicOptions]);

  useEffect(() => {
    if (examSubjects && !examSubjects.some((subject) => subject.id === examSubjectId)) {
      setExamSubjectId(examSubjects[0]?.id ?? "");
      setExamTopicIds([]);
    }
  }, [examSubjectId, examSubjects]);

  useEffect(() => {
    if (!examTopics) {
      setExamTopicIds([]);
      return;
    }
    setExamTopicIds((prev) => prev.filter((id) => examTopics.some((topic) => topic._id === id)));
  }, [examTopics]);

  const classOptions = useMemo(
    () => (classes ?? []).map((item) => ({ value: item._id, label: item.name })),
    [classes]
  );
  const termOptions = useMemo(
    () => (terms ?? []).map((item) => ({ value: item.id, label: item.name })),
    [terms]
  );
  const topicSubjectOptions = useMemo(
    () => (topicSubjects ?? []).map((item) => ({ value: item.id, label: item.name })),
    [topicSubjects]
  );
  const examSubjectOptions = useMemo(
    () => (examSubjects ?? []).map((item) => ({ value: item.id, label: item.name })),
    [examSubjects]
  );

  const handleTopicInputChange = (nextValue: string) => {
    setTopicInput(nextValue);
    setTopicNotice(null);
    const exactTopic = (topicOptions ?? []).find(
      (topic) => topic.title.trim().toLowerCase() === normalizeTopicTitle(nextValue).toLowerCase()
    );
    setTopicId(exactTopic?._id ?? "");
  };

  const handleSelectTopic = (topic: TopicOption) => {
    setTopicId(topic._id);
    setTopicInput(topic.title);
    setTopicNotice(null);
  };

  const handleCreateTopic = async () => {
    const title = normalizeTopicTitle(topicInput);
    if (!title || !topicSubjectId || !topicLevel || !topicTermId) {
      setTopicNotice("Missing context. Choose class, term, and subject first.");
      return;
    }

    setCreatingTopic(true);
    setTopicNotice(null);
    try {
      const created = await createTopic({
        schoolId,
        title,
        subjectId: topicSubjectId as Id<"subjects">,
        level: topicLevel,
        termId: topicTermId as Id<"academicTerms">,
      });
      setTopicId(created._id);
      setTopicInput(created.title);
      setTopicNotice("Topic selected.");
    } catch (error) {
      setTopicNotice(error instanceof Error ? error.message : "Creation failed.");
    } finally {
      setCreatingTopic(false);
    }
  };

  const topicContext =
    topicClassId && topicTermId && topicSubjectId && topicLevel && topicId
      ? {
          kind: "topic" as const,
          classId: topicClassId,
          termId: topicTermId,
          subjectId: topicSubjectId,
          level: topicLevel,
          topicId,
        }
      : null;
  const topicSourceIds = planningWork?.find((item) => item.topicId === topicId)?.sourceIds ?? [];

  const lessonHref = topicContext
    ? buildTeacherPlanningWorkspaceHref({
        route: "lesson-plans",
        context: topicContext,
        outputType: "lesson_plan",
        sourceIds: topicSourceIds,
        sourceOrigin: "topic_workspace",
      })
    : null;
    
  const assessmentHref = topicContext
    ? buildTeacherPlanningWorkspaceHref({
        route: "question-bank",
        mode: "practice_quiz",
        context: topicContext,
        sourceIds: topicSourceIds,
        sourceOrigin: "topic_workspace",
      })
    : null;

  const examContext =
    examClassId && examTermId && examSubjectId && examLevel
      ? {
          kind: "exam_scope" as const,
          classId: examClassId,
          termId: examTermId,
          subjectId: examSubjectId,
          level: examLevel,
          scopeKind: examScopeKind,
          topicIds: examScopeKind === "topic_subset" ? examTopicIds : [],
        }
      : null;

  const examHref =
    examContext && (examScopeKind === "full_subject_term" || examTopicIds.length > 0)
      ? buildTeacherPlanningWorkspaceHref({
          route: "question-bank",
          mode: "exam_draft",
          context: examContext,
        })
      : null;

  const availableSubjects = planningSummary?.subjectCounts ?? [];
  const totalAvailableTopics = availableSubjects.reduce((total, subject) => total + subject.count, 0);
  const visiblePlanningWork = planningWork ?? [];

  if (classes === undefined || terms === undefined) {
    return (
      <div className="mx-auto max-w-[1600px] px-4 py-10 md:px-8">
        <div className="animate-pulse space-y-10">
          <div className="h-10 w-64 rounded-xl bg-slate-100" />
          <div className="grid gap-10 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-8 h-96 rounded-2xl bg-slate-50" />
            <div className="h-96 rounded-2xl bg-slate-50" />
          </div>
        </div>
      </div>
    );
  }

  const creationSidebar = (
    <div className="space-y-8">
      {/* Topic Creation Section */}
      <div className="rounded-lg bg-white border border-slate-200/60 p-5 shadow-sm ring-1 ring-slate-950/5">
        <div className="mb-4 space-y-1">
          <h3 className="font-display text-lg font-black tracking-tight text-slate-950 uppercase">Topic Workspace</h3>
          <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Initialize planning context</p>
        </div>
        
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <SelectField label="Class" value={topicClassId} onChange={setTopicClassId} options={classOptions} />
            <SelectField label="Term" value={topicTermId} onChange={setTopicTermId} options={termOptions} />
          </div>
          <SelectField
            label="Subject"
            value={topicSubjectId}
            onChange={setTopicSubjectId}
            options={topicSubjectOptions}
            disabled={!topicClassId}
          />
          <CreatableTopicField
            value={topicId}
            inputValue={topicInput}
            topics={topicOptions ?? []}
            disabled={!topicSubjectId || !topicTermId || !topicLevel}
            isCreating={creatingTopic}
            onInputChange={handleTopicInputChange}
            onSelectTopic={handleSelectTopic}
            onCreateTopic={handleCreateTopic}
          />
          
          {topicNotice && (
            <p className="text-[10px] font-black uppercase tracking-widest text-emerald-600 bg-emerald-50 px-3 py-2 rounded-lg border border-emerald-100">
              {topicNotice}
            </p>
          )}

          <div className="pt-2 flex flex-col gap-2">
            <Link
              href={lessonHref ?? "#"}
              className={cn(
                "w-full inline-flex h-11 items-center justify-center gap-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all shadow-sm",
                lessonHref ? "bg-slate-950 text-white hover:bg-slate-800" : "cursor-not-allowed bg-slate-100 text-slate-300 shadow-none"
              )}
            >
              <FileText className="h-4 w-4" />
              Open Lesson Flow
            </Link>
            <Link
              href={assessmentHref ?? "#"}
              className={cn(
                "w-full inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 text-xs font-black uppercase tracking-widest transition-all",
                assessmentHref ? "bg-white text-slate-950 hover:bg-slate-50" : "cursor-not-allowed bg-slate-50 text-slate-300"
              )}
            >
              <ClipboardList className="h-4 w-4" />
              Topic Assessment
            </Link>
          </div>
        </div>
      </div>

      {/* Exam Creation Section */}
      <div className="rounded-lg bg-white border border-slate-200/60 p-5 shadow-sm ring-1 ring-slate-950/5">
        <div className="mb-4 space-y-1">
          <h3 className="font-display text-lg font-black tracking-tight text-slate-950 uppercase">Exam Drafting</h3>
          <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Broad scope assessment</p>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <SelectField label="Class" value={examClassId} onChange={setExamClassId} options={classOptions} />
            <SelectField label="Term" value={examTermId} onChange={setExamTermId} options={termOptions} />
          </div>
          <SelectField
            label="Subject"
            value={examSubjectId}
            onChange={setExamSubjectId}
            options={examSubjectOptions}
            disabled={!examClassId}
          />
          <SelectField
            label="Scope"
            value={examScopeKind}
            onChange={(value) => setExamScopeKind(value as "full_subject_term" | "topic_subset")}
            options={[
              { value: "full_subject_term", label: "Full subject term" },
              { value: "topic_subset", label: "Topic subset" },
            ]}
          />

          {examScopeKind === "topic_subset" && (
             <div className="mt-2 space-y-2 max-h-[160px] overflow-y-auto pr-1 custom-scrollbar">
                {(examTopics ?? []).map((topic) => (
                  <label key={topic._id} className="flex items-center gap-3 rounded-lg border border-slate-100 bg-slate-50/50 px-3 py-2 text-[12px] font-bold text-slate-700 cursor-pointer hover:bg-slate-50 transition-colors">
                    <input
                      type="checkbox"
                      checked={examTopicIds.includes(topic._id)}
                      onChange={(e) => setExamTopicIds(prev => e.target.checked ? [...prev, topic._id] : prev.filter(id => id !== topic._id))}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-950 focus:ring-slate-950/5"
                    />
                    <span className="truncate">{topic.title}</span>
                  </label>
                ))}
             </div>
          )}

          <Link
            href={examHref ?? "#"}
            className={cn(
              "w-full inline-flex h-11 items-center justify-center gap-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all",
              examHref ? "bg-slate-950 text-white hover:bg-slate-800" : "cursor-not-allowed bg-slate-100 text-slate-300"
            )}
          >
            <Sparkles className="h-4 w-4" />
            Launch Exam Studio
          </Link>
        </div>
      </div>

      {/* Global Actions */}
      <div className="pt-4 border-t border-slate-200/60">
        <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Knowledge Surfaces</h4>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Link href="/planning/library" className="flex flex-col items-center gap-2 rounded-lg bg-slate-50 p-2.5 border border-slate-100 hover:bg-white hover:shadow-sm transition-all group">
            <FolderOpen className="h-5 w-5 text-slate-400 group-hover:text-slate-950 transition-colors" />
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 group-hover:text-slate-950">Library</span>
          </Link>
          <Link href="/planning/videos" className="flex flex-col items-center gap-2 rounded-lg bg-slate-50 p-2.5 border border-slate-100 hover:bg-white hover:shadow-sm transition-all group">
            <BookOpen className="h-5 w-5 text-slate-400 group-hover:text-slate-950 transition-colors" />
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 group-hover:text-slate-950">Videos</span>
          </Link>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-full lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col bg-surface-200/50">
      <div className="absolute inset-0 bg-surface-200 pointer-events-none" />

      {/* Mobile Drawer */}
      <TeacherSheet
        isOpen={Boolean(activeForm) && isMobile}
        onClose={() => setActiveForm(null)}
        title={activeForm === "topic" ? "Topic Workspace" : "Exam Drafting"}
      >
        {creationSidebar}
      </TeacherSheet>

      <div className="relative flex-1 flex flex-col lg:flex-row min-h-0 lg:overflow-hidden">
        {/* Main Content Area */}
        <main className="flex-1 min-w-0 w-full lg:h-full lg:overflow-y-auto px-4 py-6 md:px-6 md:py-8 custom-scrollbar">
          <div className="w-full max-w-[1200px] mx-auto space-y-6">
            <TeacherHeader
              title="Planning Studio"
              label="Academic Engine"
              actions={
                <StatGroup
                  stats={[
                    {
                      label: "Active Topics",
                      value: planningSummary
                        ? `${totalAvailableTopics}${planningSummary.totalIsExact ? "" : "+"}`
                        : 0,
                      icon: <LayoutGrid className="h-4 w-4" />,
                    },
                    {
                      label: "Recent Lessons",
                      value: planningWork?.reduce((acc, curr) => acc + curr.lessonCount, 0) ?? 0,
                      icon: <FileText className="h-4 w-4" />,
                    },
                  ]}
                />
              }
            />

            {/* Work Grid Header & Filters */}
            <div className="space-y-3 border-b border-slate-950/5 pb-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-xl font-bold tracking-tight text-slate-950 uppercase">Active Workspace</h3>
                    <div className="px-2 py-0.5 rounded-full bg-slate-950 text-white text-[9px] font-bold tracking-widest uppercase italic">LIVE</div>
                  </div>
                  <p className="text-xs font-medium text-slate-400">
                    Jump back into your recent teaching contexts and drafts.
                  </p>
                </div>
                <div className="relative w-full sm:max-w-xs">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    value={workSearchQuery}
                    onChange={(e) => setWorkSearchQuery(e.target.value)}
                    placeholder="Search topics, subjects, classes..."
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-8 text-xs font-bold text-slate-950 outline-none transition-all focus:border-slate-950 focus:ring-4 focus:ring-slate-950/5 placeholder:text-slate-400 shadow-2xs"
                  />
                  {workSearchQuery && (
                    <button
                      onClick={() => setWorkSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Subject Filter Tabs */}
              {availableSubjects.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto overscroll-x-contain whitespace-nowrap pb-1 pt-1">
                  <button
                    type="button"
                    onClick={() => setSelectedSubjectFilter("all")}
                    className={`inline-flex shrink-0 items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      selectedSubjectFilter === "all"
                        ? "bg-slate-950 text-white shadow-2xs font-extrabold"
                        : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <span>All Subjects</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-md ${selectedSubjectFilter === "all" ? "bg-slate-800 text-slate-200" : "bg-slate-100 text-slate-500"}`}>
                      {planningSummary
                        ? `${totalAvailableTopics}${planningSummary.totalIsExact ? "" : "+"}`
                        : 0}
                    </span>
                  </button>

                  {availableSubjects.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setSelectedSubjectFilter(sub.id)}
                      className={`inline-flex shrink-0 items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        selectedSubjectFilter === sub.id
                          ? "bg-slate-950 text-white shadow-2xs font-extrabold"
                          : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <span>{sub.name}</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-md ${selectedSubjectFilter === sub.id ? "bg-slate-800 text-slate-200" : "bg-slate-100 text-slate-500"}`}>
                        {sub.count}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Work Grid */}
            <div className="grid w-full min-w-0 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {visiblePlanningWork.map((item) => {
                const itemContext = item.preferredClassId
                  ? {
                      kind: "topic" as const,
                      classId: item.preferredClassId,
                      termId: item.termId,
                      subjectId: item.subjectId,
                      level: item.level,
                      topicId: item.topicId,
                    }
                  : null;
                const lHref = itemContext
                  ? buildTeacherPlanningWorkspaceHref({ route: "lesson-plans", outputType: "lesson_plan", context: itemContext, sourceIds: item.sourceIds, sourceOrigin: "topic_workspace" })
                  : null;
                const qHref = itemContext
                  ? buildTeacherPlanningWorkspaceHref({ route: "question-bank", mode: "practice_quiz", context: itemContext, sourceIds: item.sourceIds, sourceOrigin: "topic_workspace" })
                  : null;
                  
                return (
                  <PlanningWorkCard 
                    key={item.topicId} 
                    item={item} 
                    lessonHref={lHref} 
                    questionHref={qHref} 
                  />
                );
              })}
              
              {visiblePlanningWork.length === 0 && (
                <div className="col-span-full py-16 flex flex-col items-center justify-center text-center space-y-3 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50">
                  <div className="h-10 w-10 rounded-xl bg-white flex items-center justify-center shadow-xs border border-slate-100">
                    <History className="h-5 w-5 text-slate-300" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-black text-slate-900 uppercase tracking-wider">
                      {workSearchQuery || selectedSubjectFilter !== "all" ? "No matching workspace items" : "Empty Workspace"}
                    </p>
                    <p className="text-xs font-medium text-slate-400 max-w-[280px]">
                      {workSearchQuery || selectedSubjectFilter !== "all"
                        ? "Try changing your search term or subject filter."
                        : "Select a context in the sidebar to initialize your first teaching topic."}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {planningWorkResult?.hasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => setPlanningWorkLimit((current) => current + PLANNING_TOPIC_PAGE_SIZE)}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-200 bg-white px-5 text-xs font-black uppercase tracking-wider text-slate-700 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-950"
                >
                  Load more topics ({planningWork?.length ?? 0} of {planningWorkResult.totalCount}{planningWorkResult.totalIsExact ? "" : "+"})
                </button>
              </div>
            )}
          </div>
        </main>

        {/* Sidebar Bucket - Independent Scroll */}
        <aside className="hidden lg:block w-[400px] lg:h-full lg:overflow-y-auto border-l border-slate-200/60 bg-white/40 backdrop-blur-xl px-8 py-10 custom-scrollbar z-10">
          {creationSidebar}
        </aside>

        {/* Mobile FAB for Sidebar */}
        <div className="lg:hidden fixed bottom-6 right-6 z-50">
          <button
            onClick={() => setActiveForm("topic")}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-950 text-white shadow-2xl active:scale-95 transition-transform"
          >
            <Plus className="h-6 w-6" />
          </button>
        </div>
      </div>
    </div>
  );
}
